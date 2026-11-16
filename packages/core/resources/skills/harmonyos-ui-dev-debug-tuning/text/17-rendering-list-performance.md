# 17 渲染与列表性能

来源：`docs/关键场景示例.md` L1-L4464、L6326-L6446

## 组件嵌套与布局

- 当自定义组件不涉及状态变量和自定义生命周期时，可优先使用 `@Builder` 替代自定义组件，以减少自定义组件节点与生命周期开销。
- 给自定义组件直接加属性可能额外产生 `__Common__` 节点；少量属性可内移到组件内部，属性较多时可使用 `AttributeModifier` 动态设置系统组件属性。
- 简单单行/单列布局优先使用 `Row` / `Column`；需要折行、二维网格等场景再使用 `Flex` / `Grid`。
- 文本浮层、按压遮罩、颜色叠加等场景优先评估组件属性或系统 API，减少无用 `Stack` / `Column` / `Row` 嵌套。

路由：布局组件事实转 `harmonyos-arkui-layout-containers`；`AttributeModifier` 和组件封装转 `harmonyos-arkui-component-encapsulation`。

## ForEach / LazyForEach

- 数据量少且全量加载不是性能瓶颈时，`ForEach` 代码更简单；长列表、大数据量、网格、瀑布流等优先使用 `LazyForEach` 按需加载。
- `LazyForEach` 的 `keyGenerator` 必须唯一且稳定；复杂业务中不推荐用 `JSON.stringify` 作为键值生成方式。
- `itemGenerator`、`keyGenerator`、`IDataSource.getData` 会在滑动场景中频繁调用，应避免耗时计算、同步 I/O 或复杂序列化。
- 快速滑动出现白块时，优先结合 `cachedCount`、动态预加载和组件复用排查。

路由：渲染语法与数据源机制转 `harmonyos-ui-rendering-control`；滚动容器属性转 `harmonyos-arkui-scrollable-components`。

## cachedCount 与动态预加载

- `cachedCount` 只在懒加载场景中有意义；过小可能导致滑动白块，过大可能增加首屏加载时长、CPU 与内存开销。
- 文档示例中建议以一屏可显示数量 `n` 的约 `n/2` 作为起点，再按网络速度、图片/视频资源大小和内存占用调整。
- 弱网、大量在线图片或快速滑动场景，可使用 `IDataSourcePrefetching` 与 `BasicPrefetcher` 进行动态预加载。
- 示例数据只代表特定程序，不可把固定 `cachedCount` 数值作为通用结论。

## 组件复用

- 长列表、Grid、WaterFlow、Swiper 中结构相同的自定义组件频繁创建/销毁时，应使用 `@Reusable` 和 `reuseId`。
- `aboutToReuse` 属于高频回调，不应执行耗时操作；只做必要状态更新和数据绑定。
- 布局结构可能不同的分支应使用不同 `reuseId` 隔离缓存池，避免复用后删除/重建抵消收益。

路由：完整复用规则转 `harmonyos-arkui-component-reuse`。

## Grid / WaterFlow / Swiper / Tabs

- `Grid` 大量 `GridItem` 使用 `columnStart/columnEnd` 或 `rowStart/rowEnd` 后再调用 `scrollToIndex`，可能触发遍历查找；可使用 `GridLayoutOptions` 提升位置查找效率。
- WaterFlow 属于长列表加载场景；优先使用 `LazyForEach`、缓存数据、`@Reusable`、固定宽高或提前计算卡片高度。
- Swiper 大量页面使用 `LazyForEach`，一屏显示一个子组件的连续滑动场景中，`cachedCount` 可从 1 或 2 起评估；抛滑阶段可在 `onAnimationStart` 提前加载后续资源。
- Tabs 切换动画 `animationDuration` 过长会增加完成时延；未设置 `BottomTabBarStyle` 时默认动画时长为 300ms，应按业务场景适当控制。

## 不实现内容

- 不新增文档未定义的虚拟化算法、缓存淘汰算法、列表阈值或固定性能预算。
- 不把示例中的测试数值推广到所有设备；实际项目需用 Profiler / Trace 复测。
