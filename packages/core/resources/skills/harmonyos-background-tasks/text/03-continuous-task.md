# 长时任务

## 申请方式

模块：`@kit.BackgroundTasksKit` 的 `backgroundTaskManager`。

| API | 作用 | 起始版本 |
| --- | --- | --- |
| `startBackgroundRunning(context, bgMode, wantAgent)` | 申请一个类型 | API 12 文档中支持元服务 |
| `startBackgroundRunning(context, bgModes, wantAgent)` | 申请多个类型并返回通知信息 | API 12 文档中支持元服务 |
| `startBackgroundRunning(context, request)` | 使用 `ContinuousTaskRequest`，支持多个任务 | API 21 |
| `stopBackgroundRunning(context)` | 取消当前 Ability 下全部任务 | API 12 文档中支持元服务 |
| `stopBackgroundRunning(context, continuousTaskId)` | 取消指定任务 | API 21 |
| `updateBackgroundRunning` | 更新长时任务类型或请求 | 以接口版本为准 |
| `getAllContinuousTasks` | 查询任务信息 | API 20 |

## 任务类型

旧接口常用类型包括 `DATA_TRANSFER`、`AUDIO_PLAYBACK`、`AUDIO_RECORDING`、`LOCATION`、`BLUETOOTH_INTERACTION`、`MULTI_DEVICE_CONNECTION`、`VOIP`、`TASK_KEEPING`。

API 21 主类型包括：

- `MODE_DATA_TRANSFER`
- `MODE_AUDIO_PLAYBACK`
- `MODE_AUDIO_RECORDING`
- `MODE_LOCATION`
- `MODE_BLUETOOTH_INTERACTION`
- `MODE_MULTI_DEVICE_CONNECTION`
- `MODE_VOIP`
- `MODE_TASK_KEEPING`
- `MODE_AV_PLAYBACK_AND_RECORD`
- `MODE_SPECIAL_SCENARIO_PROCESSING`
- API version 26 起的 `MODE_NEARLINK`

主类型和 `BackgroundTaskSubmode` 必须匹配。特殊场景类型必须单独使用，不支持通知合并。

## 权限和配置

- 普通长时任务需要 `ohos.permission.KEEP_BACKGROUND_RUNNING`。
- API version 21 起，非 PC/2in1 的计算任务可能需要 `ohos.permission.KEEP_BACKGROUND_RUNNING_SYSTEM` ACL。
- 特殊场景任务按版本需要 `ohos.permission.KEEP_BACKGROUND_RUNNING_SPECIAL_SCENARIO` 或系统 ACL。
- `module.json5` 的对应 Ability 必须配置 `backgroundModes`。
- Stage 模型由 UIAbility 申请，FA 模型由 ServiceAbility 申请。

## 运行和通知限制

- 申请任务后必须执行对应业务；类型不匹配、业务结束或负载过高都会触发系统管控。
- 长时任务成功后通常显示通知，申请或更新不支持提示音。
- DATA_TRANSFER 首次进度更新超过 10 分钟可能被取消，进度通知必须使用实况窗。
- AUDIO_PLAYBACK 的 AVSession 接入要求按媒体类型和 API 版本核对。
- 用户删除长时任务通知时，系统可能停止对应任务。

## 监听和授权

API version 15/20 起可监听 `continuousTaskCancel`、`continuousTaskSuspend`、`continuousTaskActive`。

特殊场景可使用：

- `requestAuthFromUser`
- API version 26 起的 `requestAuthFromUserByDialog`
- `checkSpecialScenarioAuth`
- API version 26 起的 `checkSpecialScenarioAuthResult`

这些接口只适用于特殊场景类型，并且文档限制 Phone、Tablet、PC/2in1。

