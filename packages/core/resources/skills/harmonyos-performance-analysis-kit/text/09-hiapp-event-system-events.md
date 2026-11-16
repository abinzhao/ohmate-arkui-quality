# 09 HiAppEvent：系统事件与策略

## 系统事件

系统领域为 `hiAppEvent.domain.OS`。原文定义的事件常量如下：

| 事件 | 起始版本 |
| --- | --- |
| `APP_CRASH`、`APP_FREEZE` | API 11 |
| `APP_LAUNCH`、`SCROLL_JANK`、`CPU_USAGE_HIGH`、`BATTERY_USAGE`、`RESOURCE_OVERLIMIT`、`ADDRESS_SANITIZER`、`MAIN_THREAD_JANK` | API 12 |
| `APP_KILLED` | API 20 |
| `APP_HICOLLIE`、`AUDIO_JANK_FRAME` | API 21 |
| `SCROLL_ARKWEB_FLING_JANK` | API 23 |
| `appFreezeWarning` | API 26.0.0，且仅 Stage 模型 |

事件的故障含义、日志来源和模拟器限制见 `02` 至 `06` 切片。系统事件 `params` 字段只按每个事件的文档规格解读，不得套用应用事件自定义字段。

## EventPolicy

`configEventPolicy(policy): Promise<void>` 从 API 22 起支持；API 26.0.0 时 `setEventConfig()` 的既有设置已被该接口覆盖，原文推荐优先使用 `configEventPolicy`。

- `mainThreadJankPolicy`：API 22，包含 `logType`、`ignoreStartupTime`、`sampleInterval`、`sampleCount`、`reportTimesPerApp`、`autoStopSampling`。采样参数须满足原文的 2.5 秒计算上限。
- `cpuUsageHighPolicy`：API 22，包含前台、后台、线程负载阈值、线程检测周期和日志采集次数。该策略会持久化，后续未设置字段沿用上次系统取值。
- `appCrashPolicy`、`appFreezePolicy`、`resourceOverlimitPolicy`、`addressSanitizerPolicy`：API 24。页面切换日志开关按当前应用生命周期生效；重启后需重新设置。

`appCrashPolicy` 的 API 26.0.0 增量包括扩展 PC/LR 打印、日志截断、精简 VMA 输出和 `collectMinidump`。`collectMinidump` 是持久化配置，Native Crash 的 `.dmp` 文件会跟随 `APP_CRASH` 的 `external_log` 返回。

`resourceOverlimitPolicy.jsHeapLogtype` 的可接受值仅为 `event` 或 `event_rawheap`；后者可能因性能问题导致的冻屏而无法保证生成成功。

## 错误码原则

HiAppEvent 特有错误码集中在 `17-errors-deprecated-and-glossary.md`。当返回 `11100001` 时，检查 `ConfigOption.disable`；不要用重试掩盖名称、长度、数量或配额校验失败。
