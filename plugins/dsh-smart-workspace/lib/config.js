// 配置：所有可编辑项都用 .volatile()，这样 DSH 原生插件页的 Configure 表单和我们的
// 配置卡片改完即时生效（无需重启）。数值在每次操作开始时读取，见 readConfig()。
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

export const PLUGIN_NAME = 'dsh-smart-workspace'
export const ROW_ID = 'smart-workspace'
export const WORKSPACE_TITLE = '智能工作区'

/** 默认根目录：Windows 用用户当前约定的 D:\智能工作区；其它平台回退到文档目录。 */
export function defaultRootDirectory() {
  if (process.platform === 'win32') return 'D:\\智能工作区'
  return join(homedir(), 'Documents', 'deepseek-harness', 'smart-workspace')
}

/** Schemastery 配置模式。调用方注入 z，避免本模块直接依赖宿主包。 */
export function createConfigSchema(z) {
  return z.object({
    workspaceRoot: z.string()
      .default(defaultRootDirectory())
      .description('智能工作区根目录：新对话的标题子目录会建在这里，也让 DSH 工作区列表出现「智能工作区」。')
      .volatile(),
    workspaceTitle: z.string()
      .default(WORKSPACE_TITLE)
      .description('工作区在 DSH 中的显示名，默认「智能工作区」。')
      .volatile(),
    defaultWorkspace: z.boolean()
      .default(true)
      .description('开启后，点击「新对话」且未指定工作区时，默认使用智能工作区（原生工作区选择器仍可切换）。')
      .volatile(),
    tagInterval: z.number()
      .step(1).min(0).max(50).default(3)
      .description('每隔多少轮完整对话提炼 1–2 个特征词条；0 表示关闭词条提炼。')
      .volatile(),
    llmProvider: z.string()
      .default('')
      .description('可选的摘要模型 provider；留空 = 使用当前对话的模型。')
      .volatile(),
    llmModel: z.string()
      .default('')
      .description('可选的摘要模型 model；留空 = 使用当前对话的模型。')
      .volatile(),
    maxReadChars: z.number()
      .step(500).min(1000).max(16000).default(4000)
      .description('smart_workspace_read 单次最多返回的字符数上限（模型请求更少时仍可下调）。')
      .volatile(),
  })
}

function readRef(ref, fallback) {
  try {
    if (ref !== null && typeof ref === 'object' && typeof ref.get === 'function') {
      const value = ref.get()
      return value === undefined ? fallback : value
    }
    return ref === undefined ? fallback : ref
  } catch {
    return fallback
  }
}

/** 把 Cordis 传入的 volatile 配置引用固化成普通对象。 */
export function readConfig(config) {
  const c = config && typeof config === 'object' ? config : {}
  const defaults = {
    workspaceRoot: defaultRootDirectory(),
    workspaceTitle: WORKSPACE_TITLE,
    defaultWorkspace: true,
    tagInterval: 3,
    llmProvider: '',
    llmModel: '',
    maxReadChars: 4000,
  }
  const out = {
    workspaceRoot: String(readRef(c.workspaceRoot, defaults.workspaceRoot) ?? '').trim(),
    workspaceTitle: String(readRef(c.workspaceTitle, defaults.workspaceTitle) ?? '').trim() || defaults.workspaceTitle,
    defaultWorkspace: Boolean(readRef(c.defaultWorkspace, defaults.defaultWorkspace)),
    tagInterval: Number(readRef(c.tagInterval, defaults.tagInterval)),
    llmProvider: String(readRef(c.llmProvider, '') ?? '').trim(),
    llmModel: String(readRef(c.llmModel, '') ?? '').trim(),
    maxReadChars: Number(readRef(c.maxReadChars, defaults.maxReadChars)),
  }
  if (!out.workspaceRoot || !isAbsolute(out.workspaceRoot)) {
    out.workspaceRoot = defaults.workspaceRoot
    out.workspaceRootInvalid = true
  }
  if (!Number.isFinite(out.tagInterval) || out.tagInterval < 1) out.tagInterval = 0
  out.tagInterval = Math.floor(Math.min(50, out.tagInterval))
  if (!Number.isFinite(out.maxReadChars) || out.maxReadChars < 500) out.maxReadChars = defaults.maxReadChars
  out.maxReadChars = Math.floor(Math.min(16000, out.maxReadChars))
  return out
}
