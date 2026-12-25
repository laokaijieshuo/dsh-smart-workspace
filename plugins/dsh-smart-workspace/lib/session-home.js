// 每个「智能工作区」会话的物理 home 与标题链接。
//
// DSH 的会话 header.cwd 在创建时写入后不再改变；Univer、部分文件工具和权限边界都用它作为
// 会话根目录。只在首轮后切换 workingDirectory 不会改变它，于是首轮产物会写到根目录。
// 因此新会话在创建时就拥有一个物理 home（root/.smart-workspace/homes/<sessionId>），
// 首轮生成标题后再在根目录建立一个同名目录链接指向 home。这样：
//   - header.cwd（home）与 workingDirectory（标题链接）始终指向同一物理目录；
//   - 第一轮和之后每一轮的产物都写进同一个地方，索引/界面展示的标题目录就是真实产物所在处；
//   - 每轮仍可给标题目录改名/重建链接而无需搬运文件，也不改动用户真实产物。
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readlink, realpath, rm, stat, symlink } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { samePath } from './workspace.js'

export const HIDDEN_DIR = '.smart-workspace'
export const HOMES_DIR = 'homes'
const PATCH_MARK = Symbol.for('dsh-smart-workspace.session-create-patch')
const MEMBERSHIP_MARK = Symbol.for('dsh-smart-workspace.workspace-membership-patch')

/** root/.smart-workspace/homes：新会话的物理 home 所在处（不是用户产物，索引不展示）。 */
export function homesRoot(root) {
  return join(root, HIDDEN_DIR, HOMES_DIR)
}

function safeSessionId(id) {
  const text = String(id ?? '').trim()
  return text.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '_') || 'session'
}

export function homeForSession(root, id) {
  return join(homesRoot(root), safeSessionId(id))
}

/** child 严格位于 parent 内（不是 parent 本身，也不越界）。 */
export function isWithin(child, parent) {
  if (!child || !parent) return false
  const rel = relative(resolve(parent), resolve(child))
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

export function isManagedHome(root, candidate) {
  return isWithin(candidate, homesRoot(root))
}

/** 旧式根 cwd 会话或新式 home 会话都属于智能工作区。 */
export function isManagedCwd(root, cwd) {
  return samePath(cwd, root) || isManagedHome(root, cwd)
}

export async function ensureSessionHome(root, id) {
  const home = homeForSession(root, id)
  await mkdir(home, { recursive: true })
  return home
}

export async function homeExists(root, id) {
  try {
    return (await stat(homeForSession(root, id))).isDirectory()
  } catch {
    return false
  }
}

/**
 * 判断客户端传入的候选会话是否是「仍为空白、且 header.cwd 已是该会话受管 home」的草稿。
 * DSH 新建对话页会先落一个空白草稿；发送首条消息时会带着同一个 sessionId 再调用 create。
 * 对这类草稿沿用原 ID，既能保留首页草稿，也不会每开一次新会话就多出一个孤儿会话。
 * 只用只读的公开运行时信息判断；任何不确定都按「不复用」处理，绝不把活跃会话交给原生
 * create（原生会在非空白时另铸新 ID，而 header.cwd 仍停在旧 home）。
 */
function isReusableHomeDraft(ctx, root, sessionId) {
  if (!sessionId) return false
  try {
    const agents = ctx.get?.('agents') ?? ctx.agents
    const sessions = ctx.get?.('sessions')
    const live = sessions?.get?.(sessionId) ?? agents?.get?.(sessionId)
    const session = live?.session
    const header = live?.header ?? session?.header
    if (!session || !header) return false
    if (!isManagedHome(root, header.cwd)) return false
    if (!samePath(header.cwd, homeForSession(root, sessionId))) return false
    if (typeof agents?.turnBoundaryOf !== 'function') return false
    const boundary = agents.turnBoundaryOf(session)
    return boundary?.openTurnStartSeq === null && boundary?.lastTurn === 0
  } catch {
    return false
  }
}

/**
 * 在根目录创建标题目录链接指向 home。
 * Windows 用 junction（无需管理员权限、跨本地盘并支持绝对目标）；其他平台用目录符号链接。
 */
export async function linkTitleDirectory(root, id, directory) {
  const home = homeForSession(root, id)
  const info = await stat(home)
  if (!info.isDirectory()) throw new Error('会话 home 不是目录')
  await symlink(home, directory, process.platform === 'win32' ? 'junction' : 'dir')
}

/**
 * 读取/返回标题目录的真实落点（不跟随到任意位置）：仅允许根的直接子目录，
 * 或合法标题链接指向的某个 home。拒绝隐藏工作目录本身与路径穿越。
 */
export async function resolveTitleTarget(root, candidate) {
  const lexicalRoot = resolve(root)
  const lexicalCandidate = resolve(candidate)
  if (samePath(lexicalCandidate, lexicalRoot)) throw new Error('不能读取根目录本身')
  if (!samePath(dirname(lexicalCandidate), lexicalRoot)) throw new Error('只能读取工作区的直接子目录')
  if (basename(lexicalCandidate).toLowerCase() === HIDDEN_DIR) throw new Error('隐藏工作目录不能作为检索目标')
  let rootReal
  try { rootReal = await realpath(root) } catch { rootReal = resolve(root) }
  let realTarget
  try { realTarget = await realpath(candidate) } catch { throw new Error('目录不存在') }
  if (!isManagedHome(rootReal, realTarget)) {
    // 普通直接子目录（旧会话，或用户手动在根目录下建的目录）。
    if (resolve(realTarget) === resolve(rootReal)) throw new Error('不能读取工作区根目录本身')
    if (relative(resolve(rootReal), resolve(realTarget)).includes(sep)) throw new Error('只能读取工作区的直接子目录')
  }
  return { rootReal, realTarget: resolve(realTarget) }
}

/** 供状态/诊断展示：一个 session 目录是链接时的链接目标（非链接返回空）。 */
export async function readLinkTarget(directory) {
  try {
    return await readlink(directory)
  } catch {
    return ''
  }
}

export async function removeSessionHome(root, id) {
  await rm(homeForSession(root, id), { recursive: true, force: true }).catch(() => {})
}

/**
 * DSH 的工作区成员校验要求会话 header.cwd 严格等于工作区根目录，而新式会话的
 * header.cwd 是受管 home（这样 Univer 等直接读取 header.cwd 的工具才能把产物写进
 * 会话目录）。这里仅在内存中放宽「受管 home 属于其父工作区」的成员判定，并显式把
 * 会话写入工作区实体，不修改 DSH 源码，也不改变其他工作区的正常校验。
 */
function installCandidatePolicy(registry) {
  if (!registry?.host || typeof registry.host.candidateMatches !== 'function') return () => {}
  if (registry[MEMBERSHIP_MARK]) return () => {}
  const original = registry.host.candidateMatches
  const wrapped = (id, path) => {
    if (original(id, path)) return true
    let indexed
    try { indexed = registry.sessionPaths?.get?.(id) } catch { indexed = undefined }
    if (!indexed) return false
    return isManagedHome(path, indexed)
  }
  registry.host.candidateMatches = wrapped
  Object.defineProperty(registry, MEMBERSHIP_MARK, {
    configurable: true,
    value: { original, wrapped },
  })
  return () => {
    try {
      if (registry[MEMBERSHIP_MARK]?.wrapped === wrapped && registry.host.candidateMatches === wrapped) {
        registry.host.candidateMatches = original
      }
      if (registry[MEMBERSHIP_MARK]?.wrapped === wrapped) delete registry[MEMBERSHIP_MARK]
    } catch { /* ignore */ }
  }
}

async function resolveHeader(ctx, registry, sessionId) {
  try {
    const live = ctx.get?.('sessions')?.get?.(sessionId)
    if (live?.header) {
      registry.headers?.set?.(sessionId, live.header)
      return live.header
    }
  } catch { /* fall through to registry */ }
  try {
    return await registry.host.readSessionHeader(sessionId)
  } catch {
    return undefined
  }
}

/**
 * 把一个 header.cwd 为受管 home 的会话加入智能工作区（原生 attachSession 因 cwd 校验
 * 无法接受它）。根 cwd 的旧式会话仍走原生 attachSession。
 */
export async function attachSmartSession({ ctx, registry, workspace, sessionId, logger = console }) {
  if (!registry || !workspace || !sessionId) return false
  const header = await resolveHeader(ctx, registry, sessionId)
  const root = workspace.path
  if (!header || !root || !isManagedHome(root, header.cwd)) {
    if (typeof workspace.attachSession === 'function' && !workspace.record?.sessionIds?.includes?.(sessionId)) {
      try { await workspace.attachSession(sessionId); return true } catch (error) {
        logger.warn?.(`[smart-workspace] 会话 ${sessionId} 挂回工作区失败：${String(error?.message ?? error)}`)
      }
    }
    return false
  }
  let canonical = resolve(header.cwd)
  try { canonical = await realpath(header.cwd) } catch { /* keep lexical home */ }
  registry.headers?.set?.(sessionId, header)
  if (typeof registry.host?.rememberSessionPath === 'function') registry.host.rememberSessionPath(sessionId, canonical)
  else registry.sessionPaths?.set?.(sessionId, canonical)
  if (typeof workspace.mutate !== 'function') return false
  await workspace.mutate((record) => record.sessionIds.includes(sessionId)
    ? record
    : { ...record, sessionIds: [sessionId, ...record.sessionIds] })
  return true
}

/** 启动/热重载后把状态里记录的会话重新加入根工作区（原生注册表启动时会按 cwd 校验丢掉它们）。 */
export async function syncWorkspaceMembership({ ctx, getRuntime, getSessionIds, logger = console }) {
  const runtime = getRuntime()
  if (!runtime?.root || !runtime?.workspaceId) return
  let registry
  try { registry = ctx.get('workspaceRegistry') } catch { registry = undefined }
  const workspace = registry?.get?.(runtime.workspaceId)
  if (!registry || !workspace) return
  const ids = typeof getSessionIds === 'function' ? getSessionIds() : []
  for (const id of ids) {
    try {
      const header = await resolveHeader(ctx, registry, id)
      if (header && isManagedHome(workspace.path, header.cwd)) await attachSmartSession({ ctx, registry, workspace, sessionId: id, logger })
    } catch (error) {
      logger.warn?.(`[smart-workspace] 启动时恢复会话 ${id} 的工作区归属失败：${String(error?.message ?? error)}`)
    }
  }
}

/**
 * 在 Host 侧包装 sessionController.create：对发往智能工作区根的原生会话创建，
 * 改为创建在专属 home 中并挂回同一原生工作区，随后由编排器在首轮后把标题链接建到根目录。
 * 只影响同时指定 workspaceId === 根工作区（或直接 cwd === root 且未指定 workspaceId）的创建请求。
 */
export function installSessionHomePolicy({ ctx, getRuntime, getSessionIds, logger = console }) {
  let registry
  try { registry = ctx.get('workspaceRegistry') } catch { registry = undefined }
  const restoreMembership = installCandidatePolicy(registry)
  let controller
  try { controller = ctx.get('sessionController') } catch { controller = undefined }
  if (!controller || typeof controller.create !== 'function') {
    logger.warn?.('[smart-workspace] 未找到 sessionController.create，无法为新会话预置物理 home；首轮产物仍可能写入根目录。')
    return restoreMembership
  }
  // 即使补丁已装（热重载），也再同步一次状态中的受管会话，确保重启后的工作区成员没有丢。
  void syncWorkspaceMembership({ ctx, getRuntime, getSessionIds, logger })
  if (controller[PATCH_MARK]) return restoreMembership

  const original = controller.create
  let hadOwnCreate = false
  try { hadOwnCreate = Object.prototype.hasOwnProperty.call(controller, 'create') } catch { /* ignore */ }
  const wrapped = async function smartWorkspaceCreate(request, ...rest) {
    const runtime = getRuntime()
    if (!runtime?.root || !request || typeof request !== 'object') return original.call(this, request, ...rest)
    const byWorkspace = runtime.workspaceId && request.workspaceId === runtime.workspaceId
    const byRootCwd = request.workspaceId === undefined && typeof request.cwd === 'string' && samePath(request.cwd, runtime.root)
    if (!byWorkspace && !byRootCwd) return original.call(this, request, ...rest)

    // 预分配会话 ID：header.cwd 必须在 create 时就固定为 home，因此 home 要在 create 前存在。
    // 首页空白草稿已经拥有受管 home 时沿用其 ID（否则每开一次新会话就多一个孤儿草稿）；
    // 旧式草稿（cwd 为根/其他位置）或非空白会话不复用，避免 ApiSessionCwdConflict 和错位。
    const candidateId = typeof request.sessionId === 'string' ? request.sessionId : ''
    const reused = isReusableHomeDraft(ctx, runtime.root, candidateId)
    const sessionId = reused ? candidateId : randomUUID()
    const home = await ensureSessionHome(runtime.root, sessionId)
    let result
    try {
      const forwarded = { ...request, sessionId, cwd: home }
      delete forwarded.workspaceId
      result = await original.call(this, forwarded, ...rest)
    } catch (error) {
      if (!reused) await removeSessionHome(runtime.root, sessionId)
      throw error
    }
    const actualId = result?.sessionId
    if (!actualId) {
      if (!reused) await removeSessionHome(runtime.root, sessionId)
      throw new Error('sessionController.create 没有返回会话 ID')
    }
    if (actualId !== sessionId) {
      // 极少数情况下 Host 可能另铸 ID；此时 header.cwd 仍是上面的 home，
      // 把 home 目录改名为实际 ID 对应的位置会破坏 header.cwd，因此保守地保留原路径。
      logger.warn?.(`[smart-workspace] 会话创建未沿用预分配 ID（期望 ${sessionId}，实际 ${actualId}）；首轮目录关联可能不完整。`)
    }
    try {
      const workspace = registry?.get?.(runtime.workspaceId)
      if (workspace) await attachSmartSession({ ctx, registry, workspace, sessionId: actualId, logger })
    } catch (error) {
      logger.warn?.(`[smart-workspace] 新会话 ${actualId} 挂回智能工作区失败：${String(error?.message ?? error)}`)
    }
    return result
  }

  let patchedOn = ''
  try {
    Object.defineProperty(controller, 'create', {
      configurable: true,
      writable: true,
      enumerable: false,
      value: wrapped,
    })
    if (controller[PATCH_MARK] === PATCH_MARK) {
      // 已打过补丁（热重载/重复 effect）：保留最外层包装。
      return restoreMembership
    }
    Object.defineProperty(controller, PATCH_MARK, { configurable: true, value: PATCH_MARK })
    patchedOn = 'instance'
  } catch {
    try {
      const proto = Object.getPrototypeOf(controller)
      if (proto && !proto[PATCH_MARK]) {
        const previous = proto.create
        proto.create = async function smartWorkspaceCreateProto(request, ...rest) {
          // 原型补丁下用实例上的同逻辑闭包（共享 getRuntime），避免 this 绑定差异。
          return wrapped.call(this, request, ...rest)
        }
        Object.defineProperty(proto, PATCH_MARK, { configurable: true, value: PATCH_MARK })
        patchedOn = 'prototype'
        logger.info?.('[smart-workspace] 已通过原型补丁接入会话创建（home 预置生效）。')
        return () => { try { proto.create = previous; delete proto[PATCH_MARK] } catch { /* ignore */ } restoreMembership() }
      }
    } catch { /* fall through */ }
    logger.warn?.('[smart-workspace] 无法包装 sessionController.create；退化为首轮后建目录。')
    return restoreMembership
  }
  void patchedOn
  return () => {
    restoreMembership()
    try {
      if (Object.getOwnPropertyDescriptor(controller, 'create')?.value === wrapped) {
        // 原方法在实例上（普通对象/测试夹具）就还原它；原方法在原型上（Cordis Service）则删掉自有覆盖。
        if (hadOwnCreate) {
          Object.defineProperty(controller, 'create', {
            configurable: true, writable: true, enumerable: false, value: original,
          })
        } else {
          delete controller.create
        }
        delete controller[PATCH_MARK]
      }
    } catch { /* ignore */ }
  }
}
