# 多态样式、弹窗、菜单与模态入口

## 多态样式

用途：
- 为组件设置不同状态下的样式。
- 文档示例包含 `Text`、`Radio`、`Builder` 多态样式。

使用原则：
- 多态样式适合普通状态差异。
- 若需要跨页面复用样式，应转到 `harmonyos-arkui-component-encapsulation` 查看 `AttributeModifier` 封装。

## Popup控制

能力范围：
- 弹出不同类型气泡。
- 设置气泡文本样式。
- 设置气泡样式。
- 设置气泡动效。
- 为气泡添加事件。
- 拦截气泡退出事件。
- 设置内外描边线性渐变。
- 设置避让绑定组件模式。
- 设置系统材质视觉效果。

边界：
- 本技能只作为通用属性入口说明。
- 若需求是完整气泡提示方案、软键盘避让、中轴避让、全局 Popup 等，应转到 `harmonyos-popup-skill`。

关键限制：
- `bindPopup` 不支持在 `attributeModifier` 中调用；输入法类型窗口中不支持 `showInSubWindow: true` 的 Popup。
- 自定义 Popup 内不能再次弹出 Popup；CustomBuilder 下第一层容器使用 `position` 会导致气泡不显示。
- API 26.0.0 新增的模糊、背景效果、层级等参数必须按 `PopupOptions` / `CustomPopupOptions` 的原文签名判断，不能跨不同 Popup 重载混用。

## Tips控制

用途：
- 控制悬浮气泡的显示和消失。
- 支持多个悬浮气泡显示和消失。
- 支持系统材质视效。

边界：
- 复杂提示策略、样式规范和避让逻辑应结合 Popup 或设计校验技能。

限制：
- `bindTips` 仅是通用属性入口；API 26.0.0 新增参数、预览器支持和设备差异以原文为准。

## 菜单控制

能力范围：
- 弹出普通菜单。
- 弹出自定义菜单。
- 长按弹出菜单。
- 右键弹出指向型菜单。
- 长按弹出菜单截图预览样式。
- 自定义预览样式。
- 状态变量控制弹出菜单。
- 菜单和预览动效。
- `symbol` 类型图标。
- 一镜到底动效。
- 自定义背景模糊效果参数。
- 支持抬手打断。
- 设置预览图边框圆角。
- `bindMenu` 生命周期回调。
- 设置菜单蒙层、外描边、带参数的 `CustomBuilder`、按触发方式弹出不同内容。
- 设置菜单避让软键盘、相对绑定组件位置、最大高度、系统材质。

边界：
- 本技能可说明 Menu 通用属性入口。
- 复杂菜单交互设计、动效和业务状态管理应结合弹窗、动画或组件封装技能。

关键限制：
- `bindMenu`、`bindContextMenu` 不支持在 CustomBuilder 中弹出多级菜单；多级菜单应使用 `Menu` 组件实现。
- 受状态变量控制的菜单必须等待页面构建完成再展示；在构建前或构建中设置为显示可能导致位置、形状或展示异常。
- `bindContextMenu` 相关子窗实现不支持输入法类型窗口，也不支持在 `attributeModifier` 中调用。
- API 26.0.0 的 `ContextMenuOptions`、网格样式和系统材质参数仅在原文指定的入口、版本和模型下使用。

## 全屏模态转场

能力范围：
- 使用全屏模态转场。
- 自定义转场动画。
- 上下切换转场。
- 透明度渐变转场。
- 不同效果的自定义转场。
- 全屏模态适配安全区。

边界：
- 通用属性入口在本技能处理。
- 完整全屏模态页面方案应转到 `harmonyos-modal-skill`。

限制：
- `bindContentCover` 不支持横竖屏切换和路由跳转；其 Builder 根节点兼容差异应按原文系统版本判断。

## 半模态转场

能力范围：
- 不同高度的半模态弹窗。
- 设置多个高度挡位。
- 使用边框宽度和颜色。
- 关闭回调函数。
- 内容区刷新时机。
- 压缩模态内容。
- 镜像场景下圆角属性。
- 半模态 Side 侧边样式。
- 半模态 ContentCover 全屏样式。
- 半模态系统材质。

边界：
- 半模态复杂交互、嵌套滚动、中轴避让、全屏沉浸式体验应转到 `harmonyos-modal-skill`。

限制：
- `bindSheet` 不支持路由跳转；离场动效执行期间不能再次拉起。
- `shouldDismiss` 与 `onWillDismiss` 不建议同时注册；需要按关闭操作类型自主决定时，原文建议使用 `onWillDismiss`。
- 半模态使用 `systemMaterial` 时，不建议同时设置可能被材质覆盖的背景、边框或阴影属性。

## ToolBarItem 与 toolbar 通用属性

来源补充：`ToolBarItem` 的组件事实依据历史文档快照（原文已下线，需按事实来源裁决链复核）。

用途：
- `ToolBarItem` 通过 `toolbar` 通用属性为窗口标题栏添加工具栏项。
- 该组件一般配合 `toolbar` 通用属性使用。

关键边界：
- 起始版本：API version 20。
- 模型约束：仅 Stage 模型。
- 系统能力：`SystemCapability.ArkUI.ArkUI.Full`。
- `ToolBarItem` 仅可包含单个子组件。
- `ToolBarItem(options?: ToolBarItemOptions)` 默认在标题栏对应分栏开头位置创建工具栏项。
- `ToolBarItemOptions.placement` 默认值为 `ToolBarItemPlacement.TOP_BAR_LEADING`。
- `ToolBarItemPlacement.TOP_BAR_LEADING` 表示放置在对应顶部栏开头位置。
- `ToolBarItemPlacement.TOP_BAR_TRAILING` 表示放置在对应顶部栏末尾位置。
- `ToolBarItem` 不支持通用属性。

相邻技能：
- 系统预置 `ToolBar` / `ToolBarV2` 路由到 `harmonyos-system-preset-components`。
- `Navigation.toolbarConfiguration` / `NavDestination.toolbarConfiguration` 路由到 `harmonyos-navigation`。

## 路由建议

| 用户意图 | 推荐处理 |
|---|---|
| “这个组件怎么 bindPopup / bindMenu” | 本技能 |
| “做一个完整 Popup 组件/气泡提示方案” | `harmonyos-popup-skill` |
| “做半模态/全模态页面” | `harmonyos-modal-skill` |
| “菜单弹出动画怎么设计” | 本技能 + `harmonyos-animation-skill` |
| “菜单或弹窗是否符合体验规范” | `harmonyos-ux-standard-validator` |
| “通过 toolbar 添加窗口标题栏工具项” | 本技能 |
