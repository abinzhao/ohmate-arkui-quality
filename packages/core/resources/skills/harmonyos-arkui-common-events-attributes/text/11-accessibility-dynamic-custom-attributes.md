# 无障碍、动态属性与自定义属性

## 无障碍属性

能力范围：
- 设置无障碍文本和无障碍说明。
- 设置无障碍组。
- 设置首焦点和组件的下一个焦点。
- 设置无障碍组件类型和文本提示信息。
- 设置屏幕朗读滚动和焦点绿框绘制。
- 设置无障碍聚合功能下的子组件状态和操作接管。
- 设置无障碍组件状态播报信息。
- 设置无障碍操作选项修改组件滚动步长。

边界：
- 本技能只说明通用属性入口。
- 读屏语义设计、适老化、大字体、焦点顺序、虚拟节点等完整适配应转到 `harmonyos-accessibility-aging`。
- API 26.0.0 的 `accessibilityCustomActions` 是通用属性入口；动作语义、读屏文案和可用性仍须由无障碍专题校验。

## 动态属性设置

用途：
- 组件绑定 Modifier 后动态切换属性。
- 文档示例包含切换背景颜色、按压态、获焦样式、禁用状态、选中状态等。

注意：
- 自定义 Modifier 不支持感知 `@State` 装饰的状态数据变化时，应根据文档说明处理。
- Modifier 和自定义 Modifier 的属性可同时生效时，需要关注覆盖顺序和最终效果。

边界：
- 通用动态属性入口在本技能处理。
- `AttributeModifier`、`AttributeUpdater`、`ContentModifier` 机制细节应转到 `harmonyos-custom-ability`。
- 公共样式封装应转到 `harmonyos-arkui-component-encapsulation`。

限制：
- `attributeModifier` 不支持嵌套使用；不支持、未实现或 Builder/Modifier 形式不支持的属性，原文会抛出 `Method not implemented.`、`is not callable.` 或 `Builder is not supported.`。
- API04 中标明废弃的 `StepperAttribute`、`NavigatorAttribute`、`PanelAttribute` 等不能作为新增实现方案；`PanelAttribute` 应迁移到通用 `bindSheet` 入口。
- API 26.0.0 新增 `applyHoveredAttribute` 和部分组件 Modifier 类型，只能在原文列出的 Attribute/Modifier 支持范围内使用。

## 动态手势设置

用途：
- 动态绑定手势。
- 动态绑定手势组。

边界：
- 本技能只处理通用属性入口。
- 复杂手势识别、手势与动画衔接、手势冲突处理应转到动画或手势相关专题。

限制：
- `gestureModifier` 不支持自定义组件，也不支持在 `attributeModifier` 中调用。

## 自定义绘制设置

用途：
- 通过 `DrawModifier` 进行自定义绘制。
- 通过 `DrawModifier` 对容器前景进行自定义绘制。

边界：
- 本技能只说明通用属性入口。
- `DrawModifier` 的完整接口、绘制上下文和自定义绘制模式应转到 `harmonyos-custom-ability`。

限制：
- `drawModifier` 不支持在 `attributeModifier` 中调用。

## 自定义内容

用途：
- 设置组件自定义内容。
- 适用于文档定义的支持自定义内容场景。

边界：
- 如果涉及 `ContentModifier` 替换内容区，应转到 `harmonyos-custom-ability`。

## 自定义属性设置

能力范围：
- 系统组件设置自定义属性。
- 自定义组件设置自定义属性。

使用原则：
- 自定义属性应有明确用途，避免将业务状态散落在组件属性中。
- 类型必须显式定义，避免对象字面量类型、`any` 或 `unknown`。
- API 26.0.0 之前自定义组件不支持设置自定义属性；新增实现的状态仍必须使用状态管理 V2，而不是把业务状态放入 `customProperty`。

## 动态SymbolGlyphModifier属性设置

用途：
- 动态设置 `SymbolGlyphModifier` 相关属性。

边界：
- 涉及 HDS 图标、Symbol 注册和 UI Design Kit 能力时，应同步检查 `harmonyos-ui-design-kit`。

## 属性操作工具

用途：
- 使用文档定义的属性操作工具处理组件属性。

注意：
- 只使用文档定义的工具和参数。
- 如果文档未覆盖目标属性的操作方式，必须说明“文档未定义，当前技能不实现”。
- `ModifierUtils` 从 API 26.0.0 起提供组件实例类型判断入口；其用法和 AttributeModifier 实现机制转 `harmonyos-custom-ability`。

## 复用标识

- `reuseId(id: string): T` 从 API version 10 起用于划分 `@Reusable` 自定义组件复用组，仅 Stage 模型可用，且不支持在 `attributeModifier` 中调用。
- 复用组划分、复用池、冻结和复用生命周期转 `harmonyos-arkui-component-reuse`。

## 复用选项

- `reuse(options: ReuseOptions): T` 从 API version 18 起为 `@ReusableV2` 的 V2 自定义组件设置复用选项，仅 Stage 模型可用，且不支持在 `attributeModifier` 中调用。
- 未指定或返回空字符串时，复用标识默认使用自定义组件名；API 26.0.0 起，非字符串字面量回调的实际返回值才可作为复用标识。
- 本技能只记录入口与限制，不定义复用策略、复用池或生命周期。

## 工具栏设置

- `toolbar(value: CustomBuilder): T` 从 API version 20 起为固定标题栏创建由 `ToolBarItem` 构成的工具栏，仅 Stage 模型可用，且不支持 `attributeModifier`。
- 仅支持 `NavigationMode.Split` 场景和单行布局；CustomBuilder 不由 `ToolBarItem` 构成时不生效，元素总宽度超过可用空间会被截断。
- `ToolBarItem` 以及系统预置 ToolBar 的边界转对应专项 skill。

## 节点调测标签

- `inspectorLabel(label)` 从 API 26.0.0 起作为节点调测标签，标签需在整个应用内保持唯一；重复调用以最后设置值为准，传入 `undefined` 清除标签。
- 该标签仅用于调测标识，不能作为业务组件标识或测试 `id` 的替代。
