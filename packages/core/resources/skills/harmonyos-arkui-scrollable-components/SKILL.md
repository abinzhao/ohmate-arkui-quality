---
name: "harmonyos-arkui-scrollable-components"
description: "提供 ArkUI 标准滚动与滑动组件指南。涉及 List/Grid/Scroll/Swiper/WaterFlow/Refresh/ScrollBar/Scroller/Arc 滚动组件时调用。"
---

# ArkUI 滚动与滑动组件技能

本技能依据历史文档快照（原文已下线，需按事实来源裁决链复核），并吸收历史文档快照（原文已下线，需按事实来源裁决链复核）、历史文档快照（原文已下线，需按事实来源裁决链复核）的“滚动与滑动”章节，以及历史文档快照（原文已下线，需按事实来源裁决链复核）的滚动公共类型和错误码，维护 ArkUI 标准滚动与滑动组件的能力索引、构造参数、专有属性、控制器、事件、版本边界、性能约束和相邻技能路由。

本技能不是 HDS 技能，也不是列表/轮播/瀑布流场景最佳实践合集。开发鸿蒙页面或组件时仍应先检查 HDS 能力；当需求明确涉及标准 ArkUI 滚动容器、滑动容器、滚动条、刷新容器、控制器或滚动组件通用接口时，使用本技能作为标准组件入口。

## 技能定位

- 作为 ArkUI 标准滚动与滑动组件的检索入口。
- 负责识别 `List`、`ListItem`、`ListItemGroup`、`ArcList`、`ArcListItem`、`Grid`、`GridItem`、`Scroll`、`Swiper`、`ArcSwiper`、`WaterFlow`、`FlowItem`、`LazyColumnLayout`、`LazyVGridLayout`、`LazyVWaterFlowLayout`、`LazyDynamicLayout`、`LazyLayoutAlgorithm`、`ScrollBar`、`Refresh`、`ArcScrollBar`、`Scroller` 和滚动组件通用接口。
- 负责记录子组件限制、懒加载/预加载差异、滚动控制器一对一绑定、滚动条、嵌套滚动、边缘效果、滚动事件、拖拽、滚动定位、双向绑定、版本和废弃替代。
- 负责 `@kit.ArkUI` 的 `IPrefetcher`、`BasicPrefetcher`、`IDataSourcePrefetching` 标准数据预取能力。
- 不替代 HDS 组件、系统预置组件、通用属性/事件全集、渲染控制专题、组件复用专题、列表流/轮播/瀑布流场景技能和设计/UX 校验专题。

## 触发规则

- 用户提到标准 ArkUI 滚动/滑动组件、滚动容器、滚动控制器、滚动条、下拉刷新、列表项滑出、网格滚动、自由滚动、嵌套滚动、滚动事件、滚动到指定位置、虚拟懒加载布局等场景时调用。
- 用户询问以下组件或接口时调用：`List`、`ListItem`、`ListItemGroup`、`ArcList`、`ArcListItem`、`Grid`、`GridItem`、`Scroll`、`Swiper`、`ArcSwiper`、`WaterFlow`、`FlowItem`、`LazyColumnLayout`、`LazyVGridLayout`、`LazyVWaterFlowLayout`、`LazyDynamicLayout`、`LazyLayoutAlgorithm`、`ScrollBar`、`Refresh`、`ArcScrollBar`、`Scroller`。
- 用户需要判断 `cachedCount`、`childrenMainSize`、`scrollToIndex`、`scrollSnap`、`enablePaging`、`nestedScroll`、`onWillScroll`、`onDidScroll`、`supportEmptyBranchInLazyLoading`、`scrollBarMargin`、`autoAdjustScrollBarMargin`、`enableScrollWithMouse`、`fadingEdge`、`Refresh.refreshing`、`Swiper.index`、`ListItem.selected`、`GridItem.selected`、`enableEditMode`、`onEditModeChange`、`EditModeOptions`、`ListBackPressBehavior` 等版本和边界时调用。

## 覆盖范围

- 列表：`List`、`ListItem`、`ListItemGroup`、`ListOptions`、`ListItemOptions`、`ListItemGroupOptions`、`ChildrenMainSize`、`ListItemSwipeActionManager`。
- 圆形列表：`ArcList`、`ArcListItem`、`ArcListAttribute`、`ArcListItemAttribute`。
- 网格：`Grid`、`GridItem`、`GridLayoutOptions`、`GridItemOptions`、`GridDirection`、`GridItemAlignment`。
- List/Grid 编辑模式：`enableEditMode`、`onEditModeChange`、`EditModeOptions`、`enableGatherSelectedItemsAnimation`、`onGetPreviewBadge`、`useDefaultMultiSelectStyle`、`enableTwoFingerMultiSelect`、`ListBackPressBehavior`。
- 滚动容器与控制器：`Scroll`、`ScrollDirection`、`ScrollSnapOptions`、`Scroller`、`ScrollOptions`、`ScrollToIndexOptions`。
- 轮播滑动：`Swiper`、`SwiperController`、`IndicatorComponentController`、`DotIndicator`、`DigitIndicator`、`SwiperContentTransitionProxy`、`ArcSwiper`。
- 瀑布流：`WaterFlow`、`FlowItem`、`WaterFlowSections`、`SectionOptions`、`WaterFlowLayoutMode`。
- 懒加载布局：`LazyColumnLayout`、`LazyVGridLayout`、`LazyVWaterFlowLayout`、`LazyDynamicLayout`、`LazyLayoutAlgorithm`。
- 滚动条与刷新：`ScrollBar`、`ScrollBarOptions`、`Refresh`、`RefreshOptions`、`ArcScrollBar`、`ArcScrollBarOptions`。
- 滚动组件通用属性和事件：`scrollBar`、`scrollBarColor`、`scrollBarWidth`、`edgeEffect`、`nestedScroll`、`enableScrollInteraction`、`friction`、`flingSpeedLimit`、`fadingEdge`、`clipContent`、`backToTop`、`scrollBarMargin`、`contentStartOffset`、`contentEndOffset`、`onWillScroll`、`onDidScroll` 等。

## 不适用范围

- HDS `HdsTabs`、`HdsListItem`、`HdsListItemCard`、HDS 导航与可滚动容器绑定能力优先路由到 `harmonyos-ui-design-kit`。
- 系统预置 `ComposeListItem`、`GridObjectSortComponent`、`TreeView`、`SwipeRefresher` 路由到 `harmonyos-system-preset-components`。
- 首页信息流、Tabs 吸顶、双列表联动、二级联动、上滑加载等业务场景方案路由到 `harmonyos-common-list-flows-skill`；本技能只维护底层标准组件 API 和边界。
- Swiper 轮播图、画廊、引导页、Swiper 与 Tabs 联动等高层方案路由到 `harmonyos-swiper-skill`；本技能只维护标准 `Swiper` / `ArcSwiper` API 和版本事实。
- WaterFlow 分组混排、吸顶、边缘渐隐、删除动效、可见性播放控制等高层方案路由到 `harmonyos-waterflow-operations-skill`；本技能只维护 `WaterFlow` / `FlowItem` / `LazyV*` API 和边界。
- `@hadss/scroll_components`、`RecyclerView`、`ListManager`、`GridManager`、`WaterFlowManager`、`PartReuse`、跨页面复用池、预创建、预取等方案库能力路由到 `harmonyos-scrollcomponents-skill`。
- 条件渲染、`ForEach`、`LazyForEach`、`Repeat` 的语言机制和数据源管理路由到 `harmonyos-ui-rendering-control`；本技能只记录它们在滚动容器中的懒加载/预加载表现。
- `@Reusable`、复用池、NodePool、组件复用性能排查路由到 `harmonyos-arkui-component-reuse`。
- 通用事件/通用属性细节、手势拦截、拖拽通用 API、焦点、鼠标、触摸热区路由到 `harmonyos-arkui-common-events-attributes`。
- 无障碍可滚动模式和读屏自动滚动路由到 `harmonyos-accessibility-aging`。
- 文档未定义的 API、参数、行为、设备差异、性能结论或最佳实践不实现；需要明确说明“文档未定义，当前 skill 不实现”。

## 文档切片索引

| 切片 | 主题 | 使用场景 |
| --- | --- | --- |
| [00-index.md](./text/00-index.md) | 能力索引与路由 | 快速判断滚动组件、场景 skill、HDS、系统预置的边界 |
| [01-list-and-items.md](./text/01-list-and-items.md) | List / ListItem / ListItemGroup | 列表、列表项、分组、吸顶、滑出菜单、预加载、选中态 |
| [02-grid-and-items.md](./text/02-grid-and-items.md) | Grid / GridItem | 网格布局、滚动网格、GridLayoutOptions、拖拽、选中态 |
| [03-scroll-and-scroller.md](./text/03-scroll-and-scroller.md) | Scroll / Scroller | 滚动容器、自由滚动、滚动控制器、滚动定位和错误码 |
| [04-swiper-and-arc-swiper.md](./text/04-swiper-and-arc-swiper.md) | Swiper / ArcSwiper | 滑动轮播、导航点、控制器、自定义转场、模拟拖拽 |
| [05-waterflow-and-flowitem.md](./text/05-waterflow-and-flowitem.md) | WaterFlow / FlowItem | 瀑布流、分组、布局模式、FlowItem 复用边界 |
| [06-lazy-v-layouts.md](./text/06-lazy-v-layouts.md) | LazyVGridLayout / LazyVWaterFlowLayout | 垂直懒加载网格/瀑布流布局、父组件限制、API 26 边界 |
| [10-lazy-dynamic-layout.md](./text/10-lazy-dynamic-layout.md) | LazyColumnLayout / LazyDynamicLayout | 混合懒加载布局、自定义懒加载算法、父容器方向限制 |
| [07-scrollbar-refresh-arc.md](./text/07-scrollbar-refresh-arc.md) | ScrollBar / Refresh / ArcList / ArcScrollBar | 滚动条、下拉刷新、圆形屏幕列表与滚动条 |
| [08-scrollable-common.md](./text/08-scrollable-common.md) | 滚动组件通用接口 | `List/Grid/Scroll/WaterFlow` 通用属性、事件和嵌套滚动 |
| [09-versions-boundaries-errors.md](./text/09-versions-boundaries-errors.md) | 版本、废弃、错误码和相邻 skill | API 起始版本、废弃迁移、错误码、双向绑定、文档边界 |
| [11-prefetcher.md](./text/11-prefetcher.md) | 标准数据预取 | `BasicPrefetcher`、`IDataSourcePrefetching`、可见区预取与取消 |
| [12-list-grid-edit-mode.md](./text/12-list-grid-edit-mode.md) | List / Grid 编辑模式与滑动多选 | `enableEditMode`、`onEditModeChange`、`EditModeOptions`、双指滑动多选 |
| [13-api12-scroll-types-and-errors.md](./text/13-api12-scroll-types-and-errors.md) | API12 滚动来源、嵌套模式与公共错误码 | `ScrollSource`、`NestedScrollMode`、`ScrollBarMargin` |

## 推荐执行顺序

1. 判断需求是标准组件 API 查询，还是列表流、轮播、瀑布流等场景实现。
2. 若是标准组件 API，先读取 `00-index.md`，再进入对应组件切片。
3. 涉及滚动事件、控制器、嵌套滚动、滚动条、边缘效果时，优先读取 `08-scrollable-common.md` 和 `03-scroll-and-scroller.md`。
4. 涉及懒加载、预加载、`ForEach/LazyForEach/Repeat` 差异时，联动 `harmonyos-ui-rendering-control`；涉及组件复用时联动 `harmonyos-arkui-component-reuse`。
5. 涉及页面视觉、无障碍、热区、焦点、圆形屏幕或多端适配时，同步触发设计与 UX 校验技能。

## 关键限制

- 同一个 `Scroller` 不允许绑定多个滚动类组件，例如 `ArcList`、`List`、`Grid`、`Scroll`、`WaterFlow`、`ScrollBar` 等。
- `Scroller` 与滚动组件绑定发生在组件创建阶段；在 `aboutToAppear` 中调用内部滚动组件的 `Scroller` 方法通常尚未绑定，需等 `onAppear` 或后续时机。
- `List`、`Grid`、`Scroll`、`WaterFlow` 单个子组件宽高从 API 21 起最大为 `16777216px`；API 20 及之前最大为 `1000000px`。
- 滚动组件已内置手势实现跟手滚动，需要自定义手势时应走手势拦截增强或通用事件能力，不应重复绑定冲突手势。
- `List/Grid/WaterFlow` 下自定义组件建议以对应 `ListItem/GridItem/FlowItem` 作为顶层组件，不建议直接给自定义组件设置属性和事件。
- `Refresh.refreshing`、`Swiper.index`、`GridItem.selected`、`ListItem.selected` 支持 `$$` 双向绑定；语义由 `arkts-state-management-v2` 负责。
- `List.enableEditMode`、`Grid.enableEditMode` 从 API version 26.0.0 起支持 `!!` 双向绑定；状态语义由 `arkts-state-management-v2` 负责，编辑模式行为以本技能切片为准。
- 滚动高频回调如 `onWillScroll/onDidScroll/onScroll` 不应执行耗时逻辑，避免卡顿和丢帧。
- `cachedCount` 应按一屏展示数量、资源大小、网络情况和内存占用调优；不应单纯增大缓存数量解决白块。
- 弱网、大量在线图片或快速滑动场景，可联动 `LazyForEach` 数据源预取与动态预加载能力。
- 标准 `BasicPrefetcher` 从 API version 12 起支持，仅 Stage 模型且不支持预览器；它不等同于 `@hadss/scroll_components` 的方案库 Prefetcher。
- 多数新增能力存在 Stage 模型、API 22/23/26.0.0 或 Beta 边界，使用前必须核对切片。
- `LazyVGridLayout` 从 API version 19 起支持；`LazyColumnLayout`、`LazyVWaterFlowLayout` 和 `LazyDynamicLayout` 从 API version 26.0.0 起支持，使用前必须核对父容器方向和懒加载生效条件。

## 与相邻 skill 的路由关系

- `harmonyos-app-dev-orchestrator`：本技能应由编排器作为标准 ArkUI 滚动与滑动组件入口调用。
- `harmonyos-ui-design-kit`：HDS 优先；HDS 未覆盖标准滚动容器 API 时再使用本技能。
- `harmonyos-system-preset-components`：负责预置列表/刷新组件；本技能负责标准 `List/Grid/Scroll/Refresh` 等组件本体。
- `harmonyos-common-list-flows-skill`、`harmonyos-swiper-skill`、`harmonyos-waterflow-operations-skill`：承接场景方案；本技能承接底层标准组件 API。
- `harmonyos-scrollcomponents-skill`：承接 ScrollComponents 方案库；本技能只承接标准滚动组件 API。
- `harmonyos-ui-rendering-control`：负责渲染控制语法和数据源机制；本技能记录滚动容器中的适配边界。
- `harmonyos-arkui-common-events-attributes`：负责通用事件/属性、手势和拖拽细节；本技能负责滚动组件专有 API。
- `harmonyos-arkui-smart-gesture`：负责将智慧手势动作提案连接到滚动容器；本技能负责 Scroll/List/Grid/WaterFlow/Swiper 本体和滚动边界。
- `harmonyos-arkui-component-reuse`：负责组件复用；本技能只记录滚动场景推荐复用的事实。
- `harmonyos-arkui-layout-containers`：负责普通 `DynamicLayout` 和 `ContainerReader`；本技能负责滚动容器中的懒加载布局。
- `arkts-state-management-v2`：负责 `$$`、`!!` 语义；本技能只记录组件支持事实。
- `harmonyos-accessibility-aging`：负责滚动无障碍与屏幕朗读自动滚动。
- `harmonyos-general-design-assistant` 与 `harmonyos-ux-standard-validator`：页面和组件开发前后均需配合校验。

## 超出文档边界时的处理

- 不编造滚动组件 API、枚举值、默认值、设备支持、错误码或性能结论。
- 如果用户要求的滚动能力在历史文档快照（原文已下线，需按事实来源裁决链复核）或 API05 的“滚动与滑动”章节中未定义，必须回答“文档未定义，当前 skill 不实现”。
- 如果需求属于 HDS、系统预置组件、通用属性事件、渲染控制、组件复用、场景方案或无障碍，应明确转交对应 skill，不在本技能中扩写实现。
