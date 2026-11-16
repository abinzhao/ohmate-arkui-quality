# 基础输入事件

## 触摸事件

### `onTouch`

签名：`onTouch(event: (event: TouchEvent) => void): T`

用途：
- 手指、手写笔或鼠标左键在组件上按下、滑动或抬起时触发。
- 触摸事件默认冒泡，必要时可通过 `TouchEvent.stopPropagation()` 阻止冒泡。
- 鼠标左键按下时也会转换成触摸事件并触发回调。

`TouchEvent` 关键字段：
- `type: TouchType`：触摸事件类型。
- `touches: TouchObject[]`：全部屏幕触点，使用前需校验是否为空。
- `changedTouches: TouchObject[]`：发生变化的触点，使用前需校验是否为空。
- `stopPropagation()`：阻止事件冒泡。
- `preventDefault()`：阻止默认事件，仅部分组件支持；当前支持组件包括 `Hyperlink`，不支持组件调用会抛异常。
- `eventHandleId?: number`：事件处理唯一标识，用于 `postInputEventWithStrategy` 分发事件；多次使用相同值可能导致响应异常。

`TouchObject` 关键字段：
- `x/y`：触摸点相对事件响应组件的坐标。
- `windowX/windowY`：触摸点相对当前应用窗口的坐标。
- `displayX/displayY`：触摸点相对当前应用屏幕的坐标。
- `screenX/screenY`：从 API version 10 开始废弃，使用 `windowX/windowY` 替代。
- `pressedTime`、`pressure`、`width`、`height`、`hand`：较高版本可用，使用前检查版本与可选性。
- `globalDisplayX/globalDisplayY`：全局坐标系坐标。
- `getCurrentLocalPosition?()`：获取触摸位置相对当前组件实时位置左上角的坐标，起始版本为 26.0.0。

历史点：
- `TouchEvent.getHistoricalPoints(): Array<HistoricalPoint>` 获取当前帧历史点。
- `HistoricalPoint` 包含 `touchObject`、`size`、`force`、`timestamp`。

## 鼠标事件

### `onMouse`

签名：`onMouse(event: (event: MouseEvent) => void): T`

用途：
- 组件被鼠标按键点击或鼠标在组件上悬浮移动时触发。
- 目前仅支持通过外接鼠标触发。
- 鼠标事件默认冒泡。

`MouseEvent` 关键字段：
- `x/y`：鼠标位置相对事件响应组件的坐标。
- `button: MouseButton`：鼠标按键。
- `action: MouseAction`：鼠标动作。
- `stopPropagation()`：阻止冒泡。
- `windowX/windowY`、`displayX/displayY`、`globalDisplayX/globalDisplayY`：不同坐标系坐标。
- `screenX/screenY`：从 API version 10 开始废弃，使用 `windowX/windowY` 替代。
- `rawDeltaX/rawDeltaY`：鼠标硬件原始移动增量。
- `pressedButtons?: MouseButton[]`：当前按下的鼠标按键集合。
- `eventHandleId?: number`：事件分发标识。
- `getCurrentLocalPosition?()`：获取鼠标位置相对当前组件实时位置左上角的坐标，起始版本为 26.0.0。
- `getHistoricalPoints?()`：获取当前帧所有鼠标历史点，起始版本为 26.0.0。

版本差异：
- API 26.0.0 之前，`rawDeltaX/rawDeltaY` 不是鼠标硬件原始移动数据，而是按系统显示大小比例缩小后的数据。
- 从 API 26.0.0 开始，`rawDeltaX/rawDeltaY` 才表示鼠标硬件原始移动数据。

## 轴事件

### `onAxisEvent`

签名：`onAxisEvent(event: (event: AxisEvent) => void): T`

用途：
- 处理鼠标滚轮、触控板等轴向输入。
- 可读取垂直轴、水平轴、捏合轴等输入值。
- 适合滚轮、缩放、轨迹分析和输入设备精细交互。

常用能力：
- 获取垂直轴值。
- 获取水平轴值。
- 获取捏合轴缩放值。
- 判断是否存在指定轴类型。
- 获取实时位置和历史点时需检查 API 版本与可选性。

`AxisEvent` 中的 `getCurrentLocalPosition?()` 从 API 26.0.0 开始支持；不可将其作为低版本必有方法调用。

## 按键事件

### `onKeyEvent`

签名一：`onKeyEvent(event: (event: KeyEvent) => void): T`

签名二：`onKeyEvent(event: Callback<KeyEvent, boolean>): T`

用途：
- 组件获焦后，物理键盘、遥控器等按键动作触发回调。
- 默认不可获焦组件如 `Text`、`Image`，需要先设置 `focusable(true)` 后使用按键事件。
- `Callback<KeyEvent, boolean>` 版本返回 `true` 表示事件已处理。

### `onKeyPreIme`

签名：`onKeyPreIme(event: Callback<KeyEvent, boolean>): T`

用途：
- 组件获焦后，按键动作优先触发该回调。
- 返回 `true` 时，后续 `keyboardShortcut`、输入法事件、`onKeyEventDispatch`、`onKeyEvent` 不再触发。

### `onKeyEventDispatch`

签名：`onKeyEventDispatch(event: Callback<KeyEvent, boolean>): T`

用途：
- 对应组件收到按键事件时触发，事件不会分发给子组件。
- 返回 `true` 时，按键事件已消费，不会冒泡给父组件。
- 从 API version 23 开始支持构造 `KeyEvent` 进行分发；API version 22 及之前不支持构造，只支持分发已有按键事件。

`KeyEvent` 关键字段：
- `type: KeyType`、`keyCode: number`、`keyText: string`、`keySource: KeySource`、`deviceId: number`。
- `metaKey`、`timestamp`、`stopPropagation()`。
- `intentionCode`：按键意图。
- `unicode`：按键 Unicode 码值，支持非空格基本拉丁字符，组合键场景返回当前按键码值。
- `isNumLockOn`、`isCapsLockOn`、`isScrollLockOn`：锁定状态。
- `getModifierKeyState?(keys: Array<string>): boolean`：获取 `Ctrl`、`Alt`、`Shift` 等功能键状态，不支持手写笔场景。

限制：
- `unicode` 仅支持非空格基本拉丁字符 `0x0021-0x007E`；不支持的字符为 `0`。
- `getModifierKeyState` 的参数错误会抛出 `401`，不能将手写笔输入推断为可用场景。

## 表冠事件与焦点轴事件

- `onDigitalCrown`：用于监听可穿戴设备表冠输入。
- `onFocusAxisEvent`：用于监听焦点轴输入。
- 使用前必须检查目标设备类型、API 版本和文档约束。

## API 26.0.0 输入补充

- `TouchObject.getCurrentLocalPosition?()`、`MouseEvent.getCurrentLocalPosition?()`、`AxisEvent.getCurrentLocalPosition?()` 都是 API 26.0.0 起的 Stage 模型能力。
- `MouseEvent.getHistoricalPoints?()` 与 `MouseHistoricalPoint` 同样从 API 26.0.0 起支持。
- 使用这些可选方法时，应先判空；未定义时不能以旧字段或自定义坐标计算伪造等效结果。
