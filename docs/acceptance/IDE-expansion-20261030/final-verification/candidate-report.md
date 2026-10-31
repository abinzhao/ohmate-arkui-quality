# OHMate 0.1.0 候选验收报告

本页以下为 ZIP `0b4a8457…` / HAR `4eac27fe…` 的历史验收范围。最新续修候选为 ZIP `668fa64a…` / HAR `f8d3bf4b…`，实际实时检查、组件与方法 Preview、Web 开销、模型与评测门禁结果见[最新报告](../../IDE-expansion-20261031/candidate-report.md)。新包完整验收仍未通过；以下历史证据不自动换绑。

供插件安装者、HAR接入方与验收人员使用。当前候选可安装，234项自动测试、14项原生平台测试及下列宿主和API26模拟器检查通过。**完整验收仍未通过**：当前总门禁19/20项证据检查、33/36项IDE任务；不代表官方认证。

## 交付与身份

| 产物 | 位置 | SHA-256 |
| --- | --- | --- |
| DevEco插件ZIP | [ohmate-deveco-plugin-0.1.0.zip](../../../../adapters/deveco/build/distributions/ohmate-deveco-plugin-0.1.0.zip) | `0b4a8457b5d80131b60de222ed071b3407037230d0beeae17cce079afe2c48a5` |
| 独立Debug Kit HAR | [ohmate-debug-kit.har](../../../../build/node/ohmate-debug-kit.har) | `4eac27fed27a56b93bf275163bce3105cf92d82535dcd71a508376a1a115d9ba` |
| 测试消费工程 | [OHMateDebugKit](../../../../packages/OHMateDebugKit) | API26，单Entry通过HAR公开入口接入 |

候选包含组件/方法过滤、源码高亮、原生Preview、多轮Agent与本地知识检索、TRAE CLI实验通道、Hvigor接入与Release排除、十模块运行时面板。本次修复`PerformanceMonitor`超预算后永久暂停快照的问题：连续3次符合原采样耗时预算才恢复，保留降频间隔；异常、停采、再次超限中断恢复计数，旧世代结果不能计入。8MiB Heap上限、快照确认与冷却不变。

两套目录9个安装文件均与当前ZIP匹配；隔离宿主已加载并验证新候选。正常用户实例未重启，不能视为已加载新包。未进行Git提交、推送或对外发布。上一候选报告保留于[历史报告](./loading-final-candidate-report.md)。

消费Demo将网络、崩溃与显示测试区延迟到首次启用后构建，后续停采保留控件与数据；启用按钮只切换采集，由已有按钮或悬浮入口显式打开面板。删除一处自动打开调用后，首次采集五阶段通过冻结预算。[修改与归因](./manual-panel-review.md)记录真实分配诊断；HAR产品源码与发行ZIP/HAR未变，[状态合同与失败记录](./controls-review.md)保留两版显示条件的性能边界，旧证据不自动换绑。

## 验证结果

命令在仓库根执行；设备命令的`OHMATE_DEVICE_PROJECT`指向已有签名、源码一致的隔离工程。测试插件、临时服务和验证脚本不进入发行ZIP。

| 命令或范围 | 实际结果 | 证据 |
| --- | --- | --- |
| `pnpm check` | 类型与依赖边界通过，退出0 | [日志](./budget-check.log) |
| `pnpm test:kit` | 48项同源ArkTS行为测试通过；新增2项先失败后通过 | [通过日志](./budget-kit.log)、[失败依据](./budget-recovery-red.log) |
| Contracts/Core/Bridge/Agent/Crash测试 | 4/63/7/11/21项通过 | [Contracts](./budget-contracts.log)、[Core](./budget-core.log)、[Bridge](./budget-bridge.log)、[Agent](./budget-agent.log)、[Crash](./budget-crash.log) |
| `pnpm test:ide`；`pnpm test:integration` | 65项Kotlin、15项接入/策略测试通过 | [Kotlin](./budget-kotlin.log)、[接入](./budget-integration.log) |
| 官方`check arkts`与`run` | 受影响ETS无错误，真实编译、安装、启动与Smoke通过 | [官方日志](./budget-official-run.log) |
| `pnpm build:ide`；`node scripts/verify-repro.mjs` | HAR与ZIP构建、干净源码锁定离线依赖重建通过 | [构建](./budget-package.log)、[重建](./budget-repro.json) |
| `pnpm install:ide`；`node scripts/verify-installed.mjs` | 两套目录9文件原字节匹配 | [结果](./budget-install.json) |
| `pnpm verify:kit-device`；`pnpm verify:kit-ui lifecycle` | 14项原生平台、8项设备生命周期检查通过 | [平台](./budget-native-result.json)、[生命周期](./budget-lifecycle-result.json) |
| `node scripts/verify-host-ui.mjs`，`OHMATE_UI_SKIP_COMPLETIONS=1` | 7组页面通过，含260–1200px、草稿/取消、文档失败恢复、设置、主题与100%–200%缩放 | [页面](../../../evidence/c25bbebabaa1af3c9ee2ad821af39a7eb914c08abcd25918ae6504b019ac278a.json.gz) |
| `node scripts/verify-host-kit-integration.mjs` | 3组真实VFS接入、未保存文档、整体Undo/Redo与移除通过 | [结果](./budget-host-integration.json) |
| `node scripts/verify-host-docs-preview.mjs` | 4组通过；实际PNG1264×1494，Canvas193×56，画面“质量状态”与示例一致 | [结果](../../../evidence/3e35c5c0a8035ca79c526fef9918e11e676b7aabf4cbdbe1f6f84e6d5adb93c8.json.gz)、[像素核对](./budget-preview-review.md) |
| `pnpm verify:har-consumer`；`node scripts/verify-bundle.mjs <导出ZIP>` | 无源码HAR消费3组、无IDE导出包5组通过 | [HAR消费](./budget-consumer.json)、[导出包](./budget-bundle.json) |
| `pnpm verify:kit-startup-device` | 自动入口及设备行为5组通过；Release标准5层通过，体积增量0bytes | [入口](./budget-startup.json)、[Guard](./budget-release.json)、[体积](./budget-release-size.json)、[行为](./budget-release-behavior.json) |
| `pnpm verify:kit-ui heap` | **退出1**：确认流程通过，真实系统采集1201ms后返回`HEAP_FILE_LIMIT_8MIB` | [结果](./budget-heap-result.json)、[实际节点](./budget-heap-layout.json) |
| `pnpm evaluate`，未提供冻结集 | **退出1**：`EVALUATION_INPUT_REQUIRED`，未生成指标 | [日志](./budget-evaluate-missing.log) |
| `pnpm verify:ide` | **退出1：19/20项、33/36任务**；完整工作台证据仍绑定上一ZIP | [实际总门禁](./budget-ide-gate.json) |
| 上一Demo：`pnpm test:kit`、`pnpm check`、官方`run` | 48项Kit、类型/边界、完整编译安装启动与Smoke通过 | [Kit](./controls-sticky-kit.log)、[边界](./controls-sticky-check.log)、[官方运行](./controls-sticky-official-run.log) |
| 上一Demo：`verify-kit-ui.mjs lifecycle/entry-interaction/network/display` | 9/7/8/5项，共29项通过；停采保留控件、崩溃保护、真实HTTP/Mock、HAR、大字体横屏及恢复 | [生命周期](./controls-sticky-lifecycle-result.json)、[入口](./controls-sticky-entry-result.json)、[网络](./controls-sticky-network-result.json)、[显示](./controls-sticky-display-result.json) |
| 上一Demo：`verify-kit-ui.mjs heap` | **退出1**：采集确认通过，新进程真实采集611ms后返回`HEAP_FILE_LIMIT_8MIB`，未得到合规文件 | [结果](./controls-sticky-heap-result.json)、[实际节点](./controls-sticky-heap-layout.json) |
| 上一Demo：`verify-kit-release-device.mts` | 7项设备检查及标准五层通过，同源码无HAR基线增量0bytes | [设备](./controls-sticky-release-result.json)、[Guard](./controls-sticky-release-guard.json)、[体积](./controls-sticky-release-size.json) |
| 本轮Demo：`pnpm test:kit`、`pnpm check`、官方`check arkts/run` | 48项Kit、类型/边界、ArkTS与编译安装启动通过；Lint报告Files checked=0，不计为ETS覆盖 | [Kit](./manual-panel-kit.log)、[边界](./manual-panel-check.log)、[ArkTS](./manual-panel-arkts.log)、[运行](./manual-panel-official-run.log) |
| 本轮Demo：原`verify-kit-overhead.mjs collection` | 新进程首次采集，原五阶段/原冻结预算通过 | [结果](./manual-panel-collection-result.json)、[原脚本](./manual-panel-collection-verification-script.mjs) |
| 本轮Demo：显式打开与停采 | 5项设备检查通过：首次/重复启用不自动打开，控件保留，原按钮显式打开与关闭保留业务页 | [结果](./manual-panel-explicit-result.json)、[截图](./manual-panel-explicit-opened.png) |
| 本轮Demo：原`verify-kit-loading-overhead.mts` | 同源码、签名、SDK的off/on/off/on/off五次新进程初始化，原冻结预算通过 | [结果](./manual-panel-loading-result.json)、[原脚本](./manual-panel-loading-verification-script.mts) |
| 本轮Demo：原`verify-kit-ui.mjs heap` | **退出1**：确认通过，新进程真实采集559ms后返回`HEAP_FILE_LIMIT_8MIB`，format/path为空 | [结果](./manual-panel-heap-result.json)、[实际节点](./manual-panel-heap-layout.json) |
| 本轮Demo：原`verify-kit-ui.mjs lifecycle/entry-interaction/network/display` | 9/7/8/5项，共29项通过；与显式打开合计34项。真实HTTP/Mock、HAR、大字体横屏及恢复均通过 | [生命周期](./manual-panel-lifecycle-result.json)、[入口](./manual-panel-entry-interaction-result.json)、[网络](./manual-panel-network-result.json)、[显示](./manual-panel-display-result.json) |
| 本轮Demo：原面板五阶段；显式设备选择的Web副本 | 面板通过原预算；Web在页面就绪断言处中断，未采样，停止复跑 | [面板](./manual-panel-panel-result.json)、[Web](./manual-panel-web-ready-result.json)、[设备选择中断](./manual-panel-web-selected-result.json) |
| 本轮Demo：显式设备选择的`verify-kit-release-device.mts`副本 | 7项设备检查、标准五层通过；同源码无HAR基线增量0bytes | [设备](./manual-panel-release-result.json)、[Guard](./manual-panel-release-release-report.json)、[体积](./manual-panel-release-size.json) |

隔离JVM页面、接入和Preview验证使用`sun.java2d.metal=false`，避开锁屏期间Metal队列等待；不能替代默认渲染器及真实前台输入。当前完整UI失败记录见[原始结果](../../../evidence/3b22ef8cf122a715f442dbf130df14dbb08d8aa4381019a0d3ed4148e6a965a2.json.gz)。完整功能与设备覆盖见[57项对账](../../../runtime-kit-accounting.md)。

官方HAR含归档元数据与SourceMap键顺序差异；干净重建比较全部编译内容、资源、声明、SourceMap字段与数组，不承诺ZIP原字节一致，未改写编译产物或放宽判据。

## 性能边界

本轮Demo源码`ff230831…`、采集签名HAP`7703239d…`。[采集五阶段](./manual-panel-collection-result.json)通过：两组RSS增量11470848/190464bytes，CPU增量2.392880/2.359340个百分点。启用采集期间未主动打开面板；原测量脚本及CPU5个百分点/RSS16MiB上限未变。

[本轮初始化五阶段](./manual-panel-loading-result.json)通过：两组RSS增量11259904/12623872bytes，CPU增量0.063198/0.031304个百分点。初始化重建后的on签名HAP为`35e9b7f0…`，与采集前的`7703239d…`分别保留各自身份，不宣称归档原字节一致；Demo源码相同。

[本轮面板五阶段](./manual-panel-panel-result.json)通过：RSS增量915456/520192bytes，CPU增量0.759119/0.103554个百分点。Web首次因页面就绪及新增物理设备造成的窗口歧义中断，指定模拟器后的一次复验从残留子页启动而未通过首页预检；核对首页后的[最终复验](./manual-panel-web-ready-result.json)仍未观察到页面标题，未产生预算比较。已停止复跑，未调整就绪、mounted/unmounted断言或冻结预算；此前Web通过结果保留其原源码范围。

上一Demo源码`035e3b5a…`与签名HAP`00596140…`的[初始化五阶段](./controls-sticky-loading-result.json)通过，RSS增量9734144/7452672bytes；其[采集五阶段](./controls-sticky-collection-result.json)**失败**：RSS增量17108992/20480bytes，第一组超过冻结16MiB上限331776bytes，CPU两组通过。两次显示条件修正未消除超限后停止试改；随后隔离分配诊断确认自动打开会创建并保留面板正文，才实施本轮一行修改。历史失败原样保留，未改变预算或挑选采样。

以下为此前Demo三组五阶段参考，绑定源码`1941ba1d…`与签名HAP`332fe6fb…`，在其原范围内符合事前冻结预算；不自动换绑到当前Demo。两次开启阶段分别与相邻关闭阶段比较。负差值原样保留，不推断优化收益。

| 此前Demo范围 | 两组CPU增量（百分点） | 两组RSS增量（bytes） | 原始结果 |
| --- | --- | --- | --- |
| 采集 | 3.583612 / 4.044528 | -6555648 / -237568 | [collection](./budget-collection-overhead.json) |
| 原生面板 | 0.069067 / -0.029441 | 278528 / -442368 | [panel](./budget-panel-overhead.json) |
| Web控制台 | 0.069200 / 0.010883 | 7110656 / -225280 | [web](./budget-web-overhead.json) |

测量包含Demo条件控件及注册资源，不等于纯Kit归因，也不代表物理设备或官方性能认证。本轮Release候选与同源码无HAR基线均165793bytes，解压内容164353bytes，增量0；编译内容hash为`a84de08d…`。此前165861bytes及124104bytes结果保留其原源码范围。

## 未完成与限制

| 缺口 | 已确认条件与所需证据 |
| --- | --- |
| 前台键盘、候选与中文输入法 | [本轮只读状态](./manual-panel-input-state.json)确认桌面锁屏；上一候选已有3项真实键盘实证，中文IME尚无可重复通过证据。需在解锁桌面重跑当前ZIP；[旧候选实证](./remaining-physical-input.json)未换绑新包。 |
| 原始Heap成功导出与Profiler导入 | 本轮新进程真实采集559ms仍返回`HEAP_FILE_LIMIT_8MIB`，format/path为空；此前611/1201ms失败证据保留，官方rawheap接口此前报`Disk remaining space too low`。未得到合规真实文件，Profiler导入未验。 |
| 当前Demo Web开销 | 页面就绪断言未满足，未形成五阶段CPU/RSS比较；需要重新建立就绪时机证据，停止继续试改或挑选旧结果换绑。 |
| 最低支持宿主 | [本轮安装版本](./manual-panel-host-version.json)仅DevEco `DS-261.23567.138.36.2600821`；插件声明`since-build=261`不能替代该分支最低版本的实际运行证据。 |
| 独立扫描与Crash双80% | 缺少合格独立复核人、来源与事前冻结真值集。内部fixture、受控崩溃和已融入产品的资料不能替代，格式见[评测协议](../../../evaluation-protocol.md)。 |
| 完整F1–F12设备矩阵 | [模拟器基线](./controls-sticky-emulators.json)仅手机运行，平板/2in1停止；镜像许可与设备输入法首次同意未完成。本轮末新增物理连接，测试均明确选择原手机模拟器，物理矩阵和压力/系统对照仍未验。 |
| 正常用户宿主加载 | 安装原字节已验；当前正常实例未重启，新候选加载未验。 |

许可与账号操作遵循[DevEco CLI技能](../../../../../.trae/skills/harmonyos-deveco-cli/SKILL.md)的明确要求：“不自动接受许可或登录账号”及“许可未接受时停止并请求用户决定”。未代为同意；缺失材料和权限条件不能用代码测试补齐。

当前包身份、历史包范围与证据SHA-256见[验证索引](./verification-index.json)；上一轮88份文件哈希已核对未变，保留于[旧清单](./controls-evidence.json)。本轮[证据清单](./manual-panel-evidence.json)分别记录新结果、原脚本与选择设备副本；新增物理设备标识在公开失败证据中明确隐藏。未将缺证据项勾选为完成。

本轮[Debug恢复](./manual-panel-demo-cleanup.json)确认local、竖屏、停采且重启未自动打开面板；[服务与通道清理](./manual-panel-service-cleanup.json)确认18765服务、尝试的独立HDC端口均关闭，原模拟器反向映射不存在。正常用户宿主未重启。[总门禁](./manual-panel-ide-gate.json)仍退出1，19/20、33/36；缺口与当前Web未验范围保持明确。
