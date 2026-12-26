# 验收状态 · v0.2.12

最后更新：2026-12-26（Asia/Shanghai）

**结论：0.2.12 在检索结果与「最近沉淀的会话」每行右侧新增「删除索引」按钮，二次确认后只删除该会话的本地向量索引记录，不删除任何真实文件夹。** `npm test` **63 / 63** 通过（+2 项删除索引用例）；全新隔离 0.2.12 真实宿主端到端 **26 / 26** 通过；真实 junction 入口、受管 home 与 README 原样保留。0.2.11 及更早的验收与发布记录保留在下方。

## v0.2.12 删除索引验收

### 改动

- `client.js`：检索结果在「相关度」右侧、最近会话在行右端各加一个带垃圾桶图标的「删除索引」按钮（`.sw-btn--danger-ghost`，`aria-label` / `title` 为「删除索引」）。点击先就地弹出「确认删除 / 取消」二次确认；取消恢复原按钮；确认后调用 `POST /smart-workspace/api/delete-index`，成功即时移除结果/行，并在状态横幅提示「已删除索引：<标题>。真实文件夹未被删除，仍在原处。」；最后一条删完给出保留真实文件夹的空状态说明。
- `index.js`：新增 `POST /smart-workspace/api/delete-index` 路由（在 `/api/reveal` 之后）：仅 POST（GET→405）、同源校验、`content-type` 必须为 `application/json`（否则 415）、`sessionId` 必填（缺→400）、未知会话→404；成功返回 `{ ok: true, sessionId, removed, folderKept: true, directory }`。
- `lib/store.js`：新增 `forgetSession(id)`：`indexed=false`、`summary=''`、`tags=[]`、首次删除写入 `forgottenAt`，保留 `title` / `dirName` / `directory` / `homeDirectory` 等记录，重建本地向量索引并落盘；重复删除返回 `removed=false` 且不改 `forgottenAt`。**不调用任何文件系统删除接口**。
- `lib/tools.js`：`searchAreas` 跳过 `indexed === false` 的会话，API 检索不再返回已删除索引的会话。
- `lib/orchestrator.js`：活跃会话/统计跳过已删除索引的会话；`/api/status` 的最近会话与 totals 同步减少。
- `test/store-tools.test.js`、`test/orchestrator.test.js`：新增删除索引的 store、HTTP 校验/幂等与统计过滤用例；测试总数 61 → 63。`package.json` 0.2.11 → 0.2.12。

### 真实宿主验证（隔离 profile `smarttest`，端口 17933，0.2.12 tgz，DSH 0.3.0-rc.3）

自动化脚本：`.research/test-runner/e2e-032.mjs`；结果 `.research/e2e-032-summary.json`；截图 `.research/e2e-032-*.png`。**26 / 26 PASS**。

- 种子：隔离根 `.research/e2e-032-root` 下 3 条活跃会话（星云观测笔记 / 苹果派烘焙手册 / 量子迷宫演练），每条含真实 junction 标题目录入口、受管 home、README 与嵌套 `nested-secret.txt`。
- 1440×1000：最近会话 3 行右侧均有带垃圾桶 SVG 的「删除索引」按钮，按钮右缘与行右内边距对齐；检索「星云观测」命中 1 条，相关度右侧有删除按钮且落在结果行内。
- 交互：点击删除先出现「确认删除 / 取消」；取消后结果与按钮恢复；确认后结果消失并提示「已删除索引：星云观测笔记。真实文件夹未被删除，仍在原处。」；最后一条删完显示「已删除索引；真实文件夹保持原样…」。
- 落盘：`state.json` 中星云会话 `indexed=false`、`summary=''`、`tags=[]`、`forgottenAt=2026-12-26T07:56:24.797Z`，`title` / `dirName` / `directory` 保留；根下 junction（`entryIsLink=true`）、受管 home 与 README 均存在；苹果派/量子迷宫索引完整；`/api/status` 最近会话剩 2 条、totals 同步（`sessions:2, tags:4`）。
- 接口：删除后检索不再返回星云；`GET→405`、`text/plain→415`、缺 `sessionId`→400、未知会话→404；重复删除 `removed=false`、`forgottenAt` 不变、目录仍保留。
- 持久化与其它入口：刷新后最近会话剩 2 条、检索「星云观测」仍为空；从最近会话行删除苹果派同样先二次确认、成功后只剩 1 条且目录保留；820×900 窄屏按钮完整落在行内、行与卡片无横向溢出；删光最后一条后最近会话区清空、全部 `indexed=false`、`/api/status` 的 `sessions/tags` 归零；真实目录全部保留。
- 控制台：仅出现 4 条故意触发的 API 负向测试（400/404/405/415）资源加载告警，无插件告警或错误。

### 自动化与打包

- `npm test`：**63 pass / 0 fail**；`npm run check`、`node --check client.js` 通过。
- `npm pack`：生成 `dist/dsh-smart-workspace-0.2.12.tgz`（24 个文件）；最终大小与 SHA-256 见下方发布记录。

### 发布记录（0.2.12）

- **功能提交**：`7d50c5f61911b8b45f83eaee308b8137ca5aeb8a`（`feat: delete vector index entries without removing folders (v0.2.12)`），已推送 `main` 并创建附注标签 `v0.2.12`（同 commit）。
- **GitHub Release**：[v0.2.12 · 删除向量索引（不删真实文件夹）](https://github.com/laokaijieshuo/dsh-smart-workspace/releases/tag/v0.2.12)；Release id `498178467`，发布时间 `2026-12-26T08:01:44Z`。
- **发布资产**（`uploaded`，已从 Release URL 下载并复核）：
  - `dsh-smart-workspace-0.2.12.tgz`：**106,638 字节**，24 个文件，SHA-256 `c57728e51fc088129ddbe6b2ac3ab69d5823aa28189d7d230126a5bb5fd4cf1c`（asset id `945226524`）。
  - `SHA256SUMS`：508 字节（含 0.2.8–0.2.12 校验和，asset id `945226823`）。
  - 下载件与仓库 [dist/dsh-smart-workspace-0.2.12.tgz](../../dist/dsh-smart-workspace-0.2.12.tgz) 的 SHA-256 一致，且与 Release 的 `SHA256SUMS` 一致；解包后 `package.json` 为 `0.2.12`，24 个文件，含 `index.js` 的 `/api/delete-index` / `folderKept`、`lib/store.js` 的 `forgetSession` 与 `client.js` 的 `.sw-confirm`。
- **真实宿主安装**：通过 `plugin_manager.install_bundle` 安装 `D:/智能工作区/dist/dsh-smart-workspace-0.2.12.tgz`，返回 `changed: true`、`application: applied`、`version: 0.2.12`（依赖 `0.2.11 → 0.2.12`）；desktop 宿主日志记录 `Plugin enable dsh-smart-workspace: applied`（2026-12-26T08:03:04Z）与 `plugins-changed`。desktop profile 的 `package.json` 依赖已指向 `file:D:/智能工作区/dist/dsh-smart-workspace-0.2.12.tgz`，`node_modules/dsh-smart-workspace/package.json` 为 `0.2.12`，`client.js`（67,565 字节）含 `.sw-confirm`，`index.js` / `lib/store.js` 含删除索引实现。**刷新窗口（或重启 DSH）后，每条索引右侧即可看到删除按钮**；旧配置、旧索引、用户真实文件夹与产物均未改动，无需迁移。
- **清理**：隔离 0.2.12 测试宿主（端口 17933）与 `.research/e2e-home032`、`.research/e2e-032-root`、`.research/e2e-032-pkg` 已停止/移除；`.research/` 仅保留验收脚本、日志、截图与 Release 下载复核件（不入库）。

## v0.2.11 左侧主导航直达验收

### 改动

- `client.js`：移除 0.2.10 的 `sidebar.footer.action`（`SidebarSmartWorkspaceButton` / `SIDEBAR_CSS` / `scrollToBundleConfig` / `BUNDLE_CONFIG_SELECTOR` / `pluginNavigation.openBundle` 落页逻辑）；新增 `PANEL_ID = 'smart-workspace'`。
- 注册原生 `sidebar.panellist` 项：`{ id: PANEL_ID, order: 20, label: () => WORKSPACE_TITLE }`，图标组件 `SmartWorkspaceNavIcon` 沿用同一枚星芒，随侧栏展开/折叠接收原生 `size` 适配；位于「自动化任务」（order 10）之后、内置「更多」之前。运行时观测顺序为「插件 / 自动化任务 / 智能工作区 / 更多」。
- 注册原生 `main` 槽位：`ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, SmartWorkspacePanel))`。`SmartWorkspacePanel` 输出 `sw-panel-page > sw-panel-scroll > sw-panel-content > Card`；面板由 DSH 原生 `layout.selectPanel('smart-workspace')` 切换，导航按钮自带 `aria-current="page"`。
- 主面板样式：背景沿用 DSH 原生 `--dsw-alias-bg-base` 回退令牌；卡片上限 960px，左右边距 `clamp(24px, 4vw, 48px)`，纵向滚动由 `.sw-panel-scroll` 承担，页面高度跟随视口；视口 ≤767px 时边距收窄到 20px；卡片自身 ≤720px/≤440px 的既有响应式规则不变。
- 兼容入口保持：`plugins.bundle.config`、`plugins.row.config`、`settings.section` + `settings.section.icon` 继续注册并挂载同一 `Card`，不占 `settings.notice` 等 single 槽位；同一页仍只渲染一张卡片。`lib/`、`index.js`、依赖、工具 schema、状态结构、模型流程与读取范围未改；`package.json` 0.2.10 → 0.2.11。

### 真实宿主验证（隔离 profile `smarte2e031`，端口 17926，0.2.11 tgz，DSH 0.3.0-rc.3）

自动化脚本：`.research/test-runner/e2e-031.mjs`；日志 `.research/e2e-031-run.log`；结果 `.research/e2e-031-summary.json`。**22 / 22 PASS**。

- 1440×1000 展开侧栏：`nav button[aria-label]` 主导航为 `插件 / 自动化任务 / 智能工作区 / 更多`；「智能工作区」为第 3 项且可见；`.sw-sidebtn` 数量 0（0.2.10 底部图标已移除）。
- 点击「智能工作区」：`.sw-panel-page` 唯一且 `{x:280,y:0,width:1160,height:1000}`，铺满主内容区；`.sw-card` 唯一且可见，`{x:377.5,y:28,width:960,height:1221.84}`，`scrollWidth == clientWidth == 960`、`scrollHeight == clientHeight == 1222`；导航项 `aria-current="page"`；页面未进入插件详情。
- 主面板滚动与交互：`.sw-panel-scroll` 可从 `scrollTop=0` 滚到 298（`scrollHeight 1298 / clientHeight 1000`），无横向溢出；页尾说明完整可见；在卡片检索框输入关键词点击「检索」，正确渲染「没有找到足够相关的目录…」空结果提示。
- 兼容入口：账号菜单 →「设置」→「智能工作区」可打开同一卡片，设置弹层内卡片 1 张、无溢出；插件详情页 `.sw-bundle-config` 1 个且其中 `.sw-card` 1 张；点击组件行后 `.sw-card` 仍 1 张且 `.sw-bundle-config` 为 0；从插件页再点主导航可回到主面板且滚动位置归零。
- 1000×900 窄窗：侧栏折叠为 72px 图标栏，「智能工作区」星芒位于主导航第 3 项（约 y=210）可见、可点击；点击后卡片 `{x:96,y:28,width:859}` 自适应，`scrollWidth == clientWidth`；点击左上角展开侧栏后卡片 `{x:320,y:28,width:635}` 同样无横向溢出。
- 浏览器控制台无插件告警或错误（仅测试宿主未登录 DeepSeek 账号的 `account read failed` 背景日志，与插件无关）。**未登录凭据**的隔离宿主用于 UI 测试；后端标题/词条/检索功能属于 0.2.7–0.2.8 已验收范围、本次零改动，未重复消耗模型调用。
- 真实截图（0.2.11）：`docs/screenshots/sidebar-home.png`（主导航首页）、`sidebar-panel.png`（点击后的完整主面板）、`sidebar-narrow.png`（1000px 折叠导航）、`sidebar-expanded.png`（1000px 展开侧栏）、`settings-section.png`（原生设置节）；卡片检索/预览/配置截图仍沿用 0.2.7 真实产物（后端未变）。
- UX 审查（独立 subagent 只读查看上述真实截图）：位置与星芒图标合理、选中态清晰；1440px 内容居中/层级清楚；滚动到底检索区与页尾完整；1000px 折叠与展开无横向溢出或错位；与原生侧栏/插件页风格一致；**无阻断问题**。仅提到页尾长路径换行略生硬，属非阻断小瑕疵。

### 自动化与打包

- `npm test`：**61 pass / 0 fail**（7 个测试文件，后端未改）；`npm run check`（`node --check index.js && node --check client.js`）通过。
- `npm pack`：最终安装包 `dist/dsh-smart-workspace-0.2.11.tgz`（见文末 0.2.11 发布记录）。

### 发布记录（0.2.11）

- **功能提交**：`19182f879e51e43bfd322e25e77b43325b581833`（`feat: make smart workspace a native sidebar panel (v0.2.11)`），已推送 `main` 并创建附注标签 `v0.2.11`（同 commit）。
- **GitHub Release**：[v0.2.11 · 左侧主导航直达完整主面板](https://github.com/laokaijieshuo/dsh-smart-workspace/releases/tag/v0.2.11)；Release id `497459688`，发布时间 `2026-12-25T15:35:03Z`。
- **发布资产**（`uploaded`，已从 Release URL 下载并逐一复核）：
  - `dsh-smart-workspace-0.2.11.tgz`：**101,524 字节**，24 个文件，SHA-256 `8f46f9137c05f6b2a1635c5876115af2ca9cf707b6af76229e3f3d692237a470`（asset id `941346186`）。
  - `SHA256SUMS`：406 字节（含 0.2.8 / 0.2.9 / 0.2.10 / 0.2.11 校验和，asset id `941346795`）。
  - 仓库 [dist/SHA256SUMS](../../dist/SHA256SUMS) 与 Release 的 `SHA256SUMS` 一致；仓库内 [dist/dsh-smart-workspace-0.2.11.tgz](../../dist/dsh-smart-workspace-0.2.11.tgz) 与下载件的 SHA-256 一致。
- **真实宿主安装**：通过 `plugin_manager.install_bundle` 安装 `D:/智能工作区/dist/dsh-smart-workspace-0.2.11.tgz`，返回 `application: applied`、`version: 0.2.11`；desktop 宿主日志记录 `Plugin enable dsh-smart-workspace: applied ... version 0.2.11`（2026-12-25T15:36:35Z）。desktop profile 的 `node_modules/dsh-smart-workspace/package.json` 已是 `0.2.11`，`client.js` 为 62,781 字节并包含 `sidebar.panellist` / `sw-panel-page`，不再包含 `SidebarSmartWorkspaceButton` 或 `sidebar.footer.action`。**浏览器窗口刷新（或重启 DSH）后即可在左侧主导航第三项看到「智能工作区」星芒**；旧配置、旧会话、用户根目录产物均未改动，无需迁移。
- **清理**：隔离 0.2.11 测试宿主与 `.research/e2e-home031`、`.research/e2e-031-root` 已停止/移除；`.research/` 仅保留验收脚本、日志与下载复核件（不入库）。发布记录提交见仓库 `main` 的后续 `docs:` 提交。

## v0.2.10 侧栏快捷入口验收

## v0.2.10 侧栏快捷入口验收

### 改动

- `client.js`：注册原生 `sidebar.footer.action`（id `dsh-smart-workspace`，星芒图标，位于账号菜单上方）；注册 `plugins.bundle.config`（key `dsh-smart-workspace`）显示组合包级配置卡片；保留 `plugins.row.config`；注册 `settings.section` + `settings.section.icon`（id `dsh-smart-workspace`，标签「智能工作区」）。
- 快捷图标调用官方 `pluginNavigation.openBundle(PACKAGE)`，随后由 `scrollToBundleConfig` 等待 `.sw-bundle-config` 出现并 `scrollIntoView({block:'start'})`；未占用 `settings.notice`、`settings.launcher` 等 single 槽，不覆盖或依赖其它插件 DOM。
- `lib/`、`index.js`、`package.json` 依赖与运行时配置均未改；仅 `package.json` 版本 0.2.9 → 0.2.10。

### 真实宿主验证（隔离 profile `smarte2e030`，端口 17925，0.2.10 包）

- 展开侧栏：`.sw-sidebtn` 可见（34×34，位于 [14,908]），点击后进入插件详情，`.sw-card` 可见，顶部 y≈14，宽 960，无横向溢出；控制台无插件告警。
- 原生设置面板：账号菜单 →「设置」侧栏出现带星芒图标的「智能工作区」；点击后卡片在 564px 宽的内容区完整渲染，`scrollWidth == clientWidth`。
- 组合包详情页：1 张卡片（`sw-bundle-config` 1）；点击组件行进入行页：1 张卡片（`sw-bundle-config` 0），无重复。
- 1000px 窄窗：折叠侧栏图标可见（34×34，位于 [10.5,806]）；点击后卡片宽 864、顶部 y≈14，无横向溢出。
- `npm test`：61 / 61；`node --check client.js` 通过。后端未改，0.2.7 的 25 / 25 真实宿主功能回归继续有效。

## v0.2.9 许可证变更

- 根目录与插件目录 `LICENSE` 替换为 GNU AGPL v3.0 官方全文（34,523 字节）；`package.json` 的 `license` 为 `AGPL-3.0-only`；根 README 与插件 README 同步说明。
- 许可证效力：允许使用、修改、分发及商业使用；但分发修改版/衍生作品，或修改版通过网络向用户提供服务时，须按 AGPL-3.0 第 4–6、13 条提供对应源码并保留许可声明，不得闭源。
- 历史版本：0.2.8 及更早的已发布安装包与 Release 仍按当时公布的 MIT 许可提供，不能追溯撤销已授予的许可；只有 0.2.9 及之后采用 AGPL-3.0-only。此前仓库仅有 `laokaijieshuo` 一位贡献者、无 fork。
- 代码无改动；`npm test` 保持 **61 / 61**，重新打包 `dist/dsh-smart-workspace-0.2.9.tgz` 并更新 `dist/SHA256SUMS`。

## v0.2.8 Token 与性能优化验收

### 改动范围

- `lib/prompts.js`：标题/词条系统提示分别精简为 230 / 202 字；标题用户提示改为首条用户消息 + 末条助手回答的摘要输入；词条提示只带标题、已完成轮次、已有词条与最近两轮对话。JSON 输出契约与字段解析不变。
- `lib/transcript.js`：新增 `TITLE_INPUT_LIMITS`（首条用户 ≤1800 字、末条助手 ≤2400 字、合计 ≤4500 字）与 `TAGS_INPUT_LIMITS`（最近 2 轮；回退最多 6 条消息；合计 ≤4000 字、单条 ≤1400 字）；新增 `titleDigest`；`extractDialogue` 改为尾部滚动窗口，长会话内存有界，结果与旧 `slice(-maxMessages)` 等价。
- `lib/orchestrator.js`：标题 `maxTokens` 600 → 320、超时 45s → 30s；词条 `maxTokens` 240 → 160、超时 30s → 20s；同一轮的 `dialogue` 解析结果同时供标题与词条使用，不再重复 `extractDialogue`。
- `lib/tools.js`：系统工具引导 357 → 215 字；两个工具描述与参数说明合计 800 → 503 字；检索/读取工具文本更紧凑（正常入口只输出一行目录，回退/不可读保留明确提示）。`searchAreas` 新增按 store 的会话向量缓存（文本变化即失效；上限 4096 项）；`searchAreas` 只做内存排序，不再对全部会话同步 `existsSync`，`available/entryAvailable` 统一由 `enrichSearchResults` 对 topK 结果给出。
- `lib/store.js`：新增工作区聚合向量缓存，只在聚合文本变化时重新 `embedText`；会话模型等元数据更新不重算。
- `index.js`：系统提示文案精简；API/工具继续先检索再对 topK 补全目录入口视图，返回字段不变。

### 基准数据（同机、同合成数据；非用户真实会话）

| 指标 | 0.2.7 基线 | 0.2.8 | 变化 |
|---|---:|---:|---:|
| 标题系统提示 | 298 字 | 230 字 | −22.8% |
| 标题用户提示（4 轮样例） | 8320 字 | 1956 字 | −76.5% |
| 标题输出上限 | 600 token | 320 token | −46.7% |
| 词条系统提示 | 241 字 | 202 字 | −16.2% |
| 词条用户提示（4 轮样例） | 8149 字 | 2992 字 | −63.3% |
| 词条输出上限 | 240 token | 160 token | −33.3% |
| 系统使用引导 | 357 字 | 215 字 | −39.8% |
| 两个工具 schema 描述合计 | 800 字 | 503 字 | −37.1% |
| 150 会话检索（100 次平均，纯排序） | 12.26 ms | 0.27 ms | 约 45× |
| 检索 + top4 入口校验（100 次平均） | —（旧版在排序阶段已做 150 次 stat） | 1.24 ms | 相对旧版纯检索约 10× |
| 工作区向量重建 200 次（冷 → 热） | 330.7 ms | 17.4 ms | 约 19× |

说明：基准脚本位于本地 `.research/bench-before.mjs` / `.research/bench-after.mjs`，只用于同机对比，不随包发布；字数按 JS 字符数统计，模型 token 数随分词与对话内容浮动。真实效果主要来自输入长度、输出上限与调用轮次减少；缓存只影响本地计算与文件系统探测，不改变排序与回退语义。

### 自动化

- `npm test`：**61 pass / 0 fail**（7 个测试文件）；`npm run check`、`node --check lib/*.js` 通过。
- 新增/更新回归：标题只取首条用户 + 末条助手且截断安全；80 轮滚动窗口与旧 `slice` 等价；第 3 轮词条 prompt 不含第 1 轮内容；标题/词条输出上限；会话向量缓存随标题/摘要/词条变化立即失效；排序阶段不访问文件系统、topK 补全才标记 `available`；入口缺失/同名冲突/旧版不可读条目的回退与提示保持不变。
- 0.2.7 的 25 / 25 真实宿主端到端结果继续作为功能基线；0.2.8 未改动 UI、路由、读取范围与状态结构。

### 发布记录

- 提交：`a47bc8c318d6e218b190d5f7d983004889ca188b`（`release: v0.2.8 token and performance optimization`）；标签 `v0.2.8` 已推送至 GitHub `main`。
- GitHub Release：[v0.2.8 · Token 与本地性能优化](https://github.com/laokaijieshuo/dsh-smart-workspace/releases/tag/v0.2.8)（release id `497410917`）。
- 资产：`dsh-smart-workspace-0.2.8.tgz`（81,916 字节，24 个文件，asset id `941083670`）与 `SHA256SUMS`（101 字节，asset id `941084043`）；已从 Release 实际下载，与仓库安装包逐字节一致。
- SHA-256：`b9170126c382a9a55019559833fb76eee557fd4b0c565b9c6d3127d443a50024`。
- 桌面 profile 已通过原生 `plugin_manager.install_bundle` 安装 0.2.8（`application: applied`，pnpm 日志显示 `dsh-smart-workspace 0.2.7 → 0.2.8`）；已核对安装目录 `package.json` 为 0.2.8，含 `titleDigest`、工作区向量缓存与 topK 回退视图。桌面进程启动于安装之前，**需完全退出并重启 DSH** 后新宿主模块生效。

## v0.2.7 修复验收

### 根因与现场

- 用户现场（0.2.6）：`smart_workspace_search` 已能同时返回并列的标题目录与真实 home，但根下标题 junction 缺失时，索引/界面仍显示不存在的标题目录；调用 `smart_workspace_read` 用真实 home 也要靠 string 匹配且旧版根本没有统一校验。实际产物在 `D:\智能工作区\.smart-workspace\homes\<sessionId>`。
- 另一个隐藏风险：旧 `resolveRevealTarget` 把根下任何同名真实目录都当成友好入口，没有验证它是否真的是指向该会话受管 home 的链接；如果用户自己建了同名目录，可能打开错目录、甚至覆盖用户内容。

### 修复设计

- **两种目录分开表达**：`homeDirectory` 永远是真实物理存储（`.smart-workspace/homes/<sessionId>`）；`directory` 是给人/工具使用的「目录入口」。
- **严格入口校验（`lib/reveal.js`）**：只有当根下入口是链接（junction/symlink）且 `realpath` 严格等于该会话的受管 home 时，才算有效入口。同名真实目录、指向别处的链接、普通文件、伪造的其他会话 home、根外路径一律不采信；绝不覆盖用户目录、绝不打开错误目录。
- **只读安全回退（`resolveEntryDisplay`）**：搜索 / 工具 / 状态接口中，入口缺失或冲突时 `directory` 回退为真实 home，并返回 `entryAvailable=false`、`available=true`（真实 home 存在且可读）；不会为展示而擅自创建目录或补链接。旧记录无 home 且无入口时保持 `available=false`，不伪造路径。
- **按需自愈**：只有用户点「在资源管理器中打开」或宿主补切 cwd 时，才在入口缺失且 home 有效的情况下补建标题目录链接；补建后再次校验。自愈失败或同名冲突时直接打开真实 home，不覆盖。
- **原生卡片与工具**：搜索卡片、最近会话与 `smart_workspace_search` 文本同时给出「目录入口」「实际存储」；入口失效会标「实际存储（回退）」并在提示中说明。`smart_workspace_read` 与 `/api/read` 继续按 `sessionId` 读取真实 home 首层，入口缺失/冲突时自动回退；不递归、不读隐藏/嵌套目录、不放宽越界限制。
- **资源管理器操作**：新增 `POST /smart-workspace/api/reveal`（同源 + JSON + 仅状态中已登记会话），只允许打开经解析校验的目录，不接收调用方路径；按钮「在资源管理器中打开」「复制完整路径」。`GET` 返回 405、跨源 403、非 JSON 415、坏 JSON 400、缺 sessionId 400、未知会话 404。
- **数据零触碰**：只改路由、展示与读取解析；不移动、不覆盖用户文件；状态文件结构向后兼容。

### 自动化

- `test/reveal.test.js` 扩为 **9 项**：友好入口优先且返回真实 home；入口被删后仅在用户打开时自愈；同名真实目录不覆盖且回退 home；指向别处的链接不采信；只读展示不擅自补建；伪造其他会话 home 被拒；仅 home 回退；旧记录/缺失记录明确报错；根外路径/越界 junction/根目录本身被拒；三平台命令参数数组、同步/异步失败传播。
- `test/store-tools.test.js` 新增/更新回归：入口缺失、同名真实目录冲突两种情况下搜索 enrich 均回退真实 home、保留用户目录；工具文本分别显示「目录入口」/「实际存储（回退）」与「实际存储」；旧失效标题目录不再出现在结果中。
- `npm test`：**57 pass / 0 fail**（7 个测试文件）；`npm run check` 通过。

### 真实宿主回归（0.2.7）

环境：全新隔离 `DSH_HOME=.research/e2e-home027`、profile `smarte2e027`、根 `.research/e2e-027-root`，监听 `127.0.0.1:17921`，模型 `deepseek-account/deepseek-flash`；未触碰真实用户工作区与真实状态。

- 修复后代码通过 Playwright 驱动真实 DSH Web：`node e2e-027.mjs` **25 pass / 0 fail**（脚本 `.research/test-runner/e2e-027.mjs`；日志 `.research/e2e-027-run.log`，摘要 `.research/e2e-027-summary.json`）。说明：第一次重跑沿用了旧隔离状态，`activeSessions=2` 使一条「仅 1 个活跃会话」的测试预期失败（24/1，属测试环境未清）；归档旧状态、真正全新环境后为 25/0。
- 全新会话未手动选工作区即进入「智能工作区」；真实模型生成标题「资源管理器友好路径回归」与摘要；根下同名入口 junction 指向 `homes/5f377654-52ec-4bfe-9692-1f61743be93e`。
- 原生卡片显示「目录入口」「实际存储」两行完整路径；1440px 下不被截断，1000px 窄屏无横向裁切/按钮溢出；「复制完整路径」成功复制入口完整路径；「在资源管理器中打开」确实用入口路径打开资源管理器。
- 「读取首层」只返回 `brief.md` 首层标记 `REVEAL-TOP-027-OK`，不返回 `nested/secret.txt` 标记；`/api/search` 的 `directory/homeDirectory/available` 与卡片一致；`/api/status` 在全新环境 `activeSessions=1` 且最近会话返回入口与真实 home。
- `/api/reveal` 契约全部通过：GET 405、跨源 403、非 JSON 415、坏 JSON 400、缺字段 400、未知会话 404；卡片按钮使用同源 POST。
- 截图（真实产品界面）：`docs/screenshots/config.png`、`search.png`、`preview.png`、`narrow.png`。

### 构建与发布记录（0.2.7）

- 安装包：`dist/dsh-smart-workspace-0.2.7.tgz`，24 个文件（不含测试与 `node_modules`），**75,502 字节**；SHA-256 `d98beed42ca0bc00d3e00be7c4306460a0904503aacb6bd59a235e61b8872c58`（`dist/SHA256SUMS` 已更新并校验）。
- Git：发布提交 `dd9df6f9cf933f1ca7c616872b2f000e5c750be5`（`fix: validate workspace entries and open them in file manager (v0.2.7)`）；附注标签 `v0.2.7`；`main` 与标签均已推送到 `origin`。
- GitHub Release：[v0.2.7](https://github.com/laokaijieshuo/dsh-smart-workspace/releases/tag/v0.2.7)，release id `497388335`，发布时间 `2026-12-25T14:11:08Z`，非草稿、非预发布。资产：`dsh-smart-workspace-0.2.7.tgz`（asset id `940962495`、75,502 字节）与 `SHA256SUMS`（asset id `940962856`、101 字节），状态均为 `uploaded`。
- 发布后复核：从 Release 实际下载两件资产到 `.research/release-download-027/`；下载包为 75,502 字节、SHA-256 `d98beed42ca0bc00d3e00be7c4306460a0904503aacb6bd59a235e61b8872c58`，与下载的 `SHA256SUMS` 一致；包内 `package.json` 为 `0.2.7`，24 个文件，含 `lib/reveal.js` 的 `resolveEntryDisplay` 与 `lib/tools.js` 的 `enrichSearchResults`。
- 桌面安装：通过 `plugin_manager.install_bundle` 安装本发布包到 `desktop` profile，返回 `changed=true`、`application="applied"`、`version="0.2.7"`；`~/.dsh/profiles/desktop/package.json` 的依赖已指向 `file:D:/智能工作区/dist/dsh-smart-workspace-0.2.7.tgz`，`node_modules/dsh-smart-workspace/package.json` 版本为 `0.2.7` 且含 0.2.7 新函数。DSH 日志记录 `Plugin enable dsh-smart-workspace: applied` 与 `plugins-changed`，随后 `include:smart-workspace` 处于 `active`；未触碰真实根目录中的用户产物。

## v0.2.6 修复验收

### 根因

- 用户现场：`smart_workspace_search` 命中的条目标题为「股市速览单页PPT生成」，但给出的 `D:\智能工作区\股市速览单页PPT生成` 不存在；真实产物在 `D:\智能工作区\.smart-workspace\homes\<sessionId>`。直接对真实 home 调用 `smart_workspace_read` 被「只允许根目录直接子目录」拒绝。
- 代码层：旧 `state.json` 的会话记录只有标题目录 `directory`，没有 `home`；聚合索引也不保存物理目录；`searchAreas` 只返回 `directory`；`resolveAreaDirectory` / `readArea` 只接受根下直接子目录，既不接受 `homes/<sessionId>`，也不会在根标题链接缺失时回退。

### 修复设计

- **两个路径都记录**：会话与聚合索引同时保存 `home` / `homeDirectory`（物理 `.smart-workspace/homes/<sessionId>`）与 `directory`（根下可辨认的标题目录）。搜索结果和界面同时显示两者；二者相同时只显示一次。
- **旧状态自动回填**：插件启动、配置热更新时调用 `backfillSessionHomes()`；仅当受管 home 真实存在才写入，幂等，不修改会话 `updatedAt`，不改变 cwd，不移动任何文件。
- **按真实位置读取**：`smart_workspace_read` 接受 `sessionId`、`homeDirectory`、`directory`、`homes/<sessionId>`、`.smart-workspace/homes/<sessionId>` 或根下普通直接子目录。根标题链接缺失时自动回退到该会话的受管 home（若按索引标题目录也能经由会话记录找回 home）。
- **安全边界不放宽**：只允许受管 home **本身**（或根下直接子目录）；仍然拒绝 `.smart-workspace` 本身、`homes` 根、home 下的嵌套子目录（如 `renders/`）、`..` 越界以及指向受管范围之外的 junction/symlink。仍只读取目标目录**第一层**文本、不递归、有字符预算。
- **不触碰用户文件**：修复只改插件状态与索引、读取路径与界面展示；产物文件一处都不搬。

### 自动化

- 测试文件：`test/orchestrator.test.js`、`test/store-tools.test.js` 新增 2 项回归（旧状态回填；homes 可读与回退/越界）。
- `npm test`：**48 pass / 0 fail**（6 个测试文件）；`npm run check` 与全部源文件 `node --check` 通过。
- 覆盖：旧状态回填幂等且不改 cwd；搜索同时含标题目录/实际 home；按 `sessionId`、标题、home 绝对路径、`homes/<id>`、`.smart-workspace/homes/<id>` 五种方式读取同一目录；标题链接缺失时按 `sessionId`/标题自动回退；只读第一层、不进嵌套；拒绝隐藏根、`homes` 根、嵌套目录、普通越界目录及指向外部的 junction；工具 schema、渲染与 `homeDirectory` 字段。

### 真实宿主回归（0.2.6）

环境：隔离 `DSH_HOME=.research/e2e-home026` 与 `smarte2e026` profile，安装重新打包的 `dist/dsh-smart-workspace-0.2.6.tgz`，监听 `127.0.0.1:17920`；模型 `deepseek-account/deepseek-flash`；测试根目录 `.research/e2e-026-root`（未触碰真实工作区）。

- 全新会话默认进入「智能工作区」；首轮后标题「索引记录真实产物目录回归验证」、摘要由真实模型生成，根下同名 junction 指向 `homes/<sessionId>`。
- 在该 home 写首层 `brief.md` 与 `nested/secret.txt`，随后删除根下标题链接。`/api/search` 命中且返回 `directory`、`homeDirectory`、`available=true`；`/api/read?sessionId=…` 返回 200，内容含首层标记、不含嵌套标记；按实际 home 与旧标题路径读取都落到同一 home。
- 原生配置卡片显示「标题 / 实际」两条路径；搜索命中后点击「读取首层」，预览含首层标记、不含嵌套标记；1440px 与 1000px 截图目检通过。隔离 E2E 脚本 `e2e-026.mjs` **18 / 18** 项通过。
- 自动回填：停宿主后删去某历史会话的 `home` 和索引 `homeDirectory`，重启加载 0.2.6；日志输出「已回填 1 个历史会话的物理 home 路径」，会话 `home` 与索引 `homeDirectory` / `home` 均恢复为真实 home。
- 真实 `state.json` 副本演练：2 个已有受管 home 的 active 会话均可补齐实际目录；其余无受管 home、根标题链接也不存在的旧条目保持不可读，不伪造路径、不移动文件。
- 测试宿主已停止，隔离 profile / 测试根 / 测试状态已删除。

### 构建与发布记录（0.2.6）

- 安装包：`dist/dsh-smart-workspace-0.2.6.tgz`（23 个文件，不含 `node_modules`）；最终大小与 SHA-256 以仓库 `dist/SHA256SUMS`、本文件发布记录和 GitHub Release 资产为准。
- 最终构建：**67,623 字节**、解包约 212.4 kB、23 个文件；SHA-256 `4d2ba5c7030cb9664e6faed1bff2180254553c79681f16522afb1e66d55fc4fa`（与 `dist/SHA256SUMS` 一致）。
- Git：提交 `daaecb3f633abb883f7281fc6ecb6895f8ac60db`（`fix: index and read real session homes (v0.2.6)`）；附注标签 `v0.2.6`；`main` 与标签均已推送到 `origin`。
- GitHub Release：[v0.2.6](https://github.com/laokaijieshuo/dsh-smart-workspace/releases/tag/v0.2.6)，release id `497361279`，发布时间 `2026-12-25T13:38:43Z`。资产：`dsh-smart-workspace-0.2.6.tgz`（asset id `940816551`、67,623 字节）与 `SHA256SUMS`（asset id `940816888`、96 字节），状态均为 `uploaded`。
- Release 下载复核：从上述 GitHub Release 实际下载 tgz 与 `SHA256SUMS`；下载包大小 **67,623 字节**，SHA-256 为 `4d2ba5c7030cb9664e6faed1bff2180254553c79681f16522afb1e66d55fc4fa`，与本地 `dist/` 构建和 Release 校验和一致。
- 桌面 profile：已通过 `plugin_manager.install_bundle` 从 `D:/智能工作区/dist/dsh-smart-workspace-0.2.6.tgz` 安装 0.2.6（`application: applied`，`dsh-smart-workspace 0.2.5 → 0.2.6`）；`profiles/desktop/package.json` 与 `node_modules/dsh-smart-workspace/package.json` 均已确认 0.2.6，且安装后的 `lib/tools.js` 包含 `homeDirectory` / `titleDirectory` / `available` 实现。重启 DSH 后新的宿主与客户端模块完全加载。

## v0.2.5 修复验收

### 根因与方案

- 用户报告：`smart_workspace_search` 命中 `D:\智能工作区\股市速览精简PPT生成`，摘要与生成 PPT 的对话匹配，但该目录为空，实际 pptx 在另一个目录。
- 定位：0.2.2 及以前，会话 `header.cwd` 创建时为工作区根目录；首轮文件类工具（本次为 Univer/PPT 工具）按不可变的 `header.cwd` 写文件到根目录，而插件在首轮结束后才创建标题目录并切 `workingDirectory`，于是索引记录的是空壳标题目录。
- 0.2.3 修复：会话创建前先准备受管物理 home `<root>/.smart-workspace/homes/<sessionId>`，从第一条消息起 `header.cwd` 即为 home；首轮结束后在根目录创建 `<root>/<标题>` 目录链接（Windows junction / 其他平台目录 symlink）指向 home，再用原生 `sessionTitle.rename` 与 `workingDirectory.set` 切到标题链接。首轮与后续产物、索引路径、界面环境、首层读取因此指向同一物理目录。
- 0.2.4 修复：受管 home 会话在重启/热重载后会被 DSH 工作区成员校验（要求 `header.cwd === root`）丢出成员列表；新增运行时成员判定包装（仅内存，不改 DSH 源码），并在 attach/启动时把受管会话写回工作区记录。
- 0.2.5 修复：新建对话页的受管空白草稿在发送首条消息时被另铸 ID，留下孤儿 home；仅对「仍在内存、`header.cwd` 是该会话受管 home、`openTurnStartSeq === null && lastTurn === 0`」的草稿沿用原 ID，其余情况按原生逻辑处理并清理自己创建的 home。

### 自动化

| 项目 | 结果 |
| --- | --- |
| `npm test`（`node --test test/*.test.js`） | **46 pass / 0 fail**，6 个测试文件 |
| `npm run check` | 通过 |
| `npm pack --pack-destination ..` | 生成 `dsh-smart-workspace-0.2.5.tgz`（23 个文件；最终大小与 SHA-256 以仓库 `dist/SHA256SUMS` 为准） |
| 新增回归 | 受管 home 草稿复用原 ID；活跃草稿（`lastTurn=1`）与其他 cwd 草稿不复用；受管 home、标题链接、读取边界、重启成员挂回 |

### 真实宿主与模型回归

环境：隔离 `smarttest` profile（`--from-default-profile web`，共享真实 DSH_HOME 模型配置），安装 0.2.5 tgz，Web 监听 `127.0.0.1:17919`，模型 `deepseek-account/deepseek-flash`（DSH 内核 0.3.0-rc.3 桌面预览版）。

| 验收点 | 结果 |
| --- | --- |
| 首页默认选中「智能工作区」；默认开关即时生效 | 通过 |
| 新建首页空白草稿发送后沿用原会话 ID（`930cab93-…`），只产生一个 home | 通过 |
| 真实模型首轮生成标题「松果时间管理首轮产物验证」、摘要、`titleSource=llm`、`status=active` | 通过；`lastError` 为空 |
| 首轮文件工具产物：home 中 `README.md` 与根目录标题链接 `松果时间管理首轮产物验证\README.md` 内容一致 | 通过；不再出现标题目录空壳 |
| 第 3 轮提炼 2 个词条（松果时间管理、产品简介），`lastTagTurn=3` | 通过 |
| `/api/search?q=松果 番茄钟 专注 时间管理&topK=5` 命中该会话，score 0.501，带 2 个 tags | 通过 |
| `/api/read?sessionId=abc6…` 返回首层 `README.md` 与正文 | 通过 |
| 在顶层与 `nested/secret` 放置哨兵标记 | 仅顶层标记可见（`TOP_MARKER` true、`NESTED_LEAK` false、`truncated` false） |
| 重启宿主后默认工作区、原生工作区成员、历史会话、标题、摘要、标签与索引仍可读 | 通过 |
| 原生配置卡片 7 / 7 项断言（Apple 样式令牌、默认徽标、统计、表单、最近会话、检索、读取预览） | 通过；界面截图更新至 `docs/screenshots/config.png`、`search.png`、`preview.png` |
| 浏览器控制台 | 仅一条 favicon/资源 404，无功能错误 |

> 测试过程中出现在未跟踪状态的空白测试草稿来自 DSH 打开首页即落草稿的行为；已确认 0.2.5 复用原 ID，不再为每次打开首页产生孤儿 home。

### 数据清理

- 已停止测试宿主（`127.0.0.1:17919` 不再监听）。
- 测试期间创建的标题目录链接、`.smart-workspace` 下 7 个测试 home、7 个测试会话目录及其 `session_projcache` 缓存已移出活动数据，备份在本机 `.research/test-cleanup-backup/025/`（不随仓库分发）。
- `~/.dsh/smart-workspace/state.json` 仅保留 3 个真实 `session-*` 会话（近期股市行情与投资方向、股市速览精简PPT生成、股市PPT核查与智能工作区索引问题）；`workspace.json` 恢复为原有真实会话成员，未删除用户数据。
- 未自动迁移或删除 0.2.2 时期历史测试/用户生成的根目录普通目录（如「股市速览精简PPT生成」等真实数据）；这些目录由用户决定保留或归档。

### 已知边界（0.2.5）

1. **底层 cwd 是隐藏 home**：DSH 的 `header.cwd` 创建后不可变；直接读取 `header.cwd` 的工具看到的是 `<root>/.smart-workspace/homes/<sessionId>`，根目录标题链接与 `workingDirectory` 指向同一物理目录。个别直接展示 `header.cwd` 的第三方界面可能显示 home 路径。
2. **依赖目录链接**：Windows 用无需管理员权限的 junction，其他平台用目录 symlink；不支持链接的文件同步/压缩工具可能把它当链接。删除链接不删 home；链接误删时下一轮会尝试补建。
3. **工作区成员与默认工作区使用运行时包装**：不修改 DSH 源码，但依赖当前 `workspaceRegistry`、`uiWorkspace.startSession` 与 `plugins.row.config` 内部接口；DSH 升级后需复验。
4. **只在本机 Windows 真实宿主验证**；POSIX 路径有单元测试覆盖但未在 macOS/Linux 实机端到端。
5. **向量仍是 `hash-ngram-v1` 词法级哈希向量**，不是神经网络语义嵌入；接口已隔离，后续可替换本地小模型并重建索引。
6. **首轮 agent 释放降级路径**只在单测覆盖；真实运行切换成功，失败会保留 `pending`/`lastError` 下一轮重试。
7. **单机本地状态**：`state.json` 不做多宿主并发写协调；`smart_workspace_read` 只读根目录直接子目录/受管标题链接的第一层文本，不递归、不监听。

### 发布与安装记录（0.2.5）

- Git 提交 / 标签 / 推送：见下方「v0.2.5 发布记录」。
- 0.2.3、0.2.4 为 0.2.5 之前的中间打包版本，仅在隔离 `smarttest` 中迭代验证，未单独打 tag 或发布资产；0.2.5 是包含三版全部修复的正式发布。

## v0.2.5 发布记录

- Git 仓库：<https://github.com/laokaijieshuo/dsh-smart-workspace>，分支 `main`。发布提交 `87f90e0f9d05a5e154c479ec53f9df27cc44882d`（`fix: align session artifacts with title directory (v0.2.5)`，16 files changed, 980 insertions(+), 100 deletions(-)）已推送；附注标签 `v0.2.5` 已推送。
- GitHub Release：<https://github.com/laokaijieshuo/dsh-smart-workspace/releases/tag/v0.2.5>（release id `497336709`，非草稿、非预发布，2026-12-25 21:10 Asia/Shanghai 创建）。
- Release 独立资产已上传（均 `state=uploaded`）：
  - [dsh-smart-workspace-0.2.5.tgz](https://github.com/laokaijieshuo/dsh-smart-workspace/releases/download/v0.2.5/dsh-smart-workspace-0.2.5.tgz)（资产 id `940693424`，61,944 字节、23 个文件）。
  - [SHA256SUMS](https://github.com/laokaijieshuo/dsh-smart-workspace/releases/download/v0.2.5/SHA256SUMS)（资产 id `940693952`，96 字节）。
- 上传后从 Release 实际下载安装包并核对，SHA-256 与仓库包一致：`bbec4d1fdbd6ffeabd073a0c83e3e1c0ff6c835363d182b3b3c42044e469916d`。安装包、校验和与截图同时随仓库提交在 `dist/`、`docs/screenshots/`。
- 桌面 profile 安装记录：2026-12-25 21:06（Asia/Shanghai）通过 `plugin_manager.install_bundle` 安装 `D:/智能工作区/dist/dsh-smart-workspace-0.2.5.tgz`，返回 `application: applied`、`version: 0.2.5`、`changed: true`；已核对 `~/.dsh/profiles/desktop/node_modules/dsh-smart-workspace/package.json` 为 `0.2.5`。升级后需重启 DSH 或刷新页面；已有会话与旧目录不会自动迁移。

---

# 验收状态 · v0.2.2（历史记录）

最后更新：2026-12-25（Asia/Shanghai）

**结论（历史）：0.2.2 已完成 Apple Liquid Glass 界面重设计、隔离真实宿主预览回归、40 / 40 单元测试与 0.2.2 安装包构建；Host 逻辑与 0.2.1 保持一致。**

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

### v0.2.9 许可证收紧发布记录（2026-12-25）

- 提交 `d46e105393748ff2ea01bc5338f7e5f1794f63ac`（`chore(license): switch from MIT to AGPL-3.0-only for 0.2.9`），已推送 `main` 与标签 `v0.2.9`。
- GitHub Release：<https://github.com/laokaijieshuo/dsh-smart-workspace/releases/tag/v0.2.9>（Release id `497419003`，标题「v0.2.9 · 许可证收紧为 AGPL-3.0-only」）。资产：`dsh-smart-workspace-0.2.9.tgz`（94,657 字节，id `941125198`）与 `SHA256SUMS`（202 字节，id `941125488`），均已下载复核，与仓库文件逐字节一致。
- 安装包 SHA-256：`df4db96c8908464ba1053784fc27551adb17fc03dbdebe677e6199f15200a2a9`；24 个文件，内含 AGPL-3.0 全文 `LICENSE` 与 `"license": "AGPL-3.0-only"`。`dist/SHA256SUMS` 同时保留 0.2.8 与 0.2.9 两行并校验通过。
- `npm test` **61 / 61**（代码未改）；GitHub License API 已识别为 `AGPL-3.0` / GNU Affero General Public License v3.0。
- 桌面 profile：`plugin_manager.install_bundle` 安装最终 0.2.9，返回 `application: applied`；安装目录 `~/.dsh/profiles/desktop/node_modules/dsh-smart-workspace` 的 `package.json` 为 0.2.9 / `AGPL-3.0-only`，`LICENSE` 34,523 字节且 SHA-256 与仓库一致。重启 DSH 后插件详情/安装包版本显示为 0.2.9。

### v0.2.10 侧栏快捷入口发布记录（2026-12-25）

- 提交 `e0b4d710ab7219a286686060d3b28495fcbc9cd6`（`feat: add sidebar shortcut and native settings entry (v0.2.10)`），已推送 `main` 与标签 `v0.2.10`（标签指向同一提交）。
- GitHub Release：<https://github.com/laokaijieshuo/dsh-smart-workspace/releases/tag/v0.2.10>（Release id `497439482`，标题「v0.2.10 · 侧栏快捷图标与原生设置入口」，发布时间 2026-12-25 23:11:39 Asia/Shanghai）。资产：`dsh-smart-workspace-0.2.10.tgz`（98,058 字节，id `941236321`）与 `SHA256SUMS`（304 字节，id `941237014`）；两者均已重新下载复核，安装包哈希与仓库文件一致。
- 最终安装包：`dist/dsh-smart-workspace-0.2.10.tgz`，98,058 字节、24 个文件，SHA-256 `08ca763b98033882895c5df2ddd8346d671b15a977b75780df75519b3b06bc0e`；`dist/SHA256SUMS` 同时保留 0.2.8 / 0.2.9 / 0.2.10 三行并全部校验通过。
- 门禁：`npm test` **61 / 61**、`node --check client.js` 通过；隔离真实宿主 0.2.10 验证见上方「v0.2.10 侧栏快捷入口验收」。
- 桌面 profile：`plugin_manager.install_bundle` 安装最终 0.2.10，返回 `application: applied`、`version: 0.2.10`；`~/.dsh/profiles/desktop/node_modules/dsh-smart-workspace/package.json` 为 0.2.10 / `AGPL-3.0-only`，`client.js` 含 `sidebar.footer.action`、`plugins.bundle.config`、`settings.section` 与 `openBundle`。若当前桌面窗口尚未显示新图标，刷新页面或重启 DSH 即可。
- 本发布记录为发布后的文档补记，不改变安装包与校验和；图包内含此前版本的 README / CHANGELOG / STATUS 与 0.2.7 的真实界面截图。
