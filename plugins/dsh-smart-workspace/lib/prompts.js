// 提示词：标题/摘要与词条提炼。全部要求模型输出严格 JSON，解析失败时有确定性回退。
import { parseTagsResponse, parseTitleResponse } from './parsing.js'

export const TITLE_SYSTEM = [
  '你是一个对话整理助手。请根据给出的对话内容，生成一个适合作为会话标题和工作目录名的简短标题，以及一句话摘要。',
  '要求：',
  '1. 标题使用对话的主要语言，中文通常 4–16 个字（英文 2–6 个词），准确概括主题，有辨识度；不要用“新对话”“讨论”“总结”等空泛词。',
  '2. 标题中不要出现路径分隔符、冒号、引号、书名号、括号、换行或表情符号；结尾不要加句号。',
  '3. 摘要用 1–2 句话说明这次对话要解决的核心问题或产出，不超过 100 字。',
  '4. 只输出一个 JSON 对象：{"title":"...","summary":"..."}。不要输出 Markdown 代码围栏、解释或任何多余内容。',
].join('\n')

export const TAGS_SYSTEM = [
  '你是一个知识整理助手。请为这段对话提炼 1–2 个简短的“特征词条”，用于工作区语义检索和快速回顾。',
  '要求：',
  '1. 每个词条 2–8 个字（或 1–3 个英文词），必须是具体的主题/技术/任务对象（例如“向量检索”“DSH 插件”“周报整理”）。',
  '2. 不要使用“编程”“开发”“对话”“讨论”“问题”这类过于宽泛的词；不要重复“已有词条”。',
  '3. 只输出一个 JSON 对象：{"tags":["词条1","词条2"]}。不要输出 Markdown 代码围栏、解释或任何多余内容。',
].join('\n')

/** 构造标题/摘要请求的用户内容。 */
export function buildTitlePrompt({ dialogueText, firstUserMessage }) {
  const source = (dialogueText || firstUserMessage || '').trim()
  return [
    '请为下面这次对话生成标题和摘要。',
    '----- 对话开始 -----',
    source,
    '----- 对话结束 -----',
    '只返回 JSON：{"title":"...","summary":"..."}',
  ].join('\n')
}

/** 构造标签提炼请求的用户内容。 */
export function buildTagsPrompt({ dialogueText, existingTags = [], turn, sessionTitle }) {
  const tags = existingTags.length > 0 ? existingTags.join('、') : '（暂无）'
  return [
    `会话标题：${sessionTitle || '（未命名）'}`,
    `当前已完成轮次：第 ${turn} 轮`,
    `已有词条：${tags}`,
    '----- 最近对话开始 -----',
    (dialogueText || '').trim(),
    '----- 最近对话结束 -----',
    '请只返回 JSON：{"tags":["词条1","词条2"]}',
  ].join('\n')
}

/** 标题结果解析（带兜底）。 */
export function parseTitle(raw, fallbackText) {
  return parseTitleResponse(raw, { fallback: fallbackText })
}

/** 标签结果解析；解析不到时返回空数组，由调用方决定是否重试。 */
export function parseTags(raw) {
  return parseTagsResponse(raw, { maxTags: 2 })
}
