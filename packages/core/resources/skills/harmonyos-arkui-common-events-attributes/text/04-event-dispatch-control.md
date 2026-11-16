# 事件分发控制

## 自定义事件拦截

### `onTouchIntercept`

签名：`onTouchIntercept(callback: Callback<TouchEvent, HitTestMode>): T`

用途：
- 在父组件或容器层面对触摸事件进行拦截控制。
- 适合需要控制子组件是否继续接收触摸事件的场景。

使用原则：
- 先判断需求是否只是阻止冒泡；如果只是阻止冒泡，优先使用事件对象上的 `stopPropagation()`。
- 需要改变触摸事件分发策略时，再使用自定义事件拦截能力。
- 输出示例时应明确事件是否继续向子组件或父组件传递。
- 回调中的 `TouchEvent.touches` 使用前必须校验是否为空。

## 自定义事件分发

### `onChildTouchTest`

签名：`onChildTouchTest(event: (value: Array<TouchTestInfo>) => TouchResult): T`

用途：
- 自定义子组件触摸测试与分发策略。
- 文档示例包含 `FORWARD_COMPETITION`、`FORWARD`、`DEFAULT` 等派发策略。

适用场景：
- 父子组件触摸区域重叠，需要控制命中和竞争关系。
- 多层容器中需要将事件转发给指定子组件。
- 需要实现透明穿透、转发或默认派发策略。

注意：
- 触摸测试和事件分发会影响组件响应顺序，修改前应确认父子层级和命中区域。
- 如果需求是设置组件自身触摸热区，应优先查看 `responseRegion`、`responseRegionList` 和触摸测试属性。
- `TouchTestInfo` 仅包含通过 `id` 设置标识的子节点；`FORWARD_COMPETITION` 和 `FORWARD` 都要求返回目标子节点 `id`，未返回时按 `DEFAULT` 处理。

## 全局基础输入事件监听

用途：
- API 26.0.0 起，通过 `UIContext.addLocalInputEventMonitor(eventMask, listener)` 在事件分发到 UI 框架前统一监听本地输入。
- 返回的 `InputEventMonitor` 是系统创建的空标识对象，必须保存，用于调用 `removeLocalInputEventMonitor(monitor)` 解除监听。
- `InputEventListener` 仅封装 `MouseEvent`、`TouchEvent`、`KeyEvent`；通过 `RawInputEventWrapper.isMouseEvent/isTouchEvent/isKeyEvent` 判断类型，再通过对应 `asXxxEvent()` 获取对象。
- 回调返回 `InputEventInterceptResult`：`CONTINUE` 允许继续传递，`BLOCK` 阻止传递到 UI 框架。

边界：
- 不应将全局监听作为普通组件点击、触摸、键盘输入的默认方案。
- 若组件本身可通过 `onTouch`、`onMouse`、`onKeyEvent` 等处理，应优先使用组件级事件。
- 监听器在 UI 线程同步执行；不得在回调中执行复杂计算、网络请求或其他耗时操作。
- 此阶段事件的 `target`、组件相对坐标、`getCurrentLocalPosition`、`stopPropagation`、`preventDefault`、`getHistoricalPoints`、`metaKey` 与 `getModifierKeyState` 无法提供有效值。
- 该能力仅 Stage 模型，且从 API 26.0.0 起支持元服务。

## 事件分发选择建议

| 需求 | 推荐能力 |
|---|---|
| 阻止当前事件继续冒泡 | `stopPropagation()` |
| 拦截子组件触摸事件 | `onTouchIntercept` |
| 自定义子组件触摸测试与分发 | `onChildTouchTest` |
| 跨组件或全局输入监听 | 全局基础输入事件监听 |
| 修改触摸响应区域 | `responseRegion` / `responseRegionList` |
| 控制命中测试穿透或阻断 | 触摸测试控制属性 |

## 输出要求

- 必须明确事件是否冒泡、是否继续分发给子组件、是否阻断父组件处理。
- 必须说明该能力是否会影响父子组件交互顺序。
- 文档未定义的分发策略不得补充。
