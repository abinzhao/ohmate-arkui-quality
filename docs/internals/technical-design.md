# QualLens技术方案

适用版本：0.6.0。目标读者：产品维护者与贡献者。本文描述当前实现、必需补齐项及接口边界；需求定义见 [产品设计](product-design.md)，安装和操作统一见 [README](../../README.md)，交付安排见 [里程碑计划](milestones.md)，已取得证据见 [验收报告](acceptance-report.md)。文中的目标设计不等于已完成验收。

## 目标与能力边界

在本地完成“发现问题 → 采集现场 → 核对证据 → 定位原因 → 安排复验”，同时服务 IDE、终端和外部 Agent。确定性分析无需模型；模型只用于可选解释与工具编排，不拥有额外权限。

当前基础包括 AST/SDK 静态扫描、组件文档、JS/Native/Freeze 事实解析、规则匹配、离线资料、受控工具、Debug Kit 及重型分析。新增 `core/src/deep` 提供 SourceMap v3、同步等待链、FD 申请热点、Heap 强引用链及 hitrace 帧分析；算法回归和实际入口验证分别记入验收报告。

本期必需范围还包括 CAP-01～07、功耗与后台治理和完整用户路径。目标为 ArkUI 发现率≥80%、Crash Top1≥80%，使用两套独立评测集；HarmonyOS 6.0+ 发现率和定位率分别≥90%。未取得合格评测数据时不输出达标结论。

本期不提供跨文件自动修复；跨文件修复计划、完整影响图、语义 Diff、源码范围锁和修复失败恢复均排除。设计审阅、对话式 UI 设计、AppGallery/宣传海报生成进入本期；UI 预览与海报预览不替代真机、读屏、对比度、商店审核或实际发布。插件自身 UI 优化、安装恢复及既有 Kit 生产排除继续保留。

## 官方核心能力实现映射

### ArkUI 性能风险静态扫描

`executeTask('scan')` 使用真实 ETS AST 和工程 SDK 的 `ets/component/*.d.ts` 声明，输出 `arkts-contract`、`nesting`、`state-granularity`、`common-attributes`、`page-performance`、`component-spec` 六个基础维度，并新增 `concurrency` 与 `api-deprecation` 维度。静态风险目录覆盖 ArkTS 语法契约、嵌套深度与构建复杂度、状态自赋值/浅复制/扇出/渲染中写入、通用属性不支持、渲染控制、列表/滚动容器约束、组件复用、图片解码、动画布局与动画生命周期、定时器/Emitter 泄漏、Worker/TaskPool 线程边界、SDK 废弃 API 及 OHPM 依赖风险；规则数量以规则目录为准。

工程扫描的模块范围由 `packages/core/src/module-scope.ts` 统一解析：以根 `build-profile.json5` 的 `modules[].srcPath` 和真实 `module.json5.type` 为事实源，从当前产品 `entry` 沿本地 `file:` 依赖（支持 `parameterFile`/`@param:` 解引用）遍历 HAR，纳入模块根 `Index.ets`，并记录被排除模块与未解析依赖。默认 `product` 模式不扫描未进入当前产品链的 fixture、validation、测试或生成示例；官方 `products/features/common` 三层架构不依赖固定目录名。IDE、CLI/Agent 与 Hvigor 共用同一范围结果和 `moduleScopeHash`。

通用属性判断读取真实继承图：只有 SDK 明确声明该组件未继承 `CommonMethod` 时才报 `ARKUI-UNSUPPORTED-COMMON-ATTRIBUTE`；成员带 `@since` 时按工程 target API 报版本不满足。SDK 缺失、组件未解析或 DSL 被截断时返回 missing，不补造“不支持”结论。32vp、500ms 等阈值是内部人工审查阈值，不是 SDK 上限或实测延迟。

### 组件文档与示例

`executeTask('docs')` 默认扫描工程 `components`、`utils`（可由 `docsRoots` 配置），提取组件、函数和公开方法的签名、参数、事件/插槽角色、返回类型、装饰器、JSDoc 描述与版本条件。同一运行结果输出 `components.html`（自包含离线阅读页）、`components.md`、`components.json`（`quallens.component-docs/1.0`）及多页静态站 `site/`（`index.html`、`pages/`、`search-index.json`）；IDE 文档页、Hvigor 任务和导出物消费同一份内容。公共组件示例覆盖率单独统计并要求100%，非公共/不可生成项保留原因并不计入分母。

示例按独立 `@Entry`/`@Preview` 页面生成，组件直接渲染，方法只在按钮点击后调用。`quallensVerifyExamples` 将示例临时登记为页面并执行真实编译；只有编译日志点名的失败示例才标记 failed，未被点名的保持 unverified，无法安全生成参数或返回值的标记 unsupported 并保留原因。文档提取成功、示例生成成功、示例编译成功是三种独立状态。

### 设计审阅、UI 设计与发布素材

`executeTask('design-review')` 以当前产品入口为范围读取真实页面、组件、资源、主题和设备声明，输出 `quallens.design-review/1.0`、配色/主题分析、语义角色覆盖、设计发现和 HTML/Markdown/JSON 报告。受管产物写入 `.quallens/artifacts/design-review/<runId>`。审阅是确定性本地任务，不需要模型，也不生成设计板、handoff 或 ArkTS 提案。

`/design` 在 Agent 对话中进入 UI 设计模式。项目内置 HarmonyOS 设计系统（`core/src/design-system`）承载 Token、设备矩阵、页面模板、HDS 组件映射与 H7 检查，设计审阅和 UI 设计共用，不在运行时读取外部 skill 规则文件。模型只生成结构化 `UiDesignDocumentSpec`（或单页 `UiDesignSpec` 兼容），`ui-design.generate` 工具校验后调用 `core/src/ui-design/*` 固定渲染器生成多设备/多页面 HTML；模型不得直接输出 HTML/CSS。输入区提供“产品/场景、目标用户、支持设备、页面描述、风格/主题、约束”模板，用户直接描述应用时由 Agent 规划页面；信息不足时先追问。预览 HTML、说明文档 HTML、说明文档 Markdown 与规格 JSON 写入 `.quallens/artifacts/ui-design/<designId>`，对话结果保留版本、假设、预览和 HTML/MD 导出入口。

`executeTask('assets')` 生成 `quallens.poster-spec/2.0` 与按设备出图的宣传海报；默认先通过 `device.capture` 在真机/模拟器上抓图，CLI `assets poster` 在未提供 `--shots` 时自动走抓图，DSH 面板用 `quallens_device` capture 后把文件传给 `quallens_assets`。海报：手机 1080×1920、平板 1920×1280、PC 1920×1080，一页截图一张，深浅两套独立计数，每设备 3–10 页。构图采用双机错位叠放（13.5% 横向重叠、12.5% 纵向错位、后机 0.835）、三枚径向光晕、机身圆角/挖孔/侧键/高光/投影与空气透视；手机竖版“上文案下双机”，平板/电脑“左文案右双机”。文案区与设备簇按 bbox 断言不相交，对比度 ≥4.5:1，标题 ≤8 字、副标题 ≤20 字。品牌色优先取 `color.json` 的 brand/primary/accent，其次取应用图标平均色。工程内 PNG/JPEG Logo 经路径、格式、大小与图片头校验后嵌入每个 SVG/HTML 版本。截图、Logo、SVG、HTML、manifest 与 `upload-checklist.md` 写入 `.quallens/artifacts/assets/<runId>`，Bridge 只传产物引用与哈希，规格 JSON 和 manifest 不内联 Base64。PNG 栅格化下沉到 `core.rasterizeSvg`，CLI 与 IDE 共用：浏览器优先，macOS 回退 `sips`，Linux 回退 `rsvg-convert`/ImageMagick；缺少栅格器时保持 `incomplete`。`device.capture` 提供一键抓图：固定 devecocli 子命令重装启动、抓首屏（含权限弹窗）、按标注点击入口逐页截图，产物写入 `.quallens/captures/<id>`；不自动上传或发布。

### 应用内调试开关中心

Debug Kit 的 `Configuration` 负责串行事务、配置快照和恢复补偿：环境通过 `switchEnvironment` 切换；开关在注册时声明 `hot`、`restart` 或 `next-launch`，决定立即生效、重启生效或下次启动生效；`mock.enabled` 与 `mock.fallback` 由运行时默认注册。请求发起时冻结配置快照，配置变化后旧结果标记 stale；恢复默认和重新请求均走同一事务入口。

`entry` 示例应用注册 `test`/`staging`/`prod` 三套环境、`demo.banner`/`demo.label` 热开关和 `demo.limit` 下次启动开关，网络实验覆盖真实请求及成功、空、错误、超时 Mock。Debug Kit 面板提供“环境与配置”页和 Mock 区；生产构建通过构建期排除移除 Kit，运行时不提供重新启用入口。

Debug Kit 七项优化后的运行时契约：配置快照升级为 schemaVersion=2，新增环境级 `environmentOverrides`，解析顺序为 flag 默认值→环境注册值→环境覆盖→全局 overrides；环境 `editableKeys=[]` 表示只读，缺省表示不限制。面板扩展 `PanelExtensionRegistry` 支持声明式 section 和宿主 `WrappedBuilder` 自定义 UI，最多 16 个、3 秒超时、16KiB 输出。网络新增 `MockRuleEngine`：支持 interfaceId/method/URL 通配/query/body/header/maxHits，按 priority 排序，面板规则持久化到 `mocks.json`（≤256KiB），旧 scenario Mock 优先；所有进入 `Network.request` 的请求生效，ArkWeb 由宿主转发 `onInterceptRequest` 到 `WebDebug.intercept`，HAR 不全局 Hook 系统 HTTP。Web 新增 info/snapshot/cookies/storage/dom 只读能力与 `evaluate`（默认关闭、宿主开启、逐次确认、4KiB/16KiB 限制），宿主通过 `ingestPageEvent/ingestResource` 转发事件。组件检查快速 256 节点/12ms、完整 2000 节点/50ms，按需读取 `getInspectorInfo`，支持最多 4 个根节点；数据流只展示宿主登记映射。性能新增总 PSS/VSS/Native/图形/GC/系统内存等指标，按 API 门控并分级采样（PSS/GC 5 秒，重指标/图形/电池 30 秒），TaskPool 采样的墙钟耗时不作为主线程 5% 预算，内存压力只记录事件。面板详情统一使用 JSON 树形/格式化/原始三态，时间线与 Web 详情使用页内 Tab。

### 崩溃抓取、AI 根因与故障知识

Debug Kit 的 `SystemFaultCollector` 监听 HiAppEvent `APP_CRASH`，采集崩溃类型、时间、bundle、构建与会话标识；会话/构建/时间不匹配时只记录缺失，不推断关联。`SessionJournal` 持久化崩溃前事件，问题包导出只含 schema1 字段和脱敏内容，不在致命崩溃后依赖原进程继续写盘。

IDE/CLI 的 Crash 链路先解析日志事实和 Freeze/JsError/NativeCrash 分类，再用确定性规则匹配候选；配置模型时模型只能在候选和证据内选择 Top1，`top1Source` 区分规则与模型。报告输出日志事实、崩溃前时间线、知识候选、Top1/备选、修复建议和验证方法，缺失项不由模型补造。未显式选择模型时只运行规则；模型辅助使用本机用户级模型设置，批准绑定模型设置修订号。

故障知识库 schema 为 `quallens.fault-rules/1.0`，版本 1.2.0。当前共 144 条：54 条直接机制、30 条信号分类、2 条故障分类、35 条静态风险和 23 条人工定位；每条含触发条件（崩溃机制规则额外列出必要字段与排除限制）、根因、定位、修复、复现步骤、影响范围、代码或日志特征、适用版本、严重级别、参考来源和样例。复现步骤与影响范围只收录官方原文明确给出的内容，空数组表示官方未提供。Hvigor 任务 `quallensFaultRules` 导出 `.quallens/reports/fault-rules.json` 与同源 `fault-rules.md`；IDE、CLI、Agent 通过 `knowledge.rules` 读取同一目录 hash。工程根 `quallens.fault-rules.json` 可追加最多 100 条 `TEAM-*` 人工定位规则，不能覆盖内置规则。

`crash.analyze` 已输出结构化“复现报告”，固定包含环境、构建、会话、触发路径、预期、实际、证据、下一步八字段，并补充前置条件、步骤、置信度、采集来源、证据引用和缺失项；`reproduction` 与 `environment` 进入输入身份。CLI/Agent 新增 `crash collect`，使用固定 hdc 命令采集 faultlog、hilog、设备与构建信息，输出 `capture.json` 后再进入同一分析链路。Debug Kit 问题包新增 `context.json`，记录页面/导航栈、配置版本、最近操作和内存样本；Debug 构建可选启用 `jsLeakWatcher`，API21+ 可用 `FaultLogExtensionAbility` 延迟接收崩溃/冻屏事件。显式选择模型才运行复核，凭据不可用时保留规则结果；模型失败不得把规则备用项计为模型完成。剩余差距：知识库真实日志样例覆盖不足；API20 运行仍需按当前候选持续核验。上述差距在验收报告中逐项标记，不因实现存在而视为通过。

## 模块与依赖

| 模块 | 当前职责 |
|---|---|
| `adapters/deveco` | Kotlin / Swing 工作台、Document 快照、Inspection、宿主审批与 Undo |
| `packages/cli` | 命令参数、终端审批、共享 Runtime 装配 |
| `packages/dsh-plugin` | 可选 DeepSeek Harness 工具、Skill 与有界 CLI JSON 投影；不 import `@quallens/*` 内部包 |
| `packages/core-bridge` | IDE 与 Node 之间的本地 stdio 协议 |
| `packages/agent-runtime` | 会话、Provider、工具循环、审批、记忆、候选、事务与持久化 |
| `packages/core` | 确定性扫描、组件文档、故障事实、深度分析、知识、接入计划与评测；治理算法在同层扩展 |
| `packages/toolchain` | 工具发现、固定命令、进程管理、依赖安装与输出解析 |
| `packages/contracts` | schema、输入身份、事件、任务和工具契约 |
| `packages/hvigor-plugin` | 质量任务、接入恢复、Debug Kit 排除与发布门禁 |
| `packages/QualLensDebugKit` | Debug HAR 与唯一 HarmonyOS 消费/验证工程 |

依赖方向为 IDE / CLI → Bridge 或 Runtime → Core / Toolchain → Contracts。Core 不直接修改用户源码，不依赖宿主；Runtime 不反向依赖 CLI / Bridge。`pnpm check` 检查类型、依赖图和仓库约束。

运行时依赖保留 AJV（schema）与 JSON5（工程配置）；构建依赖保留 esbuild、TypeScript 与 Memlab 离线分析模块。解析器来自实际 SDK，不内置另一份 ArkTS 工具链。依赖及版本以包清单和锁文件为准。

## 执行与证据

IDE 在安全读锁内获取 Document 快照，后台调用 Bridge；Inspection 只消费身份匹配的缓存。请求绑定工程、源码 hash、Document 版本、SDK / 工具和配置世代，旧结果不能覆盖新任务。

任务状态为 queued、running、completed、incomplete、failed、cancelled；连接状态独立。每工程一个 Agent，最多4个分析 Worker。Agent 自动执行最多10轮/180秒，审批等待单独计时。取消、超时和关闭终止本次进程组，状态不明时保留锁及恢复记录。

原生工具结果通过ReportArchive保存终态、标题、摘要与Runtime响应，沿用工程身份、内容hash、原子写入和100份限额。恢复任务带只读归档标志，不恢复进程、请求、审批或质量缓存；损坏/错配记录不加载。页面查询随所有导航入口取消，后台分析任务的生命周期独立。

证据区分现场事实、规则候选、参考资料和模型意见。日志原行、来源 hash 与适用版本必须可追溯；当前源码与故障帧的显式关联，不证明源码属于故障构建。缺少解析器、上下文、构建身份或跨文件证据时返回不完整。

工程扫描在读取模块清单时解析 `extensionAbilities` 中 `type=form` 的扩展与 `$profile` 指向的 `form_config.json`，并从 `AppScope/app.json5` 的 `bundleType` 识别元服务，结果归入 `component-spec` 维度。仅核对声明与配置结构；刷新、尺寸适配、预览、真机渲染与免安装分发仍列为未验证。

## 修改、工具与授权

MVP 默认只提供人工处置与验证建议。对`fixCapability=safe-local`的确定性规则，Core返回带revision/contentHash/`expectedText`的`fixPlan`；IDE通过`QualLensQuickFixAction`（IntentionAction）和Inspection的`LocalQuickFix`提供预览，`QuickFixService`在`WriteCommandAction`中按倒序应用编辑并保留全局Undo，撤销前要求当前文本仍等于应用结果，执行/撤销后自动重跑并核对同规则发现数。写入只限当前文件；过期、重叠或原文变化拒绝，不产生部分修改。跨文件修复、语义Diff和自动提交仍不提供；旧数据字段只保留兼容读取。工程接入按事务记录修改、备份及恢复状态；不静默保存用户草稿，也不覆盖冲突内容。

工具使用登记 schema、固定参数与能力探测，不开放任意 Shell。批准绑定工程、目标、参数、配置世代、工具版本和可执行文件 hash；任何变化使旧批准失效。模型回答不授予权限。

外部确定性调用复用 ApplicationTools/ToolRegistry/ProjectRuntime；显式日志标为 caller-supplied，不能冒充设备采集。非交互副作用返回 requiresApproval，不提供自批参数。

受管诊断依赖按安装时解析的官方归档与完整收据安装到用户 QualLens 目录：互斥锁 → 暂存 → 校验 → 自检 → 原子切换。失败或取消保留旧版本，不改全局工具链。Windows 进程执行尚未开放。

## 知识与重型分析

内置知识由仓库内压缩源快照和官方快照生成，保留路径、原文 hash、来源 URL 和版本边界。正文按 hash 去重，检索使用构建期分块倒排索引及有界正文缓存；损坏返回错误，不伪装成无结果。发行知识压缩上限24 MiB、展开上限100 MiB。

普通构建不访问外部资料目录。非法 UTF-8 原件保留原字节 hash；替换解码正文带警告，不参与结构化问题生成。已用于开发的资料、fixture 和曝光记录不能作为独立验收样本。

重型分析使用固定上游原件、Memlab 离线依赖、按需发现的 Python / SDK LLVM。执行前复制工程内明确选择的输入，结束前复核输入及工具 hash；结果发布到 `.quallens/analysis/`，包含收据及报告身份。输入、输出、时限和存储均有界，取消后不发布完成报告。

Heap 聚类和增长仅为候选；同名对象聚合的 Native 栈不能等同唯一申请栈。未知符号、缺少映射或部分解码失败保持不完整。有效设备 Rawheap 和跨平台行为仍待验收。

### 内置深度分析

`executeTask('deep', payload)` 是共同入口；`deep.*` 工具由 Runtime 注册，CLI 的 `quallens deep` 和 IDE 的工具请求共享实现。IDE/CLI 使用 `AnalysisPool` 执行 CPU 工作，取消后终止 Worker。Core 不启动外部进程。

| 分析器 | 实现与证据边界 |
|---|---|
| `deep/sourcemap.ts` | 解码 v3 VLQ、Ark规范化路径与行列，未映射区间不继承前项；路径有歧义不选择；按名称缓存中的范围恢复方法 |
| `deep/freeze.ts` | 同次转储Binder/显式持锁注释等待链；完整采样栈与递归去重热点，分离提交栈；FFRT任务、队列及带时效的系统资源 |
| `deep/fd.ts` | 存量/目录、按表头解析专项资源及持有/申请PID，dmabuf按magic聚合；同进程申请热点、待还原偏移及净增长；Top缺项保持未知 |
| `deep/heap.ts` | 校验节点/边布局和边语义，跳过弱边，搜索最短根强引用链；按类比较自身字节，单列Ark native_size及引用来源 |
| `deep/trace.ts` | 读取hitrace/atrace文本B/E、S/F、C与print标记；互斥阶段和异步墙钟分列；时间倒退、无效嵌套及未闭合帧不计完整帧 |

符号身份清单为 `quallens.symbols/1`：`fault` 和 `symbols` 分别包含 bundleName、versionName、versionCode、module、product、mode、buildId；`logHash`、`mapHash`、可选 `nameCacheHash` 绑定文件。全部字段匹配后才表示“清单一致”；这是调用方归档声明核对，不是签发者认证。faultlogger 的 `Fingerprint` 不作为应用构建 ID。缺少清单时仍可给出未核对的候选位置。

`deep/input.ts` 只读取显式选择的工程内普通文件，拒绝路径穿越、符号链接和敏感路径；最多8份、总256MiB，文本按任务设置更小上限。读取有界，分析后重新核对字节哈希，原件变化即失败。结果包含结构化摘要、表格、详情和Markdown；引用源文件不被修改。

`deep/comparison.ts`核对FD/Heap/Trace的`quallens.capture-comparison/1`清单，字段与操作见[CLI 使用指南](../user/cli.md)。比较绑定当前/基线原件hash、设备类型、系统、场景、采集配置和时长，以及各任务的刷新率/GC条件/进程会话。缺失清单或条件不同保持不完整，错配原件直接拒绝；仅验证声明一致性，不认证设备或证明回归原因。

完整定位链仍需真实现场复核。持锁注释适配器只接受`waiting to lock <0x...> held by thread N`这一显式格式，不承诺所有设备均输出该字段；不从同SO推断所有者，不把FFRT worker状态自动连为等待边。FD未符号化模块偏移需经现有Native工具核对BuildID后还原；Native对象地址关联、有效Rawheap及系统能耗现场不能由开发fixture代替。

### 质量治理设计

治理分析位于`packages/core/src/governance`：`analyzeGovernance`消费有身份的快照，`govern`读取真实模块范围、显式报告并在分析后重核输入。Runtime登记十四项`govern.*`只读工具，CLI与IDE通过同一AnalysisPool运行；IDE消费相同QualityRun。每一维度独立返回发现、覆盖、缺证据与结果；任务完成不等于项目质量通过。

| 能力 | 输入 | 输出与实现出口 |
|---|---|---|
| CAP-01 | 变更文件、AST导入/导出、本地模块声明 | 有依据的影响范围、未解析边和最小回归建议；仅静态关系，不构建完整影响图 |
| CAP-02 | 测试AST、真实执行/覆盖率报告 | 断言与空用例风险、覆盖缺口、候选场景、执行状态；未执行不能计通过 |
| CAP-03 | 模块权限、SDK声明、API调用、授权/披露记录 | 权限关系及声明/用途/调用差异；静态链与真实授权记录分开 |
| CAP-04 | Hvigor阶段报告、HAP/HSP及基线 | 构建阶段耗时、包内文件分类、大文件/重复归因与同条件差异 |
| CAP-05 | 包清单、锁文件、SDK API | 依赖清单、SBOM、版本漂移/循环/废弃与兼容线索 |
| CAP-06 | 组件AST、资源及体验记录 | 无障碍/本地化发现与体验矩阵；静态结论不代替读屏/焦点验证 |
| CAP-07 | 申请/释放调用、Heap/FD/现场记录 | 生命周期配对风险、RDB ResultSet close 配对、动态持有链、同场景复验建议 |
| POWER | 后台调用、系统事件、Trace与场景身份 | 后台资源活动、功耗/负载事实与基线对比；无系统能耗数据不换算耗电量 |
| RELEASE | 模块 `build-profile.json5`、`obfuscation-rules.txt`、`consumer-rules.txt`、源码动态导入/路由/JSON 线索 | 混淆开关、关键 keep 开关、文件名/属性/导出混淆风险、HAR/HSP consumer rules 缺口；不修改构建配置，不证明混淆强度 |
| MULTIDEVICE | 断点/窗口尺寸/避让区/方向 API、`GridRow` 等适配线索、模块 `deviceTypes` | 硬编码断点、沉浸式避让缺口、固定方向与 phone-only 声明候选；静态结果不替代设备矩阵 |
| APP-CONFIG | `AppScope/app.json5`、模块 `module.json5`、`element/string.json`、源码入口 | bundleName/版本/图标/模块类型/deviceTypes/mainElement/srcEntry/权限 reason 与 `$string:` 引用缺口；不替代安装与上架审核 |
| MIGRATION | 源码 AST 中的 V1/V2 装饰器、AppStorage 等应用级状态、ForEach/LazyForEach | 文件级迁移清单、V1→V2 映射建议、混用提示；不自动改装饰器 |
| ARCHITECTURE | 相对导入图、页面/组件/ViewModel/Model 路径、build/@Builder 调用 | 分层清单、跨层导入、导入环、渲染期 IO 候选；路径推断不替代职责评审 |
| WEB-SECURITY | ArkWeb 组件与控制器调用、JSBridge 注册、明文 URL、mixedMode、调试开关 | 配置候选与整改建议；不证明漏洞可利用性，不覆盖 TLS/CORS/H5 自身漏洞 |

复用`QualityReader`的有界工程读取、真实ETS解析器和`readZipEntries`校验。当前变更由调用者明确指定，自动读取Git变更仍需宿主固定命令适配；Core不拼接Shell。权限来自当前SDK的`PermissionDefinitions.json`并记录哈希；入口调用只能建立能力线索，不证明已访问个人数据或实际发生权限错误。

`quallens test run` 通过固定 `hvigorw test`/`onDeviceTest` 执行模块测试，解析模块 `.test/default` 下的 `test_result.txt` 与 `coverageReport.json`，生成 `quallens.tests/1` 报告；执行需要真实 TTY 批准，结果格式未知或缺少覆盖率时保持不完整。

测试、构建、披露、资源和功耗的导入合同见[CLI 使用指南](../user/cli.md)。测试结果绑定全部待验ETS/TS输入，覆盖率保留语句/分支位置，变更通过静态导入关联测试；JUnit XML可由清单引用，重复记录、实体声明、截断与数量不符直接拒绝。Hvigor 2.0阶段保留原始状态，将纳秒换算毫秒，不补造未结束耗时；HAP重复以实际内容哈希识别。

SDK API治理沿当前Kit导出与命名空间解析直接调用，以真实声明的`since/deprecated/useinstead`、行号及哈希为依据，重载按参数数量保守合并；与`compatibleApi`比较，不把目标API当成最低系统保证。SDK原件分析后重核，身份进入输入哈希。实例类型、泛型及控制流保护仍由编译诊断核对。

`StaticFlow`按调用点传播本地/相对导入函数的参数、返回值和常量别名，来源携带文件、行列及调用路径。隐私连接定位结果、对象/数组和JSON序列化至HTTP/文件写入；ETS资源通过同一追踪器识别辅助函数释放位置。每次分析对赋值及成员修改建立索引，已识别的修改、遮蔽不沿用旧来源；递归、16层调用或50000步上限停止展开并报告缺口。该分析不执行代码、不证明控制流或对象字段精度，异步回调、动态分派、跨调用对象副作用仍需复核。

资源清单`quallens.resources/2`引用hash绑定的事件原件。`captureHash`绑定会话、应用PID、时间和场景；源码hash与精确行列分别验证；`allocationId`区分同一`resourceId`复用后的不同申请。输出事件指针和申请/释放位置匹配结果，区分已释放、仍持有与未观测释放；原件变更、旧源码、乱序和同时复用均拒绝。事件由外部采集方提供，当前不自动插桩，hash不认证采集者。数量差值或缺少事件均不能代替Heap/FD持有链及GC条件。

ETS原有字段配对区分对象与词法变量；配对只是候选释放位置。Native源码增加NAPI同块/同环境/同句柄配对，覆盖旧句柄单独报告，一次删除不计给多次创建。Native结果不证明宏展开、线程安全或动态泄漏。

功耗清单可绑定应用PID、原始Trace哈希和单调时钟/墙钟锚点，只关联采集窗口内的帧和计数点。缺时钟、帧截断或模拟器证据保持不完整，重叠不证明因果。包体签名/生产排除、真实授权/读屏、跨函数候选的运行持有验证、功耗同条件实测以及IDE完整交互仍独立核验。治理不新增策略化发布门禁，也不改写用户业务源码。

## 数据与界面

| 位置 | 内容 |
|---|---|
| `~/.agents/AGENTS.md` | 跨工程个人风格（canonical）；可同步到 Codex/Claude/Cursor/Copilot |
| `<project>/AGENTS.md` | 项目团队法则；支持 `AGENTS.override.md` 与嵌套 `AGENTS.md` |
| `.quallens/agent/config.json` | 带 revision 的工程配置、记忆开关与规则 |
| `.quallens/agent/memory/project.md` | 项目知识、自动提取、审计与撤销 |
| `.quallens/agent/threads/` | 有序事件、checkpoint、intent/result 和观察 |
| `.quallens/agent/development-exposure.json` | 独立评测排重所需曝光 hash |
| `.quallens/runs/` | 质量报告与工具终态历史，不直接恢复为当前门禁缓存 |
| `.quallens/analysis/` | 重型分析结果、输入/工具 hash 和收据 |

API Key 在工程之外通过 scrypt 派生密钥和 AES-256-GCM 加密；原生端用 RSA-OAEP 封装临时 AES 密钥，Core 校验一次性挑战、操作和地址。明文不进入项目配置、普通 Bridge 请求或历史；隐藏思维链不持久化。派生会话摘要原子保存，原输入和证据仍保留在任务记录中。默认无模型，启用远端模型时发送脱敏上下文。记忆默认开启：全局个人风格写入 `~/.agents/AGENTS.md`，项目团队法则来自 `AGENTS.md`/嵌套覆盖/项目规则，项目知识写入 `.quallens/agent/memory/project.md`；任务完成后由当前模型静默提取项目知识，写入 auto 区并默认注入，保留审计与撤销，没有模型时跳过。标准预算 32 KiB（团队法则 12 + 个人风格 4 + 项目知识 12 + 经验 2 + 候选 2），紧凑 16 KiB，最小 8 KiB；来源变化、隐私内容或未确认候选不注入，均不改变确定性扫描结论。

IDE 使用宿主组件、语义颜色与统一图标，固定输入区，窄窗口使用历史抽屉。状态明确区分成功、不完整、失败、取消及恢复。Debug Kit 使用 ArkUI V2 / HDS，最低 API20、目标 API26；界面验证分别覆盖几何、实际宿主操作与设备行为。

IDE保持Factory装配、Controller编排、Panel展示的边界。首页提供七个任务（设计审阅、UI设计与上架审核等），发布素材从上架审核结果进入；深度诊断与质量治理从更多菜单进入；设置只保留常规/模型/记忆/规则四个页签；运行环境诊断从首页进入。设计审阅使用 `design-review` 任务类型复用 TaskSpec/TaskReport；UI 设计复用 Agent 对话和 `ui-design.generate` 工具，不新增顶层任务类型；素材使用 `assets` 任务类型。审核以独立 appgallery 任务复用 TaskSpec/TaskReport，Core 使用49项来源目录作为规则资料，以真实源码/配置/材料触发检查并派生对应人工核验，不预置全目录缺口。`analysisBasis=project-evidence`，新增 `results.compliant/nonCompliant/missing` 与确定性标记，保留原有 checks/findings/missing；未触发维度 skipped，覆盖分母为已触发项。Runtime/CLI共享工具，Hvigor默认关闭且仅静态阻断。审核四类导出复用Core渲染并重验材料/源码/SDK输入身份，历史报告不补造符合判定。原生结果使用分类与搜索、条件筛选、分批列表和内联说明/建议/证据，输入限制与覆盖折叠。`RuntimeReport`在后台生成结构化摘要和分段阅读内容，技术详情保留有界协议原文，工具结果与质量缓存隔离。

普通文字按ComposerDraft合并意图进入Agent；仅绑定候选有文件语义。ProviderConfig编码由配置保存与发送共用，模型选择串行保存并冻结完整revision。ProjectRuntime在prepareInput、资源锁、journal/checkpoint完成后发turn-accepted；IDE同会话且草稿版本相同才清理，CLI输出相同事件。会话指针与页面分离，历史按完整轮次裁剪，仅纳入已消费补充。普通对话不预先复制全部未保存源码；工程事实继续通过登记工具及证据核验。

窄窗任务名和字段说明可换行，文件选择按钮与输入位于同一行，主按钮保留简短动作；下拉框省略时提供完整名称提示。布局验收使用实际浮动DevEco窗口，覆盖首页、设置四个Tab及其余阅读页的260/460/920px、100/125/150%字号与已安装浅/深/高对比主题。该矩阵验证显示和操作边界，不代替物理输入、读屏或对比度测量。

规则页读取并保存全局默认规则开关、规则长度与工程规则，ProjectMemory 统一合并项目 `AGENTS.md`、嵌套 `AGENTS.md`、项目规则、全局 `~/.agents/AGENTS.md`、产品默认指导、项目知识与经验，并在原生工具和 JSON 模型的 system 消息中提供团队法则/个人风格；参考记忆保留 user 数据语义。团队法则预算 12 KiB、个人风格 4 KiB，rulesUsage 记录实际字节及截断；项目知识 12 KiB、经验 2 KiB、候选 2 KiB，合计标准 32 KiB。ProjectMemory 按当前问题/显式文件计算本地词项相关性，读取项目记忆文件及 `.quallens/agent/knowledge` 报告经验；经验 schema2 绑定工程 scope、输入和来源 hash，源码变化停止注入，按报告去重，最多匹配 6 份/2 KiB。候选匹配名称/触发/来源文件，超预算整块排除。MemorySnapshot 包含 queryHash、全局/项目来源、选择与预算，并进入本轮输入身份；不改变扫描结论或授予权限。设置展示全局/项目记忆预览，对话展示当次实际采用。原生配置与 probe 完成回调绑定发起时 ModalityState，避免模态保存互相等待；对话输入身份及缺口移入展开区域。物理输入法与读屏另验。

已识别的收敛项包括固定绿色知识状态、字号/间距未缩放、遮罩/按钮硬编码颜色、重复输入提示、历史选中态不明显、原始JSON输出及工具ID下拉框。每次改造都在隔离DevEco中核对可见状态与真实Bridge结果，再执行窄窗、主题、大字号和取消回归。

## 构建、分发与瘦身

采用**不改变资源身份的打包去重**。IDE 仅在 JAR 内保留 Core；运行时仍由 `BundledCore` 校验并释放到缓存，修复损坏文件。移除 ZIP 外层重复 `core/`，不改变 JAR 资源名或缓存协议。

最终发行目录默认只包含三类产品：IDE 插件 ZIP、CLI 本地 npm TGZ、Debug Kit HAR；`pnpm build:dsh` 另生成可选 `dist/dsh/quallens-dsh-plugin-<version>.tgz`，不并入默认三件套校验清单。CLI `bin` 注册 `quallens`，无在线运行依赖、无安装生命周期脚本，包含完整 `runtime/` 和原始 manifest。Hvigor / Debug Kit 接入资源由 IDE 插件在工程接入流程中导出；完整离线包为可选补充；Agent 接入和接入 ZIP 不再作为默认发行物。

所有渠道共用11份 Core 资源及 manifest，逐文件校验 hash、版本和 HAR 身份。CLI 压缩格式由 ZIP 改为 TGZ，但运行资源集合不变；已有受管安装、IDE 导出和离线包格式不变。标准包不分发 Node、DevEco CLI、SDK；完整离线包是可选产物。在线安装和离线包默认使用同一份已验证稳定版本和依赖归档清单；显式版本由官方 npm 解析准确版本，实际版本、选择方式、来源和哈希写入 receipt。

清理只处理可再生缓存和生成产物。`pnpm clean --keep-dist` 保留发行文件、依赖、源码、知识、会话和正式文档；下一次源码运行需重新构建。根目录永久保留 README、本文、里程碑计划、产品设计、验收报告及 AGENTS，未提交时也不能被清理。FAQ 与故障排查位于用户文档；IDE、CLI、Debug Kit 与可选 DSH 插件的最终用户文档位于 `docs/user/`，由[文档索引](../README.md)统一链接；运行与构建不依赖工作区外产品分析目录。

未选择裁剪知识、移除平台原件、替换 Memlab 或合并业务模块：这些变化会影响离线覆盖、兼容边界或回归范围，应以独立需求和证据评估。Git 历史与当前依赖不属于本次可删除内容。

## 验证与后续扩展

验证层次：类型与依赖边界 → 纯逻辑与进程/文件故障注入 → 发行包真实安装、搬移与资源校验 → JVM 资源加载/桥接 → 唯一消费工程构建 → 宿主与设备 → 独立样本验收。测试命令集中在[快速开始](../quickstart.md)与[贡献指南](../../CONTRIBUTING.md)；DSH 投影与 CLI 边界由 `pnpm test:dsh` 覆盖。

深度诊断与治理都是本期必需项，按算法正反例、共同入口、真实工程、实际宿主、真实设备分层验收。SourceMap使用真实编译映射做位置回归；Trace使用实际采集文件做格式回归；二者都不能充当独立准确率证明。

评测使用冻结名单决定分母，规则/位置一对一匹配，失败、拒答、超时和缺失结果计入分母。ArkUI与Crash名单分离；HarmonyOS6.0+按API、故障类型与治理场景分层，发现和定位分别计算。真值冻结必须先于计分运行；开发曝光记录、知识URL/hash和上下文重叠均阻断资格。用正式集调参后，必须更换独立集，不能继续沿用“未暴露”声明。

`--self-review`在冻结真值不变的前提下生成`developer-self-review`套件：允许实现开发者作为复核人并记录`developer-review.json`，但审计结果固定`independent=false`、`officialEligible=false`，指标通过时状态为`passed-self-review`；它只关闭内部自审闭环，不能替代官方非实现作者复核。API20矩阵位于`validation/acceptance/api20/`，用多类ArkTS/ArkUI写法和崩溃日志验证解析、扫描、版本声明与场景覆盖；测试明确不启动API20设备，设备运行证据仍单独验收。

`evaluation.ts`提供三名单套件及冻结分层协议。发现按问题实例匹配机制/API，定位按阳性案例的全部真值位置匹配，源码使用UTF-16区间、帧/资源使用精确身份。`evaluate.mjs`校验原始QualityRun文件hash后提取扫描与Crash预测；异构Harmony报告采用绑定原件hash、JSON Pointer与证据ID的独立盲审提取，程序不能代替语义复核。无合格数据输出未验收，单一混合名单不能给出双80%。数据格式和命令集中于README。

Crash使用`top1Source`区分规则与模型首选，`rule-first/1`进入输入身份。无模型且规则所需现场证据完整时，可完成直接机制/故障类别分析；请求模型后失败、输出无效、拒答或取消仍保留相应状态，不能将备用规则候选升格为完成。关联上下文缺失单列，完成不证明业务根因。

`validation/release-evidence.mjs` 产出静态包检查和体积证据，不写入设备行为通过。暂时没有同配置基线时，使用 `--static-only`，只生成 `artifact-audit.json`。体积基线须与候选使用同源码、Release 配置和工具链，并禁用 Kit，不能用 Debug 包替代。证据绑定候选 `contentHash`、`policyIdentity` 和证据文件哈希。

设备行为需要另交实际运行回执。门禁清单的 `behavior.receiptFile` 必须列在 `behavior.evidenceFiles` 中并通过文件哈希校验。从 0.8.8 起，新生产构建需要 `quallens.release-behavior/2.0`，标明 `method: device-runtime`、`deviceRun: true`、相同的 `candidateContentHash`、`policyIdentity`、`measuredAt` 和五项检查结果。历史 1.0 形状只能回读。静态检查不能解除行为门禁。`.quallens/release-evidence/` 不进入 Git。

`observationFile` 指向同一清单内已验哈希的 `quallens.process-observation/1` JSON：字段 `deviceKind=physical`、`api`、`deviceHash`（脱敏）、`systemBuild`、`observer`、`procedureHash` 标识一次同机同方法比较。`positive` 是可检出的 Debug 正对照，`release` 是被验策略；每组都有 `contentHash`、`policyIdentity`、至少两次独立启动的 `rounds`。每轮用独立的 `launchId`、`traceFile`，四个观察区间 `cold/background/resume/event` 各记录 `listener/preferencesOpen/preferencesRead/collection` 的非负整数计数。每轮正对照四类均须实际检出，生产组均为零；原始 trace 须单列在同一份 evidenceFiles 并通过摘要校验。采集窗口中断、无法区分打开与读取、不能观测目标进程时不出回执。独立核验方应回到 trace 原件复查计数，文件结构本身不能证明真机试验确实发生。

行为和体积清单名为 `<contentHash>.<policyIdentity>.json`，因此字节相同的 off、auto 可以同时存放；历史单哈希文件仅在策略也匹配时回读。每个 `traceFile` 是单轮 `quallens.process-trace/1` JSON，包含同一组设备、系统、采集器、流程与包身份字段，以及 `launchId`、`subject`（debug 或 release）、`kitEnabled` 和有序 `events`。每条事件只含 `phase` 和 `kind`；四阶段顺序固定，各自以 `begin`、`end` 标记完整采样窗口，之间每次观察到一次调用就记一个对应类型的事件。门禁从实际事件计数并逐项对比汇总；不接受只写了文件名、单个非空附件、缺阶段或计数冲突。每轮最多 100,000 个事件，所有轮轨迹总计不超过 32 MiB。没有合格真实采集器时不生成模拟轨迹作为验收。

已有缺陷修复优先建立失败证据：原生桥接缺环境变量时应输出明确前提；验证资源构建需避免并行删除共享`build/node`；带参数的专项命令统一使用`pnpm run test`。无签名、无设备或缺生产行为/体积证据属于环境/验收前提，不能关闭检查制造通过。
