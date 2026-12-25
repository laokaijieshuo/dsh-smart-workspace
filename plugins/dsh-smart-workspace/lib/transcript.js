// 对话记录提取：只读取会话事件，不调用模型、不落盘。
// 事件形状：user/message -> data 是 UserMessage；assistant/message -> data.message 是 AssistantMessage。
// 只保留真人输入（source.kind === 'user'）与模型回答（source.kind === 'model'），
// 过滤掉工作目录变更通知、标题生成、系统提示等内部消息。

const DEFAULT_MAX_CHARS = 14000
const DEFAULT_MAX_MESSAGE_CHARS = 3000

// 标题/摘要只需要「用户要做什么 + 助手最终交付了什么」；更长的历史对起标题收益很低。
export const TITLE_INPUT_LIMITS = Object.freeze({
  firstUserMaxChars: 1800,
  assistantMaxChars: 2400,
  maxChars: 4500,
})

// 词条只需反映最近两轮的主题；过长的历史与单条消息会线性推高每次提炼的输入 token。
export const TAGS_INPUT_LIMITS = Object.freeze({
  turns: 2,
  fallbackMessages: 6,
  maxChars: 4000,
  maxMessageChars: 1400,
})

function isRecord(value) {
  return value !== null && typeof value === 'object'
}

/** 从字符串或内容块数组中提取纯文本（仅 text 块，忽略 tool/reasoning 块）。 */
export function extractText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (!isRecord(block)) continue
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    else if (block.type === 'text' && typeof block.content === 'string') parts.push(block.content)
  }
  return parts.join('\n')
}

function messageOf(event) {
  const data = event?.data
  if (!isRecord(data)) return undefined
  if (isRecord(data.message)) return data.message
  if (data.type === 'user/message' || data.type === 'assistant/message') return data
  if (Array.isArray(data.content) || typeof data.content === 'string') return data
  return undefined
}

/**
 * 从事件列表提取对话。返回按时间排序的 [{role:'user'|'assistant', text, seq, turn}]。
 * 不抛错：任何不认识的事件都会被安静跳过。
 */
export function extractDialogue(events, { maxMessages = 60 } = {}) {
  const messages = []
  if (!Array.isArray(events)) return messages
  let turn = 0
  for (const event of events) {
    if (!isRecord(event)) continue
    if (event.type === 'turn/end') {
      turn += 1
      continue
    }
    let role
    let message
    let data
    if (event.type === 'user/message') {
      role = 'user'
      data = event.data
      message = messageOf(event)
    } else if (event.type === 'assistant/message') {
      role = 'assistant'
      data = event.data
      message = messageOf(event)
    } else {
      continue
    }
    if (!isRecord(message)) continue
    const sourceKind = message.source?.kind
    if (role === 'user' && sourceKind !== 'user') continue
    if (role === 'assistant' && sourceKind !== 'model') continue
    const text = extractText(message.content).trim()
    if (!text) continue
    messages.push({
      role,
      text,
      seq: event.seq,
      turn: Number.isInteger(data?.turn) ? data.turn : turn + 1,
    })
    // 长会话只保留尾部窗口，避免把全部历史攒在内存里才 slice；最终结果与 slice(-maxMessages) 一致。
    if (maxMessages > 0 && messages.length > maxMessages * 2) {
      messages.splice(0, messages.length - maxMessages)
    }
  }
  return messages.slice(-maxMessages)
}

/** 截取字符串开头（用于保留用户诉求与回答结论），并加省略号。 */
function headChars(text, maxChars) {
  if (maxChars <= 0) return ''
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars - 1)}…（已截断）`
}

/**
 * 标题/摘要的紧凑输入：首条真人消息 + 最后一条模型回答。
 * 输出上限受 TITLE_INPUT_LIMITS 控制，通常远小于完整对话。
 */
export function titleDigest(messages, {
  firstUserMaxChars = TITLE_INPUT_LIMITS.firstUserMaxChars,
  assistantMaxChars = TITLE_INPUT_LIMITS.assistantMaxChars,
  maxChars = TITLE_INPUT_LIMITS.maxChars,
} = {}) {
  const list = Array.isArray(messages) ? messages : []
  const firstUser = list.find((message) => message.role === 'user')?.text ?? ''
  let lastAssistant = ''
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (list[index].role === 'assistant') {
      lastAssistant = list[index].text ?? ''
      break
    }
  }
  const parts = []
  if (firstUser) parts.push(`[用户]\n${headChars(firstUser.trim(), firstUserMaxChars)}`)
  if (lastAssistant) parts.push(`[助手]\n${headChars(lastAssistant.trim(), assistantMaxChars)}`)
  return tailChars(parts.join('\n\n'), maxChars)
}

/** 截取字符串尾部（保留最近的内容），并加省略号。 */
export function tailChars(text, maxChars) {
  if (maxChars <= 0) return ''
  if (text.length <= maxChars) return text
  return `…${text.slice(text.length - maxChars + 1)}`
}

/** 对话格式化为模型上下文；只保留尾部，限制单条与总长度，控制 token。 */
export function dialogueToText(messages, {
  maxChars = DEFAULT_MAX_CHARS,
  maxMessageChars = DEFAULT_MAX_MESSAGE_CHARS,
} = {}) {
  const lines = []
  for (const message of messages) {
    const label = message.role === 'user' ? '用户' : '助手'
    let text = message.text.trim()
    if (text.length > maxMessageChars) text = `${text.slice(0, maxMessageChars)}…（已截断）`
    lines.push(`[${label}]\n${text}`)
  }
  return tailChars(lines.join('\n\n'), maxChars)
}

/** 只取真人消息（用于生成标题）。 */
export function humanMessages(messages) {
  return messages.filter((message) => message.role === 'user')
}

/** 取最近 N 条消息（按消息数，不按轮数），用于标签提炼。 */
export function recentMessages(messages, maxMessages = 12) {
  return messages.slice(-maxMessages)
}

/** 取最近 n 轮（按用户消息分组）的对话，用于标签提炼。 */
export function recentTurns(messages, turns = 4) {
  if (turns <= 0) return []
  let seen = 0
  let start = messages.length
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') {
      seen += 1
      start = i
      if (seen >= turns) break
    }
  }
  return messages.slice(start)
}
