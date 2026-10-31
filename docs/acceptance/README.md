# OHMate 验收证据索引

当前IDE候选已在本机DevEco26验证并逐项对账，33/36任务自身范围完成。没有完整IDE、官方或三端MVP通过结论。

| 范围 | 实际证据 | 边界 |
| --- | --- | --- |
| 四入口常显与输入框焦点 | [标题栏、图标与输入框验证](./IDE-toolbar-focus-20261030/README.md) | 原生四按钮及无悬停常显通过；焦点绘制与实际前台焦点分开记录 |
| 截图改版与单JAR Core | [本轮UI、Core、持久化与安装记录](./IDE-ui-bundle-20261030/README.md) | 32组局部宿主检查通过；新版用户目录已安装，正常实例重启加载未复验；前台候选专项焦点条件未取得 |
| IDE-001 | [仓库基础](./IDE-001/README.md) | 工作区、锁文件、依赖方向与命令 |
| Contracts/规则/Bridge Spike | [自动测试原始输出](./IDE-001/node-spike.log)、[Kotlin 与 ZIP](./IDE-001/kotlin-build.log) | 本地测试，不代表宿主行为 |
| 本机安装 | [最新安装与七文件hash一致](./IDE-package/install-result.json)，DevEco26.0.0.821用户plugins | 当前UI候选已在正常用户实例重启加载；见[实机证据](../ui-refactor-2026-10-30/evidence/normal-host-result.json) |
| 正常宿主加载 | [最终插件加载原文](../ui-refactor-2026-10-30/evidence/normal-load.log)、[主页/扫描/设置截图](../ui-refactor-2026-10-30/evidence/README.md) | 包身份与实际运行观察分别留证；不替代独立指标 |
| 真实 fixture | `tests/fixtures/OHMateIdeFixture`，[Hvigor编译](./IDE-001/fixture-build.log)及[当前新工程主路径](../evidence/5ae8d100e86e4a383bae6e871c79b8f9d36f8549fb3a4e1b4188366919cf08f5.json.gz) | API26，编辑器主路径通过；实际系统日志来自另一受控设备副本 |
| 原生主路径 | [宿主JSON/截图/日志](./IDE-host/README.md) | 7条主路径、7条生命周期、7条边界、4条固定工程压力；最低宿主未验 |
| UI重构 | [本轮38组原生回归与截图](../ui-refactor-2026-10-30/evidence/README.md)、[当前ZIP与范围](../ui-refactor-2026-10-30/evidence/candidate-scope.json) | UI/主路径/边界/同步/性能/生命周期重新验证；真实模型等既有记录保留原范围 |
| 工作台 / Crash | [知识复核](./IDE-019-029/knowledge-review.json)、[真实模型完整路径](../evidence/020aaccdf381d982c275189c8b5fe174a7de525ebbf5ac8c76b2ccec8452235d.json.gz) | 50条机制、实际系统日志/真实Qwen模型/原生导出通过；受控日志不是独立真值 |
| Hvigor / 接入 | [九项任务与构建阻断](./IDE-025-033/README.md)、[原生接入同步七组](../evidence/d01788603a733604c30fedf8dbca980c2881a8fe6eeae533021a2c4b929bdb4e.json.gz)、[提交异常](../evidence/1f8f125195a2875ee2ce5c7540630c3fdf8940b5e754e6e9356d7f60c4f33b00.json.gz) | 真实同步/候选内容升级/中断恢复通过；没有已发行跨版本或物理断电结论，未Git提交 |
| 性能 | [冻结内部预算](./IDE-host/performance-budget.json)、[实测通过](../evidence/2360b34956f3aae510555df3d73230482cbef1cc95b4bac6a9f43589ae2615b7.json.gz)、[原始失败](../evidence/fe8fc911c206bffb029f83cf28658f078fe3d6f42e65defc47a85bcf37dcb13b.json.gz) | 冷Bridge、20文件请求、事务、276文件真实源副本及自有Node RSS；不代表官方指标 |
| 导出包 | [真实宿主导出与无IDE消费](./IDE-bundle/README.md) | manifest/预览/应用/重复/撤销/篡改拒绝及真实质量任务通过 |
| 发行ZIP | [干净副本可复现及无插件重开](./IDE-package/README.md) | 锁定依赖重建完整ZIP身份一致；用户原插件目录未作卸载 |
| 全任务 | [逐项交付和剩余条件](./task-accounting.md) | 复选框依据每项自身范围；前置未验项阻止整体验收 |

先前候选的 `pnpm verify:ide` 20项实际包/证据检查通过，但任务门禁为33/36、incomplete/exit1。截图改版候选使用上表独立记录，旧全量UI、安装及可复现记录的ZIP身份不代表新版。剩余IDE/CROSS任务继续保持未完成。开发评测结果不得作为独立指标。

最终自动回归原始输出在 `IDE-final/node-regression.log` / `kotlin-build.log`，当前门禁报告 `IDE-final/ide-verification.json`。这些证据对应当前实现，不替代尚未完成的外部条件。
