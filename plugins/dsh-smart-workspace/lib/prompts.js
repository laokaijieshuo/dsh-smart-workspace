// 提示词：标题/摘要与词条提炼。全部要求模型输出严格 JSON，解析失败时有确定性回退。
import { parseTagsResponse, parseTitleResponse } from './parsing.js'

export const TITLE_SYSTEM = [
  '你是对话整理助手。根据给出的对话生成简短标题和一句话摘要。',
  '要求：',
  '1. 标题用对话主要语言，中文 4–16 字（英文 2–6 词），准确、有辨识度；不用“新对话”“讨论”“总结”等空泛词。',
  '2. 标题不含路径分隔符、冒号、引号、书名号、括号、换行或表情符号；结尾不加句号。',
  '3. 摘要 1–2 句，说明核心问题或产出，不超过 100 字。',
  '4. 只输出 JSON：{"title":"...","summary":"..."}，不要代码围栏、解释或多余内容。',
].join('\n')

export const TAGS_SYSTEM = [
  '你是知识整理助手。为这段对话提炼 1–2 个用于语义检索和快速回顾的“特征词条”。',
  '要求：',
  '1. 每个词条 2–8 个字（或 1–3 个英文词），须是具体主题/技术/任务对象（如“向量检索”“DSH 插件”“周报整理”）。',
  '2. 不用“编程”“开发”“对话”“讨论”“问题”等泛词；不重复“已有词条”。',
  '3. 只输出 JSON：{"tags":["词条1","词条2"]}，不要代码围栏、解释或多余内容。',
].join('\n')

/** 构造标题/摘要请求的用户内容。 */
export function buildTitlePrompt({ dialogueText, firstUserMessage }) {
  const source = (dialogueText || firstUserMessage || '').trim()
  return [
    '为下面这次对话生成标题和摘要。',
    '<对话>',
    source,
    '</对话>',
    '只返回 JSON：{"title":"...","summary":"..."}',
  ].join('\n')
}

/** 构造标签提炼请求的用户内容。 */
export function buildTagsPrompt({ dialogueText, existingTags = [], turn, sessionTitle }) {
  const tags = existingTags.length > 0 ? existingTags.join('、') : '（暂无）'
  return [
    `标题：${sessionTitle || '（未命名）'}`,
    `已完成：第 ${turn} 轮`,
    `已有词条：${tags}`,
    '<最近对话>',
    (dialogueText || '').trim(),
    '</最近对话>',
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
