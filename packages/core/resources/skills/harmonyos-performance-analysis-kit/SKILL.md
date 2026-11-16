---
name: "harmonyos-performance-analysis-kit"
description: "提供 HarmonyOS Performance Analysis Kit 的故障检测、日志、事件、追踪、调试与灰度采集依据。涉及 HiLog、HiAppEvent、HiTrace、HiChecker、HiDebug、HiRetrieval 或 jsLeakWatcher 时调用。"
---

# HarmonyOS Performance Analysis Kit 指南

本技能承接 `@kit.PerformanceAnalysisKit` 的 ArkTS 应用质量观测能力。仅以本目录 `text/` 中的切片为依据；切片未定义的 API、参数、版本、设备支持、权限、错误码或性能结论不得实现或推断。

## 技能定位

- 承接故障检测、故障日志、功耗与性能系统事件、HiLog、HiAppEvent、HiTraceMeter、HiTraceChain、HiChecker、HiDebug、FaultLogExtensionAbility、HiRetrieval 与 jsLeakWatcher。
- 负责系统级 DFX API 的调用契约、事件字段、系统能力、版本、设备、调试阶段限制、数据处理和错误码。
- 不把文档中的 `@kit.AbilityKit` 错误管理与应用恢复混入本技能；`errorManager`、`appRecovery`、`onSaveState` 和 `recoverable` 路由到 `harmonyos-ability-kit-stage`，配置结构再联动 `harmonyos-app-config`。

## 触发规则

- 用户提到 `Performance Analysis Kit`、`@kit.PerformanceAnalysisKit`、`HiLog`、`hilog`、`HiAppEvent`、`hiAppEvent`、`HiTraceMeter`、`HiTraceChain`、`HiChecker`、`HiDebug`、`FaultLogExtensionAbility`、`HiRetrieval`、`jsLeakWatcher` 时调用。
- 用户需要接入崩溃、冻屏、资源泄漏、地址越界、主线程或任务超时、应用终止、启动耗时、滑动丢帧、CPU 高负载、功耗或音频卡顿等系统事件时调用。
- 用户需要打印/落盘/读取应用日志、接入故障延迟通知、采集性能 trace、分布式调用链、调试内存/CPU/堆快照、灰度故障采集或 ArkTS 泄漏监测时调用。

## 适用范围

- 使用 Performance Analysis Kit 的 ArkTS API 接入、参数选择、事件订阅、日志/trace 采集、调试数据获取、灰度故障采集和泄漏检测。
- 解释文档明确给出的故障类型、事件字段、系统能力、起始版本、设备差异、Stage/元服务约束、错误码和已停止维护接口。
- 将本 Kit 产生的日志、事件和 trace 与 UI 调优、运行时修复、业务埋点、Ability 生命周期等相邻能力进行边界清晰的协同。

## 不适用范围

- 仅有 UI 显示、布局、列表卡顿、Inspector 或 Profiler 症状分析，且不需要接入本 Kit API：转 `harmonyos-ui-dev-debug-tuning`。
- 已发生的 ArkTS/JavaScript 崩溃、白屏、闪退或 faultlog 的证据解析与修复：先转 `arkts-runtime-fix`；若要新增系统故障订阅、日志、延迟通知或灰度采集，再联动本技能。
- UIObserver、点击/曝光/页面业务埋点的事件设计与 AOP/字节码插桩：转 `harmonyos-application-instrumentation-skill`；`hiAppEvent` 的 API 规格、存储、订阅、处理器和系统事件仍由本技能负责。
- HDS、ArkUI 组件、UI 状态管理、权限决策、Native 构建和具体业务 Kit API，分别转对应专项 Skill。

## 文档依据

- 仅以本目录 `text/` 中由历史文档快照（原文已下线，需按事实来源裁决链复核）重构得到的切片为依据。
- 原始文档中的 API 标题、示例、版本、设备、错误码和废弃结论被按主题保留；切片没有定义的能力不实现。
- 文档中的废弃能力、旧模块路径、设备差异和版本差异必须按对应切片的明确结论处理，不能用相邻 Kit 或通用经验补全。

## 文档切片索引

| 切片 | 主题 | 关键词 |
| --- | --- | --- |
| [00-index.md](./text/00-index.md) | 索引、路由与执行顺序 | Performance Analysis Kit、DFX、切片 |
| [01-overview-environment-privacy.md](./text/01-overview-environment-privacy.md) | 能力范围、设备差异和个人数据 | 模拟器、真机、log、nolog、隐私 |
| [02-js-crash.md](./text/02-js-crash.md) | JS Crash | JS Crash、未捕获异常、FaultLogger |
| [03-cpp-crash-and-address-sanitizer.md](./text/03-cpp-crash-and-address-sanitizer.md) | Cpp Crash 与地址越界 | CppCrash、ASan、GWP-ASan、HWASan |
| [04-app-freeze-and-task-timeout.md](./text/04-app-freeze-and-task-timeout.md) | 冻屏与超时 | AppFreeze、主线程超时、HiCollie |
| [05-resource-leak-app-killed-page-switch.md](./text/05-resource-leak-app-killed-page-switch.md) | 资源泄漏、终止与页面轨迹 | RESOURCE_OVERLIMIT、APP_KILLED、页面切换 |
| [06-power-and-performance-events.md](./text/06-power-and-performance-events.md) | 功耗和性能事件 | CPU、启动耗时、丢帧、音频卡顿 |
| [07-hilog.md](./text/07-hilog.md) | HiLog | LogLevel、输出类型、隐私标识 |
| [08-hiapp-event-core.md](./text/08-hiapp-event-core.md) | 应用事件、订阅与处理器 | write、Watcher、Processor、configure |
| [09-hiapp-event-system-events.md](./text/09-hiapp-event-system-events.md) | 系统事件和事件策略 | APP_CRASH、APP_FREEZE、EventPolicy |
| [10-hitrace-meter.md](./text/10-hitrace-meter.md) | 性能 trace | startSyncTrace、startAsyncTrace、hitrace |
| [11-hitrace-chain.md](./text/11-hitrace-chain.md) | 分布式调用链 | HiTraceId、begin、tracepoint |
| [12-hichecker.md](./text/12-hichecker.md) | 检测模式 | addCheckRule、耗时调用、Ability 泄漏 |
| [13-hidebug.md](./text/13-hidebug.md) | 调试信息和调试采集 | PSS、CPU、dump、profiling、trace |
| [14-fault-log-extension.md](./text/14-fault-log-extension.md) | 故障延迟通知 | FaultLogExtensionAbility |
| [15-hi-retrieval.md](./text/15-hi-retrieval.md) | 灰度故障采集 | HiRetrieval、participate、run |
| [16-js-leak-watcher.md](./text/16-js-leak-watcher.md) | ArkTS 泄漏检测 | enableLeakWatcher、rawheap |
| [17-errors-deprecated-and-glossary.md](./text/17-errors-deprecated-and-glossary.md) | 错误码、废弃接口和术语 | 错误码、废弃、PSS、RSS |

## 使用原则

1. 先读取 `00-index.md`，再按目标加载最少的主题切片。
2. 先判定是“接入观测能力”还是“分析已有故障”。后者优先保留现有故障证据链，不以新增埋点替代根因分析。
3. 每个 API 都必须核对其切片中的系统能力、起始版本、设备类型、Stage/元服务限制、同步/异步特性和释放要求。
4. HiDebug、堆快照、泄漏检测和故障采集会有性能、配额或存储影响；仅按切片中的明确条件在调试、测试或灰度场景使用。
5. 事件、日志、trace 自定义字段不得包含不必要的个人数据；日志默认私有，只有文档明确允许且确有必要时才使用 `{public}`。

## 关键限制

- 文档中部分 ArkTS API 标题使用旧 `@ohos.*` 名称，而示例使用 `@kit.PerformanceAnalysisKit`。新增代码只采用命中切片明确给出的导入方式，不凭标题推断迁移。
- 模拟器不支持全部能力；Cpp Crash 日志、地址越界、资源泄漏、功耗、性能检测和若干系统事件订阅存在明确差异，必须按 `01-overview-environment-privacy.md` 处理。
- `HiAppEvent.write()` 和 `addWatcher()` 涉及 I/O；是否放在主线程或稳定的子线程，必须按事件场景、生命周期和切片约束决定。
- `HiTraceMeter` 成对接口必须匹配；名称、自定义字段不可包含竖线，且单条用户态 trace 总长度受限。
- `FaultLogExtensionAbility` 只能在 Stage 模型运行，且被拉起后处理时间有限并存在禁用模块清单。
- `hiRetrieval` 只支持文档定义的 API 26.0.0 设备与场景，不支持多实例应用调用 `init()`。

## 典型任务映射

| 任务 | 主切片 | 协同 Skill |
| --- | --- | --- |
| 接入崩溃、冻屏、资源泄漏系统事件 | 02、04、05、09 | `arkts-runtime-fix`、`harmonyos-ui-dev-debug-tuning` |
| 新增业务事件并订阅/上报 | 08 | `harmonyos-application-instrumentation-skill` |
| 为关键同步/异步流程打 trace | 10 | `harmonyos-ui-dev-debug-tuning` |
| 跟踪跨线程、跨进程或跨设备调用链 | 11 | 对应通信专项 Skill |
| 调试内存、CPU、堆快照和调试 trace | 13 | `arkts-runtime-memory-skill`、`harmonyos-ui-dev-debug-tuning` |
| 开发阶段检测慢调用、Ability 泄漏或 ArkUI 性能 | 12 | `harmonyos-ability-kit-stage`、`harmonyos-ui-dev-debug-tuning` |
| 实现故障延迟通知 | 14 | `harmonyos-app-config`、`harmonyos-application-instrumentation-skill` |
| 接入线上小范围故障日志采集 | 15 | 隐私、合规和云端任务相关流程 |

## 与相邻 Skill 的边界

- `harmonyos-ui-dev-debug-tuning`：负责 UI 症状、Inspector、Profiler、布局与渲染证据；本技能负责 Performance Analysis Kit 的 API 接入、系统事件和调试数据契约。
- `harmonyos-application-instrumentation-skill`：负责业务行为的采集点设计和 AOP；本技能负责 `hiAppEvent` 的事件模型、Watcher、Processor、策略、存储和错误码。
- `arkts-runtime-fix`：负责已有 ArkTS/JS 崩溃的证据解析和最小修复；本技能负责崩溃检测、订阅、日志与延迟通知能力。
- `arkts-runtime-memory-skill`：负责 ArkTS Runtime GC 模型；本技能只负责 HiDebug、jsLeakWatcher 和资源泄漏相关 DFX 接口。
- `harmonyos-ability-kit-stage`：负责 `errorManager`、`appRecovery`、`onSaveState` 和启动/恢复生命周期；本技能不实现这些 Ability Kit API。
- `harmonyos-app-config`：负责 `recoverable`、ExtensionAbility 等 JSON5 结构；本技能负责配置生效后的 FaultLogExtensionAbility 运行时契约。

## 超出文档边界时的处理

- 文档未定义的 DFX 服务端协议、云端任务创建、上报地址、自动重试、日志解析器、权限审批、设备覆盖范围或性能保证，当前技能不实现。
- 文档标记为已停止维护的接口只保留迁移识别；新实现必须采用切片中明确的替代接口。
- 需要修改页面、状态或系统配置时，先联动对应 Skill；本技能不能作为 HDS、ArkUI、状态管理 V2 或 Ability Kit 的替代实现依据。
