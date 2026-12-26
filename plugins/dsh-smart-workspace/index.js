// 智能工作区 · Host 半边。
// 把根目录注册成 DSH 原生工作区，并让在其中新建的普通对话在首轮后自动拥有
// 「模型生成的标题 / 同名子目录 / 切换后的工作目录」，每 N 轮提炼特征词条供本地向量检索。
import { homedir } from 'node:os'
import { join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import { createConfigSchema, PLUGIN_NAME, readConfig } from './lib/config.js'
import { SmartWorkspaceService } from './lib/orchestrator.js'
import { openInFileManager, resolveEntryDisplay, resolveRevealTarget } from './lib/reveal.js'
import { installSessionHomePolicy } from './lib/session-home.js'
import { SmartWorkspaceStore } from './lib/store.js'
import { defineSmartWorkspaceTools, enrichSearchResults, readArea, searchAreas } from './lib/tools.js'
import { ensureSmartWorkspace } from './lib/workspace.js'

export const name = PLUGIN_NAME

export const inject = [
  'llm',
  'sessions',
  'sessionController',
  'workspaceRegistry',
  'sessionTitle',
  'workingDirectory',
  'agents',
  'tools',
  'systemPrompt',
  'webServer',
]

// 所有字段 volatile：DSH 插件页的 Configure 表单和插件内配置卡片都能即时生效。
export const Config = createConfigSchema(z)

const BASE = '/smart-workspace'
const TOOL_GUIDANCE = [
  '【智能工作区】历史议题已按标题建目录，并在本地向量索引中保存标题、摘要和特征词条（离线）。',
  '- 用户提到以前的项目/对话，或任务可能参考别的目录时：先调用 smart_workspace_search(query) 只查索引，不读文件。',
  '- 确认需要后，只对最相关的 1–2 个结果调用 smart_workspace_read（传 sessionId）；仅读首层文本，有字符预算，不递归子目录。',
  '- 普通任务不要调用这两个工具。',
].join('\n')

function createLogger() {
  return {
    info: (...args) => console.info(...args),
    warn: (...args) => console.warn(...args),
    error: (...args) => console.error(...args),
  }
}

function json(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

async function readJsonBody(req, limitBytes = 4096) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > limitBytes) throw Object.assign(new Error('请求体过大'), { status: 413 })
    chunks.push(buffer)
  }
  if (size === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    throw Object.assign(new Error('请求体不是合法的 JSON'), { status: 400 })
  }
}

function isSameOrigin(req) {
  const origin = req.headers?.origin
  if (!origin) return true // 本机非浏览器调用（例如测试或 curl）没有 Origin
  try {
    const host = req.headers?.host
    return Boolean(host) && new URL(origin).host === host
  } catch {
    return false
  }
}

function stateFile() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'smart-workspace', 'state.json')
}

export async function apply(ctx, config) {
  const logger = createLogger()
  const store = new SmartWorkspaceStore(stateFile(), { logger })
  await store.load()

  let runtime = { root: '', title: '', workspaceId: '', config: readConfig(config) }
  let refreshChain = Promise.resolve()

  async function buildRuntime() {
    const cfg = readConfig(config)
    const next = { root: cfg.workspaceRoot, title: cfg.workspaceTitle, workspaceId: '', config: cfg }
    if (cfg.workspaceRootInvalid) logger.warn?.('[smart-workspace] workspaceRoot 不是绝对路径，已回退默认值。')
    try {
      const ensured = await ensureSmartWorkspace(ctx, {
        root: cfg.workspaceRoot,
        title: cfg.workspaceTitle,
        defaultWorkspace: cfg.defaultWorkspace,
      }, logger)
      next.root = ensured.path
      next.title = ensured.title
      next.workspaceId = ensured.id
      store.updateWorkspaceMeta({
        rootDirectory: next.root,
        workspaceId: next.workspaceId,
        workspaceTitle: next.title,
      })
    } catch (error) {
      // 工作区注册失败时插件仍可加载（配置卡片会显示错误），但不会处理会话。
      logger.warn?.(`[smart-workspace] 注册工作区失败：${String(error?.message ?? error)}`)
    }
    return next
  }

  function refreshRuntime() {
    const run = async () => {
      const next = await buildRuntime()
      runtime = next
      try { await service.backfillSessionHomes() } catch (error) {
        logger.warn?.(`[smart-workspace] 回填历史会话 home 失败：${String(error?.message ?? error)}`)
      }
      return next
    }
    refreshChain = refreshChain.then(run, run)
    return refreshChain
  }

  runtime = await buildRuntime()
  const getRuntime = () => runtime

  const service = new SmartWorkspaceService({ ctx, store, getRuntime, logger })
  try {
    const repaired = await service.backfillSessionHomes()
    if (repaired > 0) logger.info?.(`[smart-workspace] 已回填 ${repaired} 个历史会话的物理 home 路径。`)
  } catch (error) {
    logger.warn?.(`[smart-workspace] 回填历史会话 home 失败：${String(error?.message ?? error)}`)
  }

  // 0) 新会话创建前置：把物理 home 固定为会话 header.cwd（第一轮起产物即写入同一位置）。
  ctx.effect(() => installSessionHomePolicy({
    ctx,
    getRuntime,
    getSessionIds: () => Object.keys(store.state.sessions || {}),
    logger,
  }), `${PLUGIN_NAME}: session homes`)

  // 1) 工具：按需检索/读取其他工作区目录。
  ctx.effect(() => {
    const tools = defineSmartWorkspaceTools({ store, getRuntime })
    const disposers = tools.map((tool) => ctx.tools.register(tool))
    return () => { for (const dispose of disposers) { try { dispose?.() } catch { /* ignore */ } } }
  }, `${PLUGIN_NAME}: tools`)

  // 2) 系统提示：只在模型需要跨目录参考时提示它先向量筛选、再按需读取。
  ctx.effect(() => {
    if (typeof ctx.systemPrompt?.section !== 'function') return undefined
    return ctx.systemPrompt.section({
      name: 'smart-workspace',
      order: 80,
      text: () => TOOL_GUIDANCE,
    })
  }, `${PLUGIN_NAME}: guidance`)

  // 3) 状态接口：供自身配置卡片（以及客户端默认工作区逻辑）读取。
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: BASE,
    async handler(req, res) {
      try {
        const connection = ctx.get('connection')
        const rejection = connection?.requestRejection?.({ headers: req.headers })
        if (typeof rejection === 'number') return json(res, rejection, { ok: false, error: '未授权' })
        const url = new URL(req.url || '/', 'http://localhost')
        const path = decodeURIComponent(url.pathname.slice(BASE.length)) || '/'
        if (path === '/api/reveal') {
          if (req.method !== 'POST') {
            res.setHeader('allow', 'POST')
            return json(res, 405, { ok: false, error: 'method not allowed' })
          }
          if (!isSameOrigin(req)) return json(res, 403, { ok: false, error: '仅允许来自 DSH 页面的请求' })
          const contentType = String(req.headers?.['content-type'] || '').toLowerCase()
          if (!contentType.startsWith('application/json')) {
            return json(res, 415, { ok: false, error: '请使用 application/json 提交会话 ID' })
          }
          const body = await readJsonBody(req)
          const sessionId = String(body.sessionId || '').trim()
          if (!sessionId) return json(res, 400, { ok: false, error: '缺少 sessionId' })
          const entry = store.getSession(sessionId)
          const target = await resolveRevealTarget({
            root: runtime.root, sessionId, entry, logger,
          })
          await openInFileManager(target.path)
          return json(res, 200, { ok: true, opened: true, ...target })
        }
        // 删除一条本地向量索引：只清空该会话的摘要/词条并把它移出检索与统计，
        // 绝不删除真实文件夹、home 或标题目录链接。操作幂等，结果立即落盘。
        if (path === '/api/delete-index') {
          if (req.method !== 'POST') {
            res.setHeader('allow', 'POST')
            return json(res, 405, { ok: false, error: 'method not allowed' })
          }
          if (!isSameOrigin(req)) return json(res, 403, { ok: false, error: '仅允许来自 DSH 页面的请求' })
          const contentType = String(req.headers?.['content-type'] || '').toLowerCase()
          if (!contentType.startsWith('application/json')) {
            return json(res, 415, { ok: false, error: '请使用 application/json 提交会话 ID' })
          }
          const body = await readJsonBody(req)
          const sessionId = String(body.sessionId || '').trim()
          if (!sessionId) return json(res, 400, { ok: false, error: '缺少 sessionId' })
          const entry = store.getSession(sessionId)
          if (!entry) return json(res, 404, { ok: false, error: '索引中没有这个会话（可能已被删除）' })
          const wasIndexed = entry.indexed !== false
          const directory = entry.directory || ''
          store.forgetSession(sessionId)
          await store.flush()
          return json(res, 200, {
            ok: true,
            sessionId,
            removed: wasIndexed,
            folderKept: true,
            directory,
          })
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.setHeader('allow', 'GET, HEAD')
          return json(res, 405, { ok: false, error: 'method not allowed' })
        }
        if (path === '/api/status' || path === '/api/health') {
          const status = service.getStatus()
          status.recentSessions = await Promise.all((status.recentSessions ?? []).map(async (item) => {
            const view = await resolveEntryDisplay({
              root: runtime.root, sessionId: item.id, entry: store.getSession(item.id), logger,
            })
            return { ...item, ...view }
          }))
          return json(res, 200, {
            ...status,
            serverTime: new Date().toISOString(),
            stateFile: store.filePath,
          })
        }
        // 供配置卡片做「实时查阅」：只返回索引匹配的目录，不读取文件内容。
        if (path === '/api/search') {
          const query = String(url.searchParams.get('q') || '').trim()
          if (!query) return json(res, 400, { ok: false, error: '请先输入要查找的主题或关键词' })
          const topK = Math.min(8, Math.max(1, Number(url.searchParams.get('topK')) || 4))
          const raw = searchAreas(store, query, {
            topK,
            currentSessionId: url.searchParams.get('sessionId') || '',
          })
          const results = await enrichSearchResults(store, runtime.root, raw, logger)
          return json(res, 200, { ok: true, query, results })
        }
        // 供配置卡片按需读取某一个目标目录的首层文本（预算受设置约束，不递归子目录）。
        if (path === '/api/read') {
          const directory = String(url.searchParams.get('directory') || '').trim()
          const sessionId = String(url.searchParams.get('sessionId') || '').trim()
          if (!directory && !sessionId) return json(res, 400, { ok: false, error: '请指定要读取的目录' })
          const configured = runtime.config.maxReadChars
          const requested = Number(url.searchParams.get('maxChars'))
          const budget = Number.isFinite(requested) && requested > 0
            ? Math.min(configured, Math.floor(requested))
            : configured
          const area = await readArea(store, runtime.root, { directory, sessionId, maxChars: budget })
          return json(res, 200, { ok: true, ...area })
        }
        return json(res, 404, { ok: false, error: 'not found' })
      } catch (error) {
        return json(res, Number.isInteger(error?.status) ? error.status : 500, { ok: false, error: String(error?.message ?? error) })
      }
    },
  }), `${PLUGIN_NAME}: routes`)

  // 4) 配置热更新：volatile 字段保存后重建运行时（必要时注册新根目录/调整默认排序）。
  ctx.effect(() => ctx.on('loader/volatile-update', () => {
    refreshRuntime().catch((error) => logger.warn?.(`[smart-workspace] 刷新配置失败：${String(error?.message ?? error)}`))
  }), `${PLUGIN_NAME}: config refresh`)

  // 5) 会话监听：新对话标题→目录→cwd；每 N 轮标签。卸载时等当前任务收尾并落盘。
  ctx.effect(() => {
    service.start()
    return async () => {
      await service.stop()
      await store.close()
    }
  }, `${PLUGIN_NAME}: session watcher`)
}
