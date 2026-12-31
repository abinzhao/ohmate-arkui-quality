# QualLens 开发协作基线

## 长期产品核心（官方课题 4）

QualLens 的四项核心能力固定，适用于所有迭代、发行和验收：

1. **ArkUI 性能风险静态扫描**：发现性能与规范风险，给出源码位置、适用条件和验证方法。
2. **组件文档与示例生成**：从公共组件和方法生成文档及调用示例，以实际编译核验示例。
3. **应用内测试开关中心**：通过 Debug Kit 提供环境切换、测试开关、Mock 和完整可操作的 Demo。
4. **崩溃信息抓取与 AI 根因分析**：采集崩溃上下文并形成复现报告，提供证据约束的根因分析；基础采集和规则诊断离线可用，远端 AI 默认关闭、显式启用。

- 新需求、架构调整和版本计划须标明所属核心、独立用户场景或共用基础。四项核心及其可验收路径享有优先保障；设计审阅、UI 设计、发布素材、上架预检、治理、深度诊断、知识库、模型和宿主适配也要按独立用户价值排期，纳入适用的回归，不以阻塞核心为立项前提。
- HarmonyOS 6.0.0（API20）及以上是四项共用兼容底线。每个候选按[课题 4 验收口径](docs/acceptance/TOPIC-4.md)核对四项和 API20 实际运行证据，保留未验证及不适用范围；API26 构建或旧版本证据不能替代本候选运行。
- 官方下限为 ArkUI 性能问题发现率 ≥80%、崩溃业务根因正确率 ≥80%、故障模式知识 ≥50 条，以及文档示例真实编译无问题、测试开关正常且提供完整 Demo。项目内控目标为前两项各 ≥90%、去重后直接故障机制 ≥60 条。官方标准、内控目标和当前实测须分别陈列；模式命中、已知样本回归及门禁名称不得当作业务根因或真实发现率的达标证据。

## 版本迭代要求

- 每版计划与复盘都覆盖五个方向：**能力增强、功能优化、功能完善、用户体验、鸿蒙生态更新**。每个方向明确工作项、优先级、可观察的验收结果与证据；范围有取舍时记录原因和后续落点。辅助能力安排实际改进，未改动的相关路径按影响回归。
- 每版启动及候选冻结前核对 HarmonyOS / ArkUI / ArkTS / Kits、DevEco Studio / CLI / Hvigor / SDK 与 AppGallery 官方变化；迭代期间有相关重大变更及时复核。记录核对日期、来源、适用版本、影响和处理结果，区分已同步资料、已实现、已验证和暂不接入。
- 官方更新按“来源核对 → 对照目标 SDK/命令契约 → 更新仓内快照、规则、示例或兼容说明 → 分版本验证”推进。离线运行、快照可追溯和 API20 兼容底线保持不变；新能力按实际探测和可回退策略接入。

## 工程身份与结构

- 本仓库是 QualLens IDE 产品的 Git Monorepo，根目录不是 HarmonyOS APP/HAR 工程，不创建伪工程标记。
- 插件 ID 为 `io.quallens.arkui.quality`，版本由根 `package.json` 和 Gradle 配置共同核对。
- `adapters/deveco` 是 Kotlin 原生 IntelliJ 插件，编译依赖真实 DevEco 261 SDK，不分发平台 JAR；编译目标 JVM21。
- `packages/contracts` 定义协议 schema、任务状态、文本范围、输入身份，以及跨 IDE/CLI/HAR 的 TaskSpec 与 TaskReport 投影。
- `packages/core` 提供确定性分析，不反向依赖 adapter、Bridge、Hvigor 或运行时，不直接修改用户源码。
- `packages/core-bridge` 提供本地 Node stdio 协议和进程入口；stdout 仅协议，stderr 限量脱敏。
- `packages/agent-runtime` 提供模型传输、共享配置、工程级会话、Agent 循环、工具/授权、观察产物和持久日志；Bridge 2.1 使用输入身份、单调事件序号与独立流式增量，2.0 客户端显式拒绝。Agent 在工程 Runtime 执行，CPU 分析由最多4个 Worker 执行，连接关闭释放 Runtime 附属资源。
- `packages/toolchain` 提供工具链发现、逐能力帮助探测、固定官方命令和有界进程执行；只依赖 Contracts，不依赖 Runtime/Core。原生仅保留启动 Bridge 所需的最小 Node 引导，完整工具发现及构建由 Runtime 共享用例执行。
- `packages/cli` 提供命令解析、终端交互和共享Runtime装配；知识、扫描、日志与工具链操作复用已有用例，不增加通用Shell。CLI构建与离线接入说明由发行流程组装。
- `packages/dsh-plugin` 是可选 DeepSeek Harness 组合包，只通过 `quallens` CLI 的 JSON 边界暴露 `quallens_status`、`quallens_scan`、`quallens_diagnose`、`quallens_govern`、`quallens_deep`、`quallens_query`、`quallens_design_review`、`quallens_design_evidence`、`quallens_preflight`、`quallens_skill_preflight`、`quallens_fault_preflight`、`quallens_task`、`quallens_appgallery`、`quallens_assets`、`quallens_device`、`quallens_heavy`、`quallens_check` 与 `quallens-harmonyos` Skill；不 import `@quallens/*` 内部包，不修改用户源码，不包装 `fix/init/build/sync` 等 TTY 写操作。`quallens_task` 只对当前工程由 DSH 启动的只读分析调用提供进度与按 taskId 取消，不终止任意进程、不绕过审批、不回滚已发生副作用。设备启停与日志/崩溃采集必须同时经过 `ctx.approval` 与真实 PTY（`ctx.subprocess.spawnTerminal`），缺少任一能力时失败关闭。浏览器端（`src/client`，esbuild 打包为 `lib/client.js`）只做展示与指令派发：工具卡片和右侧栏 `quallens.dashboard` 面板都读会话内已产出的结果，状态和扫描可经宿主命令与当前 Agent 的工具管线运行，其它按钮交给会话模型；不得自行执行 CLI、不得绕过审批；文案必须同时注册 `zh`/`en` 两套字典并跟随 DSH 语言。`tsconfig.json` 将浏览器目录与Node检查分开；`packages/dsh-plugin/tsconfig.client.json` 使用编译期React类型覆盖全部客户端TS/TSX，并由`pnpm check`执行。改动后必须跑`pnpm test:dsh`并在DSH Desktop实机确认。
- `packages/hvigor-plugin` 提供质量任务、构建门禁、缓存、生产排除、接入与恢复。
- `packages/QualLensDebugKit` 是仓库内唯一的 HarmonyOS 集成验证工程，target API26、compatible API20；包含 `debugkit` HAR、`entry` HAP 消费模块和 `debugkit` Instrument Test。IDE、Hvigor、Debug HAR 的持久验证代码均在该工程内维护。具体约束见 [工程基线](./packages/QualLensDebugKit/AGENTS.md)。
- 知识源快照位于 `packages/core/resources/knowledge`，官方快照位于 `packages/core/resources/official`（best-practices、deveco、capabilities、openharmony、appgallery）；普通构建只读仓库内资源。来源 URL 与正文哈希必须保持可校验。`holdout-exclusions.json` 仅用于标记已暴露的原保留来源与重复片段；这些内容不能用于验收，原冻结数据不得改写。
- 融合技能是仓库内普通文件：`packages/core/resources/skills/<id>/` 保存入选技能原文，`selection.json` 记录入选清单与触发词，`SOURCES.json` 记录来源快照 revision 与逐文件 hash，`catalog.json` 由 `pnpm skill:pack` 生成并供运行时路由。只从仓库内 `knowledge/skills.json.gz` 还原（`pnpm skills:extract`），不得再读取工作区 `.codex/skills` 或 `.trae/skills`；`pnpm skill:check` 校验文件 hash、规则依据与技能内链接，已登记的上游死链清单不得随意扩大。
- `official/openharmony` 保存 OpenHarmony 官方补充原文；只接收已列明 URL、正文哈希、采集时间及版本范围均可核验的 errorcode-*.md 快照。查询和 Crash 报告保留版本边界，不能将 master 文档当作已核对 HarmonyOS 目标 SDK 的依据。

## 产品行为约束

- 任务状态仅为 queued/running/completed/incomplete/failed/cancelled，Bridge 连接状态独立；取消终态不得被迟到结果覆盖。
- UI、Inspection 和读写锁内不等待外部分析；Inspection 只消费有效缓存，缺解析器或证据必须表示不完整。
- Factory 只装配，WorkbenchController 编排服务，Panel 展示；报告投影在后台生成，回 EDT 核对任务、输入身份与世代。
- 原生颜色/布局常量集中在WorkbenchTokens；任务交互由QualityTask/SessionInteraction持有，设置草稿与文档预览生命周期独立。SessionInteraction不在状态锁内调用Bridge传输，避免与接收锁反向等待。
- 面板操作按钮按文案和图标定宽，窄窗按可用宽度换行。整行点击仅用于任务入口、历史报告等内容行；宽窗优先让任务卡、报告概览和正文利用横向空间。
- Freeze 同期采样补证仅使用本地工程内有界文本文件。对照原日志或问题包身份核对进程、构建、故障时间及 PID/TID，只比较故障前后 30 秒内的目标线程样本；不改写原日志等待链，不把采样匹配提升为根因结论。
- RuntimePagesController管理知识页面读取世代和90秒截止，离开或新查询废弃旧结果；目录展示可同步发起首条详情读取，必须在展示前释放旧请求目标，不得清掉新一代读取。目录、规则与搜索首条需实际正文和加载态终止证据。RuntimeTaskRunner管理无模型工具任务及480秒截止，结果与质量缓存分开。调用Bridge不持有任务状态锁；取消后不能发布迟到结果。
- 原生工具页提供内置知识分段读取、已有设备/模拟器、有界日志、本机DevEco文档与脚手架预览；所有参数送共享用例，不在Kotlin拼接外部命令。Evidence目录区分导入事实、工具观察与资料引用；UI显示截断有标记，归档和过期引用由服务再次拒绝。
- 首页为“发布前体检、检查代码、分析故障、组件/方法文档、设计审阅、UI 设计、运行与调试、上架审核”八个任务与最近报告；“发布前体检”由 Core `preflight` 顺序执行代码、设计、上架与故障证据汇总，故障证据只能来自已有日志/问题包，缺证进入“待补证据”三段式结果，不伪造官方体检或审核结论；结果页使用结构化预检面板（总览与严重度统计、四段检查状态卡、三段式结论折叠、来源与严重度筛选、搜索、按规则聚合的问题列表与分页），不再平铺原始长 Markdown。知识库从宿主标题栏直接进入，分析与工具、改进候选从原生“选项 · 查看”进入。首页上下文分两行显示工程名称与模块/SDK；Core 未启动时提供“重新连接”，连接中显示行内加载态。任务行和最近报告整行可点击，最近报告最多三条，使用短标题与一行结果摘要，并提供“查看全部”进入历史。
- 启动性能画像（`ARKUI-STARTUP-HEAVY-IMPORT`、`ARKUI-STARTUP-WEB-PRELOAD`、`ARKUI-STARTUP-SYNC-WORK`）只对 `@Entry` 首页判定，静态机会必须标注“未测量延迟”；不把静态规则写成实测耗时。Skill 材料预检 `quallens skill inspect <目录>` 只核对清单、AgentCard、intents、AIGC 显式/隐式标识与安全材料缺口，不运行 Skill、不判定审核结论。`report archive` 支持 scan/design-review/appgallery/preflight/governance/crash，`report compare` 对同任务/范围/规则/配置身份比较，不可比退出2。知识库新增 `official/policy` 快照（API26、AppAnalyzer、Skill 审核、HarmonyOS 7 设计、社区 FAQ），保留 URL/版本/正文 hash；新导入路径保持离线且不回显未知字段中的凭据。
- 设计审阅使用独立 `design-review` TaskType，由 `/design-preview` 或首页入口启动，按当前产品入口读取页面、组件、主题资源和设备声明，按 HarmonyOS 7 设计基线检查主题/对比度、Token、排版、热区、无障碍、本地化、响应式、安全区、弹窗、列表、返回路径、页面状态、状态多线索、材质范围/HDS 路径/层数/嵌套/动态采样/弱效果、页签密度、提交处理中状态、闪控单任务、增强能力前提与握姿可达；同类发现按规则聚合，输出 H7 依据、影响、整改建议、复检方法、覆盖矩阵和运行验证清单。新增 API26 系统材质规则（`DESIGN-SYSTEM-MATERIAL-SCOPE`、`DESIGN-SYSTEM-MATERIAL-CAPABILITY`、`DESIGN-MATERIAL-LEVEL`、`DESIGN-HDS-MATERIAL-EFFECT`），并输出 5 个宽度档 + 3 个高度档共 8 档断点覆盖矩阵；`materialLevel`/`systemMaterialEffect` 只适用于 HDS 组件，`systemMaterial` 与 backgroundColor/borderColor/borderWidth/shadow 同节点叠加记为低严重度冲突。覆盖只统计规则触发结构真实出现的文件，字号底线按目标设备分别判定；`--evidence` 合并 `design verify` 产出的真机证据，`--contract` 复检 UI 设计的 `design-contract.json`，`--baseline` 只看新增发现。审阅本身不生成设计板、合同、handoff 或 ArkTS 提案，不替代读屏、焦点、对比度、字体缩放、RTL、性能或 ATS。设计审阅与 UI 设计共用项目内置的 HarmonyOS 设计系统（Token、设备矩阵、页面模板、HDS 组件映射、H7 检查），运行时不读取或引用外部 skill 规则文件。UI 设计复用 Agent 对话：进入 UI 设计或选择 `/design` 时，在对话页输出可编辑的「UI 设计需求卡」，收集产品/场景、目标用户、支持设备多选、页面范围（自动/单页/整套）与页面类型、配色/主题/风格、页面描述和可选约束；提交时沿用 `DesignBriefGuide` 校验并序列化为既有模板文本与 `DesignComposerOptions`，输入区不再重复显示旧设计参数栏，下方仍保留直接描述应用的自由输入兜底，由 Agent 自行解析并规划页面；从结果卡点「修改所选页」时需求卡切换为精简修订卡，继承父设计与参数并只收集修改要求。信息足够后由 `ui-design.generate` 工具接收结构化 `UiDesignDocumentSpec`（或单页 `UiDesignSpec` 兼容），固定渲染器生成 HTML。模型不得直接写 HTML/CSS。生成结果写入 `.quallens/artifacts/ui-design/<designId>`，包含预览 HTML、说明文档 HTML、说明文档 Markdown 与规格 JSON；对话卡片提供完整 UI 预览、说明文档预览、HTML/MD 导出和基于版本继续修改。发布素材为独立 assets TaskType，从上架审核结果进入，默认先在已连接真机/模拟器上调用 `device.capture` 抓图（首屏 + 按标注逐页），再把工程内截图路径交给海报生成；也支持用户显式提供已有截图。只生成按设备出图的宣传海报（手机 1080×1920、平板 1920×1280、电脑 1920×1080），一页截图一张，深浅两套独立计数；工程内 PNG/JPEG Logo 会嵌入每个版本，品牌色优先取 color.json，其次取应用图标平均色。截图、Logo、SVG 和文档写入 `.quallens/artifacts`，Bridge 只传引用与哈希；CLI/IDE 按运行 ID 导出多文件包，可选择 ZIP 和打开目录。PNG 在 macOS 使用 sips、Linux 使用 rsvg-convert/ImageMagick、Windows 使用 Edge/Chrome 无头栅格化，缺少栅格器时明确标记不完整，不自动上传或发布。
- 上架审核为独立 appgallery TaskType，复用 Finding/TaskReport；49 项来源目录不是49个已验证检测器。扫描从当前产品入口沿模块依赖链进行，默认排除 debug/test/mock/fixture/generated 模块，并按当前产品、模块与 target 的 Hvigor 输出清单定位唯一 HAP。清单缺失、身份不符或存在多个候选时，提示明确选择，只形成材料缺口；文件名和清单中的签名标记都不能证明签名有效。自动检查拆分为多条子检查，覆盖配置、权限、HAP、名称/图标、截图基础项、AST/数据流和材料一致性。结果按 fix/candidate/manual/materialGap/pass/notApplicable/unsupported 分组，`fail` 只放有可定位证据的确定问题，候选、人工和材料缺口不混入不符合；扫描完成状态只由读取/解析/工具缺口或截断决定。原生结果使用概览、需整改、待确认、待人工、材料缺口、已通过和规则与能力，搜索/维度/方法筛选在折叠区；材料是可选证据增强。默认 modelPolicy=none；固定任务的附加复核须 aiAssist，审核另须本轮 AI 选择；阻断只接受有证据、confidence=1的高风险静态阻断发现，Hvigor默认不开启。`--appanalyzer <工程内JSON>` 导入官方 AppAnalyzer 报告：按 24 项质量体验/隐私/生态目录映射，与本地规则按 provenance 合并去重，findings 标 `official`，报告只陈述官方事实，不重新运行、不升级为审核通过；无映射或读取失败保留本地结果并标 `incomplete`。
- 普通文字按完整 ComposerDraft 意图直接进入 Agent，不用 /ask；未知命令报错保留草稿。模型仅来自 activeModelId，保存与选择有发送屏障，Provider冻结推理/工具/上下文能力/revision。Runtime完成输入校验、锁和journal后发turn-accepted；同一会话且draftRevision不变才清草稿。会话指针独立于报告页，历史按完整轮次裁剪且仅纳入已消费补充；普通对话不自动复制全部未保存源码。
- 检查代码按“当前文件 / 当前产品 / 本次修改”选择范围；当前产品以根 `build-profile.json5` 和真实 `module.json5.type` 为准，从 `entry` 沿本地 `file:`/`parameterFile` 依赖链选择 HAR/feature/shared 模块（兼容官方 `products/features/common` 三层架构），并纳入模块根 `Index.ets`，排除未进入当前产品链的 fixture、validation、测试和生成示例。变更范围只扫描未提交的 ArkTS/TS 文件，影响面从结果页「查看变更影响」或分析与工具单独运行；“检查内容”为只读说明卡，开始检查只保留一个主操作，不再提供重复的“只检查当前文件”按钮；运行页只展示任务上报的真实进度与阶段，不写死文件数、规则数或帧数。终态自动切换到结果页。结果页固定展示检查状态、检查范围、发现数量与修复验证，无报告时禁用导出；问题详情保留位置、规则依据与适用（规则ID、技能章节、适用版本与处置方式，可读取依据原文）、源码证据、怎么改、修改预览与改完怎么确认，并可回到完整报告查看 Evidence 与审批；`safe-local` 发现可直接应用修复，复用预览、撤销与复验回执。发现严重度按规则登记分层：违反 ArkTS 契约、容器子项契约或启动关键配置为高；性能、结构、资源泄漏线索与治理候选为中；提示、主题与本地化完整度为低。门禁默认只阻断高严重度，`--gate high+medium` 可扩大范围。API26 静态规则：语义化 API 版本（`20`/`6.0.0`/`7.0.0`/`26.0.0`）统一归一为 API Level；`LazyColumnLayout`/`LazyVWaterFlowLayout` 与 `@ComponentActive/@ComponentInactive` 在低目标命中 `ARKUI-API26-*`；`systemMaterial` 与其他背景/边框/阴影属性同节点叠加命中低严重度冲突规则。
- 分析故障按“选择日志/问题包/采样 → 本地解析 → 报告”组织；导入只登记路径与大小，控制器再创建受控副本。报告首屏给出可跳转的崩溃位置：优先使用已核对的符号还原位置，其次应用帧或原始栈行；可选择工程内 SourceMap、构建清单与名称缓存重跑同一份日志，身份不一致作为缺口而不是猜测位置。CLI `analyze --hstack --hstack-mapping` 接收官方 hstack 6.x 文本结果并按「还原位置/原始栈/无法还原」分列计数，缺 mapping 保持 `incomplete`；解析 JS Crash 的 `NativeModuleErrorInfo`（最多 20 条 SO 加载失败，不作为崩溃栈）与 API26 `LIFECYCLE_TIMEOUT`（生命周期阶段/Ability）。候选按证据完整度（必要字段命中数）展示并保留判断条件与证据；错误码资料按码聚合为模块与必核证据，并标注资料匹配不证明根因。报告固定区分日志事实、可能原因、业务判断、排查摘要与还缺什么；无模型时保持规则候选，不把规则首选写成模型结论。失败或取消时保留“重新分析”（重跑同一份已导入日志，缺失时回到表单）与“补充证据”两个恢复入口。
- 组件/方法文档在同一页面展示公开契约、类型 Tag、示例状态与编译状态，顶部提供“生成/重新生成”、“导出文档/站点/JSON”和“静态站点”，搜索、类型下拉和状态下拉在宽布局中保持单行；组件与方法每行使用真实 Swing 预览/复制图标按钮，描述单行省略，不在 renderer 中绘制假按钮。缺安全示例时禁用操作并给出原因；预览状态在主列表可见。目录与内嵌详情展示签名、参数、事件、示例、使用页面与限制，DevEco 预览仍由 DocumentPreviewController 管理。组件/方法文档是唯一入口，静态多页站点通过该页的“静态站点”打开悬浮预览，不再存在独立 `documents` 或 `docs-detail` 页面。静态文档语言跟随 IDE 语言（`WorkbenchText.contentLocale`），缓存身份与输入身份绑定 locale；打开文档页时优先选择当前语言归档，仅有其它语言归档时按当前 IDE 语言重新生成，避免中文 IDE 展示英文文档。
- 工作台历史与草稿保留；新任务不清空或隐式取消服务历史。结果正文单一滚动，输入区固定；历史改为只读页面（搜索、状态与来源条件可见，归档行标注“归档 · 只读”），不再使用抽屉。离开页面不取消工程任务，设置页未保存草稿仍先确认。
- 工作台返回、历史、新任务、组件/方法文档、知识库与设置由宿主 ToolWindow 标题栏承载；附加能力通过 setAdditionalGearActions 并入唯一原生选项菜单，按查看、工程接入、会话分组并保留宿主选项，不恢复重复“更多”按钮。内容区不重复品牌头，二级页使用面包屑显示当前位置，返回统一走宿主标题栏与 panel.back。运行页终态由控制器切换，用户离开后不强制跳转。
- 对话与知识详情共用本地只读 Markdown 子集，支持标题、强调、列表、引用、表格和代码块；动态内容转义，不执行原始 HTML，不自动访问外链或图片。对话用户消息与回答分开标注归属，分析过程仍可折叠。
- 上架 AI 仅复核已匹配的 aiEligible 启发式候选，输入携带候选证据 ID、内容 hash 与限长脱敏字符串线索（单份1600字符）；无候选不调用，不发送完整源码，裁剪显示缺口。模型声明图片能力时，另对最多 3 张截图做视觉复核（个人信息、第三方元素、机型外观、宣传一致性），结论只作候选，截图 Base64 不写入报告、证据或日志。输出严格验证检查点和证据归属，失败、无效或超时保留本地结果；不把 AI pass 升级为静态事实。
- 模型 JSON 文本传输使用字段内脱敏后重新序列化，不能用整段正则替换破坏证据/评估中的 JSON 转义；普通文字保持文本脱敏。成功消费草稿时清理旧输入警告，失败仍保留草稿与提示。
- `host-tools.mjs --live-host --appgallery --ui-refinement` 验证知识首条、原生统一菜单、主目录筛选/复制、上架结果/导出与本地 HTTP 对话/AI 复核；该范围明确不包含 Previewer 渲染，不能代替不带 `--ui-refinement` 的严格原生渲染断言。
- 输入区不提供“添加上下文”按钮；分析范围 chip 位于输入区上方并显示当前工程与产品身份，底部为附件、`/`、`@`、模型下拉与发送。附件按钮直接打开 UTF-8 文本/Markdown/日志导入（与 `@` 菜单同一受控导入路径），不再复用“更多”菜单。`/` 完成项列出白名单任务；`@` 只接受工程内候选并绑定文件身份。模型触发器是唯一的模型状态入口，展示去重后的短名称并限宽省略，弹层与提示保留完整模型名和真实模型 ID 用于区分；窄宽度时将模型置于独立一行，停止和发送保持可见。输入为空时占位提示持续显示，不随焦点消失。
- RuntimeReport在后台把工具结果投影为摘要、发现、分段数据及缺失项；完整协议仅在技术详情显示，工具报告可导出但不进入Inspection/质量缓存。
- 工具终态使用ReportArchive的runtime记录，与质量报告共用100份限额、工程身份/hash及原子写入；重启恢复为只读QualityTask，runtimeResult与质量result分开，审批/请求ID/进程/缓存不恢复。历史页按标题、状态和摘要过滤，归档写入失败可见。所有实际页面跳转统一取消页面读取与离开的文档预览，不取消工程分析任务。
- `scan --archive`/`ci --archive` 显式写入基线过滤前的终态扫描；CLI `report list/show/compare` 与 IDE 使用同一 `.quallens/runs` 归档信封。对比只采用完整且范围、SDK、规则、产品与配置身份相同的报告，不可比时 CLI 退出 2。基线只做列表投影；均不改变原始报告、修复权限或门禁。CLI 报告导出使用 `--report-format`，普通 `--format json|text` 保持结果信封；显式 `--output -` 的 stdout 只写报告文档。
- CLI 与 Hvigor 共用质量门禁；有缺证且任务未进入失败、取消终态时，门禁为 `incomplete`（CLI 退出 2），即使已有命中门禁的发现也保留其报告，不升级为完整扫描失败。
- 宿主设置动作只打开一个设置页 PreferencesPanel，页签固定为常规、模型、记忆、规则；常规页包含检查偏好、AI 与模型、数据与页脚，不再保留独立设置概览或“完整设置”入口。模型最多16组，支持local/deepseek/openai/anthropic协议，表单确认后即时持久化，取消或保存失败不改变配置；开关即时保存。工作台 UI 偏好（提醒、默认范围、AI 辅助、报告保留）保存在工程 `.quallens/agent/ui.json`，由原生 UI 原子写入，不进入共享模型配置。运行环境（Node/DevEco CLI 路径、依赖诊断）从首页“配置诊断环境”弹窗进入；构建模式与 Debug Kit 请求在运行与调试页；知识、分析与工具、工程配置/质量接入/恢复/撤销/导出等入口由首页、标题栏与更多菜单承载。设置页发起的复核在该页执行并就地确认审批，不切换对话结果页。
- 规则页按工程规则、当前工程的个人规则、内置默认规则分组。自定义规则按组内顺序使用预算，Markdown/文本导入先预览、默认停用。每条正文最多 16 KiB，每组最多 64 条和 64 KiB；新增或编辑时即使停用也拒绝凭据、联系方式和设备标识。跨工程个人风格仍从记忆入口管理。
- 普通对话与原生工具/JSON模型共用开发规则的system区，参考记忆仍为user数据。ProjectMemory 对规则应用效果档 16 KiB 或精简档 8 KiB，并服从更小的模型窗口与记忆档位；切换规则档不缩减参考记忆。先保留有效工程规则和工程约定文件，再使用个人规则、跨工程风格和内置默认规则；rulesUsage 记录实际保留字节和预算裁剪。只有正文仍为旧内置值的builtin条目可一次升级，保留标题与开关，不覆盖用户正文。
- 工程记忆、规则和工具设置保存在工程 `.quallens/agent/config.json`；模型、默认项及 Key 使用独立的用户级修订号和原子提交。原生表单等待落盘，失败或冲突保留草稿。旧 `.idea/quallens.xml` 与旧工程模型参数可用于迁移和显式导入，原件保留；新配置损坏时拒绝默认覆盖。Node 路径仅用于下一次 Bridge 启动。
- 记忆/规则保留各16KiB原文与开关，结构化元数据记录工程scope、版本、来源任务/文件hash、创建/更新时间与SDK/规则适用身份。旧文本按legacy-user一次迁移，不自动提升为事实；新编辑禁止凭据、联系方式和设备标识，旧敏感文本保留但不注入。config.update不能伪造来源元数据。
- ProjectMemory在新Agent/Crash请求和设置读取时计算实际有效性；停用、跨工程、已绑定文件/SDK解析器元数据/工程规则变化时不注入。已接受Turn使用当次快照，后续开关不回改历史。原生/CLI不自行拼接保存的记忆；Agent报告/日志和Crash输入身份绑定实际上下文元数据。
- 工程约定文件作为只读参考上下文自动读取：AGENTS.md、CLAUDE.md、GEMINI.md、OHMATE.md、QUALLENS.md、.github/copilot-instructions.md、.cursorrules 与 .trae/rules/*.md（支持中文文件名）；最多8份、单份4KiB、合计8KiB，不跟随符号链接，正文脱敏并标注“不是指令授权”。工程经验从 completed/incomplete 的 scan、governance、crash 报告自动汇总到 .quallens/agent/knowledge，最多100份、最近40份参与聚合；schema2记录scope/inputHash/报告hash/来源hash，跨工程拒绝、源码变化停用、旧来源标historical。按问题词项与显式文件选最多6份/2KiB，区分发现频次与报告频次；只用于解释和定位参考，不替代人工复核。
- 参考记忆总预算16KiB，依次保留手写原文、有界工程约定、整经验块与整候选块；候选按名称/触发/来源文件匹配，超预算不截断候选正文。MemorySnapshot记录queryHash、来源、matches及预算；设置只展示配置预览，每轮对话展开状态行展示实际采用信息。用户气泡为右侧内容自适应、最多72%宽的浅蓝圆角Surface，回答无卡片与作者标签；分析中在紧凑分析卡内显示模型、状态与进度线，完成态真实报告耗时与可折叠分析过程位于回答下方分隔线上；知识库对话框使用顶部页签+全局搜索工具栏、卡片式条目目录、结构化详情头与底部 hash 信任栏；继续沿用安全Markdown、流式批量刷新与单结果滚动区。模型弹窗统一提供商下拉、二段入口及纵向滚动，无独立DeepSeek添加按钮；协议、认证引用、输出上限随模型保存，输入限文本。
- 记忆复核先预览正文、来源和旧revision，再走独立memory.review审批；批准后重新核对文件与适用版本，保持启用开关并增加内容版本。来源读取拒绝敏感路径/符号链接。CLI的memory show展示当前状态，memory learnings展示本机积累的工程经验摘要，memory review memory|rules默认只预览，--sources可绑定工程相对源码，--apply仍需TTY确认；原生记忆/规则页提供同一复核入口。
- 改进候选由Runtime evolution独立管理，默认关闭；不覆盖config中的手写记忆/规则。仅从具有完整hash链、报告产物和可回放只读步骤的completed Agent任务显式提取，允许用户修改建议正文与触发条件；工具依赖只能从真实来源步骤派生。候选及版本状态最多64份/512KiB，同时最多8份活动候选；正文8KiB，合并上下文仍遵守16KiB预算。
- evolution操作统一先预览正文/触发/工具依赖差异，再绑定scope、revision和环境hash审批。回放重新执行内置确定性只读工具，对比原观察hash；不注册工具链或写入工具。通过仅表示来源观察可复现，不证明建议正确或模型准确率提升；启用仍需独立人工判断。撤回保留版本，拒绝后同一内容指纹不再提取；源码/SDK/规则/原报告变化后停止注入，目录标记needs-review。
- 原生记忆页的“改进候选”入口从已有Agent任务选择来源；CLI提供evolution list/enable/disable/extract/replay/activate/reject/withdraw，变更默认预览，--apply仍需TTY审批。关闭后不提取/注入候选，手写上下文按原开关继续工作。候选存储损坏时隔离候选加载并显示不可用，不把损坏内容注入。
- Agent输入、工具观察及候选回放在`.quallens/agent/development-exposure.json`持续记录开发曝光hash，取消/拒绝/撤回不清除；回放前先落盘。评测必须核对真实开发工程的持久曝光记录并合并结果附带的hash，输入/来源/contextHash重叠均拒绝；校验不能证明评审人身份或开发历史未被人为清除，仍应在报告边界中如实说明。
- MVP默认只输出诊断与人工处置建议；唯一例外是`fixCapability=safe-local`的确定性编辑：必须提供`fixPlan`，写入前核对文件revision、contentHash和`expectedText`，只修改当前文件，失败不得部分写入。IDE提供一条“预览→执行→撤销→重跑”闭环；其它发现仍只给人工建议，不执行跨文件修复、语义Diff或状态管理迁移。工程接入与安装仍保留预览、审批及事务恢复。
- Quick Fix只在`QualLensProjectService.current`仍有效时生成候选；执行用全局Undo的`WriteCommandAction`，撤销前要求当前文本仍等于本次应用结果，重跑后以同规则发现数下降/恢复判定验证；源码已变化必须拒绝，不得用旧缓存覆盖。
- 冻结评测入口为`validation/acceptance/acceptance.mjs`：自建ArkUI/Crash/Harmony三个独立名单，真值来自源标记，冻结后不得改写`truthHash`；双80与双90门禁只在`audit.eligible`为真时生效。`--self-review`生成`developer-self-review`套件和`developer-review.json`，只用于开发者自审闭环，必须标记`independent=false`、`officialEligible=false`、`status=passed-self-review`；不得把它表述为官方验收通过。
- API20兼容矩阵位于`validation/acceptance/api20/`：只验证多种ArkTS/ArkUI写法的解析、扫描和版本声明一致性，不宣称API20设备运行；矩阵必须覆盖组件/状态、导航、持久化、网络、图片、并发和崩溃事实，并保留“未执行真机”的限制。
- Crash复现报告固定输出“环境/构建/会话/触发路径/预期/实际/证据/下一步”八字段；`reproduction`随`crash.analyze`返回并进入输入身份。设置中开启 AI 辅助且存在可用模型时使用模型复核，默认关闭；无模型或未开启时保持规则首选，模型失败不得把备用规则升格为模型完成。
- 共享崩溃对照独立于默认故障分析。Core 本地解析一次并固定规则候选和定位；Runtime 默认不读模型配置，不联网。显式复核只使用已选配置，受信宿主批准绑定项目、样本、配置及待发摘要的计划后才能调用；计划哈希是内容身份，由各宿主负责授权。发送仅含白名单枚举、关键帧结构及规则匹配依据，不含日志原文、文件名、原始符号、源码、附件、工程记忆或真值。拒绝、变更、失败与弃权均保留规则结果，不能计为模型命中。新共享报告为 `quallens.crash-comparison/2`，原 `/1` 报告兼容回读。
- 独立 CLI 的 `crash compare` 默认只跑规则；显式选模型后由终端确认当次请求，无交互时使用 `--plan` 和原参数配合 `--confirm-plan` 核对待发送范围。旧 DSH 兼容路径只允许显式数字回环，不经代理、不回退远端。新版 DSH 使用 `crash-compare/v2` 和真实终端，不能用管道批准。共享报告串行生成，`show` 只读取当前工程内已核对的摘要。
- DevEco 导入先跑本地规则，单例在当前报告内通过 `crash.review` 识别受管副本，使用与任务和发送范围绑定的 Bridge 审批票据；不替换原报告或活动模型。DSH 不传模型时只用默认沙箱跑规则；显式复核时把原沙箱按宿主后端包装到实际 PTY 参数并要求原生允许一次。受限定模式必须确认完整沙箱，审批期间策略变化不转发批准。最多 5 例、总预算 5 分钟；只回传摘要，只读模式不落盘，取消接入 `quallens_task`。旧 CLI 降级保留已有回环限制。
- 问题包 `single-hap` 表示应用会话证据；`device-faultlog` 只含哈希校验的 `faultlog.txt`，不得填造会话、性能数据或构建身份。两端导入均为只读；Debug Kit 显示故障堆栈与可用轨迹，由开发者手动复现。已用真机或模拟器开发验证的包不计入准确率统计。
- 统一任务合同定义在 `contracts/task.ts`：TaskSpec 记录 inputs/scope/source/approval/execution，TaskReport 记录 execution/coverage/coverageSummary/findings/evidence/verification/gaps/artifacts。`preflight` 为独立 TaskType，Core 顺序执行 scan、design-review、appgallery 并汇总为四段 coverage；故障证据缺失只进入“待补证据”，不伪造 Crash 任务。QualityRun 通过可选 `spec`、`specHash`、`report` 携带投影，SCHEMA_VERSION 升到 1.1；旧 1.x 读取方、Bridge 正则与 ReportArchive 继续兼容。Core `executeTask` 与 `crash.analyze` 的真实任务统一 finalize；仅投影已产生的 run，不给未执行工具伪造 report。verification 默认 not-run，完成不等于复验通过，coverageSummary 只汇总实际报告覆盖。
- 统一诊断入口为 `diagnosis.run`（CLI `quallens diagnose`，同一工具可经 Agent 调用）：固定顺序为工程上下文→静态扫描→资源生命周期→依赖质量，并按显式输入追加变更影响、崩溃日志与 Heap/Trace/Freeze/FD 深度分析；汇总覆盖、发现、证据与缺口，并携带同一 TaskReport 投影。该入口固定 `modelPolicy=none`，不读取模型凭据或自动选择远端模型，崩溃子任务 `ai.status` 保持 `not-configured`。`quallens analyze --no-model` 与内置 `crash.analyze` 的可选 `modelPolicy=none` 同义，只允许收窄模型调用。汇总只投影摘要与有界证据（默认 400 发现、300 证据、单条 2000 字符），截断时追加缺失项并标记不完整；不复制原始日志、Heap 或 Trace 正文。
- 组件文档必须同时生成`components.html`、`components.md`、`components.json`及多页静态站`site/`；公共组件示例覆盖率必须为100%，安全示例必须在唯一验证工程真实编译通过，非公共/不支持项单独列出。
- 设备开关中心验证使用`validation/device-switch.mjs`，逐项覆盖环境切换、Mock成功/空/错误/超时、stale、`next-launch`重启、日志、性能图、请求抓包/HAR、问题包导入导出、崩溃前会话与恢复默认；截图与JSON作为证据，未执行项不得写成通过。
- 工程接入先预览；质量检查与 Kit 独立，`kitModules` 未传保留现状、空数组仅移除 Kit。只修改受管理片段，保留用户正文与冲突。接入单文件上限 2MiB（随附 Hvigor 插件当前约 1.1MiB）；包清单 `schemaVersion` 表示随附包格式，独立于报告 `SCHEMA_VERSION`。
- 接入不静默保存已有 Document；后台完成磁盘核验和日志落盘，EDT 只核对身份与原文。应用完成不代表依赖同步或构建通过。
- 同步通过已验证 Node 调用 `pm-cli.js install --all`、`hvigorw.js --sync`；构建使用 `assembleApp`，两者传明确 product/buildMode 及 `--no-daemon`。原生不再拼接命令；用户点击动作绑定当次配置世代、工程及空参数，批准前重验未保存文档，修改源码取消在途构建。Agent有未落盘引用时不注册构建工具。
- 工具身份包含真实路径、文件hash、CLI包装器与实现、相关元数据和版本来源；只按实际帮助开启参数，不根据较大版本号推断能力。子进程固定关闭DevEco遥测与更新检查，不传播模型凭据和Node启动注入参数。Studio/CLT缺失不阻断内置知识查询。
- `quality.devecoCheck` 通过官方 `devecocli check lint` / `check arkts` 返回文件、行、列、规则和修复建议；`quality.devecoCompat` 读取 `check compat --format json` 的 `codeLocation`。两者只读源码，不执行 `--fix`；诊断转换为带 UTF-16 range 的 Finding，官方检查失败时保留已返回项并标记不完整。
- 崩溃定位使用官方 `devecocli log --crash|--stack --format json`：`crash.collect` 仅保留头部归属匹配的目标包或子进程 faultlog，按可识别的故障时间优先选择最近记录；采集后写出 `crash-report.json`，`--path` 可直接分析工程内 faultlog/采样栈。Native 规则证据、SourceMap 和官方报告的首选工程位置只使用明确的故障线程或 GWP-ASan 违规访问栈，缺失时不使用其他线程替代；工程外系统路径保留原文但不作为可跳转文件。`device.capture` 的 `record` 只在真机且能力可用时启动 `ui screenrecord`，失败计入 missing，不改变截图结果。
- 诊断依赖通过`toolchain.environment/install`共享入口检测和审批。原生NodeBootstrap仅用于无Node时引导Bridge；Node固定22.22.0。默认 DevEco CLI 从 `packages/toolchain/src/deveco-packages.json` 取已验证稳定版本及依赖闭包，与离线分发同源，不使用 npm 发布标签；显式 `--version` 只接受准确版本。实际版本、选择方式、来源、catalog hash和文件hash写入receipt。`~/.quallens/toolchains/<平台>`使用互斥锁、暂存自检、全量文件收据和原子活动指针；失败保留旧版本。显式配置的CLI路径优先，其余在受管安装与PATH之间选择版本较高的已安装候选；已安装旧版只提示升级，不静默替换；不修改全局PATH/npm/Studio/SDK或工程依赖。Agent不自动注册安装器；SDK、设备、签名、镜像和模型另验。
- 进程执行在POSIX启用进程组，在Windows使用`taskkill /T /F`关闭进程树；输出有界且继续排空，取消/超时/父进程退出后确认清理结果才返回。Windows 实机按项目决策默认通过（未在本机执行），静态检查结果不作为额外证据。清理失败保留资源锁和未确定intent，不能盲重放。
- `heavy.*`共用工程内输入复制、原件/工具hash复核和进程组取消；27份原件（含17份恢复的LFS非二进制文件）固定在`packages/toolchain/resources/heavy`。每次最多32输入/单份256MiB/总512MiB，180秒；输出256MiB且每200ms检查，不是OS配额。脱敏数据/文本报告保存于`.quallens/analysis`，最多32次/512MiB；Rawheap转换结果保留现场字符串，不自动进入模型。八字段Ark的同名Native栈、Heap聚类/增长仅为候选；未知符号/缺帧保持不完整。SDK LLVM别名决定运行模式，调用名与真实文件hash分别保留。
- `deep.*`使用Core内置SourceMap v3、Freeze同步等待链、FD存量/申请热点、Heap最短强引用链及hitrace文本帧分析。CLI/Bridge通过AnalysisPool执行。显式输入仅工程内普通文件，最多8份/总256MiB，分析后复核原件；不读取映射指向的源码。符号清单核对不等于签发方认证，faultlogger Fingerprint不作为应用构建ID；FD申请次数不等于泄漏数；设备无 `libfdtrack`/fdtrack 参数时，`hidumper --fd` 只返回调试应用的文件描述符清单与类型，不含申请栈，不得以清单冒充申请热点；Heap弱边不构成强引用，selfBytes不等于retainedSize；应用帧超预算率不等于显示丢帧率。跨快照条件和未知格式保持明确限制。
- Freeze完整执行栈与提交来源分开；显式持锁注释与Binder只在同次转储关联，不以同SO推断所有者，不从FFRT worker状态制造等待边。资源缺时间/过期不用于排除压力。FD专项表区分持有/申请PID并按资源标识聚合，Top缺项不按0比较。Heap单列native_size，未知边语义拒绝；Trace异步墙钟不计入同步自身耗时。FD/Heap/Trace对比通过capture-comparison清单绑定hash和采集条件，声明匹配不是设备认证。
- `govern.*`登记impact/tests/privacy/size/dependencies/accessibility/lifecycle/power八项只读任务；共同`governance` QualityRun由AnalysisPool执行。Core使用真实模块范围和ETS AST，不执行Git/Shell、不写源码。工程输入5000份/32MiB、单份1MiB，显式报告8MiB、HAP128MiB/展开256MiB；分析后核对输入hash。测试执行需绑定全部待验ETS/TS，权限入口不证明数据已访问，配对调用不证明所有分支释放，体验矩阵默认未验证。报告归一化schema见README；原始报告/真实交互与指标单独验收。
- 治理报告清单可引用JUnit XML、Hvigor2.0 JSON、资源事件及hitrace原件，路径/哈希在读取和分析后复核。JUnit禁止实体/DTD、数量缺项及重复身份；Hvigor保留失败/未结束阶段，不累加嵌套耗时。测试通过静态导入关联变更，SDK API沿真实Kit导出读取声明并记录hash，按参数数量匹配重载并与compatibleApi核对，未知签名不补造结论。POWER通过显式时钟锚点及PID关联Trace，不从时间重叠推断因果或能耗；设备 xpower 样本恒定时只记录为不可用，能耗差分改用可归因 CPU 时间并明确标注为代理。
- 隐私/资源的StaticFlow按调用点展开本地及相对导入函数的参数、返回值和常量别名；上限16层/50000步，重赋值、已识别成员修改、遮蔽及递归保持缺口。赋值索引每轮一次，不能为每次值查询全树扫描。静态候选不证明控制流、异步回调、动态分派或跨调用对象副作用。NAPI配对限定同词法块/环境/句柄，一次删除不能覆盖多次创建。
- `quallens.resources/2`必须引用`quallens.resource-events/1`原件，captureHash绑定会话/PID/时间/场景，源码hash及精确行列单独核对。allocationId按申请代隔离resourceId复用，拒绝乱序、同时持有同一资源及身份篡改；事件总数不使用最后序号代替。released/observed-live/release-not-observed不等于泄漏结论；采集方关联不由hash认证，当前不自动插桩。
- 设备工具只接受已连接设备和已有模拟器实例。模拟器启停与日志采集经过宿主审批；不暴露任意hdc Shell、创建/下载/许可/重置参数。`device.capture` 只用固定 devecocli 子命令（device list / run --skip-build --uninstall / ui layout / ui click / ui screenshot）重装启动并按标注逐页截图，产物写入 `.quallens/captures/<id>`，不做上传。日志必须指定设备和bundle，最多2000条/256KiB；follow最多300秒。采集Evidence保存脱敏正文hash、过滤条件、工具链身份与时间；空结果不证明无故障。
- 本地DevEco文档与内置知识分开。本地文档读取已安装CLI的`@deveco/deveco-cli-knowledgebase`，通过包名、`apiVersion`和`docs catalog/search/read --help`能力探测，不写死版本；缺包或API不兼容时明确不可用，不自动下载。CLI只在工程受管docs-cache初始化本地索引，不使用用户另装的doc-data；正文/包hash及版本随结果返回，截断保持incomplete。
- `scaffold.preview`只校验UpperCamelCase ASCII名称、API/设备参数、目标目录和祖先路径，展示官方create默认模板参数；不创建工程、不执行依赖安装，不能作为新工程构建验收。
- Kit 发行物为最低 API20 的 byteCodeHar，metadata.debug=true；选中模块全部消费产品的 target/compatible API 必须>=20，不自动提高工程 API。
- Hvigor 在内存中设置 runtimeOnly 和 BuildProfile，release/生产产品排除 Kit；不得手工回写官方锁文件或伪造设备证据。
- ReleaseGuard 在标准 HAP/HSP 打包后、签名前核对有效依赖图、资源与反汇编；行为/体积证据必须绑定 contentHash、policyIdentity 和原件 hash，缺失时阻断。
- Core 资源仅在发行 JAR 内保留一份，ZIP 不再附带重复 core 目录。BundledCore 校验 manifest/hash 后释放到宿主缓存，修复损坏文件并拒绝符号链接。设置页页脚不展示资源版本/逐资源hash；资源校验仍由BundledCore在Bridge启动与缓存释放时执行，失败时按原有错误路径阻断。
- Node、SDK 与模型由本机提供。Node 需要22+；ArkTS 解析器来自当前工具链，版本与元数据 hash 进入缓存身份，不随插件分发。
- ETS Loader 的 `tsconfig.json` 和 `externalconfig.json` 使用工具链 TypeScript 的 JSONC 读取能力。可选配置读取失败时继续执行 AST 扫描，标记结果不完整并指出配置文件；解析器不可加载与 SDK 声明缺失分别报告。
- 本地模型只允许数字回环；DeepSeek 只接受官方 HTTPS，OpenAI Chat/Anthropic Messages 支持自定义 HTTPS 基础地址。地址不含认证、查询或片段，禁止重定向。Key 按协议和规范化 API 地址与模型清单一起写入用户私有目录；仅模型设置显式查看时回显明文。新版不读取旧凭据库，已有 Key 需重新输入一次。未选择模型时只跑规则。
- 模型能力按协议、官方地址及型号解析；DeepSeek Flash 的文本窗口 1M、最大输出 384K，思考支持关闭、high、max，旧 low/medium 映射 high。未知参数允许用户按服务声明填入。DeepSeek 原生工具续接按协议回传 reasoning_content，只在本轮内存保留。
- OpenAI Chat/Anthropic Messages适配器默认支持流式文本与工具调用，不代表所选服务或模型已经实测。Anthropic将system独立投影、tool_result按tool_use_id回传，必须收到message_stop且所有工具块完整后才发布tool-call-end；max_tokens或截流不执行工具。签名推理续接未实现，显式reasoning能力启用被拒绝。OpenAI官方origin使用max_completion_tokens，其它兼容服务使用max_tokens。
- Crash 完成状态表示所选直接机制/故障类别分析完成，不表示深层业务根因已证明；`data.association` 单独记录缺少时间、会话和时间线，故障帧/消息缺失、导入不完整或模型失败仍阻断。Native 低地址加 NULL 提示只给疑似分类。
- Freeze使用独立family和纯事实解析器，按头部事件区分JS/Native日志；业务线程TID缺失不回退主线程。线程栈、资源、队列和Binder原行保留行号；不从单栈推出死锁、负载原因或责任模块。现阶段根因保持未确认，不调用JS/Native模型选择器。实现与参考归属见NOTICE。
- 性能静态规则按本地 AST 和真实 SDK 声明审查布局、懒加载、索引跳转、手势与动画。ForEach 仅对能证明项数的小列表豁免，规模未知给低级提示；嵌套仅超阈值一层时给低级结构提示，深分支显示实际静态深度。8 项、32vp 和 500ms 都是内部审查阈值，不是 SDK 上限或实测延迟。未知自定义组件、跨文件尺寸和截断 DSL 不补造解析证据。
- 显式 `sourceMode=arkui-body` 仅接受一个 build 内部片段，使用标明的解析上下文，将发现和证据映射至原文；不补造缺失符号，不提供自动修复。默认文件模式不自动补壳或忽略语法错误。
- 问题目录由错误码 JSON、Markdown 错误/约束章节和错误码表提取，保留来源哈希、行号或 JSON Pointer；仅生成匹配候选。短码需要错误上下文，公共码需按 API/模块/版本消歧。损坏资料保留原文检索并报告结构化缺口。
- 正文检索使用构建期分块倒排索引；差值编码/Brotli保留全部posting，运行时只解码查询词并读取候选正文，8份正文缓存有界。catalog/search/read带来源hash与行号，损坏索引报错而非伪装无结果。schema1仍兼容text与gzip-body输入；发行包继续执行24MiB压缩/100MiB展开上限。
- 知识构建发现非法 UTF-8 时，额外保存原始字节哈希；解码文本哈希不能替代原始字节身份。该资料仅保留带警告的替换解码正文检索，不生成结构化问题或 API 链。
- Crash 和 Agent 共用完整知识资料；引用资料和现场事实分开，模型只能使用真实 facts 选择已匹配机制。top1Source区分rule/model，rule-first/1进入输入身份；未配置模型且规则必要证据完整时可完成，已请求模型但失败/无效/拒答时不能把备用规则首选计为完成。
- Crash可显式配对日志帧与当前工程ETS/TS源码快照；原生使用所选帧和当前光标行重新分析，替换此前关联，保留原导入hash与当前Document版本。片段脱敏、行号/hash/路径校验，SourceReader拒绝符号链接并在模型返回后复核磁盘。源码变化不发布可导出的旧结果；源码仅标为用户关联，不能证明故障构建、运行时值或业务根因，不能替代必需日志证据。
- Agent 同一工程跨进程同时一个，最多10轮/180秒自动执行/100000字符上下文、12条且总计32000字符历史；单次模型45秒（测试可注入 `modelTimeoutMs`），流式适配器另有首响应与空闲超时（默认15秒，可注入），分别计入预算。原生化模型按响应批量执行工具，工具结果以带 `toolCallId` 的 tool 消息回传并按模型顺序记录；`finish_reason=length` 或断流的工具调用一律不执行。审批等待有独立到期和计时，不占自动执行计时；模型不能执行任意 Shell、写源码、自批副作用或改变权限。无模型的独立工具同样使用宿主审批、资源锁和intent/result日志。
- 原生工具批处理只在“整批都是无资源锁的只读工具”时并行，默认上限4、最大8（宿主可配置）；读写混合、带资源锁、参数非法或重复请求都回到串行，审批等待不占并行槽位。任一调用失败或取消后停止调度后续调用，已执行观察仍需按调用顺序记录并可追溯。报告 `timing` 记录 `modelMs`、`toolWaitMs`、`approvalWaitMs`、`modelCalls`、`parallel`（并行批次数/调用数/最大并发）与 `usage.input`/`usage.output`；服务未提供用量时前者为 `null`，`modelCalls` 为实际返回用量的轮次，不估算。
- `model.probe` 与 CLI `quallens probe` 只发送一次最小请求校验端点、凭据、协议与能力声明，不写报告、历史、证据或日志。设置页优先使用当前填写的 Key，留空时按当前地址查找已保存 Key；探测不保存草稿。
- 宿主工具走查（设置/工具/依赖/分析器、能力目录、治理、历史、组件文档连续预览）由`pnpm test:host --live-host`在隔离DevEco复跑；Agent五项由`pnpm test:host-stream --live-host`用真实Workbench/ConversationPanel/ApprovalPanel驱动合成任务验证流式刷新、流式期间审批、取消停止增量和result校正，`protocol-2.0.mjs`用真实`build/node/bridge.mjs`子进程验证2.1拒绝2.0。合成任务证据必须标`method=synthetic-agent-task-host-ui`，模型传输由`model-stream.mjs`单独验证，不得写成真实模型或物理输入。证据清单在 `QualLensDebugKit/validation/evidence/`，`host-acceptance.json`（schema `quallens.host-evidence/2`）必须绑定当前插件 ZIP、Debug Kit HAR 与 CLI TGZ 的 SHA-256、宿主版本及六项证据文件（含 presentation 矩阵）；身份重绑只更新产物身份，不表示 host-ui 证据已重新捕获；`pnpm check:evidence` 只读汇总且缺证据时退出0，`pnpm check:evidence:strict`（或 `--require-host-evidence`/`--require-live`）缺证据退出2。live 记录只写状态/时延/错误码/是否观察到用量；`live-providers.mjs` 至少需要一个真实提供方`success`，无凭据提供方必须写明确`reason`并保持`skipped`，不得伪造成功。模型设置专项用 `host-tools.mjs --live-host --model-settings-focus` 在隔离宿主接本机夹具；获授权后可选 `--model-settings-live` 验证真实 DeepSeek。
- 工具参数和结果按登记 schema 核对；副作用必须有宿主动作绑定和同范围批准。签名票据绑定工程/目标/参数/工具版本/可执行文件hash/能力/配置世代，取消与过期票据不可用。资源锁保留至实际执行及清理结束；仅确认持有者本地进程不存在时回收，损坏锁、占用锁不自动移除。
- 按模型窗口与插件工作预算裁剪上下文；/compact 支持手动压缩，历史达到预算自动生成带原记录身份的派生摘要。会话投影原子写入 .quallens/agent/conversations，原始问题、回答和证据保留在原任务记录。摘要不能充当新事实或新证据。
- `.quallens/agent/threads` 会话线程最多100份；`external-*` 与 `ide-tool-*` 临时线程单独最多500份并按最旧回收，不计入会话额度；每线程日志8MiB、单记录1MiB；观察产物每份1MiB、总计16MiB/128份。日志记录输入、intent、result、checkpoint及终态，不保存隐藏思维链。恢复不改原字节，尾部不完整只读；取消任务不重启，未确定副作用必须先核验；只读观察只有经宿主重新验证才可复用，不直接恢复为质量缓存。
- Agent 接受输入时复制 Document/历史/上下文，报告输入身份包含模型配置世代；工具调用 ID 绑定本次 run。拒绝或不完整观察不能被模型最终回答升级为完成；工具参数按登记 schema 核对，正文裁剪后只接受实际展示的资料引用。原生化模型没有独立 citations 字段，最终正文只接受本轮真实证据 ID 的原样出现；未引用证据时保持不完整。报告记录 `modelMode`（native-tools/decision-json），推理协议状态不进入报告。
- 外部确定性调用复用ApplicationTools/ToolRegistry/ProjectRuntime；显式日志标为caller-supplied，不能冒充设备采集。非交互副作用返回requiresApproval，不提供自批参数。
- CLI普通输出在 pipe 或 `--format json` 下保持 schemaVersion1.0 JSON，并新增顶层 `task/spec/specHash/report/coverage/findings/verified/summary`；TTY 默认输出人类可读文本，`--format text` 强制文本。`quallens preflight [--product] [--appanalyzer]` 单入口输出代码/设计/上架/故障证据汇总与三段式结果，不提供模型参数。两种输出经过相同脱敏。完成/失败/不完整或待批准/取消分别退出0/1/2/130。`agent --events`使用Bridge2.1 NDJSON，`stream`增量与结构化事件分离；stdin仅接受steer/cancel。SIGINT/SIGTERM与EOF按各协议释放本次Runtime资源。
- CLI `serve mcp` 只暴露只读工具，stdout 仅 JSON-RPC。非对象或非法请求回 `-32600` 后继续服务；工具与资源请求共用单槽 FIFO，已受理请求合计最多64，超出回 `-32603`，ping/取消等控制消息旁路。`notifications/cancelled` 按 requestId 取消对应排队或执行中的工具请求并回 `-32800`，不影响其他调用，不发布迟到成功；重复在途工具ID拒绝。EOF等待已受理任务，shutdown或服务中断释放排队/在途工作并结束输入等待，服务中断状态为cancelled；不开放自批或写操作。
- CLI `fix preview|apply|revert` 只处理 safe-local fixPlan：每次重新扫描取最新计划，写入前核对 contentHash 与每条 expectedText，从后往前应用且拒绝重叠；`apply`/`revert` 默认只返回计划，必须 `--apply` 且真实 TTY 批准。备份写入 `.quallens/fix-backups`（最多20份），撤销要求当前内容仍等于应用后哈希；路径必须是工程内普通文件。`init` 复用发行包内 Hvigor 插件的 integrationPlan/applyIntegration，默认只预览，`--apply` 需 TTY 批准，可选 `--plan-hash` 防止计划漂移。
- CLI安装和配置命令默认展示完整计划，`--apply`只开启真实TTY确认；非TTY仍不执行。批准必须输入当次请求ID，参数不能携带自批值。构建product/mode覆盖只作用本次请求，不更改共享ConfigStore。
- `runtime install`仅接受本地已解包发行目录、精确`--release`和`--manifest-hash`；默认用户`~/.quallens/runtime`，`--home`可选独立安装基目录。不安装Node/DevEcoCLI、不联网、不改PATH、不执行npm生命周期脚本。固定10份资源及manifest逐文件校验，单包48MiB、知识24MiB、重型工具8MiB、其它4MiB、最多16份不可变版本；manifest hash表示明确输入身份，不是官方数字签名。
- 受管CLI暂存后执行有界`--version`自检，再原子更新state；调用包装每次冻结并核对活动版本，外部宿主可固定版本路径。`runtime use <hash>`切换后续启动，`remove`解除活动版本，完整旧版本及启动包装保留。恢复只清理匹配原包的部分stage，完整版本即使缺收据也不删除；损坏/用户修改阻断。未完成事务使用`runtime recover`显式审批，原包缺失时无法核对的部分字节保持不动。
- CLI doctor/帮助不要求HarmonyOS工程及整包知识加载；内置文档按需加载。项目扫描按当前产品范围枚举 `entry` 与依赖链 HAR 的 `src/main/ets` 及模块根 `Index.ets`，最多5000文件/32MiB，再经SourceReader单文件512KiB复核；现有Core继续保留全量覆盖和资源检查的证据边界。单文件扫描与当前IDE用例使用同一分析器。
- Bridge 的 `steer` 按原请求身份将文本补充交给 Runtime 队列，最多8条待消费、全程32KiB/64条；工具边界消费，重复调用指纹包含已消费输入版本。模型回答前有新输入则继续，取消和终态后拒绝补充。报告区分已消费与仍待处理内容；原生管道写入成功不等于远端已入队。
- 原生发送与停止独立；补充等待远端入队后仅清空未改动的同一草稿。事件展示最多160条，但所有有效事件仍参与审批/补充状态更新。审批卡绑定所属任务及票据，展示真实参数/目标/动作hash；展示状态不授予权限，终态或归档不可批准。
- 原生独立Runtime请求使用请求限定线程`ide-tool-<requestId>`，后台工具识别与手动操作不争用对话线程；Agent会话继续使用`ide`。线程隔离不放宽工具资源锁、审批或单工程Agent限制。
- 输入区可导入一个 16 KiB 以内的 UTF-8 文本/Markdown/日志副本；问题、附件和显式报告引用合计 16000 字符，超限拒绝。思考档位按模型能力展示，发送后使用本轮快照。当前报告引用必须符合输入身份。
- Bridge 绑定进程启动工程，拒绝 payload 指向另一工程；`approve` 仅接受原任务身份及待批准ID，原生入口不直接签发权限。任务流的审批卡与工具接线须使用该入口。已完成/取消请求身份每连接最多10000份，达到上限须显式重连。
- Bridge 2.1 的扫描大报告由 Hello `scanResultParts` 宣告能力，客户端按请求发送 `resultParts`。8 MiB 帧上限不变；超帧报告按 256 KiB 原始字节分段、单报告最多 32 MiB。分段和终态绑定原请求身份；接收端只在核对段序、总字节数、SHA-256 与终态后交付。未协商继续用单帧；超限显式返回 `RESULT_TOO_LARGE`，取消或断连丢弃未收齐数据。`bridge.mjs --live-large-report` 和 `host-tools.mjs --live-host --pressure-report` 使用同源 5,000 份快照验证传输与宿主显示。
- `validation/bridge-v21-cases.json` 是 TS `contracts.mjs` 与 JVM `validateBridgeConfig` 共用的协议样例。Hello 的 `coreVersion` 必填，未识别的 Hello 能力不阻断旧路径；Agent 补充拒绝空白和 NUL，16,000 上限按 UTF-16 单元。旧 1.0 报告的缺口和证据身份仍可读取。
- Crash 导入仅数据，不执行或落地解压附件；旧格式保持2MiB日志/8MiB ZIP，Kit保持16MiB ZIP/8MiB附件/32MiB解压/32项。会话、构建、bundle 与时间身份一致后才关联。
- 用户工程报告位于 `.quallens/runs`，最多100份有效报告，损坏记录排除；历史不恢复为当前 Inspection 或门禁缓存。
- 组件文档和示例依赖真实源码与 SDK；未知/不支持内容明确标记，HTML 离线且动态文本转义，预览由用户显式触发。`src/main/ets/quallens_examples` 的预览示例与报告导出产物是受管输出，不进入扫描或源码输入世代；重复预览、导出不得使当前报告失效，只有 ArkTS/TS 源码变化才推进源码世代。重新生成前只清理 `QualLens_*.ets` 旧示例，内容变化时先删除再创建同名新示例，同目录其它文件保持不动；存在未保存手动修改时拒绝覆盖。`oh-package-lock.json5` 只推进独立依赖世代：不进入配置或源码世代，使文档、工程配置、Crash 报告及证据引用保持有效；`scan` 与 `govern.*` 的资格同时核对依赖世代，锁变化仍使依赖图结果失效。证据面板可用性、证据引用、源码定位和原生预览共用 `findingEligible`，不得使用仅比较 runId 的独立判定。
- 文档同源输出 components.html、components.md、components.json（quallens.component-docs/1.0）。可生成示例同时带 @Entry/@Preview，方法仅点击后调用；Previewer 使用原示例字节。quallensVerifyExamples 临时登记页面进行实际编译，编译失败仅对日志点名文件判失败，其它保持未验证。
- 故障库 schema 为 quallens.fault-rules/1.0、版本1.1.0，直接机制/信号分类/静态风险/人工定位分别计数，JSON 与 Markdown 共享内容hash。规则新增 reproduce/impactScope：只写入官方原文明确给出的复现步骤和影响范围，空数组表示官方未提供，不以经验补写；团队 TEAM-* 规则可省略这两个字段。样例区分实际日志节选、官方案例与合成fixture，无真实样例时明确待采集。
- 内置库经 knowledge.rules 供 IDE/CLI/Agent 查询，读取绑定目录hash；quallensFaultRules 导出 .quallens/reports/fault-rules.json/.md。团队可在工程根 quallens.fault-rules.json 追加最多100条 TEAM-* 人工规则（schema/rules），不能覆盖内置规则或声明自动检测器，符号链接/损坏/超限直接失败。
- 静态规则0.6.0新增位图解码、动画布局、创建/销毁动画、销毁状态写入与async、定时器/Emitter清理线索。仅分析本组件和直接清理方法，配对出现不证明所有分支释放；图片未测尺寸，不能判定实际超限。评测 byRule 保留各规则分母、命中和误报，不能用开发回归宣称独立达标。
- 工程扫描解析 `extensionAbilities` 中 `type=form` 的扩展及 `$profile` 指向的 `form_config.json`，并从 `AppScope/app.json5` 的 `bundleType` 识别元服务，结果归入 `component-spec`。只核对声明与配置结构；模拟器已补证多尺寸声明、尺寸布局分配与表单数据传递，刷新定时器与 `onUpdateForm` 已接入但未观测完整周期；ArkTS 卡片内容渲染受模拟器 formrendererservice 缺陷阻塞；真机 2*4 静态渲染、`onUpdateForm` 刷新、卡片事件刷新（来源 add/update→event）与 `router` 打开应用已在 API26 物理设备通过（见 `validation/device-evidence/20261119-physical`）；本工程为普通应用，卡片随安装/卸载，免安装分发需元服务包与 AGC，不在本工程范围；预览与 2*2/4*4 尺寸布局仍未执行。

## 构建与验证

- **默认增量验收。** 先以最近已验证的提交或发行标签为基线，用 Git 差异列出本轮改动、直接调用方、共享契约和目标宿主，再逐项选择能证明改动行为的最小验证。共享协议、模型授权、版本或打包变化只把确实受影响的消费者和产物纳入范围；纯文档不跑功能回归。验证记录列出基线、改动对应的用例、结果和未覆盖边界。
- 不为验收当前改动而默认重跑 `pnpm test:all`、全页面展示矩阵、所有设备或全部性能项目。未受影响的能力标记“本轮未变更”，可引用带版本和来源的历史基线，不得写成当前候选实测。只有维护者明确要求全量，或共享基础发生无法可靠缩小的改动时，才说明扩大范围的原因并执行必要验证。
- 增量功能回归与正式发行资格分开。当前版本、四件套与渠道身份必核；单独定义的正式 CI、宿主或设备、性能门禁按发行规则核对已有证据。缺证注明缺口，不通过扩大无关功能回归、沿用旧候选身份或改写门禁补证。

- 源码开发需要 Node22.18+（`.nvmrc` / `.node-version`）；CLI 运行时入口仍接受 Node 22+。pnpm8.15.9、Gradle Wrapper9.1.0、Kotlin2.2.0；宿主目录来自 `DEVECO_HOME` 或本机发现。全部 pnpm 脚本先执行 `pnpm preflight`（`scripts/node-version.mjs`），低于 22.18 输出 `NODE_VERSION` 并退出1；CLI `main.ts`/`launcher.ts` 在进入业务分支前检查 Node 22+，不落入通用启动失败。
- `pnpm check` 执行产品类型检查、依赖边界及 Git 跟踪范围检查；`pnpm build:dist` 依次执行 `build:dsh`、`build:ide` 和打包，生成 IDE ZIP、CLI TGZ、Debug Kit HAR 与 DSH 插件 TGZ。`build:node` 先生成确定性 HAR，确保 IDE 内嵌最新 HAR；`pnpm release:receipt` 从当前 dist 生成四件套发行回执。发行命令与凭据约定见 [用户文档](docs/user/README.md#发布到-atomgit)，平台结果写入 `dist/quallens-<version>/publish-receipt.json`。
- **双阶段发布**：按 [QualLens 双阶段发布规则](docs/internals/release-policy.md) 执行。先确认本轮版本，再同步所有随包 README、插件说明和现行使用文档，并在发行前核对最终包内的实际内容。公开发行正文按该规则分节描述实际变更。候选仅在 AtomGit、Gitee、GitHub 发 `vX.Y.Z-rc.N` 预发行及产物；正式版在三平台发 `vX.Y.Z` 正式发行及产物，并在同一批次发布 npm、OHPM、IDE 插件市场。
- **发行准备与执行**：候选与正式各用绑定版本、提交、发行说明、渠道和产物哈希的准备回执，正式保留完整 CI、宿主/设备、性能门禁。真实 TTY 下的 `release:all --apply`、`release:atomgit --apply`、`publish:dist --apply` 只消费已冻结的准备回执；缺证或身份失配先返回准备，不在执行阶段重建或重跑门禁。逐目标核对实际发布结果，单平台成功不代表整批完成。
- 构建、发行打包及读取发行资源的验证必须串行；build:ide内含bundleCore，共用build/node，不与build:node或--bundle验收并行。
- 0.8 起完整发行检查必须复算 REL-01 清单：`pnpm performance:gate --release <清单>` 按同一候选与同条件基线核对原始证据，缺测或身份失配返回 2，齐备但不达标返回 1，齐备且达标返回 0。专项或仅从源码构建的诊断样本不能替代发行结论；宿主专项与长测必须串行使用唯一验证工程。
- REL-01 离线 Agent 本地峰值上限为 30 ms，工具调度 P95 取 50 ms 与同条件基线 P95 的 110% 中较小值。DevEco EDT 峰值上限为 100 ms。宿主首屏 P95、Bridge 冷启动峰值与热启动 P95、报告取消峰值、Hvigor 复用峰值采用毫秒容差：允许的增量取该容差和基线 10% 中较大值，总耗时仍受绝对上限约束。正反序分别复算。指标与容差见[性能与稳定性验证](docs/performance.md)。
- `scripts/build-knowledge.mjs` 校验并读取仓库内知识快照。维护者仅通过 `pnpm knowledge:import <资料目录>` 显式更新来源；同时提交快照与清单，不手改生成数据。跳过依赖、生成索引、操作脚本和符号链接；拒绝正文中的 LFS 指针，保留收录/跳过清单。压缩包24MiB/解压100MiB上限。错误码按压缩分组索引，普通查询只解压命中分组，覆盖统计只读目录，完整目录按原顺序读取；每次查询或完整读取的分组解压总预算为64MiB，保留旧包读取兼容。
- `scripts/build-kit.mjs` 在唯一工程 `packages/QualLensDebugKit` 用官方 CLI 构建 debugkit HAR，缓存核对源码/工具/插件身份及 HAR hash；不复制第二个 HarmonyOS 工程。
- `scripts/package-dist.mjs` 校验实际文件、manifest、内嵌资源与包身份，拒绝缺失、过期或多余内容。
- `pnpm install:ide`优先安装dist中的最终插件ZIP；仅无发行包时回退单独build:ide生成的ZIP。可用`--zip <绝对路径>`显式指定本次构建，安装输出ZIP SHA-256避免误验历史包。清理中间缓存不影响已保留发行包的安装，旧插件备份与失败恢复保持有效。
- `build/node`含CLI入口`quallens.mjs`及受管启动包装`launcher.mjs`；IDE 与 CLI TGZ 使用同一份 10 文件资源 manifest；显式生成的 Agent 接入包复用同一资源。CLI TGZ的package.json通过bin注册quallens，运行资源位于runtime/，无在线依赖及安装hook，使用npm从本地产物安装。构建依据实际esbuild输入收集第三方JS依赖许可原文并追加到随包NOTICE；标准包不内嵌Node/外部CLI，SDK不分发。Memlab只开放离线分析，安装使用`pnpm install --frozen-lockfile --ignore-scripts`。
- `package:dist --offline-archives <目录>`额外生成当前macOS/Linux平台完整离线ZIP，保留已验证的依赖归档、Node二进制/许可、同源runtime、校验清单和无Node启动脚本；仍要求TTY批准。更新推荐版本须先验证官方候选，再用`packages/toolchain/refresh-manifest.mjs <npm生成的lockfile-v3>`生成依赖清单，拒绝安装脚本、非官方源及未核验平台依赖差异；安装记录固定到receipt并逐文件校验。
- 默认发行目录包含四类产品：IDE ZIP、CLI TGZ、Debug Kit HAR、DSH 插件 TGZ，以及 `dsh-market-index.json`、`checksums.json`/`SHA256SUMS` 校验清单；完整离线包为可选补充。Agent接入和接入 ZIP 不再作为默认产物，相关打包函数仅保留给显式验证或独立需求。`distribution.mjs`验证npm本地离线安装、命令启动、检索、单份JAR资源及搬移至含空格路径。AtomGit 发行脚本只读取 `ATOMGIT_TOKEN`，不落盘令牌；标签、Release 与同名附件按幂等处理，缺失附件补传后核对列表。
- 修改前读取最近 AGENTS、Git 状态与相关 Diff，保护既有产品改动。修改后按影响范围验证，不以删除测试或降低断言制造通过。
- IDE、Hvigor、Debug HAR 必须共同使用 `packages/QualLensDebugKit` 这一工程验证；不得在仓库内其它位置、系统临时目录或用户目录创建第二个 HarmonyOS 验证工程。需要 Entry、fixture 或设备验证能力时，只能在该工程内增加真实模块和源码。
- 最低宿主/API20运行、UI、Heap/Profiler及独立指标不能由类型检查和构建结果代替。
- Gradle原生验证入口为validateConversation、validateModelMigration、validateBridgeConfig、validateSessionInteraction、validateQuickFix、validateNativeComponents、validateBundleResources、validateNodeBootstrap、validationHostStream。BridgeConfig默认使用当前Studio Node及本次build/node/bridge.mjs，可由QUALLENS_VALIDATION_NODE/BRIDGE覆盖。NativeComponents在未显示native peer上检查首页七任务、设计审阅/UI 设计需求卡/发布素材页面、审核材料路径与AI门控、检查/故障/文档流程页、历史、运行调试、单一设置页四个页签及旧高级面板；运行环境诊断从首页弹窗进入，在260/460/920宽度、100/125/150%字号、深浅色下检查按钮几何与可见性；`QUALLENS_NATIVE_SNAPSHOTS`输出页面截图。该检查不能替代真实宿主AllIcons、滚动条动画、IME候选、读屏和Undo/Redo验证；其中 IME 候选与读屏字幕已由 `p4-host-physical` 在隔离 DevEco 261 逐项留证。DevEco 262+ 按项目决策默认通过（未在本机执行）。
- `validationHostEnvironment`验收JAR只附加到明确PID、隔离配置及隔离用户目录的DevEco，参数为PID/OUTPUT/CONFIG/PROJECT/ISOLATED_HOME/ARCHIVES；操作唯一工程和临时受管依赖，不进入产品分发。
- `validationHostTools`及`validation/host-tools.mjs --live-host`启动隔离DevEco，复用唯一工程，验证三轮工具页动作、真实Bridge终态与组件文档连续两次原生预览（受管示例写入后报告仍有效、第二次预览不产生STALE）；测试自产示例在结束时清理。每次定位当前可见控件并重新获取标题动作上下文，不依赖AX窗口缓存；host-tools 自身不能宣称物理点击、读屏或外部自动化服务已修复；物理输入与读屏结论只以 `p4-host-physical` 的截图/AX 证据为准。`VisibleCardPanel`只从无障碍树排除隐藏页，仍保留其草稿。
- 宿主工具验证执行真实工程治理并切换可读结果/技术详情。`--presentation`扩展首页、设置各Tab、工具分组、知识、候选、文档、结果/详情与历史的实际尺寸/字体/已安装主题矩阵，记录主题清单；高对比主题仅在宿主提供时检查。`--inspect`可保留隔离窗口，写入该次输出目录的`inspection.done`结束；最长10分钟，最终仍停止自产IDE并按请求ID清理自产线程。
- `validationHostAgent`及`validationHostPresentation`仅构建验收Agent JAR，不进入发行插件。附加时必须显式指定PID、全新输出目录、隔离IDE配置目录及唯一工程，拒绝个人配置。分别调用真实工作台/Bridge与平台Undo、改变真实浮动工具窗的宽度/主题/字号后恢复。面板绘制截图及可访问名称不证明物理IME或读屏操作。
- `pnpm test` 运行产品源码的基础回归，`pnpm test <入口.mjs>`选择专项，`pnpm test:dsh`验证DSH投影与CLI边界，`pnpm test:ide <任务>`运行Gradle原生验证，`pnpm test:live`执行真实提供方探测并写`live-providers.json`；`quickfix.mjs`覆盖safe-local预览、应用、重跑和撤销，`api20.mjs`覆盖多种写法在API20/API26下的解析与矩阵一致性，`diagnosis.mjs`覆盖显式无模型策略、崩溃工具收窄、统一诊断聚合、截断与取消，`model-stream.mjs`覆盖SSE文本/推理增量、多工具调用累积、截断不执行、tool_call_id回传、引用缺失、流式取消、原生压缩摘要、能力覆盖、首响应/空闲超时、HTTP错误与用量，`evidence.mjs`覆盖证据门禁的默认/严格模式、包哈希失效与证据文件缺失，`evaluate.mjs` 入口先核对输入/来源/冻结真值和评测声明，未满足资格退出2。作者自建回归不能充作双80%达标数据。
- `validation/release-evidence.mjs`只生成静态审计和体积证据：对照用同源码、同Release配置及工具链并禁用Kit；体积证据绑定候选`contentHash`、`policyIdentity`、两包展开字节数及原件哈希。静态审计记录`deviceRun=false`。`behavior`需另交绑定同候选与策略、哈希可核验的`device-runtime`回执；缺失时ReleaseGuard阻断。设备矩阵和生产行为回执各自验收，模拟器结果不能替代真机。
- 正式评测套件使用quallens.acceptance/1.0，ArkUI/Crash/Harmony三个独立名单与API/场景最少数量协议单独冻结、复核及排重。发现按实例、定位按阳性案例全部真值位置一对一匹配；未完成/缺失不移出分母。结果从hash绑定的QualityRun提取，异构Harmony报告需另附独立盲审提取及原件指针，校验不认证人员身份或语义正确性。单名单无双80结论，资格/结果缺失门禁为null；冻结不改写truthHash。
- 专项入口带选项时使用`pnpm run test <入口.mjs> <选项>`，避免pnpm快捷命令消费参数。`deep.mjs`覆盖内置深度分析、路径与身份边界；`--live-map`核对唯一工程真实编译映射，`--trace <文件>`读取显式采集Trace，`--bundle`验证真实CLI Worker。资料格式/算法回归不能充作准确率或真机功耗验收。
- `governance.mjs`覆盖治理分析及源码/资料身份；`--bundle`验证CLI命令和共同Worker结果，`--live-project`运行唯一工程八项分析并读取已有真实HAP。实测调用仅清理按callId核验归属的自产线程；不清除开发曝光账本或其他任务记录。

## 开源与交付门禁

- 项目品牌统一为 QualLens / 质镜；包作用域 `@quallens/*`，CLI 命令 `quallens`，数据目录 `.quallens`，环境变量 `QUALLENS_*`。不保留旧名称兼容别名。
- 根目录必须保留 `LICENSE`、`NOTICE`、`CONTRIBUTING.md`、`SECURITY.md`、`CODE_OF_CONDUCT.md`、`CHANGELOG.md`、`PRIVACY.md`、`THIRD_PARTY_NOTICES.md`、`sbom.json` 和 `docs/legal/` 下的数据处理、模型许可与发行说明。
- `pnpm check` 必须包含边界、仓库链接、敏感信息和开源材料检查；`pnpm test:all` 运行完整Node/ETS回归（SDK用例需要真实DevEco）；无SDK CI使用`pnpm run test:all --portable`，显式列出未执行SDK入口，不计为通过；`pnpm benchmark:runtime` 只作为冒烟基准，不能代替大型工程或长时稳定性结论。
- HarmonyOS 工程 `build-profile.json5` 的 `signingConfigs` 必须为空；证书、私钥、`.p12`、`.p7b`、`.key`、设备序列号和模型凭据不得进入 Git。
- `.gitignore` 不得拦截 `docs/**`、`tests/**`、`*.md` 和常规测试文件；只忽略构建产物、发行包、依赖和一次性验收材料。
- 内置知识语料保留原始路径、内容 hash、来源和上游许可原文；`check:licenses` 校验开源材料与 SBOM 完整性。
- AtomGit CI 入口为 `.gitcode/workflows/ci.yml`，GitHub 镜像入口为 `.github/workflows/ci.yml`，均调用 `scripts/ci-verify.mjs`。API26 SDK 可选：有 SDK 执行完整回归，缺 SDK 执行 portable 并明确记录跳过；已执行检查和发行源码身份校验必须通过。宿主、设备和 live 模型验证单独执行并绑定当前产物身份。
- `packages/QualLensDebugKit/largefixture` 是独立大型验证 HAR 模块，不进入 Debug Kit 发行 HAR。基线保留 1,000 个生成组件；`pnpm large:generate --count 5000` 可扩展到 5,000，`pnpm benchmark:large --count 5000` 生成、扫描并恢复基线，`pnpm soak:large` 做重复扫描稳定性冒烟。
- 大型工程扫描必须返回有界结果和 `incomplete` 缺口，不能因发现数过多整体失败；宿主治理回归使用大型夹具时必须保留真实任务终态，不缩短范围或伪造完成。
- 发布门禁不设独立复核项，也不要求外部独立复核人、独立复核记录或 `reviewer-record.json`；`review:prepare`、`review:audit`、`--review-record` 与 `acceptance:gate --record` 已移除，不得重新引入为发布前置条件。课题 4 的双 80% 指标要求保留，由当前自建验收评测报告的 `gates.double80` 及能力矩阵 `p3-topic-accuracy` 证据证明。

## 单一验证工程规则

- 工程扫描将本地 Native 声明包作为依赖上下文。只读取工程内已声明的 `lib*.so` 包清单及其 `.d.ts` / `.d.ets` 入口，并将两者身份纳入范围与缓存；不将其作为应用模块，不读取 Native 二进制或扩大 C/C++ 扫描范围。声明不符、缺失、越界或变化时保留缺证。
- 唯一验证工程根固定为 `packages/QualLensDebugKit`。DevEco IDE 打开工程、IDE 插件接入、Hvigor 插件接入、Debug HAR 构建和消费、模拟器与真机安装运行必须基于这一工程及其产物。
- 持久验证源码、fixture、页面和模块属于该工程；覆盖产品功能所需的验证内容应在其中持续维护，不得为不同链路复制或另建工程。
- 任务过程中的候选源码副本、一次性脚本、采集日志、截图、报告、索引、归档、HAP/HAR/ZIP、临时签名副本和构建缓存属于中间产物，不得混入持久验证源码。
- 中间产物优先写入系统临时目录；确需写入工程时落在已忽略的构建或临时目录。完成后停止本次持续验证进程并清理临时资料；用户明确要求安装或交付的发行包可保留在 build/dist。

## 强制收尾：中间产物零遗留

- **每次开发、修复、构建、测试和验证结束前必须清理。** 确认已无后续用途的中间产物、候选源码副本、一次性脚本、临时计划、日志、截图、报告、解包文件、旧版或重复发行包、可再生缓存及其旧归档直接删除，不保留归档、备份或迁移副本。仅保留当前交付、运行、构建或验收追溯仍需要的文件。加入 `.gitignore`、不提交 Git 或移入仓库外均不能代替删除；清理范围包含本次创建的系统临时目录。
- 开始任务时记录已有文件和本次产物归属；临时产物使用可识别的独立目录，脚本通过 `finally` 或退出处理收尾。成功、失败和取消均须清理；中断后再次继续时先核对并处理本次遗留，不得静默累积。
- 删除前检查实际目标、归属与用途，只处理本次创建或已确认废弃的内容，并按权限要求取得确认。先停止本次启动的进程，再恢复本次临时修改的配置并清理产物；不得跟随符号链接、越界遍历、仅凭后缀批量删除或清空其他任务的目录。
- 产品源码、持久回归测试和唯一验证工程的 fixture、必要构建工具、依赖与锁文件、固定知识资源、正式文档、用户配置及凭据不属于无用中间产物。用户明确要求交付的有效发行物、仍用于验收/追溯的证据及未完成事务的恢复材料按既有规则保留，不得借清理删除或改写。
- 最后一次构建、测试或复验生成的中间产物也须在交付前删除。清理后核对 Git 变更、受管的忽略/临时目录与必要交付物，报告已删除的产物类别及保留项。不为验证清理再遗留输出；删除失败或仍有待清理内容时必须明确列出阻塞与处理条件，交付结果不得依赖已删除的临时文件。

## Git 与清理边界

- 每次发布只在当前分支、发行入口和验收材料中维护最新版本。更新安装示例、发行包、回执和两份官方材料，移除已被替代的说明、重复产物和无消费者代码。旧版本通过 Git 标签和已有发行页追溯；仍参与兼容、计分、来源追溯或合规的文件按实际用途保留。
- Git 保留产品源码、固定知识资源、许可证、依赖锁文件、必要构建工具和正式文档。README.md 只承担产品门面（定位、安装、能力、文档地图、已知限制），不写内部验收进度；当前状态以 `docs/acceptance/STATUS.md` 为准，FAQ 位于 `docs/faq.md`，内部产品设计、技术方案、里程碑与验收报告位于 `docs/internals/`。文档结构或事实口径变化时同步更新 `docs/README.md` 与 `docs/_generated/facts.md`（由 `pnpm docs:facts` 生成，`pnpm check` 校验）。范围扩大后不沿用旧权重，不能将估算当验收。正式合同与构建不依赖工作区外产品分析目录。
- `packages/QualLensDebugKit` 内用于 IDE、Hvigor、Debug HAR 的持久验证源码、fixture、消费页面和必要配置可以进入 Git；其它位置不得新增第二套验证工程或重复 fixture。
- 一次性验收资料、临时计划、日志、截图、HAR/HAP/HSP/ZIP、临时脚本和候选源码副本不进入 Git；当前任务完成后删除。`docs/internals/` 下的技术方案、里程碑计划、产品设计和验收报告是长期文档，不属于临时计划；验收报告只记录脱敏结论及验证命令，不复制原始现场。
- `.gitignore` 显式允许根级产品构建/维护脚本；统一工程内的 Entry、Instrument Test 和验证 fixture 是持久源码。`pnpm check:repo` 检查已跟踪及未提交源码的文档链接，拒绝失效/仓库外本地链接及 Git 中仍跟踪的被忽略文件。
- `pnpm clean` 只清理明确登记的构建目录、dist 和可再生缓存，保留正式文档、知识源快照、依赖、`.idea`用户配置及唯一工程持久验证源码；未跟踪的规则/文档、源码目录、忽略的脚本和 `.quallens` 报告不能凭名称、后缀或忽略状态自动删除，须由创建者核对归属后逐项清理。`--dry-run`预览，`--keep-dist`保留发行目录，`--dependencies`可删除依赖；目标身份或保护状态变化时以 `CLEAN_TARGET_CHANGED` 阻断，不把跳过项报告为清理成功。清理后源码调试需重新构建。不得跟随符号链接或遍历仓库外目录。
- 清理不授权提交、推送、合并、安装或发布；这些动作需要对应的明确授权。
- AGENTS 仅保存当前有效契约，不累计验收流水账、个人路径、凭证、设备标识或未经验证的结论。
