# 通用事件总览

## 基本规则

- 通用事件用于监听组件与输入设备、焦点、拖拽、无障碍、生命周期和区域变化的交互。
- 多数事件返回 `T`，表示返回当前组件，可继续链式调用。
- 多数事件系统能力为 `SystemCapability.ArkUI.ArkUI.Full`。
- 文档中未标注单独起始版本的通用事件，应按对应模块的首批支持版本理解；后续新增能力以文档中的起始版本、元服务 API 与模型约束为准。

## 冒泡与消费

- 触摸事件和鼠标事件默认冒泡，可能被多个组件消费。
- 支持 `stopPropagation()` 的事件对象可阻止事件冒泡。
- 部分按键事件使用 `Callback<KeyEvent, boolean>`，回调返回 `true` 表示事件已被处理或消费。
- `onKeyPreIme` 返回 `true` 时，会拦截后续 `keyboardShortcut`、输入法事件、`onKeyEventDispatch`、`onKeyEvent`。
- `onKeyEventDispatch` 返回 `true` 时，表示该按键事件已消费，不会冒泡给父组件。

## 坐标系

事件对象中常见坐标字段需要区分：
- `x/y`：事件响应组件坐标系。
- `windowX/windowY`：当前应用窗口坐标系。
- `displayX/displayY`：当前应用屏幕坐标系。
- `globalDisplayX/globalDisplayY`：全局坐标系。
- `screenX/screenY`：旧字段，已废弃时应使用 `windowX/windowY`。

## 历史点

- 触摸、鼠标、轴事件中存在历史点能力，用于获取当前帧中未直接作为主事件返回的历史输入点。
- 历史点适合平滑绘制、轨迹分析、手势识别、速度计算和减少事件处理频率。
- 历史点接口通常只能在对应事件回调中调用。

## 版本与模型约束

- 部分事件对象字段从较高 API 版本开始支持，例如全局坐标、历史点、实时位置获取等。
- 标注“模型约束：仅 Stage 模型”的能力，不应在非 Stage 模型方案中使用。
- 标注“元服务 API”的能力，只有达到文档声明版本后才能在元服务中使用。

## 输出建议

回答事件问题时应包含：
- 事件名称与签名。
- 触发时机。
- 是否冒泡或可消费。
- 关键事件对象字段。
- Stage、元服务、API 版本限制。
- 与相邻专题技能的边界。

## API04 事件处理限制

- `preventDefault()` 不是通用拦截手段。触摸事件中仅 `Hyperlink` 明确支持；点击事件中明确支持 `RichEditor` 与 `Hyperlink`。不支持的组件调用会抛出 `100017`，且不支持异步调用或 Modifier 入口。
- `onKeyPreIme` 返回 `true` 后，会阻止 `keyboardShortcut`、输入法事件、`onKeyEventDispatch` 和 `onKeyEvent`；`onKeyEventDispatch` 返回 `true` 后不会再向父组件冒泡。
- `screenX/screenY` 是旧窗口坐标字段，触摸、鼠标和点击相关对象中均应以 `windowX/windowY` 作为新代码首选。
- 事件对象的实时相对位置和历史点属于高版本可选能力；调用前需要校验方法存在，不能假定所有目标 API 都可用。

## 通用约束表达

回答时按每个具体 API 保留原文声明的起始版本、设备类型、元服务和 Stage 模型限制。不得因同一章节中存在高版本能力，就把整个事件模块推断为仅支持该版本。
