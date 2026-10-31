# 当前 DevEco 原生验收

环境：DevEco 26.0.0.821 / DS-261.23567.138.36.2600821，JBR25，宿主 Node24，API26 真实 fixture 临时副本。独立测试插件不进入发行 ZIP。隔离回归与正常用户宿主的重启加载分别留证。

`OHMATE_HOST_PROJECT=<临时工程> node scripts/verify-host.mjs`：7 条主路径通过，逐操作原始结果在 `host-result.json`。包含 UTF-16 正反例 Inspection、源码定位、纯预览、安全修复与 Undo/Redo 复查、4 个组件/方法示例与 HTML 导出一致、质量接入不保存源码及跨文件 Undo/Redo、原生真实 Hvigor 构建、无模型 Crash 事实/候选和不完整状态。

`OHMATE_HOST_PROJECT=<临时工程> node scripts/verify-host-lifecycle.mjs`：7 条生命周期路径通过，原始结果在 `lifecycle-result.json`。包含失效文件引用/移除/未知命令、运行中 Crash 取消和无迟到发布、Bridge 异常退出与显式重试、20 次文件扫描、深浅主题/Tool Window 重开、双项目独立进程和关闭释放、偏好与历史重开。HTTP 延迟服务器仅用于协议取消，未用于模型质量声明。

早期20次扫描宿主往返p95 1017.6ms，含300ms验收轮询和Swing采集；派发最大5.90ms、Inspection最大6.55ms。早期接入899.6ms、Undo27.7ms/Redo122.4ms保持历史记录，不用作最新预算通过依据。最终冻结预算及真实业务源副本测量见后文和[matrix.md](./matrix.md)。

截图为真实 Swing 渲染结果，深浅主题、文本与工具栏可见。原型只是交互参考，未将截图替代功能断言。宿主语言推荐通知覆盖部分底部区域，应在后续窄面板/键盘验证中区分平台通知与插件布局。

未接入 `project-second` 和已接入 `project-v7` 重开均显示宿主 `Invalid dependencies detected. Remove external dependencies that are neither HAR nor HSP modules.`，均由真实官方 fixture 复制，包配置相同。已建立对照，不能归因于接入；构建与插件 Bridge 路径通过。宿主同步基线仍未解决。

未验证：另一最低支持宿主、独立扫描/Crash指标、HAR跨包与物理断电、宿主卸载按钮/动态卸载。真实提交UI、受控设备故障、模型与内部性能预算证据见后续条目；不能据本文件声明所有IDE任务或官方验收完成。

`OHMATE_HOST_PROJECT=<临时工程> node scripts/verify-host-edges.mjs`：7组边界通过，原始 `edges-result.json`。在真实宿主调用async CommitCheck和legacy策略回调，以测试接口提供提交范围，没有Git提交或VCS提交UI验证。另覆盖Enter Finding定位、旧修复拒绝、重复/撤销/Undo/Redo/重新接入及受管理冲突、未保存/高风险/取消/变化构建、Evidence选择和失效、Crash源码和三格式导出、设置远端模型拒绝、360px面板命令和内容销毁后订阅减一。截图 `evidence.png` / `narrow.png` 为真实渲染，底部宿主及提交通知有覆盖。

`node scripts/verify-host-pressure.mjs`：4组固定压力通过，原始 `pressure-result.json`；实际507文件五次工程扫描往返p95=611.4ms；100次Document编辑合并成最新自动缓存，110次context后所有类型历史维持100条，关闭释放Bridge。两次原始失败是未打开Document弱缓存被回收导致误判stale，证据 `pressure-before-fix.json`；单次分析保持Document可达、发布后释放修复。GC后整宿主堆从276481056降至250102560字节，不等于插件独占内存；批量100编辑测试调用EDT约1060ms，不等于单次键盘回调。

`node scripts/verify-host-scheduler.mjs` 四项通过：发现阶段立即建立任务、排队前取消、队列16满载明确拒绝14项、取消释放/重试/终态保持。原失败 `scheduler-before-fix.json`，通过 `scheduler-result.json`。测试占用真实worker以稳定覆盖发现前阶段；结果仍由真实Bridge产生。

`node scripts/verify-host-indicators.mjs` 两项通过：真实PsiFileNode/PsiDirectoryNode标记失效和复查、原生产品对话框alternate/default切换后的缓存与报告身份。原始 `indicators-result.json`，截图 `indicators.png` 实际工程树显示模块风险标记；此截图另有 `/tmp` 与 `/private/tmp` 两根和宿主通知覆盖。

`node scripts/verify-host-recovery.mjs interrupt/observe/recover` 记录实际隔离宿主在包写入后、接入记录写入前halt77。首次脚本在进程退出前检查存在时序差，保留失败；退出后 `recovery-observe-result.json` 核对完整包/日志/无记录/源码原文，`recovery-recover-result.json` 两项通过：重开拒绝继续接入、恢复清除，再接入真实Hvigor构建。中断后旧profile启动报DirectoryLock错误，保留现场并用新隔离config/system重开同一工程；用户原实例未停止。真实进程退出不等同物理断电耐久性测试。

规范 `/private/tmp` 路径的 `project-recovery` 已实际同步成功并显示单个工程根。此前别名路径双根与同步错误的关联仍需同工程对照，不能仅凭新工程成功宣称根因已闭环。

`node scripts/verify-host-integration-sync.mjs`最终七组通过，见`integration-sync-result.json`：后台接入不保存源码、Undo/Redo/重复和用户文本保留；真实ohpm安装后Hvigor同步；未保存拒绝与不存在依赖失败停止下一阶段；实际子进程取消释放/源码变化不完整；写入前取消/预览变化和恢复；同长度侧文件变化拒绝覆盖；两个实际0.1候选内容升级及Undo/Redo。没有已发行跨版本或物理断电结论。

`node scripts/verify-host-check-failures.mjs`四组通过，见`check-failures-result.json`：非法ArkTS不完整阻断async/legacy；显式Node不存在可见失败；真实Bridge待处理时协程取消无迟到通过；恢复输入后无模型正常检查。显式Node曾静默回退，Kotlin失败回归后修正，宿主通过。只执行检查，没有Git提交。

`node scripts/verify-host-performance.mjs`本轮四组通过，见`performance-result.json`，预算原文及hash来自运行前冻结的`performance-budget.json`。20次派发p95 34.50ms、Inspection10.91ms、文件往返1027.83ms、首次Bridge请求611.01ms；接入事务p95/最大16.81ms；276文件真实业务源副本五次扫描p95 1034.59ms；自有Node峰值RSS285736960字节，关闭后进程消失。`performance-before-result.json`保留328ms失败，`performance-diagnosis.log`保留冷校验370ms定位；临时计时代码已移除。VFS完整内容在后台核验，EDT仅重核文件身份/版本和Document原文，不靠放宽预算通过。

重构前验收的两个临时工程关闭，两个自有Bridge进程均消失，见`final-resource-release.json`；随后停止当次隔离宿主和临时模型服务。该轮用户DevEco未重启；本轮UI最终候选的正常实例重启证据见文末。

复现需要本机当前DevEco、独立临时config/system/log/plugins、官方创建的真实fixture副本和明确 `ohmate.host.output` / `ohmate.host.project` VM参数。`node scripts/gradle.mjs hostVerificationJar`生成独立测试插件，依赖产品插件，安装于临时plugins；不进入发行ZIP、不加载到用户正常实例。首次打开需处理Trust Project/New Window并等待taskDetails；同一command.json槽只串行执行宿主脚本。UI主路径时仅目标Tool Window可见，避免测试器全窗口检索匹配两个同名控件。临时路径不是团队固定路径。

当前正式矩阵与性能缺口见 [matrix.md](./matrix.md)，任务范围见[完整对账](../task-accounting.md)。

最终候选在新`project-current-final`的七条主路径重新通过，当前`host-result.json`。Inspection/定位/纯预览/修复/Undo/Redo、四示例与HTML一致、接入不保存/Undo/Redo、真实质量构建和缺模型Crash均通过。截图`final-docs.png`/`final-crash.png`为实际Swing；底部宿主语言通知仍覆盖局部区域。旧64.887ms及899ms轮次保留为历史观察。

`node scripts/verify-host-commit-ui.mjs`三项通过，`commit-ui-result.json`包含真实Commit树的Index.ets纳入范围、默认提示启动扫描、block高风险的原生失败弹窗、清洁当前范围。执行器为`Vcs.RunCommitChecks.Executor`，SDK实际代码设置OnlyRunCommitChecks。换行提示保留原设置，未选择Fix and Commit；每步Git HEAD不存在，未执行提交。早期只调回调的证据与本次实际面板证据分别保留。

`node scripts/verify-host-model.mjs`六项通过，`real-model-host-result.json`：独立临时副本io.ohmate.ide.crash.verification在已有模拟器实际运行，按钮解析非法JSON，系统HiviewDFX故障日志经真实Core/Bridge和Qwen1.5B分析；原工程Index.ets:25:16定位、原文hash不变、JSON/Markdown/HTML三格式知识/模型身份、归档一致、缺帧拒答、实际请求取消无迟到发布、缺模型仍保留事实。截图`real-model-reading.png`为实际Swing阅读；宿主语言通知覆盖底部部分区域。

`real-model-report.json/md/html`为实际原生导出。原始受控系统日志见`controlled-device-faultlog.txt`，SHA256为674d451d9ac8854f508e2510d6195b5e5623cf5a33eb4b5949da7a23ff903406。该日志是受控验收输入，不能作为独立真值或用户故障；session及崩溃前时间线缺失如实保存。取消只验证IDE/Bridge不发布迟到结果，验收服务的既有推理可能继续至有界结束。

UI重构本轮在最终候选重新执行UI6、主路径7、边界7、接入同步7、性能4、生命周期7共38组；当前六份JSON及ZIP身份见[范围记录](../../ui-refactor-2026-10-30/evidence/candidate-scope.json)。正文与输入区、确切任务取消、同种重试、阅读位置、设置保存/放弃/继续编辑、360px短窗、主题和缩放均通过，截图见[UI证据](../../ui-refactor-2026-10-30/evidence/README.md)。真实模型等既有记录保留原范围，未在本轮全部重跑。

正常用户DevEco已重启加载最终ZIP，首页、⌘+Enter工程扫描命中1条重复width风险、设置页观察通过，见[正常实例证据](../../ui-refactor-2026-10-30/evidence/normal-host-result.json)。本轮最后关闭隔离工程、清空缓存并释放Bridge，随后停止隔离宿主；正常用户实例保持运行。仍未验证最低宿主、独立质量集、读屏器、HAR和物理断电。
