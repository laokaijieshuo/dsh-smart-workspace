// 会话编排：
//   1) 监听新会话（仅插件启动后、cwd 位于智能工作区根目录的普通对话）；
//   2) 首轮完成后，用当前对话模型生成标题与摘要 → 建子目录 → 把会话改名为该标题 → 把工作目录切到子目录；
//   3) 每 N 轮用最近对话提炼 1–2 个特征词条，写入后端状态并即时重建本地向量索引。
// 所有模型调用都不阻塞会话事件；同一会话内按轮次串行，失败下轮可重试。
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { generateText, resolveRoute } from './llm.js'
import { chooseUniqueName, cleanTitle, FALLBACK_DIR_NAME, sanitizeDirName } from './naming.js'
import { parseTags, parseTitle, TAGS_SYSTEM, TITLE_SYSTEM, buildTagsPrompt, buildTitlePrompt } from './prompts.js'
import {
  dialogueToText, extractDialogue, humanMessages, recentMessages, recentTurns,
} from './transcript.js'
import { samePath } from './workspace.js'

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
    this.offs.push(this.ctx.on('session/created', (session) => { this.handleCreated(session) }))
    this.offs.push(this.ctx.on('session/event', (session, event) => { this.handleEvent(session, event) }))
  }

  async stop() {
    this.disposed = true
    for (const off of this.offs) { try { off?.() } catch { /* ignore */ } }
    this.offs = []
    await Promise.allSettled([...this.queue.values()])
  }

  /** 是否为不该介入的会话：种子会话、子代理/派生会话、插件启动前已存在的会话。 */
  isIgnored(session) {
    const h = session?.header
    if (!h) return true
    if (h.isSeeded === true) return true
    if (h.origin === 'subagent' || h.parentSession || (h.delegationDepth ?? 0) > 0) return true
    if (this.existingIds.has(h.id)) return true
    const created = Number(h.createdAt)
    if (!Number.isFinite(created) || created < this.startedAt - 3000) return true
    return false
  }

  /** 是否属于当前智能工作区根目录。 */
  isInRoot(session) {
    const root = this.getRuntime().root
    return samePath(session?.header?.cwd, root)
  }

  async handleCreated(session) {
    if (this.disposed) return
    try {
      if (this.isIgnored(session) || !this.isInRoot(session)) return
      if (this.store.hasSession(session.header.id)) return
      await this.store.trackSession({
        id: session.header.id,
        workspaceId: this.getRuntime().workspaceId,
        createdAt: session.header.createdAt,
      })
    } catch (error) {
      this.logger.warn?.(`[smart-workspace] 记录新会话失败：${errorText(error)}`)
    }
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

    if (!entry) {
      // 个别 blank 会话在 session/created 时 header.cwd 还没落定；首轮在这里补记。
      if (this.isIgnored(session) || !this.isInRoot(session)) return
      entry = await this.store.trackSession({
        id, workspaceId: runtime.workspaceId, createdAt: session.header.createdAt,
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
            const raw = await generateText({
              ctx: this.ctx,
              route,
              system: TITLE_SYSTEM,
              prompt: buildTitlePrompt({
                dialogueText: dialogueToText(dialogue, { maxChars: 14000, maxMessageChars: 3000 }),
                firstUserMessage: firstUser,
              }),
              sessionId: id,
              maxTokens: 600,
              timeoutMs: 45000,
              purpose: 'smart-workspace-title',
            })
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
        await mkdir(directory, { recursive: false })
        this.store.updateSessionTitle(id, {
          title, summary, dirName, directory, titleSource,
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
        await this.generateTags(session, entry, events, route, turn)
      } catch (error) {
        // 词条失败不影响会话与已保存的标题；下一轮仍满足间隔会再次尝试。
        this.logger.warn?.(`[smart-workspace] 会话 ${id} 第 ${turn} 轮词条提炼失败：${errorText(error)}`)
      }
    }
  }

  async activate(session, entry) {
    const agent = this.ctx.agents?.get?.(session.id)
    if (!agent) throw new Error('会话已结束，无法切换工作目录')
    await this.ctx.workingDirectory.set(agent, entry.directory)
    this.store.setSessionActive(entry.id)
  }

  async generateTags(session, entry, events, route, turn) {
    if (!route) throw new Error('无法确定当前模型')
    const dialogue = extractDialogue(events)
    const recent = recentTurns(dialogue, 4)
    const picked = recent.length > 0 ? recent : recentMessages(dialogue, 12)
    const text = dialogueToText(picked, { maxChars: 10000, maxMessageChars: 2400 })
    if (!text.trim()) return
    const raw = await generateText({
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
      maxTokens: 240,
      timeoutMs: 30000,
      purpose: 'smart-workspace-tags',
    })
    const tags = parseTags(raw)
    if (tags.length === 0) throw new Error('模型没有返回可解析的词条')
    const added = this.store.addSessionTags(entry.id, tags, turn)
    this.logger.info?.(`[smart-workspace] 会话 ${session.id} 第 ${turn} 轮新增词条：${added.join('、') || '（均为已有词条）'}`)
  }

  /** 给客户端配置卡片的状态快照。 */
  getStatus() {
    const runtime = this.getRuntime()
    const snap = this.store.snapshot()
    const sessions = Object.values(snap.sessions ?? {})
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
      workspaces: workspaces.map((w) => ({
        id: w.workspaceId,
        title: w.title,
        path: w.path,
        sessions: w.sessions?.length ?? w.sessionIds?.length ?? 0,
        tags: [...new Set((w.sessions ?? []).flatMap((s) => s.tags ?? []))].slice(0, 12),
      })),
      recentSessions: active
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .slice(0, 8)
        .map((s) => ({
          id: s.id, title: s.title, summary: s.summary, directory: s.directory,
          model: s.modelKey, tags: (s.tags ?? []).map((t) => t.text).slice(-8),
          titleSource: s.titleSource, updatedAt: s.updatedAt,
        })),
      pending: sessions.filter((s) => s.status === 'pending').map((s) => ({ id: s.id, error: s.lastError })),
    }
  }
}
