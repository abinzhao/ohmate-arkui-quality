# API12 循环渲染、数据操作与版本增量

## 文档依据

- 主要来源：历史文档快照（原文已下线，需按事实来源裁决链复核）
- `ForEach`、`LazyForEach`、`IDataSource`、`DataChangeListener`：原文第 1994-2914 行
- `Repeat`、模板、虚拟滚动和精准懒加载：原文第 2915-3449 行
- 循环渲染与状态错误码：原文第 11632-11719 行

本切片承接循环渲染 API12 增量。滚动容器本体转 `harmonyos-arkui-scrollable-components`，组件复用和冻结策略转 `harmonyos-arkui-component-reuse`。

## ForEach

- `ForEach` 基于数组全量创建子组件，必须与允许该子组件类型的父容器配合使用。
- 空数组不创建子组件；数据源为 `undefined` 时不生效。
- `arr`、`itemGenerator` 和 `keyGenerator` 的数据类型应保持一致，避免 `any` 边界导致渲染异常或运行时崩溃。
- `itemGenerator` 和 `keyGenerator` 不应修改组件状态。
- 自定义 key 应唯一且稳定；数据项增删或重排序时，稳定 key 才能保证正确复用。
- 数量较大或首屏卡顿时，应评估 `LazyForEach` 或 `Repeat`，不要凭经验把全量 `ForEach` 当作长列表方案。

## LazyForEach 与 IDataSource

`LazyForEach` 需要开发者实现 `IDataSource`：

- `totalCount()`：返回数据总数。
- `getData(index)`：获取指定索引的数据，需自行处理索引边界。
- `registerDataChangeListener(listener)`：注册数据变化监听。
- `unregisterDataChangeListener(listener)`：注销数据变化监听。

`itemGenerator` 每次迭代必须且只能生成一个子组件；条件分支必须保证每个分支生成相同类型的子组件。`keyGenerator` 应生成唯一且稳定的 key。

### DataChangeListener

推荐使用 API11 之后的小写更新接口：

- `onDataReloaded()`
- `onDataAdd(index)`
- `onDataDelete(index)`
- `onDataChange(index)`
- `onDataMove(from, to)`
- `onDatasetChange(dataOperations)`

原文中的 `onDataAdded`、`onDataDeleted`、`onDataChanged`、`onDataMoved` 从 API8 起废弃，分别使用对应的小写接口替代。

约束：

- `onDataDelete` 调用前必须先从数据源删除对应数据。
- `onDataMove` 只适用于移动前后 key 不变的场景；key 改变时应使用删除和新增。
- `onDatasetChange` 不能与其它 `DataChangeListener` 更新接口混用。
- `onDatasetChange` 从 API12 起支持，仅 Stage 模型。
- `getData`、`itemGenerator` 和 `keyGenerator` 不应执行同步网络请求、复杂计算或大对象序列化。

### DataOperation

`DataOperation` 是 API12 起的批量数据更新联合类型，仅 Stage 模型：

`DataAddOperation`、`DataDeleteOperation`、`DataChangeOperation`、`DataMoveOperation`、`DataExchangeOperation`、`DataReloadOperation`。

关键边界：

- `ADD` 的 `index` 允许到数据源长度，`count` 必须为正整数。
- `DELETE` 的 `index` 和 `count` 必须落在数据源范围内。
- `CHANGE`、`MOVE`、`EXCHANGE` 的索引越界可能导致渲染异常。
- `RELOAD` 存在时，其余操作失效，由框架按 key 重新比对。
- 同一批操作中多个操作影响同一 index 时，只有第一个操作生效。

## Repeat

`Repeat` 从 API12 起支持，仅 Stage 模型，基于数组直接进行循环渲染：

- `.each()` 是必需属性，缺少时会触发运行时错误。
- `.key()` 为数据项生成 key，必须保证唯一性。
- `.virtualScroll()` 只加载可视区域和预加载区域。
- `.template()` 与 `.templateId()` 用于多类型列表项模板。
- `.each()`、`.key()`、`.virtualScroll()`、`.template()` 和 `.templateId()` 不支持在 `attributeModifier` 中调用。
- `RepeatItem<T>` 将 `item` 与 `index` 组合为一个状态变量，不能拆开使用。
- `RepeatArray<T>` 从 API18 起支持 `Array<T>`、`ReadonlyArray<T>` 和 `Readonly<Array<T>>`。

`VirtualScrollOptions` 的 `totalCount` 与 `onTotalCount()` 最多设置一个。总数大于当前数组长度时，需要通过 `onLazyLoading(index)` 按指定索引写入数据；该回调只能写入当前 index，不能执行其它数组操作。加载耗时场景应使用占位数据避免阻塞滚动。

## API26.0.0 增量

`LazyForEachOptions` 和 `RepeatMemOptStrategy` 从 API26.0.0 起支持，使用时必须逐项核对：

- `LazyForEachOptions` 使用时必须提供 `keyGenerator`。
- `customComponentFreezeMode` 仅对 LazyForEach 直接承载的自定义组件生效。
- `releaseStrategy` 支持 `BATCH` 和 `PROGRESSIVE`，分别对应批量释放和按帧剩余时间渐进释放。
- `memoryOptimizationStrategy` 的自动缓存优化会根据应用前后台、组件可见性和整机低内存情况释放或恢复缓存节点。
- Repeat 的自动内存优化通过 `VirtualScrollOptions.memoryOptimizationStrategy` 配置，释放和恢复缓存节点时会触发自定义组件生命周期。

这些能力的生命周期、复用池和冻结语义转 `harmonyos-arkui-component-reuse`，本切片只保留循环渲染参数和约束。

## 错误码

| 错误码 | 含义 |
| --- | --- |
| `103801` | ForEach 默认 key 生成失败，需要提供第三个参数 keyGenerator |
| `103802` | Repeat 缺少必需的 `.each()` |
| `103803` | Repeat 索引超出数据源范围 |
| `103804` | Repeat 精准懒加载中执行了非法数据操作 |
| `103805` | Repeat 默认 key 生成失败 |

不根据错误码推断未定义的 key 算法、数据恢复机制或性能收益。
