# `$$` 与 `!!` 双向绑定

## `$$`

`$$` 为系统组件参数提供变量引用，使变量与组件内部状态保持同步。

- 支持范围、参数名和起始 API 版本以具体组件文档为准。
- 原文列出的典型组件包括 `TextInput`、`TextArea`、`Search`、`Checkbox`、`CheckboxGroup`、`DatePicker`、`MenuItem`、`Radio`、`Rating`、`Slider`、`Swiper`、`Tabs`、`Toggle`、`Select`、`Refresh`、`GridItem`、`ListItem`、`bindSheet` 和 `bindContentCover`。
- 原文列出的多数组件从 API version 10 起支持，`Refresh.refreshing` 从 API version 8 起支持。
- `$$` 的组件参数含义由具体组件决定，例如 `TextInput.text`、`Swiper.index` 和 `bindSheet.isShow`。
- 使用 `$$` 不会改变组件本身的 API 归属；组件参数、事件、设备和版本事实转对应组件 skill。

项目新增代码使用 V2 状态变量作为绑定源；原文中的 V1 状态装饰器只作为兼容事实。

## `!!`

`!!` 是文档定义的双向绑定语法糖。自定义组件场景用于 `@Param` / `@Event` 协议；标准组件只能在组件文档明确声明支持的参数上使用。

- 从 API version 12 起支持。
- 父组件向子组件传入 `value!!` 时，子组件需要有对应的 `@Param value` 和 `@Event $value`。
- 父组件变化会同步给子组件，子组件通过对应事件修改父组件数据源。
- 不支持多层父子组件传递。
- 不支持与显式 `@Event` 混用；从 API version 18 起，相关错误会在编译期校验。
- `!!!`、`!!!!` 等三个或更多感叹号不具备文档定义的双向绑定能力。
- 计算属性是只读的，`@Computed` 属性不能作为 `!!` 双向绑定目标。
- API05 明确 `ContainerReader` 参数、`List.enableEditMode` 与 `Grid.enableEditMode` 支持 `!!`。其中 List/Grid 两项从 API version 26.0.0 起支持，组件编辑模式、回调和设备限制以 `harmonyos-arkui-scrollable-components` 为准。
- API09 明确 `MenuItem.selected` 从 API version 10 起支持 `$$`、从 API version 18 起支持 `!!`；菜单组件参数和事件仍路由到 `harmonyos-arkui-common-events-attributes`。

## 路由边界

- 系统组件支持哪些参数使用 `$$` 或 `!!`：转对应组件 skill。
- 自定义组件输入输出协议：转 `harmonyos-arkui-component-encapsulation`。
- `@Param`、`@Event` 和状态同步语义：留在本技能。
