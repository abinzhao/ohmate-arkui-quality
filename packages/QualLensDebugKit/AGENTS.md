# QualLensDebugKit 工程基线

## 工程与构建

- 本目录是仓库内唯一的 HarmonyOS 集成验证工程，采用 Stage 模型；产品 HAR 为 `@quallens/debug-kit`，版本以 `debugkit/oh-package.json5` 为准，公开入口为 `debugkit/Index.ets`。
- 工程标记为 `build-profile.json5`、`oh-package.json5`、`hvigorfile.ts`、`AppScope/app.json5`；`debugkit` 的 srcPath 为 `./debugkit`、类型 har，`entry` 的 srcPath 为 `./entry`、类型 entry，目标均为 default。
- 根配置另登记 `largefixture`（`./largefixture`，HAR），由 `large:generate` 维护，用于大型工程分析与构建夹具；无三方依赖，不作为可运行产品入口。
- default 产品 target API26、compatible API20（6.0.0(20)）、HarmonyOS，debug/release 两种构建模式；模块采用 Stage。根工程没有签名配置。
- AppScope bundleName 为 `io.quallens.quality.validation`，与历史临时 Demo 隔离。`entry` 是仅面向 phone 的持久消费与故障实验 HAP，启动 Ability 为 `EntryAbility`，首屏 `pages/Index`，使用 HDS Navigation 管理详情、Web、隐藏入口和 FaultLab。
- 根 Hvigor 使用仓库生成的 `build/node/hvigor-plugin.cjs`；`debugkit` 使用 harTasks，`entry` 使用 hapTasks。`entry` 通过 `file:../debugkit` 消费 HAR。
- `debugkit/src/ohosTest` 是持久 Instrument Test，根 devDependencies 使用 Hypium1.0.25 与 Hamock1.0.0；Hvigor 的 test 构建模式按 debug 非生产语义处理，测试 target 构建与设备执行分开报告。
- API26 工具链生成 byteCodeHar，包含 modules.abc 与 Index.d.ets，metadata.debug=true；发行物最低 API20 必须核对 metadata，设备兼容另验。
- vConsole3.15.1 是固定 MIT 原件，位于 rawfile，许可证和 SHA 清单必须保留；`scripts/vendor-vconsole.mjs` 校验原始 npm 包，不使用 CDN。

## 运行时契约

- 配置快照按 UTF-8 字节限制；恢复时重新校验环境可编辑键。启动保存失败记入通知并保留当前内存配置，后续写入仍按原事务保障处理。
- 面板不能编辑、删除或切换宿主 Mock 规则。编辑现有规则保留命中统计，慢速请求在实际采用规则时连续执行匹配和计数。
- 状态历史只保留脱敏展示值；被脱敏或截断的历史项不可写回。崩溃缓存恢复跳过非法记录；关联崩溃的落盘时间可晚于故障发生时间，但不能晚于回调接收时间或导出会话的快照时间。
- Demo 在 API21+ 且用户启用调试时，以 `faultLogExtension: true` 提前登记扩展同名观察者 `quallens_faultlog`。普通观察者单独工作；退后台仅暂停普通采集，停用或销毁调试运行时才注销预订阅。没有声明配套扩展的 HAR 消费者不启用该选项。

- 新 UI 使用 V2/HDS。`RuntimeTypes` 定义契约，Configuration 负责串行事务、快照和重置补偿；超时拒绝新请求，迟到操作结束后再补偿。配置生效时机分三路：`hot` 立即写入 `overrides`，`restart` 写入独立 `restart` 队列并在同进程 Ability 重建后应用，`next-launch` 保留到进程下次冷启动；旧快照缺少 `restart` 字段时按空队列兼容，不拒绝整个快照。快照 schemaVersion=2，新增 `environmentOverrides`：解析顺序为 flag 默认值→环境注册值→环境覆盖→全局 overrides；环境 `editableKeys=[]` 表示只读，缺省表示不限制；快照上限 64KiB，全局 overrides/restart/pending 合计仍≤256 条。Demo 注册 `demo.restartLimit`（restart）与 `demo.limit`（next-launch），首页“重建调试运行时”在同一进程内释放并重建调试运行时，用于验证 restart 队列；该入口不替代系统 UIAbility 重建。
- 服务卡片 `widget/pages/WidgetCard.ets` 的 `form_config.json` `src` 必须写成 `./ets/widget/pages/WidgetCard.ets`；缺少 `./` 时渲染器把 `ets/...` 当作非相对路径解析，仍输出 `InitializeForm` 但首帧为空（白屏）。`formrendererservice` 的 `NativeCustomSpan`/`NativeGestureStyle` ReferenceError 在模拟器上对正常渲染的卡片同样出现，不是本卡片白屏根因；V1/V2 在上述路径修复后均可渲染。API26 模拟器卡面渲染已通过，真机复验和非必需字段（如 `displayName`）仍未验证。
- EventStore 默认1000条/1MiB/60秒；Network 默认200条/2MiB、16并发、15秒超时，通过显式适配器采集，旧配置请求结果标记 stale。面板可新增/覆盖/删除 Mock（同 interfaceId+scenario 覆盖，正文≤64KiB，延迟0–10000ms），并支持 normal/slow/offline 条件；条件只影响已注册适配器，不修改系统网络。面板经 `Network.listMockDefinitions()` 只读快照展示规则，修改仍走 upsertMock/removeMock；HAR 导出的 queryString/cookies/bodySize 只从真实 URL、头和正文推导，适配器契约未提供 httpVersion 时保持空，不补造。新增 `MockRuleEngine`：按 priority/updatedAt/id 排序，支持 interfaceId、method、URL 通配（最多2个*）、query/body/header 包含、maxHits；旧 scenario Mock 优先于新规则；`mocks.json` 仅保存面板规则（≤256KiB），宿主规则不落盘；所有进入 `Network.request` 的请求生效，ArkWeb 需宿主把 `onInterceptRequest` 转给 `WebDebug.intercept`，HAR 不全局 Hook 系统 HTTP。
- HAR 导入只接受 2B–8MiB、`log.version` 为 1.x 的文档，最多取前 200 条；空根或非法文档返回 `HAR_FORMAT`。逐条校验 URL 协议/长度、方法、100–599 状态码与请求/响应正文类型，非字符串正文条目跳过而不阻断后续有效项；缺失或 null 的可选正文保持空字符串，不补造内容。导入记录来源标记 `har`，只进入有界历史并同样做凭证脱敏与正文截断，不重放、不注册适配器、不执行文档内任何内容。
- Web 调试控制台是能力白名单：`WebDebug.console(id, action)` 只接受 show/hide/destroy，注入 API 校验 token 后执行；未注入、未开启页面内控制台、已卸载或能力缺失分别返回 unavailable/unsupported，不伪装成功。任意脚本走独立的 `evaluate()`：宿主注册时 `allowScriptEval=true`，每次执行前确认，脚本≤4KiB、结果≤16KiB，不记录脚本原文；未授权返回 unsupported。`runJavaScript` 结果可能被序列化为带引号的字符串，判定前必须归一化；显隐失败时把页面 `lastError` 原因透传到面板反馈，不能只显示“失败”。页面内 vConsole 由独立开关控制（默认关闭并持久化）；关闭时仍注入轻量 console hook 并转发日志，但完全不加载、不实例化 vConsole 脚本；开启或关闭开关会重新注入已启用页面。新增 `info/snapshot/cookies/storage/dom` 只读能力；页面快照可能含敏感信息，必须确认；宿主通过 `ingestPageEvent/ingestResource` 转发 onConsole/onError/onResourceLoad，Kit 不自行挂 Web 组件事件。
- StorageRegistry 只管理注册资源、100行分页、60秒确认计划；备份超过64KiB拒绝清理。StateRegistry 显式映射 V1/V2，不反射未登记状态；每个状态保留最多50条历史，时间旅行仅在宿主注册 `apply` 写回函数时可用，执行前必须确认，缺写回时保持只读。
- ComponentInspector 默认快速模式 256 节点/32 层/12ms；完整模式 2000 节点/64 层/50ms；`detail()` 只对选中节点按需调用 `getInspectorInfo()`，属性/样式各≤256行；支持最多4个 rootIds；数据流只来自宿主显式登记的 StateDefinition，不自动推断依赖。
- PanelExtensionRegistry 最多16个扩展、3秒超时、16KiB输出；扩展可贡献 schema section 或宿主 `WrappedBuilder` 自定义 UI；失败保留状态，只有显式 retry 才恢复；自定义 UI 由宿主代码渲染，Kit 只提供固定容器与导航。
- PluginRegistry 最多32个模块、明确权限、3秒默认超时、16KiB输出；超时撤销上下文后等待钩子结束，注销释放资源，面板移除已注销选择。
- 失败插件清理成功仍保留失败状态，只有显式 retry 恢复；清理失败继续释放其它模块并阻止重启，不承诺隔离同步死循环或进程崩溃。
- 生命周期与初始化串行；未启用采集不查询 RuntimeInfo，首次启用读取，恢复复用快照，显式刷新重新读取，销毁后的迟到结果不发布。
- 面板每次打开独立绑定运行时订阅和设计采集结果；关闭后已排队的刷新或迟到的采集结果不得写入重新打开的面板。
- DesignProbe 只读取当前 UIAbilityContext、UIContext 与窗口：字体缩放、颜色模式、窗口/可绘制矩形、系统/挖孔/导航条/键盘避让区和横纵断点；不截图、不改宿主样式，不推断对比度、读屏顺序或真机视觉通过。
- PlatformStorage 提供独立 Preferences、原子文件及登记的 RDB/V1/V2 适配器；作用域单运行时拥有，清理只处理自身未提交文件，异常向调用边界传播。
- HAR 不声明网络权限，消费者负责 INTERNET 和功能所需权限；本工程 `entry` 显式声明 INTERNET 与 `GET_NETWORK_INFO`，并以 `networkInfoPermission: true` 传入 `createDebugKit`。缺少授权时 RuntimeInfo 明确标记网络类型未知，不猜测。`entry` 关闭系统备份（`allowToBackupRestore: false`），调试数据不进入备份或跨设备恢复。Native 能力按首次使用 lazy 加载，遵守当前 SDK API/版本边界。
- `entry` 的本机 Web 验证页显式开启 `domStorageAccess(true)`，用于 localStorage/sessionStorage 假数据与脱敏验证；Web 调试转发仍由用户在面板启用，不自动授权任意脚本。
- SessionJournal 保存当前/上一会话，默认2秒批量落盘；SystemFaultCollector 交叉匹配真实 APP_CRASH 的 session/build/bundle/time，缺少身份不推断关联。
- 面板请求/日志互跳只用当前会话留存事件：以 `relatedId` 连接已留存请求，TraceID 必须精确、无脱敏标记且短于截断上限；不从请求参数取 TraceID，不关联 HAR。崩溃前轨迹只读匹配身份的当前或上一会话，显示崩溃前最多120秒、实际覆盖和真实落盘时间；不以当前请求池补历史详情，不推断因果。关联查询不改变采集、权限或问题包协议。
- 问题包仅 schema1 字段，拒绝未知/缺失字段、版本/身份/hash错误；ZIP16MiB、单附件8MiB、解压32MiB、最多32项，导入由系统 Picker 显式选择。
- 原始 Heap 以 HAP 作用域命名，最多3份/每份32MiB，空闲不足64MiB拒绝；API24+使用双参数 dumpJsHeapData，API20–23使用单参数。超限拒绝不等于成功导出。
- Heap 另存仅接受本作用域自产有效快照，确认后通过系统 Picker 以64KiB块复制最多32MiB，取消/失败关闭文件；普通问题包限额不扩大。
- Performance 定时任务可取消，后台/销毁释放订阅；recordTiming 为明确名称和0–24小时有限耗时，最多100项，不能冒充系统冷启动耗时。
- Performance 保留跨采样窗口的上一绘制回调，忽略重复/倒退时间戳；生命周期切换重置回调基准，成功采样恢复采集状态。系统事件订阅包含启动、卡顿、CPU高负载、功耗和资源超限；展示收到时间和原始字段，不推断会话关联。
- Performance 新增总 PSS/VSS/Native PSS/RSS/Shared/Private/VM总量/Native heap/图形/系统可用/应用上限/电池/GC；按 API 级别门控，缺失为 -1；应用 RSS 上限只接受转换为字节后可精确表示的正整数，非正值或超出安全整数范围保持未知；PSS 5 秒、GC 5 秒、重指标/图形/电池 30 秒独立节拍；TaskPool 采样的墙钟耗时不作为主线程 5% 预算（`PerformanceAdapter.blocking=false`），主线程阻塞型适配器仍按预算降频；`onMemoryLevel` 只记录 memory-pressure 事件，不自动 dump 或判定泄漏。
- ArkTS 修改按 Diff 检查新增行：不超过 120 个 Unicode 字符，同行不写多个独立的赋值或声明。难以拆分的正则或 URL 记录例外原因；既有格式债务随涉及的代码收口，不全仓格式化。行宽核对与官方 Lint 覆盖分开记录。
- Overlay 未启用采集不自动打开面板，后台/隐藏页/销毁隐藏入口；全局 Builder 根透明命中，入口与面板使用 BLOCK_HIERARCHY，业务返回需转发给 Overlay。
- Overlay 按 onAreaChange 的挂载区域换算窗口避让；二级页隐藏系统标题栏、由面板自绘页头，不再依赖 `enableComponentSafeArea`。Scroll 顶部对齐并保留各页位置；环境回调在原 UIContext 更新，销毁按 ID 注销。
- HAR 外壳默认占满宿主可用高度，提供 24vp 顶部圆角、单一 48vp 页头与 O 标识；不提供抓手、密度切换或全屏按钮。首页页头显示“调试面板”和环境，子页页头左侧变为返回（`quallens.page.back`）并显示动态标题/副题，页级筛选（`quallens.page.filter`）与“另存”入口只在适用时出现，关闭按钮 `quallens.close` 常驻。首页状态卡显示真实采集状态、当前环境、事件/体积、会话/构建/设备，并按“环境与请求 / 运行观察 / 工具与资料”组织十一模块（含设计核验）；有扩展时追加“自定义”组。模块行使用 31vp 图标、标题/副题省略、真实计数 badge 与箭头。数值缺失显示“—”，不补造；重启类操作只声明生效时机。网络、数据、Web 与扩展模块的数据源由宿主适配器/登记/注入/注册提供，模块副标题必须标注该依赖，未接入时保持说明而非伪造成可用。模块详情页仍使用既有真实控件，原型化视觉迁移未覆盖的页面不得写成已完成。
- 面板固定为单一紧凑密度：页内边距 12vp、卡片圆角 14vp、筛选/次级操作为 32vp chip、工具条 36vp、只读表格行 40vp、可交互行不低于 44vp；不再持久化密度。所有成功/失败提示统一走 `UIContext.getPromptAction().showToast()`，不再渲染常驻反馈条或忙碌行；页头仅在忙碌时显示小号进度环，导出文件就绪时显示“另存”按钮。确认、清空、删除、发送和原始 Heap 等决策仍使用系统 Dialog。数据与状态使用固定表头的紧凑表格；行详情使用居中 CustomDialog（顶部对齐、值区域可滚动可复制），编辑与状态详情使用底部 sheet；列表页筛选默认折叠、结果优先。时间线与 Web 详情使用页内 Tab；JSON/对象详情使用树形/格式化/原始三态，节点上限3000；组件结构使用折叠树，完整模式需手动触发。
- 二级页不再有独立页头：`HdsNavDestination` 隐藏系统标题栏，子页标题、返回和筛选全部由面板 48vp 页头承载；请求详情/构造请求、日志详情、轨迹详情、Crash 详情、性能事件详情、资源详情与插件内容页内不再重复标题、返回按钮或重复说明；列表内容用单卡片多行 + 0.5vp 分隔线，不再一卡一行。页头筛选开关直接读取 `@Local` 状态，不通过嵌套 `@Builder` 值参数传递，否则文案不随展开/收起刷新。窄屏资源详情（数据页与存储页）隐藏页内分段控件与列表，只保留内容与页头返回。
- 日志页以结果优先：常驻搜索框与暂停/继续、条数统计同排，级别/模块/TraceID 筛选默认折叠；日志行为 56–64vp 两行紧凑样式（时间、级别徽标、模块 + 最多两行正文），缓冲区容量、采集阈值、清空与导出收进“更多”sheet。性能页使用指标与时间窗分段控件、190vp 带坐标轴/面积/峰值点/超预算竖线的图表、当前/均值/峰值/样本统计，以及“系统事件 / 业务计时 / 内存快照 / 内存”四个紧凑分段；快照详情与原始 Heap 另存放在 sheet。存储页资源列表整行可点、无独立“查看”按钮；行详情使用居中弹窗，可写资源从弹窗进入编辑 sheet；删除/清空/删文件与备份开关收进资源操作 sheet，恢复默认调试态为单行入口而非说明卡。
- 面板宽度 ≥640vp 时，网络与数据页在选中详情后使用列表 3 : 详情 2 的双栏布局；窄屏保持单栏返回。请求对比只选同方法、同路径（忽略查询串）的上一条已记录请求，并只展示状态、耗时、头数量与正文大小的已记录值，不推断差异原因。
- 深浅色适配：面板背景、分割线、正文与强调色一律使用 `sys.color.*`，不写死品牌蓝与浅色文字；仅品牌 O 标识、选中框等少数位置用主题强调色。强调色背景上的小号文字必须为纯白（不得用 `#D8E4FF`/`#EAF1FF` 等浅蓝，暗色下对比度不足）。Canvas（性能图表）不解析 `$r`，绘制前用 `resourceManager.getColorSync` 按当前主题取色，网格、折线、告警标记分别取 `comp_background_tertiary`、`background_emphasize`、`warning`。
- PanelSwitch 先更新 V2 draft，仅空闲时对齐外部 value/busy；程序回写和卸载后的事件不发起操作。动态 Builder 使用当前快照身份，不能冻结可变内容。
- 长 Scroll 内的输入框在未编辑时不直接抢焦点：触摸事件继续冒泡给祖先滚动，超过8vp视为起滑；短按抬起后分两帧完成字段对齐和请求焦点。已编辑输入框保留原生光标、长按与选区，关闭、返回或导航会取消迟到聚焦。
- WindowProbe 成对监听/注销 navDestinationUpdate 与 navDestinationSwitch，面板自身导航不改变业务页面身份。
- SystemArchiveCodec 与 SandboxFiles 对空文本显式创建零长度 Uint8Array，避免设备 TextEncoder 空结果；原子写入不能保留旧导出内容。
- Network.exportHar 使用 HAR1.2 的 name/value 头字段，MIME 来自真实 Content-Type；请求详情与 Crash 堆栈在独立子页显示，系统返回先退详情。

## 验证与仓库范围

- DevEco IDE、IDE 插件、Hvigor 插件和 Debug HAR 必须共同使用本工程；禁止在仓库其它目录、系统临时目录或用户目录创建额外的 HarmonyOS 测试工程。需要可运行消费者时，只在本工程中增加 Entry 等真实模块。
- 持久验证源码、fixture、页面和模块在本工程内维护并复用。一次性脚本、日志、截图、报告、归档、候选副本、HAP/HAR/ZIP 和构建缓存属于中间产物，当前任务完成前必须停止相关进程并清理。
- 修改前读取本文件与根 AGENTS，核对真实工程标记、模块和 SDK；修改 .ets 前加载 ArkTS 语法及相关 API 技能。
- 构建前核对 `devecocli --version` 和本工程 build-profile.json5/module.json5；`pnpm build:node` 在仓库根构建依赖，并在本工程直接构建 HAR，统一消费者命令为 `devecocli build --modules debugkit entry --build-mode debug`。不依赖工作区外的 preflight 脚本。
- Instrument Test 使用 `hmos-instrument-test` 的 `onDeviceTest` 流程；根工程无签名时只能证明测试源码编译到测试 HAP 生成阶段，不得表述为用例已执行。
- 受影响源码执行 ArkTS/Lint 检查，报告中的 Error 不能由 CLI 退出0掩盖。UI/运行时验证使用本工程内的消费模块完成。无 `devecocli` 时可用 DevEco 自带 CodeLinter：`node /Applications/DevEco-Studio.app/Contents/plugins/codelinter/run/index.js -c code-linter.json5 -e error,warn debugkit/src/main/ets`；该结果不能替代设备运行验证。
- 输出 HAR、BuildProfile、构建缓存及临时验证脚本全部忽略，验证完成后清理；不得清理持久验证源码和配置。
- 构建成功不代表设备/UI/性能通过；未取得的 API20运行、Heap/Profiler 与完整功能证据保持未验证。
- 不手工编辑锁文件、第三方原件或构建产物，不生成签名或修改用户消费工程，未经明确授权不安装/发布。
- `node validation/run.mjs repair.mjs` 覆盖性能静态机会、Crash 直接机制/关联分离和 DeepSeek 传输边界；默认不调用真实远端模型。模型凭据不写入本工程。
- `node validation/run.mjs quickfix.mjs` 覆盖safe-local预览、应用、重跑、撤销和过期拒绝；`api20.mjs`覆盖多种写法在API20/API26下的解析、扫描和矩阵一致性，不代表API20设备运行；`release-evidence.mjs` 生成静态包检查和体积证据，设备行为须单独提交与产物内容、策略及哈希绑定的实际运行回执；`protocol-2.0.mjs`用真实`build/node/bridge.mjs`子进程验证2.1拒绝2.0。
- `validationHostStream`及`validation/host-stream.mjs --live-host`在隔离DevEco中通过真实Workbench/ConversationPanel/ApprovalPanel驱动合成Agent任务，验证流式阈值、result替换、流式期间审批和取消停止增量；证据标记`synthetic-agent-task-host-ui`，不替代真实模型或物理输入。
- `node validation/run.mjs live-providers.mjs`执行真实提供方探测；DeepSeek读取环境变量或macOS钥匙串。至少一个`success`才退出0，无凭据项写明确`reason`并保持`skipped`，不保存提示词、回答、凭据或端点。
- `node validation/run.mjs live-product.mjs --live-deepseek [--cli <最终CLI>] [--output <已存在目录>]`执行远端全链路：安全读取凭据、核对实际模型ID，并验证probe、Agent、Crash、AppGallery AI、design与assets。证据只含状态、计数和产物hash，不保存密钥、提示词或模型原文；该入口不进入默认`test:all`。
- `node validation/run.mjs ui-design.mjs`验证需求完整性引导、结构化 UI 规格、单文件 HTML、主题/配色、版本链与 XSS 转义；UI 设计不生成 ArkTS 源码。
- `node validation/run.mjs visual-golden.mjs`使用真实 SVG 和无头浏览器渲染 1080×1920、1920×1280、1920×1080 海报及设计封面，检查尺寸、非空像素、颜色变化和 RGBA/Alpha 线索。
- `regression.mjs`覆盖三名单冻结/排重、Harmony分层机制与位置计分、运行原件及独立提取校验，并调用evaluate.mjs验证正式入口；所有构造数据仅为算法回归，不能作为独立达标证据。repair.mjs验证无模型规则可完成及请求模型失败仍不完整。
- `governance.mjs`覆盖八项治理的AST、锁文件、真实SDK导出/重载、变更测试关联、JUnit/Hvigor解析、跨函数参数/返回值/别名与修改边界、动态资源事件身份/句柄复用、NAPI词法配对、Trace时钟、ZIP和证据身份；`--bundle`测试真实CLI并仅清理自产线程，`--live-project`读取本工程源码、已有entry HAP和Hvigor报告，并在entry/build内创建/清理JUnit及resources/2原件身份测试资料。构造事件、导入成功不替代实际测试执行、设备交互或功耗验收。
- `node validation/run.mjs rules.mjs` 覆盖资源/生命周期静态规则、团队规则输入、IDE共享目录hash和逐规则计分；`--export <已存在目录>`输出同源故障库JSON/Markdown。`docs.mjs --live-build`临时登记所有安全示例页并实际编译，恢复原页面配置；日志点名的失败示例和其它未验证示例分别记录。
- `panel.mjs`运行真实DebugPanelModel，替换设备服务与装饰器，验证模块返回、资源迟到结果与编辑隔离；不能代替ArkUI渲染。退出资源统一使读取世代失效；切换资源清空旧筛选/编辑，同一资源翻页刷新保留。
- FaultLab按性能、组件对照、崩溃分区；ResourceLabExamples使用本地图片与有界动画，LifecycleLabControl配对释放订阅。LifecycleStaticExamples的activate默认false，故意错误的销毁时序只供静态/编译验证，不在正常应用或默认Preview中运行。示例与验证入口对应关系见validation/coverage.json的debugKit。`lab-freeze-block` 在点击处理内阻塞主线程 7 秒；`lab-freeze-watchdog` 在点击返回后再阻塞 11 秒，`runtime-faults.mjs --live-device --cases freeze --freeze-watchdog` 可选后者。两者只用于调试 Demo 取证；API20 实际观察到前者为 `APP_INPUT_BLOCK`、后者为带 3 秒和 6 秒采样的 `THREAD_BLOCK_6S`。栈中 `blockMainThread` 是夹具自身，不能据此推断业务死锁。
- 延迟冻屏复验可用 `runtime-faults.mjs --live-device --cases freeze --freeze-exit` 触发 15 秒输入阻塞；没有实测 Demo 进程退出时返回不完整。系统日志、扩展回调和暂存、下次启动入库、关联 ZIP 分开取证，持续观察时验证设备非休眠。
- 仓库根执行`node packages/QualLensDebugKit/validation/device.mjs --live-device --output <已存在目录>`，在已启动的消费HAP上记录模拟器UI关键路径；连接多个设备时须用`--device <serial>`选定一个目标。若 DevEco CLI 的布局命令不稳定，可用`--native-layout`通过同一设备的 HDC `uitest` 读取布局和截图；证据记录 API 级别和布局来源。`docs.mjs --live-build --export <已存在目录>`输出同一次实际编译验证的HTML/Markdown/JSON。
- `device.mjs --live-device --output <已存在目录> --associations` 只走查前台消费 HAP 中预先留存的同 Trace 请求与日志；`--prepare-associations` 可显式从 Demo 生成本地 Mock 样本。上一会话验证先用 `--prepare-crash` 确认 Demo 的预期 JS 崩溃、记录设备时间窗并验证进程退出；重启同一 HAP 后用同一输出目录和 `--crash-trail-only` 比对时间窗内的系统 Crash 与落盘事件。`--owned-v2` 单独验证自有 V2 记录的编辑确认和脱敏备份入口。脚本不安装应用；不同 API 与大字号独立取证。
- `--operations` 与 `--responsive` 需要 `fixture-server.mjs --serve` 和选定设备的 `tcp:18765` 回环映射。Web 验证用夹具特有的 DOM 节点、公开值与遮罩值断言区分真实页面和 ArkWeb 错误页。`--native-layout` 的设备发现、读树和截图统一使用 HDC；取证中断可重试一次，不自动重放点击。
- `validation/run.mjs cli.mjs` 按已注册的 CLI 用例逐项启动进程，每项上限 120 秒；`--list-cases` 列出用例，`--case <用例名>` 运行一项。组合回归必须报告所有用例的结果，不能把超时或未运行项计为通过。
- 文档示例在entry模块内以@Entry/@Preview页面生成，组件直接渲染，方法通过按钮调用；未知或无法安全生成的内容保持unsupported，不能补造可编译证明。Hvigor任务quallensFaultRules仅导出库，不运行样例或表示准确率通过。
- Crash源码关联回归覆盖日志原件hash、显式帧/行号、源码hash/路径与脱敏，源码不能代替日志机制证据。`bridge.mjs`在普通FS边界fixture核验真实Worker的源码关联、符号链接拒绝、原件变化以及模型期间源码改变；这些不是另一个HarmonyOS工程，也不能代替真实宿主操作。
- `node validation/run.mjs knowledge-issues.mjs` 覆盖错误码候选、来源范围、原文保留及 Crash 知识接入；`knowledge.mjs` 校验全量资料哈希与原保留来源暴露标记，可导出可追溯问题目录。片段回归保留原文身份、位置映射与人工修复边界。
- `node validation/run.mjs agent-runtime.mjs` 验证循环、补充、授权、跨进程锁、产物、压缩和恢复；`bridge.mjs --native` 使用真实 DevEco SDK 做 JVM→Node 协议往返。模型与进程替身用于协议故障注入，不能替代真实模型、外部Agent、原生UI或设备验收。
- `node validation/run.mjs toolchain.mjs` 覆盖固定命令、进程取消/洪泛、能力探测、授权与失败恢复；`--live-toolchain` 在本工程真实执行发现、同步和构建，使用独立临时线程并清理自身记录。`qualityChecks.enabled=false` 是 Demo 的默认配置：开启后构建会执行真实质量门禁，本次实测生成 96 条风险并依设计阻断构建；需要验证门禁时临时开启，完成后恢复默认，构建成功不代表静态质量项全部通过；生产ReleaseGuard不因此关闭。
- `toolchain.mjs --live-device`仅选择唯一已连接模拟器，验证应用限定日志及follow取消；不启停用户实例。`--live-docs`验证本地已安装文档包的搜索/读取，并清理本次创建的索引缓存。实例启停的真实环境验证独立于命令/审批回归。
- `toolchain.mjs --live-emulator "<名称>"`只接受明确指定且原本停止的现有实例，验证启动、终态与停止，并核对其他实例状态未变；失败尝试恢复该实例，不创建/下载镜像。官方目录可返回running且serial为空，启停后的终态观察最多60秒且受总执行预算约束，不重复执行动作。
- `knowledge-search.mjs --corpus`运行固定开发查询、来源校验和冷/热/RSS测量；不能删去未命中查询制造通过。Freeze事实与错误分类回归在`repair.mjs`，不代表真实根因准确率。
- `cli.mjs`使用真实Node入口验证命令JSON/退出码、stdin边界、模型补充/取消及macOS伪终端精确批准。`--live-cli`单独核验发行知识输入、本机工具链与本工程单文件/模块源码扫描，构建仅检查待批准计划及选择不落盘；按返回callId清理本次线程，不删除其他任务记录。
- 外部Agent验证按本次返回callId清理自产线程，不删除运行前已存在的线程。原生验收源码位于`validation/ide/HostUiCheck.java`及`HostPresentationCheck.java`，仅附加到指定隔离DevEco进程，操作本工程；审批测试恢复候选开关，接入测试逐文件核对Undo/Redo后恢复的原文。
- `runtime-install.mjs`验证离线发行目录、版本/hash、用户级受管安装、启动包装、并发/取消与真实进程中断恢复；`--bundle`使用已构建`build/node`完成真实TTY安装和内置知识读取，安装基目录只用临时普通FS目录并清理。`validateBundleResources`为Gradle原生资源/导出验证，使用此工程`validation/ide/BundleResourcesCheck.java`，不能替代Swing交互或外部Agent验收。
- `heavy.mjs`验证27原件/17 LFS恢复、实际Heap/比较、八字段Ark+SQLite栈候选、HiLog脱敏及输入/取消/输出/损坏边界；`--live-llvm`编译合成ELF核对符号和BuildID。普通临时FS fixture不是HarmonyOS工程，不代表真实泄漏准确率或有效设备Rawheap转换通过。
- `host-tools.mjs --live-host`配合`validationHostTools`自动启动隔离IDE，三轮执行设置/工具/依赖/分析器状态并核对真实Bridge终态；新取可见控件与标题动作上下文，不能代替物理点击或外部AX缓存验证。禁止附加个人IDE；退出关闭本次宿主，检查后清理输出目录。
- `--startup-catalog`单独验证实际 DevEco 的两条启动读取、等待取消、锁归属和后续工作台可用性；只在唯一验证工程内临时持有目录锁。`--workbench`、`--docked-output`需要先用`pnpm build:ci-node`或 IDE 构建生成验证工程需要的 Hvigor 插件，即使显式指定现有 ZIP。
- `--settings-conflict`在同一隔离 DevEco 实例打开第二个空白项目，只用于区分设置作用域；复用真实表单保存和回读。`--build-agent-concurrency`在唯一鸿蒙验证工程中实跑 Hvigor，Agent 仅使用回环模型夹具；短查询须在两条链路仍活跃时结束。两项均需预建本地 Hvigor 插件，不操作个人 IDE 或设备。
- 宿主工具回归覆盖页间读取取消与历史搜索；`--presentation`追加实际浮窗主题/字号矩阵，并恢复测试模型设置。自产工具归档按请求ID随线程一并清理。BridgeConfig验证工具归档重开、身份损坏拒绝与质量缓存/审批隔离；NativeComponents检查标题和页签文字宽度、按钮重叠及能力中心布局。
- `distribution.mjs`使用已构建Core和dist中的插件，验证CLI TGZ的npm离线安装、quallens命令、知识检索及单份JAR资源；在隔离用户目录验证清理后安装和旧插件备份。Agent ZIP含npm元数据并搬移至含空格路径，验证资源hash。临时解包目录为普通FS，不能计为外部Agent真实加载。
- `environment.mjs --live-install <已存在归档目录>`校验/下载推荐稳定版固定清单的官方归档，在临时用户目录核验安装、取消、互斥、失效进程锁、原版本保留与损坏拒绝；不修改个人环境。`distribution.mjs --offline-archives <目录>`追加打包时快照平台包、无Node的PATH、真实PTY批准安装、受管复用及文件哈希拒绝；只使用普通FS临时目录。
- `validateNodeBootstrap`使用`QUALLENS_TEST_ARCHIVES`验证原生离线Node引导、执行、复用和损坏拒绝。`validateBridgeConfig`需`QUALLENS_VALIDATION_NODE/BRIDGE`，验证真实JVM→Node及终态刷新。`validationHostEnvironment`仅附加到指定隔离配置和用户目录，验证设置入口、拒绝、离线批准安装及复用；运行参数见根AGENTS。
- `memory.mjs`验证旧文迁移、隐私拒绝、来源/SDK/规则失效、关闭不注入、工程隔离及复核审批。`cli.mjs`覆盖memory show/review的真实命令和TTY确认；`bridge.mjs`覆盖来源文件绑定、拒绝/批准、Crash上下文及变化后失效。NativeComponents包含记忆页状态/动作及18组尺寸字号主题检查，仍不代替真实宿主交互。
- `evolution.mjs`验证来源报告/hash链、重复抑制、拒绝、确定性工具真实回放、审批/环境过期、版本替换/撤回、来源损坏隔离及开发曝光门禁。来源任务中的模型为协议替身，回放使用产品source.read等真实实现；不能计为真实模型质量或独立准确率。CLI覆盖候选完整审批流程；Bridge覆盖开关拒绝/批准；NativeComponents覆盖候选操作资格及18组布局组合。
- 独立评测命令为`node validation/run.mjs evaluate.mjs DATASET OUTCOMES|- KNOWLEDGE_GZIP DEVELOPMENT_PROJECT`。最后参数指向实际用于开发的工程，入口读取持久曝光账本并与结果声明合并，不能用结果文件的空hash数组覆盖。缺开发工程或账本损坏会阻断；评测输出保留账本scope/hash/count供外部复核。开发回放结果、候选及已暴露源码上下文不能充当独立验收。
