# dsh-smart-workspace（智能工作区）

> DeepSeek Harness 原生插件 · v0.2.2
>
> 首轮自动生成摘要标题与同名子目录并切换工作目录；每 N 轮提炼 1–2 个特征词条；以本地 384 维哈希向量索引按需查阅其他工作区，只读取目标目录第一层文本。

仓库完整文档、真实运行截图与测试记录：<https://github.com/laokaijieshuo/dsh-smart-workspace>

## 功能

- **原生工作区**：把根目录登记为真实 DSH 工作区「智能工作区」，出现在原生工作区选择器中。
- **默认选中**：`defaultWorkspace=true`（默认）时，未显式指定工作区的新会话默认进入智能工作区；原生选择器仍可手动切换。
- **首轮成题成目录**：首个完整轮次后，用当前对话模型（或单独配置的摘要模型）生成摘要式标题与一句话摘要，在根目录创建同名子目录，通过原生 `sessionTitle.rename` 改名，通过 `workingDirectory.set` 切换 cwd。
- **每 N 轮词条**：默认每 3 个完整用户轮次提炼 1–2 个短词条，与标题、摘要、目录、模型、会话 ID 一起存入后端并即时重建本地索引。`tagInterval=0` 关闭。
- **本地向量索引**：零依赖、离线、确定性 `hash-ngram-v1`（384 维，中文单字/二元/三元组，英文词与字符三元组，带符号特征哈希 + L2 归一化）。**它是词法/词形相似度模型，不是神经网络语义嵌入**，无需下载权重也不联网。
- **按需读取**：
  - `smart_workspace_search({ query, topK? })`：只查本地索引、不读文件，`topK` 1–8，默认 4；
  - `smart_workspace_read({ directory?, sessionId?, maxChars? })`：只读目标**直接子目录**的**第一层**文本文件，不递归，拒绝 `..`/符号链接越界；隐藏项、二进制文件和 >256 KB 单文件跳过；按字符预算截断（默认 4000，上限 16000）。
- **原生配置卡片**：位于 DSH 插件详情「包含的组件 → smart-workspace」原生槽位；显示状态、开关默认工作区、编辑参数即时保存、实时检索、读取首层文件预览、最近沉淀会话。0.2.2 起采用 Apple Liquid Glass 视觉语言：空气感 mesh 背景、毛玻璃标题栏、白色内容卡、墨色胶囊主按钮与系统字体，支持窄屏自适应与减少动态效果偏好。
- **原生配置表单**：所有字段 Schemastery `volatile`，原生表单或本插件卡片保存后即时生效。
- **隐私**：对话片段仅在标题/摘要和每 N 轮词条时发送给你选择的模型；向量化、检索与文件读取全部本地完成。

## 安装

从仓库的 `dist/dsh-smart-workspace-0.2.2.tgz` 安装，或在本目录执行 `npm pack` 后安装生成的 tgz：

1. 在 DSH 的「插件」页安装本地插件包，或通过宿主插件管理器 `install_bundle({ target: '<tgz 绝对路径>' })`；
2. 重载/重启宿主使新模块生效；
3. 打开「插件 → dsh-smart-workspace → 包含的组件 → smart-workspace」查看配置卡片。

唯一依赖 `@deepseek-ai/schemastery` 由 DSH 宿主提供，tgz 不包含 `node_modules`。

## 配置

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `workspaceRoot` | Windows `D:\智能工作区`；其他系统 `~/Documents/deepseek-harness/smart-workspace` | 根目录；不存在时创建。已有同路径原生工作区则复用；修改后会登记新工作区，旧目录不删除；非绝对路径回退默认 |
| `workspaceTitle` | `智能工作区` | 工作区选择器里的显示名 |
| `defaultWorkspace` | `true` | 新会话默认进入智能工作区 |
| `tagInterval` | `3` | 每 N 个完整轮次提炼词条，0–50；0 关闭 |
| `llmProvider` / `llmModel` | 空 | 可选摘要模型；留空跟随当前对话模型；成对填写 |
| `maxReadChars` | `4000` | 读取字符预算上限，1000–16000 |

状态文件：`~/.dsh/smart-workspace/state.json`（或 `$DSH_HOME/smart-workspace/state.json`）。索引可由标题/摘要/词条重建，不保存文件正文。

## 使用建议

- 在智能工作区里正常工作即可；无需手动建子目录或改标题。
- 需要参考别的专题时，直接向模型描述要找什么；系统提示会引导它先按向量索引筛选候选目录，再只读取最相关的一两个目录的第一层文件。
- 如果根目录同时也是你的源码仓库，生成的会话子目录会出现在仓库根目录；建议为插件数据单独设置根目录，或自行忽略/归档这些子目录。
- 首轮后若 agent 已被宿主释放，切换 cwd 可能失败并保留 `pending`；下一轮会先补切 cwd 再继续词条，标题与目录不会丢失。

## 已知限制

- 哈希向量模型不做神经网络语义理解；同义改写召回有限。维度与接口已在 `lib/vector.js` 隔离，可替换为本地小模型并重建索引。
- 默认工作区策略包装 DSH 客户端 `uiWorkspace.startSession` 与原生 `plugins.row.config` 槽位，已在当前 DSH 桌面预览版验证；宿主升级后若内部 API 变化需复验。
- 仅接管根目录下新建的普通对话；已有会话、子代理会话、非根目录会话与安装前旧会话会被忽略；启动前遗留的空草稿在收到首条消息后可被接管。
- 单机本地 `state.json`，不做多宿主并发写协调或多端同步。卸载不会删除已生成的目录。

## 开发

```bash
npm test        # 40 项 node:test 单元测试
npm run check   # node --check index.js && node --check client.js
npm pack
```

入口：`index.js`（Host）、`client.js`（浏览器）。模块说明见仓库根 README 的「架构」，验收记录见 [STATUS.md](./STATUS.md)，版本历史见 [CHANGELOG.md](./CHANGELOG.md)。

MIT © 2026 laokaijieshuo · 与 DeepSeek 官方无关。
