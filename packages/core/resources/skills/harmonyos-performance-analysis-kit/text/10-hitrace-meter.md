# 10 HiTraceMeter 性能打点

## 导入与总约束

```ts
import { hiTraceMeter } from '@kit.PerformanceAnalysisKit';
```

HiTraceMeter 用于同步时间片、异步时间片和整数值 trace。用户态 trace 使用 `|` 分隔，因此传入的字符串不得包含该字符；单条 trace 总长最多 512 字符，原文建议 `name`、`customCategory`、`customArgs` 总长度不超过 420 字符。

API 19 起应优先使用分级接口；旧 `startTrace`、`finishTrace`、`traceByValue(name, count)` 后续将逐步废弃且固定为 `COMMERCIAL` 级别。

## API 19 及以上接口

| 场景 | 开始/写入 | 结束/状态 |
| --- | --- | --- |
| 异步任务 | `startAsyncTrace(level, name, taskId, customCategory, customArgs?)` | `finishAsyncTrace(level, name, taskId)` |
| 同步代码块 | `startSyncTrace(level, name, customArgs?)` | `finishSyncTrace(level)` |
| 整数值 | `traceByValue(level, name, count)` | 无 |
| 捕获状态 | `isTraceEnabled()` | 返回 `boolean` |
| 监听状态 | `registerTraceListener(callback)` | `unregisterTraceListener(index)` |

异步开始和结束的 `level`、`name`、`taskId` 必须一致；并发的同名任务必须使用不同 `taskId`。同步 trace 可以嵌套，但结束顺序必须与开始顺序匹配。

`HiTraceOutputLevel` 为 `DEBUG`、`INFO`、`CRITICAL`、`COMMERCIAL`。log 版本阈值为 `INFO`，nolog 版本阈值为 `COMMERCIAL`。`registerTraceListener` 从 API 22 起支持，单进程最多注册 10 个回调；回调或注册/注销含耗时操作可能阻塞，不应在主线程进行。

## 采集与协同

应用 trace 打点只在 trace 捕获开启时有效。原文示例使用 `hitrace --trace_begin app`、`--trace_dump`、`--trace_finish` 进行采集；工具命令的当前可用参数仍须由 `harmonyos-deveco-cli` 和本机帮助核对。

跨线程、跨进程或跨设备关联时使用 `hiTraceChain`，见 `11-hitrace-chain.md`。UI 卡顿的采样、Profiler 和视觉证据由 `harmonyos-ui-dev-debug-tuning` 负责。
