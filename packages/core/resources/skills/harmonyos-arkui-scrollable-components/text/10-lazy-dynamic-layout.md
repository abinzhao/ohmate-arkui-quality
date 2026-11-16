# 懒加载布局与 `LazyDynamicLayout`

来源：历史文档快照（原文已下线，需按事实来源裁决链复核）。

## 预置懒加载布局

| 组件 | 起始版本 | 典型布局 |
| --- | --- | --- |
| `LazyVGridLayout` | API version 19 | 垂直网格 |
| `LazyColumnLayout` | API version 26.0.0 | 垂直线性列表 |
| `LazyVWaterFlowLayout` | API version 26.0.0 | 垂直瀑布流 |

三者都应与可滚动父组件配合。API 26.0.0 起，三种布局支持文档定义的 `header`、`footer`、`sticky` 和 `onVisibleIndexesChange` 能力，但具体组件支持矩阵以当前官方 API 为准。

## 父容器方向限制

- 在 `List` 下，父组件必须是竖直方向；非竖直方向会导致应用崩溃。设置 `lanes`、`chainAnimation` 或 `scrollSnapAlign` 时，懒加载可能失效。
- 在 `Scroll` 下，父组件必须是竖直方向；非竖直方向会导致应用崩溃。
- 在 `WaterFlow` 下，懒加载主要在单列、竖直布局生效；多列、横向或 `ColumnReverse` 存在失效、显示异常或崩溃边界。
- 父容器未设置主轴尺寸时，布局可能被内容撑开并导致全量加载。

## `LazyDynamicLayout`

- API version 26.0.0 起支持。
- 是支持懒加载的动态布局容器，通过自定义 `LazyLayoutAlgorithm` 实现未被预置布局覆盖的布局模式。
- 需要配合 `List`、`Scroll`、`WaterFlow`、`FlowItem` 或 `LazyColumnLayout` 使用，也可按文档使用自定义组件或 `NodeContainer` 封装。
- 父滚动容器方向必须与 `LazyCustomLayoutAlgorithm.axis` 一致，否则可能导致应用崩溃。
- `onMeasure` 中读取子组件数量和布局约束、测量子组件并设置容器尺寸；`onLayout` 中遍历可视区域子组件并设置位置。
- `setMeasuredSize`、子节点 `measure`/`layout` 的优先级和 `ignoreLayoutSafeArea` 关系必须按文档执行。
- `onVisibleIndexesChange` 用于监听可视区域子组件索引变化，首次布局完成时也可能触发。
- `setAdjustedOffset` 可按文档调整父滚动位置，使锚点子组件保持相对可视位置。

## 相邻边界

- 普通 `DynamicLayout` 和预置布局算法转 `harmonyos-arkui-layout-containers`。
- `FrameNode`、`NodeContainer` 和自定义节点树转 `harmonyos-custom-ability`。
- `LazyForEach`、`Repeat` 数据源和渲染语义转 `harmonyos-ui-rendering-control`。
- WaterFlow 分组、吸顶、删除和播放控制转 `harmonyos-waterflow-operations-skill`。

文档未定义的自定义布局算法、父容器组合、错误恢复和性能阈值不实现。
