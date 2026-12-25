import test from 'node:test'
import assert from 'node:assert/strict'
import { generateText, resolveRoute } from '../lib/llm.js'
import { defaultRootDirectory, readConfig } from '../lib/config.js'

function fakeCtx(chunks, { prepareError, config = { provider: 'fake', model: 'm', maxTokens: 123 } } = {}) {
  const calls = []
  const ctx = {
    llm: {
      async prepareCall(callConfig, signal) {
        calls.push({ config: callConfig, signal })
        if (prepareError) throw prepareError
        return {
          config,
          async *stream(options) {
            calls.push({ options })
            for (const chunk of chunks) {
              if (chunk instanceof Error) throw chunk
              yield chunk
            }
          },
        }
      },
    },
  }
  return { ctx, calls }
}

test('resolveRoute 优先级：配置 → agent → requestHeader → 最后一条 assistant 事件 → null', () => {
  const config = { llmProvider: 'cfg', llmModel: 'cfg-m' }
  assert.deepEqual(
    resolveRoute({ config, agent: { model: { current: () => ({ provider: 'ag', model: 'ag-m' }) } } }),
    { provider: 'cfg', model: 'cfg-m', source: 'config' },
  )
  const agent = { model: { current: () => ({ provider: 'ag', model: 'ag-m' }) } }
  assert.equal(resolveRoute({ config: {}, agent }).source, 'agent')
  assert.deepEqual(resolveRoute({ config: { llmProvider: 'only-one' }, agent }), { provider: 'ag', model: 'ag-m', source: 'agent' }, 'provider/model 必须成对才生效')
  const session = { requestHeader: () => ({ config: { provider: 'hdr', model: 'hdr-m' } }) }
  assert.equal(resolveRoute({ session }).source, 'header')
  const events = [
    { type: 'assistant/message', data: { message: { source: { kind: 'model', provider: 'old', model: 'old-m' } } } },
    { type: 'assistant/message', data: { message: { source: { kind: 'model', provider: 'new', model: 'new-m' } } } },
    { type: 'assistant/message', data: { message: { source: { kind: 'title', provider: 'x', model: 'y' } } } },
  ]
  assert.equal(resolveRoute({ events }).provider, 'new')
  assert.equal(resolveRoute({ events: [] }), null)
  assert.equal(resolveRoute({ agent: { model: { current: () => { throw new Error('x') } } } }), null)
})

test('generateText：收集 text-delta、传 sessionId/purpose/maxTokens，并返回最终文本', async () => {
  const { ctx, calls } = fakeCtx([
    { type: 'text-delta', text: '{"title":' },
    { type: 'text-delta', text: '"栗子账本"}' },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
  const result = await generateText({
    ctx, route: { provider: 'p', model: 'm' }, system: 'sys', prompt: 'hello',
    sessionId: 's1', maxTokens: 600, purpose: 'my-purpose',
  })
  assert.deepEqual(result, { text: '{"title":"栗子账本"}', provider: 'fake', model: 'm' })
  assert.equal(calls[0].config.provider, 'p')
  assert.equal(calls[0].config.model, 'm')
  assert.equal(calls[0].config.maxTokens, 600)
  assert.ok(calls[0].signal instanceof AbortSignal)
  const options = calls[1].options
  assert.equal(options.sessionId, 's1')
  assert.equal(options.purpose, 'my-purpose')
  assert.equal(options.system, 'sys')
  assert.deepEqual(options.messages[0], { role: 'user', content: [{ type: 'text', text: 'hello' }] })
  assert.equal(options.signal, calls[0].signal)
})

test('generateText：没有 text-delta 时用 block-end 文本，有 delta 时不重复', async () => {
  const onlyBlock = fakeCtx([
    { type: 'block-end', block: { type: 'text', text: '块文本' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
  assert.equal((await generateText({ ctx: onlyBlock.ctx, route: { provider: 'p', model: 'm' }, system: 's', prompt: 'p' })).text, '块文本')

  const both = fakeCtx([
    { type: 'text-delta', text: '增量' },
    { type: 'block-end', block: { type: 'text', text: '完整文本不应重复' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
  assert.equal((await generateText({ ctx: both.ctx, route: { provider: 'p', model: 'm' }, system: 's', prompt: 'p' })).text, '增量')
})

test('generateText：finish error/aborted、空文本、流内异常、缺少服务/路由都抛出可读错误', async () => {
  const errored = fakeCtx([{ type: 'finish', reason: { kind: 'error', failure: { message: 'quota exceeded' } } }])
  await assert.rejects(
    () => generateText({ ctx: errored.ctx, route: { provider: 'p', model: 'm' }, system: 's', prompt: 'p' }),
    /quota exceeded/,
  )
  const aborted = fakeCtx([{ type: 'finish', reason: { kind: 'aborted' } }])
  await assert.rejects(
    () => generateText({ ctx: aborted.ctx, route: { provider: 'p', model: 'm' }, system: 's', prompt: 'p' }),
    /模型调用被取消/,
  )
  const empty = fakeCtx([{ type: 'finish', reason: { kind: 'stop' } }])
  await assert.rejects(
    () => generateText({ ctx: empty.ctx, route: { provider: 'p', model: 'm' }, system: 's', prompt: 'p' }),
    /没有返回文本/,
  )
  const broken = fakeCtx([new Error('socket closed')])
  await assert.rejects(
    () => generateText({ ctx: broken.ctx, route: { provider: 'p', model: 'm' }, system: 's', prompt: 'p' }),
    /socket closed/,
  )
  await assert.rejects(
    () => generateText({ ctx: {}, route: { provider: 'p', model: 'm' }, system: 's', prompt: 'p' }),
    /llm 服务不可用/,
  )
  await assert.rejects(
    () => generateText({ ctx: empty.ctx, route: {}, system: 's', prompt: 'p' }),
    /无法确定当前对话使用的模型/,
  )
  const prepareFail = fakeCtx([], { prepareError: new Error('prepare failed') })
  await assert.rejects(
    () => generateText({ ctx: prepareFail.ctx, route: { provider: 'p', model: 'm' }, system: 's', prompt: 'p' }),
    /prepare failed/,
  )
})

test('generateText：已取消的外部 signal 会使带超时的组合信号中止', async () => {
  const { ctx, calls } = fakeCtx([{ type: 'finish', reason: { kind: 'aborted' } }])
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    () => generateText({ ctx, route: { provider: 'p', model: 'm' }, system: 's', prompt: 'p', signal: controller.signal }),
    /模型调用被取消/,
  )
  assert.equal(calls[0].signal.aborted, true)
})

test('readConfig：默认值、getter ref、绝对路径回退、数值夹紧、空白标题兜底', () => {
  const defaults = readConfig({})
  assert.equal(defaults.workspaceRoot, defaultRootDirectory())
  assert.equal(defaults.workspaceTitle, '智能工作区')
  assert.equal(defaults.defaultWorkspace, true)
  assert.equal(defaults.tagInterval, 3)
  assert.equal(defaults.maxReadChars, 4000)
  assert.equal(defaults.llmProvider, '')
  assert.equal(defaults.llmModel, '')

  let value = 'D:\\Custom Root'
  let enabled = false
  const config = {
    workspaceRoot: { get: () => value },
    workspaceTitle: { get: () => '  新工作区  ' },
    defaultWorkspace: { get: () => enabled },
    tagInterval: { get: () => 60.9 },
    llmProvider: { get: () => '  provider-x ' },
    llmModel: { get: () => '  model-y ' },
    maxReadChars: { get: () => 99999 },
  }
  const read = readConfig(config)
  assert.equal(read.workspaceRoot, 'D:\\Custom Root')
  assert.equal(read.workspaceTitle, '新工作区')
  assert.equal(read.defaultWorkspace, false)
  assert.equal(read.tagInterval, 50)
  assert.equal(read.maxReadChars, 16000)
  assert.equal(read.llmProvider, 'provider-x')
  assert.equal(read.llmModel, 'model-y')

  const invalid = readConfig({ workspaceRoot: 'relative/path', workspaceTitle: '   ', tagInterval: -2, maxReadChars: 200, defaultWorkspace: { get: () => { throw new Error('x') } } })
  assert.equal(invalid.workspaceRoot, defaultRootDirectory())
  assert.equal(invalid.workspaceRootInvalid, true)
  assert.equal(invalid.workspaceTitle, '智能工作区')
  assert.equal(invalid.tagInterval, 0)
  assert.equal(invalid.maxReadChars, 4000)
  assert.equal(invalid.defaultWorkspace, true)
  assert.equal(readConfig({ tagInterval: 'abc', maxReadChars: 'abc' }).tagInterval, 0)
  assert.equal(readConfig({ tagInterval: 2.9, maxReadChars: 2500 }).tagInterval, 2)
  assert.equal(readConfig({ tagInterval: 2.9, maxReadChars: 2500 }).maxReadChars, 2500)
  assert.equal(readConfig(null).workspaceTitle, '智能工作区')
})
