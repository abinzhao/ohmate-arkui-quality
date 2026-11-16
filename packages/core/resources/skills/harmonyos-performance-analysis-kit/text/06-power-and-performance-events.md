# 06 功耗与性能事件

## CPU 高负载

系统周期性并在前后台切换等条件下统计应用 CPU 负载。原文给出默认检测阈值：

- 前台：连续 5 分钟平均负载大于 30%。
- 后台：连续 5 分钟平均负载大于 10%。
- 单线程：1 分钟平均负载大于 70%。
- 后台还定义 10/30/60 分钟的 7%/2%/1% 档位。

`CPU_USAGE_HIGH` 事件可通过 `external_log` 指向故障日志。`CpuUsageHighPolicy` 可配置阈值、线程检测周期和采样日志次数，存在 Debug/Release 不同上限，详见 `09-hiapp-event-system-events.md`。

## 启动和滑动性能

- `APP_LAUNCH`：度量用户触发启动的可感知阶段。系统结束点为启动动画完成；原文定义可通过 `reportDrawCompleted` 报告扩展结束时间，未调用或手指离开后 5 秒内未调用时扩展指标为 0。
- `SCROLL_JANK`：列表滑动最大应用或渲染帧耗时超过 50ms 时上报；采样栈只在滑动中开启，且文档明确 ARM64 架构限制与单进程每日采集上限。
- `SCROLL_ARKWEB_FLING_JANK`：ArkWeb 抛滑丢帧事件，API 23 起定义。
- `AUDIO_JANK_FRAME`：音频卡顿事件，API 21 起定义。
- `BATTERY_USAGE`：24 小时功耗器件分解统计事件。

## 约束

功耗和性能检测在模拟器不支持。事件订阅、字段和策略由 `09-hiapp-event-system-events.md` 定义；UI 卡顿根因、组件优化和 Inspector/Profiler 分析仍由 `harmonyos-ui-dev-debug-tuning` 承接。
