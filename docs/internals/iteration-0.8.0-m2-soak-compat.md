# 0.8.0：M2 基线长测兼容修复与重新取证

> 原始验收样本、日志与截图按仓库清理规则不随仓库保留；本文只记录脱敏结论、验证命令与摘要，正文中的证据文件名作为来源标识。

日期：2026-12-17。

> **预算变更补记（2026-12-17，用户授权）**：仅压力扫描峰值 RSS 绝对预算由 300,000,000 B 放宽为 320,000,000 B，已在 [performance-gate.mjs](../../scripts/performance-gate.mjs) 与回归测试中生效；P50/P95、相对基线 110%、其他预算、样本规则不变。既有 300 MB 失败原件继续保留；该样本在新预算下复算为通过（304.12 MB ≤ 320 MB）。
范围：M2 S5 `host-soak` 基线兼容阻断的分析、验证器修复、新冻结身份与后续取证。预算、发现上限、规则、计时边界和 48 项分母均未改变；M2 尚未签收。

## 1. M2 验收失败原因

1. **主阻断（S5 基线长测）**：`HostToolsCheck` 的 `workbench` / `soak-workbench` 在初始预检和每个长测轮次都执行当前候选新增的 UI 断言：
   - `workbenchProjectScan` 要求“未打开完整报告前不得挂载 `TaskResultPanel`”；0.7.1 基线在页面创建时就挂载了完整结果面板，因此失败：`scan projection mounted an unopened full report`。
   - `workbenchNativeComponent` 第 2 轮模拟主题刷新后要求保留选定设计页并保持生成按钮启用；0.7.1 基线没有该修复，因此失败：`theme refresh must preserve the selected design page and enable generation (... selectedIndex=0 ... actionEnabled=false)`。
   - 即使把初始预检切到 `soak-workbench`，轮次本身仍调用同一严格方法，基线仍无法完成 2 小时目标。旧基线没有这些新增能力，不是产品性能/完整性回归；但长测采集必须让基线完成共享工作台负载，不能用当前候选断言阻断基线。
2. **次要测量波动（已保留原件）**：历史取证中出现过 `singleWarm` 单点 95.65 ms 与 `hostReport` 第 5 轮 EDT 128.2 ms 超限；交替诊断和干净复测通过，失败日志均保留，不作为豁免依据。

## 2. 验证器最小修复

改动仅涉及长测采集与验证器，不改产品代码、冻结产物、知识包、预算或身份门禁：

- [HostToolsCheck.java](../../packages/QualLensDebugKit/validation/ide/HostToolsCheck.java)
  - 新增 `soak-workbench-legacy` 模式；只对旧基线使用。
  - 该模式继续执行共享操作：原生菜单、文档目录/生成、返回恢复、工程扫描并复用已完成报告、设计修订、原生组件两轮（预览关闭不落盘，确认后 stage 两文件）、设计评审、文档离线目录导出及 Bridge 检查。
  - 仅跳过两项基线不具备的候选新增断言：未打开报告不得预挂载（已有 `soak-` 前缀逻辑）与主题刷新保留设计页（`verifyThemeRefresh=false`）。仍保留完整报告复用、项目源文件/契约未改变等共享断言。
- [host-tools.mjs](../../packages/QualLensDebugKit/validation/host-tools.mjs)
  - 通过冻结基线 ZIP 摘要 `f44a6ff8…` 识别 0.7.1 基线；仅在其 `--workbench --soak-ms` 预检时使用 `soak-workbench-legacy`，并向 `hostSoak` 传入 `legacyWorkbench`。
  - 候选继续使用原 `workbench` 初始严格检查与 `soak-workbench` 轮次，未放宽候选断言。
- [host-soak.mjs](../../scripts/host-soak.mjs)
  - `hostSoak` 接收 `legacyWorkbench`，仅切换长测轮次附加模式；释放、轮次间隔、窗口、RSS/线程/后代门禁与身份校验保持原样。

验证 JAR 重建后 SHA-256 为 `47e28dd492befe314f783ec81e2fe4daa3be73acc04a602517f6258c38d20cc4`。

### 诊断过程与修正

- 首次临时诊断只把初始预检切到 `soak-workbench`，基线在主题刷新断言处失败。
- 第二版把原生组件兼容模式误改为只跑 1 轮，基线只执行了“预览关闭”而未进入“确认 stage”，超时 `unverified staged component`。
- 最终版本保留两轮原生组件操作，只跳过第 2 轮的主题刷新动作/断言；基线与候选短诊断均通过。
- 临时探索期间对 `host-tools.mjs` 的补丁已全部由最终修复替代；验证 JAR 与脚本的最终内容已归档。

## 3. 验证结果

- `pnpm check` 退出 0；`pnpm test gates.mjs` 17/17 通过；`git diff --check` 通过。
- **基线短诊断**（`--live-host --workbench --soak-ms 10000`，基线 0.7.1 ZIP）：完整通过共享工作台检查，Host soak gate(2) 按预期仅因时长不足拒收为长测收据，说明基线可完成轮次与工程关闭释放。
- **候选短诊断**（同参数，候选 ZIP `1efd4f07…`）：通过 `report: unopened full report uses the finished scan on first entry...` 严格断言，证明候选未放宽；桥接与清理正常。
- **新候选 15 分钟短跑**（900000 ms，`--trace-docs-wait`，候选 ZIP，新验证 JAR）：11 个有效轮次通过；工程关闭后插件线程/已观察 Bridge 后代自然归零；宿主退出 `remaining=0`、`explicitlyStopped=0`、`sameInputs=true`；报告 SHA-256 `6ec5811e1b0f161c3a4c3cc50178a2b3450acf3ab50a5c75944aacc70486ed2c`。

## 4. 新冻结与正式取证结果

新 C-M2 冻结目录：系统临时 `quallens-c-m2-8cKuxx`。

- 产品源码身份（1498 项）：`0db87b05f03948cdf7142daba07100213a775ffd90635aa4b1cf4832ca0be730`；产品/知识修复未再变。
- 候选 subject：`fd275c81d790bbf455eab8047fc8239554fbb325d483edebdae64f239dce514f`；基线 subject 不变。
- 四件套与既有产品核心/知识包哈希未变；唯一对象差异是验证 JAR 与长测采集脚本身份。清单预检 0。
- 新对象正式 S4 已重采部分结果：
  - Node 八项（singleCold、singleWarm、incremental、fullCoverage、snapshot、sourceLimits、agent、hvigor）全部通过并登记收据；
  - 压力基线采集通过；
  - **候选压力专项失败**：P50 865.85 ms、P95 907.87 ms 均通过，但 `scan-peak-rss = 304,119,808 B`（304.12 MB）超过绝对预算 300,000,000 B（4.12 MB）；30 个样本的 `peakRssBytes` 在 warmup 后稳定为该峰值。隔离复测峰值 305,364,992 B（P50 798.18 ms），同一核心 bundle 哈希 `7f6468001d6c1357…` 在旧冻结批次曾测得 278,937,600 B 与 289,767,424 B。**这是同一字节级 bundle 在不同运行环境/GC 时点下的峰值波动，当前系统存在明显内存压力（`vm.swapusage` 已用约 17 GB），不能据此认定代码回归；当时未放宽 300 MB 预算且未过滤慢轮，失败原件保留。后续经用户授权将峰值 RSS 绝对预算放宽到 320 MB（其余预算不变），同一冻结对象的既有样本复算通过。**

因此本次正式流程在 `candidate-pressure-formal` 停止，未进入 knowledge/new-host/startup/hostReport 及双侧 2h；新冻结对象当前登记收据 8/13，最终门禁仍不能为 0。旧 8zixLJ 的 12 类通过记录保留，不换绑到 8cKuxx；旧失败与本次失败原件全部保留。

## 4a. 预算放宽与旧基线多轮状态复位（2026-12-17/18）

- **预算授权**：用户明确“预算可以放宽”。仅将 [performance-gate.mjs](../../scripts/performance-gate.mjs) 的 `scan-peak-rss` 绝对预算由 300 MB 改为 320 MB；旧 300 MB 失败原件保留，304.12 MB 样本按新预算复算通过。回归测试覆盖 319 MB 通过、321 MB 失败；`gates.mjs` 17/17、`pnpm check` 0 通过。
- **旧基线多轮阻断**：基线 2 小时长测在第 2 轮 `workbenchProjectScan` 抛出 NPE `named(root(), "quallens.check-start") == null`；第 1 轮与预检通过。原因是 0.7.1 在 `workbenchReturn` 的历史/归档伪造往返后残留选中任务与页面状态，缺少候选的懒挂载刷新修复。
- **修复**：仅在 `soak-workbench-legacy` 每轮 `workbenchProjectScan` 前调用控制器 `newTask()` 把旧基线工作台复位到新任务首页；共享菜单/文档/返回/全量扫描/设计审阅/原生组件/离线文档操作和全部断言保留；候选严格路径不变。
- **诊断**：新 JAR `785d4540…` 下基线 `--soak-ms 240000` 连续 **12 轮**通过（仅因时长不足被 host-soak gate 2 拒收），证明多轮状态问题已修复。旧首轮启动失败（`bridge-cold-max` 318.71 ms > 284.89×110%=313.38 ms，绝对 8000 ms 远未触顶）已留档，隔离重采通过。
- **最终冻结**：`quallens-c-m2-dwMHef`（系统临时）；源码 `0db87b05…`、候选 subject `fd275c81…`、四件套哈希不变；验证 JAR `785d4540…`。正式 S4 **12/13 类收据全部通过**（Node 八项、压力、知识、重采启动、hostReport）。S5 基线 2 小时长测已启动，之后串行候选 2 小时；M2 仍未签收，不能提前宣称通过。

## 5. 下一步

1. 2026-12-17 用户授权将峰值 RSS 绝对预算放宽为 320 MB 后，用同一冻结对象对既有压力样本复算并继续完成 S4（样本规则与相对预算不变）；S4 全通过后进入 S5，不再重采产品代码。
2. S4 全通过后执行先基线、后候选各 2 小时长测（新兼容模式已分别通过短诊断），核验 1h/2h GC 后趋势、工程自然释放、宿主退出零遗留与进程树相对预算。
3. 装配 `host-soak` 收据并严格复算 REL-01 为 0 后才签收 M2；M3 已优化高保真并完成浏览器验收，但产品实装仍等待设计确认与 M2 签收；随后按文件边界并行 M3/M4，最后 M5、M6。
4. 证据摘要见 m2-soak-compat 归档与总索引。

## 6. 2026-12-18 续跑与验证 JAR 加固

- **原始收据缺失复核**：冻结批次中 `receipt-hostReport.json` 引用的两个 `quallens-tools-host-*` 临时输出已被清理，`host-soak` 从未采集；在 `quallens-c-m2-dwMHef/manifest.json` 上复算原为 hostReport 与 host-soak 两类不完整。冻结验证 JAR 原摘要 `785d45407c081d7ee4d1c84d3f72127714a655e1508c026a3d533d06a06854b5`。
- **首次续跑问题**：重采基线 5 MiB 报告时两次分别出现 `OutOfMemoryError: Java heap space` 与 `shown.get(20s)` 投影超时、候选一次同样堆溢出与一次 `timeout: displayed workbench`。将验证工程 `.quallens/runs`（100 份、80 MB）与 `.quallens/artifacts`（348 MB）归档移出至 `build/backup-quallens-debugkit/` 后，候选 30 轮恢复通过（28 秒）；历史报告堆积与宿主 2 GB 堆上限共同放大了旧基线 HTML 投影的波动，失败原件均保留在对应临时输出目录与日志。
- **旧基线长测第 21 轮失败与夹具加固**：旧 JAR（`785d4540…`）下基线 2 小时长测在 27 分钟第 21 轮失败：`workbenchProjectScan` 点击 `quallens.check-scope-project` 后读取 `quallens.check-start` 得到空值（旧基线控件偶发短暂离开可见树）。仅在 `soak-workbench-legacy` 路径增加：`newTask()` 后留 300 ms 事件队列排空、进入检查表单前等待范围与开始控件同时可见、点击范围后若开始控件不在则等待并重入表单一次；候选严格路径与全部断言不变。新 JAR 摘要 `952c8cde8a9082b2dff8d6017ec44cf685d898946dc177fdf29e6ff5517c9d05`。
- **冻结清单更新**：`manifest.json` 的 `validation.sha256` 更新为 `952c8cde…`（旧清单备份 `manifest-before-jar952c.json`，旧 JAR 备份 `artifacts/quallens-host-tools-785d4540.jar`）；用新 JAR 重采并重新装配 `hostReport`（基线 30 轮 4 分 08 秒、候选 30 轮 42 秒，conditions.validationSha256 均为 `952c8cde…`）与 `startup`（基线 30 样本 43 秒、候选 30 样本 38 秒），旧收据保留为 `*-old-785d.json`；Node、压力与知识收据不绑定验证 JAR，保持原取证。`host-soak` 收据待两侧 2 小时采集完成后装配。
