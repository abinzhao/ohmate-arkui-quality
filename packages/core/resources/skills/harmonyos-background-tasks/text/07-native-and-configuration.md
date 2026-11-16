# Native、权限与配置

## Stage/FA 配置

- 长时任务：Stage 仅 UIAbility，FA 仅 ServiceAbility。
- 延迟任务：通过 `WorkSchedulerExtensionAbility`，在 `module.json5` 注册 `type: "workScheduler"`。
- 代理提醒：声明 `ohos.permission.PUBLISH_AGENT_REMINDER`，并请求通知授权。
- 特殊场景和计算任务：按版本申请对应 ACL 权限。

## Native 短时任务

文档使用 `transient_task/transient_task_api.h`，通过 N-API 封装：

- `OH_BackgroundTaskManager_RequestSuspendDelay`
- `OH_BackgroundTaskManager_GetRemainingDelayTime`
- `OH_BackgroundTaskManager_CancelSuspendDelay`
- `OH_BackgroundTaskManager_GetTransientTaskInfo`

CMake 示例链接 `libtransient_task.so` 和 `libace_napi.z.so`。

## 代码边界

- 本切片只说明后台任务文档出现的 Native API 和库。
- 通用 `napi_env`、N-API 引用、CMake 工程组织和 ArkTS/Native 线程通信转 `harmonyos-native-module-integration-skill`。
- `WorkSchedulerExtensionAbility` 中不能引用文档明确禁止的后台任务、相机、音频和媒体模块。
- 权限、Ability、通知、AVSession、蓝牙、星闪和实况窗的通用 API 仍转相应专项 skill。

