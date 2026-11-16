# 版本、废弃、错误码与边界

来源文档：历史文档快照（原文已下线，需按事实来源裁决链复核）

## 组件起始版本
| 组件 / 能力 | 起始版本 | 备注 |
| --- | --- | --- |
| `List`、`ListItem`、`Grid`、`GridItem`、`Scroll`、`Swiper` | API 7 | 多个旧接口后续废弃 |
| `ScrollBar`、`Refresh` | API 8 | `Refresh.refreshing` 支持 `$$` |
| `ListItemGroup`、`WaterFlow`、`FlowItem` | API 9 | WaterFlow 专题能力需注意布局模式 |
| `ArcList`、`ArcListItem`、`ArcSwiper`、`ArcScrollBar` | API 18 | 系统能力多为 `SystemCapability.ArkUI.ArkUI.Circle` |
| `LazyVGridLayout` | API 19 | 仅 Stage 模型 |
| `LazyVWaterFlowLayout` | API 26.0.0 | Beta，其他约束更严格 |
| 滚动组件通用接口 | API 8 | 目前只支持 `List/Grid/Scroll/WaterFlow` |

## 重要 API 版本边界
- API 21 起 `List/Grid/Scroll/WaterFlow` 单个子组件宽高最大为 `16777216px`；API 20 及以前为 `1000000px`。
- API 22 起多个滚动条颜色、列数断点、缓存上限等能力新增 `Resource` 或配置对象支持。
- API 23 起多个组件新增 `supportEmptyBranchInLazyLoading`、`editModeOptions`、Swiper 模拟拖拽和部分滚动状态事件。
- API 26.0.0 起新增 `spaceWidth`、滚动条 `Resource` 宽度、`autoAdjustScrollBarMargin`、`enableScrollWithMouse`、`LazyVWaterFlowLayout`、部分 `Refresh` Resource 入参、`ListBackPressBehavior`、`List/Grid.enableEditMode`、`onEditModeChange` 和 `EditModeOptions` 的部分多选配置等能力。

## 废弃迁移
- `ListItem(value?: string)` 从 API 10 起废弃，使用 `ListItem(value?: ListItemOptions)`。
- `ListItem.sticky` 从 API 9 起废弃，建议使用 `List.sticky` / `StickyStyle`。
- `ListItem.editable` 从 API 9 起废弃，无替代接口。
- `GridItem` 旧强制重建类能力从 API 9 起废弃，GridItem 会根据自身属性和子组件变化决定是否重建。
- `ScrollDirection.Auto` 从 API 9 起废弃，建议使用 `ScrollDirection.FREE`（API 20 起）。
- `Scroll.onScroll` 从 API 12 起废弃，建议使用 `onWillScroll`。
- `List/Grid/WaterFlow.onScroll` 从 API 12 起废弃，建议使用 `onDidScroll`。
- 旧滚动停止事件从 API 9 起废弃，建议使用 `onScrollStop`。
- `RefreshOptions.offset` 从 API 11 起废弃，无替代接口。
- `RefreshOptions.friction` 从 API 11 起废弃，建议使用 `pullDownRatio`。
- `RefreshOptions.builder` 从 API 12 起建议使用 `refreshingContent` 替代，以避免刷新过程中自定义组件销毁重建导致动画中断。
- `Swiper.indicator` 旧接口从 API 10 起废弃，建议使用 `indicator(value: DotIndicator | DigitIndicator | boolean)`。
- `SwiperDisplayMode.Stretch/AutoLinear` 等旧枚举存在废弃替代，具体以 Swiper 切片和文档为准。
- `Scroller.scrollPage` 旧方向参数接口从 API 9 起废弃，建议使用新 `scrollPage`。

## 双向绑定事实
- `Swiper.index` 从 API 10 起支持 `$$`。
- `Refresh.refreshing` 支持 `$$`，起始 API 8。
- `GridItem.selected` 从 API 10 起支持 `$$`。
- `ListItem.selected` 从 API 10 起支持 `$$`。
- `Scroll.zoomScale` 从 API 20 起支持 `!!` 双向绑定。
- `List.enableEditMode`、`Grid.enableEditMode` 从 API 26.0.0 起支持 `!!` 双向绑定；`onEditModeChange`、`EditModeOptions` 和双指滑动多选的组件事实见 `12-list-grid-edit-mode.md`。
- 具体 `$$` / `!!` 语义由 `arkts-state-management-v2` 维护。

## 错误码与异常
- `SwiperController` 未绑定 `Swiper` 时直接调用部分接口会抛 JS 异常，错误码 `100004`，建议 `try-catch`。
- `Scroller` 未绑定时调用不同接口可能不生效或抛异常；API 23 起 `offset()` 可返回 `undefined` 表示未绑定。
- `Scroller.fling(0)` 视为异常值，本次滚动不生效。
- `scrollToIndex` 远距离带动画滚动会加载和布局经过 item，可能造成性能问题。
- 滚动类组件错误码、通用错误码、自定义节点错误码只按文档定义引用；未定义错误码不补充。

## 高风险误用
- 同一个 `Scroller` 绑定多个滚动组件。
- 在 `aboutToAppear` 中调用尚未绑定滚动组件的 `Scroller` 方法。
- 滚动回调中做同步 IO、复杂计算或大量状态更新。
- `Scroll` 嵌套同方向 `List` 且 `List` 未设置主轴尺寸。
- `LazyVGridLayout` / `LazyVWaterFlowLayout` 在非竖直 `List` / `Scroll` 中使用，可能导致崩溃。
- `WaterFlowSections` 分组子组件总数与实际子组件数不一致，可能导致不能正常布局或无法滑动。
- `Swiper` 动画中修改数据源，可能导致布局异常。
- `Grid` 大量 `GridItem` 使用行列起止属性后再 `scrollToIndex`，可能导致遍历耗时；建议用 `GridLayoutOptions`。

## 设备与系统能力
- `ArcList`、`ArcListItem`、`ArcSwiper`、`ArcScrollBar` 起始 API 18，核心系统能力为 `SystemCapability.ArkUI.ArkUI.Circle`。
- API 22 及以前，部分 Arc 组件在 Phone、PC/2in1、Tablet、TV 上使用会编译告警但可正常运行；API 22 起工具链可自动导入对应 Attribute。
- 圆形屏幕体验和导航点规则需联动 `harmonyos-ux-standard-validator`。

## 与 HDS 和系统预置组件的边界
- HDS `HdsTabs`、`HdsListItem`、`HdsListItemCard` 仍优先由 `harmonyos-ui-design-kit` 判断。
- 标准滚动容器 `List/Grid/Scroll/Swiper/WaterFlow/Refresh/ScrollBar` 由本技能维护。
- 系统预置 `ComposeListItem`、`GridObjectSortComponent`、`TreeView`、`SwipeRefresher` 由 `harmonyos-system-preset-components` 维护。
- `SwipeRefresher` 只是系统预置加载提示组件，不等同于标准 `Refresh` 容器或下拉刷新数据流。

## 文档未定义
- 文档未定义的滚动容器虚拟化策略、业务分页策略、滚动动画审美参数、性能阈值和错误恢复流程，当前 skill 不实现。
- 文档未定义 `List/Grid/Scroll/WaterFlow` 与 HDS 列表项之间的替代关系，需按 HDS 优先和具体需求判断。
- 文档未定义可把所有滚动场景统一改为某一个组件；应按组件能力和场景边界选型。
