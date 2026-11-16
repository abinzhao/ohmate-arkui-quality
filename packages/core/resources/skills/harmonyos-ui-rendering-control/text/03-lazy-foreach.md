# `LazyForEach` 数据懒加载

来源：指南02第1184-3332行。

## 使用限制

- API version 7 起支持。
- 只有 `List`、`ListItemGroup`、`Grid`、`Swiper`、`WaterFlow` 支持滚动场景懒加载。
- 一个容器内只能包含一个 `LazyForEach`。
- 每次迭代必须只创建一个根组件，且根组件必须符合父容器的子组件限制。
- keyGenerator 必须为每项生成唯一且稳定的 key。
- 必须通过 `IDataSource` 和 `DataChangeListener` 更新；不能重新赋值 dataSource。

## IDataSource

实现 `totalCount()`、`getData(index)`、`registerDataChangeListener(listener)` 和 `unregisterDataChangeListener(listener)`。数据变化通过监听器通知：

- 添加：`notifyDataAdd`
- 删除：`notifyDataDelete`
- 移动：`notifyDataMove`
- 单项变化：`notifyDataChange`
- 批量刷新：`notifyDataReload`

## 性能边界

- `cachedCount` 控制预加载区域，不是越大越好；过大增加首屏、CPU 和内存开销。
- `itemGenerator`、`keyGenerator` 和 `getData` 可能高频调用，不执行同步 I/O、复杂计算或大对象序列化。
- 可与 `@Reusable`/`@ReusableV2`、缓存和动态预加载联动；组件复用细节转 `harmonyos-arkui-component-reuse`。
- 文档未定义的 key 算法、回收时机和设备行为不推断。
