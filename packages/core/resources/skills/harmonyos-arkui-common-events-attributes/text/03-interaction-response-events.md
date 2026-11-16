# 交互响应事件

## 点击事件

### `onClick`

签名：`onClick(event: (event: ClickEvent) => void): T`

用途：
- 组件被点击时触发。
- 可获取点击位置、目标组件信息、事件来源和部分设备上下文。
- 若需要阻止默认行为或冒泡，必须检查对应事件对象是否支持相关方法。

注意：
- 点击事件适合普通点击响应。
- 如果需求涉及按压态视觉变化，可同时参考交互属性、动态属性或动画技能。
- 如果需求涉及复杂手势组合，应转到手势或动画相关专题。

## 拖拽事件

拖拽能力包含拖起、进入、移动、离开、释放、结束、拖拽前状态和悬停检测。

### `onDragStart`

签名：`onDragStart(event: (event: DragEvent, extraParams: string) => DragItemInfo | void): T`

用途：
- 组件开始拖拽时触发。
- 可返回拖拽项预览信息，或通过 `DragEvent.setData()` 设置拖拽数据。
- 可配合 `DragItemInfo`、`PreviewConfiguration` 定义拖拽预览图。

### `onDragEnter`

用途：
- 拖拽对象进入可落入组件区域时触发。

### `onDragMove`

用途：
- 拖拽对象在可落入区域移动时触发。

### `onDragLeave`

用途：
- 拖拽对象离开可落入组件区域时触发。

### `onDrop`

签名：`onDrop(event: (event: DragEvent, extraParams: string) => void, options?: DropOptions): T`

用途：
- 组件作为拖拽释放目标时，拖拽在本组件范围内停止后触发。
- 如果未主动调用 `event.setResult()` 设置结果，系统支持默认拖入的组件以系统处理结果为准，其它组件按数据接收成功处理。
- 可通过 `dropOptions` 配置落入过程参数。

### `onDragEnd`

用途：
- 拖拽结束后触发。
- `onDragEnd` 中的事件信息不包括拖拽点坐标。
- `extraParams` 是 JSON 字符串，需要解析后使用。

### `onPreDrag`

签名：`onPreDrag(callback: Callback<PreDragStatus>): T`

用途：
- 在手势拖拽发起前的不同阶段触发。
- 不支持在鼠标拖拽中触发。
- 从 API version 20 开始支持在 `attributeModifier` 中调用。

### `onDragSpringLoading`

用途：
- 为具有悬停检测功能的拖拽响应目标设置回调。
- 拖拽对象悬停在目标上时触发。
- 同一时刻只有一个目标可成为响应方，子组件始终具有更高响应优先级。
- `callback` 为 `null` 时禁用悬停检测。

## 拖拽事件对象与数据

`DragEvent` 关键能力：
- `setData(unifiedData: UnifiedData): void`：设置拖拽数据。
- `getData(): UnifiedData`：获取拖拽数据。
- `getSummary(): Summary`：获取拖拽数据概要。
- `setResult()` / `getResult()`：设置和读取拖拽结果。
- `useCustomDropAnimation`：是否禁用系统默认落位动效并使用自定义落位动效。
- `executeDropAnimation()`：执行自定义落位动效。
- `autoHideComponentUniqueIds`：设置拖拽过程中自动隐藏的组件 `uniqueId`。
- `dragBehavior`：切换复制和剪贴模式的角标显示状态。
- `startDataLoading()`：用于拖拽异步获取数据。

拖拽限制：
- 文本类组件选中文本的拖拽不支持自定义预览图；`onDragStart` 与菜单预览同时使用时，预览及菜单项的自定义内容不支持拖拽。
- `CustomBuilder` 形式的拖拽预览不支持全局 builder；其中 `Image` 如需在本次预览中显示，原文建议使用同步加载。
- `onPreDrag` 不会在鼠标拖拽中触发；`getDisplayId()` 不支持在 `onDragEnd` 阶段调用。
- `getX/getY` 已废弃时应分别改用 `getWindowX/getWindowY`。

错误码：
- `190001`：Data not found。
- `190002`：Data error。
- `190003`：Operation not allowed for current phase。
- `401`：参数错误。

## 焦点事件

### `onFocus`

用途：
- 组件获焦时触发。
- 适合处理焦点态样式、键盘操作准备、TV/PC/2in1 焦点导航。

### `onBlur`

用途：
- 组件失焦时触发。
- 适合恢复焦点态样式、提交或清理输入状态。

## 悬浮事件

### `onHover`

用途：
- 鼠标、触控板等指针设备进入或离开组件悬浮区域时触发。
- 常用于 PC/2in1 hover 样式、提示和悬浮反馈。

### `onHoverMove`

用途：
- 指针在组件悬浮区域内移动时触发。
- 可读取 `HoverEvent` 中的坐标与来源信息。

限制：
- 悬浮事件支持外接鼠标和触控板；部分手写笔是否可触发由硬件能力决定。

## 组件快捷键事件

用于为组件绑定或解除快捷键。

注意：
- 快捷键应避免与系统快捷键冲突。
- 按键前置拦截、输入法事件和按键分发顺序需要结合 `onKeyPreIme`、`onKeyEventDispatch`、`onKeyEvent` 判断。
- 快捷键模块仅 Stage 模型可用，不能把组件快捷键等同于系统全局快捷键。

## 键盘判断事件

### `onNeedSoftkeyboard`

用途：
- 用于判断是否需要软键盘接续。
- 适合输入场景中对软键盘行为进行控制。
