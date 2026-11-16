# Web 渲染、布局与网页交互

## 渲染模式

Web 组件支持异步和同步两种渲染模式：

| 模式 | 页面模型 | 原文限制与适用场景 |
| --- | --- | --- |
| `RenderMode.ASYNC_RENDER` | Web 作为图形 surface 节点独立送显 | 默认模式；适合 Web 作为页面主体。高度不能超过 7,680px，超过可能白屏。 |
| `RenderMode.SYNC_RENDER` | Web 作为图形 canvas 节点跟随系统组件送显 | 适合 Web 与其他 ArkUI 组件共同滚动的超长内容；不支持 DSS 合成；高度最大 500,000px。 |

两种模式不支持动态切换。选择模式时同时考虑 Web 高度、是否与 ArkUI 组件共同滚动、DSS 约束和功耗。

## 自适应页面内容布局

`layoutMode(WebLayoutMode.FIT_CONTENT)` 使 Web 组件高度随网页内容自适应，适合文章、长页面和 Web 内容与评论/工具栏共同滚动的场景。

原文明确的约束：

- 建议使用 `RenderMode.SYNC_RENDER`；
- 建议关闭过滚动：`overScrollMode(OverScrollMode.NEVER)`；
- `keyboardAvoidMode(RESIZE_CONTENT)` 在该模式下不生效；
- 不支持页面手势缩放；
- 不支持通过 Web 组件 `height` 属性修改高度；
- 只支持按内容自适应高度，不支持自适应宽度；
- 不支持瀑布流页面。

若设置 FIT_CONTENT 后出现滚动条、白屏或页面消失，重点检查：

- 是否使用同步渲染；
- H5 是否配置 `meta viewport`；
- 核心 DOM 高度是否为 0；
- 首个高度 CSS 是否使用 `vh`，导致 Web 自适应布局计算冲突。

## 滚动与嵌套滚动

### 页面滚动

Web 页面可由触屏、触摸板、鼠标滚轮、ArkTS controller 或 H5 JavaScript 控制：

- `scrollTo(x, y)`：滚动到绝对位置；
- `scrollBy(deltaX, deltaY)`：滚动指定偏移量；
- `pageUp(top)`、`pageDown(bottom)`：按半个视口或页面边界滚动；
- `getPageOffset()`：获取页面滚动偏移；
- `getPageHeight()`：获取页面内容高度；
- `backToTop(true)`：支持点击状态栏回到顶部并打断抛滑。

### 嵌套滚动方案

Web 组件嵌入 `Grid`、`List`、`Scroll`、`Swiper`、`Tabs`、`WaterFlow`、`Refresh` 或 `bindSheet` 等滚动容器时，可选择：

1. 使用 Web 的 `nestedScroll` 属性设置父/子优先级；
2. 由父滚动组件统一接收偏移量，再按 Web、Scroll、List 的边界分发。

复杂业务需要自行控制各区域滚动时使用第二种方案。原文中的关键操作包括：

- `setScrollable(false, webview.ScrollType.EVENT)` 禁止 Web 自身滚动；
- 使用 `onGestureRecognizerJudgeBegin` 拒绝 Web 内置 PAN 手势；
- 用 `getPageOffset().y`、Web 高度和 `getPageHeight()` 判断顶部/底部；
- 用 `scrollBy(0, offset)` 将剩余偏移量派发给 Web；
- 必要时设置 `bypassVsyncCondition(WebBypassVsyncCondition.SCROLLBY_FROM_ZERO_OFFSET)`；
- 通过 `onScrollFrameBegin` 返回 `offsetRemain: 0` 让父 Scroll 不消费当前偏移。

API version 26.0.0 之前，父组件优先滚动场景的惯性滚动可能在父组件到边界后中断 Web 滚动；低版本需要使用父组件统一派发方案。

API version 26.0.0 起，`enableScrollDirectionalLock(value, type)` 可控制网页滑动方向锁定：

- `ScrollDirectionalLockType.ALL`：所有场景启用方向锁定；
- `ScrollDirectionalLockType.NESTED_SCROLL`：仅嵌套滚动场景启用；
- 不调用时，嵌套滚动默认支持方向锁定；
- 需要同时验证 Web 内滚动、父容器边界、鼠标和触控板输入。

## 软键盘

### W3C 输入属性

网页输入框支持 W3C `type`、`inputmode` 和 `enterkeyhint`。这些属性影响输入校验、键盘类型和回车键语义，不等价于 ArkUI `TextInput` 的 API。

### 自动拉起软键盘

页面加载后可通过 `runJavaScript` 让网页输入框获焦，再调用 `inputMethod.getController().showTextInput()` 拉起键盘。

### 避让模式

UIContext 的键盘模式：

- `KeyboardAvoidMode.RESIZE`：应用窗口高度压缩，ArkUI 重新布局；
- Offset 模式或默认模式：窗口高度不变，由 Web 组件自己的避让模式处理。

Web 组件提供：

- `RESIZE_VISUAL`：只调整可视视口；
- `RESIZE_CONTENT`：调整可视视口和布局视口；
- `OVERLAYS_CONTENT`：不调整视口，获焦输入框不自动滚动到可视区域。

`Web.keyboardAvoidMode` 的优先级高于 W3C `virtualKeyboard.overlayContent`。Web 嵌套滚动场景建议不要使用 `RESIZE_VISUAL` 或 `RESIZE_CONTENT`。需要完全不避让时可使用 `expandSafeArea`。

### 自定义键盘

通过 `onInterceptKeyboardAttach` 在软键盘拉起前决定：

- 使用系统默认键盘；
- 使用带指定 Enter 键类型的系统键盘；
- 使用自定义 Builder 键盘。

自定义键盘需要保存 `WebKeyboardController`，通过其执行插入、前后删除、发送功能键和关闭键盘等操作。原文列出的 Enter 类型包括 `UNSPECIFIED`、`GO`、`SEARCH`、`SEND`、`NEXT`、`DONE`、`PREVIOUS`。

API version 26.0.0 起，`keyboardAppearance(WebKeyboardAppearanceMode)` 控制 Web 输入框键盘外观。未设置时跟随系统沉浸式模式；它只定义 Web 输入法外观入口，不替代 `harmonyos-text-input-skill` 的输入组件 API。

## 焦点

应用侧：

- `requestFocus()` 主动请求 Web 组件获焦；
- `focusable` 控制 Web 是否可获焦；
- `onFocus` / `onBlur` 观察组件焦点变化。

网页侧：

- `focus` / `blur` 事件；
- `tabindex` 管理网页元素走焦顺序；
- `autofocus` 在页面加载或对话框显示时让元素获焦，每个文档或对话框最多一个元素应获焦。

页面切换、Navigation、应用前后台、组件移除、`focusable/enabled/visibility` 变化、弹出菜单和输入框加载都可能导致焦点转移。需要同时验证 ArkUI 焦点链和网页 W3C 焦点事件。

## ArkWeb 手势与 ArkUI 手势

- **ArkWeb 手势**：Web 接收触摸事件后自动识别，作用于网页；包括 Tap、LongPress、Scroll、Fling、Pinch 等；
- **ArkUI 手势**：Web 作为通用组件接收 ArkUI 手势，作用于 Web 组件本身。

ArkWeb 会消费部分 ArkUI 手势。需要应用侧处理时，按 ArkUI 手势冲突规则拦截；需要阻止 Web 接收触摸时，可禁止触摸分发或发送 TouchCancel。

网页拖拽不是 ArkUI 组件拖拽。网页拖拽事件与 H5 W3C 规则相关，应用侧不要在 `onDragStart` 中抢占流程，否则可能导致 H5 事件、预览图和拖拽数据异常。

## 网页缩放

- `zoomAccess(false)` 禁止网页手势缩放；
- H5 `meta viewport` 中 `user-scalable=no`、`minimum-scale`、`maximum-scale` 也会影响缩放；
- PC/2in1 上 viewport 标签不生效，禁用手势缩放应使用 `zoomAccess(false)`；
- `forceEnableZoom(true)` 使手势缩放不受 `user-scalable=no` 和 scale 范围限制；
- `zoomControlAccess(false)` 禁止 Ctrl 加减、Ctrl 鼠标滚轮/触摸板缩放；
- `onScaleChange` 监听网页比例变化；
- `initialScale` 设置初始比例；
- `zoomIn` 放大 25%，`zoomOut` 缩小 20%；
- `zoom(factor)` 按当前比例调整，入参需大于 0，1 表示默认加载比例。

API version 26.0.0 起，`enableDrag(false)` 可关闭网页拖拽，默认启用网页拖拽。网页拖拽属于 H5 行为，不要将其与 ArkUI `DragController` 直接混用。

API version 26.0.0 起，`scrollbarLayoutPolicy()` 可选择滚动条跟随网页 CSS `direction`（`CONTENT`）或系统语言方向（`SYSTEM`），需要联动 RTL/LTR 和多端布局验证。

## 网页弹框

网页的 `window.alert`、`window.confirm`、`window.prompt` 没有 ArkWeb 默认应用弹框，需要应用通过 `onAlert`、`onConfirm`、`onPrompt` 创建 ArkUI/HDS 弹框并调用对应 `JsResult`：

- Alert：`handleConfirm` 或 `handleCancel`；
- Confirm：确认或取消分别回传布尔结果；
- Prompt：确认时 `handlePromptConfirm(value)`，取消时 `handleCancel`。

弹框必须处理取消、返回、焦点和键盘，避免网页因未完成结果回调而持续阻塞。

## 模拟点击检测

从 API version 23 起，H5 可调用 `window.detectSimulatedClickRiskEnhanced(algorithm, nonce, version)`：

- 当前仅支持 Phone；
- 30 秒最多调用 10 次，每个应用每台设备每天最多 20 次；
- `algorithm` 当前支持 `0`，表示 SHA256withECDSA；
- `nonce` 数组长度 24-80，元素范围 -128 至 127；
- `version` 当前支持 1；
- Promise 成功返回 Base64URL 编码的 JWS，失败通过 `code` 和 `message` 返回错误。

返回结果需要在应用服务器侧验证 JWS 证书链、签名和 Payload，不能只在客户端读取 `riskDecision` 后直接信任。
