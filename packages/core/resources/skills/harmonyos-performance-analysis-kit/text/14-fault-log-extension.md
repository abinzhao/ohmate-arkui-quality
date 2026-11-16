# 14 FaultLogExtensionAbility 故障延迟通知

## 使用场景

HiAppEvent 订阅崩溃和冻屏事件通常需要等应用下次启动才能处理上次故障。实现 `FaultLogExtensionAbility` 后，系统服务预计会在崩溃或冻屏发生约 30 分钟后拉起该 Extension，在 `onFaultReportReady()` 中订阅并处理故障事件。

```ts
import { FaultLogExtensionAbility } from '@kit.PerformanceAnalysisKit';
```

该能力从 API 21 起支持，且仅 Stage 模型可用。

## 生命周期

- `onConnect()`：系统服务连接完成时的可选初始化回调。
- `onFaultReportReady()`：系统允许处理故障时调用；在此订阅 `APP_CRASH`、`APP_FREEZE` 等事件。
- `onDisconnect()`：断开连接时清理资源或保存尚未完成的状态。
- `context`：`FaultLogExtensionContext`，继承 `ExtensionContext`。

## 强制限制

- 被拉起后可用处理时间很短，原文建议不超过 10 秒；超时未完成的状态可在 `onDisconnect()` 保存。
- 从启动或上次拉起后首次崩溃/冻屏开始计时；在实际拉起前重复触发不会重新计时。
- Extension 自身崩溃时，系统不会再次拉起它。
- 原文定义了禁止导入的模块清单，涵盖窗口、音频、相机、WLAN、输入法、通知、振动、电话/SIM/短信、用户认证、后台任务等。不能基于普通 UIAbility 可用性推断该 Extension 可引用这些模块。

ExtensionAbility 配置结构由 `harmonyos-app-config` 核对；业务事件处理、Watcher API 与重复上报边界见 `08-hiapp-event-core.md`。
