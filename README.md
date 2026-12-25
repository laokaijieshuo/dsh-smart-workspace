# dsh-smart-workspace · 智能工作区

> 面向 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai) 的原生插件：让工作区按对话主题自动生长——**首轮生成摘要标题、同名子目录并切换工作目录；每 N 轮提炼特征词条；用本地向量索引按需查阅其他目录**。

当前版本 **0.2.1**。已在真实 DSH 宿主完成三轮真实模型端到端与原生配置卡片验证；本仓库是个人实验项目，与 DeepSeek 官方无关。

发布页：[GitHub Releases · v0.2.1](https://github.com/laokaijieshuo/dsh-smart-workspace/releases/tag/v0.2.1)

![配置卡片](docs/screenshots/config.png)

## 需求对照

| 你的要求 | 0.2.1 的实现 | 验证情况 |
| --- | --- | --- |
| 工作区选择器里有「智能工作区」 | 用原生 `workspaceRegistry` 登记根目录为真实 DSH 工作区，出现在原生工作区列表，不是伪造的菜单项 | 端到端通过 |
| 新对话自动总结摘要标题 | 首轮完成后，用当前对话模型（或单独配置的模型）生成标题与摘要，再通过原生 `sessionTitle.rename` 写入 | 真实模型端到端通过 |
| 在设定根目录下建同名子目录并切换工作目录 | 根目录下建「标题」同名目录（非法字符清理、重名自动 `-2`），通过原生 `workingDirectory.set` 切换 cwd | 真实模型端到端通过，事件与界面环境路径均更新 |
| 每一定轮数提炼 1–2 个特征词条并存入插件后端 | 默认每 3 个完整用户轮次提炼 1–2 个词条，写入 `~/.dsh/smart-workspace/state.json`，按「工作区 × 模型 × 会话」聚合 | 真实模型端到端通过 |
| 本地小向量模型标记、实时查阅 | 内置 384 维离线向量模型 `hash-ngram-v1`，即时索引标题、摘要和词条；配置卡片里可实时检索 | 检索与界面通过；见下方「关于向量模型」 |
| 需要时筛选并读取其他工作区，无需持续读子目录、不多耗 token | 系统提示引导模型先 `smart_workspace_search`（只查索引不读文件），确认需要后再 `smart_workspace_read`；只读目标目录**第一层**文本，有字符预算、不递归、不监听 | 三轮端到端中模型实际调用两工具；深层文件未泄露 |
| 支持默认选中智能工作区 | 原生配置项 `defaultWorkspace` 默认开启；客户端轻量包装 `uiWorkspace.startSession`，只对「未指定工作区」的新会话生效 | 新会话默认显示「智能工作区」；开关即时生效 |
| 组件采用 DSH 原生适配 | 原生工作区、原生会话标题、原生工作目录、原生配置表单（Schemastery volatile）、原生插件配置槽位卡片、原生工具和系统提示 | 配置卡片挂载、开关、保存表单均实测 |

## 真实端到端结果（2026-12-25）

在加载本插件的真实 DSH Web 宿主上，新建对话并完成 3 轮：

1. **第 1 轮**：发送「做一个家庭记账工具『栗子账本』」的需求。完成后生成：
   - 标题：**栗子账本第一版方案**
   - 摘要：为家庭记账工具「栗子账本」确定第一版范围：网页端记录收支、按月分类统计、导出 UTF-8 CSV，并明确不做预算、多账本等扩展功能。
   - 目录：`D:\智能工作区\栗子账本第一版方案`
   - 插件后端状态：`status=active`、`titleSource=llm`
   - DSH 会话事件确认：`session/title` 的 `source=user`，随后出现 `workspace-root/change` 指向新目录。
2. **第 2 轮**：`lastTagTurn` 仍为 0，不提前生成词条。
3. **第 3 轮**：模型被引导先调用 `smart_workspace_search` 再用 `smart_workspace_read`；助手回复「搜索结果数量：1，read 结果：成功读取到 1 个文件」。插件提炼 2 个词条：**栗子账本**、**家庭记账方案**。检索与读取测试确认只返回了目标目录第一层文件，深层嵌套文件既不在工具返回里，也不在插件发送给模型的内容里。

![实时向量检索](docs/screenshots/search.png)

![三轮对话后的工作区](docs/screenshots/smart-workspace-session.png)

同一版本还完成了：

- 单元测试 **40 / 40 通过**（`npm test`），语法检查通过；
- 打包后在真实宿主中安装、启动并加载；
- 配置卡片 7 / 7 项断言通过：挂载、状态数字、默认徽标、表单、最近会话、检索结果、检索按钮；
- 实测默认工作区开关关闭/开启，后端 `config.defaultWorkspace` 与界面同步变化；
- 实测把「每 N 轮提炼一次词条」从 3 改为 4、保存并恢复为 3，均即时生效。

详细记录、已验证清单与限制见 [STATUS.md](plugins/dsh-smart-workspace/STATUS.md)。

## 安装

仓库附带已构建的插件包：[dist/dsh-smart-workspace-0.2.1.tgz](dist/dsh-smart-workspace-0.2.1.tgz)（约 47.1 KB、22 个文件，不含 `node_modules`；宿主安装时会解析其唯一依赖 `@deepseek-ai/schemastery`，校验值见 [dist/SHA256SUMS](dist/SHA256SUMS)）。

1. 在 DSH 的「插件」页选择安装本地插件包（`.tgz`），指向上面的文件；也可以通过宿主插件管理器调用 `install_bundle`，`target` 填该 tgz 的绝对路径。
2. 按 DSH 提示重载或重启宿主，使新的客户端与服务端模块生效。
3. 打开「插件 → dsh-smart-workspace」，点击「包含的组件」里的 `smart-workspace` 子行，即可看到原生配置槽位中的「智能工作区」卡片。

从源码重新打包：

```bash
cd plugins/dsh-smart-workspace
npm pack                    # 生成 dsh-smart-workspace-0.2.1.tgz
npm test                    # 40 项单元测试
npm run check               # node --check
```

> 升级安装后请重启 DSH（仅刷新页面不一定能重载宿主模块）。

## 使用

### 1. 选择或默认使用「智能工作区」

- 在工作区选择器里手动选择「智能工作区」即可。
- `defaultWorkspace` 默认开启：直接点「新对话」且没有显式指定其他工作区时，会默认进入智能工作区。原生工作区选择器仍可随时切换，已有会话不受影响。
- 默认开启时，自动创建的属性与手动选择「智能工作区」完全一致。

### 2. 首轮：标题、摘要、同名目录与 cwd

在智能工作区根目录中新建的普通对话，首轮完整结束后：

- 调用模型总结 **摘要式标题** 与一句话摘要；
- 在根目录下创建与标题同名的子目录；
- 用原生会话标题能力把会话改名为该标题（覆盖内置首轮标题插件的简略标题）；
- 调用原生工作目录能力切换 cwd；界面右上角「环境」会显示新目录。

可配置单独的摘要模型（`llmProvider` / `llmModel`），留空则复用当前对话所用的模型。标题模型失败时会用首条用户消息生成兜底标题与目录，并在状态中标记 `fallback`。

> 已有会话、非根目录会话、子代理会话、插件安装前的旧会话不会被接管；如果 DSH 复用了一个启动前遗留的**空草稿**，它发出第一条消息后仍会被正常接管（0.2.1 回归修复）。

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
| `smart_workspace_search({ query, topK? })` | 在当前智能工作区的本地索引里按向量相似度筛选相关目录，`topK` 1–8，默认 4 | 否，只查索引 |
| `smart_workspace_read({ directory? , sessionId?, maxChars? })` | 读取指定目录**第一层**的文本文件，`maxChars` 默认取配置（4000），且不超过配置上限 | 是，仅按预算读取 |

检索结果会带标题、摘要、词条、模型和分数；只有用户任务确实需要目录内容时，才读取最相关的一两个目录。读取工具：

- 只接受智能工作区根目录的**直接子目录**，拒绝根目录自身、嵌套目录、`..` 越界与符号链接越界；
- **不递归**；隐藏文件/目录、二进制扩展名、超过 256 KB 的单文件会被跳过；
- 按剩余字符预算截断；不会后台持续读取、监听或索引文件内容。

![实时检索与读取](docs/screenshots/search.png)

## 配置

所有字段都是 `volatile`，在 DSH 原生配置表单或插件卡片中保存后即时生效，无需重启。

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `workspaceRoot` | Windows `D:\智能工作区`；其他系统 `~/Documents/deepseek-harness/smart-workspace` | 根目录，须为绝对路径，否则回退默认值。不存在时自动创建；如果已有同路径的原生工作区则复用；修改根目录会登记新工作区，旧目录不会自动删除 |
| `workspaceTitle` | `智能工作区` | 在 DSH 工作区选择器中显示的名称；已有同路径工作区时沿用其名称 |
| `defaultWorkspace` | `true` | 未指定工作区的新会话默认进入智能工作区 |
| `tagInterval` | `3` | 每多少轮提炼一次词条，范围 0–50；0 关闭 |
| `llmProvider` | 空 | 可选摘要模型 provider；留空跟随当前对话 |
| `llmModel` | 空 | 可选摘要模型 model；与 provider 成对填写，留空跟随当前对话 |
| `maxReadChars` | `4000` | `smart_workspace_read` 与界面读取的字符预算上限，范围 1000–16000，步长 500 |

配置在 DSH 原生插件配置中持久化。状态文件与配置分离；卸载插件不会删除已经生成的对话目录。

### 插件卡片还能做什么

- 查看运行状态、活跃/累计会话数、词条数、当前根目录与原生工作区 ID；
- 开关「新会话默认使用智能工作区」；
- 修改并保存上述参数、还原表单；
- 在本地索引里输入关键词实时检索，看到命中目录的摘要、词条、模型、相关度与「读取首层」按钮；
- 查看最近沉淀的会话；刷新状态。

> 提示：卡片位于「插件 → dsh-smart-workspace → 包含的组件 → `smart-workspace`」子行内，这是 DSH 原生 `plugins.row.config` 槽位；不是在插件详情首页。

## 架构

```text
plugins/dsh-smart-workspace/
├── index.js                 # Host 入口：Config/inject、工具、系统提示、HTTP 状态接口、会话监听
├── client.js                # 浏览器半边：原生配置槽位卡片 + uiWorkspace.startSession 默认工作区策略
├── lib/
│   ├── config.js            # Schemastery volatile 配置与读取
│   ├── workspace.js         # 登记/复用原生工作区、置顶
│   ├── orchestrator.js      # 首轮标题→目录→cwd；每 N 轮词条；pending 重试
│   ├── store.js             # state.json、聚合与即时向量索引
│   ├── vector.js            # hash-ngram-v1 离线向量模型与排序
│   ├── tools.js             # smart_workspace_search / smart_workspace_read；目录边界与首层读取
│   ├── llm.js               # 通过 DSH 原生 llm 服务准备/流式调用模型
│   ├── transcript.js        # 从会话事件提取对话
│   ├── prompts.js           # 标题摘要/词条提示词
│   ├── parsing.js           # 容错解析模型输出
│   └── naming.js            # 标题/目录名清理、Windows 保留名、去重
├── test/                    # 5 个测试文件，40 项 node:test 用例
├── locale/                  # 中英文元数据
├── docs/（仓库根）           # 真实运行截图
├── README.md / STATUS.md / CHANGELOG.md
├── package.json / cordis.patch.yml / icon.svg
```

运行链路：

1. `index.js` 在 `apply` 时读取配置、登记原生工作区、加载状态并重建索引；
2. 注册两个工具、系统提示、`/smart-workspace/api/*` 只读接口；
3. 订阅 DSH 会话事件：`turn/end` 后读取会话事件，提取真人/助手对话；
4. 首轮调用模型生成 JSON，解析并清理标题后创建目录、改名、切 cwd；后续轮次在满足间隔时提炼标签并落盘；
5. `client.js` 作为原生客户端插件加载，向 `plugins.row.config` 注册卡片，并包装 `uiWorkspace.startSession`，实现默认工作区；
6. 配置变化通过 `loader/volatile-update` 触发运行时刷新，重新登记根目录并刷新状态。

### 关于向量模型（重要且诚实的说明）

`hash-ngram-v1` 是一个**完全离线、零依赖的 384 维哈希 n-gram 向量模型**：中文按单字、二元、三元组，英文按词与字符三元组抽取带权特征，经带符号特征哈希投影并 L2 归一化。它擅长标题/标签/短查询的**词汇与词形相似度**，不调用模型、不需要下载权重、不会把内容发到外部，测试与真实端到端均通过。

它**不是神经网络语义嵌入**：对「同义但用词完全不同」的查询召回有限，相关度分数也只用于本索引内相对排序，不代表语义概率。`lib/vector.js` 已将向量维数、模型名与排序接口隔离，后续可在保持索引接口不变的前提下替换为本地小模型（如 ONNX/Transformers.js 嵌入）；替换后需要重建索引（状态里的 `vectorModel` 字段可识别旧索引）。

这是当前版本与最初「本地小向量模型」设想之间最主要的差距；我们没有把它包装成神经网络语义检索。

## 隐私与数据流

- 工作区内容默认不离开本机；只有标题/摘要和每 N 轮的词条提炼会把经过截断的对话片段发送给**你为 DSH 选择的模型**（或单独配置的摘要模型）。
- 向量化、相似度排序、索引检索和第一层文件读取全部在本地完成，不联网、不下载模型。
- 后端状态只保存标题、摘要、词条、目录路径、模型与会话 ID 以及本地索引数据，不额外复制文件正文；文件正文只在 `smart_workspace_read` 被调用时按预算即时读取。
- 读取目录时使用真实路径校验，防止符号链接和 `..` 越界；只读不写。

## 已知边界

- 「每 N 轮」按完整用户轮次计数；中断/失败的轮次不会触发标题或词条处理（已有测试）。
- 首轮结束后若宿主已释放 agent，`workingDirectory.set` 可能失败；此时状态保留 `pending` 与 `lastError`，下一轮会先重试切换 cwd 再继续提炼词条，不会丢失标题与目录。真实端到端运行中切换均成功，但这是宿主生命周期允许的降级路径。
- 目录名会清理 Windows 非法字符与保留设备名，超长会截断，重名自动 `-2`、`-3`；标题与目录在极端情况下可能因去重而不完全一致。
- 默认工作区策略依赖 DSH 客户端 `uiWorkspace.startSession` 的当前签名与 `plugins.row.config` 原生槽位；已在当前桌面版本验证，DSH 预览版后续升级可能改变内部 API，需要按版本复验。
- 工作区根目录默认指向 `D:\智能工作区`；如果同时把该目录作为本插件源码仓库使用，新对话生成的子目录也会出现在仓库根目录下（`.gitignore` 不自动忽略它们）。建议实际使用时为根目录单独设置一个数据目录，或在生成的目录内提交完成后自行归档。
- 桌面 profile 已通过 DSH 宿主 `plugin_manager.install_bundle` 从 `dist/dsh-smart-workspace-0.2.1.tgz` 升级到 0.2.1（`application: applied`）：宿主端已热加载并重建空的 `state.json`；如果侧栏/配置卡片尚未更新，刷新页面或重启桌面应用即可。完整真实模型端到端在隔离的临时 `smarttest` profile 中完成，验收后该测试 profile、测试会话与测试目录均已清理（备份仅在本机 `.research/`，不随仓库分发）。
- 0.2.1 为单机版：`state.json` 是本地文件，不做多端同步与并发写入协调；同一 DSH_HOME 同时运行多个宿主写同一状态文件时以最后写入为准。

## 调研：有没有现成的开源插件？

在 DSH 插件市场检索了约 1.65 万条插件记录，并按「智能工作区/自动标题/目录工作区/记忆/向量检索/标签/工作区」等关键词筛选。没有找到能完整覆盖「首轮自动标题 + 同名子目录 + 切换 cwd + 每 N 轮词条 + 本地向量跨区按需读取 + 默认工作区」的现成开源插件；相关能力分散在会话标题、记忆、知识库/向量检索、工作区标签等不同插件中，且都不是「按对话建原生工作区子目录并切换 cwd」的形态。因此自研本插件，并尽量复用 DSH 原生服务。

## 开发与测试

```bash
cd plugins/dsh-smart-workspace
npm test          # 40 pass / 0 fail
npm run check     # 入口与客户端语法检查
npm pack          # 重新生成安装包
```

单元测试覆盖：配置解析与回退、标题/词条 JSON 容错解析、标题与目录清理和去重、对话提取、哈希向量与排序、状态持久化/旧索引重建、搜索与首层读取边界、工具 schema/预算/错误、首轮主流程、目录去重、LLM 失败兜底、cwd pending 重试、摘要模型覆盖、标签间隔/非法标签重试、旧会话/子代理/失败轮次忽略、启动前空草稿接管、停止后不再处理等。

更细的验收记录与复验步骤见 [STATUS.md](plugins/dsh-smart-workspace/STATUS.md)；版本变更见 [CHANGELOG.md](plugins/dsh-smart-workspace/CHANGELOG.md)。

## 许可证

[MIT](LICENSE) © 2026 laokaijieshuo

> 本项目为个人实验项目，与 DeepSeek 官方无关。DSH 及 DeepSeek 名称归其权利人所有。
