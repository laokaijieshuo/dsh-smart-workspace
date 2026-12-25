# dsh-smart-workspace（智能工作区）

> DeepSeek Harness 原生插件 · v0.2.7
>
> 首轮自动生成摘要标题与同名目录入口并切换工作目录；每 N 轮提炼 1–2 个特征词条；以本地 384 维哈希向量索引按需查阅其他工作区，只读取目标目录第一层文本。产物保存在受管 home；搜索、界面与工具给出可用的资源管理器友好路径，也能按会话定位真实存储。

仓库完整文档、真实运行截图与测试记录：<https://github.com/laokaijieshuo/dsh-smart-workspace>

## 功能

- **原生工作区**：把根目录登记为真实 DSH 工作区「智能工作区」，出现在原生工作区选择器中。
- **默认选中**：`defaultWorkspace=true`（默认）时，未显式指定工作区的新会话默认进入智能工作区；原生选择器仍可手动切换。
- **首轮成题成目录**：新会话从创建起就落在专属物理 home `<root>/.smart-workspace/homes/<sessionId>`。首个完整轮次后，用当前对话模型（或单独配置的摘要模型）生成摘要式标题与一句话摘要，在根目录创建 `<root>/<标题>` 目录入口（Windows junction / 其他平台目录 symlink）指向该 home，通过原生 `sessionTitle.rename` 改名，并通过 `workingDirectory.set` 切到该入口。**首轮产物、后续产物、索引与首层读取因此始终是同一个物理目录**，不再出现“标题目录是空壳、文件在别处”。
- **资源管理器友好路径（0.2.7）**：把实际物理存储与给人/工具使用的入口分开表达。搜索结果、最近会话与读取预览把「实际存储」保留为 JSON 的 `homeDirectory`（`.smart-workspace/homes/<sessionId>`），把「目录入口」作为 `directory` 优先返回：**只有根下入口确实是指向该会话受管 home 的链接时**，才返回该根下完整路径，可直接在资源管理器定位、复制或打开。入口缺失但 home 仍在时，搜索/状态/工具只读回退为真实 home 并标记 `entryAvailable=false`；用户点「在资源管理器中打开」时按需自愈重建入口（待补切 cwd 的会话激活时也会补建）。若用户已在根下建了同名真实目录，或链接被改指向别处，一律不视为入口：**绝不覆盖用户目录、绝不打开错误目录**，而是回退为真实 home 路径，工具读取也自动沿用安全回退。
- **每 N 轮词条**：默认每 3 个完整用户轮次提炼 1–2 个短词条，与标题、摘要、目录、模型、会话 ID 一起存入后端并即时重建本地索引。`tagInterval=0` 关闭。
- **本地向量索引**：零依赖、离线、确定性 `hash-ngram-v1`（384 维，中文单字/二元/三元组，英文词与字符三元组，带符号特征哈希 + L2 归一化）。**它是词法/词形相似度模型，不是神经网络语义嵌入**，无需下载权重也不联网。
- **按需读取**：
  - `smart_workspace_search({ query, topK? })`：只查本地索引、不读文件，`topK` 1–8，默认 4；每条结果返回 **目录入口** `directory`（优先根下可打开路径）、**实际存储** `homeDirectory`（`.smart-workspace/homes/<sessionId>` 物理目录）、`entryAvailable` 与 `available`。
  - `smart_workspace_read({ directory?, sessionId?, homeDirectory?, maxChars? })`：可传 `sessionId`、搜索结果的 `directory` 或 `homeDirectory`（也支持 `homes/<sessionId>` / `.smart-workspace/homes/<sessionId>`），以及根下普通直接子目录；只读目标目录**第一层**文本文件，不递归。入口缺失或同名真实目录冲突时自动回退到该会话的受管 home，不再出现「搜得到标题、读不到文件」。隐藏目录本身、`homes` 根、home 嵌套子目录、`..` 与任意链接越界均拒绝；隐藏项、二进制文件和 >256 KB 单文件跳过；按字符预算截断（默认 4000，上限 16000）。
- **原生配置卡片**：位于 DSH 插件详情「包含的组件 → smart-workspace」原生槽位；显示状态、开关默认工作区、编辑参数即时保存、实时检索、读取首层文件预览、最近沉淀会话。检索结果与最近会话标注「目录入口」「实际存储」，提供「在资源管理器中打开」「复制完整路径」「读取首层」——前两者只接受插件状态中已登记、仍在允许根下的目录，后端用参数数组调用系统文件管理器，不经过 shell，也不接受浏览器传入任意路径。采用 Apple Liquid Glass 视觉语言：空气感 mesh 背景、毛玻璃标题栏、白色内容卡、墨色胶囊主按钮与系统字体，支持窄屏自适应与减少动态效果偏好。
- **原生配置表单**：所有字段 Schemastery `volatile`，原生表单或本插件卡片保存后即时生效。
- **隐私**：对话片段仅在标题/摘要和每 N 轮词条时发送给你选择的模型；向量化、检索与文件读取全部本地完成。

## 安装

从仓库的 `dist/dsh-smart-workspace-0.2.7.tgz` 安装，或在本目录执行 `npm pack` 后安装生成的 tgz：

1. 在 DSH 的「插件」页安装本地插件包，或通过宿主插件管理器 `install_bundle({ target: '<tgz 绝对路径>' })`；
2. 重载/重启宿主使新模块生效；
3. 打开「插件 → dsh-smart-workspace → 包含的组件 → smart-workspace」查看配置卡片。

唯一依赖 `@deepseek-ai/schemastery` 由 DSH 宿主提供，tgz 不包含 `node_modules`。

## 配置

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `workspaceRoot` | Windows `D:\\智能工作区`；其他系统 `~/Documents/deepseek-harness/smart-workspace` | 根目录；不存在时创建。已有同路径原生工作区则复用；修改后会登记新工作区，旧目录不删除；非绝对路径回退默认 |
| `workspaceTitle` | `智能工作区` | 工作区选择器里的显示名 |
| `defaultWorkspace` | `true` | 新会话默认进入智能工作区 |
| `tagInterval` | `3` | 每 N 个完整轮次提炼词条，0–50；0 关闭 |
| `llmProvider` / `llmModel` | 空 | 可选摘要模型；留空跟随当前对话模型；成对填写 |
| `maxReadChars` | `4000` | 读取字符预算上限，1000–16000 |

状态文件：`~/.dsh/smart-workspace/state.json`（或 `$DSH_HOME/smart-workspace/state.json`）。索引可由标题/摘要/词条重建，不保存文件正文。

## 使用建议

- 在智能工作区里正常工作即可；无需手动建子目录或改标题。
- 需要参考别的专题时，直接向模型描述要找什么；系统提示会引导它先按向量索引筛选候选目录，再只读取最相关的一两个目录的第一层文件。
- 如果模型要核对路径：搜索结果会同时列出「目录入口」与「实际存储」。`directory` 是优先给人/资源管理器使用的根下路径（入口存在且安全时）；`homeDirectory` 是始终如一的物理落点。把 `sessionId`、`directory` 或 `homeDirectory` 任一传给 `smart_workspace_read` 都可以，三者最终读取同一个物理目录；`sessionId` 是最稳的定位方式。
- 在配置卡片里检索后，可以直接点「在资源管理器中打开」定位产物；「复制完整路径」复制的是当前展示的目录入口（若入口缺失则为真实存储）；「读取首层」始终经 `sessionId` 定位，不依赖入口是否存在。
- 如果根目录同时也是你的源码仓库，新的标题目录链接会出现在仓库根目录；建议为插件数据单独设置根目录，或自行忽略/归档这些链接。`.smart-workspace/` 是运行时隐藏目录，不要提交到 Git。
- 首轮后若 agent 已被宿主释放，切换 cwd 可能失败并保留 `pending`；下一轮会先补切 cwd 再继续词条，标题与 home 不会丢失。

## 已知限制

- 哈希向量模型不做神经网络语义理解；同义改写召回有限。维度与接口已在 `lib/vector.js` 隔离，可替换为本地小模型并重建索引。
- 0.2.6 启动时会为旧状态中已有受管 home 的历史 active 会话回填 `home` 字段，并补齐索引的 `homeDirectory`；已有会话无需重建。历史标题目录若曾指向空壳，实际产物仍在其真实位置，需以搜索结果给出的 `实际存储` 为准。
- 0.2.7 的「目录入口」只在根下入口**确实指向该会话受管 home** 时优先显示；入口被删除/改指向外部或与用户真实目录重名时，会回退为真实存储路径，不会覆盖用户目录，也不会把别名当成唯一真实位置。资源管理器打不开 junction 时（例如被系统策略阻止）仍可直接用「实际存储」路径。
- DSH 的 `header.cwd` 创建后不可变；直接读取该字段的底层工具看到的是 `.smart-workspace/homes/<sessionId>`，根目录标题链接与 `workingDirectory` 指向同一物理目录。个别直接展示 `header.cwd` 的第三方界面可能显示 home 路径。
- 标题目录是目录链接（Windows junction / 其他平台目录 symlink）；不支持链接的同步或压缩工具可能不会跟随。
- 默认工作区与工作区成员策略在运行时包装 DSH 客户端/注册表内部接口，已在当前 DSH 桌面预览版验证；宿主升级后若内部 API 变化需复验。
- 仅接管智能工作区下新建的普通对话；已有会话、子代理会话、非智能工作区会话与安装前旧会话会被忽略；启动前遗留的受管空草稿在收到首条消息后会被接管并沿用原 ID。
- 单机本地 `state.json`，不做多宿主并发写协调或多端同步。卸载不会删除已生成的目录或 home。

## 开发

```bash
npm test        # 57 项 node:test 单元测试（7 个测试文件）
npm run check   # node --check index.js && node --check client.js
npm pack
```

入口：`index.js`（Host）、`client.js`（浏览器）。模块说明见仓库根 README 的「架构」，验收记录见 [STATUS.md](./STATUS.md)，版本历史见 [CHANGELOG.md](./CHANGELOG.md)。

MIT © 2026 laokaijieshuo · 与 DeepSeek 官方无关。
