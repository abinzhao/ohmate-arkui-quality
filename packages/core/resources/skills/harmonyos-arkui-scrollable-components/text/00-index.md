# 滚动与滑动组件索引

来源文档：历史文档快照（原文已下线，需按事实来源裁决链复核），并吸收历史文档快照（原文已下线，需按事实来源裁决链复核）及历史文档快照（原文已下线，需按事实来源裁决链复核）的“滚动与滑动”章节。

## 快速路由
| 用户意图 | 组件 / 能力 | 切片 |
| --- | --- | --- |
| 标准列表、分组列表、吸顶、列表项滑出菜单、列表项选中 | `List`、`ListItem`、`ListItemGroup` | `01-list-and-items.md` |
| 标准网格、可滚动 Grid、跨行跨列、GridItem 选中和拖拽 | `Grid`、`GridItem`、`GridLayoutOptions` | `02-grid-and-items.md` |
| 单子组件滚动容器、自由滚动、限位滚动、滚动控制器 | `Scroll`、`Scroller` | `03-scroll-and-scroller.md` |
| 轮播、外部导航点、Swiper 自定义转场、ArcSwiper | `Swiper`、`ArcSwiper` | `04-swiper-and-arc-swiper.md` |
| 瀑布流、FlowItem、分组混排、布局模式 | `WaterFlow`、`FlowItem`、`WaterFlowSections` | `05-waterflow-and-flowitem.md` |
| 垂直懒加载布局和自定义懒加载布局 | `LazyColumnLayout`、`LazyVGridLayout`、`LazyVWaterFlowLayout`、`LazyDynamicLayout` | `06-lazy-v-layouts.md`、`10-lazy-dynamic-layout.md` |
| 滚动条、下拉刷新、圆形列表与弧形滚动条 | `ScrollBar`、`Refresh`、`ArcList`、`ArcScrollBar` | `07-scrollbar-refresh-arc.md` |
| 滚动组件通用属性、事件、嵌套滚动、滚动条通用配置 | `ScrollableCommonAttribute`、`onWillScroll`、`nestedScroll` | `08-scrollable-common.md` |
| 版本、废弃、错误码、双向绑定、文档边界 | 全局规则 | `09-versions-boundaries-errors.md` |
| `LazyForEach` 标准数据预取 | `IPrefetcher`、`BasicPrefetcher`、`IDataSourcePrefetching` | `11-prefetcher.md` |
| List/Grid 编辑模式、滑动多选与预览角标 | `enableEditMode`、`onEditModeChange`、`EditModeOptions`、`ListBackPressBehavior` | [12-list-grid-edit-mode.md](./12-list-grid-edit-mode.md) |
| API12 公共滚动类型与错误码 | `ScrollSource`、`NestedScrollMode`、`ScrollBarMargin`、控制器未绑定 | [13-api12-scroll-types-and-errors.md](./13-api12-scroll-types-and-errors.md) |

## 标准组件与场景 skill 边界
- 本技能维护标准组件 API、参数、事件、版本和限制。
- `harmonyos-common-list-flows-skill` 维护首页信息流、下拉刷新、吸顶、双列表联动等组合方案。
- `harmonyos-swiper-skill` 维护轮播图、画廊、引导页、Swiper 与 Tabs 联动等组合方案。
- `harmonyos-waterflow-operations-skill` 维护 WaterFlow 分组混排、吸顶、删除动效、边缘渐隐和可见性播放控制等组合方案。
- `harmonyos-scrollcomponents-skill` 维护 `@hadss/scroll_components` 方案库，包括 `RecyclerView`、`ListManager`、`GridManager`、`WaterFlowManager`、复用池、预创建和预取。
- 本技能的 `BasicPrefetcher` 是 `@kit.ArkUI` 标准数据预取接口，不等同于 `@hadss/scroll_components` 的方案库 Prefetcher。

## 关键全局事实
- `List/Grid/Scroll/WaterFlow` 支持滚动组件通用接口；`ArcList`、`Swiper`、`ArcSwiper` 等不完全适用滚动组件通用接口。
- `Scroller` 控制器不允许同时绑定多个滚动类组件。
- `List/Grid/Scroll/WaterFlow` 单个子组件宽高从 API 21 起最大为 `16777216px`；API 20 及以前最大为 `1000000px`。
- 多个滚动组件内置手势；自定义手势需注意手势拦截和滚动冲突。
- 大量子组件场景优先使用 `LazyForEach` 或带 `virtualScroll` 的 `Repeat`，并结合缓存、预加载和组件复用。
- `LazyColumnLayout`、`LazyVGridLayout`、`LazyVWaterFlowLayout`、`LazyDynamicLayout` 的父容器方向、主轴尺寸和 API 版本限制必须先查对应切片。
- `cachedCount` 需结合一屏展示数量、网络耗时、图片/视频资源大小和内存占用调优；示例推荐值不能作为通用固定值。
- 弱网和快速滑动下加载大量在线资源时，优先评估动态预加载，而不是只增大缓存数量。
- `List.enableEditMode` 与 `Grid.enableEditMode` 从 API version 26.0.0 起支持 `!!`；具体编辑模式和多选限制由 `12-list-grid-edit-mode.md` 维护。
- 文档未定义的滚动组件 API、参数、行为或性能结论，当前 skill 不实现。
