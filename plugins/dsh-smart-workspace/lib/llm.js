// 辅助 LLM 调用：用会话当前模型（或配置的摘要模型）生成标题/摘要与词条。
// 只收集 text 内容；finish 为 error/aborted 时抛出可读错误，由调用方决定回退或下轮重试。

/** 解析本次摘要调用应使用的 provider/model。 */
export function resolveRoute({ config, agent, session, events }) {
  if (config?.llmProvider && config?.llmModel) {
    return { provider: config.llmProvider, model: config.llmModel, source: 'config' }
  }
  try {
    const current = agent?.model?.current?.()
    if (current?.provider && current?.model) return { provider: current.provider, model: current.model, source: 'agent' }
  } catch { /* fall through */ }
  try {
    const header = session?.requestHeader?.()
    if (header?.config?.provider && header?.config?.model) {
      return { provider: header.config.provider, model: header.config.model, source: 'header' }
    }
  } catch { /* fall through */ }
  for (let i = (events?.length ?? 0) - 1; i >= 0; i--) {
    const event = events[i]
    if (event?.type !== 'assistant/message') continue
    const source = event.data?.message?.source
    if (source?.kind === 'model' && source.provider && source.model) {
      return { provider: source.provider, model: source.model, source: 'assistant' }
    }
  }
  return null
}

/**
 * 调用一次辅助文本生成。
 * @param {object} options
 * @param {object} options.ctx - 宿主上下文（需 llm 服务）
 * @param {{provider: string, model: string}} options.route
 * @param {string} options.system
 * @param {string} options.prompt
 * @param {string} [options.sessionId]
 * @param {number} [options.maxTokens]
 * @param {number} [options.timeoutMs]
 * @param {string} [options.purpose]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<{text: string, provider: string, model: string}>}
 */
export async function generateText({
  ctx, route, system, prompt, sessionId, maxTokens = 400, timeoutMs = 45000, purpose = 'smart-workspace', signal,
}) {
  if (!ctx?.llm?.prepareCall) throw new Error('llm 服务不可用')
  if (!route?.provider || !route?.model) throw new Error('无法确定当前对话使用的模型')
  const timeout = AbortSignal.timeout(Math.max(5000, Number(timeoutMs) || 45000))
  const callSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  const call = await ctx.llm.prepareCall({ provider: route.provider, model: route.model, maxTokens }, callSignal)
  const options = {
    ...call.config,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    system,
    ...(sessionId ? { sessionId } : {}),
    purpose,
    signal: callSignal,
  }
  let text = ''
  let finish = null
  for await (const chunk of call.stream(options)) {
    if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
    else if (chunk?.type === 'block-end' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string' && !text) text += chunk.block.text
    else if (chunk?.type === 'finish') finish = chunk.reason ?? null
  }
  if (finish && (finish.kind === 'error' || finish.kind === 'aborted')) {
    const failure = finish.failure ?? {}
    const message = failure.message || failure.code || (finish.kind === 'aborted' ? '模型调用被取消' : '模型调用失败')
    throw new Error(`摘要模型调用失败（${finish.kind}）：${message}`)
  }
  const result = text.trim()
  if (!result) throw new Error(`摘要模型没有返回文本${finish?.kind ? `（finish=${finish.kind}）` : ''}`)
  return {
    text: result,
    provider: call.config?.provider ?? route.provider,
    model: call.config?.model ?? route.model,
  }
}
