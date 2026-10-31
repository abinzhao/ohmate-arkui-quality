# UI 重构证据

候选版本0.1.0，ZIP SHA-256：`cbbecd3c3c19baf0234d16331ffb6b1ccec7176a7f301e61790fbdfe2bf47b7f`。真实DevEco26/IntelliJ261宿主，独立临时配置与真实工程副本；Harness不进入发行包。

| 范围 | 原始证据 | 结果 |
| --- | --- | --- |
| 新工作台布局与交互 | [ui-result.json](../../evidence/951a13fcb3a99b625dbaef449adeaaf99fff7f71f510edaf8ac2d172a5755fd6.json.gz) | 6组通过 |
| Inspection、修复、文档、接入、构建、Crash | [host-result.json](../../evidence/5ae8d100e86e4a383bae6e871c79b8f9d36f8549fb3a4e1b4188366919cf08f5.json.gz) | 7组通过 |
| 提交检查、过期拒绝、UndoRedo、Evidence、键盘、释放 | [edges-result.json](../../evidence/6317550ad69680944701a3890cd97313bff68c04cd416cb6734f76c9a3b5e5f2.json.gz) | 7组通过 |
| 接入事务、真实ohpm→Hvigor同步、冲突和取消 | [integration-sync-result.json](../../evidence/d01788603a733604c30fedf8dbca980c2881a8fe6eeae533021a2c4b929bdb4e.json.gz) | 7组通过 |
| 冻结性能预算 | [performance-result.json](../../evidence/2360b34956f3aae510555df3d73230482cbef1cc95b4bac6a9f43589ae2615b7.json.gz) | 4组通过；事务p95 16.81ms、文件往返1027.83ms |
| 双工程、Bridge重连/释放、归档与偏好重开 | [lifecycle-result.json](../../evidence/91d29b1f3649248e5ff33781783f654da5d9b1f7c0da10f07c96784a16f34625.json.gz) | 7组通过 |
| 设置放弃后新任务的失败基线 | [ui-new-task-before.json](../../evidence/86738e91dc20832e54dd294fcf905ee2b640f5549718e1a269731596af2baf61.json.gz)、[日志](ui-new-task-before.log) | 旧候选失败；新候选UI回归通过 |
| Kotlin和Core | [kotlin-build.log](kotlin-build.log)、[core-regression.log](core-regression.log) | Kotlin25/Core19通过 |
| 包身份与验证范围 | [candidate-scope.json](candidate-scope.json)、[源码差异](source-review.json) | 本轮38组宿主回归与当前ZIP绑定；分析层源码未变 |
| 干净重建与安装 | [repro-result.json](../../acceptance/IDE-package/repro-result.json)、[install-result.json](../../acceptance/IDE-package/install-result.json) | ZIP重建一致；用户/隔离七文件身份一致 |
| 正常用户宿主重启与使用 | [normal-host-result.json](normal-host-result.json)、[加载原文](normal-load.log) | 新主页、⌘+Enter工程扫描、设置页观察通过 |

真实截图：

- [360×600短窗](ui-1793331356248-11-workbench.png)、[浅色首页](ui-1793331356248-120-workbench.png)、[设置](ui-1793331356248-85-workbench.png)。
- [200%缩放](ui-1793331356248-143-workbench.png)、[200%滚动后工程支持](ui-1793331356248-145-workbench.png)。高缩放的正文依靠独立纵向滚动；输入区保持固定。
- [扫描结果](verify-1793331430410-8-workbench.png)、[组件文档](verify-1793331430410-27-workbench.png)、[Crash不完整状态](verify-1793331430410-57-workbench.png)。
- [全部布局坐标与截图映射](ui-images.json)。360/420/520/760宽度已实测；760/1000目标高度受本机显示器上限限制，实际约747px，150%/200%分别约692/638px。
- 正常宿主：[重构前](normal-before.jpg)、[新主页](normal-home.jpg)、[重构后扫描](normal-after.jpg)、[设置](normal-settings.jpg)。前后扫描均为同一fixture的重复width输入，截图同为1224×768。

`prior-*-result.json`保存先前候选原始记录，不能作为当前UI通过依据。真实模型、固定压力、调度、指示器、Commit面板、中断恢复及Hvigor的既有证据按原范围保留，未在本轮全部重跑。Core/Bridge/Contracts/Hvigor源码与重构前副本身份一致。本轮不替代最低宿主、独立评测、读屏器、HAR或物理断电验证；完整IDE状态仍为33/36。

`pnpm verify:ide`的20项包与证据检查通过，任务门禁为incomplete/exit1；[最终门禁JSON](../../acceptance/IDE-final/ide-verification.json)保留缺失项。UI计划R1–R6完成，完整IDE验收未通过。
