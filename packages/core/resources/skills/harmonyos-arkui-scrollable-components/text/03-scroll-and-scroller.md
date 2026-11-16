# Scroll / Scroller

来源文档：历史文档快照（原文已下线，需按事实来源裁决链复核）

## Scroll 定位
- `Scroll` 是单子组件滚动容器，当子组件布局尺寸超过父组件尺寸时内容可滚动。
- 起始 API：7；元服务 API 从 API 11 起支持。
- 仅支持单个子组件。
- 滚动前提是主轴方向大小小于内容大小。
- `Scroll` 通用属性 `clip` 默认值为 `true`。
- 当 `Scroll` 高度超出屏幕时，可通过通用属性 `layoutWeight` 让高度适应主轴剩余空间。
- 触摸屏幕会停止当前触摸范围内所有滚动组件的滚动动画（`scrollTo`、`scrollToIndex` 触发的滚动动画除外），包括边缘回弹动画。

## 嵌套 List 注意
- `Scroll` 嵌套 `List` 时，若 `List` 不设置宽高，会默认全量加载。
- 对性能有要求时应指定 `List` 宽高，避免按需加载失效。

## Scroll 关键属性
- `scrollable(ScrollDirection)`：设置滚动方向，修改后会重置滚动偏移量。
- `ScrollDirection.FREE` 从 API 20 起支持，仅支持文档列出的部分属性、事件和 `Scroller` 接口。
- `scrollBar`：容器无法滚动时不显示；子组件大小为无穷大时滚动条不支持拖动和伴随滚动。
- `scrollBarColor` API 22 起支持 `Resource`，仅 Stage 模型。
- `scrollBarWidth` API 26.0.0 起支持 `Resource`，负数按 4vp，0 时不显示。
- `scrollSnap`：设置限位滚动；限位动画期间 `onWillScroll` 的 `ScrollSource` 为 `FLING`。
- `edgeEffect`：默认 `EdgeEffect.None`；`alwaysEnabled` 默认 true。
- `enableScrollInteraction(false)` 禁用手指/鼠标滚动，但不影响 `Scroller` 控制接口；组件无法通过鼠标按下拖动操作滚动。
- `nestedScroll`：设置嵌套滚动；当同时设置 `enablePaging` 或 `scrollSnap` 且父组件优先时，嵌套滚动不生效。
- `friction` 仅影响手动滑动的惯性滚动过程。
- `enablePaging`：划动翻页；若同时设置 `scrollSnap`，`scrollSnap` 优先生效。
- `initialOffset`：只在首次布局时生效，后续动态修改不生效。
- `zoomScale`：API 20 起支持内容缩放比例，并支持 `!!` 双向绑定。

## ScrollDirection.FREE
- `FREE` 表示自由滚动。
- 仅支持文档列出的属性、事件和 `Scroller` 接口。
- `edgeEffect` 仅支持 `Spring` 和 `None`。
- `onWillScroll` 仅支持在跟手滑动阶段重载偏移量。
- 抛滑动画过程中切换边缘模式不会打断动画。

## ScrollSnapOptions
- `snapPagination` 可为分页点数组；数组数值必须单调递增，每个值范围为 `[0, 可滑动距离]`。
- `enableSnapToStart` / `enableSnapToEnd` 仅当 `snapPagination` 为 `Array<Dimension>` 时生效，不支持单个 `Dimension`。
- 不填或非法值按无限位滚动处理。

## Scroll 事件
- `onScrollFrameBegin`：每帧滚动开始，返回值可控制实际滚动量。
- 使用 `onScrollFrameBegin` 和 `scrollBy` 实现容器嵌套滚动时，需将子滚动节点 `edgeEffect` 设置为 `EdgeEffect.None`，否则边缘回弹可能导致嵌套滚动失效。
- `onWillScroll`：滚动前触发，回调偏移为计算值，不是最终实际值；高频触发，不应执行耗时逻辑。
- `onDidScroll`：滚动时触发。
- `onReachStart` / `onReachEnd`、`onScrollStart` / `onScrollStop` 按滚动组件通用事件处理。
- `onScroll` 从 API 12 起废弃，建议使用 `onWillScroll`。
- `onScrollEdge` 的 `Edge.Center` / `Edge.Baseline` 已废弃，推荐 `onReachStart` / `onReachEnd`。
- `onScrollStop` 替代旧 `onScrollEnd`。

## Scroller 绑定规则
- `Scroller` 可绑定到 `ArcList`、`ArcScrollBar`、`List`、`Scroll`、`ScrollBar`、`Grid`、`WaterFlow`。
- 同一个 `Scroller` 不可以控制多个容器组件。
- 绑定发生在组件创建阶段；未绑定时调用部分方法不生效或抛异常。
- `aboutToAppear` 在 `build()` 前执行，内部滚动组件尚未创建，不能正常调用 `Scroller` 方法。
- `onAppear` 时组件已挂载并和 `Scroller` 绑定成功，可调用控制方法。

## Scroller 常用方法
- `scrollTo(options)`：滚动到指定偏移。
  - 动画速度大于 200vp/s 时，滚动区域内组件不响应点击。
  - `Grid` 和 `SLIDING_WINDOW` 模式 `WaterFlow` 跳转距离大于 2 倍主轴高度时会直接估算目标 item。
  - `ALWAYS_TOP_DOWN` 模式 `WaterFlow` 向后跳转会加载和布局所有经过 item，向前跳转直接跳到对应位置。
- `scrollEdge(value, options?)`：滚动到边缘；`Edge.Top/Start` 表现相同，`Edge.Bottom/End` 表现相同。
- `fling(velocity)`：按初始速度惯性滚动；速度 0 视为异常不生效，正数向顶部滚动，负数向底部滚动。
- `scrollPage`：滚动到下一页或上一页；旧 `scrollPage(direction?: Axis)` 从 API 9 起废弃。
- `currentOffset()` / `offset()`：获取滚动总偏移；`offset()` 从 API 23 起可在未绑定时返回 `undefined`。
- `scrollToIndex(...)`：仅支持 `ArcList`、`Grid`、`List`、`WaterFlow`。
  - 开启动效会对经过 item 加载和布局，目标距离远时建议先无动画跳到附近，再带动画滚到目标。
  - `ScrollAlign` 中 `START/END/AUTO` 会考虑 `contentStartOffset`、`contentEndOffset`。
- `scrollBy(...)`：支持 `ArcList`、`Scroll`、`List`、`Grid`、`WaterFlow`，距离不支持百分比。
- `isAtEnd()`：支持 `ArcList`、`Scroll`、`List`、`Grid`、`WaterFlow`。
- `getItemRect()`：支持 `List`、`Grid`、`WaterFlow`。
- `getItemIndex()`：支持 `List`、`Grid`、`WaterFlow`。
- `getContentSize()`：API 22 起支持；`ScrollDirection.FREE` 下返回缩放后的内容总大小；`ScrollDirection.None` 下为 0。
- `getFrameNode()`：API 26.0.0 起支持，绑定到滚动组件时返回对应 `FrameNode`，未绑定返回 `undefined`。

## ScrollOptions / 动画
- `ScrollAnimationOptions` 支持滚动时长、曲线和过界回弹转换。
- `ScrollOptions.canOverScroll` 从 API 20 起支持，仅当组件 `edgeEffect` 为 `EdgeEffect.Spring` 时滚动可越界停留。
- `ScrollToOptions.xOffset/yOffset` 不支持百分比；负值在无动画时按 0，带动画时默认滚到起始位置后停止，可通过动画参数触发回弹。

## 相邻 skill
- 嵌套滚动场景方案：`harmonyos-common-list-flows-skill`。
- 滚动高频回调性能排查：`harmonyos-ui-dev-debug-tuning`。
- 通用手势和事件：`harmonyos-arkui-common-events-attributes`。
