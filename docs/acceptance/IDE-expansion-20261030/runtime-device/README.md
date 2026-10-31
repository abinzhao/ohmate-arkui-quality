# Debug Kit 原生设备验收

本阶段在 API26 手机模拟器上执行。官方 CLI 已在隔离工程生成调试签名；源码工程不存放签名材料。设备测试与原生 Demo 已实际安装、启动，完整 F1–F12 交互验收继续进行。

## 当前原生回归与Heap边界

[14项原生平台测试](./heap-native-result.json)全部通过。[新增Heap用例](./heap-native-test_result.txt)连续四次调用真实HiDebug，核对本作用域最多三份保留、8MiB单文件限制、超限清理及最终测试文件释放。采用API24+的`needClean=true`释放快照缓存，[四次实际结果](./heap-native-outcomes.json)仍全部为`HEAP_FILE_LIMIT_8MIB`，耗时572/422/381/419ms。此结果证明边界拒绝与清理，未证明Heap成功导出或Profiler导入；不扩大上限、不截断或改写原始Heap。

DebugPanel主文字采用组件前声明的Resource常量，以固定API26导航字节码生成顺序。当前[设备六项主题/语言回归](../final-verification/panel-resource-theme.json)通过，深浅色实际像素、业务缓存重置与重启语言恢复均有效；常量未冻结具体色值。

## 采集开销的成对测量

`node scripts/verify-kit-overhead.mjs`在同一进程、相同业务首页、面板关闭时执行停采→开启→停采→开启→停采五阶段，各阶段30个间隔样本。外部读取应用`/proc/<pid>/stat`及`status`；官方NDK编译的独立探针仅查询`sysconf(_SC_CLK_TCK)=100`，运行后删除。此前整机`/proc/stat`读取被拒绝，未提升权限。

[预先冻结内部预算](./overhead-budget.json)为单核CPU增量≤5%、RSS增量≤16MiB。[两组结果](./overhead-result.json)为CPU增加3.255/3.698个百分点、RSS差值-5027840/-647168bytes，均未超预算。负RSS如实保留，受GC和系统页回收影响，不能解释为Kit节省内存。只验证采集开关增量，未覆盖Kit加载占用、面板打开、Web与重型采集，也不等同官方性能验收。

后续[原生面板测量](../final-verification/panel-overhead-result.json)使用[独立冻结预算](./surface-overhead-budget.json)，在保持采集开启时测量关闭/打开首页的五阶段对照。两组CPU增量0.253/0.553个百分点，RSS增量126976/2437120bytes，满足相同5个百分点/16MiB内部限额。Web打开控制台后的停用操作未通过，失败测量不进入通过统计。Kit初始化与重型采集仍另行验证。

Web后续通过插桩定位旧Toggle反向回写事件，修复后[完整五阶段](../final-verification/web-overhead-fixed.json)通过，CPU差值−0.274/−0.115个百分点、RSS差值−1867776/−342016bytes，均满足冻结预算。关闭后连续观察stopped且vConsole已销毁。该记录绑定修复后的源码与签名HAP，早期失败记录保留。

## 自动接入启动与生产排除

`OHMATE_DEVICE_PROJECT="<已签名Demo>" pnpm verify:kit-startup-device`的[五组设备结果](./startup-activation/result.json)通过自动浮层、返回保留业务、停采后进程重启、显式启用、前后台、terminateSelf后的重新创建。设备首次发现数字窗口ID违反Kit标识契约，生成代码现使用`window-<系统ID>`；启动不再强制enabled=true，可选activationEntry提供显式入口并保留停采设置。

独立无HAR/插件基线保留相同生成宿主源码与false构建字段，两个未签名HAP均124104bytes、内容122664bytes，[内容身份及体积完全相同](./startup-activation/startup-size.json)。签名后已有条目逐字节一致，唯一新增`.pages.info`用当前SDK `PageInfoGenerator.generateBitMap()`从实际签名包重新计算匹配；不沿用另一应用的固定页映射。实际Release计数/前后台/重启通过，自有配置和采集文件hash、大小、修改时间未变化；随后[标准五层Guard](./startup-activation/release-report.json)通过。临时消费工程复用已有测试应用签名，未生成或展示签名材料。

## Native Crash 与 Web 页签

`pnpm verify:kit-ui native-crash` 的[当前设备结果](./native-crash-result.json)通过取消确认、真实SIGABRT终止、重启后session/build/落盘时间关联及单次Crash问题包导出。Demo只在debug并启用采集时提供入口，确认后先flush标记，再调用`process.abort()`。原始[问题包](./native-crash-issue.zip)和[界面](./native-crash-associated.png)保留；主动触发仅验证采集链路，不是独立诊断正确率样本。

实际API26事件返回`exception.frames`，旧代码只检查`stack`字符串，导致“结构化堆栈缺失”误报。[失败用例](./native-frames-before.log)和[44项运行时回归](./native-frames-after.log)记录修复；数组需包含文件与有效PC/源码行，空数组和空帧仍标missing。Core同时修复真实`SI_TKILL`子码丢失，保留[失败](./native-sicode-before.log)与[回归](./native-sicode-after.log)。[原生IDE三项验证](../../../evidence/98ee57f87f1f18acaea457ae933380bcb0b61ad0458a3366b16f909270a52af1.json.gz)确认当前包导入、轨迹阅读和三格式导出均保留源码`DemoSession.ets:219:42`、会话和SIGABRT/SI_TKILL；外部日志64KiB截断仍明确展示。

`pnpm verify:kit-ui web-tabs` 的[设备结果](./web-tabs-result.json)通过真实本机请求、Log/System/Network/Element四页签、原生日志桥、停用及离页卸载。[System](./vconsole-system.png)、[Network](./vconsole-network.png)、[Element](./vconsole-element.png)为实际ArkWeb截图，不暴露未授权Storage页签。顶层Log与日志过滤Log按实际节点类型区分。

## 平台测试

执行官方 Hvigor：

```sh
hvigorw onDeviceTest -p product=default -p buildMode=debug -p module=debugkit \
  -p scope=RuntimePlatformTest -p coverage=false --no-daemon
```

[首次日志](./instrument-before.log)显示退出码为 0，但实际 4 项中 3 项 Error、1 项通过。不能以 `BUILD SUCCESSFUL` 判定用例成功。

- `DEFLATE_INCOMPLETE_1`：`1` 是 `STREAM_END`，应用错误地从传入的 `ZStream` 读取总长度。当前 SDK `Zip.getZStream()` 返回原生更新的流状态；压缩/解压均改从该接口核对长度，保留截断、尾随和超限拒绝。
- Preferences `The context is invalid` / RDB `Illegal context`：测试传入委托 Context；改用其 `getApplicationContext()` 后平台存储成功。未改写生产存储适配器。
- 新增空数据、截断、尾随字节和错误输出尺寸验证。

[修复后日志](./instrument-after.log)、[原始用例报告](./native-tests.txt)和[门禁结果](./native-result.json)：5 项通过，Failure/Error/Ignore 均为 0。这是该结果所绑定源码版本的原生平台证据，后续 UI 修改需要重新记录最终源码身份。

`pnpm verify:kit-device` 接受 `OHMATE_DEVICE_PROJECT` 指向同源码的已签名副本。入口核对源码 hash、单模拟器、报告生成时间、完整用例名和汇总计数；构建成功而测试失败仍返回失败。

## 实际 Demo 发现

1. 状态注册 `model` 错传装饰器文字，导致 `STATE_REGISTRATION`、初始化中止。Demo 改传 `V2`，公开/消费契约限制为 `V1 | V2`，装饰器说明保留在 label。
2. Builder 直接以自定义组件为根，生成 `BuilderProxyNode`，隐藏浮层仍拦截业务触摸。按官方 BuilderNode 文档给根组件设置透明命中属性后，实际计数从 0 增为 1。[失败截图](./overlay-blocked.png)。
3. 面板 `HitTestMode.Block` 同时阻断子节点；改为 API20 起提供的 `BLOCK_HIERARCHY`，全屏按钮和模块导航已实际可操作。
4. 按值传入 `@Builder` 的文案/选择状态保留初始值；改为在 Builder 内读取回调，已验证启停按钮、事件字节数和 running 状态。更新同 ID 的普通快照时同步调整列表 key，已验证环境切换后有效 URL 更新为 18766。[旧状态截图](./panel-stale-before.png)。
5. HDS 标题默认不提供组件安全区，开启 `enableComponentSafeArea` 消除内容与标题重叠。浮层按 `onAreaChange` 实测区域，将窗口避让转换为局部坐标；[当前截图](./measured-bounds.png)与[实际构建](./demo-build.log)验证面板处于137–2782px的内容安全区，标题在360–556px、正文从668px开始。新安全区行为用例和其余同源用例共40项通过。
6. 实际导出的 HTTP Archive 将内部请求/响应头 `key/value` 直接序列化，缺少 HAR 1.2 的 `name`。同源用例与[设备文件检查](./network-before.json)均失败，[原始文件](./network-before.har)保留。导出层改为 `name/value`，MIME读取实际 Content-Type；脱敏先于映射。[修复后结果](./network-after.json)及[设备导出 HAR](./network-after.har)通过，41项同源用例通过，[API26构建与安装](./network-build.log)成功。格式依据为 [HAR 1.2 冻结规范](https://www.softwareishard.com/blog/har-12-spec/)。

## 可重复设备交互入口

在仓库根目录启动 `node scripts/demo-runtime-server.mjs`，建立模拟器18765到本机18765的HDC反向转发并运行同源码签名Demo后，执行：

```sh
OHMATE_DEVICE_PROJECT="<已签名同源码工程>" pnpm verify:kit-ui network
```

脚本核对HAR、Demo与测试源文件身份，排除Finder元数据；仅接受唯一模拟器。每步保留原生布局，按实际可见节点点击、输入和滚动；最后拉取Demo沙箱自产文件独立解析。结果在`build/kit-ui-verification`。

`network` 已验证环境有效地址、真实HTTP 200、成功/空结果/503/超时Mock、HAR导出与格式，见[截图](./network-export.png)。`fallback` 已验证真实18766连接失败：开关关闭时抛出`NETWORK_OFFLINE`，开启后返回`fallback · 200`，原始失败仍保留在[设备HAR](./fallback.har)中；[五项结果](./fallback-result.json)通过。其它suite结果独立记录，未执行或未通过时不能计为已验收。

文本输入验证遇到模拟器小艺输入法首次启动的[隐私同意页](./keyboard-onboarding.png)。实际窗口名为`inputmethod0`，Demo因此进入后台；未同意任何模式，已选择退出输入法。此前“输入后面板消失”不能仅归因于额外Back键。`storage`的[表单输入/修改](./storage-input-pending.json)仍未通过，资源读取、无需输入的清理和已有原生写入测试单独计证。

| 独立设备范围 | 已观察结果 | 证据 |
| --- | --- | --- |
| 扩展 | 授权扩展读取配置及网络，故障扩展实际抛错并进入failed，显式重试恢复初始化；故障后主面板可用 | [结果](./plugins-result.json) |
| 数据与状态 | 真实Preferences、RDB schema、AppStorageV2和缓存读取；V2状态登记及注册根下的实际组件树 | [结果](./storage-read-result.json)、[组件树](./component-tree.png) |
| 存储清理 | 取消保留缓存；确认后清空注册缓存，清理前备份在设备落盘并包含原内容 | [结果](./storage-clear-result.json)、[备份](./cache-backup.txt) |
| 性能与问题包 | 原生VM Heap概要；问题包包含实际进程PSS/VM指标、用户点击标记、会话落盘时间及设备信息；普通导出不含原始Heap | [结果](./diagnostics-result.json)、[设备ZIP](./last-issue.zip)、[曲线](./performance-chart.png) |

扩展复测另发现关闭已失败模块会把原始错误替换为`PLUGIN_CONTEXT_DISPOSED`。新增失败用例后，修改清理成功分支以保留原状态/原因；42项[同源回归](./runtime-after.log)、[API26构建](./plugin-close-build.log)及[七项设备回归](./plugin-close-result.json)通过，含关闭后原错误保留和主面板继续可用。表中旧版本UI通过范围仍保留原源码身份。

## 请求重放与业务导航

请求卡片中心的可复制URL拦截整卡点击，[初次失败](./replay-click-before.json)及[截图](./replay-click-before.png)保留。摘要改为不可复制后，详情实际打开，但继承了列表滚动偏移，[第二个界面问题](./replay-scroll-before.png)导致标题在视口之外。进入详情、编辑或重放结果时重置滚动起点，详情保留复制能力。[重放结果](./replay-result.json)、[设备HAR](./replay.har)及[构建](./replay-build.log)通过：实际HTTP响应200、关联原请求；独立读取该HAR确认仅有一条关联重放，取消确认没有额外发送。

Web验证已实际加载本机页面，但面板内系统返回先弹出了底层业务NavDestination，Web实例随之注销，见[失败记录](./web-navigation-before.json)与[界面](./web-navigation-before.png)。Demo补齐业务`HdsNavDestination.onBackPressed`转发；后续设备验证确认关闭面板保留业务页。继续验证发现隐藏页返回NavBar时入口未恢复，[记录](./navbar-before.json)保留前三项已通过行为和失败点。`WindowProbe`补充官方`navDestinationSwitch`，忽略面板自身的导航并成对注销监听；[43项同源回归](./navigation-runtime-tests.log)、[命名文件检查](./navbar-check-after.log)及[API26构建](./navbar-build.log)通过。完整导航与Web设备链路仍按各自结果记录。

[生命周期设备结果](./lifecycle-result.json)已通过：详情业务页、先关闭面板保留业务页、隐藏页面移除入口、返回NavBar恢复入口、停用/重新启用和进程重启恢复设置。[Web设备结果](./web-result.json)已通过：真实HTTP页面加载、登记实例、注入mounted、实际vConsole入口、业务请求、带`web/demo.web`来源和`demo-web` Trace的[原生日志](./web-logs.txt)、关闭后移除vConsole及离开页面注销实例。[注入界面](./web-mounted.png)保留实际状态。

原始Heap[首次采集失败](./heap-before.json)是路径错误：系统`dumpJsHeapData`写入应用公共files，而代码使用HAP私有files。实际生成文件26003493bytes，超过冻结8MiB上限；文件不存在错误曾掩盖了超限。路径及本作用域超限文件清理已修复，[检查](./heap-check.log)与[构建](./heap-build.log)通过。未加载Web的新进程[复测](./heap-after-limit.json)明确返回`HEAP_FILE_LIMIT_8MIB`，采集耗时422ms；[实际目录检查](./heap-cleanup.log)确认历史超限文件和本次超限文件均已清除。未放宽上限，原始Heap成功采集、另存和Profiler导入仍不计通过。

## 空日志归档与系统文件往返

新进程没有日志时，[首次问题包导出失败](./empty-export-before.json)，[实际界面](./empty-export-before.png)显示`Cannot read property slice of undefined`。[临时堆栈](./empty-export-stack.json)定位至`IssueArchive.create`复制附件；新增[原生空文本用例](./empty-text-before.txt)确认当前设备的`TextEncoder.encodeInto('')`未返回Uint8Array。编码层显式处理空字符串后，[6项平台测试](./empty-text-after.txt)及[源码绑定结果](./empty-text-native-result.json)全部通过，包含空文本、标准空SHA-256和空日志问题包往返；临时堆栈插桩已移除。

系统Picker另存默认名称增加时间戳，避免连续保存时命中“已有重名文件”，内部固定导出槽不变。[8项设备结果](./picker-result.json)通过：取消另存、选择Documents、实际写出、系统Picker读回并经CRC/SHA校验、本次计数标记出现在只读回放、无当前会话写入口、取消导入保持原回放、返回当前会话。[回放界面](./picker-replay.png)和[导出源包](./picker-source.zip)保留。系统返回先退文件目录，测试须确认SheetPage已关闭，不能用被遮挡的底层文本判定取消成功。公开Documents不对HDC开放，因此没有声称外部保存文件逐字节比较通过。

## 真实系统 Crash 与上一会话

Demo新增受控Crash入口，确认前说明会退出，先flush测试标记，再在独立事件回调抛出`OHMATE_DEMO_EXPECTED_JS_CRASH`。取消不会退出，未启用采集不会触发。系统faultlogger确实生成JsError，HiAppEvent在下次启动交付并关联session/build/time；不是手工写入Crash。

[首次测试](./crash-before.json)通过身份关联后发现完整堆栈超过60KB，列表的导出操作被挤到长页面末尾。当前改为摘要列表和独立详情，详情的返回/导出位于正文前，并重置实际`ohmate.timeline`滚动位置。[7项完整设备结果](./crash-result.json)、[导出界面](./crash-associated.png)、[崩溃前落盘](./before-crash.json)、[系统事件](./crashes.json)和[关联问题包](./crash-issue.zip)已保存。独立解包确认session与崩溃前一致，测试标记保留，历史包不包含当前performance/network附件。

[产品Core解析结果](./crash-core-result.json)从第一次测试的原始系统日志识别`Error`、预期错误消息和`entry/src/main/ets/DemoSession.ets:214:57`。这是日志文本解析证据；IDE直接导入完整Debug Kit问题包尚需补齐跨包格式支持，不能由日志文本通过推断ZIP导入通过。

## 边界

原始Heap、运行时开销和部分输入交互尚未完成；旋转/大字体与生产行为的新证据分别见后文。生命周期、Web、Picker、Crash和同进程前后台已完成范围见独立结果，未覆盖范围不外推。当前记录不表示完整产品验收或官方独立指标通过。SDK可抛异常与消费者权限编译告警继续保留；Mac前台仍锁屏。

## 生产包实际行为与五层门禁

`OHMATE_DEVICE_PROJECT="<已有签名副本>" pnpm verify:kit-release-device`首先构建当前候选与独立无Kit基线。候选在缺少行为证据时仍由ReleaseGuard阻断；使用已有签名配置构建基线，不禁用候选Guard或修改任务依赖。

两份未签名HAP的编译内容完全一致，contentHash为`5e5f64cdba7a2cc6f3c57dd2d6092b13fede76d3127a41d84470a849a7874f47`。官方SignHap新增`.pages.info`八字节`2022222222222202`；签名前所有条目与签名后逐字节一致，完整签名包的独立哈希保留在[结果](./release-behavior/result.json)，没有重写包或把两个完整包称为字节相同。

[七项验证](./release-behavior/result.json)通过：实际安装启动、五次计数、Home后恢复继续计数、进程重启后再次计数，均无调试入口；[前](./release-behavior/before.json)/[后](./release-behavior/after.json)快照中Kit自有Preferences与采集文件的名称、内容hash、大小及mtime不变。既有debug数据保留，不把“未新增或修改”说成“删除历史数据”。[入口反汇编](./release-behavior/entry-appearance.pa)无工厂/动态加载调用，结合运行时无入口和无采集变化证明该Entry没有启动Kit监听；未声称枚举了系统全部监听器。

设备证据绑定当次contentHash、policyIdentity与证据文件SHA-256后，标准`assembleApp`的[五层Guard](./release-behavior/release-report.json)全部通过。当前[体积比较](./release-behavior/size-measurement.json)为162881bytes内容、0bytes增量。[生产业务截图](./release-behavior/release-business.png)和[完整行为证据](./release-behavior/device-behavior.json)保留。范围为API26模拟器，物理设备和其它SDK不外推。

## 组件布局与绘制订阅

`pnpm verify:kit-ui component-observation`验证指定`demo-counter`实际Text节点。[两项结果](./component-observation-result.json)通过：一次业务更新后[布局/绘制各增加1](./observer-counts.json)；点击停止后[状态更新数2→3而布局/绘制保持1](./observer-stopped.json)，[实际面板](./component-observer-stopped.png)保留。第一次脚本按祖先容器寻找按钮，但简化Inspector将多个条目展平成Scroll的同级节点，误点上一个条目；修复为按目标描述与下一标题之间的按钮定位，未修改产品或断言阈值。

## 主题与配置恢复

深色截图复核发现[旧浮层](./theme-before.png)的HDS导航已经变黑，但标题和分组仍为浅色。当前SDK `ComponentContent.updateConfiguration()`要求动态节点显式处理系统配置变化；Overlay补齐ApplicationContext的environment监听、原UIContext更新与销毁注销。依照[ArkTS检查](./theme-check.log)与[实际构建安装](./theme-build.log)，[五项配置行为](./presentation-result.json)通过：真实缓存、语言即时更新、配置重置缓存、重启恢复语言、切回中文。

[修复后深色](./theme-dark.png)与[浅色](./theme-light.png)人工复核显示文字、分组和操作统一切换；原图1308×2880在固定标题空白位置(654,187)分别为RGB(0,0,0)和RGB(241,243,245)，旧图两态均为RGB(241,243,245)。这一独立像素核对未回填到旧runner结果；当前`presentation`脚本已增加相同检查，依赖本机Python/Pillow，后续运行将单独记录`theme-background.json`。

[当前独立HAR消费](./har-consumer-current.json)再次通过源码模块移除后编译、产物包含运行时代码、撤销恢复依赖三项。最新[生产体积测量](./release-size-current-measurement.json)为158273bytes内容、0bytes增量；[Guard报告](./release-guard-current.json)继续因缺少behavior证据阻断。该次内容身份不替代后续改动后的生产验证。

## 入口、存储删除与主题像素

[入口交互7项](./entry-interaction-result.json)通过：真实拖动吸附在安全区、长按收起、点击展开及再次打开面板；Home后无浮层，同进程返回前台只恢复入口；扩展重新取得有效上下文。[恢复截图](./entry-resumed.png)保留实际状态。

[存储删除9项](./storage-delete-result.json)通过：AppStorageV2计数重置、RDB单条删除、Preferences单键删除保留其它键、删除已授权Preferences文件、业务V2同步值及重启重建。每项先取消再确认，独立拉取[状态备份](./appstorage-v2-delete-backup.txt)、[数据库备份](./database-delete-backup.txt)、[Preferences备份](./preferences-delete-backup.txt)，核对原始测试键。此范围不包括仍被输入法首次同意页阻塞的表单输入。

新增像素断言已随[完整presentation套件6项](./presentation-pixels-result.json)真实运行，[像素结果](./theme-background.json)确认浮层标题深浅色差异；语言即时更新、缓存重置及重启恢复同时通过。

## 设备问题包到原生IDE

Core旧导入器把实际schema1的多JSON问题包拒绝为歧义ZIP。新增六组测试先失败后修复：独立识别Kit格式，保持旧格式限额；完整校验manifest、CRC/SHA、bundle/build/session/时间与落盘身份。对多Crash要求选择后再导出；零Crash仅保留时间线与缺失项。仅有HiAppEvent结构化JsError时按其实际name/message/stack分析，不猜故障名称。18项Crash回归和7项真实Bridge用例通过，`pnpm check`通过。

[原生IDE三项结果](../../../evidence/6f6c6b901454597ee798246efd57ce340e4ce4c8f865afc2d8583bf3f79a8a8c.json.gz)绑定插件ZIP `fb247848d8e7e47c08fac8f3294787960dbbf47008bb6454c9c9e490cb4555fa`。同一[设备实产包](./crash-issue.zip)经原生服务及随附Bridge导入，识别预期Error、DemoSession源码行214及上一会话；[原生阅读页](./issue-import-native.png)展示会话/构建/附件哈希/时间线，JSON、Markdown、HTML导出均保留标记和关联身份。未配置模型、历史附件缺失仍如实标为incomplete。此处验证原生服务和Swing阅读器，不代表前台文件选择器、键盘输入或独立指标。

可复验命令为 `OHMATE_HOST_OUTPUT=<隔离宿主输出> OHMATE_HOST_PROJECT=<其下测试工程> node scripts/verify-host-issue-import.mjs`；独立Harness须使用当前源码构建。已有DevEco实例占用旧验收配置时，使用复制配置和独立缓存启动新实例，不删除现有目录锁或中止用户进程。

## 同问题包原生导入边界

`RuntimePlatformTest`增加同一设备ZIP及版本、身份、哈希、缺字段、未知字段、截断六种边界包。`scripts/prepare-issue-fixtures.mts`使用独立ZIP写入器保留有效CRC，语义破坏不会被提前的ZIP格式错误掩盖；`--check`核对全部原字节。设备runner同时记录fixture身份，原包SHA-256为`0fa25caef2ae94e8548b79e585fca5027be8487dff1faeb685aed1bdd96e6e3d`。

[首次原生13项结果](./issue-native-before.json)中11项通过、2项失败，[原始报告](./issue-native-before.txt)确认ArkTS曾接受缺少scope和未知manifest字段，而Core已拒绝。导入器对齐完整字段集合及有界文本后，[13项原生结果](./issue-native-after.json)和[原始报告](./issue-native-after.txt)全部通过。合法包保留上一会话、Crash、标记和missing，读取前后原包hash不变；六类边界均返回预期错误。Core对同七个ZIP的新增用例通过，Crash回归共19项；43项运行时同源回归通过。

上述验证完成TypeScript、Kotlin原生宿主与ArkTS对同一设备包的消费链路。最终发行包的重新构建、消费及宿主证据仍需绑定最终版本，不能直接复用旧ZIP哈希。

## 日志、设备信息、计时与组件高亮

[日志7项](./logs-result.json)通过真实console采集、暂停冻结阅读、暂停期间继续采集并[导出](./paused-logs.txt)、恢复实时、级别空结果、取消清空和确认清空。初版设备脚本曾选中被面板遮挡的业务error按钮；现将面板目标限定在实际Overlay子树，避免误点底层同名控件。[清空界面](./logs-cleared.png)保留。

[设备信息与耗时5项](./info-timing-result.json)通过，[文本](./device-info.txt)含实际BundleInfo、屏幕、密度、系统内存及未授权网络/LANG缺失。原生测试安装的debugkit_test与entry同时列出，没有强行隐藏测试模块。[问题包](./timings-issue.zip)中的首屏构建帧与详情页构建均有非负有限耗时和明确起止点，不等同系统冷启动或屏幕呈现时间。

[组件3项](./components-result.json)通过共享V2状态读回、更新/布局/绘制分别计数和高亮位置。[截图](./component-highlight.png)中左侧边框的[实际像素](./highlight-pixels.json)与注册业务根顶边对齐。当前仅验证注册根，旋转/缩放子节点和实际布局/绘制订阅计数仍单独验收。

本次导入修复后的[HAR无源码消费](./issue-har-consumer.json)再次通过，包含当前发行HAR编译、HAP运行时代码和撤销恢复依赖。

## 应用内字体与窗口方向验证

Demo新增显示适配操作：1×/1.75×字体、横屏/竖屏、恢复原显示。只操作应用字体和当前主窗口，不改变系统设置；原值在首次操作前记录，显式恢复或页面销毁时还原。[构建安装](./display-build.log)通过。独立[ArkTS checker](./display-check.log)仅报已有的生成模块BuildProfile无法解析，实际Hvigor已生成并编译该模块；没有伪造源码BuildProfile规避检查。

[5项设备结果](./display-result.json)通过：浮层标题实际增大、大字体下环境切换可达、真实窗口变为横向且浮层/导航位于窗口内、横屏大字体模块导航、恢复原方向与字体。[大字体](./large-font.png)、[横屏](./landscape-large-font.png)、[恢复](./display-restored.png)保留。横屏短视口通过滚动访问模块，未把视口外项目视为内容丢失；测试首页识别同时使用摘要，避免在模块卡片滚出首屏时连续Back退出应用。该结果不覆盖传感器旋转、平板、折叠屏或读屏。

[字体实测](./font-heights.json)为标题90px→158px，恢复后回到90px。[整表清理与调试态重置8项](./table-reset-result.json)在源码稳定状态下通过：取消保留、确认清空RDB、[清理前备份](./table-backup.txt)、环境切换后恢复默认、入口/采集关闭且业务数据库不被重置钩子重新写入。[复位界面](./reset-defaults.png)保留。
