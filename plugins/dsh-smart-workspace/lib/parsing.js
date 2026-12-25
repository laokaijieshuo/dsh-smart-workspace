/**
 * 从模型输出中稳健地解析标题/摘要与标签。
 * 模型可能输出纯 JSON、带 ``` 围栏的 JSON、前后带解释的 JSON，或退化成列表。
 */
import { cleanTitle, collapseWhitespace } from './naming.js'

function stripFences(raw) {
  return String(raw ?? '')
    .replace(/^\s*```[a-zA-Z0-9_-]*\s*\n?/gm, '')
    .replace(/\n?\s*```\s*$/gm, '')
    .trim()
}

/** 从文本中找到第一个可解析的 JSON 对象（平衡花括号，忽略字符串内的括号）。 */
function extractFirstJsonObject(text) {
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{') {
      if (depth === 0) start = i
      depth++
    } else if (ch === '}' && depth > 0) {
      depth--
      if (depth === 0 && start >= 0) {
        const candidate = text.slice(start, i + 1)
        try {
          return JSON.parse(candidate)
        } catch {
          start = -1
        }
      }
    }
  }
  return undefined
}

function extractFirstJsonArray(text) {
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start < 0 || end <= start) return undefined
  try {
    const parsed = JSON.parse(text.slice(start, end + 1))
    return Array.isArray(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/**
 * 解析标题与摘要。任何输出都应返回一个可用标题；解析失败时回退到首行文本，
 * 仍为空则使用 fallback。
 * @param {string} raw
 * @param {{ fallback?: string }} [options]
 * @returns {{ title: string, summary: string, parsed: boolean }}
 */
export function parseTitleResponse(raw, options = {}) {
  const fallback = options.fallback ?? '未命名对话'
  const cleaned = stripFences(raw)
  let title = ''
  let summary = ''
  let parsed = false

  const object = extractFirstJsonObject(cleaned)
  if (object && typeof object === 'object' && !Array.isArray(object)) {
    const titleValue = object.title ?? object.name ?? object['标题'] ?? object['主题']
    const summaryValue = object.summary ?? object.description ?? object['摘要'] ?? object['总结']
    if (typeof titleValue === 'string') title = titleValue
    if (typeof summaryValue === 'string') summary = summaryValue
    parsed = typeof titleValue === 'string' && title.trim().length > 0
  }

  if (!title) {
    // 退化格式：第一行非空文本，去掉 "标题：" 等前缀。
    const firstLine = cleaned.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? ''
    title = firstLine.replace(/^(?:标题|title|主题)\s*[:：]\s*/i, '')
    summary = ''
  }

  title = cleanTitle(title, { fallback })
  const summaryText = collapseWhitespace(summary).slice(0, 220)
  return { title, summary: summaryText, parsed }
}

function normalizeTag(raw) {
  let text = collapseWhitespace(raw)
    .replace(/^[-*•·\d]+[.、)）:：\s]+/, '')
    .replace(/^#+\s*/, '')
    .replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '')
    .replace(/[。；;，,]+$/g, '')
    .trim()
  // 单个标签不应是一句话：按首个冒号/逗号截断，并限制长度。
  text = text.replace(/^标签\s*[:：]\s*/, '')
  const chars = [...text]
  if (chars.length > 24) text = chars.slice(0, 24).join('').trim()
  if (!text || /^(无|none|null|n\/a|暂无)$/i.test(text)) return ''
  return text
}

/**
 * 解析 1–2 个特征标签。接受 {"tags":["..."]}、纯数组、逗号/换行分隔列表。
 * @param {string} raw
 * @param {{ maxTags?: number }} [options]
 * @returns {string[]}
 */
export function parseTagsResponse(raw, options = {}) {
  const maxTags = Math.min(4, Math.max(1, Number(options.maxTags) || 2))
  const cleaned = stripFences(raw)
  const candidates = []

  const object = extractFirstJsonObject(cleaned)
  if (object && typeof object === 'object' && !Array.isArray(object)) {
    const value = object.tags ?? object.tag ?? object.keywords ?? object['标签'] ?? object['词条']
    if (Array.isArray(value)) candidates.push(...value)
    else if (typeof value === 'string') candidates.push(...value.split(/[,，、;；\n]/))
  }
  if (candidates.length === 0) {
    const array = extractFirstJsonArray(cleaned)
    if (array) candidates.push(...array)
  }
  if (candidates.length === 0) {
    // 去掉字段名后按行/分隔符切分。
    const body = cleaned.replace(/^\s*\{?\s*["']?tags?["']?\s*[:：]\s*/i, '').replace(/[{}[\]]/g, ' ')
    // 只有明确的列表形态（项目符号、编号、分隔符或“标签：”前缀）才按纯文本解析。
    // 模型偶发回一句话（例如“抱歉，我无法总结”）时不应被当成标签，否则会污染索引并跳过重试。
    const structured = /^\s*(?:标签|tags?|词条|keywords?)\s*[:：]/i.test(cleaned)
      || /(^|\n)\s*(?:[-*•·]|\d+[.、)）])\s+/.test(body)
      || /[、;；]/.test(body)
      || /\r?\n/.test(body)
      || (/[,，]/.test(body) && body.split(/[,，]/).filter((part) => part.trim()).length >= 3)
    if (!structured) return []
    for (const line of body.split(/\r?\n|[,，、;；]/)) {
      const item = line.trim()
      if (item) candidates.push(item)
    }
  }

  const result = []
  for (const candidate of candidates) {
    const value = typeof candidate === 'string' ? candidate : (candidate && typeof candidate === 'object' ? candidate.text ?? candidate.tag ?? candidate.name : '')
    const tag = normalizeTag(value)
    if (!tag) continue
    if (result.some(existing => existing.toLowerCase() === tag.toLowerCase())) continue
    result.push(tag)
    if (result.length >= maxTags) break
  }
  return result
}

/** 从标签数组生成查询文本（供检索）。 */
export function tagsToText(tags) {
  return (tags ?? []).map(tag => typeof tag === 'string' ? tag : tag?.text ?? '').filter(Boolean).join(' ')
}
