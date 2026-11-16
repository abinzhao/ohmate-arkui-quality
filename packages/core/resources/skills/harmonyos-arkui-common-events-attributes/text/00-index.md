# 索引与能力边界

## 能力范围

本技能覆盖 ArkUI 组件通用事件、普通手势、拖拽和焦点属性，适用于普通组件链式 API 的查询、使用、限制判断与基础示例生成。

通用事件包括：
- 基础输入事件：触摸、鼠标、轴事件、按键、表冠、焦点轴。
- 交互响应事件：点击、拖拽、焦点、悬浮、快捷键、键盘判断。
- 事件分发控制：自定义事件拦截、自定义事件分发、全局基础输入事件监听。
- 无障碍相关事件：无障碍控制操作、无障碍悬浮。
- 组件变化事件：挂载、卸载、出现、消失、区域、尺寸、可见区域变化。

通用属性包括：
- 基础属性：组件标识、显隐、背景、浮层、Z 序、隐私遮罩、反色控制。
- 布局与边框：尺寸、位置、布局约束、Flex、安全区、像素取整、边框、图片边框。
- 视效与模糊：透明度、图形变换、图像效果、裁剪、渐变、前景、外描边、模糊、点击回弹、内容填充。
- 交互属性：禁用、焦点、拖拽、拖拽排序、悬浮态、点击音效、触摸热区、触摸测试、事件独占、鼠标光标。
- 普通手势：手势类型、组合手势、绑定优先级、手势冲突和识别器干预。
- 弹窗和模态入口：Popup、Tips、Menu、全屏模态转场、半模态转场，以及标题栏工具项 `ToolBarItem`。
- 无障碍与动态属性：无障碍属性、动态属性、动态手势、自定义绘制、自定义内容、自定义属性、属性操作工具。

## 使用边界

- 只处理“通用事件/通用属性”的 API、参数、限制和基础用法。
- 不替代组件封装、自定义节点、弹窗专题、动画专题、无障碍专题、沉浸式专题等专用技能。
- 当文档只给出 API 入口而未定义完整业务流程时，只能说明入口能力，不能补充未定义实现。
- 智慧手势不是普通手势；`SmartGestureController`、`smartGestureShortcut` 和动作提案转 `harmonyos-arkui-smart-gesture`。

## 切片选择

| 目标 | 推荐切片 |
|---|---|
| 查事件类别、冒泡、版本限制 | `01-events-overview.md` |
| 触摸、鼠标、滚轮、按键输入 | `02-basic-input-events.md` |
| 点击、拖拽、焦点、悬浮、快捷键 | `03-interaction-response-events.md` |
| 事件拦截、子组件触摸测试、全局输入监听 | `04-event-dispatch-control.md` |
| 无障碍事件、生命周期、区域与可见性变化 | `05-accessibility-and-lifecycle-events.md` |
| 组件标识、显隐、背景、浮层、Z 序 | `06-basic-attributes.md` |
| 尺寸、位置、安全区、边框 | `07-layout-border-attributes.md` |
| 透明度、变换、阴影、模糊、裁剪、渐变 | `08-visual-effect-attributes.md` |
| 焦点、拖拽、触摸热区、鼠标光标 | `09-interaction-attributes.md` |
| Popup、Tips、Menu、模态转场入口 | `10-polymorphic-popup-menu-modal.md` |
| 无障碍属性、动态属性、自定义属性 | `11-accessibility-dynamic-custom-attributes.md` |
| 废弃字段、错误码、版本差异 | `12-deprecated-and-version-rules.md` |
| 常用代码模式 | `13-examples-and-patterns.md` |
| 普通手势概述与绑定 | `15-gesture-overview-and-binding.md` |
| 手势类型与组合 | `16-gesture-types-and-groups.md` |
| 手势冲突与识别干预 | `17-gesture-conflict-and-intervention.md` |
| 指南03拖拽与焦点补充 | `18-drag-and-focus-guide03.md` |
| 主动拖拽、焦点、光标与本地输入监控 | `19-uicontext-interaction-controllers.md` |

## 输出要求

- 优先给出事件或属性的用途、签名、关键参数、返回值、版本限制和注意事项。
- 涉及坐标字段时，必须说明坐标系差异，如组件坐标、窗口坐标、屏幕坐标、全局坐标。
- 涉及废弃字段时，必须给出替代字段。
- 涉及事件消费或拦截时，必须说明是否冒泡、返回值是否表示已消费、是否会阻断后续回调。

## API04 覆盖清单

本组切片覆盖 API04 的 77 个三级主题；按原文分组如下：

- 事件：触摸、鼠标、轴、按键、表冠、焦点轴、点击、拖拽、焦点、悬浮、快捷键、软键盘判断。
- 分发和变化：触摸拦截、子节点触摸测试、本地输入监听、无障碍事件、挂载卸载、区域、尺寸和可见区域变化。
- 基础与布局：标识和测试接口、迁移标识、显隐、背景、浮层、Z 序、隐私、反色、尺寸、位置、约束、安全区、像素取整和边框。
- 视效：透明度、变换、滤镜、阴影、裁剪、遮罩、渐变、前景、外描边、视觉效果、内容模糊、运动模糊、回弹、绘制合并和填充。
- 交互：禁用、焦点、拖拽、排序、悬浮、音效、智慧手势入口、响应区域、命中测试、事件独占和鼠标光标。
- 弹层与扩展：Popup、Tips、Menu、ContentCover、Sheet、无障碍属性、Modifier、手势/绘制/内容扩展、复用、工具栏和节点调测标签。

## API 26.0.0 路由提醒

- `InputEventMonitor`、`InputEventListener`、`RawInputEventWrapper` 由 `04-event-dispatch-control.md` 承接。
- `enableClickSoundEffect`、通用 `smartGestureShortcut`、`StateStyles`、触摸热区和光标属性由 `09-interaction-attributes.md` 承接；智慧手势完整方案转专项 skill。
- Popup、Tips、Menu 和 Sheet 的 API 26 参数由 `10-polymorphic-popup-menu-modal.md` 承接。
- `accessibilityCustomActions`、`applyHoveredAttribute`、`ModifierUtils`、`inspectorLabel` 由 `11`、`12` 切片承接，并按边界转专项 skill。

## API06 补充来源

- `ToolBarItem` 的构造参数、Stage 模型、单子组件、放置枚举和不支持通用属性的限制，依据历史文档快照（原文已下线，需按事实来源裁决链复核），收录在 `10-polymorphic-popup-menu-modal.md`。

## API09 补充来源

- `Menu`、`MenuItem`、`MenuItemGroup`、`ContextMenu` 的组件参数、子菜单、分割线、`WithTheme`、`$$` / `!!` 和 `UIContext` 替代关系，依据历史文档快照（原文已下线，需按事实来源裁决链复核），收录在 `14-menu-components.md`。
