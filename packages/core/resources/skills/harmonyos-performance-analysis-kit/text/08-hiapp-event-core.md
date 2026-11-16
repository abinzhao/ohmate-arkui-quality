# 08 HiAppEvent：应用事件、订阅与处理器

## 基础模型

```ts
import { hiAppEvent } from '@kit.PerformanceAnalysisKit';
```

HiAppEvent 首批接口从 API 9 起支持。它统一表示系统事件和应用事件：系统事件字段由系统定义；应用事件由开发者通过 `write()` 写入。应用事件类型为 `FAULT`、`STATISTIC`、`SECURITY`、`BEHAVIOR`。

## 写入与数据约束

`write(info, callback)` 和 `write(info): Promise<void>` 写入开发者定义的 `AppEventInfo`，不建议使用系统事件常量作为应用事件名称。

- domain：字母开头、只含字母数字下划线、不以下划线结尾，长度 1-32。
- name：首字符为字母或 `$`，中间可含字母数字下划线，末字符为字母或数字，长度 1-48。
- params：最多 32 项；参数名长度最多 32；字符串最多 8 KiB；数组元素类型必须一致且最多 100 项；number 必须在安全整数范围内。
- `write()` 和 `addWatcher()` 都有 I/O 开销。若在子线程调用，线程必须在完整使用周期内保持存活。

## Watcher 与事件包

- `addWatcher(watcher): AppEventPackageHolder`：同名 Watcher 后注册覆盖前注册。
- `removeWatcher(watcher)`：注销订阅；不建议在 Watcher 回调内执行。
- Watcher 可用 `triggerCondition` + `onTrigger`，直接通过 holder 的 `takeNext()` 拉取，或 `onReceive` 实时接收。
- `TriggerCondition` 的 `row`、`size`、`timeOut` 为正整数条件；`timeOut` 单位为 30 秒。
- `AppEventPackageHolder.setSize()` 设置字节阈值；`setRow()` 设置条数且优先级更高；`takeNext()` 取完后返回 `null`。

崩溃和冻屏日志典型情况下约 30 秒完成、极端约 2 分钟。主动拉取此类事件时，应按文档在进程启动后延迟重试，而非假设事件立即可用。

## 配置、处理器与用户字段

- `configure({ disable, maxStorage })`：打点默认启用、默认配额为 `10MB`；超配额时下次打点从旧到新清理文件。配额字符串必须数字开头，单位可为 `b/k/kb/m/mb/g/gb/t/tb`。
- `setEventParam()`：为应用事件或文档列出的部分系统事件追加自定义参数；最多 64 项，单值最多 1024 字符。
- `addProcessor()` 为同步且耗时；优先按文档使用异步 `addProcessorFromConfig()` 或在适当子线程调用。`removeProcessor(id)` 用返回 ID 解除。
- `setUserId`/`getUserId`、`setUserProperty`/`getUserProperty` 可供 Processor 关联使用；不能据此记录不必要个人数据。空字符串或 `null` 值会清除相应字段。
- `clearData()` 会清除本地打点数据，属于有副作用的数据清理操作。

系统事件常量、策略和事件字段转 `09-hiapp-event-system-events.md`。
