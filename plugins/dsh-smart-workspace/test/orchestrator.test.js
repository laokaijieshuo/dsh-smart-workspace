import test from 'node:test'
import assert from 'node:assert/strict'
import { lstat, mkdtemp, mkdir, readFile, readdir, writeFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SmartWorkspaceService } from '../lib/orchestrator.js'
import { ensureSessionHome, isManagedHome } from '../lib/session-home.js'
import { SmartWorkspaceStore } from '../lib/store.js'
import { searchAreas, readArea } from '../lib/tools.js'
import { samePath } from '../lib/workspace.js'

const TITLE_REPLY = '{"title":"栗子账本第一版方案","summary":"设计栗子账本的账目表结构与账单导入流程。"}'

async function makeHarness(t, {
  responses = [], config = {}, existing = [], rootName = 'root',
} = {}) {
  const base = await mkdtemp(join(tmpdir(), 'dsh-sw-orch-'))
  const root = join(base, rootName)
  await mkdir(root, { recursive: true })

  const store = new SmartWorkspaceStore(join(base, 'state.json'))
  await store.load()
  store.updateWorkspaceMeta({ rootDirectory: root, workspaceId: 'ws-1', workspaceTitle: '智能工作区' })
  await store.flush()
  t.after(async () => {
    // 先关掉落盘队列再删临时目录，避免后台写 state.json 与清理竞态（Windows ENOTEMPTY）。
    try { await store.close() } catch { /* ignore */ }
    await rm(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 40 })
  })
  const handlers = new Map()
  const agents = new Map()
  const alive = new Set()
  const sessions = new Map()
  const eventsById = new Map()
  const queue = [...responses]
  const calls = { llm: [], renames: [], cwd: [], prompts: [] }
  const warnings = []
  const infos = []

  const llm = {
    async prepareCall(callConfig, signal) {
      return {
        config: { ...callConfig },
        async *stream(options) {
          const response = queue.shift()
          calls.llm.push({ ...callConfig, ...options, signal })
          calls.prompts.push({
            purpose: options.purpose,
            system: options.system,
            prompt: options.messages?.[0]?.content?.[0]?.text ?? '',
          })
          if (response instanceof Error) throw response
          const text = typeof response === 'function' ? response(options) : String(response ?? '')
          const middle = Math.max(1, Math.floor(text.length / 2))
          yield { type: 'text-delta', text: text.slice(0, middle) }
          yield { type: 'text-delta', text: text.slice(middle) }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }

  const ctx = {
    llm,
    sessions: { list: () => existing.map((header) => ({ id: header.id, header })) },
    on(event, callback) {
      handlers.set(event, callback)
      return () => handlers.delete(event)
    },
    agents: { get: (id) => (alive.has(id) ? agents.get(id) : undefined) },
    sessionTitle: {
      async rename(session, title) {
        calls.renames.push({ id: session.id, title })
        session.header.title = title
      },
    },
    workingDirectory: {
      async set(agent, directory) {
        calls.cwd.push({ id: agent.id, directory })
        // 真实 DSH 中 header.cwd 在会话创建后固定；旧测试夹具仍模拟旧行为，
        // 但新式 home 会话必须保持 header.cwd=home，才能验证链接前后读写同一物理目录。
        if (!isManagedHome(root, agent.session.header.cwd)) agent.session.header.cwd = directory
      },
    },
  }

  const runtimeConfig = {
    workspaceRoot: root, workspaceTitle: '智能工作区', defaultWorkspace: true, tagInterval: 3,
    llmProvider: '', llmModel: '', maxReadChars: 4000, ...config,
  }
  const runtime = { root, title: '智能工作区', workspaceId: 'ws-1', config: runtimeConfig }
  const service = new SmartWorkspaceService({
    ctx, store, getRuntime: () => runtime,
    logger: { warn: (message) => warnings.push(message), info: (message) => infos.push(message) },
  })

  function createSession(id, { cwd = root, createdAt = Date.now(), origin, isSeeded = false, title = '' } = {}) {
    const events = []
    const header = { id, cwd, createdAt, ...(origin ? { origin } : {}), ...(isSeeded ? { isSeeded } : {}) }
    const session = {
      id, header,
      requestHeader: () => undefined,
      async readEvents() { return [...events] },
    }
    sessions.set(id, session)
    eventsById.set(id, events)
    const agent = {
      id, session,
      model: { current: () => ({ provider: 'fake', model: 'm' }) },
    }
    agents.set(id, agent)
    alive.add(id)
    return session
  }

  function pushTurn(session, turn, { user, assistant, model = 'm', endKind = 'completed', time = Date.now() } = {}) {
    const events = eventsById.get(session.id)
    let seq = events.length + 1
    if (user !== undefined) {
      events.push({
        type: 'user/message', seq: seq++, time,
        data: { turn, message: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: user }] } },
      })
    }
    if (assistant !== undefined) {
      events.push({
        type: 'assistant/message', seq: seq++, time,
        data: {
          turn,
          message: {
            role: 'assistant', source: { kind: 'model', provider: 'fake', model },
            content: [{ type: 'text', text: assistant }],
          },
        },
      })
    }
    const endEvent = { type: 'turn/end', seq: seq++, time, data: { turn, reason: { kind: endKind } } }
    events.push(endEvent)
    return endEvent
  }

  service.start()
  async function finishTurn(session, endEvent) {
    handlers.get('session/event')?.(session, endEvent)
    await service.flush()
  }

  return { base, root, store, service, handlers, calls, warnings, infos, runtime, runtimeConfig, queue, createSession, pushTurn, finishTurn, alive, eventsById, sessions }
}

test('主流程：空草稿不入库 → 首轮标题/摘要/子目录/改名/cwd → 第 3 轮词条 → 向量检索与一层读取', async (t) => {
  const h = await makeHarness(t, {
    responses: [
      TITLE_REPLY,
      '{"tags":["栗子账本","数据导入"]}',
      '{"tags":["账单统计"]}',
    ],
  })
  const { root, store, service, handlers, calls, runtimeConfig } = h

  // 只监听 session/event；点「新会话」但没发消息时不会产生任何状态
  assert.equal(handlers.has('session/created'), false)
  assert.equal(store.listSessions().length, 0)

  const session = h.createSession('s-main')
  const end1 = h.pushTurn(session, 1, {
    user: '帮我设计一个栗子账本，要能导入账单并自动分类。',
    assistant: '可以，先设计账目表、分类表、导入批次表三张表，再实现账单导入和分类规则。',
  })
  await h.finishTurn(session, end1)

  // 首轮：标题、摘要、目录、改名、cwd 全部生效
  assert.equal(calls.llm.length, 1)
  assert.equal(calls.llm[0].purpose, 'smart-workspace-title')
  assert.equal(calls.llm[0].provider, 'fake')
  assert.equal(calls.llm[0].model, 'm')
  assert.equal(calls.llm[0].maxTokens, 320)
  assert.equal(calls.llm[0].messages[0].content[0].text.includes('帮我设计一个栗子账本'), true)
  assert.equal(calls.renames.length, 1)
  assert.deepEqual(calls.renames[0], { id: 's-main', title: '栗子账本第一版方案' })
  const directory = join(root, '栗子账本第一版方案')
  assert.equal(calls.cwd.length, 1)
  assert.equal(calls.cwd[0].directory, directory)
  assert.equal(session.header.cwd, directory)
  assert.equal(session.header.title, '栗子账本第一版方案')
  assert.equal((await stat(directory)).isDirectory(), true)

  let entry = store.getSession('s-main')
  assert.equal(entry.status, 'active')
  assert.equal(entry.title, '栗子账本第一版方案')
  assert.equal(entry.summary, '设计栗子账本的账目表结构与账单导入流程。')
  assert.equal(entry.dirName, '栗子账本第一版方案')
  assert.equal(entry.directory, directory)
  assert.equal(entry.titleSource, 'llm')
  assert.equal(entry.modelKey, 'fake/m')
  assert.equal(entry.lastError, '')
  assert.equal(entry.tags.length, 0)

  let status = service.getStatus()
  assert.equal(status.totals.sessions, 1)
  assert.equal(status.totals.activeSessions, 1)
  assert.equal(status.totals.tags, 0)
  assert.equal(status.pending.length, 0)
  assert.equal(status.workspace.id, 'ws-1')
  assert.equal(status.recentSessions[0].title, '栗子账本第一版方案')
  assert.equal(status.recentSessions[0].directory, directory)

  // 第 2 轮：未到间隔，不调用模型
  const end2 = h.pushTurn(session, 2, { user: '账单导入要支持 CSV 和 Excel。', assistant: '好的，我会加两个解析器，并保留导入批次。' })
  await h.finishTurn(session, end2)
  assert.equal(calls.llm.length, 1)
  assert.equal(store.getSession('s-main').tags.length, 0)

  // 第 3 轮：模拟模型已经切到新名字，但路由仍按 agent；产出 1–2 个词条
  const end3 = h.pushTurn(session, 3, { user: '统计页要有月度趋势和分类占比。', assistant: '统计页包含月度趋势折线图与分类占比环图，数据都来自账目表。' })
  await h.finishTurn(session, end3)
  assert.equal(calls.llm.length, 2)
  assert.equal(calls.llm[1].purpose, 'smart-workspace-tags')
  assert.equal(calls.llm[1].maxTokens, 160)
  assert.ok(calls.llm[1].messages[0].content[0].text.includes('栗子账本第一版方案'))
  assert.ok(calls.llm[1].messages[0].content[0].text.includes('月度趋势'))
  assert.ok(calls.llm[1].messages[0].content[0].text.includes('第 3 轮'))
  assert.ok(!calls.llm[1].messages[0].content[0].text.includes('三张表'), '词条只取最近 2 轮，不再回传第 1 轮全文')
  entry = store.getSession('s-main')
  assert.equal(entry.status, 'active')
  assert.deepEqual(entry.tags.map((tag) => tag.text), ['栗子账本', '数据导入'])
  assert.equal(entry.lastTagTurn, 3)
  assert.deepEqual(entry.tags.map((tag) => tag.turn), [3, 3])
  assert.equal(calls.renames.length, 1, '后续轮次不再改名/建目录')
  assert.equal(calls.cwd.length, 1)

  // 工作区 → 模型维度的特征聚合
  const workspace = store.getWorkspace('ws-1')
  assert.deepEqual(workspace.models['fake/m'].tags, ['栗子账本', '数据导入'])
  assert.deepEqual(workspace.models['fake/m'].sessionIds, ['s-main'])
  assert.equal(workspace.vector.length, 384)
  assert.equal(workspace.path, root)

  // 给新目录写入一个首层文件，验证跨目录检索 + 读取（不读嵌套）
  await writeFile(join(directory, 'README.md'), '# 栗子账本\n支持 CSV / Excel 账单导入与月度统计。', 'utf8')
  await mkdir(join(directory, 'nested'))
  await writeFile(join(directory, 'nested', 'secret.md'), 'SECRET', 'utf8')
  const results = searchAreas(store, '栗子账本的账单导入', { topK: 4, currentSessionId: 's-main' })
  assert.equal(results[0].sessionId, 's-main')
  assert.equal(results[0].current, true)
  assert.deepEqual(results[0].tags, ['栗子账本', '数据导入'])
  const area = await readArea(store, root, { sessionId: 's-main', maxChars: 4000 })
  assert.deepEqual(area.files, ['README.md'])
  assert.ok(area.content.includes('CSV / Excel'))
  assert.ok(!area.content.includes('SECRET'))
  assert.equal(runtimeConfig.tagInterval, 3)
})

test('目录去重：两个会话得到相同标题时，第二个目录自动 -2 且不改标题、不覆盖文件', async (t) => {
  const h = await makeHarness(t, { responses: [TITLE_REPLY, TITLE_REPLY] })
  const { root, store, calls } = h
  const first = h.createSession('s-a')
  await h.finishTurn(first, h.pushTurn(first, 1, { user: '栗子账本方案', assistant: '第一版。' }))
  const firstDir = join(root, '栗子账本第一版方案')
  await writeFile(join(firstDir, 'keep.txt'), 'FIRST', 'utf8')

  const second = h.createSession('s-b')
  await h.finishTurn(second, h.pushTurn(second, 1, { user: '再写一个栗子账本', assistant: '好的，第二版。' }))
  const secondEntry = store.getSession('s-b')
  assert.equal(secondEntry.title, '栗子账本第一版方案')
  assert.equal(secondEntry.dirName, '栗子账本第一版方案-2')
  assert.equal(secondEntry.directory, join(root, '栗子账本第一版方案-2'))
  assert.equal(second.header.cwd, join(root, '栗子账本第一版方案-2'))
  assert.equal(calls.renames[1].title, '栗子账本第一版方案')
  assert.deepEqual(calls.cwd.map((item) => item.directory).sort(), [join(root, '栗子账本第一版方案'), join(root, '栗子账本第一版方案-2')].sort())
})

test('标题 LLM 失败：用首条消息兜底生成标题/目录，仍切 cwd 并标为 fallback', async (t) => {
  const h = await makeHarness(t, { responses: [new Error('quota exceeded')] })
  const { root, store, calls, warnings } = h
  const session = h.createSession('s-fallback')
  const userText = '请帮我制定一个周末去海边露营的完整计划'
  await h.finishTurn(session, h.pushTurn(session, 1, { user: userText, assistant: '好的，这是计划。' }))
  const entry = store.getSession('s-fallback')
  assert.equal(entry.title, userText)
  assert.equal(entry.titleSource, 'fallback')
  assert.equal(entry.status, 'active')
  assert.equal(entry.directory, join(root, userText))
  assert.equal(session.header.cwd, join(root, userText))
  assert.equal(calls.cwd.length, 1)
  assert.ok(warnings.some((message) => message.includes('标题生成失败')))
  // 没有配置标签间隔时第 1 轮不触发词条
  assert.equal(calls.llm.length, 1)
})

test('切换 cwd 失败（agent 已释放）→ pending 带错误；下一轮先补切 cwd 再正常提炼词条', async (t) => {
  const h = await makeHarness(t, {
    responses: [TITLE_REPLY, '{"tags":["目录切换","重试成功"]}'],
  })
  const { root, store, service, calls } = h
  const session = h.createSession('s-retry')
  const end1 = h.pushTurn(session, 1, { user: '设计栗子账本', assistant: '先设计三张表。' })
  h.alive.delete('s-retry') // 模拟 turn/end 时 agent 已被释放
  await h.finishTurn(session, end1)

  let entry = store.getSession('s-retry')
  assert.equal(entry.status, 'pending')
  assert.equal(entry.title, '栗子账本第一版方案')
  assert.equal(entry.directory, join(root, '栗子账本第一版方案'))
  assert.equal(calls.cwd.length, 0)
  assert.equal(session.header.cwd, root)
  assert.match(entry.lastError, /无法切换工作目录/)
  let status = service.getStatus()
  assert.equal(status.totals.sessions, 1)
  assert.equal(status.totals.activeSessions, 0)
  assert.equal(status.pending.length, 1)
  assert.equal(status.pending[0].id, 's-retry')
  assert.match(status.pending[0].error, /无法切换/)
  assert.equal(status.recentSessions.length, 0)

  // 第 2 轮 agent 恢复：不重新生成标题，只补切 cwd
  h.alive.add('s-retry')
  const end2 = h.pushTurn(session, 2, { user: '继续', assistant: '好的，继续。' })
  await h.finishTurn(session, end2)
  entry = store.getSession('s-retry')
  assert.equal(entry.status, 'active')
  assert.equal(entry.lastError, '')
  assert.equal(calls.llm.length, 1, '补切 cwd 不应重复调用标题模型')
  assert.equal(calls.renames.length, 1)
  assert.equal(calls.cwd.length, 1)
  assert.equal(session.header.cwd, join(root, '栗子账本第一版方案'))
  assert.equal(entry.tags.length, 0, '第 2 轮尚未到 3 轮间隔')

  // 第 3 轮正常提炼词条
  const end3 = h.pushTurn(session, 3, { user: '加统计', assistant: '已加统计页。' })
  await h.finishTurn(session, end3)
  entry = store.getSession('s-retry')
  assert.deepEqual(entry.tags.map((tag) => tag.text), ['目录切换', '重试成功'])
  assert.equal(calls.llm.length, 2)
  assert.equal(service.getStatus().pending.length, 0)
})

test('可选的摘要模型配置优先于当前对话模型', async (t) => {
  const h = await makeHarness(t, {
    responses: [TITLE_REPLY],
    config: { llmProvider: 'cfg-provider', llmModel: 'cfg-model' },
  })
  const { store, calls } = h
  const session = h.createSession('s-route')
  await h.finishTurn(session, h.pushTurn(session, 1, { user: '栗子账本', assistant: '好的。' }))
  assert.equal(calls.llm[0].provider, 'cfg-provider')
  assert.equal(calls.llm[0].model, 'cfg-model')
  assert.equal(store.getSession('s-route').modelKey, 'cfg-provider/cfg-model')
  assert.deepEqual(store.getWorkspace('ws-1').models['cfg-provider/cfg-model'].sessionIds, ['s-route'])
})

test('tagInterval=0 关闭词条；非法标签下轮重试；多轮后只在满足间隔时调用', async (t) => {
  const off = await makeHarness(t, { responses: [TITLE_REPLY], config: { tagInterval: 0 } })
  const s1 = off.createSession('s-off')
  await off.finishTurn(s1, off.pushTurn(s1, 1, { user: '栗子账本', assistant: '好。' }))
  await off.finishTurn(s1, off.pushTurn(s1, 2, { user: '继续', assistant: '好。' }))
  await off.finishTurn(s1, off.pushTurn(s1, 3, { user: '继续', assistant: '好。' }))
  assert.equal(off.calls.llm.length, 1)
  assert.equal(off.store.getSession('s-off').tags.length, 0)
  assert.deepEqual(off.service.getStatus().pending, [])

  const retry = await makeHarness(t, {
    responses: [TITLE_REPLY, '不是合法标签', '{"tags":["最终标签"]}'],
  })
  const s2 = retry.createSession('s-tags-retry')
  for (const [turn, text] of [[1, '栗子账本'], [2, '继续'], [3, '继续'], [4, '继续']]) {
    await retry.finishTurn(s2, retry.pushTurn(s2, turn, { user: text, assistant: `第${turn}轮回答` }))
  }
  const entry = retry.store.getSession('s-tags-retry')
  assert.equal(entry.status, 'active')
  assert.deepEqual(entry.tags.map((tag) => tag.text), ['最终标签'])
  assert.equal(entry.lastTagTurn, 4)
  assert.deepEqual(retry.calls.llm.map((call) => call.purpose), [
    'smart-workspace-title', 'smart-workspace-tags', 'smart-workspace-tags',
  ])
  assert.ok(retry.warnings.some((message) => message.includes('词条提炼失败')))
  assert.deepEqual(retry.service.getStatus().pending, [])
})

test('忽略旧会话、非根目录会话、子代理；中断/失败轮次不触发', async (t) => {
  const h = await makeHarness(t, { responses: [TITLE_REPLY], existing: [{ id: 's-old', cwd: 'D:\\智能工作区', createdAt: Date.now() - 10000 }] })
  const { store, calls, root } = h
  const old = h.createSession('s-old', { createdAt: Date.now() - 10000 })
  await h.finishTurn(old, h.pushTurn(old, 1, { user: '旧会话', assistant: '已存在', time: Date.now() - 10000 }))
  assert.equal(store.listSessions().length, 0)
  assert.equal(calls.llm.length, 0)

  const elsewhere = await mkdtemp(join(tmpdir(), 'dsh-sw-other-'))
  t.after(() => rm(elsewhere, { recursive: true, force: true }))
  const outside = h.createSession('s-out', { cwd: elsewhere })
  await h.finishTurn(outside, h.pushTurn(outside, 1, { user: '别处', assistant: '不在根目录' }))
  assert.equal(store.getSession('s-out'), undefined)

  const sub = h.createSession('s-sub', { origin: 'subagent' })
  await h.finishTurn(sub, h.pushTurn(sub, 1, { user: '子任务', assistant: '完成' }))
  assert.equal(store.getSession('s-sub'), undefined)

  const seeded = h.createSession('s-seeded', { isSeeded: true })
  await h.finishTurn(seeded, h.pushTurn(seeded, 1, { user: '种子', assistant: '完成' }))
  assert.equal(store.getSession('s-seeded'), undefined)

  const aborted = h.createSession('s-abort')
  await h.finishTurn(aborted, h.pushTurn(aborted, 1, { user: '中止', assistant: '一半', endKind: 'aborted' }))
  assert.equal(store.getSession('s-abort'), undefined)
  assert.equal(calls.llm.length, 0)
  assert.equal(root.endsWith('root'), true)

  // 非 turn/end 事件与缺少 turn 的事件被安全忽略
  h.handlers.get('session/event')?.(aborted, { type: 'assistant/message', data: {} })
  h.handlers.get('session/event')?.(aborted, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await h.service.flush()
  assert.equal(store.listSessions().length, 0)
})

test('回归：复用插件启动前的空草稿发首条消息时仍正常接管并命名', async (t) => {
  const oldDraft = { id: 's-draft', cwd: 'D:\\智能工作区', createdAt: Date.now() - 120000 }
  const h = await makeHarness(t, { responses: [TITLE_REPLY], existing: [oldDraft] })
  const { store, calls, root, service } = h
  // 草稿在插件启动前就存在，但第一条真人消息是现在才发出的。
  const session = h.createSession('s-draft', { createdAt: oldDraft.createdAt })
  await h.finishTurn(session, h.pushTurn(session, 1, { user: '规划一场周末露营', assistant: '可以，先列出装备清单。' }))
  const entry = store.getSession('s-draft')
  assert.ok(entry, '旧草稿的新对话应进入状态')
  assert.equal(entry.status, 'active')
  assert.equal(entry.title, '栗子账本第一版方案')
  assert.equal(entry.directory, join(root, '栗子账本第一版方案'))
  assert.equal(calls.llm.length, 1)
  assert.equal(service.getStatus().totals.activeSessions, 1)
})

test('模型无法确定时用首条消息兜底；stop 后不再处理新事件并落盘', async (t) => {
  const h = await makeHarness(t, { responses: [TITLE_REPLY] })
  const { store, calls } = h
  const session = h.createSession('s-noroute')
  // 直接改 agent.model.current 与事件 source 来模拟无法确定路由
  const realAgent = h.service.ctx.agents.get('s-noroute')
  realAgent.model.current = () => ({})
  const events = h.eventsById.get('s-noroute')
  events.push({ type: 'user/message', seq: 1, data: { turn: 1, message: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '没有模型信息的第一条消息' }] } } })
  events.push({ type: 'assistant/message', seq: 2, data: { turn: 1, message: { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '兜底回答' }] } } })
  const end = { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'completed' } } }
  events.push(end)
  await h.finishTurn(session, end)
  const entry = store.getSession('s-noroute')
  assert.equal(entry.title, '没有模型信息的第一条消息')
  assert.equal(entry.titleSource, 'fallback')
  assert.equal(entry.modelKey, 'unknown')
  assert.equal(entry.status, 'active')
  assert.equal(calls.llm.length, 0)

  await h.service.stop()
  const end2 = h.pushTurn(session, 2, { user: '停止后', assistant: '不应处理' })
  h.handlers.get('session/event')?.(session, end2)
  await h.service.flush()
  assert.equal(store.getSession('s-noroute').tags.length, 0)
  assert.equal(calls.llm.length, 0)
  await h.store.flush()
})

test('新式 home 会话：首轮前写入的产物与标题目录指向同一物理目录，索引/工具都返回标题目录', async (t) => {
  const h = await makeHarness(t, { responses: [TITLE_REPLY] })
  const { root, store, calls } = h
  const id = 's-home'
  const home = await ensureSessionHome(root, id)
  const session = h.createSession(id, { cwd: home })
  // 模拟 Univer 或文件工具在首轮标题生成之前就按 header.cwd 写入真实产物。
  await writeFile(join(home, 'first-turn.md'), '# 第一轮产物\n在标题尚未生成时写下。', 'utf8')
  await mkdir(join(home, 'nested'))
  await writeFile(join(home, 'nested', 'secret.md'), 'SECRET', 'utf8')

  await h.finishTurn(session, h.pushTurn(session, 1, {
    user: '做一个家庭账本，记录收支。', assistant: '第一轮已完成，文件已生成。',
  }))
  const titleDir = join(root, '栗子账本第一版方案')
  const entry = store.getSession(id)
  assert.equal(entry.status, 'active')
  assert.equal(entry.directory, titleDir)
  assert.equal(session.header.cwd, home, '真实 DSH 中 header.cwd 固定为 home，不随 workingDirectory 切换')
  assert.equal(calls.cwd.length, 1)
  assert.equal(calls.cwd[0].directory, titleDir)
  assert.equal((await lstat(titleDir)).isSymbolicLink(), true, '标题目录应为指向 home 的 junction/符号链接')
  assert.equal((await stat(join(titleDir, 'first-turn.md'))).isFile(), true, '标题目录必须能看到首轮产物')
  assert.equal((await stat(home)).isDirectory(), true)

  // 用户/模型后续通过标题目录写入，落到同一个 home；从 home 能看到。
  await writeFile(join(titleDir, 'second-turn.md'), '通过标题目录写入。', 'utf8')
  assert.equal((await stat(join(home, 'second-turn.md'))).isFile(), true)

  const area = await readArea(store, root, { sessionId: id, maxChars: 4000 })
  assert.equal(area.directory, titleDir, '工具展示索引里的标题目录路径')
  assert.ok(samePath(area.homeDirectory, home), '读取结果同时暴露真实物理 home')
  assert.deepEqual(area.files, ['first-turn.md', 'second-turn.md'])
  assert.ok(area.content.includes('第一轮产物'))
  assert.ok(!area.content.includes('SECRET'), '只读一层，不递归 nested')

  const byDir = await readArea(store, root, { directory: titleDir, maxChars: 4000 })
  assert.equal(byDir.directory, titleDir)
  assert.deepEqual(byDir.files, ['first-turn.md', 'second-turn.md'])
  const byName = await readArea(store, root, { directory: '栗子账本第一版方案', maxChars: 4000 })
  assert.equal(byName.directory, titleDir)
  assert.ok(byName.content.includes('通过标题目录写入'))

  // 隐藏目录本身/嵌套目录仍拒绝；但受管 home 可直接读取（搜索、sessionId、home 路径结果一致）。
  await assert.rejects(readArea(store, root, { directory: join(root, '.smart-workspace') }), /隐藏工作目录/)
  const byHome = await readArea(store, root, { directory: home, maxChars: 4000 })
  assert.ok(samePath(byHome.homeDirectory, home))
  assert.deepEqual(byHome.files, ['first-turn.md', 'second-turn.md'])
  await assert.rejects(readArea(store, root, { directory: join(home, 'nested') }), /嵌套子目录/)
  await assert.rejects(readArea(store, root, { directory: join(root, '..') }), /直接子目录/)
  const results = searchAreas(store, '栗子账本 家庭收支', { topK: 1, currentSessionId: id })
  assert.equal(results[0].sessionId, id)
  assert.equal(results[0].directory, titleDir)
  assert.ok(samePath(results[0].homeDirectory, home))

  // 三轮标签与读取继续在 home/标题链接上工作，不重复建目录或改名。
  const end2 = h.pushTurn(session, 2, { user: '继续', assistant: '继续。' })
  await h.finishTurn(session, end2)
  const end3 = h.pushTurn(session, 3, { user: '加统计', assistant: '已加统计页。' })
  await h.finishTurn(session, end3)
  assert.equal(calls.renames.length, 1)
  assert.equal(calls.cwd.length, 1)
  assert.equal(store.getSession(id).directory, titleDir)
})

test('旧状态回填 home：v0.2.5 的 active 记录补全物理 home，标题链接缺失时搜索与读取仍一致', async (t) => {
  const h = await makeHarness(t)
  const { root, store, calls } = h
  const id = '1388bf86-legacy'
  const home = await ensureSessionHome(root, id)
  const titleDir = join(root, '股市速览单页PPT生成')
  await writeFile(join(home, 'page-01.svg'), '<svg>第一页</svg>', 'utf8')
  await mkdir(join(home, 'renders'))
  await writeFile(join(home, 'renders', 'secret.svg'), 'SECRET', 'utf8')
  await store.trackSession({ id, workspaceId: 'ws-1', createdAt: Date.parse('2026-12-25T13:14:50Z') })
  // 模拟旧版 state：有标题目录与 home 实体，但记录里没有 home 字段，根下链接也不存在。
  store.updateSessionTitle(id, {
    title: '股市速览单页PPT生成', summary: '生成股市速览单页 PPT。', dirName: '股市速览单页PPT生成', directory: titleDir, titleSource: 'llm',
  })
  store.addSessionTags(id, ['股市速览', '单页PPT'], 3)
  store.setSessionActive(id)
  assert.equal(store.getSession(id).home, '')
  assert.equal(store.getWorkspace('ws-1').sessions[id].homeDirectory, titleDir, '未回填前索引只有标题目录')

  const repaired = await h.service.backfillSessionHomes()
  assert.equal(repaired, 1)
  assert.ok(samePath(store.getSession(id).home, home))
  assert.ok(samePath(store.getWorkspace('ws-1').sessions[id].homeDirectory, home))
  assert.equal(await h.service.backfillSessionHomes(), 0, '回填幂等，不重复写盘')
  assert.equal(calls.cwd.length, 0, '回填只修元数据，不触碰会话 cwd')

  const results = searchAreas(store, '股市速览 单页PPT', { topK: 4 })
  assert.equal(results[0].sessionId, id)
  assert.ok(samePath(results[0].directory, titleDir))
  assert.ok(samePath(results[0].homeDirectory, home), '索引现在同时给出真实物理 home')

  // 根下标题链接尚未建立：按 sessionId、标题名或索引里的标题目录读取，都应自动回退到 home。
  const bySession = await readArea(store, root, { sessionId: id, maxChars: 4000 })
  assert.deepEqual(bySession.files, ['page-01.svg'])
  assert.ok(bySession.content.includes('第一页'))
  assert.ok(!bySession.content.includes('SECRET'))
  assert.ok(samePath(bySession.homeDirectory, home))
  const byTitle = await readArea(store, root, { directory: titleDir, maxChars: 4000 })
  assert.deepEqual(byTitle.files, ['page-01.svg'])
  assert.ok(samePath(byTitle.homeDirectory, home))
  const byHome = await readArea(store, root, { directory: home, maxChars: 4000 })
  assert.deepEqual(byHome.files, ['page-01.svg'])

  // 链接恢复后，按 sessionId/标题读取展示标题目录，同时保留真实 home 字段。
  await ensureSessionHome(root, id)
  const { linkTitleDirectory } = await import('../lib/session-home.js')
  await linkTitleDirectory(root, id, titleDir)
  const linked = await readArea(store, root, { sessionId: id, maxChars: 4000 })
  assert.ok(samePath(linked.directory, titleDir))
  assert.ok(samePath(linked.homeDirectory, home))
  assert.deepEqual(linked.files, ['page-01.svg'])
})

test('删除索引：只移出索引与统计，真实标题目录/home/文件保留，继续对话不重新收录也不重复建目录', async (t) => {
  const h = await makeHarness(t, {
    responses: [TITLE_REPLY, '{"tags":["栗子账本","数据导入"]}'],
    config: { tagInterval: 1 },
  })
  const { root, store, service, calls } = h
  const id = 's-del'
  const home = await ensureSessionHome(root, id)
  const session = h.createSession(id, { cwd: home })
  await writeFile(join(home, 'first-turn.md'), '# 第一轮产物\n标题生成前写入。', 'utf8')

  await h.finishTurn(session, h.pushTurn(session, 1, {
    user: '帮我设计一个栗子账本，要能导入账单并自动分类。', assistant: '可以，先设计三张表，再实现账单导入。',
  }))
  const entry = store.getSession(id)
  const titleDir = join(root, '栗子账本第一版方案')
  assert.equal(entry.directory, titleDir)
  assert.equal(entry.home, home)
  assert.equal(entry.indexed, true)
  assert.equal(entry.tags.length, 2)
  assert.equal(calls.llm.length, 2, '首轮标题 + 词条（间隔 1）')
  assert.equal((await lstat(titleDir)).isSymbolicLink(), true)
  assert.equal(searchAreas(store, '栗子账本 数据导入', { topK: 4 }).some((item) => item.sessionId === id), true)
  assert.equal(service.getStatus().recentSessions.length, 1)
  assert.equal(service.getStatus().totals.sessions, 1)
  assert.equal(service.getStatus().totals.tags, 2)

  // 删除索引：只动后端索引，不碰文件系统。
  store.forgetSession(id)
  await store.flush()
  const status = service.getStatus()
  assert.equal(status.totals.sessions, 0)
  assert.equal(status.totals.activeSessions, 0)
  assert.equal(status.totals.tags, 0)
  assert.equal(status.totals.workspaces, 0)
  assert.equal(status.recentSessions.length, 0)
  assert.equal(status.pending.length, 0)
  assert.equal(searchAreas(store, '栗子账本 数据导入', { topK: 4 }).some((item) => item.sessionId === id), false)
  assert.equal((await lstat(titleDir)).isSymbolicLink(), true, '标题目录链接仍在')
  assert.equal(await readFile(join(titleDir, 'first-turn.md'), 'utf8'), '# 第一轮产物\n标题生成前写入。')
  assert.equal((await stat(home)).isDirectory(), true, '物理 home 仍在')

  // 继续对话：不调用模型、不重新收录、不重复生成 -2 目录。
  const llmCallsBefore = calls.llm.length
  await h.finishTurn(session, h.pushTurn(session, 2, {
    user: '再加一个月度统计页。', assistant: '好的，月度统计页包含趋势与分类占比。',
  }))
  assert.equal(calls.llm.length, llmCallsBefore, '已删除索引的会话不再触发标题/词条模型调用')
  assert.equal(store.getSession(id).indexed, false)
  assert.equal(store.getSession(id).directory, titleDir)
  assert.deepEqual(store.getSession(id).tags, [])
  assert.equal(searchAreas(store, '月度统计 栗子账本', { topK: 4 }).length, 0)
  assert.deepEqual((await readdir(root)).filter((name) => name.includes('栗子账本')), ['栗子账本第一版方案'], '不会重复创建 -2 目录')
  assert.equal(service.getStatus().recentSessions.length, 0)
  assert.equal(service.getStatus().totals.sessions, 0)
})
