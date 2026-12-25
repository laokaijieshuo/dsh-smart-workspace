# 验收状态 · v0.2.2

最后更新：2026-12-25（Asia/Shanghai）

**结论：0.2.2 已完成 Apple Liquid Glass 界面重设计、隔离真实宿主预览回归、40 / 40 单元测试与 0.2.2 安装包构建；Host 逻辑与 0.2.1 保持一致。**

## v0.2.2 界面重设计验收

范围：仅 `client.js`（内联 CSS 与极少量标记/图标）以及版本号、文档、截图、安装包；`index.js` 与 `lib/` 未改动。

环境：独立 `swdesign` profile（`--from-default-profile web`，共享真实模型配置），安装 `dist/dsh-smart-workspace-0.2.2.tgz`，Web 地址 `127.0.0.1:17920`。为检查真实数据外观，预览时临时注入本地已脱敏的 1 会话 / 2 词条测试状态；验收后恢复空 `state.json`，删除临时 `swdesign` profile、测试会话引用与临时预览目录。

设计语言：**Apple Liquid Glass**（Google 风格未作为最终方案，避免引入额外字体或依赖）。空气感 mesh 背景 + 32px 连续圆角；半透明毛玻璃 hero；白色数据/内容层；墨色胶囊主按钮；`jade` 只用于正向状态与相关度、`ember` 只用于错误；系统字体栈 + 等宽数字；1000px 视口自适应；支持 `prefers-reduced-motion`。

| 验收点 | 结果 |
| --- | --- |
| `npm run check`（index.js / client.js） | 通过 |
| `npm test`（Host 未改动） | **40 pass / 0 fail** |
| `npm pack` | 成功生成 `dist/dsh-smart-workspace-0.2.2.tgz`（22 个文件，包含 LICENSE/README/CHANGELOG/STATUS）；最终大小与 SHA-256 以仓库 `dist/SHA256SUMS` 为准 |
| `.sw-card` 挂载于原生 `plugins.row.config` 槽位 | 通过；CARD_BOX `{x:380,y:0,width:960,height:1368.84}`（滚动后）；外框圆角 32px |
| 样式令牌计算值 | 通过：hero `backdrop-filter: blur(24px) saturate(1.7)`；主按钮 `linear-gradient(...)`；输入圆角 12px；系统字体栈生效 |
| 卡片内部无裁切 | 通过：card 高 1369px；hero 95、stats 84、facts 129、settings 590、search 166、recent 153、foot 40，加 padding/gap 合计一致；1440px 整页与 1000px 视口目检 |
| 检索 `家庭记账工具 栗子账本` | 通过：1 条结果，相关度 0.72，显示摘要、标签、模型 |
| 「读取首层」 | 通过：仅返回 `README.md`；`nested/secret.txt` 不在预览中 |
| 默认工作区开关：开 → 关 → 开 | 通过：界面 `aria-checked` 与 `/api/status` 的 `config.defaultWorkspace` 同步为 false / true，最终 true |
| 修改「每 N 轮提炼一次词条」3→2→保存 | 通过：API `tagInterval=2`，提示「设置已保存并即时生效。」；保存按钮仅脏时启用 |
| 还原间隔为 3 | 通过：API `tagInterval=3` |
| 键盘焦点 | 通过：Tab 从数值字段正常进入下一输入项，可见焦点样式 |
| 浏览器控制台错误 | 0 条 |
| 截图存档 | `docs/screenshots/config.png`（完整卡片）、`search.png`（检索结果）、`preview.png`（首层读取预览）、`smart-workspace-session.png`（0.2.1 三轮对话） |

## v0.2.2 已知边界

- 该版本只改客户端外观，未重新调用真实模型跑三轮；功能端到端沿用 0.2.1 验收结果。隔离宿主中验证的是同一安装包在真实 DSH 页面中的渲染、检索、读取与配置保存链路。
- 视觉使用了现代 CSS（`backdrop-filter`、`color-mix`、渐变）；在不支持毛玻璃的旧 WebView 中会退化为不透明浅色表面，功能不受影响。
- 默认工作区策略仍依赖当前 DSH 客户端内部 API `uiWorkspace.startSession`；DSH 升级后需复验。
- 桌面 profile 通过 `plugin_manager.install_bundle` 升级到 0.2.2 安装包；若已打开页面仍显示旧样式，刷新页面或重启桌面端即可。

## v0.2.2 发布记录

- Git：提交 `e09b0d05b2aaa7870999256924d7c6b652130022` 推送到 `main`，附注标签 `v0.2.2` 已推送。
- GitHub Release：<https://github.com/laokaijieshuo/dsh-smart-workspace/releases/tag/v0.2.2>（release id `497297924`，非草稿、非预发布，2026-12-25 20:23 Asia/Shanghai 创建）。
- Release 独立资产已上传（均 `state=uploaded`）：[dsh-smart-workspace-0.2.2.tgz](https://github.com/laokaijieshuo/dsh-smart-workspace/releases/download/v0.2.2/dsh-smart-workspace-0.2.2.tgz)（52,175 字节）与 [SHA256SUMS](https://github.com/laokaijieshuo/dsh-smart-workspace/releases/download/v0.2.2/SHA256SUMS)（192 字节）。已从 Release 实际下载并核对，SHA-256 与仓库包一致：`72d8e0042268bff18ceea2aaeb2b12936b11451768683e2ec596724e882b0602`。
- 安装包与截图同时随仓库提交：`dist/dsh-smart-workspace-0.2.2.tgz`、`dist/SHA256SUMS`、`docs/screenshots/*.png`。v0.2.1 Release 当时因上传域名不可达未附独立资产（保留历史记录）。
- 桌面 profile 安装记录：2026-12-25 20:21（Asia/Shanghai）通过 `plugin_manager.install_bundle` 安装 `D:/智能工作区/dist/dsh-smart-workspace-0.2.2.tgz`，返回 `application: applied`、`version: 0.2.2`；profile 内 `node_modules/dsh-smart-workspace/package.json` 版本与 Liquid Glass 客户端代码均已核对。

---

# 验收状态 · v0.2.1（历史记录）

最后更新：2026-12-25（Asia/Shanghai）

**结论：0.2.1 已完成源码、单测、打包、真实宿主安装、三轮真实模型端到端与原生界面配置验证，可作为首个可安装版本发布。**

## 已验证清单

### 1. 静态与单元测试

| 项目 | 结果 |
| --- | --- |
| `npm test`（`node --test`） | **40 pass / 0 fail**，5 个测试文件；发布前连续 5 轮均 40 / 40 |
| `npm run check`（`node --check index.js && node --check client.js`） | 通过 |
| `npm pack` | 成功生成 `dist/dsh-smart-workspace-0.2.1.tgz`（22 个文件，包含 LICENSE/README/CHANGELOG/STATUS） |

覆盖：配置解析与回退、标题/标签容错解析、名称清理与去重、对话提取、哈希向量与排序、状态持久化与旧索引重建、搜索/首层读取边界、工具 schema/字符预算/错误、首轮主流程、目录去重、LLM 失败兜底、cwd pending 重试、摘要模型覆盖、词条间隔与非法标签重试、旧会话/非根目录/子代理/中断轮次忽略、启动前空草稿接管、停止后不再处理与落盘。

### 2. 真实宿主与模型端到端

环境：DSH 桌面预览版（宿主内核 `@deepseek-ai/dsh-base 0.3.0-rc.3`），独立 `smarttest` profile（共享 DSH_HOME 的模型配置），从打包 tgz 安装 0.2.1；Web 地址 `127.0.0.1:17919`。测试会话为一个 3 轮的真实新对话，未使用 mock LLM。

| 验收点 | 结果 |
| --- | --- |
| 首轮后生成摘要标题「栗子账本第一版方案」、摘要、`titleSource=llm` | 通过 |
| 在根目录创建同名子目录 `D:\智能工作区\栗子账本第一版方案` | 通过 |
| 会话标题更新为模型标题（日志 `session/title`，source=user，seq26） | 通过 |
| cwd 切换到子目录（日志 `workspace-root/change`，seq27；界面环境面板显示新路径） | 通过 |
| 第 2 轮不提前出词条（`lastTagTurn=0`、`tags=[]`） | 通过 |
| 第 3 轮提炼 2 个词条：栗子账本、家庭记账方案 | 通过 |
| 状态落盘 `status=active`、`lastError=""`，累计 1 会话 / 2 词条 | 通过 |
| 模型实际调用 `smart_workspace_search`，返回 1 个相关目录 | 通过 |
| 模型实际调用 `smart_workspace_read`，只读取目标目录第一层 1 个文件 | 通过 |
| 嵌套子目录中的哨兵内容未出现在工具结果、助手上下文或日志 | 通过 |
| 首轮完成后的会话标题/目录与助手回复可见 | 通过 |
| 新会话默认工作区显示为「智能工作区」（关闭开关/无其他指定时） | 通过 |
| 插件状态 running / 工作区注册成功 | 通过 |

过程说明：第一轮曾因界面复用插件启动前遗留的空草稿而被旧过滤逻辑跳过。已定位并修复（不依赖启动时的会话清单，改为按首条真人消息时间判断旧会话），加入回归单元测试后重新打包、重装并完成上述三轮端到端。最终验收使用修复后的包；测试证据（工具输出、截图、日志摘录）保留在本机 `.research/`，不随仓库分发。

### 3. 原生界面配置卡片

| 验收点 | 结果 |
| --- | --- |
| 插件页详情可打开；「包含的组件」中有 `smart-workspace` 子行 | 通过 |
| 点击该子行的原生「配置」入口后 `.sw-card` 挂载到原生 `plugins.row.config` 槽位 | 通过（入口 aria-label：`配置 dsh-smart-workspace`） |
| 卡片标题、状态徽标（运行中/新会话默认）、活跃/累计/词条统计、根目录、原生工作区 ID | 通过 |
| 「默认与参数」分组与全部输入项 | 通过 |
| 「实时查阅 · 本地向量索引」显示命中目录、分数、摘要、标签、模型与「读取首层」按钮 | 通过 |
| 「最近沉淀的会话」显示真实标题与标签 | 通过 |
| 默认工作区开关关闭 → API `defaultWorkspace=false`、提示同步；再开启 → `true` | 通过，最终 true |
| 修改「每 N 轮提炼一次词条」3→4→保存 → API `tagInterval=4` 且提示「设置已保存并即时生效。」；改回 3 保存 → API `tagInterval=3` | 通过，最终 3 |
| 界面截图 | 仓库 `docs/screenshots/config.png`、`search.png`、`smart-workspace-session.png` |

> 配置卡入口在子行内，不在插件详情首页顶部；这是 DSH 0.3.0-rc.3 原生槽位设计。

### 4. 测试数据清理

- 测试创建的 4 个会话（包括两次 3 轮端到端、空草稿与早期失败会话）、根目录测试子目录（含嵌套哨兵文件）和测试 `state.json` 已从 DSH 活动数据中移除，备份到本机 `.research/test-cleanup-backup/`（不提交）。
- 当前正在进行的正常会话未删除；工作区引用只保留它。
- 测试用 `smarttest` profile 仅用于验收，不属于交付物；验收后已从 `~/.dsh/profiles` 移出并备份到本机 `.research/test-cleanup-backup/`。
- 测试宿主已停止、测试端口 `17919` 已释放；桌面 profile 中插件后端重建出的 `state.json` 为空状态（`sessions: {}`、`workspaces: {}`）。

## 已知边界与未覆盖项

1. **向量模型是词法级而非神经网络语义模型**：`hash-ngram-v1`（384 维、离线、零依赖）对标题/标签/短查询的词汇与词形重叠稳定，但不能理解完全改写后的同义句。接口隔离在 `lib/vector.js`，后续可替换为本地小嵌入模型并重建索引。
2. **cwd 失败路径只在单测中验证**：真实运行中 3 轮均成功切换；若首轮结束时宿主已释放 agent，则按设计保留 `pending`/`lastError`，下一轮补切。没有在真实宿主中人为制造 agent 释放来复现该降级路径。
3. **默认工作区包装依赖 DSH 客户端内部 API**：已验证 `uiWorkspace.startSession` 包装在当前版本生效（新会话显示智能工作区）；显式指定其他工作区/已有会话不受影响。DSH 预览版升级后若该服务签名或 `plugins.row.config` 槽位变化，需要复验。
4. **只测了当前 Windows 桌面环境**：路径清理、大小写不敏感去重、`D:\智能工作区` 默认值以 Windows 为准；代码有跨平台回退（默认目录 `~/Documents/...`、POSIX 路径测试），但未在 macOS/Linux 实机端到端。
5. **默认根目录与源码仓库同路径**：本仓库位于 `D:\智能工作区`，测试对话子目录也建在同一根下；测试目录已清理。长期使用建议把 `workspaceRoot` 改为单独的数据目录，避免生成的会话目录混在源码里。
6. **0.2.1 为单机本地状态**：`state.json` 不做多宿主并发写协调；状态损坏时会备份并重建。
7. **LLM 调用成本**：每场新对话首轮一次摘要调用，之后每 N 轮一次标签调用；测试花费很少。`tagInterval=0` 可关闭标签；摘要模型可单独指定以控制成本。
8. **桌面 profile 安装**：桌面 profile 已安装 0.2.1；已有/正在运行的会话不会热切换标题或 cwd，升级后需新建对话验证，客户端卡片在刷新页面或重启后可见。

## 复验步骤

1. `cd plugins/dsh-smart-workspace && npm test && npm run check`；
2. 使用独立测试 profile 或测试用 DSH_HOME，安装 `dist/dsh-smart-workspace-0.2.1.tgz`，启动/重载宿主；
3. 确认工作区选择器出现「智能工作区」，新会话默认选中它；
4. 发送第一轮（需要能总结出明确主题），等待完成，核对：会话标题、根目录同名子目录、右上角环境 cwd、卡片状态 `active`；
5. 再发送两轮（默认间隔 3），核对第 2 轮无标签、第 3 轮出现 1–2 个标签；在卡片中搜索关键词应命中该目录；
6. 第三轮可要求模型先搜索再读取，并放置一个嵌套文件验证不被读取；
7. 打开插件详情 → 包含的组件 → `smart-workspace` → 配置，检查卡片；实测开关与保存；
8. 清理测试会话、子目录与测试 profile，避免把演示数据留给真实用户。

## 发布记录

- Git 仓库：<https://github.com/laokaijieshuo/dsh-smart-workspace>，分支 `main`；本版本以 `v0.2.1` 标签与 [GitHub Release](https://github.com/laokaijieshuo/dsh-smart-workspace/releases/tag/v0.2.1) 发布。安装包已随仓库提交在 `dist/dsh-smart-workspace-0.2.1.tgz`，可直接从仓库下载；该 Release 未附加独立资产（本机网络无法直连上传域名，已如实记录）。
- 桌面 profile：2026-12-25 18:30（Asia/Shanghai）通过 `plugin_manager.install_bundle` 安装仓库 `dist/dsh-smart-workspace-0.2.1.tgz`，版本 0.2.1，结果 `application: applied`。运行中的桌面宿主随后热加载后端并新建空的 `~/.dsh/smart-workspace/state.json`（18:30:54）；若桌面窗口尚未显示新卡片，刷新页面或重启应用即可。
- 清理记录：4 个测试会话、测试子目录 `D:\智能工作区\栗子账本第一版方案`、旧状态文件与测试 profile 均已从活动数据中移出；`~/.dsh/profiles/smarttest` 已移除，备份在本机 `.research/test-cleanup-backup/`，不随仓库分发。
- 安装包不包含 `node_modules`；依赖 `@deepseek-ai/schemastery` 由宿主提供。
