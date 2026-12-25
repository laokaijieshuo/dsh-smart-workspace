# dsh-smart-workspace · 智能工作区

> 面向 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai) 的原生插件：让工作区按对话主题自动生长——**首轮生成摘要标题、同名目录并切换工作目录；每 N 轮提炼特征词条；用本地向量索引按需查阅其他目录**。

当前版本 **0.2.6**。0.2.1 完成真实 DSH 宿主三轮功能验收，0.2.2 用 **Apple Liquid Glass** 重做原生配置卡片；0.2.3–0.2.5 让每个会话从首轮起就落在专属物理 home，根下标题路径是指向同一 home 的目录链接，解决首轮产物与索引目录错位；**0.2.6 进一步修复「搜索命中了历史对话，却读不到 homes 下的真实产物」的问题：索引与读取同时支持标题目录和实际物理目录（`sessionId` / `homeDirectory`），标题链接缺失时也能按会话读取，旧状态启动时自动回填，不移动任何用户文件。** 本仓库是个人实验项目，与 DeepSeek 官方无关。

发布页：[GitHub Releases · v0.2.6](https://github.com/laokaijieshuo/dsh-smart-workspace/releases/tag/v0.2.6)（独立安装包与校验和随 Release 发布）。

![配置卡片（0.2.6，Apple Liquid Glass）](docs/screenshots/config.png)

> 配置卡片（0.2.6）：半透明毛玻璃标题栏、空气感 mesh 背景、白色内容层、墨色胶囊主按钮；截图来自真实 DSH 宿主。

## 界面设计（0.2.2 起）

客户端采用 **Apple Liquid Glass** 设计语言，未新增任何第三方前端依赖：

- **表面**：32px 连续圆角的外层卡片使用极浅的 air-mesh 渐变；顶部 hero 是半透明毛玻璃（`backdrop-filter: blur(24px) saturate(1.7)`），并用内描边与同心圆角把图标、运行状态和操作按钮收在同一层玻璃上。
- **层次**：数据卡、信息列表、设置、检索、最近会话分别放在独立的白色内容层；弱文本与细边线建立次序，不依赖大色块或重阴影。
- **颜色与按钮**：`#1d1d1f` 墨色系与中性灰；主操作是墨色渐变玻璃胶囊，次操作是白色玻璃胶囊；`jade` 只表示运行中、已启用与相关度，`ember` 只表示出错。
- **字体与数字**：`SF Pro / PingFang SC / Segoe UI / Microsoft YaHei` 系统字体栈；统计数字使用同宽数字（`tabular-nums`），刷新时不跳动。
- **检索**：搜索框、Top 范围与「检索」按钮合并为柔和胶囊；结果卡展示相关度、摘要、标签、模型与「读取首层」，读取预览用独立代码块呈现。
- **自适应与可访问性**：1000px 视口下统计卡折为两列、表单单列；`prefers-reduced-motion` 下关闭过渡动画。原有 `aria-label`、`role="switch"`、按钮与字段文字保持不变。

在真实 DSH 宿主中验证：界面交互 10 / 10 项断言通过（卡片挂载、Apple 样式令牌、检索命中、首层读取只返回 `README.md`、开关持久化、表单保存/落库/还原、键盘焦点可达），1440px 与 1000px 视口逐张目检无裁切；0.2.5 重新跑了配置卡片 7 / 7 项断言；0.2.6 在隔离真实宿主里验证了卡片同时显示「标题 / 实际」目录、标题链接被移除后仍能检索并按 `sessionId` 读取首层。截图见 [配置卡片](docs/screenshots/config.png)、[检索结果](docs/screenshots/search.png)、[首层读取预览](docs/screenshots/preview.png) 与 [窄屏布局](docs/screenshots/narrow.png)。

## 需求对照

| 你的要求 | 0.2.6 的实现 | 验证情况 |
| --- | --- | --- |
| 工作区选择器里有「智能工作区」 | 用原生 `workspaceRegistry` 登记根目录为真实 DSH 工作区，出现在原生工作区列表，不是伪造的菜单项 | 端到端通过 |
| 新对话自动总结摘要标题 | 首轮完成后，用当前对话模型（或单独配置的模型）生成标题与摘要，再通过原生 `sessionTitle.rename` 写入 | 真实模型端到端通过 |
| 在设定根目录下建同名目录并切换工作目录 | 会话从创建起拥有物理 home；首轮后根目录出现「标题」同名目录链接指向 home，并通过原生 `workingDirectory.set` 切到该链接。索引同时保存标题目录与实际目录，标题链接缺失也能按 `sessionId` 读取真实 home | 真实模型端到端通过；空壳目录与 homes 可读性问题已修复并回归 |
| 每一定轮数提炼 1–2 个特征词条并存入插件后端 | 默认每 3 个完整用户轮次提炼 1–2 个词条，写入 `~/.dsh/smart-workspace/state.json`，按「工作区 × 模型 × 会话」聚合 | 真实模型端到端通过 |
| 本地小向量模型标记、实时查阅 | 内置 384 维离线向量模型 `hash-ngram-v1`，即时索引标题、摘要和词条；配置卡片里可实时检索 | 检索与界面通过；见下方「关于向量模型」 |
| 需要时筛选并读取其他工作区，无需持续读子目录、不多耗 token | 系统提示引导模型先 `smart_workspace_search`（只查索引不读文件，结果给出标题目录与实际 home），确认需要后再 `smart_workspace_read`（`sessionId` / `homeDirectory` / `directory` 均可定位）；只读目标目录**第一层**文本，有字符预算、不递归、不监听 | 三轮端到端中模型实际调用两工具；0.2.6 移除标题链接后仍可读取；深层文件未泄露 |
| 支持默认选中智能工作区 | 原生配置项 `defaultWorkspace` 默认开启；客户端轻量包装 `uiWorkspace.startSession`，只对「未指定工作区」的新会话生效 | 新会话默认显示「智能工作区」；开关即时生效 |
| 组件采用 DSH 原生适配 | 原生工作区、原生会话标题、原生工作目录、原生配置表单（Schemastery volatile）、原生插件配置槽位卡片、原生工具和系统提示 | 配置卡片挂载、开关、保存表单、检索/读取均实测 |

## 关键修复：从「空壳标题目录」到「真实目录映射」

0.2.2 及以前，新会话的 `header.cwd` 一开始是工作区根目录；首轮工具（尤其是 Univer、PPT、文件生成类工具）会先把产物写到根目录，首轮结束后插件才创建标题目录并切换 `workingDirectory`。索引记录的是标题目录，但首轮产物留在了根目录，于是出现「摘要对得上、目录却是空壳」。

DSH 的 `header.cwd` 在会话创建时写入后不会随 `workingDirectory.set` 改变，而 Univer 等工具直接以 `header.cwd` 为输出根。0.2.3 起改为：

1. 在创建智能工作区会话之前，就为它准备专属物理 home：`<root>/.smart-workspace/homes/<sessionId>`，并让会话从第一条消息起就以它为 cwd。
2. 首轮完成后生成摘要标题，在根目录建立 `<root>/<标题>` 的目录链接（Windows 用 junction，其他平台用目录符号链接）指向这个 home。
3. 再用原生 `workingDirectory.set` 切到 `<root>/<标题>`，原生 `sessionTitle.rename` 写入标题并保存摘要。

因此根目录下的标题目录与隐藏 home 是**同一个物理目录的两个名字**：首轮产物、第二轮及以后新建的文件、索引条目与读取内容完全一致；重命名或重建标题链接也无需搬运文件。0.2.4–0.2.5 又补上了受管 home 会话在工作区中的成员挂回，以及新建对话页空白草稿的 ID 复用，避免每开一次新首页就留下孤儿 home。

但 0.2.5 仍留下一个缺口：索引只保存根下标题目录，旧状态没有物理 home；读取工具只允许根下直接子目录。一旦标题链接缺失、被改名，或条目来自旧状态，就会出现「搜索能按标题命中，给出的根下目录却不存在；真实文件在 `.smart-workspace/homes/<sessionId>`，读取又被拒绝」。0.2.6 的修复：

1. **两个路径都持久化**：会话记录与聚合索引新增 `home` / `homeDirectory` 保存实际物理目录；`smart_workspace_search` 每条结果同时返回 `directory`（标题目录）与 `homeDirectory`（实际目录），并带 `available` 表示文件当前是否真的可读。
2. **按真实位置读取**：`smart_workspace_read` 支持 `sessionId`、`homeDirectory`、`directory`、`homes/<sessionId>`、`.smart-workspace/homes/<sessionId>` 与根下普通直接子目录。按标题路径读取时若链接已不存在，会由会话记录回退到受管 home；界面「读取首层」直接传 `sessionId`，不依赖标题链接。仍只允许受管 home **本身**，不读其嵌套子目录。
3. **旧状态自动回填**：启动与配置热更新时，对旧状态里已有受管 home 的 active 会话补齐 `home` 与索引 `homeDirectory`；只有物理目录真实存在才写入，幂等，不改 `updatedAt`、不切 cwd、不搬文件。
4. **界面说清两条路径**：检索结果分别标出「标题」与「实际」，读取后报告实际物理目录；旧版既无受管 home、根标题链接也消失的幽灵条目显示「目录不可读」，不提供读取按钮。安全边界没有放宽：`.smart-workspace` 本身、`homes` 根、嵌套目录、`..` 及指向受管范围之外的链接一律拒绝。

## 真实端到端结果

### 0.2.6 修复验收（2026-12-25）

- **真实模型首轮**：隔离 DSH_HOME 中的 0.2.6 宿主默认进入「智能工作区」；真实 `deepseek-account/deepseek-flash` 生成标题「索引记录真实产物目录回归验证」与摘要，根下同名目录是指向 `homes/<sessionId>` 的 junction。
- **复现并验证用户场景**：在 home 写入首层 `brief.md` 与 `nested/secret.txt`，随后移除根下标题链接。`/api/search` 仍按标题命中，同时返回标题目录、实际 `homeDirectory` 且 `available=true`；按 `sessionId` 读取成功，只返回 `brief.md`（顶层标记可见、嵌套标记未出现）；按实际 home 路径与旧标题路径读取也都落到同一物理目录。
- **原生配置卡片**：真实宿主中检索结果同时列出「标题」与「实际」两条路径；点击「读取首层」按 `sessionId` 读回 `brief.md`，未泄露 `nested/secret.txt`。隔离 E2E **18 / 18** 项断言通过，另有 Apple 风格卡片截图目检、1440px / 1000px 布局检查。
- **旧状态自动回填**：从隔离状态中删去某历史会话的 `home` 与索引 `homeDirectory` 后重启宿主，日志输出「已回填 1 个历史会话的物理 home 路径」，会话与索引三处路径字段都恢复为真实 home；真实 `state.json` 副本上的回填核对同样通过，且不会为缺少物理目录的旧幽灵条目伪造可读路径。
- **自动化与清理**：`npm test` **48 / 48 通过**（6 个测试文件）、`npm run check` 与全量 `node --check` 通过；隔离宿主、测试 profile、测试根目录、测试状态与会话均已清理，未触碰用户真实产物。

### 0.2.5 修复验收（2026-12-25）

- **首轮产物与目录一致**：真实模型会话在首轮通过工具把 `README.md` 写到会话根；首轮结束后标题为「松果时间管理首轮产物验证」，根目录链接 `D:\智能工作区\松果时间管理首轮产物验证\README.md` 与物理 home 中的同名文件内容相同，索引 `/api/search` 命中该目录且可 `/api/read` 读回首层内容。
- **首层边界**：向目标目录顶层写入 `PINE-TOP-ONLY-024A`、向 `nested/secret` 写入 `PINE-NESTED-NEVER-024B` 后读取，仅返回 `README.md`，顶层标记可见、嵌套标记未泄露。
- **空白草稿复用**：在 DSH 首页默认「智能工作区」草稿直接发送消息后，实际落库会话 ID 与草稿 ID 一致，只产生一个 home，不再每开一次新首页就多一个孤儿会话；重建后的真实宿主侧栏能列出上述会话并打开历史记录。
- **重启持久化**：重启加载 0.2.5 的宿主后，默认工作区、原生工作区记录、历史会话索引与词条仍然存在；测试会话、测试目录与 home 已清理，仅保留用户自己的真实数据。
- **自动化**：`npm test` **46 / 46 通过**（6 个测试文件）、`npm run check` 通过、打包产物在隔离的 `smarttest` profile 安装并启动成功。

### 0.2.1 功能验收（三轮真实对话）

1. **第 1 轮**：发送「做一个家庭记账工具『栗子账本』」的需求。完成后生成标题 **栗子账本第一版方案**；摘要为「为家庭记账工具『栗子账本』确定第一版范围：网页端记录收支、按月分类统计、导出 UTF-8 CSV，并明确不做预算、多账本等扩展功能。」；插件后端状态 `status=active`、`titleSource=llm`；DSH 会话事件中 `session/title` 的 `source=user`，并出现 `workspace-root/change`。
2. **第 2 轮**：`lastTagTurn` 仍为 0，不提前生成词条。
3. **第 3 轮**：模型被引导先调用 `smart_workspace_search` 再用 `smart_workspace_read`；助手回复「搜索结果数量：1，read 结果：成功读取到 1 个文件」。插件提炼 2 个词条：**栗子账本**、**家庭记账方案**。检索与读取只返回目标目录第一层文件，深层嵌套文件既不在工具返回里，也不在发送给模型的内容里。

0.2.1 还完成了：40 / 40 单元测试、真实宿主安装启动、配置卡片 7 / 7 断言、默认工作区开关与词条间隔表单的保存/还原实测。更细的记录见 [STATUS.md](plugins/dsh-smart-workspace/STATUS.md)。

## 安装

仓库附带已构建的插件包：[dist/dsh-smart-workspace-0.2.6.tgz](dist/dsh-smart-workspace-0.2.6.tgz)（67,623 字节、23 个文件，不含 `node_modules`；宿主安装时会解析其唯一依赖 `@deepseek-ai/schemastery`，校验值见 [dist/SHA256SUMS](dist/SHA256SUMS)）。

也可以直接下载 [v0.2.6 Release 安装包](https://github.com/laokaijieshuo/dsh-smart-workspace/releases/download/v0.2.6/dsh-smart-workspace-0.2.6.tgz)（67,623 字节，SHA-256 `4d2ba5c7030cb9664e6faed1bff2180254553c79681f16522afb1e66d55fc4fa`，已从 Release 实际下载核对）与 [SHA256SUMS](https://github.com/laokaijieshuo/dsh-smart-workspace/releases/download/v0.2.6/SHA256SUMS)。

1. 在 DSH 的「插件」页选择安装本地插件包（`.tgz`），指向上面的文件；也可以通过宿主插件管理器调用 `install_bundle`，`target` 填该 tgz 的绝对路径。
2. 按 DSH 提示重载或重启宿主，使新的客户端与服务端模块生效。
3. 打开「插件 → dsh-smart-workspace」，点击「包含的组件」里的 `smart-workspace` 子行，即可看到原生配置槽位中的「智能工作区」卡片。

从源码重新打包：

```bash
cd plugins/dsh-smart-workspace
npm pack                    # 生成 dsh-smart-workspace-0.2.6.tgz
npm test                    # 48 项单元测试
npm run check               # node --check
```

> 升级安装后请重启 DSH（仅刷新页面不一定能重载宿主模块）。

## 使用

### 1. 选择或默认使用「智能工作区」

- 在工作区选择器里手动选择「智能工作区」即可。
- `defaultWorkspace` 默认开启：直接点「新对话」且没有显式指定其他工作区时，会默认进入智能工作区。原生工作区选择器仍可随时切换，已有会话不受影响。
- 默认开启时，自动创建的属性与手动选择「智能工作区」完全一致。

### 2. 首轮：标题、摘要、同名目录与 cwd

在智能工作区根目录中新建的普通对话，从创建起就位于专属 home；首轮完整结束后：

- 调用模型总结 **摘要式标题** 与一句话摘要；
- 在根目录创建与标题同名的目录链接，指向该会话的物理 home；
- 用原生会话标题能力把会话改名为该标题（覆盖内置首轮标题插件的简略标题）；
- 调用原生工作目录能力切到该标题目录；界面环境显示标题目录，首轮生成的文件已经在那里。

可配置单独的摘要模型（`llmProvider` / `llmModel`），留空则复用当前对话所用的模型。标题模型失败时会用首条用户消息生成兜底标题与目录，并在状态中标记 `fallback`。

> 已有会话、非根目录会话、子代理会话、插件安装前的旧会话不会被接管；如果 DSH 复用了一个启动前遗留的**空草稿**，它发出第一条消息后仍会被正常接管并沿用原 ID（0.2.1 回归修复，0.2.5 扩展为受管 home 草稿复用）。

### 3. 每 N 轮：特征词条与本地索引

默认 `tagInterval=3`，即第 3、6、9……个完整轮次后提炼 1–2 个短词条，写入：

```text
~/.dsh/smart-workspace/state.json
```

（若设置了 `DSH_HOME`，则在 `$DSH_HOME/smart-workspace/state.json`。）

词条连同标题、摘要、目录、模型、会话 ID 一起即时进入本地向量索引。状态按工作区、模型、会话聚合，界面卡片可看到最近沉淀的会话与标签。`tagInterval=0` 关闭词条提炼。

### 4. 按需查阅其他工作区

插件注册两个原生工具，并由系统提示引导模型只在需要时使用：

| 工具 | 作用 | 是否读文件 |
| --- | --- | --- |
| `smart_workspace_search({ query, topK? })` | 在当前智能工作区的本地索引里按向量相似度筛选相关目录，`topK` 1–8，默认 4；返回 `sessionId`、`directory`（标题目录）、`homeDirectory`（实际目录）、`available` 等 | 否，只查索引 |
| `smart_workspace_read({ directory?, sessionId?, maxChars? })` | 读取指定目录**第一层**的文本文件，`maxChars` 默认取配置（4000），且不超过配置上限；`sessionId`、`homeDirectory`、`directory` 与 `homes/<sessionId>` 均可定位 | 是，仅按预算读取 |

检索结果会带标题、摘要、词条、模型、分数与「标题 / 实际」两条路径；只有用户任务确实需要目录内容时，才读取最相关的一两个目录。读取工具：

- 接受智能工作区根目录的**直接子目录**（包括标题链接）与受管会话的物理 home **本身**（用 `sessionId`、`homeDirectory` 或 `homes/<id>` 指定）；拒绝根目录自身、`.smart-workspace`、`homes` 根、home 的嵌套子目录、`..` 越界与指向受管范围之外的链接；
- 根下标题链接缺失时，用 `sessionId` 或旧标题路径仍会回退到该会话的受管 home；索引不再记录标题目录之外的空壳，也不会把不存在的目录伪装成可读；
- **不递归**；隐藏文件/目录、二进制扩展名、超过 256 KB 的单文件会被跳过；
- 按剩余字符预算截断；不会后台持续读取、监听或索引文件内容。

![实时检索与读取](docs/screenshots/search.png)

![首层读取预览：标题路径、实际目录与只读一层的文件内容](docs/screenshots/preview.png)

## 配置

所有字段都是 `volatile`，在 DSH 原生配置表单或插件卡片中保存后即时生效，无需重启。

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `workspaceRoot` | Windows `D:\\智能工作区`；其他系统 `~/Documents/deepseek-harness/smart-workspace` | 根目录，须为绝对路径，否则回退默认值。不存在时自动创建；如果已有同路径的原生工作区则复用；修改根目录会登记新工作区，旧目录不会自动删除 |
| `workspaceTitle` | `智能工作区` | 在 DSH 工作区选择器中显示的名称；已有同路径工作区时沿用其名称 |
| `defaultWorkspace` | `true` | 未指定工作区的新会话默认进入智能工作区 |
| `tagInterval` | `3` | 每多少轮提炼一次词条，范围 0–50；0 关闭 |
| `llmProvider` | 空 | 可选摘要模型 provider；留空跟随当前对话 |
| `llmModel` | 空 | 可选摘要模型 model；与 provider 成对填写，留空跟随当前对话 |
| `maxReadChars` | `4000` | `smart_workspace_read` 与界面读取的字符预算上限，范围 1000–16000，步长 500 |

配置在 DSH 原生插件配置中持久化。状态文件与配置分离；卸载插件不会删除已经生成的对话目录或 home。

### 插件卡片还能做什么

- 查看运行状态、活跃/累计会话数、词条数、当前根目录与原生工作区 ID；
- 开关「新会话默认使用智能工作区」；
- 修改并保存上述参数、还原表单；
- 在本地索引里输入关键词实时检索，看到命中目录的摘要、词条、模型、相关度、标题/实际两条路径与「读取首层」按钮；
- 查看最近沉淀的会话；刷新状态。

> 提示：卡片位于「插件 → dsh-smart-workspace → 包含的组件 → `smart-workspace`」子行内，这是 DSH 原生 `plugins.row.config` 槽位；不是在插件详情首页。进入详情后需点击一次子行。

## 架构

```text
plugins/dsh-smart-workspace/
├── index.js                 # Host 入口：Config/inject、工具、系统提示、HTTP 状态接口、会话监听
├── client.js                # 浏览器半边：原生配置槽位卡片 + uiWorkspace.startSession 默认工作区策略
├── lib/
│   ├── config.js            # Schemastery volatile 配置与读取
│   ├── workspace.js         # 登记/复用原生工作区、置顶
│   ├── session-home.js      # 受管 home、标题目录链接、创建/复用策略、工作区成员挂回
│   ├── orchestrator.js      # 首轮标题→目录链接→cwd；每 N 轮词条；pending 重试
│   ├── store.js             # state.json、聚合与即时向量索引
│   ├── vector.js            # hash-ngram-v1 离线向量模型与排序
│   ├── tools.js             # smart_workspace_search / smart_workspace_read；目录边界与首层读取
│   ├── llm.js               # 通过 DSH 原生 llm 服务准备/流式调用模型
│   ├── transcript.js        # 从会话事件提取对话
│   ├── prompts.js           # 标题摘要/词条提示词
│   ├── parsing.js           # 容错解析模型输出
│   └── naming.js            # 标题/目录名清理、Windows 保留名、去重
├── test/                    # 6 个测试文件，48 项 node:test 用例
├── locale/                  # 中英文元数据
├── docs/（仓库根）           # 真实运行截图
├── README.md / STATUS.md / CHANGELOG.md
├── package.json / cordis.patch.yml / icon.svg
```

运行链路：

1. `index.js` 在 `apply` 时读取配置、登记原生工作区、加载状态并重建索引；同时包装会话创建：智能工作区里的新会话先获得专属 home，才交给 DSH 创建。
2. 注册两个工具、系统提示、`/smart-workspace/api/*` 接口；会话事件触发首轮标题与词条；启动/热重载时把受管 home 会话重新挂回根工作区。
3. 订阅 DSH 会话事件：`turn/end` 后读取会话事件，提取真人/助手对话；
4. 首轮调用模型生成 JSON，解析并清理标题后创建标题目录链接、改名、切 cwd；后续轮次在满足间隔时提炼标签并落盘；
5. `client.js` 作为原生客户端插件加载，向 `plugins.row.config` 注册卡片，并包装 `uiWorkspace.startSession`，实现默认工作区；
6. 配置变化通过 `loader/volatile-update` 触发运行时刷新，重新登记根目录并刷新状态。

### 关于向量模型（重要且诚实的说明）

`hash-ngram-v1` 是一个**完全离线、零依赖的 384 维哈希 n-gram 向量模型**：中文按单字、二元、三元组，英文按词与字符三元组抽取带权特征，经带符号特征哈希投影并 L2 归一化。它擅长标题/标签/短查询的**词汇与词形相似度**，不调用模型、不需要下载权重、不会把内容发到外部，测试与真实端到端均通过。

它**不是神经网络语义嵌入**：对「同义但用词完全不同」的查询召回有限，相关度分数只用于本索引内相对排序，不代表语义概率。`lib/vector.js` 已将向量维数、模型名与排序接口隔离，后续可在保持索引接口不变的前提下替换为本地小模型（如 ONNX/Transformers.js 嵌入）；替换后需要重建索引。

这是当前版本与最初「本地小向量模型」设想之间最主要的差距；我们没有把它包装成神经网络语义检索。

## 隐私与数据流

- 工作区内容默认不离开本机；只有标题/摘要和每 N 轮的词条提炼会把经过截断的对话片段发送给**你为 DSH 选择的模型**（或单独配置的摘要模型）。
- 向量化、相似度排序、索引检索和第一层文件读取全部在本地完成，不联网、不下载模型。
- 后端状态只保存标题、摘要、词条、目录路径、模型与会话 ID 以及本地索引数据，不额外复制文件正文；文件正文只在 `smart_workspace_read` 被调用时按预算即时读取。
- 读取目录时使用真实路径校验，只放行根目录直接子目录及指向受管 home 的标题链接，拒绝任意其他链接与 `..` 越界；只读不写。

## 已知边界

- 「每 N 轮」按完整用户轮次计数；中断/失败的轮次不会触发标题或词条处理（已有测试）。
- **会话底层 cwd 是受管 home**：DSH 的 `header.cwd` 创建后不可变，因此直接读取 `header.cwd` 的底层工具看到的是 `<root>/.smart-workspace/homes/<sessionId>`；根目录的标题目录链接与原生工作目录指向同一物理位置。个别直接展示 `header.cwd` 原值的第三方界面可能显示 home 路径，而不是标题路径。
- 标题目录是目录链接（Windows junction / 其他平台目录 symlink）：不支持链接的文件同步或压缩工具可能把它当普通链接；删除链接不会删除 home，删除 home 会让链接失效。标题链接被误删时，下一轮会尝试补建。
- 标题链接被误删或改名后，0.2.6 的搜索仍会给出实际 `homeDirectory`，按 `sessionId` / 实际目录 / 旧标题路径均可读到受管 home；但文件若被你在文件系统里搬离该 home，插件不会猜测新位置，仍请用普通文件工具查找。
- 旧版遗留、没有受管 home 且根下标题目录也不存在的条目会显示「目录不可读」；0.2.6 不会为它伪造路径或搬动其他目录的文件。
- 首轮结束后若宿主已释放 agent，`workingDirectory.set` 可能失败；此时状态保留 `pending` 与 `lastError`，下一轮会先重试切换再继续提炼词条，不会丢失标题与 home。真实端到端运行中切换均成功。
- 目录名会清理 Windows 非法字符与保留设备名，超长会截断，重名自动 `-2`、`-3`；标题与目录名在极端情况下可能因去重而不完全一致。
- **默认工作区依赖 DSH 客户端内部接口**：`uiWorkspace.startSession` 与工作区成员判定采用运行时幂等包装，不修改 DSH 源码；已在当前桌面版本验证，DSH 预览版后续升级可能改变内部 API，需要按版本复验。
- 工作区根目录默认指向 `D:\\智能工作区`；如果同时把该目录作为本插件源码仓库使用，新对话生成的标题链接也会出现在仓库根目录下（`.gitignore` 不自动忽略它们）。建议实际使用时为根目录单独设置数据目录，或提交后自行归档。
- 测试在隔离的 `smarttest` / `e2e-home026` 环境中运行；0.2.6 验收后的隔离宿主、测试会话、home 与标题链接均已清理，未触碰用户真实产物。`.research/` 仅为本机取证与备份，不随仓库发布。
- 0.2.6 为单机版：`state.json` 是本地文件，不做多端同步与并发写入协调；同一 DSH_HOME 同时运行多个宿主写同一状态文件时以最后写入为准。

## 调研：有没有现成的开源插件？

在 DSH 插件市场检索了约 1.65 万条插件记录，并按「智能工作区/自动标题/目录工作区/记忆/向量检索/标签/工作区」等关键词筛选。没有找到能完整覆盖「首轮自动标题 + 同名子目录 + 切换 cwd + 每 N 轮词条 + 本地向量跨区按需读取 + 默认工作区」的现成开源插件；相关能力分散在会话标题、记忆、知识库/向量检索、工作区标签等不同插件中，且都不是「按对话建原生工作区子目录并切换 cwd」的形态。因此自研本插件，并尽量复用 DSH 原生服务。

## 开发与测试

```bash
cd plugins/dsh-smart-workspace
npm test          # 48 pass / 0 fail
npm run check     # 入口与客户端语法检查
npm pack          # 重新生成安装包
```

单元测试覆盖：配置解析与回退、标题/词条 JSON 容错解析、标题与目录清理和去重、对话提取、哈希向量与排序、状态持久化/旧索引重建、搜索与首层读取边界、工具 schema/预算/错误、首轮主流程、目录去重、LLM 失败兜底、cwd pending 重试、摘要模型覆盖、标签间隔/非法标签重试、旧会话/子代理/失败轮次忽略、启动前空草稿接管、受管 home 创建与标题链接、空白 home 草稿复用、重启成员挂回、旧状态回填真实 home、按 `sessionId`/实际目录/标题回退读取与越界拒绝、可用性标记与不再处理等。

更细的验收记录与复验步骤见 [STATUS.md](plugins/dsh-smart-workspace/STATUS.md)；版本变更见 [CHANGELOG.md](plugins/dsh-smart-workspace/CHANGELOG.md)。

## 许可证

[MIT](LICENSE) © 2026 laokaijieshuo

> 本项目为个人实验项目，与 DeepSeek 官方无关。DSH 及 DeepSeek 名称归其权利人所有。
