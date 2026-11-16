# API12/API26.0.0 LazyForEach 与 Repeat 复用边界

## 文档依据

- 主要来源：历史文档快照（原文已下线，需按事实来源裁决链复核）
- LazyForEach API26.0.0 配置：原文第 2143-2839 行
- Repeat API26.0.0 内存优化：原文第 3125-3391 行
- 自定义节点复用错误码：原文第 11401-11611 行

## LazyForEachOptions

`LazyForEachOptions` 从 API26.0.0 起支持，仅 Stage 模型：

- 使用该配置时必须同时提供稳定的 `keyGenerator`，否则编译失败。
- `customComponentFreezeMode` 只对 LazyForEach 直接承载的自定义组件生效。
- `releaseStrategy` 支持 `BATCH` 和 `PROGRESSIVE`。
- `memoryOptimizationStrategy` 在创建 LazyForEach 时设定，不支持动态修改。
- 未传入配置时，冻结模式默认为 `AUTO`，资源释放策略默认为 `BATCH`，内存优化策略默认为 `DEFAULT`。

冻结语义：

- 自定义组件离开可视区域时可以暂停状态变量更新等处理逻辑。
- 组件重新进入可视区域时恢复正常处理。
- 该配置不等同于通用组件复用，也不适用于 LazyForEach 的所有子组件形态。

资源释放语义：

- `BATCH` 在当前帧释放所有待释放节点，可能产生较大的单帧释放开销。
- `PROGRESSIVE` 根据当前帧剩余时间逐步释放，可能延迟节点回收并降低复用率，同时增加缓存持有时间。

## Repeat 内存优化

`RepeatMemOptStrategy.ENABLE_AUTO_CACHE_OPTIMIZATION` 从 API26.0.0 起支持，配置于 `VirtualScrollOptions`：

- 应用退后台、Repeat 所在组件不可见或整机低内存时，释放缓存池节点。
- 应用恢复前台、组件重新可见或发生滑动时，恢复缓存池节点。
- 释放和恢复节点时会触发自定义组件生命周期。

本切片不推断具体内存阈值之外的设备行为；详细数组、模板、精准懒加载规则由 `harmonyos-ui-rendering-control` 承接。

## BuilderNode 边界

API12 错误码 `100029` 表示 BuilderNode 中的状态管理 V2 暂不支持组件复用；原文同时注明 API26.0.0 起 BuilderNode 中的自定义组件支持 V2 组件复用。

因此：

- 不能把 API12 的错误描述直接推广到所有 API 版本。
- BuilderNode 节点创建、更新、销毁和挂载转 `harmonyos-custom-ability`。
- 本切片只解释复用和内存优化版本边界。

## 使用限制

- 复用配置不能替代稳定 key。
- 不根据文档外推缓存淘汰算法、设备内存阈值或性能收益。
- 复用生命周期回调不得执行文档未定义的耗时操作。
- 新增组件仍必须遵循状态管理 V2；V1 复用示例只用于迁移。
