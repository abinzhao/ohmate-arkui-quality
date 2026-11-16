# 11 HiTraceChain 分布式调用链

## 基础类型

```ts
import { hiTraceChain } from '@kit.PerformanceAnalysisKit';
```

`HiTraceId` 包含 `chainId: bigint`、`spanId: number`、`parentSpanId: number` 与 `flags: number`。首批接口从 API 8 起支持。

`HiTraceFlag`：

- `INCLUDE_ASYNC`：同时跟踪同步和异步调用。
- `DONOT_CREATE_SPAN`：不创建分支。
- `TP_INFO`：调用 `tracepoint()` 时打印埋点 HiLog。
- `NO_BE_INFO`：调试场景下 begin/end 打印跟踪信息。
- `DISABLE_LOG`：不在 HiLog 附加 HiTraceId。
- `D2D_TP_INFO`：仅设备间埋点的调试标志；`TP_INFO` 已启用时不生效。

## 生命周期 API

- `begin(name, flags?): HiTraceId`：当前线程 TLS 中无有效 ID 时开始跟踪；若已有有效 ID，返回无效 ID。`name` 最多 63 字节，必须与 `end()` 成对。
- `end(id)`：仅传入等于当前 TLS ID 的有效 ID 才结束。
- `getId()` / `setId(id)` / `clearId()`：读取、写入、清除当前线程 TLS 的 ID。
- `createSpan(): HiTraceId`：只在当前 TLS 有有效 ID 时创建子分支，否则返回无效 ID。
- `isValid(id)` / `isFlagEnabled(id, flag)` / `enableFlag(id, flag)`：检查与变更跟踪状态。

## 通信埋点

`tracepoint(mode, type, id, msg?)` 使用 `THREAD`、`PROCESS`、`DEVICE` 标识通信范围，使用 `CS`、`CR`、`SS`、`SR`、`GENERAL` 标识节点。

文档定义 `CS` 与 `SR`、`SS` 与 `CR` 成对时，会协同 HiTraceMeter 开始/结束同步打点；不配对将导致开始/结束无法匹配。`GENERAL` 不产生 HiTraceMeter 打点。`msg` 最多 63 字节。

Promise/then 和 async/await 的自动传递、未自动传递场景及分支建立必须以文档明确支持范围为准；不要将任意异步机制推断为自动传播。
