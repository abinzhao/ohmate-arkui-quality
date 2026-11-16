# 版本、废弃与错误规则

## 通用版本规则

- 文档中多个模块标注“首批接口从 API version 7/8 开始支持”，后续新增接口会单独标注起始版本。
- 标注“元服务 API”的接口，只有达到文档声明的版本后才能在元服务中使用。
- 标注“模型约束：仅 Stage 模型”的接口或字段，不应在非 Stage 模型方案中使用。
- 标注可选字段时，使用前必须做存在性判断。

## 已废弃字段

### `screenX` / `screenY`

出现位置：
- `TouchObject`
- `MouseEvent`

规则：
- `screenX`、`screenY` 从较早 API 版本开始支持，但从 API version 10 开始废弃。
- 替代字段：`windowX`、`windowY`。

输出要求：
- 不要在新代码中推荐 `screenX/screenY`。
- 如解释旧代码，应说明它们已废弃，并建议迁移到 `windowX/windowY`。

### `clip` / `mask`

规则：
- `clip` 从 API version 12 开始废弃，使用 `clipShape` 替代。
- `mask` 从 API version 12 开始废弃，使用 `maskShape` 替代。
- 替代 API 的形状类型、版本和事件命中差异必须按原文的具体签名判断。

### 其他已废弃入口

- Popup 旧 `placementOnTop` 从 API version 10 开始废弃，使用 `placement` 替代。
- Popup 旧 `maskColor` 从 API version 10 开始废弃，使用 `mask` 替代。
- `StepperAttribute` / `StepperModifier` 从 API version 22 开始废弃，使用 `SwiperAttribute` / `SwiperModifier` 替代。
- `NavigatorAttribute`、`NavRouterAttribute` 及对应 Modifier 从 API version 20 开始废弃，使用 `NavigationAttribute` / `NavigationModifier` 替代。
- `PanelAttribute` / `PanelModifier` 从 API version 20 开始废弃，使用通用属性 `bindSheet` 替代。

## 事件处理标识

### `eventHandleId`

用途：
- 用于事件处理的唯一标识。
- 在使用 `postInputEventWithStrategy` 分发事件时会使用该字段。
- 事件每分发一次字段会增加 `100000`。

限制：
- 多次使用相同 `eventHandleId` 分发事件会导致事件响应异常。
- 仅在构造事件时需要赋值，其余情况开发者无需处理。
- 标注为 Stage 模型限制时，只能在 Stage 模型使用。

## `preventDefault` 限制

规则：
- `preventDefault()` 仅支持部分组件使用。
- 当前文档明确支持组件：`Hyperlink`。
- 不支持的组件调用时会抛出异常。
- 暂不支持异步调用和提供 Modifier 接口。

错误码：
- `100017`：`Component does not support prevent function.`

## 按键事件错误

### `getModifierKeyState`

限制：
- 参数支持功能键：`Ctrl`、`Alt`、`Shift`。
- 不支持手写笔场景。

错误码：
- `401`：参数错误，可能原因包括参数类型错误或参数校验失败。

## 拖拽错误

常见错误码：
- `190001`：Data not found。
- `190002`：Data error。
- `190003`：Operation not allowed for current phase。
- `401`：参数错误。

使用原则：
- `getData()` 获取拖拽数据时必须处理数据缺失或数据错误。
- `startDataLoading()`、`cancelDataLoading()` 等异步数据传输能力应使用 `try/catch` 处理错误。
- 拖拽不同阶段允许的操作不同，不能在不允许阶段调用相关方法。

## 高版本能力提示

文档中以下能力标注为较高版本新增，生成代码前应确认目标 API：
- `getCurrentLocalPosition?()`：触摸、鼠标、轴事件中用于获取相对当前组件实时位置的坐标，起始版本为 26.0.0。
- 鼠标历史点 `getHistoricalPoints?()`：起始版本为 26.0.0。
- 全局坐标 `globalDisplayX/globalDisplayY`：文档标注为较高版本能力。
- 拖拽自动隐藏组件 `autoHideComponentUniqueIds`：起始版本为 26.0.0。

## API 26.0.0 增量

- 输入：`InputEventMonitor`、`InputEventListener`、`InputEventInterceptResult`、`RawInputEventWrapper` 及其类型判断/转换方法。
- 事件和区域：触摸、鼠标、轴的实时本地坐标/鼠标历史点，区域变化相关回调与选项。
- 交互：`enableClickSoundEffect`、`smartGestureShortcut`、`StateStyles.hovered`。
- 弹层：Popup、Tips、ContextMenu、MenuGrid、Sheet 挡位选择及其原文声明的参数。
- 无障碍与扩展：`accessibilityCustomActions`、`applyHoveredAttribute`、`ModifierUtils`、自定义组件上的 `customProperty` 支持、`inspectorLabel`。
- 以上条目不是同一套通用可用能力：必须分别检查具体 API 的 Stage、元服务、ArkTS 卡片和设备限制。

## 输出校验规则

- 新示例不得使用已废弃字段作为首选方案。
- 可选方法调用必须使用存在性判断。
- Stage 限制能力必须明确说明。
- 元服务能力必须说明起始版本。
- 错误码只输出文档定义的错误码，不补充未定义错误。
- `attributeModifier`、复用、弹层或调测标签遇到不支持情况时，不能用其他 API 假定等价替代；应按原文的异常或相邻专项 skill 处理。
