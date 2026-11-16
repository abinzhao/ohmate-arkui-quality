# 16 jsLeakWatcher ArkTS 泄漏检测

## 适用范围

```ts
import { jsLeakWatcher } from '@kit.PerformanceAnalysisKit';
```

jsLeakWatcher 用于开发和测试阶段发现 ArkTS 对象泄漏。首批接口从 API 12 起支持，开启后有性能开销，不应用作正式版本的高频监控机制。

## 传统四步流程

1. `enable(isEnable)`：开启或关闭。
2. `watch(obj, msg)`：注册非 `null` 的 ArkTS 对象；不接受 `undefined` 或基本类型。
3. `check(): string`：触发 GC 后返回未回收对象的 JSON 列表；失败返回空字符串。
4. `dump(filePath): Array<string>`：导出 `.jsleaklist` 和 `.heapsnapshot`；API 24 起，一个进程生命周期只保留最新快照。

## 一体化接口

`enableLeakWatcher(isEnabled, configs, callback)` 从 API 20 起支持，`configs` 为 `XComponent`、`NodeContainer`、`Window`、`CustomComponent`、`Ability` 的字符串数组；空数组表示监测全部。

API 24 起可传 `LeakWatcherConfig`：

- `monitorObjectTypes`：按 `MonitorObjectType` 位标识筛选。
- `objectUniqueIDs`：仅作用于自定义组件；优先级高于白名单。
- `checkInterval`：至少 90000ms，默认 90000ms；原文建议增大间隔以减少卡顿。
- `fgLeakCountThreshold`、`bgLeakCountThreshold`：前后台 dump 阈值，默认分别为 5 和 1。
- `maxStoredHeapDumps`：范围 `(0, 10]`，超出时删除最早文件。
- `dumpHeapWaitTimeMs`：GC 后延迟 dump，默认 5 秒。
- `exclusionList`：只影响 Window、CustomComponent、Ability；混淆场景无法过滤，仅开发态生效。

回调数组索引 0 为 `.jsleaklist`，索引 1 为 `.rawheap`。错误码 `10801001`、`10801002`、`10801003` 分别对应无效 enable 参数、配置和回调，详见 `17-errors-deprecated-and-glossary.md`。
