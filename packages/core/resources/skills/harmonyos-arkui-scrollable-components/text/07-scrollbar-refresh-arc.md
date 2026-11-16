# ScrollBar / Refresh / ArcList / ArcScrollBar

来源文档：历史文档快照（原文已下线，需按事实来源裁决链复核）

## ScrollBar
- `ScrollBar` 是滚动条组件，用于配合 `ArcList`、`List`、`Grid`、`Scroll`、`WaterFlow` 等可滚动组件。
- 起始 API：8；元服务 API 从 API 11 起支持。
- 可包含单个子组件；API 12 起没有子节点时支持显示默认样式滚动条。
- 主轴方向不设置大小时，采用父组件布局约束中的 `maxSize`；如果父组件存在可滚动组件，建议设置主轴方向大小，否则可能为无穷大。
- `ScrollBar` 与可滚动组件通过 `Scroller` 绑定，且只有方向相同时才能联动；仅支持一对一绑定。
- `ScrollBar` 显隐通过 `BarState` 调整内部 `opacity`，因此对 `ScrollBar` 设置 `opacity` 不生效。

## ScrollBar 关键 API
- `ScrollBar(value: ScrollBarOptions)`。
- `ScrollBarOptions.scroller`：可滚动组件控制器。
- `ScrollBarOptions.direction`：默认 `ScrollBarDirection.Vertical`。
- `ScrollBarOptions.state`：默认 `BarState.Auto`。
- `enableNestedScroll` 从 API 14 起支持，Stage 模型。
  - 开启后滚动条偏移先发送给绑定的内层滚动组件，再按嵌套滚动优先级传给外层父滚动组件。
  - `WaterFlowLayoutMode.SLIDING_WINDOW` 时不支持嵌套滚动。
  - `NestedScrollMode.PARALLEL` 时父子组件同时滚动，需要在 `onScrollFrameBegin` 中自行设置滚动顺序。
- `scrollBarColor(ColorMetrics)` 从 API 20 起支持，仅滚动条不放置子组件时生效。

## Refresh
- `Refresh` 是可下拉刷新并显示刷新动效的容器组件。
- 起始 API：8；元服务 API 从 API 11 起支持。
- 从 API 12 起支持与垂直滚动的 `Swiper` 和 `Web` 联动；当 `Swiper.loop=true` 时无法与 `Swiper` 联动。
- 支持单个子组件；API 11 起子组件会跟随手势下拉而下移。
- 组件无法通过鼠标按下拖动操作进行下拉刷新。
- `Refresh` 是标准刷新容器；系统预置 `SwipeRefresher` 是加载提示组件，归 `harmonyos-system-preset-components`。

## RefreshOptions
- `refreshing`：是否处于刷新中，支持 `$$` 双向绑定。
- `offset`：从 API 11 起废弃，无替代；范围 `[0vp, 64vp]`，不支持百分比/负数。
- `friction`：从 API 11 起废弃，建议使用 `pullDownRatio`。
- `builder`：自定义刷新区域；API 12 起建议用 `refreshingContent` 替代，以避免刷新中自定义组件销毁重建导致动画中断。
- `refreshingContent`：API 12 起支持 `ComponentContent`，与 `builder` 同时设置时 `builder` 不生效。
- `promptText`：使用 `builder` 或 `refreshingContent` 时不显示；最大字体缩放倍数为 2。
- 未设置 `builder` 或 `refreshingContent` 时，通过更新子组件 `translate` 实现下拉位移，不触发子组件 `onAreaChange`。
- 设置 `builder` 或 `refreshingContent` 时，通过更新子组件相对 `Refresh` 的位置实现下拉位移，可触发 `onAreaChange`；子组件设置 `position` 可能导致不跟手。

## Refresh 属性与事件
- `refreshOffset`：触发刷新的下拉偏移，小于该值离手不触发；API 26.0.0 起支持 `Resource`。
- `pullToRefresh`：是否能触发刷新。
- `pullUpToCancelRefresh`：API 23 起支持上划取消刷新；`undefined` 时上划取消刷新。
- `pullDownRatio`：API 12 起替代旧 `friction`；有效值 0-1，未设置/undefined 使用动态系数。
- `maxPullDownDistance`：API 20 起支持；小于 `refreshOffset` 时离手不触发刷新；API 26.0.0 起支持 `Resource`。
- `onStateChange`：刷新状态变化。
- `onRefreshing`：进入刷新状态时触发。
- `onOffsetChange`：下拉距离变化；API 20 起支持在 `attributeModifier` 中调用。

## Refresh 嵌套场景
- `Refresh` 与内容大小小于组件自身的 `List` 嵌套，且中间有其他组件时，手势可能被中间组件响应导致不触发下拉刷新。
- 可将 `List.edgeEffect` 的 `alwaysEnabled` 设为 true，让 `List` 响应手势并通过嵌套滚动带动 `Refresh`。

## ArcList / ArcListItem
- `ArcList` 是圆形屏幕列表组件，API 18 起支持，系统能力 `SystemCapability.ArkUI.ArkUI.Circle`。
- `ArcList` 仅支持 `ArcListItem` 子组件。
- `ArcList` 不支持滚动组件通用属性。
- API 21 及以前导入 `ArcList` 后需要手动导入 `ArcListAttribute`；API 22 起工具链自动导入。
- API 22 及以前在 Phone、PC/2in1、Tablet、TV 上使用会编译告警但可运行。
- 支持 `space`、`initialIndex`、`scrollBar`、`edgeEffect`、`chainAnimation`、`enableScrollInteraction`、`digitalCrownSensitivity`、`friction`、`scrollBarWidth`、`scrollBarColor`、`flingSpeedLimit`、`childrenMainSize` 等能力。
- `ArcListItem` 仅作为 `ArcList` 子组件，API 18 起支持。
- `ArcListItem.autoScale` 默认 true，用于自动缩放显示。

## ArcScrollBar
- `ArcScrollBar` 是弧形滚动条，API 18 起支持，系统能力 `SystemCapability.ArkUI.ArkUI.Circle`。
- 用于配合 `ArcList`、`List`、`Grid`、`Scroll`、`WaterFlow`。
- 不包含子组件。
- 不设置宽高时使用父组件 `LayoutConstraint.maxSize`，建议显式设置宽高，否则可能为无穷大。
- `ArcScrollBar` 与可滚动组件需通过 `Scroller` 绑定后联动，且仅支持一对一绑定。
- API 22 及以前在 Phone、PC/2in1、Tablet、TV 上使用会编译告警但可运行。

## 相邻 skill
- 系统预置 `SwipeRefresher`：`harmonyos-system-preset-components`。
- 下拉刷新业务流：`harmonyos-common-list-flows-skill`。
- 圆形穿戴 UX：`harmonyos-ux-standard-validator`。
- 状态绑定 `Refresh.refreshing`：`arkts-state-management-v2`。
