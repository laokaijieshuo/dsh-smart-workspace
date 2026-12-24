/**
 * 本地轻量文本向量模型：字符 n-gram 哈希 + 次线性词频 + L2 归一化。
 *
 * 完全离线、零依赖、确定性；中文按单字/二元/三元组切片，英文/数字按词与
 * 三元组切片，使用带符号的特征哈希投影到固定维度。它不是神经网络嵌入，
 * 但对「标签/标题/短查询」这类短文本的相似度检索足够稳定，且不会把任何
 * 内容发送到外部服务。
 */

export const VECTOR_MODEL = 'hash-ngram-v1'
export const VECTOR_DIMENSIONS = 384

const STOP_CHARS = new Set('的了是在和就也都而及与着或一个我你他她它们这那有不为以于之其'.split(''))
const ASCII_WORD = /[a-z0-9][a-z0-9_+#.-]*/g
const CJK_CHUNK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g

/** FNV-1a 32-bit hash. */
function fnv1a(text) {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function normalizeText(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
}

/**
 * 提取带权特征：feature -> count（同特征累加）。
 * @param {string} text
 * @returns {Map<string, number>}
 */
export function extractFeatures(text) {
  const normalized = normalizeText(text)
  const features = new Map()
  const add = (key, weight) => {
    features.set(key, (features.get(key) ?? 0) + weight)
  }

  for (const word of normalized.match(ASCII_WORD) ?? []) {
    if (word.length < 2 && !/[0-9]/.test(word)) continue
    add(`w:${word}`, 2.2)
    // 英文词内字符三元组，缓解拼写/词形变化差异。
    if (word.length >= 4) {
      const padded = `^${word}$`
      for (let i = 0; i + 3 <= padded.length; i++) {
        add(`e:${padded.slice(i, i + 3)}`, 0.55)
      }
    }
  }

  for (const chunk of normalized.match(CJK_CHUNK) ?? []) {
    const chars = [...chunk]
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i]
      add(`c:${ch}`, STOP_CHARS.has(ch) ? 0.25 : 1.15)
      if (i + 1 < chars.length) {
        add(`b:${chars[i]}${chars[i + 1]}`, 2.0)
      }
      if (i + 2 < chars.length) {
        add(`t:${chars[i]}${chars[i + 1]}${chars[i + 2]}`, 1.35)
      }
    }
  }

  // 纯数字/符号混合片段极少单独成为语义，不额外处理。
  return features
}

/**
 * 将文本编码为 L2 归一化的稀疏哈希向量。
 * @param {string} text
 * @param {{ dimensions?: number }} [options]
 * @returns {number[]}
 */
export function embedText(text, options = {}) {
  const dimensions = options.dimensions ?? VECTOR_DIMENSIONS
  const vector = new Array(dimensions).fill(0)
  for (const [feature, count] of extractFeatures(text)) {
    const hash = fnv1a(feature)
    const index = hash % dimensions
    const sign = ((fnv1a(`sign:${feature}`) >>> 31) & 1) === 0 ? 1 : -1
    // 次线性词频，避免长文本中重复词支配向量。
    const weight = (1 + Math.log(count)) * sign
    vector[index] += weight
  }
  let norm = 0
  for (const value of vector) norm += value * value
  norm = Math.sqrt(norm)
  if (norm > 0) {
    for (let i = 0; i < dimensions; i++) vector[i] /= norm
  }
  return vector
}

/**
 * 余弦相似度；对未归一化输入也正确。
 * @param {readonly number[]} a
 * @param {readonly number[]} b
 * @returns {number}
 */
export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    const x = Number(a[i]) || 0
    const y = Number(b[i]) || 0
    dot += x * y
    na += x * x
    nb += y * y
  }
  if (na === 0 || nb === 0) return 0
  return dot / Math.sqrt(na * nb)
}

/**
 * 将候选工作区按与查询的向量相似度排序。
 * 分数相同则按更新时间倒序，再按标题/ID 稳定排序。
 * @param {string} query
 * @param {Array<{ workspaceId:string, title?:string, path?:string, vector?:number[], updatedAt?:string }>} candidates
 * @param {{ topK?: number, minScore?: number }} [options]
 * @returns {Array<{ workspaceId:string, title?:string, path?:string, score:number, candidate:any }>}
 */
export function rankWorkspaces(query, candidates, options = {}) {
  const topK = Math.max(1, Math.min(20, Number(options.topK) || 3))
  const minScore = Number.isFinite(options.minScore) ? options.minScore : 0
  const queryVector = embedText(query)
  const qNorm = Math.sqrt(queryVector.reduce((sum, value) => sum + value * value, 0))
  const scored = []
  for (const candidate of candidates ?? []) {
    if (!candidate || candidate.workspaceId == null) continue
    const vector = candidate.vector
    let score = 0
    if (qNorm > 0 && Array.isArray(vector) && vector.length === queryVector.length) {
      let dot = 0
      let vNorm = 0
      for (let i = 0; i < vector.length; i++) {
        dot += queryVector[i] * vector[i]
        vNorm += vector[i] * vector[i]
      }
      score = vNorm > 0 ? dot / Math.sqrt(vNorm) : 0
    }
    if (score < minScore) continue
    scored.push({ workspaceId: candidate.workspaceId, title: candidate.title, path: candidate.path, score, candidate })
  }
  scored.sort((a, b) => b.score - a.score
    || String(b.candidate.updatedAt ?? '').localeCompare(String(a.candidate.updatedAt ?? ''))
    || String(a.title ?? '').localeCompare(String(b.title ?? ''))
    || String(a.workspaceId).localeCompare(String(b.workspaceId)))
  return scored.slice(0, topK)
}

/**
 * 供状态/调试使用的向量摘要（不复制完整向量）。
 * @param {number[]} vector
 */
export function vectorFingerprint(vector) {
  if (!Array.isArray(vector) || vector.length === 0) return 'empty'
  const energy = vector.reduce((sum, value) => sum + value * value, 0)
  let hash = 0
  for (let i = 0; i < vector.length; i += 7) {
    hash = (Math.imul(hash, 31) + Math.round(vector[i] * 1e6)) | 0
  }
  return `${VECTOR_MODEL}:${vector.length}d:${energy.toFixed(3)}:${(hash >>> 0).toString(16)}`
}
