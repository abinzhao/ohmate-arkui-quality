# 13 HiDebug 调试信息与采集

## 定位

```ts
import { hidebug } from '@kit.PerformanceAnalysisKit';
```

HiDebug 提供 Native/虚拟机内存、CPU、trace、profiling 和堆快照能力。原文明确这类接口通常耗时且有性能影响，建议仅在调试、调优阶段使用；不能将其默认置入正式版本高频路径。

## 内存和 CPU

| 类别 | 接口示例 | 重要限制 |
| --- | --- | --- |
| Native 堆 | `getNativeHeapSize`、`getNativeHeapAllocatedSize`、`getNativeHeapFreeSize` | 返回 `bigint` 字节数 |
| 进程内存 | `getPss`、`getVss`、`getSharedDirty`、`getPrivateDirty`、`getRssInfo` | 读取 proc 信息的接口可能耗时，不建议主线程调用 |
| CPU | `getCpuUsage`、`getSystemCpuUsage`、`getAppThreadCpuUsage` | 跨进程调用可能耗时，不建议主线程调用 |
| VM | `getVMRuntimeStat(s)`、`getAppVMMemoryInfo`、`getAppVMObjectUsedSize` | 具体返回模型按 API 条目核对 |

原文还定义应用 Native 内存信息、系统内存信息、显存信息、GC 统计、资源限制、原始堆裁剪、应用 trace/JS CPU profiling、GWP-ASan 灰度等接口。使用具体接口时必须核对对应起始版本、设备、Stage/元服务及错误码。

## 重型采集

- `startJsCpuProfiling(filename)` / `stopJsCpuProfiling()` 必须成对，文件名最长 128。
- `dumpJsHeapData(filename[, needClean])` 是同步且非常耗时；原文不建议在上架版本调用，以免导致冻屏。带 `needClean` 的重载从 API 24 起、仅 Stage 模型。
- 旧 `startProfiling` / `stopProfiling` 从 API 9 起废弃，使用 JS CPU profiling 替代。
- `startAppTraceCapture` / `stopAppTraceCapture`、`requestTrace` 等采集受配额、目录、存储和当前进程状态影响，错误码见 `17-errors-deprecated-and-glossary.md`。
- `getServiceDump` 需要 `ohos.permission.DUMP`，且仅系统应用可申请。

HiDebug 不定义 ArkTS Runtime GC 的运行模型；该部分转 `arkts-runtime-memory-skill`。
