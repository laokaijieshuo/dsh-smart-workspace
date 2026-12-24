# DSH 智能工作区（dsh-smart-workspace）

> 一个面向 [DeepSeek Harness](https://github.com/deepseek-ai) 的插件：把工作区变成按对话主题自动生长的「智能工作区」。
>
> **项目状态：开发中（检查点已上传，尚未安装进 DSH，尚未端到端验证）。** 欢迎关注、提建议或一起完善。

## 它想解决什么

现在的对话工作区往往是一堆平铺的会话，项目多了以后：

- 会话标题信息量不够，找历史项目靠翻列表；
- 每个专题的文件都堆在同一个根目录里，越用越乱；
- 想参考别的专题内容，只能手工翻目录，费时又费 token。

「智能工作区」希望做到：

1. **DSH 原生工作区**：选择工作区时，列表里有一个「智能工作区」。
2. **首轮自动成题、成目录、切目录**：新对话第一轮结束后，用当前模型总结对话生成摘要式标题，在根目录下新建同名子目录，把会话标题改成该标题，并将工作目录切换到该子目录。
3. **每 N 轮提炼特征词条 + 本地向量索引**：后台记录该工作区/该模型对话的特征词条，用本地离线向量索引，方便实时查阅；需要参考其他工作区内容时，先用向量筛选，再按需读取目标目录（仅第一层文件，不递归），避免无谓的 token 消耗。
4. **支持默认选择智能工作区**，组件尽量采用 DSH 原生适配。

## 当前进度（本次检查点）

已完成源码并保存：

- Host 入口与生命周期管理：[plugins/dsh-smart-workspace/index.js](plugins/dsh-smart-workspace/index.js)
- 首轮生成标题/摘要、创建同名子目录、切换工作目录：[lib/orchestrator.js](plugins/dsh-smart-workspace/lib/orchestrator.js)
- 每 N 轮词条提炼与后端存储：[lib/orchestrator.js](plugins/dsh-smart-workspace/lib/orchestrator.js)、[lib/store.js](plugins/dsh-smart-workspace/lib/store.js)
- 离线向量与检索：[lib/vector.js](plugins/dsh-smart-workspace/lib/vector.js)
- 按需跨目录读取工具 `smart_workspace_search` / `smart_workspace_read`：[lib/tools.js](plugins/dsh-smart-workspace/lib/tools.js)
- 配置、工作区注册、提示词与解析等模块；`package.json`、`cordis.patch.yml`、图标、中英文案
- 所有 `.js` 已通过 `node --check` 语法检查

尚未完成：

- [ ] 客户端设置卡/状态面板（DSH 插件页原生适配）
- [ ] 「默认选择智能工作区」前端生效：目前只有配置项和列表置顶逻辑，尚未包装 `uiWorkspace.startSession`
- [ ] 打包安装进 DSH，实测标题、子目录、cwd 切换、词条提炼与跨区读取
- [ ] 单元测试与端到端测试
- [ ] 将哈希向量替换/扩展为本地小向量模型（接口已隔离）

详细检查点与风险见 [plugins/dsh-smart-workspace/STATUS.md](plugins/dsh-smart-workspace/STATUS.md)。

## 调研结论

在 DSH 插件市场中没有找到能完整覆盖上述需求的现成开源插件；相关能力分散在会话标题、记忆、向量检索、工作区标签等不同插件里，因此选择自研。

## 目录结构

```text
plugins/dsh-smart-workspace/
├── index.js              # Host 入口（Config / inject / apply）
├── lib/
│   ├── config.js         # Schemastery volatile 配置
│   ├── workspace.js      # 原生工作区注册
│   ├── orchestrator.js   # 会话编排：标题→子目录→cwd，词条提炼
│   ├── store.js          # 后端状态与聚合索引
│   ├── vector.js         # 本地离线向量（hash-ngram-v1）
│   ├── tools.js          # 跨工作区搜索/按需读取工具
│   ├── llm.js            # 辅助模型调用
│   ├── transcript.js     # 会话事件提取
│   ├── prompts.js        # 提示词
│   ├── parsing.js        # 输出解析
│   └── naming.js         # 标题/目录名清理与去重
├── locale/               # 插件文案
├── cordis.patch.yml      # DSH bundle patch
├── package.json
├── icon.svg
├── README.md
└── STATUS.md
```

## 设计要点

- **原生优先**：工作区使用 DSH 原生 `workspaceRegistry`，会话标题使用 `sessionTitle.rename`，目录切换使用 `workingDirectory.set`，配置使用 `schemastery` 的 `volatile` 字段。
- **不重复造轮子**：对话复用用户自己选的模型；插件只做编排与索引。
- **节省 token**：检索只读本地向量索引；读取工具只读目标子目录第一层文本文件，有字符预算，不递归。
- **安全边界**：只允许读取智能工作区根目录的直接子目录，拒绝 `..` 与符号链接越界。

## 参与 / 关注

项目仍在早期，欢迎在 Issues 里提需求、设计建议或指出 DSH 插件 API 的适配问题。

> 注：本仓库是个人实验项目，与 DeepSeek 官方无关。
