# 14 Menu / MenuItem / MenuItemGroup / ContextMenu

本切片依据：

- 历史文档快照（原文已下线，需按事实来源裁决链复核）
- 历史文档快照（原文已下线，需按事实来源裁决链复核），菜单章节

覆盖标准菜单容器、菜单项、菜单分组和页面范围内关闭上下文菜单能力。

## Menu

`Menu` 以垂直列表形式显示菜单。

基础信息：

- 起始版本：API version 9。
- 元服务 API：API version 11 起支持。
- 子组件：包含 `MenuItem`、`MenuItemGroup`。
- `Menu` 必须和 `bindMenu` 或 `bindContextMenu` 配合使用。
- 不支持作为普通组件单独使用。

接口：

```ts
Menu()
```

宽度规则：

- 菜单和菜单项布局过程中，期望每个菜单项宽度一致。
- 若子组件设置宽度，则以 `constraintSize` 为准。
- `Menu` 不设置宽度时，会对子组件 `MenuItem`、`MenuItemGroup` 设置默认 2 栅格宽度；若内容区比 2 栅格宽，则自适应撑开。
- `Menu` 设置宽度时，会对子组件设置减去 `padding` 后的固定宽度。
- `Menu` 支持的最小宽度为 `64vp`。

不支持的通用属性：

- 外描边设置下的属性。
- `shadow`。

专有属性：

- `font(value: Font)`：统一设置所有文本尺寸，默认 `{ size: 16, family: 'HarmonyOS Sans', weight: FontWeight.Medium, style: FontStyle.Normal }`。
- `fontColor(value: ResourceColor)`：统一设置文本颜色。
- `radius(value: Dimension | BorderRadiuses)`：菜单圆角；2in1 默认 `8vp`，其他设备默认 `20vp`。
- `menuItemDivider(options: DividerStyleOptions | undefined)`：设置 `MenuItem` 分割线；不设置则不展示。
- `menuItemGroupDivider(options: DividerStyleOptions | undefined)`：设置 `MenuItemGroup` 上下分割线；不设置则默认展示。
- `subMenuExpandingMode(mode: SubMenuExpandingMode)`：设置子菜单展开样式，默认 `SIDE_EXPAND`。
- `subMenuExpandSymbol(symbol: SymbolGlyphModifier)`：API 20 起设置子菜单展开符号。
- `fontSize(value: Length)`：API 9 起支持，API 10 起废弃，建议使用 `font`。

圆角异常规则：

- API 12 起，水平方向两个圆角半径之和最大值大于菜单宽度，或垂直方向两个圆角半径之和最大值大于菜单高度时，四个圆角均采用默认圆角。
- `Dimension` 异常值时取默认圆角。
- `BorderRadiuses` 异常值时默认没有圆角。

子菜单展开样式：

- `SIDE_EXPAND`：默认，子菜单位于同一平面侧边展开。
- `EMBEDDED_EXPAND`：子菜单嵌于主菜单内展开。
- `STACK_EXPAND`：子菜单浮于主菜单上方展开。

API09 的 `subMenuExpandSymbol` 仅在 `EMBEDDED_EXPAND` 或 `STACK_EXPAND` 下显示；前者展开时顺时针旋转 180 度，后者顺时针旋转 90 度。`SIDE_EXPAND` 下不显示展开符号。

`subMenuExpandSymbol` 规则：

- `SIDE_EXPAND` 时不显示展开符号。
- `EMBEDDED_EXPAND` 时，展开符号顺时针旋转 180 度，默认 `chevron_down`。
- `STACK_EXPAND` 时，展开符号顺时针旋转 90 度，默认 `chevron_forward`。

## MenuItem

`MenuItem` 展示菜单中的具体选项。

基础信息：

- 起始版本：API version 9。
- API 26.0.0 起支持 WithTheme。
- 无子组件。
- 元服务 API：API version 11 起支持。

接口：

```ts
MenuItem(value?: MenuItemOptions | CustomBuilder)
```

`MenuItemOptions`：

- `startIcon?: ResourceStr`：起始图标。不支持 Symbol 图标，Symbol 使用 `symbolStartIcon`。
- `content?: ResourceStr`：内容。
- `endIcon?: ResourceStr`：末尾图标。不支持 Symbol 图标，Symbol 使用 `symbolEndIcon`。
- `labelInfo?: ResourceStr`：结束标签，如快捷键。
- `builder?: CustomBuilder`：构建二级菜单。
- `symbolStartIcon?: SymbolGlyphModifier`：API 12 起，仅 Stage；优先于 `startIcon`。
- `symbolEndIcon?: SymbolGlyphModifier`：API 12 起，仅 Stage；优先于 `endIcon`。

专有属性：

- `selected(value: boolean)`：设置是否选中，API 10 起支持 `$$`，API 18 起支持 `!!`。
- `selectIcon(value: boolean | ResourceStr | SymbolGlyphModifier)`：设置选中时图标。
- `contentFont(value: Font)` / `contentFontColor(value: ResourceColor)`。
- `labelFont(value: Font)` / `labelFontColor(value: ResourceColor)`。
- API 26.0.0 起，`MenuItem` 支持 `WithTheme`。
- API 26.0.0 起，`subMenuBuilder(builder: CustomBuilder)` 可为 `CustomBuilder` 类型的自定义菜单项接入二级菜单。父组件为 `Menu` 时，仅在 `SIDE_EXPAND` 或 `STACK_EXPAND` 下可触发该子菜单。

事件：

- `onChange(callback: (selected: boolean) => void)`：只有手动触发且 `MenuItem` 状态改变时才触发。

## MenuItemGroup


基础信息：

- 起始版本：API version 9。
- API 26.0.0 起支持 WithTheme。
- 子组件：包含 `MenuItem`。
- 元服务 API：API version 11 起支持。

接口：

```ts
MenuItemGroup(value?: MenuItemGroupOptions)
```

`MenuItemGroupOptions`：

- `header?: ResourceStr | CustomBuilder`：分组标题；未设置时不显示标题。
- `footer?: ResourceStr | CustomBuilder`：分组尾部信息；未设置时不显示尾部。
- API 26.0.0 起，`MenuItemGroup` 支持 `WithTheme`。

## ContextMenu

`ContextMenu` 用于在页面范围内关闭通过 `bindContextMenu` 绑定的菜单。

```ts
ContextMenu.close()
```

边界：

- 起始版本：API version 8。
- API 18 起废弃，建议使用 `UIContext.getContextMenuController()` 获取 `ContextMenuController` 实例，再调用替代方法 `close`。
- API 12 起，可通过 `UIContext.getContextMenuController` 明确 UI 执行上下文。
- API09 明确建议在 API 12 及以上优先使用 `this.getUIContext().getContextMenuController().close()`，以便在多窗口场景明确要关闭的 UI 上下文。

## 相邻技能

- HDS 侧边菜单 `HdsSideMenu` 路由到 `harmonyos-ui-design-kit`。
- 文本选择菜单 `SelectionMenu` 路由到 `harmonyos-system-preset-components` 或文本相关 skill。
- 复杂菜单动效、菜单预览和业务状态管理可联动动画或组件封装技能。
- 服务协同 `createCollaborationServiceMenuItems` 需在 `Menu` 内调用，主流程路由到 `harmonyos-service-collaboration-kit`。
