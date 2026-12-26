# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [0.2.12] — 2026-12-26

检索结果与「最近沉淀的会话」每行右侧新增「删除索引」按钮：只把这条会话从本地向量索引与最近会话里移除，**不删除任何真实文件夹**。

- **界面（client.js）**：检索结果在「相关度」右侧、最近会话在行右端各加一个带垃圾桶图标的「删除索引」按钮（原生 `.sw-btn--danger-ghost` 样式，图标 + 文字，`aria-label` / `title` 为「删除索引」）。点击先就地弹出「确认删除 / 取消」二次确认，不直接生效；取消后恢复原按钮。窄屏（820px）与 1440px 下按钮都完整落在行内，不产生横向溢出。确认后结果/行即时消失并提示「已删除索引：<标题>。真实文件夹未被删除，仍在原处。」；最后一条删完给出保留真实文件夹的空状态说明。
- **后端（index.js / lib/store.js）**：新增 `POST /smart-workspace/api/delete-index`，沿用同源校验与 `application/json` 校验（GET→405、非 JSON→415、缺 `sessionId`→400、未知会话→404）。`store.forgetSession(id)` 把会话标为 `indexed=false`、清空 `summary` 与 `tags`、记录 `forgottenAt`，保留 `title` / `dirName` / `directory` / `homeDirectory` 等记录，并重建本地向量索引后落盘；重复删除幂等（`removed=false`、`forgottenAt` 不变）。**不调用任何文件系统删除接口**：根下目录入口（junction/symlink）、受管 home 与其中文件均原样保留。
- **索引与统计（lib/tools.js / lib/orchestrator.js）**：`searchAreas`、`/api/status` 的最近会话与聚合统计跳过 `indexed === false` 的会话；其它会话的索引不受影响。删除后再次产生新对话/词条时会话会重新进入索引。
- 改动 8 个文件（client.js、index.js、lib/store.js、lib/tools.js、lib/orchestrator.js、package.json 与 2 个测试文件），`npm test` **63 / 63** 通过（新增删除索引的 store、HTTP 与统计过滤用例）。

### 验证

- `npm test`：**63 / 63** 通过；`npm run check`、`node --check client.js` 通过。
- 全新隔离 0.2.12 真实宿主端到端 **26 / 26** 通过（DSH 0.3.0-rc.3，端口 17933，`e2e-032.mjs`）：按钮位置与图标、二次确认/取消、删除后状态落盘（`indexed=false`、摘要与词条清空、`forgottenAt` 写入、标题与目录保留）、真实 junction / 受管 home / README 仍在、其它会话不受影响、API 检索与 `/api/status` 过滤、刷新后持久化、405/415/400/404 校验、重复删除幂等、最近会话行删除、820px 窄屏无溢出、删光后统计归零、控制台无插件告警。

## [0.2.11] — 2026-12-25

把快捷入口从侧栏底部移到左侧主导航，并让点击直接进入完整设置界面；后端零改动。

- **左侧主导航列表项**：移除 0.2.10 的 `sidebar.footer.action` 底部悬浮图标，改为原生 `sidebar.panellist` 面板项：key / id 为 `smart-workspace`，位于「自动化任务」之后、「更多」之前，标签「智能工作区」，图标沿用与卡片 hero 同源的墨色星芒。展开侧栏时显示完整图标 + 文字行，侧栏折叠为图标栏时显示星芒，并沿用原生导航项的悬停与选中行为（`aria-current="page"`）。
- **点击直接进入完整设置（不再跳转插件详情）**：通过原生 `main` 槽位注册以 `smart-workspace` 为 key 的主面板，由 `layout.selectPanel('smart-workspace')` 原生切换；面板内是一张自适应、可独立滚动的完整配置卡片（最大宽 960px、左右随视口收缩），所有表单、开关、检索、首层预览与最近会话交互保持原样。
- **保留兼容入口**：`settings.section` + `settings.section.icon`（设置 → 智能工作区）、`plugins.bundle.config`（插件详情组合包配置区）与 `plugins.row.config`（组件行）继续保留，快捷键入口改动不占用 `settings.notice` 等 single 槽位。三处兼容入口与主导航挂载同一张卡片组件，但同一页面不会重复渲染。
- 仅改 `client.js` 与版本号；`lib/`、`index.js`、工具 schema、状态结构、模型流程与读取边界均未改。

### 验证

- `npm test`：**61 / 61** 通过（7 个测试文件，后端未改）；`npm run check` / `node --check client.js` 通过。
- 全新隔离 0.2.11 真实宿主端到端 **22 / 22** 通过：主导航顺序为「插件 / 自动化任务 / 智能工作区 / 更多」，底部 .sw-sidebtn 已移除；点击后直接进入 main 面板（唯一卡片宽 960、顶部 28px、`scrollWidth == clientWidth`）、可纵向下滚到底并完成检索交互；导航项 `aria-current="page"`；设置节、插件详情组合包配置区、组件行页各只渲染 1 张卡片且无重复；1000px 折叠与展开侧栏下均可见、可点击且无横向溢出；控制台无插件告警或错误。

## [0.2.10] — 2026-12-25

新增侧栏快捷入口与原生设置页，不改模型流程、状态结构、工具 schema 与读取范围；后端零改动。

- **侧边栏快捷图标**：在 DSH 原生 `sidebar.footer.action` 槽位注册一个智能工作区图标（与插件卡片同一枚墨色星芒），位于左侧栏底部、账号菜单上方；侧栏收起为图标栏时同样可见。点击调用官方 `pluginNavigation.openBundle('dsh-smart-workspace')` 打开插件详情，并把视图滚动到原生组合包配置卡片，一步进入设置。
- **原生组合包配置区**：配置卡片新增 `plugins.bundle.config` 注册，直接显示在插件详情页（`plugins.row.config` 的组件行入口继续保留）。页面中只挂载一份卡片，不与组件行页或设置节重复。
- **原生设置节**：注册 `settings.section` 与 `settings.section.icon`，在「设置」面板侧栏显示带星芒图标的「智能工作区」；打开后渲染同一张完整配置卡片，可在 564px 宽的内容区自适应阅读、滚动与操作。
- **更稳的挂载**：不占用 `settings.notice` 等 single 槽位，不覆盖 DSH 或第三方插件的入口；仅通过官方 `pluginNavigation` 服务与原生插槽接入。`scrollToBundleConfig` 只负责落页后的定位（轮询等待卡片出现并调用 `scrollIntoView`），即使滚动未命中，配置页仍可正常使用。

### 验证

- `npm test`：**61 / 61**（7 个测试文件；后端未改）；`node --check plugins/dsh-smart-workspace/client.js` 通过。
- 在全新隔离 0.2.10 宿主中实测：展开侧栏图标可见、点击后卡片落在视口内（顶部约 14px）；原生设置面板出现「智能工作区」并可打开卡片；组合包详情页与组件行页各只挂载 1 张卡片；1000px 窄窗图标可见且卡片无横向溢出（864px 宽）；浏览器控制台无插件告警。

## [0.2.9] — 2026-12-25

许可证收紧，功能与代码逻辑不变。

- 许可证由 **MIT** 改为 **GNU Affero General Public License v3.0 only（AGPL-3.0-only）**：允许使用、修改、分发与商业使用，但分发修改版、衍生作品或通过网络向用户提供服务时，必须按 AGPL-3.0 提供对应源码并保留许可声明，不得闭源。
- 同步更新根目录与插件目录的 `LICENSE` 全文、`package.json` 的 SPDX 标识 `AGPL-3.0-only`、仓库与插件 README 的许可说明；重新打包为 0.2.9，0.2.8 及更早版本的安装包仍按各自发布时的 MIT 许可提供。

## [0.2.8] — 2026-12-25

降低模型 Token 消耗与检索延迟，不改功能语义、不减少存储字段、不放宽读取范围。

### 模型输入/输出预算

- **标题与摘要**：只发送「首条真人消息（≤1800 字）+ 最后一条模型回答（≤2400 字）」，总输入上限 4500 字；系统提示由 298 字精简到 230 字，用户提示由 8320 字降到 1956 字（同基准样例，约 −76.5%）。`maxTokens` 600 → 320，超时 45s → 30s。标题仍由当前对话模型（或配置的摘要模型）生成，规则与 JSON 契约不变。
- **特征词条**：同一轮只抽取一次对话供词条使用（不再重复解析事件）；取最近 2 轮（从 4 轮降低）、单条最多 1400 字、总计最多 4000 字；系统提示 241 → 202 字，用户提示 8149 → 2992 字（同基准样例，约 −63.3%）。`maxTokens` 240 → 160，超时 30s → 20s。
- **工具调用上下文**：系统提示里的使用引导 357 → 215 字；`smart_workspace_search` / `smart_workspace_read` 的工具描述与参数说明合计 800 → 503 字；检索结果文本改为紧凑格式（`标题｜相关度｜sessionId`、`目录：` / 回退 `实际存储：`、`词条：`、`摘要：`），读取结果不再重复输出与入口同路径的 `实际目录`（仍保留结构化 `homeDirectory`）。
- `lib/transcript.js` 新增 `titleDigest` 与截断上限；`extractDialogue` 改为滚动保留尾部窗口，长会话不再把全部历史攒入内存（结果与旧 `slice(-maxMessages)` 等价，已加 80 轮回归测试）。

### 本地性能

- **会话检索向量缓存**：`lib/tools.js` 按 store 缓存每个会话的索引文本与 384 维向量，文本不变（标题/摘要/词条都未变）就不重复计算；标题/摘要/词条变化立即失效并重建。所有查询仍在内存中实时排序，结果不陈旧。
- **工作区聚合向量缓存**：`lib/store.js` 仅当某工作区的聚合文本发生变化时才重新 `embedText`；会话模型等元数据更新不再触发整库重算。
- **缩短搜索的 I/O 关键路径**：`searchAreas` 只做内存排序，不再对全部会话逐个 `existsSync`；目录是否可读统一由 `enrichSearchResults` 对 topK 结果做入口校验时给出（`available` / `entryAvailable` 仍在工具、API 与卡片中完整返回）。旧版遗留条目仍标为「目录不可读」，同名冲突/入口缺失仍回退真实 home。
- **同机基准**（合成 150 个活跃会话、4 个查询循环 100 次；非用户数据）：`searchAreas` 平均 12.26ms → **0.27ms**（纯内存排序，约 45×）；真实工具/API 的「检索 + top4 入口校验」端到端平均 **1.24ms**（相对旧版纯检索阶段约 10×）。工作区聚合向量重建 200 次：冷启动 330.7ms → 缓存命中 17.4ms（约 19×）。

### 测试

- `test/text.test.js` 新增滚动窗口等价性、`titleDigest` 只含首条用户消息与末条助手回答且截断安全、提示词长度/输入预算回归；`test/orchestrator.test.js` 断言输出上限和词条只含最近两轮；`test/store-tools.test.js` 新增向量缓存随标题/摘要/词条失效的回归，并更新紧凑渲染及「排序阶段不探测文件系统、topK 补全阶段给可读性」断言。
- `npm test`：**61 / 61 通过**（7 个测试文件）；`npm run check` 与 `node --check lib/*.js` 通过。

## [0.2.7] — 2026-12-25

修复「索引里的目录入口不在实际产物位置，资源管理器找不到、读取又只认隐藏 home」的体验问题，让真实存储、可打开入口、按会话读取三者各归其位且始终指向同一份产物。

### 问题

- 0.2.6 已能把旧状态回填到受管 home，并允许按 `sessionId` / `homeDirectory` 读取；但搜索与界面首先展示的是隐藏的 `.smart-workspace/homes/<sessionId>`，在资源管理器里既不好找，也不是用户认识的标题路径。
- 反过来，根下标题目录可能被删除、改名、指向外部，或与用户自己的同名真实目录冲突；只按标题路径展示/打开/读取，会把人们带到错误的空壳目录。

### 修复

- `lib/reveal.js`（新增）：集中维护「目录入口 / 实际存储」语义与严格校验。`resolveRevealTarget` 只把「确实是指向该会话受管 home 的目录链接」当成标题入口；同名真实目录、指向别处的链接、伪造为其他会话的 home 一律不采信，回退真实 home，**绝不覆盖用户目录**。`resolveEntryDisplay` 为纯只读视图：入口有效时 `directory` 为根下友好路径且 `entryAvailable=true`；入口缺失/冲突时 `directory` 回退为真实 home 且 `entryAvailable=false`。新增 `openInFileManager`：只接受状态中已登记、经解析校验的会话目录，用参数数组在 Windows（`explorer.exe`）/macOS（`open`）/Linux（`xdg-open`）打开，不经过 shell、不接受任意请求路径；打开入口时按需自愈缺失链接。
- `lib/tools.js`：新增 `enrichSearchResults`，`smart_workspace_search` 的结果与渲染同时给出「目录入口 / 实际存储 / entryAvailable / available」；入口失效时回退实际存储，不再把不存在的旧路径交给模型。`smart_workspace_read` 仍支持 `sessionId`、友好入口、真实 home 等全部定位方式，入口缺失或冲突时自动使用受管 home，仍只读第一层、不放宽越界限制。
- `index.js`：`/api/search` 与 `/api/status` 接入异步只读入口视图，`recentSessions` 同时带 `entryAvailable/available`；新增 `POST /smart-workspace/api/reveal`（`{ sessionId }`），仅对已登记会话解析并打开入口/实际存储，错误带明确 HTTP 状态（404/409 等）。
- `client.js`：检索结果与最近会话将两行路径标注为「目录入口」「实际存储」；新增「在资源管理器中打开」「复制完整路径」原生操作，提示成功或失败原因；「读取首层」仍按 `sessionId` 读取，不依赖入口存在。沿用手绘图标、Apple Liquid Glass 视觉令牌、键盘焦点与 1000px 窄屏适配，不引入外部字体或手写 SVG。

### 测试

- 新增 `test/reveal.test.js`（9 项）：优先友好入口且返回真实 home；入口被删后仅在用户打开时自愈；同名真实目录不覆盖且回退 home；指向别处的链接不采信；只读展示不擅自补建；伪造其他会话 home 被拒；仅 home 回退；旧记录/缺失记录明确报错；拒绝根外路径、指向根外的 junction 与根目录本身；三平台命令与参数数组、同步/异步失败传播。
- 既有测试补充入口可用/缺失/同名冲突三种情况下的搜索 enrich、工具文本与 `entryAvailable/available` 断言；`npm test`：**57 / 57 通过**（7 个测试文件）；`npm run check` 与 `node --check index.js client.js` 通过。

### 验证

- 隔离真实宿主端到端 **25 / 25** 通过：真实模型首轮生成标题「资源管理器友好路径回归验证」与摘要；根下同名入口是指向 home 的 junction；在 home 写首层 `brief.md` 与嵌套 `nested/secret.txt` 后，搜索同时显示完整「目录入口」「实际存储」；卡片中打开资源管理器成功定位，复制完整路径成功，读取首层只返回 `brief.md`、不泄露嵌套文件；1000px 窄屏无裁切。
- API 契约：GET 405、跨源 403、text/plain 415、坏 JSON 400、缺 sessionId 400、未知会话 404；`/api/search` 与真实文件系统、`/api/status` 一致。
- 真实运行截图更新为 0.2.7 的配置卡片、检索结果与首层预览；发布记录见 [STATUS.md](./STATUS.md)。

## [0.2.6] — 2026-12-25

修复「搜索能命中历史会话，但读取其真实产物目录被拒 / 索引没有反映 homes 实际位置」的问题。

### 问题

- 0.2.5 的 `state.json` 只在 `directory` 保存根下标题目录（链接），没有持久化物理 home；索引聚合也只带 `directory`。
- `smart_workspace_read` 只允许智能工作区根目录的直接子目录，读取 `.smart-workspace/homes/<sessionId>` 会被拒绝。标题链接缺失或旧状态不一致时，搜索结果与实际可读位置对不上。

### 修复

- `lib/store.js`：会话记录和 `workspaces[].sessions[]` 索引新增 `home` / `homeDirectory`；新增 `setSessionHome`（写盘并重建索引，但不改 `updatedAt`，不会把历史会话顶到最近列表）；`trackSession` 与 `updateSessionTitle` 持久化 `home`。
- `lib/orchestrator.js`：新增幂等的 `backfillSessionHomes()`，启动/配置热更新时为旧状态中已有受管 home 的历史会话回填真实物理路径；`getStatus().recentSessions` 同时暴露 `homeDirectory`。
- `lib/tools.js`：`smart_workspace_search` 每条结果新增 `homeDirectory`，文本渲染分别显示「标题目录」与「实际目录」；`smart_workspace_read` 支持 `sessionId`、`homeDirectory`、`directory`、`homes/<sessionId>`、`.smart-workspace/homes/<sessionId>` 五种定位方式，并只允许受管 home 本身（不读其嵌套子目录）。标题链接不存在时自动回退到该会话的受管 home；仍拒绝隐藏目录本身、`homes` 根、嵌套目录、`..` 和指向受管范围之外的链接。
- `client.js`：检索结果、首层读取预览和最近会话同时展示标题目录与实际目录（二者一致时只展示一次），并更新说明文字。
- `index.js`：启动和配置热更新时调用 `backfillSessionHomes()`，旧版状态无需手工重建。

### 测试

- `test/orchestrator.test.js`：旧状态 active 会话回填 home（幂等、不改 cwd）、搜索结果同时含标题目录/home、链接缺失时按 `sessionId` 或标题回退读取；覆盖仅第一层可读。
- `test/store-tools.test.js`：新增「homes 可读」回归：搜索返回两类目录；按 `sessionId` / 标题 / home 绝对路径 / 两种相对写法读取同一物理目录；标题链接缺失自动回退；拒绝隐藏根、`homes` 根、嵌套目录、普通越界目录与指向外部的 junction；工具渲染与 `homeDirectory` 输出校验。
- `npm test`：**48 / 48 通过**（6 个测试文件）。

### 验证

- 隔离 0.2.6 真实宿主端到端 **18 / 18** 通过：真实模型生成标题/摘要；写入首层与嵌套哨兵文件后移除根标题链接，检索仍返回标题目录、实际 `homeDirectory` 与 `available=true`，按 `sessionId`、实际 home、旧标题路径均只读回首层文件；原生配置卡片显示两条路径并成功读取预览。
- 重启自动回填验证通过（日志「已回填 1 个历史会话的物理 home 路径」）；真实 `state.json` 副本上核对旧状态回填，不伪造不可读路径、不移动文件。
- 文档截图更新为 0.2.6 的 Apple Liquid Glass 卡片与真实目录读取预览；发布记录见 STATUS.md 与仓库 README。
- 发布：提交 `daaecb3`、标签 `v0.2.6`、GitHub Release `497361279`；安装包 67,623 字节，SHA-256 `4d2ba5c7…fc4fa`，已从 Release 实际下载核对；桌面 profile 已安装 0.2.6（重启 DSH 生效）。

## [0.2.5] — 2026-12-25

修复新建对话页空白草稿被另铸会话 ID 的问题，完成 0.2.5 真实宿主回归与发布。

### 修复

- `lib/session-home.js` 新增受管 home 草稿复用判定：仅当 DSH 传入的 `sessionId` 对应一个仍在内存中、`header.cwd` 是该会话受管 home、且 `turnBoundaryOf(session)` 显示 `openTurnStartSeq === null && lastTurn === 0` 的空白草稿时，沿用原 ID；其他情况保持原生行为，另铸新 ID 并清理自己创建的 home。
- 修复每次打开新对话页都会留下一个无索引记录的空白 home 的问题；首页直接发送首条消息后，实际落库会话 ID 与草稿 ID 一致，只有一个 home。
- 新增空白草稿复用/活跃会话不复用的回归测试；单元测试增至 **46 项**。

### 验证

- 在隔离的 `smarttest` profile 安装 0.2.5 tgz 并启动真实 DSH Web 宿主，完成真实模型回归：草稿复用、首轮标题/摘要、标题目录与物理 home 同一文件、第 3 轮标签提炼、`smart_workspace_search/read` 工具、JSON API 检索/首层读取、重启后历史与索引持久化。
- 原生配置卡片 7 / 7 项断言通过（含 Apple 设计令牌、默认徽标、表单、最近会话、检索与读取预览）。
- 验收后停止测试宿主并清理测试会话、home 与标题目录，仅保留用户真实数据；详细记录见 README 与 STATUS。

## [0.2.4] — 2026-12-25

让受管 home 会话完整归属根工作区，并暴露一个真实端到端问题。

### 修复

- DSH 工作区成员校验要求 `header.cwd` 等于工作区根目录；受管 home 会话因此会在重启或热重载后被原生注册表丢出成员列表。`session-home.js` 新增运行时成员判定包装（仅在内存中把受管 home 视为其父工作区成员，不修改 DSH 源码），并显式把会话写回工作区记录的 `sessionIds`，启动/热重载时从插件状态补挂成员。
- 实测发现并定位「首轮工具产物落在根目录、索引标题目录为空」的根因：Univer 等工具用不可变的 `header.cwd`（当时为根目录）而不是可变的 `workingDirectory` 作为输出根。该发现直接促成 0.2.3–0.2.5 的受管 home 方案及回归验证。

## [0.2.3] — 2026-12-25

修复「`smart_workspace_search` 命中的标题目录是空壳，真实产物在根目录或另一个目录」的数据一致性问题。

### 修复

- 新会话在交给 DSH 创建前就获得专属物理 home `<root>/.smart-workspace/homes/<sessionId>`，从首轮起 `header.cwd` 就指向它；首轮结束后在根目录建立 `<root>/<标题>` 目录链接（Windows junction / 其他平台目录 symlink）指向同一 home，再切原生 `workingDirectory` 并重命名会话。首轮与之后每轮产物、索引路径、界面展示和首层读取因此始终指向同一个物理目录，不再需要搬运或复制文件。
- `lib/session-home.js` 新增 home 创建、标题链接创建/重连、真实落点校验、受管 cwd 判断与清理；`lib/tools.js` 的读取边界放行「指向受管 home 的标题目录链接」，仍拒绝隐藏工作目录、任意其他链接与嵌套路径。
- `lib/orchestrator.js` 在首轮与重试激活时对受管 home 建立标题链接；旧式根 cwd 会话继续使用普通标题目录以保持兼容。
- 新增 `test/session-home.test.js`，覆盖受管 home、标题链接、读取边界与跨工作区隔离。

### 验证

- 真实宿主中复现用户报告的「股市速览精简PPT生成」索引命中空目录问题；0.2.4 端到端会话首轮由真实模型调用工具写入 `README.md`，标题链接与 home 中内容一致，嵌套文件未通过首层读取泄露。

## [0.2.2] — 2026-12-25

界面重设计版本：仅调整视觉与交互层，Host 逻辑、配置字段与后端状态格式保持兼容。

### 界面

- 采用 Apple Liquid Glass 设计语言重做 `client.js` 的原生配置卡片：
  - 外层改为柔和的 air-mesh 背景与 32px 连续圆角；顶部标题栏使用半透明毛玻璃表面、同心圆角与墨色渐变应用图标；
  - 四张数据卡采用白色内容层、内缩层次与 `SF Pro / PingFang SC / Segoe UI` 系统字体，数字使用等宽数字（tabular-nums）；
  - 设置与检索分别置于独立的白色内容卡；默认工作区开关改为内嵌面板与墨色 iOS 风格拨动开关；
  - 主操作统一为墨色玻璃胶囊按钮，次操作为白色玻璃胶囊；蓝色全部从插件卡片移除，仅用 jade 表示正向状态与相关度、ember 表示错误；
  - 检索栏合并为柔和胶囊（搜索图标 + 字段 + 范围 + 墨色「检索」），结果、标签与首层读取预览层次更清晰；
  - 最近会话列表增加文件夹图标瓦片，底部透明说明与内联提示采用同一视觉语言。
- 保留所有可访问名称、表单字段、按钮文字及 `data-smart-workspace="config"` 钩子，原有功能与测试选择器不变。

### 验证

- 在隔离的真实 DSH 宿主（`swdesign` profile）加载安装包，原生插件页实拍并交互验证：
  - 卡片 10 / 10 项交互断言通过：Apple 样式令牌与圆角生效、检索 1 条结果、读取首层仅返回 README（未泄露 nested 文件）、默认开关关闭/开启均写入后端、脏表单可保存并持久化、还原间隔、键盘焦点可达；
  - 1440px 与 1000px 视口截图检查通过；浏览器控制台无错误；
  - 旧 0.2.1 的 40 项单元测试仍全部通过（Host 未改动，仅 client.js 与版本/文档变化）。
- 验收后已恢复空的 `state.json`、删除临时预览 profile 与测试目录；桌面 profile 升级到 0.2.2 安装包。

## [0.2.1] — 2026-12-25

首个完成真实宿主端到端验收的版本。

### 新增

- 原生客户端插件 `client.js`：
  - 在 `plugins.row.config`（插件详情 → 包含的组件 → `smart-workspace`）挂载原生配置卡片：运行状态、活跃/累计会话、词条数、根目录、默认徽标、表单编辑与还原、实时检索、读取首层文件预览、最近沉淀会话；
  - 轻量包装 `uiWorkspace.startSession`：未指定工作区的新会话在 `defaultWorkspace=true` 时默认进入智能工作区，显式指定工作区/已有会话保持不变。
- 完整单元测试：`test/llm-config.test.js`、`test/orchestrator.test.js`、`test/store-tools.test.js`、`test/text.test.js`、`test/vector.test.js`，共 40 项。
- 真实宿主三轮端到端验收与界面配置验证；文档与截图（`docs/screenshots/`）。

### 修复

- 修复模型返回对象被直接当作字符串，导致标题、摘要、目录名与词条变成 `[object Object]` 的问题（标题与词条统一取 `generateText` 的 `.text`）。
- 修复状态聚合把 `workspace.sessions` 对象当数组调用 `.flatMap` 导致 `/api/status` 500 的问题。
- 修复工具 schema 被宿主校验判为非法的问题：搜索结果与读取结果统一使用带 `output.schema` 的严格对象结构。
- 修复 DSH 复用插件启动前的空草稿时，会话被误判为旧会话而整场跳过的问题：改为按首条真人消息的时间判断是否为旧会话（无时间的旧事件退回 `createdAt`），空草稿在启动后的首条消息会被正常接管；新增回归测试。
- 修复 `store-tools` 测试的 Windows 清理竞态：测试结束前等待并关闭状态存储的延迟写盘队列，再带重试删除临时目录，避免后台写 `state.json` 导致偶发 `ENOTEMPTY`；连续 5 轮 40 项单测全部通过。
- 明确原生配置槽位位于 `smart-workspace` 子行，并为配置入口保留无障碍标签 `配置 dsh-smart-workspace`；在文档中写明进入路径与实测结果。

### 文档

- README 从早期检查点更新为可安装、可复验的正式使用文档，明确说明 `hash-ngram-v1` 是离线哈希 n-gram 向量而非神经网络语义嵌入。
- 新增 CHANGELOG、MIT LICENSE、验收记录 STATUS 与实际运行截图。

## [0.2.0] — 2026-12-25

- 封装插件为可安装 tgz，接入 DSH 原生配置（Schemastery volatile）与插件市场 bundle patch。
- 增加后端状态、聚合索引、按需读取工具及测试骨架。
- 首轮流程（标题 → 同名目录 → cwd）与每 N 轮词条/向量检索在真实宿主中初步跑通。

## [0.1.0] — 2026-12-24

- 首个可用源码检查点：Host 生命周期、原生工作区登记、首轮标题/目录/cwd、词条存储、离线向量、`search/read` 工具、系统提示、HTTP 状态接口。
