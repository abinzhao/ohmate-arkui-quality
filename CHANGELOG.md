# 变更记录

## 0.2.0 - 2026-11-13

本版把 0.1.0 之后累积的 7 批增量合并为 0.2.0 发行版；三件套版本号、SBOM、
插件描述符、`CORE_VERSION` 与发行文档同步到 0.2.0。

### 全项目走查与真机验证修复

- Debug Kit 设备信息将系统总内存按 GiB 展示，避免 11 位字节数被手机号脱敏规则误判为 `[phone]`。
- 修复设计核验面板未加入允许面板列表导致的 `UNKNOWN_PANEL` 提示和面板不持久化；窗口尺寸与避让区统一标注 vp，颜色模式和横纵断点改为可读名称。
- 日志、网络与轨迹时间统一为 24 小时制；导航/路由状态由数字枚举改为中文状态；帧间隔事件限制为每 30 秒最多一条，避免空闲窗口刷屏。
- CLI `check --format text` 改为按 Finding 渲染，不再输出原始 JSON；官方 ArkTS 检查失败时附带可操作的底层错误摘要。
- 真机验证脚本接受已连接真机或模拟器，不再硬编码 emulator；宿主验证完成后把当前插件 ZIP、HAR、CLI 哈希写回证据文件。
- `live-product.mjs` 移除已废弃的 `--preset` 参数，并递归收集海报输出文件，恢复 DeepSeek 全链路验证。
- README 修正设置页页签数量为四个：常规 / 模型 / 记忆 / 规则。

### Windows 兼容、CLI 检测与设置页优化

- DevEco CLI 自动发现增加 nvm/fnm/Volta/asdf/Scoop、npm 全局目录和登录 shell PATH；Windows 通过 `PATHEXT` 解析 `devecocli.cmd/.exe`，并从 npm shim 解析到 `cli.js`，修复“已安装但未检测到”。
- 首页 CLI 提示改为紧凑两行布局，区分重新检测、手动路径、安装和稍后；避免提示卡大面积空白。
- 设置页内容最大宽度从 960 提升到 1280，收紧分区/行/间距；标签栏切换增加滞后阈值，设置滚动条固定占位并保留滚动位置，减少点击操作时的滚动跳动。
- Windows 进程执行改用 `taskkill /T /F` 关闭进程树；工具链发现支持 Windows DevEco Studio、`node.exe`、`hdc.exe`、`ohpm`/`hvigor`；受管安装增加 Windows Node ZIP 解压、win32 catalog 与 Node 哈希。
- Hvigor 插件、Debug Kit 验证脚本、重型分析、资源栅格化和模型凭据增加 Windows 代码路径；新增 `docs/user/windows-compatibility.md` 兼容矩阵。当前没有 Windows 实机环境，矩阵中的实机验证项仍需补证。

### DevEco CLI 最新版检测与一键安装

- DevEco CLI 不再固定 1.3.5：在线安装从 `registry.npmjs.org` 解析 `@deveco/deveco-cli@latest` 及依赖闭包，实际版本、来源和文件哈希写入 receipt；Node 仍固定 22.22.0。
- 插件首页新增 DevEco CLI 提示条：缺失时提示安装最新版，已安装旧版只提示升级；支持一键安装/升级、手动指定路径和“改用受管最新版”。安装仍保留一次审批。
- CLI `doctor`/`environment check` 显示当前与最新版本；`environment install --apply` 默认安装 latest，支持 `--version` 指定版本；`environment download` 输出解析后的 catalog。
- 显式配置的 `QUALLENS_DEVECO_CLI` 始终优先；受管与 PATH 同时存在时选择版本较高者；latest 不兼容时明确报错，不静默回退。
- 本地 DevEco 文档不再写死 knowledgebase 1.3.5，改为读取已安装包并通过能力探测确认兼容性；离线包保持打包时快照语义。
- 跟进 DevEco CLI 1.3.12 命令面：`ui layout` 的数组 bounds、`ui find`/`ui click --id`、`run` smoke 结果均已兼容；新增 `quality.devecoCheck`（Code Linter/ArkTS）和 `quality.devecoCompat`（API 兼容性 codeLocation），CLI 增加 `quallens check` / `quallens check compat`。
- 崩溃定位接入官方 `log --crash` / `log --stack`：`crash.collect` 在采集后写出 `crash-report.json`（故障线程帧 + 工程内文件/行号），并支持 `--path` 直接分析工程内 faultlog 或采样栈文件（CLI `quallens crash analyze`）；`device.capture` 增加真机 `ui screenrecord` 录屏证据，失败只记为缺口。

### 上架审核精准度与设备海报

- 上架审核新增 `AG-INFO-02:image-spec`：按 9:16 / 3:2 / 16:9 分组建模，校验每设备最低分辨率、单张 ≤5MB、3–10 张数量与重复内容；无法归类的比例单独报出。
- 新增视觉复核通道：模型声明图片能力时，最多 3 张截图随候选发送，检查个人信息、第三方元素、机型外观与宣传一致性；截图 Base64 不进入报告、证据或日志。
- 新增 `appgallery-notes.md` 提审备注草稿，覆盖访问方式、名称/主体差异、备案、单机声明、广告、生成式 AI 资质与隐私同意方式，只含占位符。
- 新增 `device.capture` 一键抓图工具与 IDE“一键抓取截图”：固定 devecocli 子命令重装启动、抓首屏（含权限弹窗）、按标注点击入口逐页截图，产物落在 `.quallens/captures/<id>`。
- 发布素材收敛为“设备宣传海报”：移除品牌 kit、比例海报与 `--preset`/`--ratios`，一页一张、按设备出图，新增 `--dark-shots`、上传清单与逐设备目录导出。
- 海报构图改为双机错位叠放（13.5% 横向重叠、12.5% 纵向错位、后机 0.835）、三枚径向光晕、机身圆角/挖孔/侧键/高光/投影与空气透视；手机竖版“上文案下双机”，平板/电脑“左文案右双机”。
- 海报新增可断言校验：文案与设备 bbox 不相交、对比度 ≥4.5:1、标题 ≤8 字/副标题 ≤20 字、画布尺寸与商店规格一致、SVG 无 NaN。
- 品牌色自动提取：优先 `color.json` 的 brand/primary/accent，其次应用图标平均色（8bit RGB/RGBA 非隔行 PNG）。
- PNG 栅格化下沉到 `core.rasterizeSvg`，IDE 导出与 CLI 共用；`assets.mjs`、`appgallery.mjs`、`toolchain.mjs`、`cli.mjs` 覆盖新契约。

### AI 运行时技能、知识检索与稳定性

- 修复并行只读工具在 `development-exposure` 上互相抢锁导致的 `RESOURCE_BUSY`；同进程按工程串行化并做有界重试。
- 模型流上限从 512KiB 提升到 2MiB；`MODEL_OUTPUT_LIMIT` 时切换“仅回答”兜底轮，错误携带工具名与字节数。
- 工具失败改为 `attempts`，只有权限拒绝等硬失败进入 `missing`；有有效回答时不再因可恢复工具失败显示 `incomplete`。
- 原生工具模式不再在 system prompt 重复工具目录，降低每轮输入 token；上下文窗口按模型 `contextTokens` 计算并在 70% 压缩。
- `knowledge.read` 同时接受 `kbdoc-...` 与 `kb-...`；普通聊天按输入自动检索内置知识库并注入有界参考上下文。
- 新增运行时技能目录与路由：15 个技能、`/skill <id>` 显式选择、触发词匹配、`skill.list`/`skill.read` 工具、`.quallens/agent/skills.json` 启用状态、CLI `skills list|mode|enable|disable`、Bridge `skills.list|apply`。
- Crash AI 对 schema/证据校验失败做最多 3 次有界重试；`pnpm test:all` 增加 `providers.mjs`、`model-stream.mjs`、`bridge.mjs`、`protocol-2.0.mjs`、`skills.mjs`。
- 设置页“记忆 → 运行时技能”新增管理面板：`auto/manual/off` 与逐技能启停，经 Bridge `skills.list|apply` 保存。
- 知识库改为 Agent 首次知识查询时懒加载（`LazyKnowledgeIndex`），普通聊天不再承担约 2.5s 的解压/索引成本。
- 新增 `ai-cases.json` 与 `ai-eval.mjs`：14 条技能路由/知识检索评测，纳入 `pnpm test:all`。
- 对话持久化增强：启动时自动恢复最近一次已归档 Agent 对话，继续携带历史上下文。
- 图片输入：支持 PNG/JPEG/WebP（单张≤3MiB、最多2张），DeepSeek/OpenAI/Anthropic 协议分别映射为 `image_url` 或 Anthropic image block；报告只保留图片元数据与哈希。

### HarmonyOS Skill 能力融合

- 新增 `arkts-contract` 扫描维度与规则来源元数据；Finding/SARIF 保留 skill 路径和章节，不在运行时读取外部 skill 目录。
- 静态规则扩展到 68 条，新增 ArkTS 语法契约、ForEach/LazyForEach/Repeat、List/Grid/WaterFlow 子组件约束、@Param 写入、组件复用、同步图片加载、watcher/HiTrace/生命周期和废弃属性检查。
- 新增 `crash collect` CLI/Agent 工具：固定 hdc 命令采集 faultlog、hilog、设备和构建信息，生成 `capture.json` 并进入复现分析；复现报告新增前置条件、步骤、置信度、采集来源和证据引用。
- Debug Kit 问题包新增 `context.json`（页面/导航栈、配置版本、最近操作、内存样本）；Debug 构建启用 `jsLeakWatcher`，API21+ 新增 `FaultLogExtensionAbility` 延迟故障接收。
- Crash 支持 Freeze 候选；模型可选输出责任域、缺失证据和验证建议；FD 分析提示 20000 句柄审查阈值。

### 设计审阅、对话式 UI 设计、发布素材与运行时设计证据

- 设置页移除工具页签，收敛为常规/模型/记忆/规则；运行环境诊断移至首页弹窗，构建模式与 Debug Kit 请求移至运行与调试，并压缩模型、记忆和规则页的冗余内容。
- 模型输出预算改为任务型：普通对话 4096、Agent 8192、UI 设计单页/自动 8192、整套 12288、设计审阅 8192，思考模式至少 32768；用户显式配置优先，并按已配置的上下文窗口裁剪；设置页、CLI 与 IDE 文档同步说明。
- 设计规范校验把页面模板默认状态计入 DS-STATES，单页入口页不再要求返回；避免模型省略可选字段时产生虚假缺口。
- 新增项目内置 HarmonyOS 设计系统 `packages/core/src/design-system`：统一语义色、字阶、间距、圆角、触控、断点、设备矩阵、页面模板、HDS 组件映射和 H7 检查；UI 设计与设计审阅共用，运行时不读取或引用外部 skill 规则文件。
- UI 设计支持多设备（手机/折叠/平板/电脑）与单页/整套页面；`/design` 输入为空时自动填入“产品/场景、目标用户、支持设备、页面描述、风格/主题、约束”模板，用户直接描述应用时由 Agent 规划页面。
- UI 设计产物新增 `ui-design-doc.html` 与完整 `ui-design.md` 项目说明文档；对话卡片新增说明文档预览与 Markdown 导出，HTML 预览支持设备/页面切换。
- 设计审阅新增沉浸材质与减弱动效线索检查，并把规则来源改为产品内置 `design-system/*`，不再输出外部 skill 路径。
- 输入区模型触发器改为去重短名称并限宽省略；弹层与提示保留完整模型名和真实模型 ID，设置页模型下拉同步使用统一投影。
- 设计审阅改为 `/design-preview` 与独立 `design-review` 任务：读取当前产品页面、组件、主题、颜色和设备声明，输出报告优先的 HTML/Markdown/JSON；移除设计表单、设计板、设计合同、handoff 和 ArkTS 提案。
- 设计审阅规则扩展到主题/对比度、Token 命名、字号底线、触控热区、无障碍名称/角色/图片/输入、焦点、硬编码文案、占位符、RTL、安全区、弹窗上下文、列表虚拟化和返回路径；每条规则关联 H7 基线、影响、整改建议和复检方法。
- 设计审阅将同一规则的多处发现收敛为问题组，报告新增优先整改、规则覆盖矩阵、问题分组证据和运行验证清单；IDE 结果页同步显示分组、优先级和复检项。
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
