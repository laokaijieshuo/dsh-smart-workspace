/**
 * 对话标题 → 跨平台安全的目录名。
 * 既用于生成子目录，也用于校验/展示，不依赖任何 Node API，便于单测。
 */

const WINDOWS_RESERVED = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
])

const INVALID_CHARS = /[<>:"/\\|?*\u0000-\u001f\u007f]/g
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g
const MAX_DIR_NAME_LENGTH = 48
const MAX_TITLE_LENGTH = 40
export const FALLBACK_DIR_NAME = '未命名对话'

/** 把任意输入压成单行可读文本。 */
export function collapseWhitespace(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * 清掉模型标题里常见的装饰，得到适合展示的短标题。
 * @param {string} raw
 * @param {{ maxLength?: number, fallback?: string }} [options]
 * @returns {string}
 */
export function cleanTitle(raw, options = {}) {
  const maxLength = options.maxLength ?? MAX_TITLE_LENGTH
  let title = String(raw ?? '')
    .normalize('NFKC')
    .replace(CONTROL_CHARS, ' ')
    .replace(/\r?\n+/g, ' ')
    .replace(/^[\s#>\-\d.、)）]+/, '')
    .trim()
  // 模型偶尔无视指令用 **标题** / `标题` 包裹整行：先剥掉强调标记。
  title = title.replace(/^(\*{1,3}|`+|_{1,2})(.+?)\1$/s, '$2').trim()
  // 去掉包住整个标题的引号/书名号/反引号。
  for (const [left, right] of [['"', '"'], ["'", "'"], ['“', '”'], ['‘', '’'], ['`', '`'], ['《', '》'], ['「', '」'], ['『', '』']]) {
    if (title.startsWith(left) && title.endsWith(right) && title.length > left.length + right.length) {
      title = title.slice(left.length, title.length - right.length)
    }
  }
  title = collapseWhitespace(title).replace(/^[，。；：、,.!！?？;:]+/, '').replace(/[，。；：、,.!！?？;:*]+$/, '')
  // 先剥掉外层句末标点后再处理一次成对引号/书名号，覆盖「“标题”。」「《标题》！」这类模型常见输出。
  for (const [left, right] of [['"', '"'], ["'", "'"], ['“', '”'], ['‘', '’'], ['`', '`'], ['《', '》'], ['「', '」'], ['『', '』']]) {
    if (title.startsWith(left) && title.endsWith(right) && title.length > left.length + right.length) {
      title = title.slice(left.length, title.length - right.length)
    }
  }
  title = title.replace(/^[，。；：、,.!！?？;:]+/, '').trim()
  const chars = [...title]
  if (chars.length > maxLength) title = chars.slice(0, maxLength).join('').trim()
  title = title.replace(/[，。；：、,.!！?？;:*]+$/, '').trim()
  if (!title || /^[.\s]+$/.test(title)) return options.fallback ?? FALLBACK_DIR_NAME
  return title
}

function sanitizeOnce(rawTitle, maxLength) {
  let name = String(rawTitle ?? '')
    .normalize('NFKC')
    .replace(INVALID_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s.]+|[\s.]+$/g, '')
  const chars = [...name].slice(0, maxLength)
  name = chars.join('').replace(/[\s.]+$/g, '')
  return WINDOWS_RESERVED.has(name.split('.')[0].toUpperCase()) ? `_${name}` : name
}

/**
 * 把标题转换为目录名（不含路径）。只做单层名称，绝不产生路径分隔符。
 * @param {string} rawTitle
 * @param {{ maxLength?: number, fallback?: string }} [options]
 * @returns {string}
 */
export function sanitizeDirName(rawTitle, options = {}) {
  const maxLength = Math.max(8, Math.min(120, Number(options.maxLength) || MAX_DIR_NAME_LENGTH))
  const fallback = sanitizeOnce(options.fallback ?? FALLBACK_DIR_NAME, maxLength) || FALLBACK_DIR_NAME
  let name = String(rawTitle ?? '')
    .normalize('NFKC')
    .replace(CONTROL_CHARS, ' ')
    .replace(INVALID_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  // 去掉 Windows 不允许的开头/结尾（点与空格）以及首尾引号。
  name = name.replace(/^[\s.]+|[\s.]+$/g, '')
  name = name.replace(/^[“”"'‘’`《》「」『』]+|[“”"'‘’`《》「」『』]+$/g, '')
  name = collapseWhitespace(name).replace(/[. ]+$/g, '')
  let chars = [...name]
  if (chars.length > maxLength) chars = chars.slice(0, maxLength)
  name = chars.join('').replace(/[\s.]+$/g, '')
  if (!name || name === '.' || name === '..') return fallback
  // Windows 保留设备名：CON / CON.txt / COM1.anything 均不可用。
  const base = name.split('.')[0].toUpperCase()
  if (WINDOWS_RESERVED.has(base)) name = `_${name}`
  name = name.replace(/[\s.]+$/g, '')
  if (!name) return fallback
  return name
}

/**
 * 在已占用名称（大小写不敏感）中挑选不冲突的目录名：base、base-2、base-3……
 * @param {string} base
 * @param {Iterable<string>} takenNames
 * @returns {string}
 */
export function chooseUniqueName(base, takenNames) {
  const taken = new Set([...takenNames].map(name => String(name).toLowerCase()))
  const normalizedBase = String(base)
  if (!taken.has(normalizedBase.toLowerCase())) return normalizedBase
  for (let index = 2; index < 100000; index++) {
    const candidate = `${normalizedBase}-${index}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  return `${normalizedBase}-${Date.now().toString(36)}`
}
