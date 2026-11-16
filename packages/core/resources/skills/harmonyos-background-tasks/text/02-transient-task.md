# 短时任务

## ArkTS

模块：`@kit.BackgroundTasksKit` 的 `backgroundTaskManager`。

| API | 作用 |
| --- | --- |
| `requestSuspendDelay(reason, callback)` | 申请短时任务，返回 `DelaySuspendInfo` |
| `getRemainingDelayTime(requestId)` | 查询剩余时间，支持 Callback/Promise |
| `cancelSuspendDelay(requestId)` | 取消短时任务 |
| `getTransientTaskInfo()` | API version 20 起查询当日剩余配额和当前任务 |

## 约束

- 需要在前台或 `onBackground` 回调内申请。
- 同一应用同时最多 3 个。
- 单日默认配额 10 分钟，单次最多 3 分钟；低电量时单次默认 1 分钟。
- 只在应用处于后台时消耗配额，同一时间段多个短时任务不重复计时。
- 即将超时会回调应用；任务完成和超时回调中都应及时取消。
- 不需要配置权限。

## C/C++

文档提供以下 Native API：

- `OH_BackgroundTaskManager_RequestSuspendDelay`
- `OH_BackgroundTaskManager_GetRemainingDelayTime`
- `OH_BackgroundTaskManager_CancelSuspendDelay`
- `OH_BackgroundTaskManager_GetTransientTaskInfo`

Native 示例通过 N-API 封装，再在 `index.d.ts` 声明和 ArkTS 中调用。相关动态库为 `libtransient_task.so`，CMake 还需链接 `libace_napi.z.so`。

## 证据和排错

重点检查申请时机、并发数、每日配额、requestId、超时回调和是否重复注册回调。典型错误包括 `401`、`9900001`、`9900002`、`9900003`、`9900004`。

