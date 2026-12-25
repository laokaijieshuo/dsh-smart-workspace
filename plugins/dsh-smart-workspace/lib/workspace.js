// 工作区注册：把根目录登记成一个 DSH 原生工作区（名字默认「智能工作区」），
// 这样它会出现在原生「选择工作区」菜单里；存在则复用，不重复创建。
import { mkdir, realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'

/** 同一路径的宽松比较（Windows 大小写/斜杠不敏感）；仅用于比较已规范化的路径。 */
export function samePath(a, b) {
  if (!a || !b) return false
  const left = resolve(String(a))
  const right = resolve(String(b))
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

export async function canonicalPath(path) {
  try {
    return await realpath(path)
  } catch {
    return resolve(path)
  }
}

/**
 * 确保根目录存在并注册为原生工作区。
 * @param {object} ctx - Cordis 插件上下文（需注入 workspaceRegistry）。
 * @param {{root: string, title: string, defaultWorkspace?: boolean}} options
 * @returns {Promise<{id: string, title: string, path: string, created: boolean}>}
 */
export async function ensureSmartWorkspace(ctx, { root, title, defaultWorkspace = false }, logger = console) {
  const registry = ctx.workspaceRegistry
  if (!registry) throw new Error('workspaceRegistry 服务不可用')
  try {
    await mkdir(root, { recursive: true })
  } catch (error) {
    // 同名普通文件已存在时 mkdir 抛 EEXIST；留给下面统一的 stat 校验给出可读错误。
    if (error?.code !== 'EEXIST') throw error
  }
  const info = await stat(root)
  if (!info.isDirectory()) throw new Error(`智能工作区根目录不是文件夹：${root}`)
  const canonical = await canonicalPath(root)

  let ws
  try {
    ws = await registry.resolveByPath(canonical)
  } catch {
    ws = undefined
  }
  let created = false
  if (!ws) {
    ws = await registry.create(canonical, title)
    created = true
  } else if (ws.title !== title) {
    logger?.warn?.(`[smart-workspace] 根目录 ${canonical} 已是工作区「${ws.title}」；DSH 原生注册表不支持改名，将沿用现名。`)
  }

  // 默认选择：把智能工作区放到原生工作区列表首位，选择器里一眼可见。
  if (defaultWorkspace && typeof registry.insertBefore === 'function' && typeof registry.list === 'function') {
    try {
      const list = registry.list()
      if (list.length > 1 && list[0]?.id !== ws.id) await registry.insertBefore(ws.id, list[0].id)
    } catch (error) {
      logger?.warn?.(`[smart-workspace] 调整工作区顺序失败：${String(error?.message ?? error)}`)
    }
  }
  return { id: ws.id, title: ws.title, path: ws.path || canonical, created }
}
