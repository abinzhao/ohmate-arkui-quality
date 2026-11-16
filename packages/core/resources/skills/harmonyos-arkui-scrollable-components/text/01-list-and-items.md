# List / ListItem / ListItemGroup

来源文档：历史文档快照（原文已下线，需按事实来源裁决链复核）

## List 定位
- `List` 用于连续、多行呈现同类数据，例如图片和文本列表。
- 起始 API：7；卡片能力从 API 9 起支持；元服务 API 从 API 11 起支持。
- 子组件仅支持 `ListItem`、`ListItemGroup` 和自定义组件。
- 自定义组件在 `List` 下使用时，建议以 `ListItem` 或 `ListItemGroup` 作为顶层组件，不建议直接给自定义组件设置属性和事件方法。
- 支持 `if/else`、`ForEach`、`LazyForEach`、`Repeat` 动态生成子组件，更推荐 `LazyForEach` 或带 `virtualScroll` 的 `Repeat` 优化性能。

## 懒加载与预加载
- `List + ForEach`：一次性创建所有子组件；滑出屏幕的节点不会下树销毁。
- `List + LazyForEach`：只创建/布局/渲染屏幕范围节点；滑出屏幕节点会下树销毁。
- `List + Repeat(virtualScroll)`：懒加载行为与 `LazyForEach` 一致。
- `List + Repeat(非 virtualScroll)`：懒加载行为与 `ForEach` 一致。
- `cachedCount` 需要结合懒加载才会生效；默认预加载显示区域上下各一屏，最大预加载 16 行。
- API 22 起 `cachedCount` 支持最大/最小缓存数，可利用 UI 线程空闲时间创建节点，减少滚动过程中创建节点。

## 嵌套与尺寸限制
- 可滚动组件嵌套 `List` 且滚动方向相同，如果 `List` 未设置主轴尺寸，会全量加载子组件导致懒加载失效。
- 该场景推荐使用 `List` 嵌套 `ListItemGroup` 优化性能。
- API 21 起单个子组件宽高最大为 `16777216px`；API 20 及以前最大为 `1000000px`。
- `List` 通用属性 `clip` 默认值为 `true`。

## 索引计算
- 子组件按顺序递增索引。
- `if/else` 只有条件成立分支参与索引计算。
- `ForEach/LazyForEach/Repeat` 会展开所有子组件索引。
- `ListItemGroup` 作为整体计算一个索引值，其内部 `ListItem` 不计算到 `List` 子组件索引。
- 子组件 `visibility` 为 `Hidden` 或 `None` 仍计算索引值。

## List 关键能力
- `List(options?: ListOptions)`。
- `initialIndex`：初次加载时显示区域起始 item 索引；无效值按默认 0。API 14 起，首次布局前调用无动画 `scrollToIndex` 或 `scrollEdge` 会覆盖 `initialIndex`。
- `space` / `spaceWidth`：主轴方向间隔；`spaceWidth` 从 API 26.0.0 起支持，且优先于 `space`。
- `scroller`：绑定 `Scroller`，不允许与其他滚动组件共享同一控制器。
- `listDirection`、`divider`、`scrollBar`、`cachedCount`、`chainAnimation`、`edgeEffect`、`lanes`、`sticky`、`scrollSnapAlign`、`enableScrollInteraction`、`nestedScroll`、`friction`、`contentStartOffset`、`contentEndOffset`、`childrenMainSize`、`maintainVisibleContentPosition`、`focusWrapMode`、`syncLoad`、`supportEmptyBranchInLazyLoading`、`editModeOptions`、`backPressBehavior`、`enableEditMode` 等均存在版本边界。
- `sticky` 配合 `ListItemGroup` 使用，可设置 header 吸顶或 footer 吸底；API 20 起支持 `StickyStyle.BOTH`。
- 设置 `sticky` 后滑动过程中小概率因浮点精度产生缝隙，可通过 `pixelRound` 指定像素取整。
- `scrollSnapAlign` 只支持 item 等高场景限位，不等高场景可能不准确。
- `enableScrollInteraction(false)` 会禁用手指/鼠标滚动，但不影响 `Scroller` 控制接口。
- `childrenMainSize` 用于提供所有子组件主轴大小信息，提升不等高、增删、`scrollToIndex`、滚动条和 `currentOffset` 准确性。
- `supportEmptyBranchInLazyLoading` 从 API 23 起支持，初次赋值后不支持更新。
- `backPressBehavior` 从 API 26.0.0 起支持，可配置系统返回键是否收起已展开 `ListItem` 划出组件。
- `enableEditMode(enabled: boolean | undefined)` 从 API 26.0.0 起支持。传入 `true` 进入编辑模式并允许滑动多选 `ListItem`；传入 `false` 或 `undefined` 关闭编辑模式。该参数支持 `!!` 双向绑定。
- `onEditModeChange(callback)` 从 API 26.0.0 起支持，回调的 `true` 表示进入编辑模式，`false` 表示退出；传入 `undefined` 取消回调。
- `EditModeOptions` 的聚拢动画、预览角标、默认多选样式和双指滑动多选规则统一见 `12-list-grid-edit-mode.md`。

## List 事件与废弃
- `onScrollIndex`：显示区域子组件索引变化时触发，API 10 起中间位置子组件变化也会触发。
- `onReachStart`、`onReachEnd`：到达起始/末尾触发；初始或内容不足也可能触发。
- `onScrollFrameBegin`：每帧滚动开始前触发，可返回实际滚动量。
- `onScrollStart`、`onScrollStop`：滚动开始/停止。
- `onItemDragStart`、`onItemDragEnter`、`onItemDragMove`、`onItemDragLeave`、`onItemDrop`：列表项拖拽。
- `onScroll` 从 API 12 开始废弃，建议使用 `onDidScroll`。
- `onScrollIndex` 旧版本部分接口从 API 7/9 废弃的能力，不应作为新代码推荐。

## ListItem
- 必须配合 `List` 使用，父组件只能是 `List` 或 `ListItemGroup`。
- 可包含单个子组件。
- `ListItem(value?: ListItemOptions)` 从 API 10 起卡片支持，Stage 模型。
- 旧 `ListItem(value?: string)` 从 API 10 起废弃。
- `selected(value: boolean)` 支持 `$$` 双向绑定；需在设置多态样式前使用才能使选中态样式生效。
- `swipeAction(value: SwipeActionOptions)` 用于设置划出组件。
- `Sticky` 和 `EditMode` 相关旧属性从 API 9 起废弃，不作为新代码推荐。
- `ListItemStyle.CARD` 要求 `List.listDirection` 为 `Axis.Vertical`；水平时会导致显示混乱。

## ListItem 划出菜单
- `SwipeActionOptions.start/end` 顶层必须生成单个组件；顶层为 `if/else` 或 `ForEach` 时也必须保证生成单个组件。
- 滑动手势只在 `ListItem` 区域响应，子组件划出区域外不响应划动；多列模式不建议划出组件过宽。
- `SwipeActionItem.actionAreaDistance` 不支持百分比；无效阈值不会设置删除区域。
- `builderComponent` 优先级高于 `builder`；同一 `builderComponent` 不推荐同时给不同的 start/end 使用。
- `ListItemSwipeActionManager` 从 API 21 起用于管理划出菜单；若 `List.cachedCount` 的 `isShow` 为 true，显示区域外预加载完成的 `ListItem` 支持展开，否则不支持。

## ListItemGroup
- 起始 API：9。
- 仅包含 `ListItem` 子组件，可通过渲染控制动态生成，推荐 `LazyForEach` 或 `Repeat`。
- 不支持通用属性 `aspectRatio`。
- 支持 header/footer、分割线、`ListItemGroupStyle`、浮动 header/footer 等能力，具体版本以文档为准。
- 从 API 26.0.0 起支持 `ListItemGroupHeaderFooterStyle.FLOATING`，用于滚动时悬浮显示头部/尾部组件。

## 相邻 skill
- 列表流业务场景：`harmonyos-common-list-flows-skill`。
- 渲染控制和数据源：`harmonyos-ui-rendering-control`。
- 组件复用：`harmonyos-arkui-component-reuse`。
- 通用拖拽、手势、焦点：`harmonyos-arkui-common-events-attributes`。
