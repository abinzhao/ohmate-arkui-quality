# 00 索引与路由

## 能力边界

Performance Analysis Kit 为应用提供故障、日志、事件、性能追踪、调试数据和灰度故障采集能力。它是应用质量观测 API 的入口，不替代页面性能分析、崩溃修复、业务埋点方案、状态管理或 Ability 生命周期。

## 按目标路由

| 目标 | 读取切片 |
| --- | --- |
| 先确认设备、模拟器、隐私与数据处理边界 | `01-overview-environment-privacy.md` |
| 查看或订阅 JS / ArkTS 崩溃 | `02-js-crash.md`、`09-hiapp-event-system-events.md` |
| 查看 C++ 崩溃、地址越界或 Sanitizer | `03-cpp-crash-and-address-sanitizer.md` |
| 定位冻屏、主线程超时、业务任务超时 | `04-app-freeze-and-task-timeout.md` |
| 检测资源泄漏、应用终止、页面切换轨迹 | `05-resource-leak-app-killed-page-switch.md` |
| 订阅 CPU、启动、滑动、功耗和音频事件 | `06-power-and-performance-events.md`、`09-hiapp-event-system-events.md` |
| 打印、过滤或管理应用日志 | `07-hilog.md` |
| 写应用事件、设置观察者/处理器或事件策略 | `08-hiapp-event-core.md`、`09-hiapp-event-system-events.md` |
| 为同步、异步流程做性能 trace | `10-hitrace-meter.md` |
| 跟踪跨线程、跨进程或跨设备调用链 | `11-hitrace-chain.md` |
| 开发阶段检查慢调用或 Ability 泄漏 | `12-hichecker.md` |
| 调试 CPU、内存、堆、profiling 或应用 trace | `13-hidebug.md` |
| 故障后延迟拉起 Extension 进行上报 | `14-fault-log-extension.md` |
| 小范围设备灰度故障采集 | `15-hi-retrieval.md` |
| 开发/测试阶段监测 ArkTS 对象泄漏 | `16-js-leak-watcher.md` |
| 查询废弃接口、错误码和术语 | `17-errors-deprecated-and-glossary.md` |

## 固定协同顺序

1. 已发生崩溃、白屏或闪退：先由 `arkts-runtime-fix` 建立故障锚点。
2. UI 卡顿、布局或渲染问题：先由 `harmonyos-ui-dev-debug-tuning` 建立 UI 证据，再按需接入本 Kit。
3. 新增业务采集：先由 `harmonyos-application-instrumentation-skill` 定义事件语义，再由本技能核对 `hiAppEvent` API 和数据限制。
4. 错误监听、状态保存或应用恢复：转 `harmonyos-ability-kit-stage`，不在本技能内实现。

## 文档依据

本目录内容来自历史文档快照（原文已下线，需按事实来源裁决链复核）。原文中 API 标题的旧模块名仅用于识别文档条目；新增代码的导入方式必须以切片明确给出的 `@kit.PerformanceAnalysisKit` 事实为准。
