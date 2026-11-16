# WaterFlow / FlowItem

来源文档：历史文档快照（原文已下线，需按事实来源裁决链复核）

## WaterFlow 定位
- `WaterFlow` 是瀑布流容器，由行列分割的单元格组成，将不同大小的项目紧密布局。
- 起始 API：9；元服务 API 从 API 11 起支持。
- 支持展示瀑布流布局，不支持编辑模式和子元素拖动功能。
- 子组件仅支持 `FlowItem` 和自定义组件。
- 自定义组件在 `WaterFlow` 下使用时，建议以 `FlowItem` 为顶层组件，不建议直接给自定义组件设置属性和事件方法。
- 支持 `if/else`、`ForEach`、`LazyForEach`、`Repeat` 动态生成子组件，更推荐 `LazyForEach` 或 `Repeat` 优化性能。

## 布局与性能事实
- `FlowItem.visibility(None)` 不显示，但周围 `columnsGap`、`rowsGap`、`margin` 仍生效。
- 纵向布局时，WaterFlow 将新子组件放入累计高度最小的列。
- 多列高度相同时，LTR 下优先最左列，RTL 下优先最右列。
- API 21 起单个子组件宽高最大为 `16777216px`；API 20 及以前最大为 `1000000px`。
- 大量子组件建议使用懒加载、缓存数据、组件复用、固定宽高和布局优化。
- 图片资讯、商品列表、直播视频等无限瀑布流场景，优先使用 `LazyForEach` 按需加载，并通过 `cachedCount`、数据缓存和 `@Reusable` 降低滑动丢帧。
- 高度不一致的卡片应尽量提前计算高度或给出稳定主轴尺寸，避免占位高度与实际渲染高度不一致造成闪烁。

## WaterFlowOptions
- `footer`：自定义尾部组件，未设置不显示。
- `footerContent`：API 18 起支持 `ComponentContent` 尾部组件，优先级高于 `footer`，仅 Stage 模型。
- `scroller`：绑定滚动控制器，不允许与其他滚动类组件共享。
- `sections`：API 12 起支持 `WaterFlowSections` 分组，实现不同区域使用不同列数混合布局。
  - 使用分组混合布局时会忽略 `columnsTemplate` / `rowsTemplate`。
  - 使用分组混合布局时不支持单独设置 `footer`，可用最后一个分组作为尾部组件。
- `layoutMode`：API 12 起支持，默认 `ALWAYS_TOP_DOWN`。

## WaterFlowSections
- `WaterFlowSections` 用于维护分组信息。
- 使用 `splice`、`push`、`update` 修改分组后，必须保证所有分组子组件总数与瀑布流实际子组件总数一致，否则会出现不能正常布局、无法滑动的问题。
- `SectionOptions.itemsCount`、`crossCount`、`columnsGap`、`rowsGap`、`margin`、`onGetItemMainSizeByIndex`、`sticky` 等字段具有版本边界。
- `onGetItemMainSizeByIndex` 常用于控制 FlowItem 主轴尺寸；当同时设置它和 `FlowItem.height` 时，应以文档示例中的约束为准，不自行推断优先级。

## WaterFlowLayoutMode
- `ALWAYS_TOP_DOWN`：从顶部开始完整布局，对视窗上方 FlowItem 有依赖，向后跳转可能加载布局经过项。
- `SLIDING_WINDOW`：移动窗口式，只考虑视窗内布局，对视窗上方 FlowItem 无依赖，适合屏幕旋转或动态切换列数场景。
- `SLIDING_WINDOW` 限制：
  - 无动画远距离跳转后回滑到顶部时，顶部节点可能不对齐；滑到顶部后会自动调整。
  - `Scroller.currentOffset/offset` 在跳转或数据更新后可能不准确，回滑顶部时重新校准；API 23 起新增 `offset`。
  - 同一帧调用跳转和输入偏移量时二者都会生效。
  - API 18 以下设置滚动条不显示。

## WaterFlow 关键属性
- `columnsTemplate` / `rowsTemplate` 支持 `repeat(auto-fill, track-size)` 等字符串形式，默认单位 `vp`。
- API 22 起可结合断点配置列数。
- `constraintSize` 用于限制子组件布局尺寸。
- `cachedCount`、`edgeEffect`、`enableScrollInteraction`、`nestedScroll`、`friction`、`contentStartOffset`、`contentEndOffset` 等按滚动组件通用能力处理。
- `supportEmptyBranchInLazyLoading` 从 API 26.0.0 起支持，初次赋值后不支持更新。

## WaterFlow 事件
- 支持 `onReachStart`、`onReachEnd`、`onScrollFrameBegin`、`onDidScroll` 等滚动事件。
- `onScrollFrameBegin` 从 API 20 起支持在 `attributeModifier` 中调用。
- `FrameNode.getEvent('WaterFlow')` 从 API 19 起可获取 `UIWaterFlowEvent`，用于事件监听方无法直接修改页面代码的场景。

## FlowItem
- 仅支持作为 `WaterFlow` 子组件。
- 起始 API：9。
- 支持单个子组件。
- 滑动场景中 FlowItem 和其子组件频繁创建销毁，建议把 FlowItem 内容封装为自定义组件并用 `@Reusable` 修饰，减少重复创建和销毁。
- `onScrollIndex` 触发频繁，加载更多时应设置阈值条件，不应每次索引变化都请求或追加数据。

## 相邻 skill
- WaterFlow 分组混排、吸顶、刷新加载、删除动效、边缘渐隐、可见性播放控制：`harmonyos-waterflow-operations-skill`。
- 组件复用：`harmonyos-arkui-component-reuse`。
- 渲染控制和数据源：`harmonyos-ui-rendering-control`。
- 可见性播放控制：`harmonyos-ui-system-scenarios`。
