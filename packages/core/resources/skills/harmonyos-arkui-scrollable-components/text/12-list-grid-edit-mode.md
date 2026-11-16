# List / Grid 编辑模式与滑动多选

本切片依据 `ArkUI (方舟UI框架) - API05.md` 整理 `List` 和 `Grid` 的编辑模式能力。该能力属于标准组件 API，不替代列表流、拖拽方案、通用手势或状态管理 V2。

## 适用范围与版本

- `EditModeOptions` 从 API version 23 起支持，仅 Stage 模型。
- `List.enableEditMode`、`Grid.enableEditMode`、两个组件的 `onEditModeChange` 从 API version 26.0.0 起支持，仅 Stage 模型。
- API05 将上述 API 标记为 Phone、PC/2in1、Tablet、TV、Wearable 均支持；元服务支持以各字段的起始版本为准。
- `enableEditMode` 参数支持 `!!` 双向绑定；绑定语义由 `arkts-state-management-v2` 维护。

## 启用与监听编辑模式

| 组件 | 接口 | 行为 |
| --- | --- | --- |
| `List` | `enableEditMode(enabled: boolean \| undefined)` | `true` 启用编辑模式，可滑动多选 `ListItem`；`false` 或 `undefined` 关闭。未设置时不启用。 |
| `Grid` | `enableEditMode(enabled: boolean \| undefined)` | `true` 启用编辑模式，可滑动多选 `GridItem`；`false` 或 `undefined` 关闭。未设置时不启用。 |
| `List` | `onEditModeChange(callback)` | 编辑模式变化时调用；`true` 表示进入，`false` 表示退出；传入 `undefined` 取消回调。 |
| `Grid` | `onEditModeChange(callback)` | 编辑模式变化时使用异步回调；`true` 表示进入，`false` 表示退出；传入 `undefined` 取消回调。 |

不将 `enableEditMode` 与旧 `ListItem.editable`、旧 `Grid` 编辑相关属性混用；旧能力的废弃边界以 `09-versions-boundaries-errors.md` 为准。

## `EditModeOptions`

`EditModeOptions` 同时适用于 `List.editModeOptions` 和 `Grid.editModeOptions`。

| 字段 | 起始版本 | 定义行为 |
| --- | --- | --- |
| `enableGatherSelectedItemsAnimation` | API 23 | 开启多选聚拢动画，缺省为 `false`。只有 `ListItem` 或 `GridItem` 设置 `bindContextMenu`，并满足 API05 定义的长按响应和预览条件时才显示；若设置拖拽事件，是否聚拢以 `dragPreviewOptions` 为准。 |
| `onGetPreviewBadge` | API 23 | 多选长按聚拢动画启动前取得选中数量；未设置时以当前 `Grid` 或 `List` 显示范围内的选中 item 数量作为菜单预览角标。 |
| `useDefaultMultiSelectStyle` | API 26.0.0 | 缺省为 `true`；`true` 时进入多选状态显示勾选框，`false` 时不使用默认多选样式。 |
| `enableTwoFingerMultiSelect` | API 26.0.0 | 缺省为 `true`；开启后可通过双指滑动进入编辑模式并多选。只有组件使用 `enableEditMode` 双向绑定或设置 `onEditModeChange` 回调时生效。 |

## `ListBackPressBehavior`

- `List.backPressBehavior(behavior: ListBackPressBehavior | undefined)` 从 API version 26.0.0 起支持。
- `ListBackPressBehavior.closeSwipeAction` 缺省为 `true`；系统返回键生效时为 `true` 收起已展开 `ListItem` 划出组件，为 `false` 不收起。
- `behavior` 传入 `undefined` 时恢复默认行为，即收起已展开的划出组件。

## 边界与路由

- `ListItem.selected`、`GridItem.selected` 的选中状态 API 与列表/网格构造参数，分别转 `01-list-and-items.md`、`02-grid-and-items.md`。
- 手势冲突、触摸测试和识别器干预转 `harmonyos-arkui-common-events-attributes`。
- 首页信息流、吸顶、分页、双列表联动等组合流程转 `harmonyos-common-list-flows-skill`。
- 新增页面状态必须使用 V2；API05 示例中的 `@State`、`@Watch` 仅表示组件调用上下文，不得复制为新增自定义组件的实现模式。
- 文档未定义多选数据模型、业务选中规则、权限或失败恢复流程，当前 skill 不实现。
