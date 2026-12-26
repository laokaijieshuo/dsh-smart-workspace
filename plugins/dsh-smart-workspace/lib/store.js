// 插件后端持久化：会话/工作区/词条/向量索引，保存在 ~/.dsh/smart-workspace/state.json。
// 纯数据层，不依赖 DSH 服务，便于单测。写盘串行合并并原子替换。
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { embedText } from './vector.js'
import { tagsToText } from './parsing.js'
import { VECTOR_MODEL } from './vector.js'

const STATE_VERSION = 1
const MAX_TAGS_PER_SESSION = 32

function nowIso() {
  return new Date().toISOString()
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asString(value, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

function asNumber(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function emptyState() {
  return {
    version: STATE_VERSION,
    vectorModel: VECTOR_MODEL,
    rootDirectory: '',
    workspaceId: '',
    workspaceTitle: '智能工作区',
    sessions: {},
    workspaces: {},
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
}

function normalizeTag(tag) {
  if (typeof tag === 'string') return { text: tag.trim(), turn: 0, at: '' }
  if (!isRecord(tag) || typeof tag.text !== 'string') return null
  return { text: tag.text.trim(), turn: asNumber(tag.turn, 0), at: asString(tag.at) }
}

function normalizeState(input) {
  const state = emptyState()
  if (!isRecord(input)) return state
  state.version = STATE_VERSION
  state.vectorModel = asString(input.vectorModel, '')
  state.rootDirectory = asString(input.rootDirectory)
  state.workspaceId = asString(input.workspaceId)
  state.workspaceTitle = asString(input.workspaceTitle, '智能工作区')
  state.createdAt = asString(input.createdAt, state.createdAt)
  state.updatedAt = asString(input.updatedAt, state.updatedAt)
  for (const [id, raw] of Object.entries(isRecord(input.sessions) ? input.sessions : {})) {
    if (!isRecord(raw)) continue
    const tags = []
    const seen = new Set()
    for (const item of Array.isArray(raw.tags) ? raw.tags : []) {
      const tag = normalizeTag(item)
      if (!tag || !tag.text) continue
      const key = tag.text.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      tags.push(tag)
    }
    state.sessions[id] = {
      id: asString(raw.id, id),
      workspaceId: asString(raw.workspaceId, state.workspaceId || 'smart-workspace'),
      modelKey: asString(raw.modelKey, 'unknown'),
      provider: asString(raw.provider),
      model: asString(raw.model),
      status: asString(raw.status, 'pending'),
      title: asString(raw.title),
      summary: asString(raw.summary),
      dirName: asString(raw.dirName),
      directory: asString(raw.directory),
      home: asString(raw.home),
      titleSource: asString(raw.titleSource, ''),
      tags: tags.slice(-MAX_TAGS_PER_SESSION),
      createdAt: asString(raw.createdAt),
      updatedAt: asString(raw.updatedAt, asString(raw.createdAt)),
      titledAt: asString(raw.titledAt),
      lastTagTurn: Math.max(0, asNumber(raw.lastTagTurn, 0)),
      lastTagAt: asString(raw.lastTagAt),
      lastError: asString(raw.lastError),
      // 用户删除过索引的会话：记录保留（目录名、home、原生工作区归属都不受影响），
      // 但不再参与检索、最近会话与统计；真实文件夹永远不会被这里触碰。
      indexed: raw.indexed !== false,
      forgottenAt: asString(raw.forgottenAt),
    }
  }
  // workspaces 是派生索引；加载后按当前向量模型重建，避免使用过期格式。
  state.workspaces = {}
  return state
}

function sessionIndexText(session) {
  const parts = [session.title, session.summary, tagsToText(session.tags)]
  return parts.filter(Boolean).join('\n')
}

export class SmartWorkspaceStore {
  /**
   * @param {string} filePath
   * @param {{ logger?: { info?: Function, warn?: Function, error?: Function } }} [options]
   */
  constructor(filePath, options = {}) {
    this.filePath = filePath
    this.logger = options.logger ?? {}
    this.state = emptyState()
    this.loaded = false
    this._writeChain = Promise.resolve()
    this._pendingWrite = null
    this._closed = false
    // 工作区向量缓存：只有聚合文本变化时才重新 embed，会话模型/状态等元数据更新不触发重算。
    this._workspaceVectorCache = new Map()
  }

  async load() {
    if (this.loaded) return this.state
    try {
      const raw = await readFile(this.filePath, 'utf8')
      const parsed = JSON.parse(raw)
      this.state = normalizeState(parsed)
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        this.logger.warn?.(`smart-workspace: 状态文件不可读，将备份后重建：${String(error?.message ?? error)}`)
        await this._backupCorruptFile()
      }
      this.state = emptyState()
    }
    this.loaded = true
    if (this.state.vectorModel !== VECTOR_MODEL) {
      this.state.vectorModel = VECTOR_MODEL
      this.rebuildIndexes()
      this.scheduleSave()
    } else {
      this.rebuildIndexes()
    }
    return this.state
  }

  async _backupCorruptFile() {
    try {
      await rename(this.filePath, `${this.filePath}.corrupt-${Date.now()}`)
    } catch {
      // 备份失败不影响重建。
    }
  }

  /** 同步重建会话向量与工作区聚合索引（纯内存计算）。 */
  rebuildIndexes() {
    const workspaceTitle = this.state.workspaceTitle || '智能工作区'
    const workspaces = {}
    for (const session of Object.values(this.state.sessions)) {
      if (session.status !== 'active' || session.indexed === false) continue
      const workspaceId = session.workspaceId || this.state.workspaceId || 'smart-workspace'
      let workspace = workspaces[workspaceId]
      if (!workspace) {
        workspace = {
          workspaceId,
          title: workspaceTitle,
          path: this.state.rootDirectory,
          sessions: {},
          models: {},
          vector: [],
          createdAt: session.createdAt || nowIso(),
          updatedAt: session.updatedAt || session.createdAt || '',
        }
        workspaces[workspaceId] = workspace
      }
      const tagTexts = session.tags.map((tag) => tag.text).filter(Boolean)
      workspace.sessions[session.id] = {
        id: session.id,
        title: session.title,
        summary: session.summary,
        dirName: session.dirName,
        directory: session.directory,
        home: session.home,
        homeDirectory: session.home || session.directory,
        modelKey: session.modelKey,
        tags: tagTexts,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
      }
      const modelKey = session.modelKey || 'unknown'
      const model = workspace.models[modelKey] ?? { modelKey, provider: session.provider, model: session.model, tags: [], sessionIds: [], updatedAt: '' }
      model.sessionIds.push(session.id)
      for (const tag of tagTexts) {
        if (!model.tags.includes(tag)) model.tags.push(tag)
      }
      if (session.updatedAt > (model.updatedAt || '')) model.updatedAt = session.updatedAt
      workspace.models[modelKey] = model
      if (session.updatedAt > (workspace.updatedAt || '')) workspace.updatedAt = session.updatedAt
    }
    for (const workspace of Object.values(workspaces)) {
      const parts = [workspace.title]
      for (const session of Object.values(workspace.sessions)) {
        parts.push(session.title, session.summary, session.tags.join(' '))
      }
      const source = parts.filter(Boolean).join('\n')
      const cached = this._workspaceVectorCache.get(workspace.workspaceId)
      if (cached && cached.source === source) {
        workspace.vector = cached.vector
      } else {
        workspace.vector = embedText(source)
        this._workspaceVectorCache.set(workspace.workspaceId, { source, vector: workspace.vector })
      }
    }
    this.state.workspaces = workspaces
  }

  /** 取得某工作区下已占用的目录名（大小写不敏感由调用方处理）。 */
  takenDirectoryNames() {
    const names = new Set()
    for (const session of Object.values(this.state.sessions)) {
      if (session.dirName) names.add(session.dirName)
    }
    return names
  }

  getSession(id) {
    return this.state.sessions[id]
  }

  hasSession(id) {
    return Boolean(this.state.sessions[id])
  }

  listSessions() {
    return Object.values(this.state.sessions)
  }

  getWorkspace(workspaceId) {
    return this.state.workspaces[workspaceId]
  }

  listWorkspaces() {
    return Object.values(this.state.workspaces)
  }

  updateWorkspaceMeta({ rootDirectory, workspaceId, workspaceTitle }) {
    let changed = false
    if (rootDirectory && this.state.rootDirectory !== rootDirectory) {
      this.state.rootDirectory = rootDirectory
      changed = true
    }
    if (workspaceId && this.state.workspaceId !== workspaceId) {
      this.state.workspaceId = workspaceId
      changed = true
    }
    if (workspaceTitle && this.state.workspaceTitle !== workspaceTitle) {
      this.state.workspaceTitle = workspaceTitle
      changed = true
    }
    if (changed) {
      this.rebuildIndexes()
      this.scheduleSave()
    }
    return changed
  }

  /**
   * 标记一个刚创建、位于智能工作区根目录的对话为待处理。
   * 已存在（例如插件重载后再次收到 session/created）时不覆盖。
   */
  async trackSession({ id, workspaceId, createdAt, provider, model, home }) {
    if (!id || this.state.sessions[id]) return this.state.sessions[id]
    const at = new Date(asNumber(createdAt, Date.now())).toISOString()
    const session = {
      id,
      workspaceId: workspaceId || this.state.workspaceId || 'smart-workspace',
      modelKey: provider && model ? `${provider}/${model}` : 'unknown',
      provider: provider || '',
      model: model || '',
      status: 'pending',
      title: '',
      summary: '',
      dirName: '',
      directory: '',
      home: home || '',
      titleSource: '',
      tags: [],
      createdAt: at,
      updatedAt: at,
      titledAt: '',
      lastTagTurn: 0,
      lastTagAt: '',
      lastError: '',
      indexed: true,
      forgottenAt: '',
    }
    this.state.sessions[id] = session
    this.touch()
    this.scheduleSave()
    return session
  }

  /**
   * 记录首轮标题结果。只更新元数据；目录创建与 cwd 切换由宿主完成后再 setSessionActive。
   */
  updateSessionTitle(id, { title, summary, dirName, directory, home, titleSource, modelKey }) {
    const session = this.state.sessions[id]
    if (!session) return undefined
    if (title) session.title = title
    if (summary) session.summary = summary
    if (dirName) session.dirName = dirName
    if (directory) session.directory = directory
    if (home) session.home = home
    if (titleSource) session.titleSource = titleSource
    if (modelKey) session.modelKey = modelKey
    session.titledAt = nowIso()
    session.updatedAt = nowIso()
    session.lastError = ''
    this.touch()
    this.rebuildIndexes()
    this.scheduleSave()
    return session
  }

  /**
   * 记录/回填会话的物理 home（root/.smart-workspace/homes/<sessionId>）。
   * 只修正目录元数据，不更新 updatedAt，避免旧会话被重新顶到“最近会话”前面。
   * @returns {boolean} 是否发生变化
   */
  setSessionHome(id, home) {
    const session = this.state.sessions[id]
    if (!session || !home || session.home === home) return false
    session.home = home
    this.touch()
    this.rebuildIndexes()
    this.scheduleSave()
    return true
  }

  setSessionModel(id, { provider, model }) {
    const session = this.state.sessions[id]
    if (!session || (session.provider === provider && session.model === model)) return
    session.provider = provider || session.provider
    session.model = model || session.model
    if (provider && model) session.modelKey = `${provider}/${model}`
    session.updatedAt = nowIso()
    this.touch()
    this.rebuildIndexes()
    this.scheduleSave()
  }

  setSessionActive(id) {
    const session = this.state.sessions[id]
    if (!session) return undefined
    session.status = 'active'
    session.lastError = ''
    session.updatedAt = nowIso()
    this.touch()
    this.rebuildIndexes()
    this.scheduleSave()
    return session
  }

  setSessionError(id, message) {
    const session = this.state.sessions[id]
    if (!session) return
    session.lastError = String(message ?? '').slice(0, 500)
    session.updatedAt = nowIso()
    this.touch()
    this.scheduleSave()
  }

  /**
   * 合并新标签（大小写不敏感去重），记录 lastTagTurn，并重建向量索引。
   * @returns {string[]} 实际新增的标签
   */
  addSessionTags(id, tags, turn) {
    const session = this.state.sessions[id]
    if (!session) return []
    const added = []
    const existing = new Set(session.tags.map((tag) => tag.text.toLowerCase()))
    for (const raw of tags ?? []) {
      const text = String(raw ?? '').trim()
      if (!text) continue
      const key = text.toLowerCase()
      if (existing.has(key)) continue
      existing.add(key)
      session.tags.push({ text, turn: asNumber(turn, 0), at: nowIso() })
      added.push(text)
    }
    if (session.tags.length > MAX_TAGS_PER_SESSION) {
      session.tags = session.tags.slice(-MAX_TAGS_PER_SESSION)
    }
    session.lastTagTurn = Math.max(session.lastTagTurn, asNumber(turn, 0))
    session.lastTagAt = nowIso()
    session.updatedAt = nowIso()
    this.touch()
    this.rebuildIndexes()
    this.scheduleSave()
    return added
  }

  /**
   * 只删除某个会话的向量索引：清空摘要与词条、把它从检索/最近会话/统计中移除，
   * 并重建工作区聚合向量。不触碰文件系统，也不删除真实文件夹、home 或标题目录链接；
   * 记录会保留 indexed=false 标记，后续继续对话不会自动把索引加回来，重启后依然有效。
   * @returns {object | undefined} 被移除索引的会话记录；会话不存在时返回 undefined
   */
  forgetSession(id) {
    const session = this.state.sessions[id]
    if (!session) return undefined
    const already = session.indexed === false
    session.indexed = false
    session.summary = ''
    session.tags = []
    session.lastTagTurn = 0
    session.lastTagAt = ''
    session.lastError = ''
    if (!already) session.forgottenAt = nowIso()
    this.touch()
    this.rebuildIndexes()
    this.scheduleSave()
    return session
  }

  touch() {
    this.state.updatedAt = nowIso()
  }

  /** 串行合并写盘。返回的 Promise 只代表当前排到的写盘已完成。 */
  scheduleSave() {
    if (this._closed) return Promise.resolve()
    if (this._pendingWrite) return this._pendingWrite
    this._pendingWrite = this._writeChain.then(async () => {
      // 等本轮同步修改结束再序列化，合并多次状态变更。
      this._pendingWrite = null
      await this._writeNow()
    }).catch((error) => {
      this.logger.warn?.(`smart-workspace: 写入状态失败：${String(error?.message ?? error)}`)
    })
    this._writeChain = this._pendingWrite
    return this._pendingWrite
  }

  async _writeNow() {
    const target = this.filePath
    await mkdir(dirname(target), { recursive: true })
    const tmp = `${target}.tmp-${process.pid}-${Date.now()}`
    const body = `${JSON.stringify(this.state, null, 2)}\n`
    await writeFile(tmp, body, 'utf8')
    try {
      await rename(tmp, target)
    } catch (error) {
      // Windows 上目标被短暂占用时，退回先删后改名（数据已在 tmp 完整写入）。
      await unlink(target).catch(() => {})
      await rename(tmp, target).catch(async () => {
        await writeFile(target, body, 'utf8')
        await unlink(tmp).catch(() => {})
      })
    }
  }

  /** 等待所有排队写入完成。 */
  async flush() {
    await this._writeChain
  }

  /** 插件卸载前调用：等待写盘并停止接收新的写盘。 */
  async close() {
    await this.flush()
    this._closed = true
  }

  /** 返回适合工具/接口输出的只读快照。 */
  snapshot() {
    return JSON.parse(JSON.stringify(this.state))
  }
}
