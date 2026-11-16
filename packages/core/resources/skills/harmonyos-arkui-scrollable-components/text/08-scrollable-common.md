# 滚动组件通用接口

来源文档：历史文档快照（原文已下线，需按事实来源裁决链复核）

## 适用范围
- 滚动组件通用属性和事件目前只支持 `List`、`Grid`、`Scroll`、`WaterFlow`。
- 本模块从 API 8 起支持。
- `ArcList`、`Swiper`、`ArcSwiper`、`Refresh`、`ScrollBar` 等不等同于滚动组件通用接口完整适用对象。

## 通用滚动条属性
- `scrollBar(BarState)`：默认值为 `List/Grid/Scroll` 使用 `BarState.Auto`，`WaterFlow` 使用 `BarState.Off`。
- `scrollBarColor(Color | number | string)`：默认 `'#182431'` 40% 不透明度；API 22 起支持 `Resource`，仅 Stage 模型。
- `scrollBarWidth(number | string)`：不支持百分比；负值按默认，0 不显示。
- API 26.0.0 起 `scrollBarWidth(number | string | Resource)` 支持 `Resource`；负值按 4vp，0 不显示。
- `scrollBarMargin`：API 20 起支持，基于滚动条避让圆角距离计算；如果滚动条区域小于最小长度，不显示滚动条。
- `autoAdjustScrollBarMargin`：API 26.0.0 起支持，打开后滚动条会避让 `padding`、`safeAreaPadding`、`contentStartOffset`、`contentEndOffset`；如果设置了 `scrollBarMargin` 则自动调整不生效。

## 边缘和嵌套滚动
- `edgeEffect(EdgeEffect, options?)` 支持弹簧和阴影效果。
- 默认值：`Grid/Scroll/WaterFlow` 默认 `EdgeEffect.None`，`List` 默认 `EdgeEffect.Spring`。
- `EdgeEffectOptions.alwaysEnabled` 默认值：`List/Grid/WaterFlow` 为 false，`Scroll` 为 true。
- `nestedScroll(NestedScrollOptions)`：默认 `{ scrollForward: SELF_ONLY, scrollBackward: SELF_ONLY }`。
- `enableScrollInteraction(false)` 禁用手指/鼠标滚动，但不影响控制器 `Scroller` 接口。
- `friction(number | Resource)`：仅影响手动滑动的惯性滚动过程；非 Wearable 默认值从 API 11 起为 0.7，从 API 12 起为 0.75；Wearable 默认 0.9。
- `flingSpeedLimit`：限制跟手离手后的惯性初始速度；通过 `fling` 方法触发惯性时不生效。

## 视觉与裁剪
- `fadingEdge`：API 14 起支持边缘渐隐。
  - 通过 `overlay` 和 `blendMode` 实现，会覆盖原组件 `.overlay()` 和 `.blendMode()`。
  - 会导致需要截图的效果接口无法截取正确画面，如 `blur`、`linearGradientBlur`、`brightness`、`visualEffect`、`grayscale`、`saturate`、`contrast`、`invert`、`sepia`、`hueRotate`、`colorBlend`、`lightUpEffect`、`pixelStretchEffect`、`blendMode`、`backgroundBrightness`。
  - 生效时不建议在组件或其子组件上设置 `background` / `systemMaterial` 相关属性。
  - 生效时组件会裁剪到边界，设置 `clip(false)` 不生效。
- `clipContent(ContentClipMode | RectShape)`：API 14 起支持内容层裁剪。
  - API 26.0.0 起裁剪区域内子组件支持正常显示。
  - API 26.0.0 前，`List/Grid/WaterFlow` 内容层裁剪区域比组件自身更大时，完全在组件区域外但在裁剪区内的子组件默认不显示；可用 `cachedCount.isShow=true`，但可能因预加载时机导致闪烁。
  - `RectShape` 仅支持宽高和相对组件左上角 offset，不支持圆角。

## 其他通用属性
- `backToTop`：API 15 起支持点击状态栏回到顶部。
  - API 18 前默认 false。
  - API 18 及以后，垂直滚动默认 true，水平滚动默认 false。
  - 不受 `enableScrollInteraction` 影响。
- `digitalCrownSensitivity`：API 18 起支持表冠响应灵敏度；组件必须获焦。
- `contentStartOffset` / `contentEndOffset`：API 22 起支持；两者和超过滚动内容区长度后会置 0。
- `enableScrollWithMouse`：API 26.0.0 起支持鼠标左键按下拖动滚动；默认不支持。

## 通用滚动事件
- `onReachStart`：到达起始位置触发；初始化、到起始位置、弹簧经过起点和回弹回起点都可能触发。
- `onReachEnd`：到达末尾触发；弹簧效果下经过末尾和回弹回末尾都可能触发。
- `onScrollStart`：手指拖动、拖动滚动条或控制器带动画滚动开始时触发。
- `onScrollStop`：手指离开后停止、滚动条停止或控制器动画停止时触发。
- `onWillScroll`：滚动前触发，返回值可指定实际滚动偏移；API 14 起支持在 `attributeModifier` 中调用。
- `onDidScroll`：滚动时触发；API 14 起支持在 `attributeModifier` 中调用。
- `onScroll`：从 API 12 起废弃。
  - `List/Grid/WaterFlow` 的 `onScroll` 在布局之后触发，建议用 `onDidScroll`。
  - `Scroll` 的 `onScroll` 在布局之前触发，建议用 `onWillScroll`。
- `onDidStartDragging`：API 21 起，开始拖动。
- `onWillStopDragging`：API 20 起，划动离手；鼠标滚轮划动不会触发。
- `onDidStopDragging`：API 21 起，结束拖拽。
- `onWillStartFling`：API 21 起，即将开始惯性动效。
- `onDidStopFling`：API 21 起，惯性动效结束后触发；惯性动效被新的滑动事件打断时不触发。

## 高频回调约束
- `onWillScroll`、`onDidScroll`、`onScrollFrameBegin` 等在滚动过程中高频触发，应避免耗时业务逻辑。
- 需要业务曝光、视频播放、可见性判断时，应联动 `harmonyos-ui-system-scenarios` 的可见性感知能力，或在滚动停止后处理。

## 类型与返回值
- `OnWillScrollCallback` 回调中 `scrollOffset` 为相对上一帧偏移，内容向上滚动时为正，向下为负。
- `scrollSource` 表示操作来源，如用户交互、惯性滚动、`fling`、控制器接口、拖动滚动条等。
- `onWillScroll` 返回 `ScrollResult` 时按指定偏移滚动；不返回时按原偏移滚动。
- `onScrollFrameBegin` 返回 `ScrollResult.offsetRemain` 表示实际滚动偏移。

## 相邻 skill
- 通用手势、拖拽、鼠标、焦点：`harmonyos-arkui-common-events-attributes`。
- 无障碍自动滚动：`harmonyos-accessibility-aging`。
- 滚动性能排查：`harmonyos-ui-dev-debug-tuning`。
