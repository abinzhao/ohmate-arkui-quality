# UIContext 交互控制器（API01）

来源：历史文档快照（原文已下线，需按事实来源裁决链复核）的 `UIContext.DragController`、`FocusController`、`CursorController` 与本地输入事件监控接口。

## 主动拖拽：DragController

主动拖拽与组件的 `onDragStart` 不同：应用在收到触摸、长按等事件后，可通过当前 UI 实例的 `getDragController()` 自主决定发起时机、拖拽预览与携带数据。

优先调用：

```ts
this.getUIContext().getDragController()
```

旧全局 `dragController.executeDrag`、`createDragAction`、`getDragPreview` 从 API version 18 开始废弃。

### 核心接口

| 接口 | 说明 |
| --- | --- |
| `executeDrag(custom, dragInfo)` | 直接发起单对象主动拖拽，支持 Promise 或回调结果。 |
| `createDragAction(customArray, dragInfo)` | 创建可监听状态的拖拽 Action，用于多对象背板或需要 `statusChange` 的场景。 |
| `DragAction.startDrag()` | 启动已创建的拖拽。 |
| `DragAction.on/off('statusChange')` | 监听 `STARTED`、`ENDED`。 |
| `getDragPreview()` | 获取拖拽背板对象；可设置前景色或通过 `animate` 执行背板颜色变化。 |
| `cancelDataLoading(key)` | 取消通过 `startDataLoading` 获取的数据传输；仅可在拖拽释放后调用。 |
| `notifyDragStartRequest` | 上报 `WAITING` 或 `READY`，用于数据准备阶段。 |
| `enableDropDisallowedBadge` | 控制目标无法处理拖拽数据时的禁止角标。 |

### DragInfo 与生命周期约束

- `pointerId` 取值为 `0` 至 `9` 的整数。
- `dataLoadParams` 与 `data` 同时设置时，`dataLoadParams` 生效。
- `autoHideComponentUniqueIds` 从 API version 26.0.0 起支持；主动拖拽成功后系统会隐藏指定组件，开发者应在拖拽结束回调中按需恢复显示状态。
- `CustomBuilder` 不能是全局 builder；根组件宽高为 `0` 会导致预览图生成失败。Builder 修改不会同步到当前拖拽预览，只在下一次拖拽生效。
- `DragAction` 未结束时不能再次创建新的 Action。Action 生命周期结束后，其注册回调失效；应在足够长的作用域持有当前 Action，并在每次拖拽前用新对象覆盖旧引用。
- 背板数量过多会影响起拖效率。

拖拽数据、`UnifiedData`、文件 URI、延迟供数和落点传输属于 ArkData / Core File Kit 的协同边界；本切片只维护 ArkUI 起拖控制事实。

## FocusController：焦点控制

通过 `UIContext.getFocusController()` 获取：

- `clearFocus()`：清除当前层级页面焦点。
- `requestFocus(key)`：按组件标识申请焦点。
- `activate(isActive, autoInactive?)` / `isActive()`：控制或查询焦点激活态。
- `setAutoFocusTransfer(isAutoFocusTransfer)`：设置 Router、Navigation、Menu、Dialog、Popup 等页面切换时新页面是否主动获取焦点。
- `setKeyProcessingMode(mode)`：按文档定义设置按键处理模式。

焦点语义、走焦属性和无障碍体验仍以现有焦点切片与无障碍 skill 为准。

## CursorController：鼠标光标

通过 `UIContext.getCursorController()` 获取：

- `restoreDefault()`：恢复默认光标。
- `setCursor(value)`：设置系统 `PointerStyle`。
- `setCustomCursor(value, focusX?, focusY?)`：从 API version 26.0.0 起设置自定义静态 PixelMap 光标。

自定义光标限制：

- 设置在下一帧生效。
- 仅支持静态图片，不支持动图。
- 最大为 `256 x 256px`；超出时本次设置不生效，保持当前光标样式。

## 本地输入事件监控

`UIContext.addLocalInputEventMonitor(eventMask, listener)` 返回系统创建的 `InputEventMonitor`；必须保存该引用，并通过 `removeLocalInputEventMonitor(monitor)` 解除监听。

- 监听仅对当前 UIContext，即当前窗口生效。
- 无效参数返回 `undefined`，表示注册失败。
- 该能力不替代组件 `onTouch`、`onKeyEvent` 或普通手势，优先使用更小范围的组件级事件。

`UIContext.dispatchKeyEvent(node, event)` 可将按键事件分发给指定组件，`node` 为组件 `id` 或节点 `uniqueId`。为保证行为可预测，目标组件必须位于分发组件的子树中；返回值表示分发是否成功。

## 页面像素取整

API version 18 起，`UIContext.setPixelRoundMode(mode)` 和 `getPixelRoundMode()` 用于配置或读取当前页面的像素取整模式。该能力只影响当前 UIContext 的页面，不替代组件尺寸、位置和布局规则。
