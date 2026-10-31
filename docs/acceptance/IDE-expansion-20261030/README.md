# 文档、输入与原生 Preview 验证

当前HAR分发、独立消费构建与原生接入/撤销结果见[HAR分发记录](./har-distribution/README.md)。下列分阶段结果保留当时的验证范围；设备、最低宿主、独立质量评测不因随附HAR或编译通过而升级为已验收。

宿主：DevEco Studio 26.0.0.821，DS-261.23567.138.36.2600821。独立 config/system/plugins 和真实 HarmonyOS 工程副本；未修改正常用户实例。此记录覆盖扩展计划A–F的当前实现，Hvigor/HAR与官方独立指标单独验收。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 文档全部/组件/方法筛选，搜索组合，空结果恢复 | 原生宿主通过 | [原始操作结果](../../evidence/bbac5fdb0bf4ba074e7b614db510679586ae626d062ec330ab9deef756eda08d.json.gz)、[目录](./component-catalog.png) |
| 正文组件/方法分区，离线高亮、转义与原文保真 | Node 12 项文档测试通过 | `pnpm exec tsx --test tests/docs.test.ts` |
| 命令标签和文本同行，260/420/800px | 原生宿主通过 | [260px](./composer-260.png)、原始操作结果 |
| Enter发送、Shift+Enter换行、IME组合输入阻止发送 | Kotlin行为测试通过 | `ComposerAppearanceTest`；真实前台中文输入法仍待验证 |
| `QualityCard` 原生组件 Preview | 原生构建、FINISHED与可视画面通过 | [真实窗口截图](./native-preview.png)、原始操作结果 |
| 方法、不支持示例、来源hash不一致、越界目标拒绝 | Kotlin行为测试通过 | `ComponentPreviewTest` |
| 旧报告预览拒绝 | 宿主观察到 `STALE: 文档已失效，请重新生成` | 重新生成后预览通过；仍需扩充取消、冲突、Undo/Redo原始操作证据 |
| Core回归、依赖方向 | 61项通过，类型检查通过 | `pnpm check && pnpm test:core` |
| Kotlin回归与插件打包 | 59项通过，ZIP构建通过 | `pnpm test:ide`、`node scripts/gradle.mjs pluginZip hostVerificationJar` |

原生 Preview 入口创建独立 `@Preview` 示例，不修改组件声明。示例编译与文档提取状态分开保存。当前宿主的公开 `PreviewManager` 会调用 `saveAllDocuments`，因此入口拒绝存在未保存编辑器内容的情况；不会静默替用户保存草稿。Previewer 显示事件已经启动原生任务时，插件只观察该任务，避免重复编译。超时为120秒。

验证中发现并处理了两类问题：DS-261滚动页签在隐藏面板上递归验证，旧日志18:49已出现同一堆栈；设置改用可换行页签，测试改为验证五个入口在260px均可访问。复用的隔离副本还残留此前测试写入的 `{"color":[]}`，导致 PreviewCompileResource 报11203005；从真实fixture还原该测试副本资源后构建通过。没有通过降低编译门槛规避错误。

Swing `printAll` 无法捕获 Previewer 的独立渲染层，可視结果采用 macOS 窗口截图；图中可见组件的“质量状态”文本。设备表现、HTML浏览器布局、前台 `/` / `@` / 中文输入法、最低宿主、独立80%评测仍未在此阶段验证。

复现：在已加载独立验收插件的临时实例上，设置 `OHMATE_HOST_OUTPUT`、其子目录 `OHMATE_HOST_PROJECT` 后运行 `node scripts/verify-host-docs-preview.mjs`。原始证据不得与其他脚本并发写同一宿主命令槽。

## Agent、知识与TRAE CLI

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 有界工具循环、越界/秘密文件/符号链接、重复调用、取消、超时、来源变化、脱敏、伪造引用 | 11项行为测试通过 | `pnpm test:agent` |
| stdio多轮进度、终态交接、并发拒绝、取消无迟到结果及既有任务 | 6项真实Bridge测试通过 | `pnpm test:bridge` |
| 宿主工具过程展开、多轮历史、260/420/800宽度、取消/同输入重试 | 4组原生宿主检查通过 | [原始结果](../../evidence/0239823540860a153d910c557c9e8432405cc4e52a2f38e443d0809416e1f78a.json.gz)、[260px会话](./conversation-260.png) |
| 设置显式启用TRAE、模型选择与真实CLI连接 | 1组原生宿主检查通过 | [设置](./trae-settings.png)、[真实连接](./trae-connected.png)、原始结果 |
| Kotlin/接入回归、类型与发行ZIP | 60项Kotlin、4项接入测试通过 | `pnpm check`、`pnpm test:integration`、`node scripts/gradle.mjs pluginZip test hostVerificationJar` |
| 完整知识资料 | 4661份来源去重4461份；压缩15,322,138bytes | `pnpm build:node` |

知识包逐文档压缩，单独Node检索试验加载402ms、APPFREEZE检索342ms、RSS287,948,800bytes。该数据为一次本机测量，不是官方性能指标；此前全部文档分词常驻方案RSS803,684,352bytes，已替换。每Bridge最多一个Agent，结束后释放worker与知识内存。

CLI连接经真实登录模型返回`OHMate connection OK`。CLI的`item.error`也用于技能描述压缩等非致命通知，因此必须结合退出码、有效回答及`turn.completed`判定成功。测试覆盖非致命通知和真正失败，不吞掉失败。命令在临时空目录执行，stdin输入、只读sandbox、禁原生工具；凭证未读取或记录。

工具循环宿主验收使用明确的协议fixture模型，真实TRAE仅验证连接；不代表模型诊断质量或官方80%指标。知识检索中Skill指导与原文引用的权威等级由来源类别区分，未经独立评测不能声称“全部官方要求通过”。前台IME、HTML浏览器、Preview边界、最低宿主与HAR仍待后续验证。

复现：`node scripts/verify-host-agent.mjs`使用与前述相同的隔离宿主变量；不要与其他宿主脚本同时运行。

## Hvigor与真实HAR工程

`pnpm verify:kit-build`通过10组真实任务检查，[结果](./kit-build/result.json)及同目录日志记录了debug/release/debug、daemon复用、升级包重载、静态导入阻断、生产强行开启冲突和聚合任务。关闭质量检查后，release仍在签名前运行Guard；[当前报告](./kit-build/release-missing-evidence/release-entry-default.json)的依赖、源码资源和字节码三层通过，行为及体积仍为missing，构建按预期失败。

构建探针采用API26单Entry和真实源码HAR。SDK反汇编验证`async`外层无法完整裁剪动态加载；同步外层使用BuildProfile具名常量、分支内Promise后已删除包名与dynamicimport。官方ohpm通过dependencyMap更新模块锁文件的Kit条目，[锁文件对照](./kit-build/lock-behavior.json)保留原始内容；源码、依赖清单、构建配置及根锁文件不变。

`pnpm check`、8项构建/接入行为测试及60项Kotlin通过，原有真实Hvigor9组回归通过。IDE工具页新增构建模式和Kit请求，原生新设置操作仍待最终宿主验证。设备行为、体积基线及正式HAR随包接入仍待完成。

## HAR 基础运行时

[基础结果与源码/产物身份](./runtime-foundation/result.json)覆盖配置事务、事件环、网络Mock/回退/重放、存储操作计划、状态映射和扩展模块接口。`pnpm test:kit` 的18项同源行为测试通过；`pnpm check`通过；真实API26检查6个 `.ets` 文件无错误，源码HAR构建成功，产物62,750bytes。原始日志见 [行为测试](./runtime-foundation/behavior-final.log) 与 [Lint/ArkTS/HAR](./runtime-foundation/arkts-har-final.log)。

失败注入覆盖部分落盘、资源提交/补偿失败、异步超时与迟到结果、一次性清理确认和备份失败、扩展权限/并发重试/注销；Node将产品 `.ets` 源码直接转换执行，不维护第二份逻辑。平台API及设备行为需要另验。

64KiB无分隔符日志暴露脱敏正则回溯，原始约2.3秒，限定邮件匹配长度后本机同用例约12毫秒，保留 [原始失败](./runtime-foundation/stress-before.log)。截断备份和并发插件重试的 [失败证据](./runtime-foundation/boundaries-before.log)也已补齐并修复。CLI lint曾报告一个Error但退出0，最终显式反向索引补偿后无缺陷；不把退出码单独视为通过。

此阶段不包含真实Preferences、性能、Crash、Web、问题包、Overlay或面板，不能计作F1–F12全部实现或设备验收。
