# OHMate

面向 HarmonyOS 开发的本地质量工具。IDE 候选已实现扫描、组件文档、Crash 分析和工程质量接入，并在本机 DevEco 26.0.0.821 验证原生主流程、生命周期和边界。完整36项验收尚未完成。

开发范围与唯一任务状态见 [任务清单](./OHMate-IDE-MVP任务清单.md)，实现边界见 [IDE 方案](./OHMate-IDE插件实现方案.md)，协作规则见 [AGENTS.md](./AGENTS.md)。

## 本地开发

Node 22+、pnpm 8.15.9。Gradle Wrapper 9.1.0，Kotlin 2.2.0；插件编译目标 JVM 21，绑定本机 DevEco 261 SDK。

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm test:ide
pnpm build:dist
```

设置 `DEVECO_HOME` 为真实 DevEco 安装的 `Contents` 目录；macOS 开发脚本默认发现 `/Applications/DevEco-Studio.app/Contents`。运行时显式Node路径不存在、不可执行、版本不足或查询超时会报错；留空时从当前宿主和PATH发现Node22+，也支持显式 `OHMATE_NODE`。ArkTS解析器从工具链读取，不随ZIP分发；可通过 `OHMATE_ARKTS_PARSER` 指向已安装ETS TypeScript包目录。

HAR编译另需本机官方 `devecocli` 与API26工具链；知识资料需要 `OHMATE_SKILLS_ROOT`（默认上一级工作区`.trae/skills`）。首次构建会解析锁定依赖，离线重建要求本机缓存已具备依赖。构建插件/HAR无需设备签名，运行设备Demo需单独配置签名。

`pnpm build:dist` 生成 `dist/ohmate-0.1.0/`：DevEco插件ZIP、独立HAR、无IDE接入ZIP及SHA-256清单。打包会校验实际文件、Core manifest与JAR内嵌资源，拒绝过期或多余输出；详细命令、构建前提和目录说明见[维护指南](./docs/maintenance.md)。

`pnpm clean --dry-run` 查看生成目录，`pnpm clean` 删除构建/测试缓存；默认保留依赖与最终`dist`。`pnpm check:repo` 校验文档链接、命令入口和归档证据哈希。完整验收需单独运行 `pnpm verify:ide`，存在历史包身份或未完成项时仍退出1。

## 本机安装与使用

`pnpm install:ide` 将 ZIP 解包到当前 DevEco 用户插件目录，已有 OHMate 目录或直接安装的 JAR 备份到插件目录之外，重启宿主后生效。它不修改 DevEco 安装目录。也可使用宿主“从磁盘安装插件”选择 ZIP 或发行 JAR。Core 已嵌入 JAR，启动时校验并释放到本机缓存，缺失或损坏的缓存会自动修复，无需另装 Core。Node 22+、SDK 与可选模型由 DevEco 和本机提供。

打开 `.ets` 文件，在右侧 OHMate 使用“当前文件”或“工程扫描”，双击 Finding 定位。自动检查分析未保存 Document；有效缓存由 Inspection 展示。“移除重复属性（OHMate）”只处理相邻相同字面量属性，提供原生 Diff 预览与可撤销写命令。

工作台以对话为主，800逻辑px及以下将历史收为抽屉；新会话、历史、组件文档和设置使用 IDE 工具窗口原生顶部工具栏，四个入口持续可见，无需鼠标悬停。首页欢迎区居中，仅保留六个任务入口与使用指引。设置和组件文档进入带统一返回图标的二级页。输入区模型选择与发送按钮同一行右对齐，模型选择器紧凑限宽；输入框采用圆角留白，获取焦点后高亮边缘，切换模型或发送时保持焦点提示。常用图标使用宿主标准图标。工程产品、配置/接入/同步/构建通过工具 Tab 或命令访问。键入 `/` 自动选择命令，`@` 过滤工程文本文件，上下键移动、Enter选择、Esc关闭，⌘/Ctrl+Enter执行。选中的命令和文件以可移除标签显示，移除文件同时清除引用与未完成加载。结果卡片按内容增长，正文单一滚动。执行与取消绑定当前显示的任务，重试复用类型与输入；历史可查看后台任务和只读归档。

当前四入口常显、图标与输入框焦点外观见[验证记录与截图](./docs/acceptance/IDE-toolbar-focus-20261030/README.md)。截图改版、设置即时保存与单JAR Core见[先前记录](./docs/acceptance/IDE-ui-bundle-20261030/README.md)。先前设置 Tab/弹窗、标签、九维质量及中英文候选见[工作台优化验证](./docs/ui-polish-2026-10-30/README.md)。输入区、二级设置与组件文档的先前候选见[工作台验收记录](./docs/ui-workbench-2026-10-30/README.md)。[先前参考网页改版](./docs/ui-reference-2026-10-30/README.md)保留其候选身份和验证范围。

`/scan current`、`/scan project`、`/docs`、`/context`、`/integration`、`/build`、`/crash`、`/cancel`、`/retry` 以及 `/settings`、`/memory`、`/rules` 已实现；非支持命令显示错误。`@` 支持工程内ets/ts/json5/md文件；旧引用必须重新选择。扫描按结构/状态/属性筛选，阅读、Evidence与契约详情均可返回。设置按模型、工具、记忆、规则、关于拆为 Tab，模型页顶部新增，列表卡片独立编辑、删除及切换。模型、工具路径和上下文表单在原生弹窗中编辑，校验保存后立即持久化，取消或失败保留原配置；启停开关即时保存。支持最多16组本地模型、工具自动识别及工程记忆/规则（每项16KiB）。工具页提供工程操作，关于页显示 Core 状态与重新连接。插件界面自动采用 IDE 的中文或英文界面语言，随宿主深浅主题和字体缩放调整；原始源码与 Evidence 保留原文。

组件文档提取components/utils中的组件声明及公开工具方法，包含函数声明、箭头/函数表达式、公开类方法/函数字段及对象方法。目录提供全部/组件/方法筛选与搜索，HTML正文分区并离线高亮；安全组件使用DevEco原生`@Preview`，方法使用独立`@Entry`页面，点击后调用真实导出并显示基本类型/Promise结果或异常。失败保留旧目录，长名称与代码行支持换行。外部重导出、动态调用和无安全示例的形态会保留不完整说明。工程记忆和规则只作为Crash建议和Agent参考，不改变扫描规则或日志事实。

直接输入问题或使用`/ask 问题`进入多轮分析；命令标签与正文同行，Enter发送、Shift/Alt+Enter换行。会话显示用户/助手消息与可折叠工具过程，取消和重试绑定当前任务。Agent可组合知识检索、源码定位/读取、配置检查、单文件扫描/文档、已有构建日志及Crash/性能信号分析；不执行任意Shell或直接写源码。每Bridge一个Agent，最多10轮/180秒，输出、历史与源码快照有上限。

设置→模型→实验功能可启用默认关闭的TRAE CLI测试通道，并配置路径、模型ID及测试连接。启用后输入区可选择TRAE CLI；使用CLI自身认证，插件不保存凭证。当前问题、引用源码、知识片段及启用上下文会先脱敏，再交给CLI及其模型服务。默认本地模型仍仅允许数字回环地址。

构建时从`OHMATE_SKILLS_ROOT`（默认上一级工作区`.trae/skills`）生成`knowledge.json.gz`，相关Markdown去重并保留来源hash与行号，同时纳入已核对哈希的官方DevEco检查/预览正文。Skill指导与引用原文分开，构建机器需具备资料根；模型运行时无需安装Skills目录。原生会话和真实TRAE连接证据见[扩展验收](./docs/acceptance/IDE-expansion-20261030/README.md)。

工程扫描显示九个质量维度：组件嵌套、状态更新粒度、SDK通用属性支持、页面静态性能风险、组件规范、依赖质量、ohpm静态体积、多语言完整度和深浅色覆盖。未保存资源与配置参与输入身份，锁文件、本地HAR/HSP及资源按有界范围读取。维度分别显示已检查、风险、部分覆盖或缺失，并提供风险分布图。静态分析不代替真机Trace/帧率、最终HAP体积、漏洞/许可证核查、翻译语义或设备对比度验证。

Crash 接受 UTF-8 faultlog、版本化 JSON Case 或受限 ZIP，只读数据，先脱敏再展示/分析；50 条独立故障机制（43 JS、7 Native）含来源版本、匹配证据、排除与验证建议，另保留 28 条不计入机制数量的信号分类。Native 支持 GWP-ASan 明确内存错误及精确运行时 fatal；原始责任模块仍需现场符号与调用链。`pnpm verify:knowledge` 核对来源快照、逐项正反例和必要证据。模型设置只允许 `127.0.0.1` 或 `::1` 的本地 OpenAI-compatible endpoint；SDK 与模型不随附。未配置模型时仍返回事实、缺失与知识候选。

Debug Kit schema1问题包可直接交给Crash入口：整包CRC/SHA、会话/构建/时间身份校验后展示真实Crash、落盘轨迹及附件清单，支持原生阅读和JSON/Markdown/HTML导出。零Crash包明确仅有轨迹，多Crash包要求在Kit选择单次故障再导出；原始Heap等附件保持只读，不执行或自动送模型。Kit问题包与旧schema1.0 Case分别使用自己的冻结限额，见[支持矩阵](./docs/support-matrix.md)。

质量接入支持预览、后台应用、重复检查、候选内容升级、撤销及冲突保留；接入后请自行保存，再执行“依赖同步”，真实ohpm安装完成后才运行Hvigor同步。失败、取消或输入变化不显示可用。构建拒绝未保存输入，高风险在CompileArkTS前阻断；构建期间输入变化显示不完整。Commit默认提示，`commitPolicy: "block"` 才阻断；真实提交面板、异步和旧回调及异常取消已验，仅执行检查，没有Git提交。

既有Inspection、预览/修复/UndoRedo、文档导出、生命周期、接入同步和Commit异常证据按各自版本保留。当前候选已完成类型/边界、核心与Kotlin回归、知识来源复核、真实本地模型、干净重建、双安装、四项未保存自动检查、组件原生Preview像素、方法真实调用与Web五阶段冻结预算验证。原任务清单仍为33/36，旧包验收不换绑新包。交付文件、精确包身份与剩余缺口见[最新候选验收报告](./docs/acceptance/IDE-expansion-20261031/candidate-report.md)。完整设备矩阵、前台输入法、原始Heap、Profiler解析、最低宿主与独立扫描/Crash双80%仍未完成，不能声明完整验收通过。

## 验证

真实消费 fixture 在 `tests/fixtures/OHMateIdeFixture`，由工程创建 Skill 生成，API 26 是本机 SDK 自动选择结果；不代表 API 20 兼容。

验收记录见 [证据索引](./docs/acceptance/README.md) 与[任务状态](./OHMate-IDE-MVP任务清单.md)。合成单元测试、ZIP 构建、安装落盘、真实宿主操作和官方独立指标分别留证。大型JSON证据已无损压缩，读取原文及哈希校验方式见[维护指南](./docs/maintenance.md#验收证据)。

`pnpm test:integration` 验证接入/缓存边界；`pnpm verify:hvigor` 在临时真实工程验证任务图、质量任务、缓存、4个示例、项目及模块阻断/构建、alternate产品release，以及身份变更、真实失败编译/缺依赖/取消。原始输出见 [Hvigor 证据](./docs/acceptance/IDE-025-033/README.md)。

`pnpm verify:kit-build` 验证真实单Entry/HAR的构建隔离及daemon切换。配置使用`qualityChecks.enabled`和`debugKit.enabled/productionProducts`；`OHMATE_DEBUG_KIT=auto/on/off`不能绕过生产策略。新增`ohmateBuildPolicy`、`ohmateReleaseGuard`和`ohmateGate`；标准release在签名前检查五层证据，缺少设备行为或体积基线时明确阻断。证据路径为`.ohmate/release-evidence/<产物contentHash>.json`，报告在`.ohmate/reports`。当前官方ohpm会更新模块锁文件的Kit条目，详见[实际构建证据](./docs/acceptance/IDE-expansion-20261030/README.md)。`pnpm verify:har-consumer`以无Kit源码模块的独立工程验证随附HAR消费，设备行为仍需单独验证。

`OHMATE_DEVICE_PROJECT=<已签名同源码工程> pnpm verify:kit-device`运行HAR原生平台测试并核对实际用例报告。`pnpm verify:kit-ui <suite>`使用同一变量运行Demo原生交互，支持`network`、`fallback`、`replay`、`storage-read`、`storage-clear`、`storage`、`storage-delete`、`table-reset`、`plugins`、`diagnostics`、`lifecycle`、`entry-interaction`、`web`、`heap`、`picker`、`crash`、`native-crash`、`presentation`、`display`、`logs`、`info-timing`、`components`、`component-observation`、`environment-recovery`；先通过官方CLI安装当前Demo，并启动`node scripts/demo-runtime-server.mjs`及HDC反向18765端口转发。进入面板的套件在初次使用时点击“启用调试”；原生测试安装可能重置Demo沙箱，不能假设旧设置仍存在。一次只执行一个suite；两类`crash`会在确认后终止并重新启动测试Demo，`picker`会将问题包保存至模拟器Documents目录，`storage-delete`删除Demo明确注册的测试记录并重启恢复示例数据。输入法首次同意页会阻塞文本输入，不自动同意。当前通过范围与原始文件见[设备记录](./docs/acceptance/IDE-expansion-20261030/runtime-device/README.md)，存在入口不代表该范围已通过。

`OHMATE_DEVICE_PROJECT=<已签名同源码工程> pnpm verify:kit-startup-device`在独立fixture验证自动接入和Release五层，临时替换同一测试应用，完成后需用官方CLI恢复Demo。`node scripts/verify-kit-overhead.mjs collection|panel|web`使用同一变量和已启动的Demo分别测量采集、面板与Web增量；`pnpm exec tsx scripts/verify-kit-loading-overhead.mts`验证同源码Kit排除/初始化对照。测量期间不要并发操作设备，预算在运行前冻结，原始输出在`build/kit-*-verification`、`build/kit-startup-device`、`build/kit-overhead`和`build/kit-loading-overhead`。

发行HAR由`scripts/build-kit.mjs`在独立源码副本调用官方CLI生成，保存为`build/kit-distribution.har`，不沿用开发工程的增量编译产物。缓存按复制输入、CLI版本、Hvigor包与构建脚本校验，命中后仍检查HAR原始hash。

`node scripts/verify-repro.mjs` 从没有构建输出的源码副本，用锁定离线依赖重建ZIP。逐包校验原始manifest，并核对字节码、资源和声明完全一致；官方HAR的归档时间/所有者与SourceMap对象键顺序可变，SourceMap按全部字段和数组核对，ZIP不承诺字节相同，其余分发/JAR条目逐字节一致。`pnpm verify:ide` 检查实际ZIP、manifest、原始宿主证据和任务状态；仍有未完成项时退出1，机器报告为 `build/ide-verification/result.json`。`pnpm evaluate <manifest.json>` 执行运行前冻结的评测，开发集退出1；格式见 [评测协议](./docs/evaluation-protocol.md)。

宿主验证使用独立测试插件，只在显式临时工程启用，未进入发行ZIP。复现命令与前提见 [宿主验收](./docs/acceptance/IDE-host/README.md)。隔离回归使用真实工程副本；用户正常宿主的重启加载单独留证。

`OHMATE_HOST_PROJECT=<临时工程> node scripts/verify-host-integration-sync.mjs` 验证后台事务、同步、冲突和取消；随后运行 `scripts/verify-host-performance.mjs` 核对 [冻结预算](./docs/acceptance/IDE-host/performance-budget.json)。真实业务工程性能输入为只读源副本，未修改或运行原业务工程；内部预算不等同官方验收指标。

接入包随附`bridge.mjs`、`hvigor-plugin.cjs`、`restore.mjs`、知识资料、`ohmate-debug-kit.har`、许可证和哈希清单。解包后运行`node restore.mjs <工程根> apply <product>`只预览质量接入；加`--kit-modules=entry`可接入真实模块的Kit依赖（全部消费产品最低兼容API26），空`--kit-modules=`仅移除Kit。末尾加`--apply`应用；`remove`/`recover`用于整体撤销/恢复。IDE工具页提供相同入口，应用后自行保存并同步依赖。HAR公开入口接入方式见`packages/OHMateDebugKit/entry`；包内不含SDK或模型。

初次原生应用和无IDE应用均在 `.ohmate/recovery.json` 保存事务原文，成功后移除。出现未完成日志时先使用“恢复接入”或 `recover` 预览；用户改动冲突会拒绝覆盖。首次应用真实进程中断后恢复及重接入构建已验；Undo/Redo中途退出和物理断电尚未验证。

卸载使用 DevEco“设置 → 插件 → OHMate ArkUI Quality → 卸载”，重启后生效。插件卸载不会自动移除工程接入；先在工作台撤销，或使用导出包的 `remove --apply`。原生接入保留用户冲突，不能强制覆盖。
