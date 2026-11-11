# 变更记录

## Unreleased - 设计审阅、对话式 UI 设计、发布素材与运行时设计证据

- 设计审阅改为 `/design-preview` 与独立 `design-review` 任务：读取当前产品页面、组件、主题、颜色和设备声明，输出报告优先的 HTML/Markdown/JSON；移除设计表单、设计板、设计合同、handoff 和 ArkTS 提案。
- 新增 `/design` 对话式 UI 设计：输入区提供配色、主题、风格、页面类型和设备参数；需求缺少目标用户、页面类型、核心任务或关键内容时先引导补充。Agent 通过 `ui-design.generate` 输出结构化页面规格，固定渲染器生成完整响应式 HTML。
- 对话结果新增 UI 设计卡片、版本链、设计假设、完整 UI 弹窗预览、HTML 导出和基于版本继续修改；HTML 写入 `.quallens/artifacts/ui-design/<designId>`。
- 新增 `assets` 任务：生成 AppGallery 或宣传海报规格、SVG/HTML/PNG、规格校验和 manifest；不自动上传或发布。
- IDE 首页新增“设计审阅”和“UI 设计”两个独立入口；上架审核结果可进入“发布素材”。设计审阅使用原生报告页，UI 设计使用对话卡片和 JCEF 完整页面预览。
- IDE 的“导出设计包/素材包”改为带运行 ID 的目录级多文件导出；素材逐版本输出 SVG/HTML/PNG，并支持工程内 PNG/JPEG 品牌 Logo 嵌入。
- Debug Kit 新增“设计核验”：读取窗口尺寸、避让区、断点、字体缩放和颜色模式。
- CLI 设计命令收敛为 `design preview`；UI 设计在 DevEco 对话中完成。设计审阅/素材共用 Analysis Worker 和 TaskSpec/TaskReport。
- 新增设计与素材回归、CLI/IDE 多文件导出、Logo 路径与格式校验、产品范围排除 fixture、截图数量/重复/格式和 PNG 栅格化验证。
- 新增 `test:live-product` 远端全链路入口：确认实际模型 ID 后验证探测、Agent、Crash、AppGallery AI、设计和素材；证据不保存密钥、提示词或模型原文。
- 设计/素材改为受管产物通道：截图、Logo、SVG、HTML 和文档写入 `.quallens/artifacts/<task>/<runId>`，Bridge 只传引用、大小和哈希，避免高清素材触发 8 MiB 消息上限。
- 素材新增三截图叙事、截图标注、自动字号适配、品牌预设 `assets kit`、Edge/Chrome 无头 PNG 栅格化、ZIP/打开目录导出和同名文件预览。
- 设计审阅新增配色与主题角色覆盖分析；UI 设计新增单文件 HTML 渲染、XSS 转义、外部资源禁用、版本链和响应式 HTML 回归。
- AppGallery AI 对无效或漏项输出最多自动重试两次；Debug Kit 设计核验新增组件快照、布局溢出、裁切、疑似重叠、小触控目标、安全区偏差和前后断点变化证据。
- 新增视觉黄金回归和隔离 DevEco 宿主专项：设计/素材真实目录选择、逐文件选择、覆盖差异、进度/取消/重试、PNG/ZIP，以及预置 DeepSeek Flash 后的真实对话和 AppGallery AI。

## 0.1.0 - 2026-11-10 对话与 UI 收敛

- 对话发送前校验活动模型；未选择模型时不再创建失败任务，草稿、引用和附件保留，并提供“选择模型”直达动作。
- Agent 页面移除通用任务标题、状态摘要和“结果/阅读/证据”页签；系统错误改为单条内联通知，不再渲染成助手回答。
- 用户气泡按内容收缩，结果卡片不再吸收剩余高度；增加状态行、上下文折叠、流式跟随、回到最新和截断提示。
- 统一失败/不完整/已停止状态语义；状态栏只显示 Core 健康度；修正 OpenAI/Anthropic Provider 展示和英文无模型提示。
- IDE 每次请求改用独立 `ide-turn-*` 临时线程，`ide-turn-*` 纳入自动回收，避免共享 `ide` artifacts 达到 128 份后阻断后续对话。
- Debug Kit 将关键交互高度统一到 44vp，覆盖标题栏、操作按钮、筛选、Mock、扩展、组件树和内存面板。
- 宿主证据门禁新增 `current-package-rerun` 与 `verifiedAt` 要求，拒绝仅重绑包身份的旧证据。
- 当前三件套：ZIP `16723cf3…`、HAR `edbab10a…`、CLI `84748155…`。最终包宿主功能、流式 4/4、协议拒绝、presentation EN/ZH 各 405/405 和个人 DevEco 无模型对话通过；260px/150% 设置·记忆页学习摘要裁切已修复。

## 0.1.0 - 2026-11-09

### 品牌与仓库

- 项目名称统一为 **QualLens / 质镜**。
- 全局更新仓库名、包作用域、插件 ID、CLI 命令、数据目录、环境变量、HarmonyOS bundle、Debug Kit HAR、报告 schema 和文档。
- 不保留旧名称兼容别名；旧配置、旧报告和旧发行包需要按迁移说明重新生成。

### 核心能力

- ArkUI 静态扫描：5 个维度、35 条规则，使用真实 ETS AST 和 SDK 声明。
- 组件文档与示例：HTML、Markdown、JSON 和多页静态站同源；安全示例真实编译。
- Debug Kit：环境切换、`hot/restart/next-launch` 开关、Mock 规则、网络条件、日志、性能、内存、Web、组件检查、问题包。
- Crash 与深度诊断：JS/Native/Freeze 事实、规则候选、可选模型复核、八字段复现报告、SourceMap/Freeze/FD/Heap/Trace 分析。
- 质量治理：变更影响、测试、隐私、包体、依赖、无障碍、资源生命周期和功耗八类只读任务。
- CLI、Hvigor 插件和 IDE 工作台共享任务合同与报告投影。

### 交付与合规

- 新增开源社区文件、CI、SBOM、第三方许可清单、隐私与数据处理声明。
- `.gitignore` 不再拦截 `docs/**` 和 `tests/**`。
- 签名配置从受跟踪的 HarmonyOS 工程配置中移除；签名材料必须由用户本地提供。
- 新增敏感信息扫描脚本。

### 已知限制

- 官方要求的非实现作者独立复核和真实开发曝光尚未完成。
- HarmonyOS 6.0.0（API20）设备/模拟器运行证据尚未完成。
- 功耗、FD 申请栈、服务卡片系统渲染和部分宿主布局矩阵仍未通过。
- 以上限制不因本版本存在对应实现而视为验收通过。
