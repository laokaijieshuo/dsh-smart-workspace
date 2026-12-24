# dsh-smart-workspace（智能工作区）

> 状态：主机端 + 工具 + 离线向量 + 配置模式已完成并通过语法检查；**客户端卡片/默认工作区包装、打包安装和真实端到端验证尚未完成**。当前是已保存的可用源码检查点，未安装进 DSH。

## 已实现（源码）
- 将根目录（默认 `D:\智能工作区`，已存在同名原生工作区时复用）登记为 DSH 原生工作区。
- 监听新建于根目录的普通会话：首轮完成后用当前对话模型（或配置的摘要模型）生成标题与摘要，在根目录创建同名子目录，调用原生 `sessionTitle.rename` 改名，调用 `workingDirectory.set` 切换到子目录。
- 每 N 轮（默认 3）提炼 1–2 个词条，写入 `~/.dsh/smart-workspace/state.json`，即时重建本地向量索引（`hash-ngram-v1`，离线哈希向量，不是神经网络模型）。
- 工具 `smart_workspace_search` / `smart_workspace_read`：先查索引；只读取根目录的直接子目录第一层文本文件，禁止 `..`/符号链接越界，不递归，按字符预算截断。
- 系统提示、HTTP 状态接口 `/smart-workspace/api/status`、volatile 配置热更新。
- 详见 [STATUS.md](./STATUS.md)。

## 尚未完成
- `client.js`（DSH 插件配置卡片 + 默认工作区包装）、打包安装、重启/端到端实测。
- 因此“新对话默认进入智能工作区”目前仅有配置项与工作区置顶逻辑，尚未在前端强制生效。

## 配置（`Config`，全部 volatile）
`workspaceRoot`、`workspaceTitle`、`defaultWorkspace`、`tagInterval`、`llmProvider`、`llmModel`、`maxReadChars`。
