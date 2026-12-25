# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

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
