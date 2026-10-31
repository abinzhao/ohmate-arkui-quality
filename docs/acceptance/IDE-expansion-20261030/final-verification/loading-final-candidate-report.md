# OHMate 0.1.0 候选验收报告

供插件安装者、HAR接入方与验收人员使用。当前候选可安装，自动测试与下列真实宿主、API26模拟器检查通过；**完整验收仍未通过**。总门禁为19/20项证据检查、33/36项IDE任务，不代表官方认证。

## 交付与身份

| 产物 | 位置 | SHA-256 |
| --- | --- | --- |
| DevEco插件ZIP | [ohmate-deveco-plugin-0.1.0.zip](../../../../adapters/deveco/build/distributions/ohmate-deveco-plugin-0.1.0.zip) | `3fc3096ccb0ffa83500baab5a579d415cc9e3a42b2d778b04c1b1d6dd2625682` |
| 独立Debug Kit HAR | [ohmate-debug-kit.har](../../../../build/node/ohmate-debug-kit.har) | `ad74822f84526058317f051aa1b8f230537808cf50031b87957ff0b095f9af7d` |
| 测试消费工程 | [OHMateDebugKit](../../../../packages/OHMateDebugKit) | API26，单Entry消费，HAR公开入口接入 |

候选包含组件/方法过滤与源码高亮、原生Preview、多轮Agent与本地知识检索、TRAE CLI实验通道、Hvigor接入与Release排除、十模块运行时面板。延迟加载Native模块、面板、浮层与Demo存储准备，保留首次启用信息采集、持久化恢复和在途销毁约束。

用户与隔离宿主的9个安装文件均与ZIP匹配，旧安装已备份。隔离DevEco实际加载并测试了该候选；正常用户实例未重启，不能视为已加载新包。未进行Git提交、远端推送或对外发布。

## 验证结果

命令在仓库根执行；设备命令的`OHMATE_DEVICE_PROJECT`指向已有签名、源码一致的隔离测试工程。宿主命令使用独立验收插件和临时fixture，不进入发行ZIP。

| 命令或范围 | 结果 | 证据 |
| --- | --- | --- |
| `pnpm check`；Contracts/Core/Bridge/Agent/Crash测试 | 类型与依赖边界通过；106项行为测试通过 | [同期验证索引](./verification-index.json) |
| `pnpm test:kit` | 46项同源ArkTS逻辑测试通过 | [日志](./loading-final-tests.log) |
| `pnpm test:ide` | 65项Kotlin测试通过 | [日志](./loading-final-kotlin.log) |
| `pnpm test:integration` | 15项接入/策略测试通过 | [日志](./loading-final-integration.log) |
| `pnpm build:ide` | 官方HAR与插件ZIP构建通过，退出0 | [日志](./loading-final-package.log) |
| `node scripts/verify-repro.mjs` | 干净源码、锁定离线依赖重建通过，退出0；全部编译内容相同 | [结果](./loading-final-repro.json) |
| `pnpm install:ide`；`node scripts/verify-installed.mjs` | 两套目录9个文件逐字节匹配，退出0 | [结果](./loading-final-install.json) |
| `node scripts/verify-host-kit-integration.mjs` | 3组真实VFS接入、未保存文档、整体Undo/Redo与移除通过 | [结果](./loading-final-host.json) |
| `node scripts/verify-host-ui.mjs`，`OHMATE_UI_SKIP_COMPLETIONS=1` | 7组页面通过：260–1200px、草稿/取消、文档失败恢复、设置、深浅主题、100%–200%缩放 | [结果](../../../evidence/48b02467d48da90164111546d1ed6068db3ebfa6a8a085daa240873224b4da15.json.gz) |
| `node scripts/verify-host-docs-preview.mjs` | 4组通过；实际Canvas193×56、PNG996×1494，画面“质量状态”与示例默认值一致 | [结果](../../../evidence/147a45fc0e8dd626abeefec77f840be9cc1e0a0bd279a4e21ccca1d2e0eab5fc.json.gz)、[画面](./loading-final-preview.png) |
| `pnpm verify:har-consumer` | 移除源码模块后，独立消费发行字节码HAR的3组检查通过 | [结果](./loading-final-consumer.json) |
| `node scripts/verify-bundle.mjs <宿主导出ZIP>` | 无IDE环境的5组实际Hvigor、接入、移除及篡改拒绝检查通过 | [结果](./loading-final-bundle.json) |
| `pnpm verify:kit-startup-device` | 自动入口、停采重启、返回/前后台/销毁重建等5组通过 | [结果](./loading-final-startup.json) |
| 同源码Release对照与标准Guard | 5层通过，两个unsigned HAP均124104bytes，解压内容122664bytes，增量0 | [Guard](./loading-final-release.json)、[体积](./loading-final-startup-size.json) |
| `pnpm verify:kit-ui presentation` | 主题像素、语言、缓存重置、进程重启恢复共6项通过 | [结果](./loading-final-presentation.json) |
| `pnpm verify:kit-ui picker` | 系统另存/导入、取消保留、实际标记回放与返回当前会话共8项通过 | [结果](./loading-final-picker.json) |
| `pnpm verify:ide` | **退出1：19/20项通过、33/36任务完成**；完整输入测试仍绑定旧ZIP | [总门禁](./loading-final-ide-gate.json) |

上述自动测试合计232项。已有14项原生平台测试另行记录于[原始结果](./lazy-native-result.json)，包含真实Heap超限删除；该结果不等于Heap成功导出。完整57项实现及设备覆盖见[功能对账](../../../runtime-kit-accounting.md)。

官方HAR含归档元数据和SourceMap键顺序差异，干净重建不承诺ZIP原字节相同；JVM/Ark字节码、资源、声明、SourceMap字段与数组均按原判据校验，没有修改编译产物或放宽字节码比较。

## 性能边界

初始化五阶段的两组RSS增量为13481984/14118912bytes，CPU增量为0.000666/0.093206个百分点，满足事前冻结的16MiB/5个百分点内部预算，见[原始结果](./loading-final-result.json)。测量包含Demo条件控件与注册资源，不等于纯Kit内存归因，也不代表物理设备或官方性能认证。

最终源码的三组五阶段成对测量均通过，绑定同一源码`3d20b701…`和同一HAP`616dea81…`；每组的两次开启阶段分别与相邻关闭阶段比较。所有阶段保持原冻结预算，负差值原样保留。

| 范围 | 两组CPU增量（百分点） | 两组RSS增量（bytes） | 原始结果 |
| --- | --- | --- | --- |
| 采集 | 2.998776 / 3.246639 | -4835328 / 1021952 | [collection](./loading-final-collection-overhead.json) |
| 原生面板 | 0.061470 / 0.017178 | 315392 / -360448 | [panel](./loading-final-panel-overhead.json) |
| Web控制台 | 0.040043 / -0.560690 | 5562368 / 940032 | [web](./loading-final-web-overhead.json) |

Demo已恢复停采；本次隔离验收宿主和18765测试服务已停止，测试反向端口映射已移除，见[清理记录](./loading-final-cleanup.json)。正常用户宿主未重启。

## 未完成与限制

| 缺口 | 已确认条件与影响 |
| --- | --- |
| 前台键盘、候选与中文输入法；设备表单/键盘避让 | [当前桌面仍锁屏](./loading-final-input-state.txt)，模拟器输入法首次同意未接受。程序化页面检查不能替代这些用例，完整UI证据保留旧包身份。 |
| 原始Heap成功导出与Profiler导入 | 四次真实heapsnapshot超8MiB并被删除。官方rawheap接口另报`Disk remaining space too low`，没有生成文件；8MiB上限不变。 |
| 最低支持宿主 | 仅有DevEco `DS-261.23567.138.36.2600821`，未取得另一最低宿主实测。 |
| 独立扫描与Crash两项80%指标 | 合格、事前冻结的独立真值集缺失；内部fixture和受控崩溃不替代独立评测。 |
| 完整F1–F12设备矩阵 | 更多窗口/物理设备、持续压力、系统卡顿对照及异常持久化等范围仍按功能对账保留未验，不能由编译或已有单场景推断通过。 |
| 正常用户宿主加载 | 安装落盘已验证；正常实例需重启后才加载新包，本次未重启该实例。 |

证据文件哈希与每项未完成原因见[验证索引](./verification-index.json)。历史失败和各轮包身份保留；未将缺证据项勾选为完成。
