# Repeat 高级能力

来源：指南02第3695-4912行。

## 精准懒加载

- API version 19 起支持。
- 通过 `.virtualScroll({ totalCount, onTotalCount, onLazyLoading })` 提供预期总数和按索引加载数据。
- 异步加载可先写入占位数据，再在数据到达后更新。
- 无限懒加载需提供首屏数据，建议父容器 `cachedCount > 0`；与 Swiper loop 同时使用可能持续触发加载。
- `totalCount` 大于已加载数组长度时，应在接近末尾前补齐数据并处理网络延迟。

## 拖拽排序与前插保持

- API version 19 起，List 下的 Repeat 可通过 `.onMove` 实现拖拽排序；离手前不得修改数据源，移动后必须保持 key 不变。
- API version 20 起，父容器为 List 且 `maintainVisibleContentPosition(true)` 时，显示区域之前插入/删除数据可保持位置。

## 动画与 Builder

- API version 24 起，List 下 Repeat 显示区域内子组件可通过 `animateTo` 配置过渡动画。
- 其他父容器、显示区域外子组件的动画行为未定义。
- Repeat 与 Builder 混用时，推荐整体传递 `RepeatItem`；仅传递 item/index 值不会触发 Builder 内 UI 刷新。
- API version 20 起，可按文档使用 `UIUtils.makeBinding`、`Binding` 和 `MutableBinding`。

## 其他边界

- API version 18 前，Repeat 子组件的 `expandSafeArea` 扩展行为不生效；API version 18 起可正常扩展。
- 被 `Object.seal` 或 `Object.freeze` 的数组可能导致 Repeat 功能部分失效。
