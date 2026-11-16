# LazyVGridLayout / LazyVWaterFlowLayout

来源文档：历史文档快照（原文已下线，需按事实来源裁决链复核）

## LazyVGridLayout
- 用于实现支持懒加载的垂直网格布局。
- 起始 API：19；仅 Stage 模型。
- API 26.0.0 之前，父组件支持 `WaterFlow`、`FlowItem`，也支持用自定义组件或 `NodeContainer` 封装后应用在 `WaterFlow` 或 `FlowItem` 中。
- API 26.0.0 起，父组件新增支持 `List`、`Scroll`，也支持用自定义组件或 `NodeContainer` 封装后应用在 `List` 或 `Scroll` 中。

## LazyVGridLayout 尺寸限制
- 高度默认自适应内容。
- 不建议设置会固定或约束垂直方向尺寸的属性，否则会导致显示异常或无法正常滚动。
- 不建议设置的属性包括：`height`、`size.height`、`constraintSize.minHeight/maxHeight`、`aspectRatio`、`layoutWeight`、`height` 取 `LayoutPolicy` 的场景。
- 父组件设置主轴方向尺寸时，按父组件可视区域懒加载。
- 父组件未设置主轴方向尺寸时，会被内容撑开，导致所有子组件被加载布局。

## LazyVGridLayout 懒加载条件
- 在 `WaterFlow` 下，仅在单列模式或分段布局中的单列分段，并且布局方向为 `FlexDirection.Column` 时支持懒加载。
- 在 `WaterFlow` 多列模式或横向布局（`FlexDirection.Row` / `RowReverse`）下不支持懒加载。
- 在 `FlexDirection.ColumnReverse` 的 `WaterFlow` 下使用会导致显示异常。
- 在 `List` 下，要求 `listDirection` 为 `Axis.Vertical`；非竖直方向会导致应用崩溃。
- `List` 设置 `lanes`、`chainAnimation`、`scrollSnapAlign` 任意一个或多个时，懒加载失效。
- 在 `Scroll` 下，要求 `scrollable` 为 `ScrollDirection.Vertical`；非竖直方向会导致应用崩溃。
- 懒加载生效时，只加载父组件显示区域内子组件，并在帧间空闲预加载显示区域上方和下方各半屏内容。

## LazyVGridLayout API
- `LazyVGridLayout()`。
- `columnsTemplate(value: string)`：默认 1 列。
  - 支持 `'1fr 1fr 2fr'`、`repeat(auto-fit, track-size)`、`repeat(auto-fill, track-size)`、`repeat(auto-stretch, track-size)`。
  - `track-size` 支持 `px`、`vp`、`%` 或有效数字，默认 `vp`。
  - `auto-fit` 和 `auto-stretch` 只支持一个有效列宽；`auto-stretch` 不支持 `%`。
  - `auto-fill` 支持一个或多个有效列宽。
  - `'0fr'` 列宽为 0，不显示子组件；其他非法值显示为固定 1 列。
- `columnsGap(LengthMetrics)`、`rowsGap(LengthMetrics)`：负值按默认值。
- `onVisibleIndexesChange(callback)` 从 API 26.0.0 起支持，仅 Stage 模型；传 `undefined` 取消监听。

## LazyVWaterFlowLayout
- 用于实现支持懒加载的垂直瀑布流布局。
- 起始 API：26.0.0；仅 Stage 模型。
- 父组件仅限 `List`、`Scroll`、`WaterFlow` 或 `FlowItem`，也支持用自定义组件或 `NodeContainer` 封装后应用在这些组件中。
- 此处“父组件”指最靠近当前组件的上层滚动组件。

## LazyVWaterFlowLayout 尺寸限制
- 高度默认自适应内容。
- 不建议设置会固定或约束垂直方向尺寸的属性，否则会导致显示异常或无法正常滚动。
- 涉及属性同 `LazyVGridLayout`：`height`、`size.height`、`constraintSize.minHeight/maxHeight`、`aspectRatio`、`layoutWeight`、`height` 取 `LayoutPolicy`。
- 父组件设置主轴方向尺寸时按父组件可视区域懒加载；未设置时会被内容撑开并加载布局所有子组件。

## LazyVWaterFlowLayout 懒加载条件
- 在 `List` 下，要求 `listDirection` 为 `Axis.Vertical`；非竖直方向会导致应用崩溃。
- 在 `Scroll` 下，要求 `scrollable` 为 `ScrollDirection.Vertical`；非竖直方向会导致应用崩溃。
- 在 `WaterFlow` 下，仅在单列模式或分段布局中的单列分段，并且布局方向为 `FlexDirection.Column` 时支持懒加载。
- `WaterFlow` 多列模式、`FlexDirection.Row` / `RowReverse` 下不支持懒加载。
- `FlexDirection.ColumnReverse` 的 `WaterFlow` 下使用会导致显示异常。
- 懒加载生效时，只加载可视区域内子组件，并在帧间空闲预加载可视区域上方和下方各半屏内容。

## LazyVWaterFlowLayout API
- `LazyVWaterFlowLayout()`。
- `columnsTemplate(value: string | ItemFillPolicy | undefined)`：
  - `undefined` 恢复默认 1 列。
  - string 支持 `1fr` 和 `repeat(auto-fill, track-size)` 等形式。
  - `ItemFillPolicy` 根据组件宽度断点确定列数。
- `columnsGap(LengthMetrics | undefined)`、`rowsGap(LengthMetrics | undefined)`：
  - `undefined` 恢复默认 0vp。
  - 小于 0 按默认值。
- `onVisibleIndexesChange(callback | undefined)`：当前显示起始或终止位置子组件变化时触发，初始化时触发一次。

## 相邻 skill
- `LazyForEach` / `Repeat` 数据源和虚拟滚动语义：`harmonyos-ui-rendering-control`。
- `NodeContainer` 封装：`harmonyos-custom-ability`。
- 组件复用：`harmonyos-arkui-component-reuse`。
- WaterFlow 场景玩法：`harmonyos-waterflow-operations-skill`。
