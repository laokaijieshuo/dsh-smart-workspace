// 把「某个会话的产物目录」安全地交给系统文件资源管理器。
//
// 这里绝不接受调用方直接传路径：目录只能从插件状态里该 sessionId 的记录推导，
// 并且必须位于当前智能工作区根目录之内。优先打开根目录下与标题同名的入口
// （Explorer 里一眼能认出的名字）；入口缺失但受管 home 还在时先自愈链接。
import { spawn } from 'node:child_process'
import { lstat, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, resolve } from 'node:path'
import { HIDDEN_DIR, homeForSession, isManagedHome, isWithin, linkTitleDirectory } from './session-home.js'
import { samePath } from './workspace.js'

/**
 * 解析可展示 / 可打开的目录。返回：
 *   { sessionId, title, path, kind: 'title' | 'directory' | 'home', homeDirectory }
 * 其中 path 是推荐在资源管理器中打开的路径（优先经过校验的标题目录入口）。
 *
 * 标题入口只有在「确实是指向该会话受管 home 的链接」时才算数：
 *   - 用户同名真实目录不是入口，绝不覆盖，也不会被当成该会话产物打开；
 *   - 链接被改指向别处同样不算入口；
 *   - 只有没有受管 home 的旧式根目录会话，才把根下真实目录当作 legacy 入口。
 */
export async function resolveRevealTarget({ root, sessionId, entry, logger = console, heal = true }) {
  if (!entry) throw Object.assign(
    new Error('没有找到这个会话的目录记录（可能尚未完成首轮，或记录已清理）。'),
    { status: 404 },
  )
  const lexicalRoot = resolve(root)
  let rootReal
  try { rootReal = await realpath(lexicalRoot) } catch { rootReal = lexicalRoot }
  const insideRoot = async (candidate) => {
    try {
      const real = await realpath(candidate)
      return isWithin(real, rootReal)
    } catch {
      return false
    }
  }
  const isDirectory = async (candidate) => {
    try { return (await stat(candidate)).isDirectory() } catch { return false }
  }

  // 真实物理 home：必须是当前根目录下属于这个 sessionId 的受管 homes/<sessionId>，
  // 防止状态里的任意路径（或别的会话 home）被拿来打开。
  let home = ''
  const expectedHome = homeForSession(lexicalRoot, sessionId)
  if (entry.home && samePath(entry.home, expectedHome) && isManagedHome(lexicalRoot, entry.home)
    && await isDirectory(entry.home) && await insideRoot(entry.home)) home = expectedHome

  // 根目录下的标题目录入口：只允许根的直接子目录，且真实落点不能越出根目录。
  let friendly = ''
  let friendlyKind = ''
  const rawFriendly = entry.directory ? resolve(entry.directory) : ''
  const friendlyCandidate = rawFriendly && samePath(dirname(rawFriendly), lexicalRoot)
    && basename(rawFriendly).toLowerCase() !== HIDDEN_DIR
    ? rawFriendly
    : ''
  if (friendlyCandidate) {
    let info = null
    let present = false
    try {
      info = await lstat(friendlyCandidate)
      present = info.isDirectory() || info.isSymbolicLink()
    } catch { present = false }
    // 标题链接被误删但 home 仍在：按需自动补回，让用户始终能从根目录按标题找到。
    if (!present && heal && home) {
      try {
        await linkTitleDirectory(lexicalRoot, sessionId, friendlyCandidate)
        info = await lstat(friendlyCandidate)
        present = true
      } catch (error) {
        logger.warn?.(`[smart-workspace] 恢复会话 ${sessionId} 的标题目录入口失败：${String(error?.message ?? error)}`)
      }
    }
    if (present && info?.isSymbolicLink()) {
      // 只有链接真实落点严格等于该会话受管 home，才是可信的标题入口。
      if (home && await insideRoot(friendlyCandidate) && await isDirectory(friendlyCandidate)) {
        try {
          const real = await realpath(friendlyCandidate)
          if (samePath(real, home)) { friendly = friendlyCandidate; friendlyKind = 'title' }
        } catch { /* 悬空链接：忽略，回退 home */ }
      }
    } else if (present && info?.isDirectory() && !home) {
      // 旧式根目录会话没有受管 home，根下真实目录就是它的产物位置。
      if (await insideRoot(friendlyCandidate) && await isDirectory(friendlyCandidate)) {
        friendly = friendlyCandidate
        friendlyKind = 'directory'
      }
    }
    // 其余情况（同名真实目录与受管 home 冲突、指向别处的链接、普通文件）一律不作为入口。
  }

  if (friendly) {
    return {
      sessionId, title: entry.title || entry.dirName || '',
      path: friendly, kind: friendlyKind, homeDirectory: home || friendly,
    }
  }
  if (home) {
    return {
      sessionId, title: entry.title || entry.dirName || '',
      path: home, kind: 'home', homeDirectory: home,
    }
  }
  throw Object.assign(
    new Error('这个会话没有可打开的产物目录：目录可能已被移动或删除，或它是旧版遗留记录。'),
    { status: 409 },
  )
}

/**
 * 给检索结果 / 最近会话 / 前端卡片使用的目录视图：
 *   directory        优先经校验的友好入口；入口缺失或冲突时回退为真实 home
 *   homeDirectory    实际物理落点
 *   entryAvailable   当前 directory 是否为一个真实可用的友好入口
 *   available        是否至少有一个可读目录
 * 只读校验，不补建链接（heal=false）；用户主动打开时再由 reveal 自愈。
 */
export async function resolveEntryDisplay({ root, sessionId, entry, logger = console }) {
  const fallback = {
    directory: entry?.directory || '',
    homeDirectory: entry?.home || entry?.directory || '',
    entryAvailable: false,
    available: false,
  }
  if (!entry) return fallback
  try {
    const target = await resolveRevealTarget({ root, sessionId, entry, logger, heal: false })
    return {
      directory: target.path,
      homeDirectory: target.homeDirectory || fallback.homeDirectory,
      entryAvailable: target.kind !== 'home',
      available: true,
    }
  } catch {
    return fallback
  }
}

/**
 * 调用系统文件管理器打开一个已经解析、校验过的目录。
 * Windows 用 explorer.exe（参数数组传递，不经过 shell）；macOS 用 open；Linux 用 xdg-open。
 * 只等待进程成功启动，不等待资源管理器窗口关闭。
 */
export function openInFileManager(target, { platform = process.platform, spawnImpl = spawn } = {}) {
  if (!target || !isAbsolute(target)) return Promise.reject(new Error('要打开的目录必须是绝对路径'))
  const [command, args] = platform === 'win32'
    ? ['explorer.exe', [target]]
    : platform === 'darwin'
      ? ['open', [target]]
      : ['xdg-open', [target]]
  return new Promise((resolvePromise, reject) => {
    let settled = false
    let child
    try {
      child = spawnImpl(command, args, { detached: true, stdio: 'ignore', windowsHide: false })
    } catch (error) {
      reject(error)
      return
    }
    child.once('error', (error) => {
      if (settled) return
      settled = true
      reject(error)
    })
    child.once('spawn', () => {
      if (settled) return
      settled = true
      try { child.unref?.() } catch { /* ignore */ }
      resolvePromise({ command, path: target })
    })
  })
}
