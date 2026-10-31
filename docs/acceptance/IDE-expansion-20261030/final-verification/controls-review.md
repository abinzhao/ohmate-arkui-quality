# Demo 首屏延迟显示验证

供消费工程与验收人员使用。范围为Demo的`DemoState.testingReady`、`DemoSession`的启用同步与`pages/Index.ets`测试区显示条件；HAR运行时源码与发行ZIP/HAR未变。工程实际SDK为26.0.0，模块为`entry`/`debugkit`；沿用V2状态、HDS导航和既有控件。

## 状态合同

| 状态 | 首屏行为 | 保留内容 |
| --- | --- | --- |
| Debug、Kit可用、首次停采启动 | 显示启用按钮、运行时状态与业务计数；不构建网络、崩溃、显示测试区 | DemoState、DemoSession及已注册资源 |
| 首次成功启用或启动恢复enabled | testingReady置true，构建既有测试区，沿原入口运行能力 | 原字段、确认、导航和平台调用 |
| 再次停采 | 保留测试区与启用入口；崩溃仍仅在enabled时允许 | 配置和存储由原生命周期管理，控件不重复挂载 |
| Release或Kit排除 | 编译期分支排除调试入口 | 业务计数与原生产页面 |

适用规则为H7-D01（真实基线）、H7-C06（适用状态）与H7-E01（既有能力门控）。仅修改显示时机，不增加API、权限、材质或设备能力。手机模拟器上的运行证据不能代表完整多设备、读屏或物理设备验收。

## 失败与验证

[原五阶段初始化](./budget-loading-failed.json)第一组RSS增量17627136bytes，超过冻结16777216bytes；第二组13805568bytes。未删除失败或更换预算。

[官方映射对照](../../../evidence/e42c113e7287d9776e8953642bb9369b8f682dc4aeef169a2d1aec00e421f63f.json.gz)观察到Native分配、字体、渲染与系统库增量；完整原始分项保存在[无Kit](./controls-off.smaps)和[初始化](./controls-on.smaps)。这是单对诊断，不作为预算通过证据，也不证明唯一归因。反汇编确认PlatformFactories的类型导入已擦除，因此未修改该工厂。

第一版按enabled挂载的[初始化五阶段复验](./controls-loading-result.json)通过：两组RSS增量9992192/12343296bytes，CPU增量0.002217/0.125004个百分点。源码身份`c66938f1…`，开启HAP身份`d21c6e23…`。同版[采集复验](./controls-collection-failed.json)仍失败：RSS增量17143808/567296bytes，第一组超过冻结16777216bytes。初始化通过不代表该版完整开销通过。

当前修改保留首次启用后的测试区，减少停采切换时的销毁与重建。[初始化复验](./controls-sticky-loading-result.json)通过：两组RSS增量9734144/7452672bytes，CPU增量0.030685/−0.030792个百分点。源码身份`035e3b5a…`、开启HAP身份`00596140…`。[采集复验](./controls-sticky-collection-result.json)仍失败：RSS增量17108992/20480bytes，第一组超限331776bytes；CPU增量2.535308/2.303445个百分点，均通过。采样数量、顺序、冻结阈值和配对方式不变。

已确认首次启用进程RSS从停采224534528bytes增加到260542464bytes，随后停采为262332416bytes；成对计算仍超16MiB。控件保留未消除首次启用增量，数据不支持将其唯一归因于控件。连续两版显示调整后停止继续试改；当前采集预算标为失败，初始化通过不能覆盖该失败。下一步需重新区分存储初始化、系统模块加载与采集资源的真实分配，不能通过重复采样选取通过结果或放宽阈值。

[HAR产品源码身份](./controls-sticky-product-identity.json)仍为`c3192ddd…`，与14项原生平台测试一致；发行ZIP/HAR身份未变。当前[48项Kit](./controls-sticky-kit.log)、[类型与边界](./controls-sticky-check.log)及[官方编译、安装、启动与Smoke](./controls-sticky-official-run.log)通过。当前桌面[只读确认](./controls-sticky-input-state.json)仍为锁屏，不能运行真实前台输入验收。

[生命周期9项](./controls-sticky-lifecycle-result.json)、[入口交互7项](./controls-sticky-entry-result.json)、[网络与HAR导出8项](./controls-sticky-network-result.json)通过，包含停采后测试按钮仍可达且不能触发崩溃确认。UI runner的流式源码身份为`85f712bd…`，与预算runner的JSON哈希算法不同，均核对同一签名HAP`00596140…`和仓库原字节。[阶段布局观察](./controls-sticky-phase-controls.json)保留停采后的网络测试区；屏幕外caption缺失不能当作控件未挂载。

[显示首轮失败](./controls-sticky-display-failed.json)已完成大字体、可达性与横屏边界三项，实际[节点](./controls-sticky-display-failed-layout.json)和[截图](./controls-sticky-display-failed.png)证明概览页仍在顶部，刷新行位于下方。脚本错误地向上滚动，修正为沿内容向下查找；不修改产品布局或断言。Demo原字体与竖屏已通过[实际恢复按钮](./controls-sticky-display-recovery.json)恢复。恢复后的首条脚本命令因工作目录路径错误未运行测试，保留[命令错误](./controls-sticky-display-path-error.log)；完整显示复验另记。

[向下复验](./controls-sticky-display-direction-failed.json)仍未定位完整按钮：[实际裁剪节点](./controls-sticky-display-clipped-layout.json)中Navigation高597px，内层Scroll高401px，刷新仅露出22px。手势改用实际Scroll边界并按可见高度减速，保持100px可见高度和唯一目标要求。[后续记录](./controls-sticky-display-heading-failed.json)已找到并点击完整154px刷新按钮，失败转为标题在滚动后离屏；核对标题前先滚回其位置。所有变化限于测试定位，产品源码、字体倍率、窗口边界和恢复断言均未改变。

[完整显示5项](./controls-sticky-display-result.json)最终通过：字体1.75×实际放大、模块操作可达、横屏浮层边界、模块导航，以及原字体/竖屏恢复。保留[横屏大字体](./controls-sticky-landscape-large-font.png)与[恢复后页面](./controls-sticky-display-restored.png)。当前合计29项Demo设备交互通过；不同轮次的失败不计入通过数。[两种源码算法核对](./controls-sticky-source-algorithms.json)证明UI及预算使用同一份66文件原字节。

新进程[官方安装启动](./controls-sticky-heap-official-run.log)与Smoke通过，但[真实Heap复验](./controls-sticky-heap-result.json)退出1。[实际节点](./controls-sticky-heap-layout.json)记录manual-raw耗时611ms，返回`HEAP_FILE_LIMIT_8MIB`，format/path为空。采集前确认已验，不等于合规文件成功导出；没有文件可验证Profiler导入。

第一版的[48项Kit行为测试](./controls-kit.log)、[类型与边界](./controls-check.log)及[完整官方编译/安装/启动](./controls-official-run.log)通过，Smoke为PASS。[单文件ArkTS检查](./controls-standalone-arkts.log)仍不能解析既有的生成模块`BuildProfile`，退出1；该检查不写成通过，未为其修改正确的工程导入或伪造声明。

最新[Release设备7项](./controls-sticky-release-result.json)与[标准五层Guard](./controls-sticky-release-guard.json)通过；[同源码体积对照](./controls-sticky-release-size.json)候选与无HAR基线均165861bytes，解压内容均164421bytes，增量0。真实前后台、重启与计数可用，Kit命名空间文件未改变；范围为API26手机模拟器。

[Debug Demo恢复](./controls-sticky-demo-cleanup.json)为local、竖屏与停采，保留测试数据。[服务清理](./controls-sticky-service-cleanup.json)确认18765不监听、测试反向映射已移除，正常DevEco PID24400仍存活。没有重启正常宿主、提交、推送或发布。

完整验收仍未通过：最新采集预算失败、Heap/Profiler缺口及外部条件见[候选报告](./candidate-report.md)和[验证索引](./verification-index.json)。初始化、交互及Release通过不替代这些缺口。
