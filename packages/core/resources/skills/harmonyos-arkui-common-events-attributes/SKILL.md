---
name: "harmonyos-arkui-common-events-attributes"
description: "提供 ArkUI 组件通用事件与通用属性指南。涉及输入、点击、拖拽、焦点、布局、背景、视效、触摸测试、菜单或通用链式 API 时调用。"
---

# ArkUI 组件通用事件与通用属性指南

本技能是 ArkUI 组件级通用事件和通用链式属性的检索入口，覆盖基础输入、交互响应、事件分发、无障碍事件、组件变化事件，以及基础、布局、视效、交互、弹层和动态属性。

## 文档依据

- 仅以本目录 `text/` 中的切片为依据。
- 本轮切片的事实来源为历史文档快照（原文已下线，需按事实来源裁决链复核），并补充历史文档快照（原文已下线，需按事实来源裁决链复核）的普通手势、手势处理器、手势控制和手势公共接口、历史文档快照（原文已下线，需按事实来源裁决链复核） `ToolBarItem`、历史文档快照（原文已下线，需按事实来源裁决链复核）的 Menu、MenuItem、MenuItemGroup 和 ContextMenu，以及历史文档快照（原文已下线，需按事实来源裁决链复核）公共类型、事件回调和 API12 增量，按主题重构而成。
- 文档未定义的 API、参数、默认值、设备行为、错误码和性能结论不实现。
- 文档中存在 API 版本、Stage 模型、元服务、ArkTS 卡片、设备类型或废弃替代说明时，必须按对应切片的明确结论处理。
- 原始示例中的 V1 状态装饰器只保留 API 事实；项目新增 ArkTS UI 必须遵守 `arkts-state-management-v2`。

## 技能定位

- 负责查询普通组件链式 API 的签名、用途、参数、错误码、版本和模型限制。
- 负责普通输入、点击、拖拽、焦点、悬浮、事件分发、尺寸和可见性变化，以及普通手势、手势处理器、识别器和手势事件对象。
- 负责背景、布局、边框、裁剪、模糊、变换、触摸热区、鼠标光标、Popup/Menu/Sheet 的通用属性入口。
- 不替代具有独立行为模型的组件、系统能力、HDS 组件或专题方案。

## 适用范围

- 需要核对组件通用事件或通用属性的签名、参数、返回值、错误码、版本、设备和模型限制。
- HDS 不定义对应能力，或已确定需要使用标准 ArkUI 通用链式 API。
- 需要将通用入口与 Popup、模态、无障碍、系统材质、复用或 Modifier 专项能力正确分流。

## 触发规则

- 基础输入：`onTouch`、`onMouse`、`onAxisEvent`、`onKeyEvent`、`onKeyPreIme`、`onKeyEventDispatch`、`onDigitalCrown`、`onFocusAxisEvent`。
- 交互事件：`onClick`、`onDragStart`、`onDrop`、`onFocus`、`onBlur`、`onHover`、`keyboardShortcut`、`onNeedSoftkeyboard`。
- 事件分发：`onTouchIntercept`、`onChildTouchTest`、`InputEventMonitor`、`InputEventListener`、`RawInputEventWrapper`。
- 组件变化：`onAttach`、`onDetach`、`onAppear`、`onDisAppear`、`onAreaChange`、`onSizeChange`、`onVisibleAreaChange`。
- 通用属性：`id`、`visibility`、`background`、`overlay`、`width`、`constraintSize`、`expandSafeArea`、`border`、`opacity`、`transform`、`clipShape`、`blur`、`focusable`、`draggable`、`responseRegion`、`cursorControl`、`stateStyles`。
- 弹层入口：`bindPopup`、`bindTips`、`bindMenu`、`bindContextMenu`、`bindContentCover`、`bindSheet`、`toolbar`。
- API 26.0.0 增量：本地输入监听、点击音效、Popup/Menu 参数、无障碍自定义动作、`ModifierUtils`、`inspectorLabel`。
- API09 菜单增量：`subMenuBuilder`、`MenuItem` / `MenuItemGroup` 的 `WithTheme`、`Menu` 子菜单展开规则，以及 `ContextMenu.close()` 的 `UIContext` 替代关系。

## 不适用范围

- HDS 页面、导航、页签、列表、操作条、HDS 材质或 HDS 视效 → `harmonyos-ui-design-kit`。
- `Flex`、`Row`、`Column`、`Stack`、`RelativeContainer`、`DynamicLayout`、`ContainerReader` 等容器本体及专有布局规则 → `harmonyos-arkui-layout-containers`。
- 标准组件的构造参数、专有属性和专有事件 → 对应组件专项 skill。
- 普通手势、手势处理器、手势组合与手势冲突 → `15` 至 `17` 切片；智慧手势、`smartGestureShortcut`、`SmartGestureController` 和动作提案 → `harmonyos-arkui-smart-gesture`。
- Popup、Sheet、ContentCover 的完整交互、生命周期、键盘避让和页面方案 → `harmonyos-popup-skill`、`harmonyos-modal-skill`、`harmonyos-dialog-skill`。
- 无障碍语义、读屏、适老化和焦点体验 → `harmonyos-accessibility-aging`。
- `AttributeModifier`、`GestureModifier`、`DrawModifier`、`ContentModifier`、`ModifierUtils` 的实现机制 → `harmonyos-custom-ability`。
- `reuseId`、`reuse`、复用池、冻结和复用生命周期 → `harmonyos-arkui-component-reuse`。
- `systemMaterial`、沉浸光感兼容和功耗 → `harmonyos-arkui-immersive-material`。
- 页面级沉浸式、安全区和系统栏方案 → `harmonyos-immersive-effects`。
- 输入法应用、`InputMethodExtensionAbility`、`inputMethodEngine`、输入法 Panel、`InputClient`、`KeyboardDelegate`、自绘编辑框 `InputMethodController`、输入法子类型与安全模式 → `harmonyos-ime-kit`；本技能仅在标准 ArkUI 组件的通用焦点、按键或区域事件确有需要时提供通用属性入口。
- Input Kit 的输入设备列表/热插拔、事件公共类型、系统功能键优先响应、全局快捷键、鼠标光标、红外和输入事件注入 → `harmonyos-input-kit`；本技能只处理 ArkUI 组件树内的输入事件、事件分发、普通手势和通用光标属性。

## 关键限制

- 具体 API 的起始版本、Stage、元服务、ArkTS 卡片和设备限制必须逐项核对，不能按章节或相邻 API 推断。
- `preventDefault`、事件对象可选方法、触摸测试、可见区域测量、弹层参数和 Modifier 支持范围都有原文限定，不能用未定义的等效方案补齐。
- 组件测试标识、节点调测标签和复用标识用途不同；不得将其相互替代。
- 文档仅提供属性入口时，不扩展为完整交互、生命周期、性能或 UX 方案。
- `GestureHandler`、`UIGestureEvent`、`GestureRecognizer` 和手势事件对象属于普通手势专题；不得把它们扩展为智慧手势、滚动方案或全局输入监听能力。
- ArkUI 的 `InputEventMonitor`、`RawInputEventWrapper` 与 `CursorController` 不等于 Input Kit 的 `inputDevice`、`inputConsumer`、`pointer` 或 `inputEventClient`，不得跨层替代。
- 命中 API09 的 `Menu`、`MenuItem`、`MenuItemGroup` 或 `ContextMenu` 时，主路由为本技能；HDS `HdsSideMenu`、系统预置 `SelectionMenu` 和完整弹窗方案转对应相邻 Skill。

## 使用原则

1. 先判断需求是“通用链式 API 查询”还是“专题方案”，仅前者由本技能主承接。
2. 先加载 `00-index.md`，再加载与事件或属性直接匹配的切片，避免一次性读取全部内容。
3. 新代码不得使用文档已废弃的首选字段或接口，例如 `screenX/screenY`、`clip`、`mask` 的废弃形态。
4. 事件回调、可见性监听和本地输入监听不得执行耗时操作；原文未给出的异步或线程策略不得推断。
5. 涉及状态、无障碍、设计或多端体验时，必须联动状态管理 V2、设计和 UX 校验技能。

## 功能切片路由

| 场景 | 加载文件 |
| --- | --- |
| 范围、边界和快速路由 | [00-index.md](./text/00-index.md) |
| 事件规则、坐标、版本与消费 | [01-events-overview.md](./text/01-events-overview.md) |
| 触摸、鼠标、轴、按键、表冠 | [02-basic-input-events.md](./text/02-basic-input-events.md) |
| 点击、拖拽、焦点、悬浮和快捷键 | [03-interaction-response-events.md](./text/03-interaction-response-events.md) |
| 拦截、触摸测试和全局输入监听 | [04-event-dispatch-control.md](./text/04-event-dispatch-control.md) |
| 无障碍事件、生命周期、区域和可见性 | [05-accessibility-and-lifecycle-events.md](./text/05-accessibility-and-lifecycle-events.md) |
| 标识、显隐、背景、浮层、Z 序和隐私 | [06-basic-attributes.md](./text/06-basic-attributes.md) |
| 尺寸、位置、安全区、像素取整和边框 | [07-layout-border-attributes.md](./text/07-layout-border-attributes.md) |
| 透明度、变换、滤镜、裁剪、渐变和模糊 | [08-visual-effect-attributes.md](./text/08-visual-effect-attributes.md) |
| 焦点、拖拽、悬浮、音效、触摸测试和光标 | [09-interaction-attributes.md](./text/09-interaction-attributes.md) |
| Popup、Tips、Menu、ContentCover、Sheet 和工具栏 | [10-polymorphic-popup-menu-modal.md](./text/10-polymorphic-popup-menu-modal.md) |
| 无障碍属性、动态属性和自定义属性入口 | [11-accessibility-dynamic-custom-attributes.md](./text/11-accessibility-dynamic-custom-attributes.md) |
| 废弃、错误码、版本和限制 | [12-deprecated-and-version-rules.md](./text/12-deprecated-and-version-rules.md) |
| 最小 ArkTS 模式与输出约束 | [13-examples-and-patterns.md](./text/13-examples-and-patterns.md) |
| 标准 Menu、MenuItem、MenuItemGroup、ContextMenu 组件 | [14-menu-components.md](./text/14-menu-components.md) |
| 普通手势绑定、优先级和运行时处理器管理 | [15-gesture-overview-and-binding.md](./text/15-gesture-overview-and-binding.md) |
| Tap、LongPress、Pan、Pinch、Rotation、Swipe、GestureGroup 和事件回调 | [16-gesture-types-and-groups.md](./text/16-gesture-types-and-groups.md) |
| 手势冲突、识别器、判定干预和事件对象 | [17-gesture-conflict-and-intervention.md](./text/17-gesture-conflict-and-intervention.md) |
| 多选拖拽、Spring Loading、焦点组和走焦补充 | [18-drag-and-focus-guide03.md](./text/18-drag-and-focus-guide03.md) |
| DragController、FocusController、CursorController、本地输入监控 | [19-uicontext-interaction-controllers.md](./text/19-uicontext-interaction-controllers.md) |
| API12 公共事件与输入增量 | UICommonEvent、HitTestMode、输入拦截、通用回调类型 | [20-api12-common-events-and-types.md](./text/20-api12-common-events-and-types.md) |

## 典型任务映射

| 任务 | 主切片或技能 |
| --- | --- |
| 拦截或分发组件触摸事件 | `04-event-dispatch-control.md` |
| 接入 API 26 本地输入过滤 | `04-event-dispatch-control.md`、`19-uicontext-interaction-controllers.md` |
| 编写拖拽数据、预览或落入处理 | `03-interaction-response-events.md`、`09-interaction-attributes.md` |
| 处理滚动曝光、区域或尺寸变化 | `05-accessibility-and-lifecycle-events.md` |
| 配置背景、布局、安全区、边框或视效 | `06` 至 `08` 对应切片 |
| 配置焦点、热区、命中测试、鼠标或点击音效 | `09-interaction-attributes.md` |
| 配置 Popup、菜单或模态属性入口 | `10-polymorphic-popup-menu-modal.md` 加对应专题 skill |
| 查询无障碍、Modifier、复用、工具栏或调测标签入口 | `11-accessibility-dynamic-custom-attributes.md` 加对应专项 skill |
| 迁移废弃 API、处理文档定义错误码 | `12-deprecated-and-version-rules.md` |

## 与相邻 skill 的路由关系

- `harmonyos-app-dev-orchestrator` 负责在应用开发任务中先执行 HDS 优先、状态管理 V2 和设计/UX 校验，再按本技能及相邻技能分流。
- 本技能说明专题能力的通用属性入口；专题技能负责其完整行为模型和页面级方案。
- 需求同时命中通用属性与组件专有 API 时，先由组件专项 skill 确认组件能力，再由本技能补充通用属性限制。

## 超出文档边界时的处理

若需求无法由 `text/` 切片直接证明，应明确说明“文档未定义，当前技能不实现”，并路由到能够覆盖该能力的专项 skill。不得把组件级通用 API 的行为扩展为全局、跨设备、系统服务或 HDS 能力。
