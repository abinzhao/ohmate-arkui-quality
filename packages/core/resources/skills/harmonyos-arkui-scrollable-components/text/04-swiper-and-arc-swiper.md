# Swiper / ArcSwiper

来源文档：历史文档快照（原文已下线，需按事实来源裁决链复核）

## Swiper 定位
- `Swiper` 是滑块视图容器，用于子组件滑动轮播显示。
- 起始 API：7；卡片能力从 API 10 起支持；元服务 API 从 API 11 起支持。
- 通过内置 `PanGesture` 实现滑动轮播，`disableSwipe(true)` 会禁用该手势监听。
- `Swiper` 中复用 `NodeContainer` 时，禁止递归流程中子节点更新父节点状态变量。

## 子组件与懒加载
- 可包含系统组件和自定义组件，支持 `if/else`、`ForEach`、`LazyForEach`、`Repeat`。
- 不建议子组件中混用懒加载组件和非懒加载组件，或使用多个懒加载组件，否则可能导致懒加载预加载能力失效。
- 不建议在组件动画过程中操作数据源，否则可能导致布局异常。
- 子组件 `Visibility.None` 且 `displayCount('auto')` 时在视窗内不占位，但不影响导航点个数；`Visibility.None` 或 `Hidden` 不显示但仍占位。
- 子组件设置 `offset` 时按层级绘制，层级高的覆盖层级低的；可用 `zIndex` 调整。
- 走焦到用户定义子节点时，导航点和箭头可能因焦点样式修改 `zIndex` 而被遮挡。

## 基础属性
- `Swiper(controller?: SwiperController)`。
- `index(value)` 从 API 10 起支持 `$$` 双向绑定；非法索引取 0。
- `autoPlay(boolean, options?)`：`loop=false` 时自动轮播到最后一页停止；手势切换后非最后一页继续播放；不可见时停止轮播。API 18 起支持 `AutoPlayOptions.stopWhenTouched`。
- `indicator(...)`：支持 `DotIndicator`、`DigitIndicator`、`boolean`；API 15 起可传 `IndicatorComponentController` 绑定外部导航点。
- `nestedScroll(SwiperNestedScrollMode)`：`loop=true` 时无边缘，不触发父组件嵌套滚动；Swiper 抛滑动画一次只滑一页，与其他滚动组件不同。
- `edgeEffect`：仅在 `loop=false` 或视窗内一屏显示所有子节点时生效；控制器跳转首尾页不触发回弹。
- `curve` 使用的部分 string 曲线来源 `curves.init/steps/cubicBezier/spring` 从 API 9 起废弃，推荐 `Curve` 和 `ICurve`。
- `vertical` 设置纵向滑动；`itemSpace` 不支持百分比。
- `disableSwipe` 禁用滑动切换。
- `displayCount('auto')` 时根据子元素主轴宽度线性布局，`customContentTransition` 和 `onContentDidScroll` 不生效。
- API 22 起 `displayCount` 用于设置视窗内元素显示个数。
- API 24 起 `cachedCount` 支持 `CachedCountOptions.independent`，让缓存节点个数和 `displayCount` 的按组显示数量解耦。

## 循环与边距限制
- 当子组件数量等于内容区显示节点总数且 `prevMargin`、`nextMargin` 都生效时，`loop=true` 支持循环。
- 当子组件数量等于 `displayCount + 1`，且 `prevMargin`、`nextMargin` 至少一个生效时，非按组翻页模式 `loop=true` 会生成截图占位组件；如果图片异步加载等显示耗时较长，可能无法正确生成截图，不建议该场景开启循环。
- `prevMargin`、`nextMargin` 不支持在 `attributeModifier` 中调用。

## 导航点与箭头
- `indicator` 旧接口从 API 10 起废弃，建议使用 `indicator(value: DotIndicator | DigitIndicator | boolean)`。
- `SwiperDisplayMode.Stretch`、`AutoLinear` 等旧枚举存在废弃替代，使用前查版本边界。
- `ArrowStyle` 异常值使用默认值；箭头显示时支持点击翻页。
- `DotIndicator` 和 `DigitIndicator` 的部分字段不支持百分比。
- `DigitIndicator` 类型存在不生效场景，具体以文档限制为准。

## SwiperController
- `showNext()`、`showPrevious()`、`changeIndex(index, useAnimation?)` 用于控制翻页。
- 控制器未绑定 `Swiper` 直接调用相关接口会抛 JS 异常，错误码 `100004`，建议 `try-catch`。
- API 23 起支持模拟拖拽相关接口：`startFakeDrag`、`fakeDragBy`、`stopFakeDrag`、`isFakeDragging`。
- 模拟拖拽无法触发嵌套滚动。

## 事件与自定义转场
- `onAnimationStart` / `onAnimationEnd`：翻页动画相关回调。动画时长为 0 时，仅滑动翻页、自动轮播、控制器翻页和点击导航点翻页等场景触发。
- `onGestureSwipe`：页面跟手滑动过程中逐帧触发，触发时机在 `onTouch` 之后；离手后逻辑建议使用 `onAnimationStart`。
- `customContentTransition`：自定义页面切换动画；跟手和离手切换过程中会对视窗内所有页面逐帧触发回调。
  - 默认页面滑动仍会发生，如需抵消需自行设置主轴负位移。
  - `timeout` 从页面执行默认动画移出视窗外第一帧开始计时，超时未调用 `finishTransition` 时组件认为自定义动画已结束并下渲染树。
- `onContentDidScroll`：页面滑动时触发，逐帧回调视窗内所有页面。
- `onContentWillScroll`：滑动前拦截，只限手势、鼠标滚轮和键盘方向键焦点移动场景；返回 true 允许滑动，false 阻止。
- `onScrollStateChanged`：API 20 起支持滑动状态变化回调。

## 关键场景性能补充

- Swiper 大量页面或复杂子页面场景可使用 `LazyForEach` 按需加载，减少一次性渲染和内存占用。
- 一屏显示一个 Swiper 子组件的连续滑动场景中，`cachedCount` 可从 1 或 2 起评估；缓存过多会增加内存占用，帧率不一定显著提升。
- 抛滑阶段可利用 `onAnimationStart` 提前加载后续范围内子组件所需资源；跟手滑动阶段不会触发该回调。
- 子组件频繁创建/销毁时，应把子组件封装为自定义组件并联动 `@Reusable`，减少重复创建开销。

## ArcSwiper
- `ArcSwiper` 是弧形滑块视图容器，API 18 起支持，系统能力 `SystemCapability.ArkUI.ArkUI.Circle`。
- API 21 及以前导入 `ArcSwiper` 后需要手动导入 `ArcSwiperAttribute`；API 22 起工具链自动导入。
- API 22 及以前在 Phone、PC/2in1、Tablet、TV 上使用会编译告警但可运行。
- 子组件支持系统组件、自定义组件以及 `if/else`、`ForEach`、`LazyForEach`。
- 支持 `index`、`autoPlay`、`interval`、`loop`、`duration`、`vertical`、`disableSwipe`、`edgeEffect`、导航点样式、`onChange`、`onAnimationStart/End`、`onGestureSwipe`、`customContentTransition` 等，版本和系统能力以文档为准。

## 相邻 skill
- 轮播图、画廊、引导页、Swiper 与 Tabs 联动整体方案：`harmonyos-swiper-skill`。
- 自定义动画 API：`harmonyos-animation-skill`。
- `Tabs` 容器本体：`harmonyos-arkui-tabs-switching`。
- 模拟拖拽、手势冲突：`harmonyos-arkui-common-events-attributes`。
