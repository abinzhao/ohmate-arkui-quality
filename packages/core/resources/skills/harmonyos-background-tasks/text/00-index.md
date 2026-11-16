# Background Tasks Kit 文档索引

## 来源与统一边界

- 来源：历史文档快照（原文已下线，需按事实来源裁决链复核）
- 能力：短时任务、长时任务、延迟任务、代理提醒、后台子进程管控。
- 新增实现必须按实际 API version、设备、Stage/FA、元服务、系统能力和权限核对。
- 模拟器、系统应用、ACL、开放能力和通知权限不能按普通应用规则推断。

## 快速路由

| 用户意图 | 切片 |
| --- | --- |
| 选择后台任务类型 | [01-overview-and-task-selection.md](./01-overview-and-task-selection.md) |
| 短时任务、配额或超时 | [02-transient-task.md](./02-transient-task.md) |
| 音频、定位、录制、传输等长时任务 | [03-continuous-task.md](./03-continuous-task.md) |
| 倒计时、日历、闹钟提醒 | [04-reminder-agent.md](./04-reminder-agent.md) |
| 条件调度和 `WorkSchedulerExtensionAbility` | [05-work-scheduler.md](./05-work-scheduler.md) |
| Native 子进程压制和能效模式 | [06-background-process-manager.md](./06-background-process-manager.md) |
| C/C++、CMake、module.json5、权限配置 | [07-native-and-configuration.md](./07-native-and-configuration.md) |
| 错误码、废弃模块、版本差异 | [08-errors-version-and-legacy.md](./08-errors-version-and-legacy.md) |

## 选择原则

- 实时且短：短时任务。
- 长时间运行且用户可感知：长时任务。
- 可延迟且由系统统一调度：延迟任务。
- 进程退出后仍需定时通知：代理提醒。
- 只是降低 Native 子进程资源占用：后台子进程管控，不替代后台任务。

