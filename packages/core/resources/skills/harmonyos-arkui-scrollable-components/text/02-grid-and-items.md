# Grid / GridItem

来源文档：历史文档快照（原文已下线，需按事实来源裁决链复核）

## Grid 定位
- `Grid` 是由行和列分割单元格的网格容器。
- 起始 API：7；元服务 API 从 API 11 起支持。
- 子组件仅支持 `GridItem` 和自定义组件。
- 自定义组件在 `Grid` 下使用时，建议以 `GridItem` 作为顶层组件，不建议直接给自定义组件设置属性和事件方法。
- 支持 `if/else`、`ForEach`、`LazyForEach`、`Repeat` 动态生成子组件，更推荐 `LazyForEach` 或 `Repeat` 优化性能。

## 索引与子组件行为
- `Grid` 子组件索引按顺序递增。
- `if/else` 仅条件成立分支参与索引计算；`ForEach/LazyForEach/Repeat` 展开所有子组件。
- `visibility` 为 `Hidden` 或 `None` 仍计算索引。
- `visibility` 为 `None` 不显示，但仍占用对应网格。
- `Grid` 子组件设置 `position` 时仍占用网格，显示在相对 `Grid` 左上角偏移位置；对应网格滑出显示范围后不显示。
- 当 Grid 子组件之间留有空隙时，会根据当前展示区域尽可能填补空隙，因此 `GridItem` 可能随网格滚动改变相对位置。
- API 21 起单个子组件宽高最大为 `16777216px`；API 20 及以前最大为 `1000000px`。

## Grid 构造与布局选项
- `Grid(scroller?: Scroller, layoutOptions?: GridLayoutOptions)`。
- `scroller` 不允许与其他滚动类组件共用。
- `GridLayoutOptions` 仅 Stage 模型，用于跨行跨列和位置查找优化。
- `regularSize` 只支持 `[1, 1]`。
- `irregularIndexes` 指定不规则大小项；未设置 `onGetIrregularSizeByIndex` 时，不规则项默认占垂直滚动的一整行或水平滚动的一整列。
- `onGetIrregularSizeByIndex(index)` 可设置不规则项占行列数；API 12 前垂直 Grid 不支持占多行，水平 Grid 不支持占多列。
- `onGetRectByIndex(index)` 返回 `[rowStart, columnStart, rowSpan, columnSpan]`；负数起点按 0，span 小于 1 按 1，小数向下取整。
- 为提高跳转和列数变化性能，即使无特殊跨行跨列节点，也可用 `Grid(this.scroller, { regularSize: [1, 1] })`。

## rowsTemplate / columnsTemplate 模式
1. 同时设置 `rowsTemplate` 和 `columnsTemplate`：
   - 只展示固定行列数的元素，其余不展示，且 `Grid` 不可滚动。
   - `layoutDirection`、`maxCount`、`minCount`、`cellLength` 不生效。
2. 仅设置其中一个：
   - 元素按设置方向排布，超出显示区域后可滚动。
   - 设置 `columnsTemplate` 时滚动方向为垂直；设置 `rowsTemplate` 时滚动方向为水平。
   - `layoutDirection`、`maxCount`、`minCount`、`cellLength` 不生效。
3. 都不设置：
   - 元素按 `layoutDirection` 排布，超出行列容纳范围的元素不显示，也不能滚动展示。
   - 仅 `layoutDirection`、`maxCount`、`minCount`、`cellLength`、`editMode`、`columnsGap`、`rowsGap` 生效。

## 模板字符串规则
- `repeat(auto-fit, track-size)`：设置最小列宽/行高，自动计算数量和实际尺寸。
- `repeat(auto-fill, track-size)`：设置固定列宽/行高，自动计算数量。
- `repeat(auto-stretch, track-size)`：设置固定列宽/行高，使用 gap 为最小间距，自动计算数量和实际间距。
- `track-size` 支持 `px`、`vp`、`%` 或有效数字，默认单位 `vp`。
- `auto-fit` 和 `auto-stretch` 只支持一个有效 `track-size`；`auto-stretch` 不支持 `%`。
- `auto-fill` 支持一个或多个有效 `track-size`。
- 设置为 `0fr` 时对应行/列为 0，不显示子组件；其他非法值按固定 1 行/列处理。
- API 22 起 `columnsTemplate` 支持 `ItemFillPolicy`，根据组件宽度断点确定列数。

## Grid 关键属性
- `cachedCount`：只在 `LazyForEach` 和带 `virtualScroll` 的 `Repeat` 中生效；负数按 1；通过状态变量单独更新不会立即触发布局更新。
- `cachedCount(count, show)`：API 14 起可控制预加载节点是否显示，配合 `clip` 或 `clipContent` 使用。
- `editMode`：进入编辑模式后可拖拽内部 `GridItem`。
- `supportAnimation`：仅支持滚动模式下大小规则 Grid 的拖拽动画；跨行跨列场景不支持。
- `edgeEffect`、`enableScrollInteraction`、`nestedScroll`、`friction` 规则与滚动组件通用能力一致。
- `alignItems(GridItemAlignment.STRETCH)`：只有可滚动 Grid 生效；仅每个 GridItem 都是一行一列且未设置高度的项会被拉伸；可能带来额外布局开销。
- `focusWrapMode`：API 20 起支持交叉轴方向键走焦换行。
- `syncLoad(false)`：API 20 起支持延后布局区域内未完成的子组件。
- `supportEmptyBranchInLazyLoading`：API 23 起支持，初次赋值后不支持更新。
- `editModeOptions`：API 23 起支持编辑模式选项。
- `enableEditMode(enabled: boolean | undefined)`：API 26.0.0 起支持；传入 `true` 进入编辑模式并允许滑动多选 `GridItem`，传入 `false` 或 `undefined` 关闭。该参数支持 `!!` 双向绑定。
- `onEditModeChange(callback)`：API 26.0.0 起支持，编辑模式变化时异步回调；回调 `true` 表示进入，`false` 表示退出，传入 `undefined` 取消回调。
- `EditModeOptions` 的聚拢动画、预览角标、默认多选样式和双指滑动多选规则统一见 `12-list-grid-edit-mode.md`。

## Grid 事件与拖拽
- `onScrollBarUpdate` 每帧布局结束触发，用于设置滚动条位置和长度，不建议做业务逻辑。
- `onReachStart` / `onReachEnd`、`onScrollFrameBegin`、`onScrollStart`、`onScrollStop`、`onDidScroll` 等按滚动组件事件处理。
- `onScroll` 从 API 12 起废弃，建议使用 `onDidScroll`。
- Grid 默认不支持拖动到边缘自动滚动；API 26.0.0 起可使用 `ForEach`、`LazyForEach`、`Repeat` 的 `onMove` 实现，要求 Grid 可滚动。

## GridItem
- 仅支持作为 `Grid` 子组件。
- 大量 `GridItem` 使用 `columnStart/columnEnd/rowStart/rowEnd` 会导致 `scrollToIndex` 遍历耗时，建议用 `GridLayoutOptions` 提高查找效率。
- `selected(value: boolean)` 支持 `$$` 双向绑定。
- `GridItem` 会根据自身属性和子组件变化决定是否重建；旧 `forceRebuild` 类能力从 API 9 起废弃。
- 起始行列和跨度场景推荐用 `GridLayoutOptions`。

## 关键场景性能补充

- 当存在大量 `GridItem`，且使用 `columnStart/columnEnd` 或 `rowStart/rowEnd` 设置不规则布局时，`scrollToIndex` 可能遍历节点查找目标位置。
- `GridLayoutOptions` 可通过计算方式定位目标索引，适合需要跨行跨列且频繁 `scrollToIndex` 的场景。
- 该优化只适用于文档定义的 `GridLayoutOptions` 能力，不应扩写为所有 Grid 布局都必须使用。

## 相邻 skill
- Grid 业务列表/信息流场景：`harmonyos-common-list-flows-skill`。
- 通用拖拽和手势：`harmonyos-arkui-common-events-attributes`。
- 渲染控制：`harmonyos-ui-rendering-control`。
- 组件复用：`harmonyos-arkui-component-reuse`。
