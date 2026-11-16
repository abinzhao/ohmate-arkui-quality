# 拖拽与焦点补充规则

本切片整理 `ArkUI（方舟UI框架）- 指南03.md` 第 25429 至 28434 行中的通用拖拽和焦点内容。组件专有参数仍以对应组件 skill 为准。

## 手势拖拽和鼠标拖拽

- 手势拖拽依赖长按和移动，默认支持拖出的组件包括 Search、TextInput、TextArea、RichEditor、Text、Image、Hyperlink。
- 上述组件需要设置 `draggable(true)`；其他组件通常需要 `onDragStart`。
- 文档说明手势拖拽达到 500ms 可触发，800ms 开始预览浮起动效。
- 鼠标左键按下后移动超过 1vp 可触发鼠标拖拽。
- 可通过 `onPreDrag` 感知准备、浮起、落回和取消等阶段。

## 拖拽结果和数据

- `onDragStart` 设置 UDMF 数据并返回拖拽背板。
- `onDragEnter`、`onDragMove`、`onDragLeave`、`onDrop` 负责落入目标过程。
- `onDrop` 应通过 `setResult` 显式设置 `DRAG_SUCCESSFUL`、`DRAG_FAILED` 或 `DRAG_CANCELED`。
- `onDragEnd` 通过 `getResult` 获取最终结果。
- 大数据首次读取失败时，文档示例使用延迟重试；具体延迟值不能泛化为系统默认。
- `setDragEventStrictReportingEnabled(true)` 可用于严格触发 `onDragLeave`。

## 拖拽背板和落位动画

- `onDragStart` 返回 `DragItemInfo.pixelMap` 或 `CustomBuilder` 可设置拖拽背板。
- `dragPreview` 可配置浮起和移动过程的背板。
- 容器超出自身范围的绘制内容可能无法被系统截图完整截取。
- 系统截图暂不应用 `scale`、`rotate` 等图形变换。
- API version 18.0.0 起可通过 `executeDropAnimation` 配合 `useCustomDropAnimation` 自定义落位动画。

## 多选拖拽和大数据

- API version 12.0.0 起，GridItem 和 ListItem 支持多选拖拽，但文档说明当前仅支持 `onDragStart` 触发方式。
- 通过 `selectable`、`selected`、`dragPreviewOptions.isMultiSelectionEnabled` 和 `numberBadge` 配置多选拖拽。
- 可通过 `dragPreview.pixelMap` 复用已获取的截图，减少多选聚拢动画中的重复截图。
- 文档建议多选拖拽最多约 500 个对象；该值是文档建议，不是系统硬限制。
- 数据未准备完成时，可通过 `notifyDragStartRequest(WAITING)` 主动阻塞，准备完成后发送 `READY`。

## Spring Loading

API version 20.0.0 起支持 `onDragSpringLoading`：

- `BEGIN`：进入悬停检测，检查数据类型并改变提醒状态。
- `UPDATE`：周期性刷新提醒。
- `END`：触发视图切换或激活目标。
- `CANCEL`：恢复目标 UI。

同一组件在未离开并重新进入前只触发一轮。可以通过 `context.abort()` 主动终止，传入 `null` 可关闭该组件的 Spring Loading。

## 焦点基础规则

- 焦点是非指向性输入设备的当前交互元素。
- 焦点链是从根容器到当前焦点节点的完整路径。
- 层级页面首次展示时会抢占焦点，默认焦点通常位于根容器，可通过 `defaultFocus` 指定。
- 焦点激活态默认隐藏；Tab 或 `FocusController.activate(true)` 可进入激活态，点击或 `activate(false)` 可退出。
- 层级页面关闭后，焦点转移到下一个可用层级页面。

## 焦点属性和控制器

- `focusable`：设置组件是否可获焦。
- `enabled(false)` 或 `visibility` 为 `Hidden`/`None` 时，组件不可获焦。
- `focusOnTouch`：设置点击后是否申请焦点。
- `tabStop`：设置焦点是否停留在容器。
- `defaultFocus`：设置层级页面默认焦点。
- `focusBox`：设置系统焦点框样式。
- `requestFocus`：通过组件 ID 主动获焦。
- `clearFocus`：清除当前层级页面焦点并回到根容器。

## 自定义走焦

- `nextFocus`：定义前后左右方向的下一个焦点。
- `tabIndex`：定义 Tab 键顺序。存在大于 0 的 `tabIndex` 时，只在这些节点中按数值循环。
- `focusScopeId`：定义焦点组。
- `focusScopePriority`：定义容器首次获焦时子节点优先级。
- 焦点组不能与 `tabIndex` 混用。
- `arrowStepOut` 可控制方向键是否允许走出焦点组。

## 事件顺序和边界

- 父子节点同时存在焦点回调时，失焦按父节点到子节点，获焦按子节点到父节点。
- `onFocus` 和 `onBlur` 适合监听焦点变化，不替代无障碍焦点。
- 焦点、拖拽、命中测试和无障碍体验需要联动 `harmonyos-accessibility-aging` 与 `harmonyos-ux-standard-validator`。
- 新增状态驱动交互必须使用状态管理 V2。

