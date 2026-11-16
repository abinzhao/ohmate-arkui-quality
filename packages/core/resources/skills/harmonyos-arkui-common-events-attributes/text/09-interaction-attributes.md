# 交互属性

## 禁用控制

用途：
- 控制组件是否可交互。
- 适合表单不可用、权限不足、加载中、业务状态锁定等场景。

注意：
- 禁用交互不等于隐藏组件。
- 禁用态应同步提供视觉反馈和无障碍说明。

## 焦点控制

能力范围：
- 设置组件是否可获焦。
- 设置触摸时是否获焦。
- 设置默认焦点。
- 设置焦点框样式。
- 设置焦点组走焦和自定义走焦。
- 设置 Tab 走焦停留。

相关对象：
- `FocusBoxStyle`
- `FocusMovement`

使用原则：
- TV、PC/2in1、键盘和遥控器场景必须重视焦点链路。
- 默认不可获焦组件如 `Text`、`Image` 使用按键事件前，需要先设置可获焦。
- 深度焦点与无障碍体验校验应结合 `harmonyos-ux-standard-validator` 与 `harmonyos-accessibility-aging`。
- 原文不支持在嵌套滚动组件场景中执行按键走焦；根容器也不建议配置 `tabStop`。

## 拖拽控制

能力范围：
- `draggable`：设置组件是否可拖拽。
- `allowDrop`：设置组件是否允许特定类型数据落入。
- `dragPreview`：设置拖拽预览图。
- `dragPreviewOptions`：配置默认阴影、圆角、灰显等预览图样式。
- 多选拖拽。
- 默认点按效果。
- 自定义预览图。
- 长按浮起预览图与拖拽预览图过渡动效。
- 图片拖拽和拖拽震动。
- 自定义组件落入。

注意：
- 拖拽数据处理需要配合拖拽事件 `onDragStart`、`onDrop`、`onDragEnd`。
- 涉及 `UnifiedData`、文件 URI、异步数据加载时，应说明数据来源与错误处理。
- 原文列出的不支持拖出能力组件包括 `ToolBarItem`、`Menu`、`MenuItem`、`PasteButton`、`SaveButton`、`Popup`、弹窗类组件等；不能因组件有 `draggable` 入口就推断支持拖出。
- 文本拖拽不支持通过预览 Modifier 自定义；启用原对象灰显后，不建议在拖拽开始后自行修改透明度。

## 拖拽排序

### `onMove`

用途：
- 用于 `List`、`Grid` 等容器中的拖拽排序。
- 可结合 `ForEach`、`LazyForEach`、`Repeat` 使用。

边界：
- 如果问题重点是列表渲染数据更新，应转到 `harmonyos-ui-rendering-control`。
- 如果问题重点是拖拽事件和属性本身，使用本技能。

## 悬浮态效果

用途：
- 设置组件悬浮态视觉反馈。
- 适合 PC/2in1 和外接鼠标场景。

## 点击音效

用途：
- `enableClickSoundEffect(enabled: boolean | undefined): T` 从 API 26.0.0 起控制默认点击音效。
- `undefined` 的具体表现应只按原文和目标版本处理，不应编造默认值。

注意：
- 禁用点击音效可能影响反馈一致性，应有明确设计理由。

## 触摸交互控制

### 触摸热区设置

相关能力：
- `responseRegion`
- `responseRegionList`

相关对象：
- `Rectangle`
- `ResponseRegion`

用途：
- 调整组件实际触摸响应区域。
- 可用于扩大较小按钮热区，或为鼠标设置触摸热区以响应点击事件。

### 触摸测试控制

用途：
- 控制触摸命中行为。
- 文档示例包含 `Block`、`Transparent`、`BLOCK_HIERARCHY`、`BLOCK_DESCENDANTS` 等触摸测试效果。

注意：
- 触摸测试影响父子组件命中关系，需结合布局层级判断。
- `responseRegion`、`mouseResponseRegion`、`responseRegionList` 的宽高不支持 `calc()` 动态计算。

### 事件独占控制

用途：
- 控制事件是否被当前组件独占。
- 适合避免多个组件同时响应同一输入的场景。

## 鼠标光标控制

用途：
- 设置鼠标悬浮时的光标样式。
- 适合 PC/2in1 指针交互适配。

注意：
- 光标样式应与组件可操作性一致，例如可点击、可拖拽、文本输入等。

## 智慧手势响应

- `smartGestureShortcut(options?: SmartGestureShortcutOptions): T` 从 API 26.0.0 起存在于通用交互属性。
- 本切片只记录组件入口和版本边界；敲一敲、划一划、翻腕、控制器、监听和动作提案统一转 `harmonyos-arkui-smart-gesture`。

## 多态样式

- `stateStyles(value: StateStyles): T` 可为默认、按压、获焦、禁用、选中和 API 26.0.0 新增的悬浮状态提供样式入口。
- 通用多态样式入口由本技能说明；复杂 `AttributeModifier` 多态实现由 `harmonyos-custom-ability` 承接。
