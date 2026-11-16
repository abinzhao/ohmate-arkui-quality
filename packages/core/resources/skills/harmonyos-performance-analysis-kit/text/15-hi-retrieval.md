# 15 HiRetrieval 应用灰度采集

## 能力与范围

```ts
import { hiRetrieval } from '@kit.PerformanceAnalysisKit';
```

HiRetrieval 从 API 26.0.0 起提供端侧灰度故障采集。云端圈选少量设备后，端侧可针对 RSS 内存泄漏、ArkTS OOM、FD 泄漏和 GPU 内存泄漏采集故障日志。它是运维态精准采集能力，不是通用日志上报 SDK。

支持 Phone、PC/2in1、Tablet、Wearable；原文未列出 TV。多实例应用不支持调用 `init()`。

## API 顺序

1. `init(): void`：初始化。多实例调用会抛出 `36000002`。
2. `participate(config: HiRetrievalConfig): void`：声明该设备可参与灰度；重复调用更新配置。
3. `run(): void`：已参与且未退出时开始工作，否则无效果。
4. `quit(): void`：退出后不能再被云端圈选。
5. `isParticipant(): boolean`、`getLastParticipationTimestamp(): number`、`getCurrentConfig(): HiRetrievalConfig`：查询状态。

除 `init()` 的多实例错误外，`participate`、`quit`、`run` 在未初始化时会报 `36000001`。

## 配置与隐私

`HiRetrievalConfig` 包含 `userType`、`deviceType`、`deviceModel`。三者均由开发者定义，单项最多 128 字符，作为云端算法圈选输入。不得用这些字段承载超出故障定位需要的个人数据。

HiRetrieval 使用名为 `HiRetrievalWatcher` 的 HiAppEvent Watcher；自定义功能不得以该名称订阅，以免冲突。云端任务创建、圈选算法、上传协议、用户授权流程和服务端数据操作未由文档定义，当前 Skill 不实现。
