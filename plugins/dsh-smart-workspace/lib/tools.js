// 给模型的两个工具：
//   smart_workspace_search —— 用本地向量索引筛选相关的历史工作区目录（只读索引，不碰文件）；
//   smart_workspace_read   —— 按需读取某一个目标目录的浅层文本文件（只读一层，不递归子目录）。
// 两个工具都只允许访问智能工作区根目录下的直接子目录，避免任意路径读取。
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { HIDDEN_DIR, isManagedHome } from './session-home.js'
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

/** 搜索相关目录（会话工作区）并按向量相似度排序。 */
export function searchAreas(store, query, { topK = 4, currentSessionId = '' } = {}) {
  const text = String(query ?? '').trim()
  if (!text) return []
  const queryVector = embedText(text)
  const scored = []
  for (const entry of store.listSessions()) {
    if (entry.status !== 'active' || !entry.directory) continue
    const vector = embedText(areaText(entry))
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
 * 将目录限制为智能工作区根目录的直接子目录，并解析真实路径（阻止 .. 与符号链接越界）。
 * 新式会话的标题目录是指向该会话 home 的链接：词法上仍是根的直接子目录，
 * 真实路径落在 root/.smart-workspace/homes 下属于受管目标，予以放行。
 */
export async function resolveAreaDirectory(root, input, sessionDirectory) {
  if (!root) throw new Error('智能工作区尚未初始化')
  let realRoot
  try { realRoot = await realpath(root) } catch { throw new Error('智能工作区根目录不存在') }
  let candidate
  if (sessionDirectory) candidate = sessionDirectory
  else if (input) candidate = isAbsolute(input) ? input : join(realRoot, input)
  else throw new Error('请提供 directory（目录名或绝对路径）或 sessionId')
  candidate = resolve(candidate)
  // 先做词法层校验：即使目标不存在，也直接告知「只允许直接子目录」，
  // 不泄露根目录之外任意路径是否存在。
  if (samePath(candidate, realRoot)) throw new Error('不能读取根目录本身，请选择一个子目录')
  if (!samePath(dirname(candidate), realRoot)) throw new Error('只允许读取智能工作区根目录下的直接子目录')
  if (basename(candidate).toLowerCase() === HIDDEN_DIR) throw new Error('隐藏工作目录不能作为检索目标')
  let realTarget
  try { realTarget = await realpath(candidate) } catch { throw new Error(`目标目录不存在：${candidate}`) }
  if (samePath(realTarget, realRoot)) throw new Error('不能读取根目录本身，请选择一个子目录')
  if (!isManagedHome(realRoot, realTarget) && !samePath(dirname(realTarget), realRoot)) {
    throw new Error('只允许读取智能工作区根目录下的直接子目录')
  }
  const info = await stat(realTarget)
  if (!info.isDirectory()) throw new Error('目标不是目录')
  return { realRoot, realTarget, displayTarget: candidate }
}

/** 读取目标目录的浅层文本（仅一层文件，不进入子目录）。 */
export async function readArea(store, root, { directory, sessionId, maxChars = 4000 } = {}) {
  let session
  if (sessionId) {
    session = store.getSession(sessionId)
    if (!session) throw new Error('找不到该会话对应的目录')
    if (session.status !== 'active' || !session.directory) throw new Error('该会话尚未生成目录')
  }
  const { realTarget, displayTarget } = await resolveAreaDirectory(root, directory, session?.directory)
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
    files,
    content: parts.join('').trim(),
    truncated,
  }
}

function searchResultText(results, summary) {
  if (results.length === 0) return summary
  const lines = [summary, '（已按相关度排序；只有确认需要时才用 smart_workspace_read 读取目标目录，读取不会递归子目录。）']
  results.forEach((item, index) => {
    lines.push(`${index + 1}. ${item.title}${item.current ? '（当前目录）' : ''} — 相关度 ${item.score.toFixed(2)}`)
    lines.push(`   目录：${item.directory}`)
    if (item.tags.length > 0) lines.push(`   特征词条：${item.tags.join('、')}`)
    if (item.summary) lines.push(`   摘要：${item.summary}`)
  })
  return lines.join('\n')
}

export function defineSmartWorkspaceTools({ store, getRuntime }) {
  const searchTool = {
    name: 'smart_workspace_search',
    description: '在当前智能工作区的本地向量索引里筛选相关的历史工作区目录（由标题、摘要和每 N 轮提炼的特征词条编码）。当用户提到以往的项目/对话/工作区，或当前任务可能需要参考别的目录时，先调用它找到候选目录；不会读取任何文件。若需要读取，随后只对最相关的一两个目录调用 smart_workspace_read。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: '要查找的主题、关键词或问题描述；中英文均可。' },
        topK: { type: 'integer', minimum: 1, maximum: 8, description: '返回的候选目录数量，默认 4。' },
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
              required: ['sessionId', 'workspaceId', 'title', 'directory', 'summary', 'tags', 'model', 'current', 'score'],
              properties: {
                sessionId: { type: 'string' },
                workspaceId: { type: 'string' },
                title: { type: 'string' },
                directory: { type: 'string' },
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
      const results = searchAreas(store, query, { topK, currentSessionId })
      if (results.length === 0) {
        return { ok: true, summary: '本地向量索引里没有找到相关的历史工作区目录。', results: [] }
      }
      return { ok: true, summary: `找到 ${results.length} 个相关目录：`, results }
    },
  }

  const readTool = {
    name: 'smart_workspace_read',
    description: '只读地查看某个工作区目录里的文件（仅该目录第一层的文本文件，不递归子目录，最多返回设置的字符预算）。目标必须是智能工作区根目录的直接子目录。通常先用 smart_workspace_search 找到目录，再只读取真正需要的目录；不要把它当文件浏览器反复遍历。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        directory: { type: 'string', description: '目标目录：可传搜索结果的 directory 绝对路径，或根目录下的目录名。' },
        sessionId: { type: 'string', description: '也可以直接传搜索结果的 sessionId；不传 directory 时使用。' },
        maxChars: { type: 'integer', minimum: 500, maximum: 16000, description: '本次最多返回的字符数；默认使用插件设置（通常 4000）。' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'summary', 'directory', 'files', 'content'],
        properties: {
          ok: { type: 'boolean' },
          summary: { type: 'string' },
          directory: { type: 'string' },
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
          files: area.files,
          content: area.content,
        }
      } catch (error) {
        return { ok: false, summary: String(error?.message ?? error), directory: '', files: [], content: '' }
      }
    },
  }

  return [searchTool, readTool]
}
