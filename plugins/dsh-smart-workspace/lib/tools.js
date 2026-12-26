// 给模型的两个工具：
//   smart_workspace_search —— 用本地向量索引筛选相关的历史工作区目录（只读索引，不碰文件）；
//   smart_workspace_read   —— 按需读取某一个目标目录的浅层文本文件（只读一层，不递归子目录）。
// 两个工具都只允许访问智能工作区根目录下的直接子目录，以及受管会话的物理 home
// （root/.smart-workspace/homes/<sessionId>，可通过 home 路径或 sessionId 指定）。
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { HIDDEN_DIR, homeExists, homeForSession, homesRoot, isWithin } from './session-home.js'
import { resolveEntryDisplay } from './reveal.js'
import { cosineSimilarity, embedText } from './vector.js'
import { samePath } from './workspace.js'

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.pdf', '.zip', '.gz', '.7z', '.rar',
  '.mp3', '.mp4', '.mov', '.avi', '.wav', '.ogg', '.woff', '.woff2', '.ttf', '.otf', '.exe', '.dll',
  '.so', '.dylib', '.wasm', '.class', '.jar', '.sqlite', '.db',
])
const MAX_FILE_BYTES = 256 * 1024

function clampInt(value, min, max, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.floor(number)))
}

function areaText(entry) {
  const tags = (entry.tags ?? []).map((tag) => tag.text ?? tag).filter(Boolean)
  // 标签重复一次以提升权重：它们是每轮提炼出来的特征词。
  return [entry.title, entry.summary, tags.join(' '), tags.join(' ')].filter(Boolean).join('\n')
}

// 会话向量缓存：store → (sessionId → {source, vector})。source 是完整的索引文本，
// 标题/摘要/词条任一变化都会换 source 并重新 embed；只读查询不会重复计算。
const AREA_VECTOR_CACHE = new WeakMap()
const MAX_CACHED_AREAS = 4096

function areaVector(store, entry) {
  const source = areaText(entry)
  let cache = AREA_VECTOR_CACHE.get(store)
  if (!cache) {
    cache = new Map()
    AREA_VECTOR_CACHE.set(store, cache)
  }
  const cached = cache.get(entry.id)
  if (cached && cached.source === source) return cached.vector
  const vector = embedText(source)
  if (cache.size >= MAX_CACHED_AREAS) cache.clear()
  cache.set(entry.id, { source, vector })
  return vector
}

/** 搜索相关目录（会话工作区）并按向量相似度排序。 */
export function searchAreas(store, query, { topK = 4, currentSessionId = '' } = {}) {
  const text = String(query ?? '').trim()
  if (!text) return []
  const queryVector = embedText(text)
  const scored = []
  for (const entry of store.listSessions()) {
    // 已由用户删除索引的会话不再参与检索（真实文件夹仍可正常打开/读取）。
    if (entry.status !== 'active' || !entry.directory || entry.indexed === false) continue
    const vector = areaVector(store, entry)
    let score = cosineSimilarity(queryVector, vector)
    // 标题/标签的直接命中做轻微加权，抵消哈希向量的偶然碰撞。
    const lower = text.toLowerCase()
    if (entry.title && lower.includes(entry.title.toLowerCase())) score += 0.25
    for (const tag of entry.tags ?? []) {
      const tagText = String(tag.text ?? '').toLowerCase()
      if (tagText.length >= 2 && lower.includes(tagText)) score += 0.12
    }
    if (score <= 0.04) continue
    scored.push({
      sessionId: entry.id,
      workspaceId: entry.workspaceId,
      title: entry.title || entry.dirName || '未命名目录',
      directory: entry.directory,
      // 真实物理目录：新式会话在 root/.smart-workspace/homes/<sessionId>；旧式根目录会话与 directory 相同。
      homeDirectory: entry.home || entry.directory,
      // 这里只做内存里的向量排序，不探测文件系统；目录是否可读由 enrichSearchResults 在 topK 阶段确认，
      // 既避免每次检索对全部会话做同步 stat，也复用其入口校验与回退结果。
      summary: entry.summary || '',
      tags: (entry.tags ?? []).map((tag) => tag.text),
      model: entry.modelKey,
      current: entry.id === currentSessionId,
      score: Math.round(score * 1000) / 1000,
    })
  }
  scored.sort((a, b) => b.score - a.score || String(a.title).localeCompare(String(b.title)))
  return scored.slice(0, clampInt(topK, 1, 8, 4))
}

/**
 * 把原始索引命中项补成「目录入口 / 实际存储 / 入口是否可用」视图。
 * 入口指向别处、被删除或与用户同名真实目录冲突时，directory 回退为真实 home，
 * 避免模型或界面按失效/错误的路径查找产物。
 */
export async function enrichSearchResults(store, root, results, logger = console) {
  return Promise.all((results ?? []).map(async (item) => {
    const entry = store.getSession(item.sessionId)
    const view = await resolveEntryDisplay({ root, sessionId: item.sessionId, entry, logger })
    return { ...item, ...view }
  }))
}

/**
 * 将目录限制为以下两类，并解析真实路径（阻止 .. 与符号链接越界）：
 *   1) 智能工作区根目录的直接子目录（含指向受管 home 的标题目录链接）；
 *   2) 受管会话的物理 home：root/.smart-workspace/homes/<sessionId>，
 *      支持绝对路径、.smart-workspace/homes/<id>、homes/<id> 三种写法。
 * 隐藏目录本身、homes 根、home 的嵌套子目录、普通外链一律拒绝。
 */
export async function resolveAreaDirectory(root, input, sessionDirectory) {
  if (!root) throw new Error('智能工作区尚未初始化')
  let realRoot
  try { realRoot = await realpath(root) } catch { throw new Error('智能工作区根目录不存在') }
  const lexicalRoot = resolve(root)
  const lexicalHomes = resolve(homesRoot(lexicalRoot))
  let realHomes = lexicalHomes
  try { realHomes = await realpath(lexicalHomes) } catch { /* homes 尚未创建 */ }
  let candidate
  if (sessionDirectory) candidate = sessionDirectory
  else if (input) {
    const raw = String(input).trim()
    if (!raw) throw new Error('请提供 directory（目录名、目录绝对路径或 homes/<sessionId>）或 sessionId')
    // 允许直接用 homes/<id> 或 .smart-workspace/homes/<id> 这种相对物理路径。
    const alias = raw.match(/^(?:\.smart-workspace[\\/]+)?homes[\\/]+(.+)$/i)
    if (!isAbsolute(raw) && alias) candidate = resolve(lexicalHomes, alias[1])
    else candidate = isAbsolute(raw) ? resolve(raw) : resolve(realRoot, raw)
  } else throw new Error('请提供 directory（目录名、目录绝对路径或 homes/<sessionId>）或 sessionId')
  candidate = resolve(candidate)
  const parent = dirname(candidate)
  const rootChild = samePath(parent, realRoot)
  const homeChild = samePath(parent, lexicalHomes) || samePath(parent, realHomes)
  // 先做词法层校验：即使目标不存在，也直接告知允许范围，不泄露根目录之外任意路径是否存在。
  if (samePath(candidate, realRoot)) throw new Error('不能读取根目录本身，请选择一个子目录')
  if (samePath(candidate, lexicalHomes) || samePath(candidate, realHomes)) throw new Error('homes 根目录不能直接作为检索目标，请指定会话目录或 sessionId')
  if (rootChild && basename(candidate).toLowerCase() === HIDDEN_DIR) throw new Error('隐藏工作目录不能作为检索目标')
  if (!rootChild && !homeChild) {
    if (isWithin(candidate, lexicalHomes) || isWithin(candidate, realHomes)) {
      throw new Error('只允许读取 homes 目录下的直接会话目录（homes/<sessionId>），不读取其嵌套子目录')
    }
    throw new Error('只允许读取智能工作区根目录下的直接子目录，或受管会话目录（homes/<sessionId>）')
  }
  let realTarget
  try { realTarget = await realpath(candidate) } catch { throw new Error(`目标目录不存在：${candidate}`) }
  if (samePath(realTarget, realRoot)) throw new Error('不能读取根目录本身，请选择一个子目录')
  const targetParent = dirname(realTarget)
  // realpath 之后再次校验，防止通过符号链接/junction 越界到 homes 之外或根之外。
  const targetIsManagedHome = samePath(targetParent, realHomes) && isWithin(realTarget, realHomes)
  if (rootChild) {
    const targetIsRootChild = samePath(targetParent, realRoot) && !isWithin(realTarget, realHomes)
    if (!targetIsManagedHome && !targetIsRootChild) {
      throw new Error('只允许读取智能工作区根目录下的直接子目录，或指向受管会话 home 的标题目录')
    }
  } else if (!targetIsManagedHome) {
    throw new Error('只允许读取受管会话目录（homes/<sessionId>），链接不能指向其他位置')
  }
  const info = await stat(realTarget)
  if (!info.isDirectory()) throw new Error('目标不是目录')
  // 标题目录用根下入口展示；直接按 home 路径读取时展示真实物理路径。
  return {
    realRoot,
    realTarget,
    displayTarget: homeChild ? realTarget : candidate,
    homeDirectory: realTarget,
    isHome: targetIsManagedHome,
  }
}

/** 读取目标目录的浅层文本（仅一层文件，不进入子目录）。 */
export async function readArea(store, root, { directory, sessionId, maxChars = 4000 } = {}) {
  let session
  if (sessionId) {
    session = store.getSession(sessionId)
    if (!session) throw new Error('找不到该会话对应的目录')
    if (session.status !== 'active' || !session.directory) throw new Error('该会话尚未生成目录')
  }
  let candidate = directory
  if (!candidate && session) candidate = session.directory
  let fallbackHome = session?.home || ''
  if (!fallbackHome && sessionId && root && await homeExists(root, sessionId)) {
    fallbackHome = homeForSession(root, sessionId)
  }
  // 旧状态可能尚未回填 home；若调用方传入的是索引里的标题目录，也按会话映射找回真实 home。
  if (!fallbackHome && directory && root) {
    const lexical = isAbsolute(directory) ? resolve(directory) : resolve(root, directory)
    const match = store.listSessions().find((item) => item.status === 'active' && item.directory && samePath(item.directory, lexical))
    if (match) {
      fallbackHome = match.home || (await homeExists(root, match.id) ? homeForSession(root, match.id) : '')
    }
  }
  let resolved
  try {
    resolved = await resolveAreaDirectory(root, candidate)
  } catch (error) {
    // 标题目录链接可能尚未建立/被删除，但物理 home 仍在：自动回退到 home，保证索引与读取一致。
    if (!fallbackHome) throw error
    try {
      resolved = await resolveAreaDirectory(root, fallbackHome)
    } catch {
      throw error
    }
  }
  const { realTarget, displayTarget, homeDirectory } = resolved
  let entries
  try { entries = await readdir(realTarget, { withFileTypes: true }) } catch { throw new Error('目标目录不可读') }
  entries.sort((a, b) => a.name.localeCompare(b.name))
  const files = []
  const parts = []
  let remaining = maxChars
  let truncated = false
  for (const entry of entries) {
    if (!entry.isFile()) continue
    if (entry.name.startsWith('.')) continue
    if (BINARY_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue
    const full = join(realTarget, entry.name)
    let info
    try { info = await stat(full) } catch { continue }
    if (!info.isFile() || info.size > MAX_FILE_BYTES) continue
    let text
    try { text = await readFile(full, 'utf8') } catch { continue }
    if (text.includes('\u0000')) continue // 二进制内容
    text = text.replace(/\r\n/g, '\n')
    const header = `\n--- ${entry.name} ---\n`
    if (remaining <= header.length + 20) { truncated = true; break }
    const budget = remaining - header.length
    let chunk = text
    if (chunk.length > budget) { chunk = `${chunk.slice(0, budget)}\n…（文件已截断）`; truncated = true }
    parts.push(header + chunk)
    remaining -= chunk.length + header.length
    files.push(entry.name)
    if (truncated) break
  }
  return {
    // 展示标题目录（用户可辨认、索引里保存的路径）；读取物理上跟随链接到会话 home。
    directory: displayTarget,
    directoryName: basename(displayTarget),
    homeDirectory: homeDirectory || realTarget,
    files,
    content: parts.join('').trim(),
    truncated,
  }
}

function searchResultText(results, summary) {
  if (results.length === 0) return summary
  const lines = [summary, '（按相关度排序；确认需要再用 smart_workspace_read(sessionId=…) 读取首层，不递归。）']
  results.forEach((item, index) => {
    const id = item.sessionId ? `｜sessionId=${item.sessionId}` : ''
    lines.push(`${index + 1}. ${item.title}${item.current ? '（当前）' : ''}｜${item.score.toFixed(2)}${id}`)
    if (item.available === false) {
      lines.push(`   旧版遗留条目，目录不可读（勿再读取）：${item.directory}`)
    } else if (item.entryAvailable === false) {
      lines.push(`   实际存储：${item.directory}（入口缺失或冲突，已回退）`)
    } else {
      lines.push(`   目录：${item.directory}`)
    }
    if (item.tags.length > 0) lines.push(`   词条：${item.tags.join('、')}`)
    if (item.summary) lines.push(`   摘要：${item.summary}`)
  })
  return lines.join('\n')
}

export function defineSmartWorkspaceTools({ store, getRuntime }) {
  const searchTool = {
    name: 'smart_workspace_search',
    description: '在本地向量索引中筛选与 query 相关的历史工作区（标题、摘要、特征词条）。仅当用户提到以往项目/对话，或任务可能参考别的目录时调用；只查索引、不读文件。结果含 sessionId、标题、目录、词条与摘要；确认需要后再用 smart_workspace_read 只读最相关的 1–2 个。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: '查找主题、关键词或问题；中英文均可。' },
        topK: { type: 'integer', minimum: 1, maximum: 8, description: '候选数量，默认 4。' },
      },
      required: ['query'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'summary', 'results'],
        properties: {
          ok: { type: 'boolean' },
          summary: { type: 'string' },
          results: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['sessionId', 'workspaceId', 'title', 'directory', 'homeDirectory', 'entryAvailable', 'available', 'summary', 'tags', 'model', 'current', 'score'],
              properties: {
                sessionId: { type: 'string' },
                workspaceId: { type: 'string' },
                title: { type: 'string' },
                directory: { type: 'string' },
                homeDirectory: { type: 'string', description: '实际物理目录（homes/<sessionId>）；旧式会话与 directory 相同。' },
                entryAvailable: { type: 'boolean', description: 'directory 是否为经过校验的目录入口；false 表示入口缺失或与用户真实目录冲突，已回退为实际存储。' },
                available: { type: 'boolean', description: '目录当前是否存在且可读；false 表示旧版遗留条目，不应再尝试读取。' },
                summary: { type: 'string' },
                tags: { type: 'array', items: { type: 'string' } },
                model: { type: 'string' },
                current: { type: 'boolean' },
                score: { type: 'number' },
              },
            },
          },
        },
      },
      render(_args, value) {
        return [{ type: 'text', text: searchResultText(value.results ?? [], value.summary) }]
      },
    },
    async execute(args, exec) {
      const query = String(args?.query ?? '').trim()
      if (!query) return { ok: false, summary: '请提供要查找的主题（query）。', results: [] }
      const currentSessionId = exec?.agent?.id ?? exec?.agent?.session?.id ?? ''
      const topK = clampInt(args?.topK, 1, 8, 4)
      const raw = searchAreas(store, query, { topK, currentSessionId })
      const results = await enrichSearchResults(store, getRuntime().root, raw)
      if (results.length === 0) {
        return { ok: true, summary: '本地向量索引里没有找到相关的历史工作区目录。', results: [] }
      }
      return { ok: true, summary: `找到 ${results.length} 个相关目录：`, results }
    },
  }

  const readTool = {
    name: 'smart_workspace_read',
    description: '只读查看一个工作区的首层文本文件（不递归，受 maxChars 预算限制）。通常先用 smart_workspace_search 找到候选，再传 sessionId 读取最相关的 1–2 个；不要遍历目录。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        directory: { type: 'string', description: '目标目录：搜索结果里的 directory、homes/<sessionId>、根目录子目录名或 sessionId。' },
        sessionId: { type: 'string', description: '优先传搜索结果的 sessionId；标题目录缺失时仍读取该会话的受管 home。' },
        maxChars: { type: 'integer', minimum: 500, maximum: 16000, description: '本次读取字符上限；默认取插件设置（通常 4000）。' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'summary', 'directory', 'homeDirectory', 'files', 'content'],
        properties: {
          ok: { type: 'boolean' },
          summary: { type: 'string' },
          directory: { type: 'string' },
          homeDirectory: { type: 'string', description: '实际读取的物理目录；新式会话为 homes/<sessionId>，普通目录与 directory 相同。' },
          files: { type: 'array', items: { type: 'string' } },
          content: { type: 'string' },
        },
      },
      render(_args, value) {
        if (!value.ok) return [{ type: 'text', text: value.summary }]
        const header = `${value.summary}\n目录：${value.directory}`
        return [{ type: 'text', text: value.content ? `${header}\n${value.content}` : `${header}\n（目录内没有可读取的文本文件。）` }]
      },
    },
    async execute(args) {
      const runtime = getRuntime()
      const configured = clampInt(runtime.config.maxReadChars, 1000, 16000, 4000)
      const requested = args?.maxChars == null ? configured : clampInt(args.maxChars, 500, 16000, configured)
      const maxChars = Math.min(requested, configured)
      try {
        const area = await readArea(store, runtime.root, {
          directory: args?.directory, sessionId: args?.sessionId, maxChars,
        })
        const suffix = area.truncated ? '（已达到字符预算，内容有截断）' : ''
        return {
          ok: true,
          summary: `读取了 ${area.files.length} 个文件${suffix}。`,
          directory: area.directory,
          homeDirectory: area.homeDirectory,
          files: area.files,
          content: area.content,
        }
      } catch (error) {
        return { ok: false, summary: String(error?.message ?? error), directory: '', homeDirectory: '', files: [], content: '' }
      }
    },
  }

  return [searchTool, readTool]
}
