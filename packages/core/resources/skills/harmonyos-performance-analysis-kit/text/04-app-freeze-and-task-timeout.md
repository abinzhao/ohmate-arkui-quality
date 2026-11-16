# 04 应用冻屏与任务超时

## AppFreeze

AppFreeze 表示应用无响应或卡死。原文列出主线程判活、输入响应和 Ability 生命周期切换等检测路径：

- watchdog 向主线程插入判活任务，超过 3 秒上报 `THREAD_BLOCK_3S` 告警，超过 6 秒上报 `THREAD_BLOCK_6S`；两者匹配后生成应用无响应日志。
- 输入系统的点击响应回执超时可触发故障。
- Ability Manager Service 等待应用完成生命周期切换超时可触发故障。

故障日志包含故障线程调用栈等现场。订阅使用 `hiAppEvent.event.APP_FREEZE`；API 26.0.0 的冻屏告警事件为 `hiAppEvent.event.appFreezeWarning`，只在 Stage 模型下支持。

## 主线程与业务任务超时

- `MAIN_THREAD_JANK`：主线程消息处理超时事件。系统事件策略可配置日志类型、启动忽略时间、采样间隔、采样次数、上报次数和自动停止采样，见 `09-hiapp-event-system-events.md`。
- `APP_HICOLLIE`：业务任务执行超时事件。原文同时包含 HiCollie 的 Native 检测及错误码；ArkTS 事件订阅与 Native 库依赖不得混淆。

## 处理原则

- 不通过增加延迟、吞掉异常或关闭检测制造“无冻屏”结论。
- 发生冻屏时，先保留原始调用栈、trace 和事件，再由 `harmonyos-ui-dev-debug-tuning` 分析 UI/主线程证据，或由并发、Native、Ability 专项 Skill 分析具体根因。
- `errorManager` 的 freeze/loop 监听与应用恢复不属于本 Kit API，转 `harmonyos-ability-kit-stage`。
