# 02 JS Crash 检测

## 触发与检测

JS Crash 是 ArkTS/JS 代码中的未捕获异常或错误导致的进程崩溃。方舟运行时捕获异常，Hiview 补充整机内存和页面切换轨迹等信息，生成故障日志并上报 `hiAppEvent.event.APP_CRASH`。

在 `async` 修饰的异步函数中主动抛出异常不会产生 JS Crash；该类异常可通过 `errorManager.on('error')` 观测，其错误管理和恢复 API 属于 `harmonyos-ability-kit-stage`。

## 日志与事件

- FaultLogger 管理崩溃日志；事件中的 `external_log` 可提供故障日志路径。
- `APP_CRASH` 为系统事件，使用 `hiAppEvent` 的 Watcher 订阅方式、延迟和处理规则见 `09-hiapp-event-system-events.md`。
- 崩溃日志中的应用 `.ets` / `.ts` / `.js` 帧优先于系统库帧用于定位；混合栈、线程、页面切换与内存字段的实际存在性必须以日志规格为准。
- Cpp Crash、地址越界和 Native Sanitizer 不属于本切片，转 `03-cpp-crash-and-address-sanitizer.md`。

## 配置边界

从 API 24 起，`hiAppEvent.EventPolicy.appCrashPolicy` 可配置崩溃事件的页面切换日志。API 26.0.0 还定义了扩展 PC/LR 内存打印、日志截断、精简 VMA 输出及 Native Crash minidump 选项；这些选项的准确字段、持久化/生命周期特性见 `09-hiapp-event-system-events.md`。

## 处理原则

1. 已出现崩溃时先交给 `arkts-runtime-fix` 解析已有 faultlog/hilog，不用新增订阅替代根因分析。
2. 仅在需要持续订阅、配置崩溃事件或实现故障延迟通知时接入本 Kit。
3. 不假设任意异常都会生成 JS Crash，不根据系统栈帧断言根因。
