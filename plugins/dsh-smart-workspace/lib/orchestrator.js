// 会话编排：
//   1) 监听新会话（仅插件启动后、cwd 位于智能工作区根目录的普通对话）；
//   2) 首轮完成后，用当前对话模型生成标题与摘要 → 建子目录 → 把会话改名为该标题 → 把工作目录切到子目录；
//   3) 每 N 轮用最近对话提炼 1–2 个特征词条，写入后端状态并即时重建本地向量索引。
// 所有模型调用都不阻塞会话事件；同一会话内按轮次串行，失败下轮可重试。
import { lstat, mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { generateText, resolveRoute } from './llm.js'
import { chooseUniqueName, cleanTitle, FALLBACK_DIR_NAME, sanitizeDirName } from './naming.js'
import { parseTags, parseTitle, TAGS_SYSTEM, TITLE_SYSTEM, buildTagsPrompt, buildTitlePrompt } from './prompts.js'
import { homeExists, homeForSession, isManagedCwd, linkTitleDirectory } from './session-home.js'
import {
  dialogueToText, extractDialogue, humanMessages, recentMessages, recentTurns,
  TAGS_INPUT_LIMITS, TITLE_INPUT_LIMITS, titleDigest,
} from './transcript.js'

function errorText(error) {
  return String(error?.message ?? error ?? '未知错误').slice(0, 400)
}

export class SmartWorkspaceService {
  /**
   * @param {object} options
   * @param {object} options.ctx
   * @param {object} options.store - SmartWorkspaceStore
   * @param {() => {root: string, title: string, workspaceId: string, config: object}} options.getRuntime
   * @param {{info: Function, warn: Function}} [options.logger]
   */
  constructor({ ctx, store, getRuntime, logger = console }) {
    this.ctx = ctx
    this.store = store
    this.getRuntime = getRuntime
    this.logger = logger
    this.startedAt = Date.now()
    this.existingIds = new Set()
    this.queue = new Map()
    this.disposed = false
    this.offs = []
    try {
      for (const session of ctx.sessions?.list?.() ?? []) {
        if (session?.id) this.existingIds.add(session.id)
      }
    } catch { /* ignore */ }
  }

  start() {
    // 不在 session/created 时就落库：用户点「新会话」但还没发消息就离开时，
    // 空草稿不应进入状态、也不该被当成「待处理」。等第一轮真正完成（有问有答）
    // 再在 processTurn 里补记，状态始终只包含真实发生过的对话。
    this.offs.push(this.ctx.on('session/event', (session, event) => { this.handleEvent(session, event) }))
  }

  async stop() {
    this.disposed = true
    for (const off of this.offs) { try { off?.() } catch { /* ignore */ } }
    this.offs = []
    await Promise.allSettled([...this.queue.values()])
  }

  /** 等待当前已入队的会话任务全部完成（测试/关停前使用）。 */
  async flush() {
    await Promise.allSettled([...this.queue.values()])
  }

  /**
   * 为旧状态补录物理 home（v0.2.5 及以前的 active 记录没有 home 字段）。
   * 只回填确实存在受管 home 目录的会话；普通根目录会话保持不变。可重复调用。
   */
  async backfillSessionHomes() {
    const runtime = this.getRuntime()
    if (!runtime?.root) return 0
    let changed = 0
    for (const session of this.store.listSessions()) {
      if (session.home) continue
      if (!(await homeExists(runtime.root, session.id))) continue
      if (this.store.setSessionHome(session.id, homeForSession(runtime.root, session.id))) changed += 1
    }
    if (changed > 0) await this.store.flush()
    return changed
  }

  /**
   * 是否为不该介入的会话：种子会话、子代理/派生会话、插件启动前就已经开始对话的旧会话。
   * 不能只看会话 ID / createdAt：DSH 的「新会话」会复用启动前留下的空草稿，
   * 用户可能在插件启动后才在这份旧草稿里发出第一条消息，这种会话应当正常接管。
   * 因此优先以第一条真人消息的时间判断（旧事件没有 time 时退回 createdAt）。
   */
  isIgnored(session, events = []) {
    const h = session?.header
    if (!h) return true
    if (h.isSeeded === true) return true
    if (h.origin === 'subagent' || h.parentSession || (h.delegationDepth ?? 0) > 0) return true
    let firstHumanTime = 0
    if (Array.isArray(events)) {
      for (const event of events) {
        if (event?.type !== 'user/message') continue
        const data = event.data
        const message = data?.message ?? data
        if (message?.source?.kind !== 'user') continue
        const time = Number(event.time)
        if (Number.isFinite(time) && time > 0) { firstHumanTime = time; break }
      }
    }
    if (firstHumanTime > 0) return firstHumanTime < this.startedAt - 3000
    const created = Number(h.createdAt)
    if (!Number.isFinite(created) || created < this.startedAt - 3000) return true
    return false
  }

  /** 是否属于当前智能工作区：旧式根 cwd 会话，或新式拥有物理 home 的会话。 */
  isInRoot(session) {
    const root = this.getRuntime().root
    return isManagedCwd(root, session?.header?.cwd)
  }

  handleEvent(session, event) {
    if (this.disposed || !session || !event) return
    if (event.type !== 'turn/end') return
    const kind = event.data?.reason?.kind
    if (kind && kind !== 'completed') return
    const turn = Number(event.data?.turn)
    if (!Number.isFinite(turn) || turn < 1) return
    this.enqueue(session, Math.floor(turn))
  }

  enqueue(session, turn) {
    const id = session.id
    const previous = this.queue.get(id) ?? Promise.resolve()
    let task
    task = previous
      .then(() => this.processTurn(session, turn))
      .catch((error) => {
        this.logger.warn?.(`[smart-workspace] 会话 ${id} 第 ${turn} 轮处理失败：${errorText(error)}`)
        try { this.store.setSessionError(id, errorText(error)) } catch { /* ignore */ }
      })
      .finally(() => { if (this.queue.get(id) === task) this.queue.delete(id) })
    this.queue.set(id, task)
  }

  async takenNames(root) {
    const names = this.store.takenDirectoryNames()
    try {
      for (const entry of await readdir(root, { withFileTypes: true })) names.add(entry.name)
    } catch { /* root may not exist yet */ }
    return names
  }

  async processTurn(session, turn) {
    const id = session.id
    const runtime = this.getRuntime()
    let entry = this.store.getSession(id)

    // 用户主动删除过索引的会话：不再重新收录、不重复生成标题/目录，也不调用模型。
    // 真实文件夹与会话本身保持原样，继续聊天不受影响。
    if (entry && entry.indexed === false) return

    if (!entry) {
      // 第一轮完成后才进入状态：空草稿不会留下 pending 记录。
      const initialEvents = await session.readEvents()
      if (this.isIgnored(session, initialEvents) || !this.isInRoot(session)) return
      const home = await homeExists(runtime.root, id) ? homeForSession(runtime.root, id) : ''
      entry = await this.store.trackSession({
        id, workspaceId: runtime.workspaceId, createdAt: session.header.createdAt, home,
      })
    }
    if (!entry) return

    const events = await session.readEvents()
    const agent = this.ctx.agents?.get?.(id)
    const route = resolveRoute({ config: runtime.config, agent, session, events })
    if (route) this.store.setSessionModel(id, { provider: route.provider, model: route.model })
    entry = this.store.getSession(id)

    const dialogue = extractDialogue(events)
    const humans = humanMessages(dialogue)
    const assistants = dialogue.filter((m) => m.role === 'assistant')
    if (humans.length === 0 || assistants.length === 0) return

    // 1) 首轮：标题 + 摘要 + 子目录 + 切换工作目录。
    if (entry.status === 'pending') {
      if (entry.title && entry.directory) {
        // 上次已生成标题/目录，但切 cwd 失败（例如 agent 已释放）；先补这一步。
        await this.activate(session, entry)
        entry = this.store.getSession(id)
      } else {
        const firstUser = humans[0].text
        const fallbackTitle = cleanTitle(firstUser, { maxLength: 32, fallback: FALLBACK_DIR_NAME }) || FALLBACK_DIR_NAME
        let title = fallbackTitle
        let summary = ''
        let titleSource = 'fallback'
        if (route) {
          try {
            const generated = await generateText({
              ctx: this.ctx,
              route,
              system: TITLE_SYSTEM,
              prompt: buildTitlePrompt({
                dialogueText: titleDigest(dialogue, TITLE_INPUT_LIMITS),
                firstUserMessage: firstUser,
              }),
              sessionId: id,
              maxTokens: 320,
              timeoutMs: 30000,
              purpose: 'smart-workspace-title',
            })
            const raw = generated.text
            const parsed = parseTitle(raw, fallbackTitle)
            title = cleanTitle(parsed.title, { maxLength: 40, fallback: fallbackTitle }) || fallbackTitle
            summary = parsed.summary || ''
            titleSource = parsed.title === title && parsed.parsed ? 'llm' : 'llm-text'
          } catch (error) {
            this.logger.warn?.(`[smart-workspace] 会话 ${id} 标题生成失败，使用首条消息兜底：${errorText(error)}`)
            title = fallbackTitle
            titleSource = 'fallback'
          }
        } else {
          this.logger.warn?.(`[smart-workspace] 会话 ${id} 无法确定当前模型，标题使用首条消息兜底。`)
        }

        // 目录名与标题同源但经过文件名清理；冲突时自动加 -2/-3，不覆盖已有文件/目录。
        const root = runtime.root
        await mkdir(root, { recursive: true })
        const base = sanitizeDirName(title, { fallback: FALLBACK_DIR_NAME })
        const dirName = chooseUniqueName(base, await this.takenNames(root))
        const directory = join(root, dirName)
        // 新式会话：header.cwd 是专属 home，根目录只建一个指向 home 的标题目录链接。
        // 旧式会话（插件 0.2.2 及以前创建、cwd 固定在根）：保留普通目录以兼容历史行为。
        if (await homeExists(root, id)) {
          await linkTitleDirectory(root, id, directory)
        } else {
          await mkdir(directory, { recursive: false })
        }
        this.store.updateSessionTitle(id, {
          title, summary, dirName, directory, titleSource,
          home: await homeExists(root, id) ? homeForSession(root, id) : '',
        })

        // 原生会话标题改为生成结果（user source，可被后续手动改名覆盖）。
        try {
          await this.ctx.sessionTitle.rename(session, title)
        } catch (error) {
          this.logger.warn?.(`[smart-workspace] 会话 ${id} 改标题失败：${errorText(error)}`)
        }

        await this.activate(session, this.store.getSession(id))
        entry = this.store.getSession(id)
      }
    }

    // 2) 每 N 轮提炼词条（首轮刚激活时若 N=1 也立即执行）。
    const interval = runtime.config.tagInterval
    if (entry && entry.status === 'active' && interval > 0 && turn - entry.lastTagTurn >= interval) {
      try {
        await this.generateTags(session, entry, dialogue, route, turn)
      } catch (error) {
        // 词条失败不影响会话与已保存的标题；下一轮仍满足间隔会再次尝试。
        this.logger.warn?.(`[smart-workspace] 会话 ${id} 第 ${turn} 轮词条提炼失败：${errorText(error)}`)
      }
    }
  }

  async activate(session, entry) {
    const agent = this.ctx.agents?.get?.(session.id)
    if (!agent) throw new Error('会话已结束，无法切换工作目录')
    const runtime = this.getRuntime()
    // 补重试场景：home 仍在而标题链接被误删时，先恢复链接再切换。
    if (await homeExists(runtime.root, session.id)) {
      try {
        await lstat(entry.directory)
      } catch {
        await linkTitleDirectory(runtime.root, session.id, entry.directory)
      }
    }
    await this.ctx.workingDirectory.set(agent, entry.directory)
    this.store.setSessionActive(entry.id)
  }

  async generateTags(session, entry, dialogue, route, turn) {
    if (!route) throw new Error('无法确定当前模型')
    const messages = Array.isArray(dialogue) ? dialogue : []
    const recent = recentTurns(messages, TAGS_INPUT_LIMITS.turns)
    const picked = recent.length > 0 ? recent : recentMessages(messages, TAGS_INPUT_LIMITS.fallbackMessages)
    const text = dialogueToText(picked, {
      maxChars: TAGS_INPUT_LIMITS.maxChars,
      maxMessageChars: TAGS_INPUT_LIMITS.maxMessageChars,
    })
    if (!text.trim()) return
    const generated = await generateText({
      ctx: this.ctx,
      route,
      system: TAGS_SYSTEM,
      prompt: buildTagsPrompt({
        dialogueText: text,
        existingTags: entry.tags.map((tag) => tag.text),
        turn,
        sessionTitle: entry.title,
      }),
      sessionId: session.id,
      maxTokens: 160,
      timeoutMs: 20000,
      purpose: 'smart-workspace-tags',
    })
    const raw = generated.text
    const tags = parseTags(raw)
    if (tags.length === 0) throw new Error('模型没有返回可解析的词条')
    const added = this.store.addSessionTags(entry.id, tags, turn)
    this.logger.info?.(`[smart-workspace] 会话 ${session.id} 第 ${turn} 轮新增词条：${added.join('、') || '（均为已有词条）'}`)
  }

  /** 给客户端配置卡片的状态快照。 */
  getStatus() {
    const runtime = this.getRuntime()
    const snap = this.store.snapshot()
    // 已删除索引的会话只保留目录/归属元数据，不进入统计、最近会话与检索。
    const sessions = Object.values(snap.sessions ?? {}).filter((s) => s.indexed !== false)
    const active = sessions.filter((s) => s.status === 'active')
    const workspaces = this.store.listWorkspaces()
    return {
      ok: true,
      vectorModel: snap.vectorModel,
      workspace: {
        id: runtime.workspaceId,
        title: runtime.title,
        path: runtime.root,
        exists: Boolean(runtime.workspaceId),
      },
      config: {
        workspaceRoot: runtime.config.workspaceRoot,
        workspaceTitle: runtime.config.workspaceTitle,
        defaultWorkspace: runtime.config.defaultWorkspace,
        tagInterval: runtime.config.tagInterval,
        llmProvider: runtime.config.llmProvider,
        llmModel: runtime.config.llmModel,
        maxReadChars: runtime.config.maxReadChars,
      },
      totals: {
        sessions: sessions.length,
        activeSessions: active.length,
        workspaces: workspaces.length,
        tags: sessions.reduce((sum, s) => sum + (s.tags?.length ?? 0), 0),
      },
      workspaces: workspaces.map((w) => {
        // workspace.sessions 是对象索引；兼容旧的数组形态，避免把 map 当数组调用 flatMap。
        const wsSessions = Array.isArray(w.sessions) ? w.sessions : Object.values(w.sessions ?? {})
        return {
          id: w.workspaceId,
          title: w.title,
          path: w.path,
          sessions: wsSessions.length,
          tags: [...new Set(wsSessions.flatMap((s) => s.tags ?? []))].slice(0, 12),
        }
      }),
      recentSessions: active
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .slice(0, 8)
        .map((s) => ({
          id: s.id, title: s.title, summary: s.summary, directory: s.directory,
          homeDirectory: s.home || s.directory,
          model: s.modelKey, tags: (s.tags ?? []).map((t) => t.text).slice(-8),
          titleSource: s.titleSource, updatedAt: s.updatedAt,
        })),
      pending: sessions.filter((s) => s.status === 'pending').map((s) => ({ id: s.id, error: s.lastError })),
    }
  }
}
