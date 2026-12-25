import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FALLBACK_DIR_NAME, chooseUniqueName, cleanTitle, collapseWhitespace, sanitizeDirName,
} from '../lib/naming.js'
import {
  buildTagsPrompt, buildTitlePrompt, parseTitle, parseTags, TAGS_SYSTEM, TITLE_SYSTEM,
} from '../lib/prompts.js'
import { parseTagsResponse, parseTitleResponse, tagsToText } from '../lib/parsing.js'
import {
  dialogueToText, extractDialogue, extractText, humanMessages, recentMessages, recentTurns, tailChars,
  TAGS_INPUT_LIMITS, TITLE_INPUT_LIMITS, titleDigest,
} from '../lib/transcript.js'

test('标题清理：剥离强调、书名号、编号与首尾标点，并按字符截断', () => {
  assert.equal(cleanTitle('**栗子账本方案**'), '栗子账本方案')
  assert.equal(cleanTitle('《项目复盘》'), '项目复盘')
  assert.equal(cleanTitle('1. 周报自动化'), '周报自动化')
  assert.equal(cleanTitle('“旅行计划”。'), '旅行计划')
  assert.equal(cleanTitle('  \n  '), FALLBACK_DIR_NAME)
  assert.equal(cleanTitle('...', { fallback: '兜底' }), '兜底')
  assert.equal(cleanTitle('一二三四五六七八九十', { maxLength: 4 }), '一二三四')
  assert.equal(cleanTitle('多行\n标题'), '多行 标题')
})

test('目录名：清除 Windows 非法字符、保留设备名、尾点空格与路径分隔符', () => {
  assert.equal(sanitizeDirName('a/b\\c:d*e?f"g<h>i|j'), 'a b c d e f g h i j')
  assert.equal(sanitizeDirName('  .隐藏.  '), '隐藏')
  assert.equal(sanitizeDirName('CON'), '_CON')
  assert.equal(sanitizeDirName('con.txt'), '_con.txt')
  assert.equal(sanitizeDirName('COM1'), '_COM1')
  assert.equal(sanitizeDirName('...'), FALLBACK_DIR_NAME)
  assert.equal(sanitizeDirName('..', { fallback: '安全名' }), '安全名')
  assert.equal(sanitizeDirName('“引号标题”'), '引号标题')
  assert.equal(sanitizeDirName('一二三四五六七八九十', { maxLength: 8 }), '一二三四五六七八')
  assert.ok(!sanitizeDirName('a/b/c').includes('/'))
})

test('目录去重：大小写不敏感，按 -2、-3 递增，不覆盖已有目录', () => {
  assert.equal(chooseUniqueName('账本', ['其他']), '账本')
  assert.equal(chooseUniqueName('Ledger', ['ledger']), 'Ledger-2')
  assert.equal(chooseUniqueName('账本', ['账本', '账本-2', '账本-3']), '账本-4')
  assert.equal(chooseUniqueName('账本', new Set(['账本'])), '账本-2')
})

test('标题解析：JSON / 代码围栏 / 前后带解释 / 退化纯文本', () => {
  const json = parseTitleResponse('{"title":"栗子账本方案","summary":"设计账本表结构与导入流程"}', { fallback: '未命名' })
  assert.deepEqual(json, { title: '栗子账本方案', summary: '设计账本表结构与导入流程', parsed: true })

  const fenced = parseTitleResponse('```json\n{"title":"旅行计划","summary":"规划五日行程"}\n```', { fallback: '未命名' })
  assert.equal(fenced.title, '旅行计划')
  assert.equal(fenced.parsed, true)

  const noisy = parseTitleResponse('好的，结果如下：\n{"name":"周报自动化","description":"整理每周进展"}\n希望有帮助', { fallback: '未命名' })
  assert.equal(noisy.title, '周报自动化')
  assert.equal(noisy.summary, '整理每周进展')
  assert.equal(noisy.parsed, true)

  const ChineseKeys = parseTitleResponse('{"标题":"读书笔记","摘要":"摘录要点"}', { fallback: '未命名' })
  assert.equal(ChineseKeys.title, '读书笔记')
  assert.equal(ChineseKeys.summary, '摘录要点')

  const plain = parseTitleResponse('标题：栗子账本方案\n第二行随便写', { fallback: '未命名' })
  assert.equal(plain.title, '栗子账本方案')
  assert.equal(plain.parsed, false)

  const empty = parseTitleResponse('   ', { fallback: '首条消息兜底' })
  assert.equal(empty.title, '首条消息兜底')
  assert.equal(empty.parsed, false)
})

test('标签解析：对象、数组、列表、围栏、去重、过滤空值并限制 2 个', () => {
  assert.deepEqual(parseTags('{"tags":["向量检索","DSH 插件"]}'), ['向量检索', 'DSH 插件'])
  assert.deepEqual(parseTags('```json\n{"tags": ["#栗子账本", "1. 数据导入", "多余标签"]}\n```'), ['栗子账本', '数据导入'])
  assert.deepEqual(parseTags('["旅行计划","机票预订"]'), ['旅行计划', '机票预订'])
  assert.deepEqual(parseTags('标签：周报自动化、任务管理、无关项'), ['周报自动化', '任务管理'])
  assert.deepEqual(parseTags('- 向量检索\n- 向量检索\n- 本地模型'), ['向量检索', '本地模型'])
  assert.deepEqual(parseTags('{"tags":["无","none",""]}'), [])
  assert.deepEqual(parseTags('抱歉，我无法总结'), [])
  assert.deepEqual(parseTags('不是合法标签'), [])
  assert.deepEqual(parseTags(''), [])
  assert.equal(parseTagsResponse('{"tags":["a","b","c","d"]}', { maxTags: 4 }).length, 4)
  assert.deepEqual(parseTags('{"tags":[{"text":"账本"},{"tag":"检索"}]}'), ['账本', '检索'])
  assert.equal(tagsToText(['甲', { text: '乙' }, null, { text: '' }]), '甲 乙')
})

test('对话提取：只取真人提问与模型回答，忽略内部来源与工具/推理块', () => {
  const events = [
    {
      type: 'user/message', seq: 1,
      data: { turn: 1, message: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '帮我设计栗子账本' }] } },
    },
    {
      type: 'user/message', seq: 2,
      data: { turn: 1, message: { role: 'user', source: { kind: 'system' }, content: [{ type: 'text', text: '<system>内部提示' }] } },
    },
    {
      type: 'assistant/message', seq: 3,
      data: {
        turn: 1,
        message: {
          role: 'assistant', source: { kind: 'model', provider: 'fake', model: 'm' },
          content: [
            { type: 'reasoning', text: '思考过程不应进入摘要' },
            { type: 'tool-call', name: 'smart_workspace_search' },
            { type: 'text', text: '先设计三张表' },
            { type: 'text', text: '再写导入流程' },
          ],
        },
      },
    },
    {
      type: 'assistant/message', seq: 4,
      data: { turn: 1, message: { role: 'assistant', source: { kind: 'title' }, content: [{ type: 'text', text: '内部标题' }] } },
    },
    { type: 'turn/end', seq: 5, data: { turn: 1, reason: { kind: 'completed' } } },
    {
      type: 'assistant/message', seq: 6,
      data: { turn: 2, message: { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '第二轮回答' }] } },
    },
    {
      type: 'user/message', seq: 7,
      data: { turn: 2, message: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第二轮提问' }] } },
    },
    { type: 'turn/end', seq: 8, data: { turn: 2, reason: { kind: 'completed' } } },
  ]
  const dialogue = extractDialogue(events)
  assert.deepEqual(dialogue.map((item) => [item.role, item.text, item.turn]), [
    ['user', '帮我设计栗子账本', 1],
    ['assistant', '先设计三张表\n再写导入流程', 1],
    ['assistant', '第二轮回答', 2],
    ['user', '第二轮提问', 2],
  ])
  assert.equal(extractDialogue(events, { maxMessages: 2 }).length, 2)
  assert.deepEqual(extractDialogue(null), [])
  assert.deepEqual(extractDialogue([null, {}, { type: 'assistant/message' }]), [])
})

test('文本提取、消息筛选与截断', () => {
  assert.equal(extractText('直接字符串'), '直接字符串')
  assert.equal(extractText([{ type: 'text', content: '旧字段' }, { type: 'tool-result', text: 'x' }]), '旧字段')
  assert.equal(extractText(null), '')

  const messages = [
    { role: 'user', text: '一' }, { role: 'assistant', text: '答一' },
    { role: 'user', text: '二' }, { role: 'assistant', text: '答二' },
    { role: 'user', text: '三' }, { role: 'assistant', text: '答三' },
  ]
  assert.deepEqual(humanMessages(messages).map((m) => m.text), ['一', '二', '三'])
  assert.deepEqual(recentMessages(messages, 2).map((m) => m.text), ['三', '答三'])
  assert.deepEqual(recentTurns(messages, 2).map((m) => m.text), ['二', '答二', '三', '答三'])
  assert.deepEqual(recentTurns(messages, 0), [])
  assert.deepEqual(recentTurns(messages, 99).length, 6)

  assert.equal(tailChars('abcdefghij', 4), '…hij')
  assert.equal(tailChars('abc', 10), 'abc')
  assert.equal(tailChars('abc', 0), '')
  const rendered = dialogueToText([
    { role: 'user', text: 'A'.repeat(30) },
    { role: 'assistant', text: 'B'.repeat(30) },
  ], { maxChars: 40, maxMessageChars: 10 })
  assert.ok(rendered.startsWith('…'))
  assert.ok(rendered.length <= 40)
  assert.ok(rendered.includes('[助手]'))
  assert.ok(rendered.includes('已截断'))
  assert.equal(collapseWhitespace(' a \n\t b '), 'a b')
})

test('parseTitle 是带兜底的薄包装', () => {
  assert.equal(parseTitle('not json at all\nsecond line', '首条消息').title, 'not json at all')
  assert.equal(parseTitle('', '首条消息').title, '首条消息')
})

test('extractDialogue：滚动窗口只保留尾部，长会话下结果与 slice 一致', () => {
  const events = []
  for (let turn = 1; turn <= 80; turn += 1) {
    events.push({ type: 'user/message', seq: turn * 2, data: { turn, message: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: `问${turn}` }] } } })
    events.push({ type: 'assistant/message', seq: turn * 2 + 1, data: { turn, message: { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: `答${turn}` }] } } })
    events.push({ type: 'turn/end', seq: turn * 2 + 2, data: { turn } })
  }
  const all = extractDialogue(events, { maxMessages: 500 })
  for (const maxMessages of [1, 2, 7, 60]) {
    const windowed = extractDialogue(events, { maxMessages })
    assert.deepEqual(windowed, all.slice(-maxMessages), `maxMessages=${maxMessages}`)
    assert.equal(windowed.length, maxMessages)
  }
  assert.equal(extractDialogue(events, { maxMessages: 7 }).at(-1).text, '答80')
})

test('titleDigest：仅首条用户消息 + 最后一条助手回答，受长度上限约束', () => {
  const middle = { role: 'assistant', text: 'MIDDLE_SHOULD_NOT_APPEAR' }
  const messages = [
    { role: 'user', text: `开头诉求${'甲'.repeat(6000)}` },
    middle,
    { role: 'assistant', text: 'EARLIER_ANSWER_SHOULD_NOT_APPEAR' },
    { role: 'user', text: '中间追问' },
    { role: 'assistant', text: `最终交付${'乙'.repeat(6000)}` },
  ]
  const digest = titleDigest(messages)
  assert.ok(digest.includes('开头诉求'))
  assert.ok(digest.includes('最终交付'))
  assert.ok(digest.includes('已截断'))
  assert.ok(digest.length <= TITLE_INPUT_LIMITS.maxChars)
  assert.ok(!digest.includes('MIDDLE_SHOULD_NOT_APPEAR'))
  assert.ok(!digest.includes('EARLIER_ANSWER_SHOULD_NOT_APPEAR'))

  const short = titleDigest([
    { role: 'user', text: '帮我做账本' },
    { role: 'assistant', text: '先画表结构' },
  ])
  assert.equal(short, '[用户]\n帮我做账本\n\n[助手]\n先画表结构')
  assert.equal(titleDigest([]), '')
  assert.equal(titleDigest(null), '')
})

test('提示词与预算：系统提示精简、标题/词条输入有明确上限', () => {
  assert.ok(TITLE_SYSTEM.length < 240, `标题系统提示 ${TITLE_SYSTEM.length} 字`)
  assert.ok(TAGS_SYSTEM.length < 210, `词条系统提示 ${TAGS_SYSTEM.length} 字`)
  assert.ok(TITLE_INPUT_LIMITS.maxChars <= 4500)
  assert.ok(TITLE_INPUT_LIMITS.firstUserMaxChars + TITLE_INPUT_LIMITS.assistantMaxChars <= TITLE_INPUT_LIMITS.maxChars)
  assert.ok(TAGS_INPUT_LIMITS.maxChars <= 4000)
  assert.equal(TAGS_INPUT_LIMITS.turns, 2)
  assert.ok(TAGS_INPUT_LIMITS.maxMessageChars <= 1400)

  const titlePrompt = buildTitlePrompt({
    dialogueText: titleDigest([
      { role: 'user', text: '主题'.repeat(5000) },
      { role: 'assistant', text: '产出'.repeat(5000) },
    ]),
  })
  const tagsPrompt = buildTagsPrompt({
    dialogueText: dialogueToText([{ role: 'user', text: '最近话题'.repeat(1000) }], { maxChars: TAGS_INPUT_LIMITS.maxChars, maxMessageChars: TAGS_INPUT_LIMITS.maxMessageChars }),
    existingTags: ['旧词条'], turn: 6, sessionTitle: '测试标题',
  })
  assert.ok(titlePrompt.length < 4800, `标题用户提示 ${titlePrompt.length} 字`)
  assert.ok(tagsPrompt.length < 4400, `词条用户提示 ${tagsPrompt.length} 字`)
  assert.ok(tagsPrompt.includes('第 6 轮'))
  assert.ok(tagsPrompt.includes('最近话题'))
})
