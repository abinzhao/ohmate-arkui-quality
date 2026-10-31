# OHMateDebugKit Agent Instructions

## Project Identity

- App name: `OHMateDebugKit`
- Bundle name: `io.ohmate.debug.demo`
- Application model: Stage
- API level: `26`
- SDK version: `26.0.0`
- Model version: `26.0.0`
- API source: `sdk_pkg`
- Project root markers: `build-profile.json5`, `oh-package.json5`, `hvigorfile.ts`, `AppScope/app.json5`
- Initial module: `entry`
- Module markers: `entry/build-profile.json5`, `entry/oh-package.json5`, `entry/hvigorfile.ts`, `entry/src/main/module.json5`

## Product and module boundaries

- `debugkit` 是无应用入口的源码 HAR，公开包名 `@ohmate/debug-kit`、入口 `Index.ets`。
- 当前API26工具链将源码HAR工程编译为byteCodeHar发行物：`debugkit/build/default/outputs/default/debugkit.har`，内含modules.abc和Index.d.ets，metadata.debug=true、compatibleSdkVersion=26。接入最低API须根据发行物校验；不能以源码工程名称推断产物仍含可编译ETS正文。
- `entry` 为单 Entry 消费 Demo，首屏 `pages/Index`，HDS Navigation管理DetailDemo/WebDemo/PrivateDemo；所有运行时能力通过 HAR 公开入口接入，HostContract为宿主本地结构契约，不静态引用HAR类型。
- Demo首屏的网络、崩溃与显示测试区延迟到首次成功启用采集后渲染；`DemoState.testingReady`在当前进程内保持true，后续停采保留测试控件、独立启用按钮、状态与共享业务计数。崩溃仍核对enabled并要求确认，存储资源只准备一次。
- Demo的启用按钮只切换采集，不自动打开面板；已有“打开面板”按钮与悬浮入口负责显式打开。首次、重复和持久化启用均保留这个边界，采集预算不包含非主动打开的面板正文。
- 构建插件来自本仓库 `build/node/hvigor-plugin.cjs`，随发行包导出时使用受管理工程相对路径。
- Hvigor 将实际构建身份写入 `BuildProfile.OHMATE_DEBUG_KIT`；release 排除 HAR 依赖和 runtimeOnly，并启用分支裁剪。配置不写回源码；当前官方 ohpm 会刷新模块锁文件内的 Kit 条目，插件不手工编辑锁文件。
- 新 UI 使用 V2。生产排除五层与 F1–F12 运行时能力需要真实构建/设备证据，当前工程存在不表示已验收。

## Runtime contracts

- `RuntimeTypes` 定义纯 ArkTS 契约；`Configuration` 负责有界串行事务、快照、恢复与重置补偿。超时进入不一致状态、拒绝新请求，迟到操作实际结束后补偿，不并发执行旧资源回滚。
- `EventStore` 负责入队前脱敏，默认1000条/1MiB/60秒；`Network` 仅通过注册适配器采集，默认200条/2MiB、16并发、15秒超时；在途请求冻结配置和Mock策略，旧版本结果标记stale。调用方不得将旧结果写入新环境缓存。
- `StorageRegistry` 限定注册资源、100行分页、60秒一次性确认计划；备份超过64KiB拒绝执行清理，不以截断备份继续操作。数据库/Preferences/AppStorage仍需真实平台适配器。
- `StateRegistry` 使用显式状态映射并分别记录状态/布局/绘制次数，不反射未注册状态。
- `PluginRegistry` 限定32个模块、明确权限、3秒默认异步超时、16KiB输出；超时撤销上下文并等实际钩子结束后才允许重试，注销释放资源。不承诺隔离进程崩溃或同步死循环。
- 失败扩展的`close`仍执行资源清理，成功清理保留原失败状态和错误；只有显式retry重建上下文才恢复。清理本身失败仍记录实际新错误。
- 扩展权限包含config/logs/network/record；network最多返回100条脱敏副本。总开关/后台同步撤销扩展上下文，等待旧钩子后关闭并销毁；恢复创建新上下文。清理失败继续释放其它模块并阻止重新启用，异步超时不能强制终止宿主插件代码。
- `PlatformStorage` 提供独立配置 Preferences、沙箱原子落盘、已注册 Preferences/RDB 表和显式 V1/V2 映射适配器。每个 SandboxFiles 作用域仅由一个运行时拥有；初始化只清理自身未提交的临时文件。读取、写入、关闭异常向调用边界传播；HAR 不申请网络权限，HTTP 消费者声明 INTERNET。
- `SessionJournal` 保留当前/上一会话，2秒批量落盘（可配置1–10秒），记录真实最后成功落盘时间。`SystemFaultCollector` 使用 HiAppEvent APP_CRASH 的自定义 session/build 与系统 bundle/time 交叉匹配；缺少身份不推断关联。外部日志仅限系统沙箱日志常规文本，最多2份/每份64KiB。
- 系统异常既支持JS的非空`stack`字符串，也支持Native的`frames`数组；数组至少有一项包含文件与有效PC/源码行才算取得结构化堆栈，空数组或空对象仍标missing。原始字段保留，不由系统库名推断责任模块。
- `SystemPerformanceAdapter` 将进程CPU/PSS读取放在短时TaskPool，VM堆概要保留在宿主VM；`PerformanceMonitor` 限量采样、帧回调计数、60秒快照冷却、超采样耗时预算降频。降级后连续3次符合原耗时预算才恢复快照，保持降频间隔；错误、停采或再次超限中断恢复计数，旧世代结果不能计入。采样耗时是保守工作占用指标，不等于Kit独占CPU；VM增长不等于对象泄漏。原始Heap仅显式确认触发，可能包含业务值，导出必须单独确认。
- `IssueArchive` 使用schema1、ZIP32/deflate、SHA-256/CRC，最多32个叶子文件/ZIP16MiB/单文件8MiB/解压总量32MiB。只导入自有规范格式，不落地解压、不执行数据。SystemArchiveCodec使用系统zlib/hash；不支持的ZIP格式明确拒绝。
- 问题包manifest及附件声明要求完整且仅含schema1字段；未知字段、缺字段、错误版本、身份或附件hash均拒绝。原生`ohosTest/resources/rawfile/issues`与Core使用同一设备Crash包及独立生成的边界包；`scripts/prepare-issue-fixtures.mts --check`核对原字节，测试资源不属于发行HAR。
- `ConsoleHook.js` 为variadic console提供JavaScript边界和ArkTS声明，保留原参数/原出口、阻止递归并在注销时只恢复自身包装。新增UI仍必须使用ArkTS V2。
- `createDebugKit` 为运行时工厂，核对HAR生成BuildProfile、宿主debug选项和系统BundleInfo.debug后才创建实例。作用域为单HAP当前进程主线程，每作用域仅一个所有者；不声称跨HAP/跨进程同步。HAR内引用生成的相对`../../../BuildProfile`，不可写死其值。
- `RuntimeLifecycle` 以最多16个排队操作串行管理采集资源；启动失败反向清理包含当前半启动资源，清理失败进入不一致态并禁止重启。前后台、入口开关和窗口注销由`DebugRuntime`协调；停止采集不取消宿主网络请求，不记录旧世代结果或使用Mock。
- `ComponentInspector` 只检查宿主注册根节点下的实际挂树代理节点，最多256节点、32层、12ms遍历预算和16个组件观察者；布局/绘制分别统计。位置含绘制变换、尺寸为布局测量值，旋转/缩放高亮不代表精确绘制边界。单个窗口作为FPS帧源；停用后已排队帧回调返回且不再重投。
- `RuntimeInfo` 读取系统包、HAP、设备、电池、显示、语言和HiDebug内存，保留字段来源。只有宿主声明`networkInfoPermission`时才尝试GET_NETWORK_INFO；权限实际被拒绝仍显示缺失，不隐式申请权限。`environmentAllowlist`默认空、最多16项；完整校验名称后通过ProcessManager逐项读取，敏感名称拒绝，路径/控制字符/超1024字符值不输出，缺失与异常明确记录。Demo只登记LANG。
- 停采初始化不查询RuntimeInfo；首次采集启用在串行生命周期内读取，持久化启用的启动同样执行。未采集快照明确missing，前后台恢复复用已有快照，显式刷新重新读取，销毁后迟到结果不发布。HTTP、HiDebug/HiAppEvent/TaskPool、归档和设备信息的Native模块按首次使用lazy加载；Node逻辑测试不代表ArkTS lazy语义，须由官方编译和设备验证。
- `WebDebug` 仅允许显式登记的HTTP(S)精确页面（最多8实例、每实例32页），绑定顶层页面URL、世代和消息端口；不暴露全局JS Proxy。宿主转发onPageBegin/onPageEnd及SPA导航边界；页面改变、停用或注销关闭端口并销毁面板。40条/秒原生桥限频，原console出口不变。
- vConsole 3.15.1固定MIT发行资源约280KiB，位于rawfile，按需读取；`scripts/vendor-vconsole.mjs`验证npm包SHA512并提取原件、许可证和SHA256清单。不使用在线CDN。支持system/network/element面板，未启用网页storage插件。
- `IssueExport` 统一导出当前日志/网络/性能/信息/Crash与快照；历史Crash只关联同身份上一会话，禁止混入当前采集。原始Heap附件单独确认、限定自产路径和8MiB；问题包固定保留last-issue.zip。只读回放不能调用业务接口。存储清理备份与普通问题包权限独立。
- `CacheDirectoryResource` 仅接受cacheDir下显式登记的叶子目录，拒绝符号链接与嵌套目录；文本备份超过64KiB或非支持格式则拒绝清理。SandboxFiles二进制读写上限16MiB，原子写入；文件read的offset相对当前filePointer，不使用绝对偏移重复累加。
- `DebugPanel`/`DebugPanelModel` 为V2原生面板，HDS导航承载十模块；技术记录、表单与Canvas曲线使用标准ArkUI。配置、网络过滤/重放、50行存储分页/确认、100行日志/轨迹分页、系统Crash与只读问题包回放均调用真实运行时。首次打开才创建面板节点，之后关闭使用Visibility.None保留原生滚动/导航状态，同时停止面板刷新并调用打开模块的关闭钩子。
- DebugPanel的主文字Resource常量须在组件之前声明：API26编译器资源转换会修改共享moduleName，先转换资源可固定HDS导航的HAR输出。常量保存Resource引用，深浅色仍由ArkUI动态解析；不硬编码颜色值或修改SDK产物。变化需验证干净重建及实际主题切换。
- `DebugOverlay` 使用每窗口独立ComponentContent/OverlayManager，不改宿主全局Overlay选项；宿主须将返回事件转发给`handleBack()`。窗口尺寸、系统/挖孔/导航/键盘避让变化重新限制44vp入口；长按收起、拖动吸附，未打开区域透明命中。实际坐标、触摸和读屏仍须设备验证。
- 宿主已有启用按钮且未采集时不创建不可见ComponentContent；首次显示入口才挂载并取得当前避让。`activationEntry=true`仍在可用状态即时挂载显式启用入口，挂载后保留节点以维持面板状态；`uiObserver`只在实际观察时加载。
- `OverlayOptions.activationEntry`默认false；自动接入开启后，未启用采集时保留44vp显式启用入口，点击才调用setEnabled(true)。RuntimeSurface.visible的可选available参数区分停采和后台/隐藏页；后两者及销毁不显示启用入口，初始化不覆盖持久化停采选择。Demo保留独立启用按钮。
- `PanelFiles` 通过系统DocumentViewPicker显式选择或保存文件，导入最多16MiB；取消不改变回放。存储操作的可选persistBackup回调在修改前完成，落盘失败阻止清理；删除资源后移出注册表，脱敏备份不能用于完整恢复敏感数据。
- 另存的默认文件名带时间戳，避免连续导出命中系统Picker的同名拒绝；内部沙箱仍只保留固定导出槽，外部保存位置由系统Picker选择。
- 原始Heap按HAP作用域独立命名、采集前保留2份为新结果留位、最多3份/每份8MiB，空闲空间不足64MiB拒绝；系统同步dump过程不可流式限制，超限文件在返回后删除。导出仅接受当前作用域自产文件，已淘汰快照显式missing。
- HiDebug的Heap输出和导出路径采用`ApplicationContext.filesDir`；普通会话文件仍采用当前HAP的`UIAbilityContext.filesDir`。Heap保留清理同时移除本作用域旧版本遗留的超限文件，不遍历其它业务文件或作用域。
- API26基线使用`dumpJsHeapData(name, true)`释放上次快照缓存，不等同强制GC或缩小输出。原生`nativeRawHeapBoundedRetention`连续四次检查真实输出/超限删除与最多三份保留；超过8MiB属于明确拒绝，不能据边界测试通过宣称Heap导出已验。
- `Index.ets` 公开基础平台、平台适配器工厂与`attachDebugOverlay`契约；隔离副本已获官方调试签名并运行原生测试和Demo，完整设备逐项验证继续，不计为完整产品。
- `SystemArchiveCodec`通过`Zip.getZStream()`读取原生压缩/解压完成计数，不能读取未更新的输入对象；空数据、截断、尾随数据和错误尺寸均有原生设备用例。
- `SystemArchiveCodec.encode`将空字符串显式转为零长度Uint8Array，避免当前设备原生TextEncoder返回undefined。空日志附件保留合法零字节内容；原生测试覆盖空文本、空SHA-256及完整问题包往返。
- `Network.exportHar`将内部`key/value`请求/响应头映射为HAR 1.2的`name/value`，MIME取真实Content-Type；未知MIME保持空，不推断为text/plain。
- 请求列表摘要不启用文本复制，以免吞掉整卡点击；详情仍可复制。进入请求详情、编辑页或显示重放结果时重置网络页滚动起点，关闭再打开面板仍保留当前阅读位置。
- Crash列表只展示时间、类型、关联会话及落盘时间；完整堆栈进入独立详情，导出操作位于正文之前。避免64KiB日志把关键操作挤到长页面尾部，系统返回先退出详情。
- `WindowProbe`同时观察`navDestinationUpdate`和`navDestinationSwitch`；回到业务NavBar时更新页面身份并恢复隐藏入口，面板自身的导航不改变业务页面身份。停止时成对注销两类监听。
- `StateDefinition.model`仅允许`V1 | V2`，装饰器说明放在label。面板动态Builder参数通过回调读取，普通快照列表的更新必须进入渲染身份，不能以稳定ID冻结旧值。
- `PanelSwitch`用V2本地draft同步原生Toggle，用户回调前更新draft；value/busy变化仅在空闲时对齐外部值，程序回写相同值与卸载后的事件不发起操作。不得只靠model.busy防重复：ArkUI回写旧isOn可在异步操作结束后触发onChange，导致刚关闭的Web再次开启。
- Overlay的全局Builder根组件设置透明命中，避免BuilderProxyNode阻断业务；入口和面板使用`BLOCK_HIERARCHY`保留子节点响应并阻止触摸下穿，不能用`Block`阻断面板控件。
- Overlay以实际`onAreaChange`挂载区域把窗口避让换算成局部坐标，避免重复避让和面板越界；HDS子页面开启`enableComponentSafeArea`避免标题覆盖正文。
- Overlay登记当前ApplicationContext的environment回调，系统颜色/字体等配置变化时在原UIContext调用ComponentContent.updateConfiguration并重算避让；销毁按回调ID注销，迟到事件不访问已释放节点。
- Demo使用AppStorageV2.connect的DemoState、demo_preferences、demo.db/demo_notes、cacheDir/demo_cache，通过公开适配器登记；不扫描宿主未注册资源。停采启动只登记内存映射，首次启用前准备其余存储示例，持久化启用在启动时准备；重复开关不重建，销毁等待在途准备结束后关闭RDB连接。Demo声明INTERNET，只访问127.0.0.1的18765/18766端口；18765本机服务由仓库scripts/demo-runtime-server.mjs提供，18766用于实际连接失败/回退验证。
- DemoSession拥有HAR运行时、Overlay、订阅和RDB连接；页面销毁等待初始化结束后释放。`@Entry.onBackPress`和业务`HdsNavDestination.onBackPressed`都须转发给Overlay，避免子页面先处理返回而退出业务页。初始化不自动开启采集；首次由用户显式开启，之后恢复持久化选择。
- Demo主题/语言由Configuration.onReset事务调用ApplicationContext.setColorMode/setLanguage并更新V2文案，事务失败恢复先前值，环境/配置变化清空演示Repository结果。网络stale结果不得写入新缓存。
- Demo的受控Crash入口仅在调试构建展示且要求采集已启用。系统确认后flush测试标记，在独立定时回调抛出未捕获Error或调用当前进程的process.abort以验证NativeCrash；取消不触发，销毁移除待执行定时器。设备验收必须读取真实APP_CRASH及关联上一会话，不能以手工记录代替，也不能将主动触发案例计为独立故障评测。
- `FaultLab` 是HDS业务导航中的开发实验页，包含6类有界性能工作、9类真实异常入口和6个公开组件。性能上限为CPU约60ms/500万次循环、4MiB缓冲、20次500项序列化、100条日志和90次33ms状态更新；保留内存3秒后释放。停采、退出、隐藏页面和用户停止均取消定时工作与待执行崩溃，重启实验先清理旧资源。默认不开压力，风险组件按需挂载，正常对照保持系统主题资源。
- `entry/src/main/ets/components` 与 `utils` 是公开文档提取根；`FaultCases` 包含正常边界工具与受控故障函数。类数组参数使用空数组，不臆造构造器；Object/数组返回值由编译器推断类型并以String展示。未支持类型保留unsupported原因。自动生成的函数示例仅在点击后调用且捕获错误，不代表真实APP_CRASH实验。
- Demo调试区提供应用内1×/1.75×字体、横屏/竖屏及恢复操作，使用ApplicationContext与当前主窗口的公开API；保存首次操作前的原值，恢复或页面销毁时还原，不修改系统设置。验证以实际窗口尺寸/字形高度和浮层边界为准，不把旋转API成功当作屏幕已变化。
- 性能recordTiming要求宿主提供明确名称、起止点和0–24小时的有限耗时，最多100项且副本返回。Demo使用systemDateTime.getUptime的单调时钟；首屏定义onCreate到首次FrameCallback，详情定义点击到NavDestination.onReady，均不冒充系统冷启动/屏幕呈现耗时。timings.json随问题包导出。
- 设计合同见 monorepo 的 `docs/runtime-kit-design.md`；具体F1–F12完成状态以扩展计划和证据对账。

## Required Development Baseline

- Use HarmonyOS Stage model and preserve the generated project structure unless an approved architecture change requires otherwise.
- New ArkTS UI uses state management V2. Do not introduce V1 decorators.
- Prefer documented HDS capabilities, then system preset components, then standard ArkUI components.
- Verify API signatures, versions, devices, permissions and system capabilities against the current SDK and matching HarmonyOS skills.
- Do not add dependencies, modules, permissions, routes or compatibility layers without a real requirement and verification plan.

## Project Facts To Maintain

- Keep this file synchronized with the actual products, modules, package types, public entry points and dependency directions.
- Record target devices, window forms, orientation, regions, network/account prerequisites and real-device requirements when they become known.
- Record the launch Ability, first page, navigation mode, external entry points, state/data/storage choices and permission inventory when implemented.
- Record project-specific HDS fallback decisions, accessibility/localization scope, performance budgets and release constraints when established.
- Record exact validated lint, build, test, run, UI and log commands when the project introduces custom products, modules or targets.

## Change Synchronization

- Review this `AGENTS.md` for every APP or module change.
- Update it in the same change whenever architecture, API baseline, devices, modules, dependencies, commands, routes, state/data design, permissions, public contracts, performance budgets, validation matrix or known constraints change.
- If a change does not alter durable project facts, do not add timestamps or task logs; report that this file was reviewed and required no update.
- Never store passwords, tokens, certificates, private keys, real accounts, device identifiers or transient command output here.

## Verification

- Before editing, run the HarmonyOS project preflight through `harmonyos-deveco-cli`.
- After changes, run affected-path lint, affected module build and the tests required by the change risk.
- UI and user-flow changes require application run, UI/layout evidence and error-log checks on an appropriate emulator or authorized device.
- Build success alone does not prove tests, UI, functionality, performance or real-device behavior.
- Mark unavailable checks as unverified and document the remaining risk.
- `pnpm test:kit`（monorepo根目录）将同一份平台无关 `.ets` 源码转换执行行为测试；不替代 ArkTS 编译或设备测试。
- 本工程执行 `devecocli check arkts debugkit/src/main/ets/*.ets`、`devecocli check lint debugkit/src/main/ets` 与 `devecocli build --modules debugkit --build-mode debug`。CLI lint 当前可能在报告含 Error 时仍退出0，必须同时检查报告内容。
- CLI Lint的`Files checked`来自报告内file/path条目；无缺陷报告可能显示0，不能单凭该值证明检查覆盖。真实ArkTS命名文件检查与HAR编译另列证据；SDK的可抛异常/消费者权限警告不能记作零告警。
- `debugkit/src/ohosTest` / `RuntimePlatformTest` 为HAR独立设备测试，使用公开Index入口。官方Hvigor运行 `onDeviceTest -p product=default -p buildMode=debug -p module=debugkit -p scope=RuntimePlatformTest -p coverage=false`；必须传明确buildMode以满足Kit策略。测试源码不放入Entry以避免静态Kit导入触犯受控加载规则。
- `pnpm verify:kit-device`在monorepo执行，`OHMATE_DEVICE_PROJECT`可指向已签名同源码副本；核对HAR/测试源码身份、唯一模拟器、新报告和完整用例结果。Hvigor可能在用例Error时仍退出0，必须同时检查`test_result.txt`，失败/缺失/忽略均不算通过。
- `pnpm verify:kit-ui <suite>`通过官方CLI对同源码签名Demo执行真实点击、输入、滚动与布局断言，并保存设备导出文件；源码身份只排除Finder元数据。各suite结果分开，不把任一套通过当作全部F1–F12通过。
- `pnpm verify:kit-release-device`使用已有签名副本和无Kit独立基线；未签名内容必须与Guard候选完全一致，签名后原有条目逐字节核对，仅接受当前官方新增的8字节`.pages.info`并保留原文与双哈希。实际设备无入口、业务计数、前后台/重启及自有存储无变化证据绑定当次contentHash/policyIdentity，之后才允许标准Guard通过；不禁用Guard、不生成签名、不修改HAP。
