---
name: "harmonyos-background-tasks"
description: "提供鸿蒙 Background Tasks Kit 的短时、长时、延迟任务、代理提醒和后台子进程管控指南。涉及 requestSuspendDelay、startBackgroundRunning、workScheduler 或 reminderAgentManager 时调用。"
---

# 鸿蒙后台任务开发服务

## 技能定位

本技能严格依据历史文档快照（原文已下线，需按事实来源裁决链复核），承接 Background Tasks Kit 的任务选择、申请、取消、更新、调度、通知、权限、配置、Native 接入和错误排查。

## 触发规则

- 短时任务、`requestSuspendDelay`、`getRemainingDelayTime`、`cancelSuspendDelay`。
- 长时任务、`startBackgroundRunning`、`stopBackgroundRunning`、`updateBackgroundRunning`。
- `ContinuousTaskRequest`、`BackgroundTaskMode`、`BackgroundTaskSubmode`。
- 延迟任务、`workScheduler`、`WorkInfo`、`WorkSchedulerExtensionAbility`。
- 代理提醒、`reminderAgentManager`、`publishReminder`、`PUBLISH_AGENT_REMINDER`。
- `backgroundProcessManager`、后台 Native 子进程、能效模式。
- `OH_BackgroundTaskManager_*`、`libtransient_task.so`。

## 适用范围

- 短时、长时、延迟任务和代理提醒的选择与开发。
- API version、设备、Stage/FA、元服务、权限、ACL 和系统能力差异。
- 后台任务合规、频次、数量、配额、暂停、取消和资源约束。
- 文档出现的 C/C++ 短时任务封装与 Native 库配置。

## 不适用范围

- 通用 UIAbility、ServiceAbility 生命周期和上下文：转 `harmonyos-ability-kit-stage`。
- 通用通知发布：转 `harmonyos-notification-kit`。
- 日历业务 API：转 `harmonyos-calendar-kit`。
- 蓝牙、星闪、AVSession、实况窗和网络 API：转对应专项 skill。
- 通用 Node-API、CMake、HAR/HSP Native 互调：转 `harmonyos-native-module-integration-skill`。
- Graphics Accelerate Kit 的资源包后台下载、`AssetAccelerationExtensionAbility` 和应用前台接续：转 `harmonyos-graphics-accelerate-kit`；该 Extension 明确禁止引用部分通用后台任务模块。
- 文档未定义的后台保活、精确调度时间、动态配额算法和设备行为。

## 文档依据与切片

- 主要来源：历史文档快照（原文已下线，需按事实来源裁决链复核）。
- 详细事实以 `text/` 切片为准。
- 原始文档中的旧导入路径、旧接口和 V1 示例只用于迁移识别。
- 新增 ArkTS 代码仍必须使用状态管理 V2。

| 切片 | 主题 |
| --- | --- |
| [00-index.md](./text/00-index.md) | 能力选择和路由 |
| [01-overview-and-task-selection.md](./text/01-overview-and-task-selection.md) | 类型选择、资源管控和模拟器 |
| [02-transient-task.md](./text/02-transient-task.md) | 短时任务 ArkTS/C/C++ |
| [03-continuous-task.md](./text/03-continuous-task.md) | 长时任务、主类型/子类型和授权 |
| [04-reminder-agent.md](./text/04-reminder-agent.md) | 代理提醒 |
| [05-work-scheduler.md](./text/05-work-scheduler.md) | 延迟任务 |
| [06-background-process-manager.md](./text/06-background-process-manager.md) | 后台子进程 |
| [07-native-and-configuration.md](./text/07-native-and-configuration.md) | Native、权限和配置 |
| [08-errors-version-and-legacy.md](./text/08-errors-version-and-legacy.md) | 错误码和废弃边界 |

## 使用原则

1. 先按实时性、用户可感知性和是否需要系统代理选择任务类型。
2. 申请后台任务不等于无限保活；系统资源不足时仍可能回收进程。
3. 长时任务必须与实际业务类型一致，业务结束后及时取消。
4. 代理提醒必须同时满足应用类型、场景、开放能力、权限、通知授权和数量限制。
5. 延迟任务回调必须遵守 `WorkSchedulerExtensionAbility` 的模块和执行时长限制。
6. 所有版本、设备、模型和权限差异以对应切片中的明确结论为准。

## 与相邻 skill 的路由关系

- `harmonyos-app-dev-orchestrator`：负责主路由和任务拆解。
- `harmonyos-ability-kit-stage`：负责 Ability 生命周期、Context 和 Stage/FA 运行时。
- `harmonyos-notification-kit`：负责通用通知渠道和通知请求；本技能负责长时任务/代理提醒的专用通知约束。
- `harmonyos-calendar-kit`：负责日历能力；代理提醒受管控时，本技能只保留文档指定的替代方向。
- `harmonyos-native-module-integration-skill`：负责通用 Native/Node-API/CMake；本技能只覆盖后台任务文档明确的 Native API。

## 超出文档边界时的处理

- 明确说明“文档未定义，当前 skill 不实现”。
- 不把短时任务、长时任务、延迟任务和代理提醒互相替代。
- 不把系统通知、Calendar、AVSession、蓝牙或星闪的通用 API 复制到本技能。
- 遇到 API 版本或设备表冲突时保留差异，按更严格条件给出落地建议。
