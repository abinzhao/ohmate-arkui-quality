# OHMate 0.1.0 续修候选验收

供插件安装者、HAR 接入方和验收人员核对。当前候选已构建并安装，**完整验收仍未通过**。旧候选的 19/20、33/36 不作为新包完整复验结果。

| 产物 | SHA-256 |
| --- | --- |
| [插件 ZIP](../../../adapters/deveco/build/distributions/ohmate-deveco-plugin-0.1.0.zip) | `668fa64ac75aa0f9bd4da12f3847aec03f223e41cb31b97a862d0da14b8fc83f` |
| [Debug Kit HAR](../../../build/node/ohmate-debug-kit.har) | `f8d3bf4b7f30031f77313817c8836d91f3db6ee898fb8bdd0ba53ac8776f8ae2` |

JAR 内资源、发行 manifest 和双安装目录的九个文件原字节一致，见[身份](./candidate-identity.json)与[安装结果](./install-result.json)。正常用户 DevEco 未重启；安装身份与运行行为分开记录。

## 实际改动

知识包纳入工作区 `.trae/skills` 的性能、GC、JS/Native Crash、Freeze、泄漏与 API 诊断内容，并补入七页核对过的官方代码检查和预览正文。SUB_SKILL 指导与引用原文分开分类；知识检索保留来源、行号、哈希与版本。性能诊断补充 Native 内存、GC 和 CPU 信号及所需证据，不由信号直接推断责任模块。

方法文档示例生成独立 `@Entry` / `@ComponentV2` 页面，点击按钮才调用真实导出，显示基本类型或 Promise 结果，异常可见；复杂或未声明返回值仍明确不支持。组件保留原生 `@Preview`。生成、过期拒绝和 Undo 边界不变，不自动添加 Mock。

评测准备器冻结真实发行包、知识包、解析器和模型身份，不覆盖已有 manifest。逐例核对合法来源、独立复核人与真值哈希，排除已入知识库和内部测试来源；失败、超时、不支持和拒答保留在固定分母。开发集不能通过独立双 80% 门禁。

## 验证

| 命令或范围 | 结果与证据 |
| --- | --- |
| `pnpm check` | 类型与依赖边界通过，退出 0；[最终日志](./final-check.log) |
| Contracts/Core/Crash/Kit；`pnpm test:ide` | 4/64/21/48 项及 66 项 Kotlin 通过；[完整日志](./full-regression.log)、同目录 `kotlin-TEST-*.xml` |
| `pnpm verify:knowledge` | 50 条根因机制（43 JS、7 Native），另 28 条信号分类；来源与必要证据全部通过；[日志](./knowledge-evaluation-gates.log) |
| `pnpm exec tsx scripts/verify-evaluation.mts`；评测行为测试 | 真实 Bridge 执行、发行变更拒绝、来源重叠拒绝、开发集拒绝通过；有效草案冻结及禁止覆盖通过；[日志](./knowledge-evaluation-gates.log)、[正向准备](./evaluation-prepare-positive.log) |
| 真实 Qwen 本地模型 | Schema 与证据引用通过，缺少调用帧时在推理前拒答；[结果](./real-model-result.json)、[冻结身份](./evaluation-environment.json) |
| `pnpm build:ide`；`node scripts/verify-repro.mjs` | 构建与干净源码、锁定离线依赖重建通过；[结果](./repro-result.json)。官方 HAR 元数据与 SourceMap 键顺序差异分别核对，未修改产物，不承诺 ZIP 原字节相同 |
| `node scripts/verify-bundle.mjs <原生导出ZIP>` | 五项通过：新包身份一致、真实 Hvigor、无 IDE 接入与移除、冲突保留及损坏拒绝；[结果](./bundle-result.json) |
| `node scripts/verify-host-realtime.mjs` | 四项通过：未保存自动分析、当前缓存高亮、原生修复/Undo/Redo 自动复查、磁盘原文不被隐式保存；[结果](../../evidence/94e0f744e14d73ccb52feef2d6d4401c4b11a1dc38bd051558cd8859630b15ca.json.gz)。首版脚本错误读取手动报告栏的失败保留在[原始记录](../../evidence/e74747693dee62363e56fbbd31d243337e028cb4671c80ce2d9b4a6bcda0a76c.json.gz)，产品自动缓存实际已完成 |
| `node scripts/verify-kit-overhead.mjs web` | 显式模拟器、同进程五阶段与原冻结预算通过；[结果](./web-result.json)、[预算](./web-budget.json)。两组 RSS +5,744,640/+2,918,400 bytes，CPU −0.675533/−0.329008 个百分点；负差值原样保留 |
| 方法原生 Preview | 已初始化组件预览后，独立 `@Entry` 页面加载、匹配实际 DOM 路径；点击真实“调用 / Run”后显示 `1`，与 `completionRatio(1, 1)` 一致；[结果](./method-runtime-result.json)、[结果 PNG](./method-result.png)。首次默认/软件冷启动[超时](../../evidence/da06536e6d3d58b9679c8cf5e7eaa53ee4a385b1e070fc542127023644a6a07b.json.gz)与[失败](../../evidence/18aa25233388740ae28521bc33014dd5e04b9bb5f9f97167b94e29ab281f26bc.json.gz)保留，首次状态早于浏览器重绘的[原始结果](../../evidence/62b639adb9ce1958db2a38a05193bc769152d6b3a5606c454f25c08edaf480ba.json.gz)不计交互通过 |
| 组件原生 Preview | 四项通过，原生状态 `FINISHED`、DOM 与 Canvas 路径一致；PNG 922×874 已视觉核对“质量状态”；[结果](../../evidence/c61c74675ac587a0e61f253a0d2fac0a608eed008122b43fc784d61cf1d3575c.json.gz)、[PNG](./component-preview.png)。首次因实时检查留下未保存 Document 被正确拒绝，保存已复原的自有验收副本后通过 |
| 原生 Profiler | 真实窗口可打开；154,395 bytes CPU 文件已通过官方 `Profiler.Import` 送入，画面停留 `Analyzing…`。当前宿主[格式枚举](./profiler-format-evidence.json)不包含 CPU JSON，不能以此宣称解析通过；[原始 CPU 文件](./cpu-profile.json)、[采集身份](./cpu-profile-evidence.json)、[最终原生 DOM](./cpu-profiler-final-dom.json) |
| `pnpm verify:ide` | 退出 1，19/20 检查、33/36 任务；唯一失败是完整前台 UI 仍绑定旧 ZIP；[机器结果](./ide-gate.json)。历史宿主检查按原范围保留，四项自动检查与 Preview 不替代完整前台/IME |

## Heap 与独立验收缺口

Heap 原始上限保持 8,388,608 bytes。独立尺寸探针确认：导入 Kit 前完整文件 21,952,317 bytes，初始化前 22,454,106 bytes，显式打开后 24,710,563 bytes。业务值未读取，原始超限文件已删除；不能由这些非成对尺寸推断 Kit 泄漏，见[基线](./heap-baseline.json)与[显式打开](./heap-size-probe.json)。

官方当前 HiDebug 错误码说明：11400110 要求磁盘可用空间不少于 30GB；目标模拟器约 4GB。rawheap 成功路径仍受环境限制，见[官方依据](./hidebug-errorcode-cli.txt)。未裁剪 Heap、放宽附件上限或伪造合规文件；原始 Heap 成功导出与 Heap Profiler 导入未验。

独立双 80% 缺少真实独立来源、合格复核人及事前真值。内部 fixture、主动 Crash、已参与实现或调参的资料与单次真实模型推理不计入独立指标。[组织方模板](../../evaluation-organizer-template.json)与[评测协议](../../evaluation-protocol.md)可直接用于准备资料；`pnpm evaluate:prepare <draft.json> <new-manifest.json>` 后再执行 `pnpm evaluate <manifest.json>`。当前没有独立指标报告。

前台中文输入法、当前 ZIP 完整前台键盘、最低支持宿主、平板/2in1/物理设备与压力矩阵仍缺环境或授权条件。桌面锁屏、许可和输入法同意不由脚本绕过。正常用户宿主未重启，未执行 Git 提交、推送、合并或对外发布。

最新总门禁、证据哈希和[清理结果](./cleanup-result.json)见[索引](./verification-index.json)。模型与 Web 服务均停止、反向映射移除，Demo 恢复 local、竖屏、停采，正常用户宿主保留。此前已通过的采集、面板、Release 零增量和 34 项设备交互保持[原验收范围](../IDE-expansion-20261030/final-verification/candidate-report.md)，不换绑新 ZIP。
