# 后台子进程管控

## 适用范围

`backgroundProcessManager` 只作用于通过 `OH_Ability_StartNativeChildProcess` 创建的子进程，不替代短时、长时或延迟任务。

## API

- `setProcessPriority(pid, priority)`：设置子进程压制档位。
- `resetProcessPriority(pid)`：恢复主进程调度策略。
- `setPowerSaveMode(pid, powerSaveMode)`：API version 20 起设置 PC/2in1 进程能效模式。
- `isPowerSaveMode(pid)`：查询能效模式。
- `getPowerSaveMode(pid)`：API version 23 起获取能效模式。

## 枚举

`ProcessPriority`：

- `PROCESS_BACKGROUND`：后台图文等无感知业务。
- `PROCESS_INACTIVE`：音频播放、导航等用户可感知后台业务。

`PowerSaveMode`：

- `EFFICIENCY_MODE`：不跟随系统进入能效模式。
- `DEFAULT_MODE`：跟随系统。

## 限制

- 能效模式接口文档只支持 PC/2in1，其他设备返回 `801`。
- 需要 `ohos.permission.BACKGROUND_MANAGER_POWER_SAVE_MODE`。
- 任务管理器设置可能覆盖应用设置。
- 主进程调度策略变化后，子进程可能需要重新设置压制策略。

