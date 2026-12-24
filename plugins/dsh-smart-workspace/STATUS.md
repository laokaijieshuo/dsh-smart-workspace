# 检查点 STATUS

## 已完成并保存
- `index.js`：Host 入口，Config/inject/apply，工具注册、系统提示、HTTP 状态接口、volatile 重载、会话监听生命周期。
- `lib/config.js`、`lib/workspace.js`、`lib/orchestrator.js`、`lib/store.js`、`lib/vector.js`、`lib/naming.js`、`lib/parsing.js`、`lib/transcript.js`、`lib/prompts.js`、`lib/llm.js`、`lib/tools.js`。
- `package.json`、`cordis.patch.yml`、`icon.svg`、`locale/zh.json`、`locale/en.json`、`README.md`。
- 全部 `.js` 通过 `node --check`。
- 工作区调研结论存档：`D:\智能工作区\.research`。

## 未完成 / 风险
1. **未安装、未在真实 DSH 中运行**，`@deepseek-ai/schemastery` 的链接解析需用 tgz 打包安装验证。
2. **客户端未写**：插件设置卡（`plugins.row.config` + `ctx.configForms`）缺失；“默认选择智能工作区”未包装 `uiWorkspace.startSession`，当前仅 `defaultWorkspace` 配置项 + `workspaceRegistry.insertBefore` 置顶，无法覆盖已有主会话时的新对话默认目标。
3. 未做单元测试/端到端测试；`llm.js` 已对照宿主 `GenerateOptions`/`StreamChunk` 类型核对，`prepareCall` 调用形态与原生标题插件一致，但尚未实跑。
4. 首轮 `turn/end` 后若 agent 已被释放，`workingDirectory.set` 会失败并保留 pending，下一轮会重试；需真实环境确认时机或补 resume 逻辑。
5. 标签向量是本地 n-gram 哈希（`hash-ngram-v1`），不是语义神经网络嵌入；可后续替换为本地小模型，接口已隔离在 `lib/vector.js`。

## 下一步（建议顺序）
1. 写 `client.js`：配置卡读取 `ctx.configForms.get('smart-workspace')` + 拉取 `/smart-workspace/api/status`；包装 `uiWorkspace.startSession` 实现默认智能工作区。
2. `pnpm pack` 成 tgz → `plugin_manager.install_bundle` 安装 → 重启/刷新 DSH → 实测新建会话：首轮标题、子目录、cwd 切换、词条与搜索/读取工具。
