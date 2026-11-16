# 延迟任务调度

## 能力定义

延迟任务适用于实时性要求不高的后台任务。系统依据网络、充电、存储、电池、内存、功耗、温度和用户使用习惯统一调度。

模块：`@kit.BackgroundTasksKit` 的 `workScheduler`。

## 核心 API

- `startWork(work)`
- `stopWork(work, needCancel?)`
- `getWorkStatus(workId)`：Callback/Promise
- `obtainAllWorks()`：Callback/Promise
- `stopAndClearWorks()`
- `isLastWorkTimeOut(workId)`：Callback/Promise

## `WorkInfo` 关键字段

- 必填：`workId`、本应用 `bundleName`、`abilityName`。
- 至少设置一个触发条件。
- 条件包括 `networkType`、`isCharging`、`chargerType`、`batteryLevel`、`batteryStatus`、`storageRequest`、`isDeepIdle` 和 `earliestStartTime`。
- `isRepeat`、`repeatCycleTime`、`repeatCount` 用于循环任务。
- 循环任务执行间隔至少 2 小时。
- `parameters` 只支持 number、string、boolean。
- `isPersisted` 控制系统重启后的任务恢复。

## 回调 Extension

通过 `WorkSchedulerExtensionAbility` 实现：

- `onWorkStart(work)`：任务开始。
- `onWorkStop(work)`：任务结束、取消或单次超时。

配置 `module.json5` 时，`extensionAbilities.type` 必须为 `"workScheduler"`。

## 约束

- 仅支持 Stage 模型。
- 单个应用同一时刻最多 10 个延迟任务。
- 活跃分组会限制执行频率，受限或从未使用分组可能禁止执行。
- `WorkSchedulerExtensionAbility` 单次回调最长运行 2 分钟。
- Extension 不支持引用后台任务管理、相机、音频和媒体等文档列出的模块。

