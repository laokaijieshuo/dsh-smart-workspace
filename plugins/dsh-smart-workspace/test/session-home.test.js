import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import {
  attachSmartSession, ensureSessionHome, homeExists, homeForSession, homesRoot, installSessionHomePolicy,
  isManagedCwd, isManagedHome, linkTitleDirectory, resolveTitleTarget, syncWorkspaceMembership,
} from '../lib/session-home.js'

async function rootFixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'dsh-sw-home-'))
  const root = join(base, '智能工作区')
  await mkdir(root, { recursive: true })
  t.after(async () => { await rm(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 40 }) })
  return { base, root }
}

test('session-home：home 判定、标题链接与受管目标解析', async (t) => {
  const { base, root } = await rootFixture(t)
  const home = await ensureSessionHome(root, 's-1')
  assert.equal(home, homeForSession(root, 's-1'))
  assert.equal(isManagedHome(root, home), true)
  assert.equal(isManagedHome(root, join(root, '标题')), false)
  assert.equal(isManagedCwd(root, root), true)
  assert.equal(isManagedCwd(root, home), true)
  assert.equal(isManagedCwd(root, join(root, '其他')), false)
  assert.equal(isManagedCwd(root, join(base, '其他')), false)
  // sessionId 中的路径分隔符/点前缀不会造成目录穿越
  const odd = homeForSession(root, '../../evil/..')
  assert.equal(odd.startsWith(homesRoot(root) + sep), true, '非法 sessionId 被清理后仍只能落在 homes 目录内')

  const title = join(root, '第一个标题')
  await linkTitleDirectory(root, 's-1', title)
  const target = await resolveTitleTarget(root, title)
  assert.equal(target.realTarget, home)
  await assert.rejects(resolveTitleTarget(root, root), /根目录本身|直接子目录/)
  await assert.rejects(resolveTitleTarget(root, join(root, '.smart-workspace', 'homes', 's-1')), /直接子目录/)
  assert.equal(await homeExists(root, 's-1'), true)
  assert.equal(await homeExists(root, 'missing'), false)
})

test('installSessionHomePolicy：智能工作区的新会话预分配 home 并挂回工作区，其他创建不拦截', async (t) => {
  const { root } = await rootFixture(t)
  const requests = []
  const attached = []
  const created = []
  const headers = new Map()
  const sessionPaths = new Map()
  let failMutate = false
  const controller = {
    async create(request) {
      requests.push({ ...request })
      await mkdir(request.cwd, { recursive: true })
      created.push(request)
      const sessionId = request.sessionId
      headers.set(sessionId, { id: sessionId, cwd: request.cwd })
      sessionPaths.set(sessionId, request.cwd)
      return { sessionId, agentPreset: request.agentPreset ?? 'standard' }
    },
  }
  const original = controller.create
  const record = { id: 'ws-1', title: '智能工作区', path: root, sessionIds: [] }
  const workspace = {
    id: 'ws-1',
    path: root,
    get record() { return record },
    async mutate(fn) {
      if (failMutate) throw new Error('disk full')
      const next = fn(record)
      if (next !== record) Object.assign(record, next)
    },
    async attachSession(id) {
      attached.push(id)
    },
  }
  const registry = {
    headers,
    sessionPaths,
    host: {
      candidateMatches: (id, path) => sessionPaths.get(id) === path,
      readSessionHeader: async (id) => {
        if (!headers.has(id)) throw new Error('no such session')
        return headers.get(id)
      },
      rememberSessionPath: (id, path) => { sessionPaths.set(id, path) },
    },
    get: (id) => (id === 'ws-1' ? workspace : undefined),
  }
  const ctx = {
    get(name) {
      if (name === 'sessionController') return controller
      if (name === 'workspaceRegistry') return registry
      return undefined
    },
  }
  const warnings = []
  const runtime = { root, workspaceId: 'ws-1' }
  const dispose = installSessionHomePolicy({
    ctx, getRuntime: () => runtime, logger: { warn: (m) => warnings.push(m), info: () => {} },
  })
  // 重复安装不叠加包装
  installSessionHomePolicy({ ctx, getRuntime: () => runtime, logger: { warn: () => {}, info: () => {} } })

  const result = await controller.create({ workspaceId: 'ws-1', cwd: undefined, sessionId: 'old-blank', agentPreset: 'standard', reusable: () => true })
  assert.match(result.sessionId, /^[0-9a-f-]{36}$/)
  assert.notEqual(result.sessionId, 'old-blank', '不复用 header.cwd 指向 root 的旧草稿')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].workspaceId, undefined)
  assert.equal(requests[0].sessionId, result.sessionId)
  assert.equal(requests[0].cwd, homeForSession(root, result.sessionId))
  assert.equal(requests[0].agentPreset, 'standard')
  assert.equal((await stat(homeForSession(root, result.sessionId))).isDirectory(), true)
  assert.deepEqual(attached, [], '受管 home 会话不经过原生 attachSession（其 cwd 校验会拒绝）')
  assert.deepEqual(record.sessionIds, [result.sessionId], '会话写入原生工作区成员并持久化')
  assert.equal(registry.host.candidateMatches(result.sessionId, root), true, '受管 home 在成员校验中归属于父工作区')
  assert.equal(registry.host.candidateMatches(result.sessionId, join(root, '其他')), false)
  assert.equal(warnings.length, 0)

  // 直接 cwd=root（未指定 workspaceId）同样接管并加入 ws-1
  const direct = await controller.create({ cwd: root })
  assert.equal(requests.length, 2)
  assert.equal(requests[1].cwd, homeForSession(root, direct.sessionId))
  assert.equal(record.sessionIds.includes(direct.sessionId), true)
  assert.equal(attached.length, 0)

  // 其他工作区的创建原样透传，不预分配 home、不 attach
  const other = await controller.create({ workspaceId: 'ws-other', cwd: 'D:\other' })
  assert.equal(requests.length, 3)
  assert.equal(requests[2].workspaceId, 'ws-other')
  assert.equal(other.sessionId, undefined)
  assert.equal(record.sessionIds.length, 2)

  // 成员写入失败只告警，不破坏已创建的会话
  failMutate = true
  const before = warnings.length
  const third = await controller.create({ workspaceId: 'ws-1' })
  assert.ok(third.sessionId)
  assert.equal(warnings.length, before + 1)
  assert.match(warnings.at(-1), /挂回智能工作区失败/)
  assert.equal(record.sessionIds.includes(third.sessionId), false)
  failMutate = false

  // 卸载恢复原始方法
  const patchedCandidate = registry.host.candidateMatches
  dispose()
  assert.equal(controller.create, original)
  assert.notEqual(registry.host.candidateMatches, patchedCandidate)
  assert.equal(registry.host.candidateMatches(result.sessionId, root), false)
})

test('installSessionHomePolicy：首页的受管空白草稿沿用原 ID，活跃草稿或其他路径不复用', async (t) => {
  const { root } = await rootFixture(t)
  const requests = []
  const headers = new Map()
  const sessionPaths = new Map()
  const live = new Map()
  const boundaries = new Map()
  let nextTurn = null
  const agents = {
    get: (id) => live.get(id),
    turnBoundaryOf: (session) => boundaries.get(session.id),
  }
  const sessions = { get: (id) => live.get(id) }
  const controller = {
    async create(request) {
      requests.push({ ...request })
      await mkdir(request.cwd, { recursive: true })
      headers.set(request.sessionId, { id: request.sessionId, cwd: request.cwd })
      sessionPaths.set(request.sessionId, request.cwd)
      return { sessionId: request.sessionId }
    },
  }
  const record = { id: 'ws-1', title: '智能工作区', path: root, sessionIds: [] }
  const workspace = {
    id: 'ws-1', path: root, get record() { return record },
    async mutate(fn) { const next = fn(record); if (next !== record) Object.assign(record, next) },
    async attachSession(id) { throw new Error('不应走 cwd 校验严格的原生 attach：' + id) },
  }
  const registry = {
    headers, sessionPaths,
    host: {
      candidateMatches: (id, path) => sessionPaths.get(id) === path,
      readSessionHeader: async (id) => headers.get(id),
      rememberSessionPath: (id, path) => { sessionPaths.set(id, path) },
    },
    get: (id) => (id === 'ws-1' ? workspace : undefined),
  }
  const ctx = {
    get(name) {
      if (name === 'sessionController') return controller
      if (name === 'workspaceRegistry') return registry
      if (name === 'agents') return agents
      if (name === 'sessions') return sessions
      return undefined
    },
  }
  const warnings = []
  const dispose = installSessionHomePolicy({
    ctx, getRuntime: () => ({ root, workspaceId: 'ws-1' }), logger: { warn: (m) => warnings.push(m), info: () => {} },
  })

  // 模拟首页自动落下的空白草稿：header.cwd 已是它自己的受管 home。
  const draftId = 'draft-blank'
  const draftHome = await ensureSessionHome(root, draftId)
  headers.set(draftId, { id: draftId, cwd: draftHome })
  sessionPaths.set(draftId, draftHome)
  live.set(draftId, { header: headers.get(draftId), session: { id: draftId } })
  boundaries.set(draftId, { openTurnStartSeq: null, lastTurn: 0 })

  const reused = await controller.create({ workspaceId: 'ws-1', sessionId: draftId, agentPreset: 'standard' })
  assert.equal(reused.sessionId, draftId, '空白草稿复用原 sessionId，不新增孤儿会话')
  assert.equal(requests.at(-1).sessionId, draftId)
  assert.equal(requests.at(-1).cwd, draftHome)
  assert.deepEqual(record.sessionIds, [draftId])
  assert.equal(warnings.length, 0)

  // 草稿已有对话（非空白）时绝不复用；原生会另铸新 ID，另铸前就应生成新的 home/ID。
  boundaries.set(draftId, { openTurnStartSeq: null, lastTurn: 1 })
  const active = await controller.create({ workspaceId: 'ws-1', sessionId: draftId })
  assert.notEqual(active.sessionId, draftId)
  assert.match(active.sessionId, /^[0-9a-f-]{36}$/)
  assert.equal(requests.at(-1).cwd, homeForSession(root, active.sessionId))
  assert.equal(record.sessionIds.includes(active.sessionId), true)
  assert.equal(await homeExists(root, draftId), true, '活跃会话的原 home 不会被清理')
  assert.equal(await homeExists(root, active.sessionId), true)

  // header.cwd 与受管 home 不匹配（例如根 cwd 的旧草稿）时不复用。
  const legacyId = 'draft-legacy'
  live.set(legacyId, { header: { id: legacyId, cwd: root }, session: { id: legacyId } })
  boundaries.set(legacyId, { openTurnStartSeq: null, lastTurn: 0 })
  const legacy = await controller.create({ workspaceId: 'ws-1', sessionId: legacyId })
  assert.notEqual(legacy.sessionId, legacyId)
  assert.equal(requests.at(-1).cwd, homeForSession(root, legacy.sessionId))
  assert.equal(warnings.length, 0)

  dispose()
})

test('attachSmartSession / syncWorkspaceMembership：重启后恢复受管 home 的工作区归属，普通会话不误加', async (t) => {
  const { root, base } = await rootFixture(t)
  const home = await ensureSessionHome(root, 's-managed')
  const other = join(base, '其他工作区')
  await mkdir(other, { recursive: true })
  const headers = new Map([
    ['s-managed', { id: 's-managed', cwd: home }],
    ['s-root', { id: 's-root', cwd: root }],
    ['s-other', { id: 's-other', cwd: other }],
  ])
  const sessionPaths = new Map([
    ['s-managed', home],
    ['s-root', root],
    ['s-other', other],
  ])
  const record = { id: 'ws-1', title: '智能工作区', path: root, sessionIds: [] }
  const workspace = {
    id: 'ws-1',
    path: root,
    get record() { return record },
    async mutate(fn) {
      const next = fn(record)
      if (next !== record) Object.assign(record, next)
    },
    async attachSession(id) { attached.push(id) },
  }
  const attached = []
  const registry = {
    headers,
    sessionPaths,
    host: {
      candidateMatches: (id, path) => sessionPaths.get(id) === path || !sessionPaths.has(id),
      readSessionHeader: async (id) => headers.get(id),
      rememberSessionPath: (id, path) => { sessionPaths.set(id, path) },
    },
    get: (id) => (id === 'ws-1' ? workspace : undefined),
  }
  const controller = { async create(request) { return { sessionId: request.sessionId } } }
  const ctx = { get: (name) => (name === 'workspaceRegistry' ? registry : name === 'sessionController' ? controller : undefined) }
  const warnings = []
  const restore = installSessionHomePolicy({
    ctx,
    getRuntime: () => ({ root, workspaceId: 'ws-1' }),
    getSessionIds: () => ['s-managed', 's-root', 's-other', 's-missing'],
    logger: { warn: (m) => warnings.push(m), info: () => {} },
  })

  // 启动同步是异步触发的；等待它把受管会话写进空 record。
  for (let i = 0; i < 100 && !record.sessionIds.includes('s-managed'); i += 1) await new Promise((r) => setTimeout(r, 5))
  assert.equal(record.sessionIds.includes('s-managed'), true, '受管 home 会话在重启后重新加入根工作区')
  assert.equal(record.sessionIds.includes('s-root'), false, '根 cwd 的旧会话仍由原生逻辑管理，不被重复加入')
  assert.equal(record.sessionIds.includes('s-other'), false, '其他工作区会话不被误加')
  assert.equal(registry.host.candidateMatches('s-managed', root), true)
  assert.equal(registry.host.candidateMatches('s-other', root), false)
  assert.deepEqual(attached, [])

  // 幂等：重复调用不会产生重复成员
  await attachSmartSession({ ctx, registry, workspace, sessionId: 's-managed', logger: { warn: (m) => warnings.push(m) } })
  assert.deepEqual(record.sessionIds, ['s-managed'])
  assert.equal(warnings.length, 0)
  restore()
})

test('installSessionHomePolicy：create 抛错时清理预建的 home；找不到服务时安全退化', async (t) => {
  const { root } = await rootFixture(t)
  let seenHome = ''
  const controller = {
    async create(request) {
      seenHome = request.cwd
      assert.equal((await stat(request.cwd)).isDirectory(), true)
      throw new Error('boom')
    },
  }
  const ctx = {
    get(name) {
      if (name === 'sessionController') return controller
      if (name === 'workspaceRegistry') return { get: () => undefined }
      return undefined
    },
  }
  const dispose = installSessionHomePolicy({ ctx, getRuntime: () => ({ root, workspaceId: 'ws-1' }), logger: { warn: () => {}, info: () => {} } })
  await assert.rejects(controller.create({ workspaceId: 'ws-1' }), /boom/)
  assert.equal(await homeExists(root, seenHome.split(/[\/]/).at(-1)), false)
  dispose()

  const warnings = []
  const noop = installSessionHomePolicy({ ctx: { get: () => undefined }, getRuntime: () => ({ root }), logger: { warn: (m) => warnings.push(m), info: () => {} } })
  assert.equal(typeof noop, 'function')
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /未找到 sessionController\.create/)
})
