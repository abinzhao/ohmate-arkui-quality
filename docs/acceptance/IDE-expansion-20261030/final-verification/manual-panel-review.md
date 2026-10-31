# Demo 采集与面板打开边界

目标读者为HAR接入者和验收人员。Demo的“启用调试”只切换采集，原有“打开面板”按钮与悬浮入口负责显式打开。首次、重复及持久化启用不自动打开面板，停采保留测试控件；窗口、导航、阅读位置与销毁行为沿用原实现。设计合同见[运行时合同](../../../runtime-kit-design.md)。

## 原因与修改范围

原`DemoSession.enable()`在启用完成后调用`overlay.open()`。面板首次打开创建正文，关闭使用`Visibility.None`保留原生节点；因此“面板当前关闭”的五阶段测量仍可包含此前自动创建的面板内存。

[分配诊断](./manual-panel-allocation-diagnostic.json)在隔离签名副本内逐阶段延时采样真实`/proc`计数，[采样方法](./manual-panel-allocation-probe.mjs)与[原始计数](./manual-panel-allocation-runtime-windows-status.txt)保留：存储准备前RSS224354304bytes，缓存准备后226590720bytes；窗口观察器启动后245207040bytes，面板首次打开后261578752bytes，关闭后263405568bytes。存储阶段净变化2236416bytes，面板打开阶段净变化16371712bytes。GC、模块加载和采样时序可混合，阶段标签不证明精准Native所有权，也不能单独用作预算通过或泄漏结论。

正式修改只删除`enable()`中的自动打开调用：[原源码](./manual-panel-demo-before.ets)、[修复后源码](./manual-panel-demo-after.ets)。HAR内部生命周期、面板关闭保留状态、采集资源、预算、测量脚本和断言保持原值。临时日志和延时均已撤除，两份运行时源码身份一致。

## 验证方法与边界

- [失败用例](./manual-panel-red.log)确认原行为在“启用不自动打开”的断言处失败；[48项Kit测试](./manual-panel-kit.log)覆盖显式打开、重复开关、停采保留控件、持久化启用及在途销毁。
- [类型与边界](./manual-panel-check.log)、[官方ArkTS检查](./manual-panel-arkts.log)与[编译安装启动](./manual-panel-official-run.log)退出0。ArkTS仍报告17项API可能抛异常的警告。Lint两次退出0但报告Files checked=0，不能计为ETS覆盖证据。
- 采集复验使用原`verify-kit-overhead.mjs collection`：新进程首次采集前不主动打开面板，五阶段关闭/开启/关闭/开启/关闭，使用原CPU5个百分点、RSS16MiB冻结上限；历史超限331776bytes的结果保留。
- Heap仍使用完整应用VM的官方同步快照。`needClean=true`仅释放上次快照缓存，不能解释为强制GC；不得裁剪、压缩或伪造原始结构以满足8MiB上限。Profiler成功导入需独立实际验证。
- 所有新结果保留各自源码、签名HAP和脚本身份；API26手机模拟器结果不外推到最低宿主、中文IME、物理设备或独立双80%评测。

首次Web复验在页面就绪断言处中断，随后清理遇到新物理设备连接造成的“Multiple devices found”，没有完成五阶段或形成预算比较。失败保留于[结果](./manual-panel-web-result.json)，其中新增物理设备标识已显式隐藏。后续[隔离副本](./manual-panel-selected-runners.json)只增加HDC `-t`、CLI UI `--device`及明确的单一模拟器筛选，并记录真实可见设备种类；预算、采样、Web状态断言和Release五层判据不变。首次选择设备复验仍从残留子页启动而未通过首页预检；核对[首页条件](./manual-panel-web-ready-before.json)后的[最终复验](./manual-panel-web-ready-result.json)仍在页面就绪断言处中断，停止复跑。仓库原脚本未修改，路径与设备选择差异分别保留；本轮Web未验，不能套用旧通过结果。

[产物身份](./manual-panel-product-identity.json)核对ZIP`0b4a8457…`、HAR`4eac27fe…`及运行时源码`c3192ddd…`未变。最新测量、设备结果和剩余缺口见[候选报告](./candidate-report.md)与[验证索引](./verification-index.json)。

UX前置检查已确认主任务、采集/打开/关闭/停采/持久化/销毁状态、已有按钮与V2组件、API26窗口、冻结预算及设备复验矩阵；不新增路由、权限或组件。复检的[入口7项](./manual-panel-entry-interaction-result.json)、[生命周期9项](./manual-panel-lifecycle-result.json)、[显示5项](./manual-panel-display-result.json)通过；[横屏大字体](./manual-panel-landscape-large-font.png)与[恢复竖屏](./manual-panel-display-restored.png)实际截图已核对。H7-A01/A02仅覆盖实际手机窗口与入口边界，H7-D04核对1×/1.75×字形，H7-A04覆盖旋转恢复与状态保留。中文输入法、读屏、物理折叠姿态及其它端窗口未验，不能用本次模拟器替代。
