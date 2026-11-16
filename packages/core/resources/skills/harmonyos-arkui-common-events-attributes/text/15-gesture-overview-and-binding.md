# 手势概述、绑定与运行时管理

本切片依据 `ArkUI (方舟UI框架) - API05.md` 的“手势处理”章节整理，覆盖普通手势的声明式绑定、运行时处理器管理和通用限制。

## 适用范围

- 为组件绑定普通、优先或并行手势。
- 在运行时通过 `UIGestureEvent` 添加、移除或清除手势处理器。
- 需要核对 `GestureMask`、`GesturePriority`、处理器标志或输入源限制。

智慧手势动作提案、`SmartGestureController` 和 `smartGestureShortcut` 不属于本切片，路由到 `harmonyos-arkui-smart-gesture`。

## 声明式绑定

| 接口 | 签名 | 作用 |
| --- | --- | --- |
| `gesture` | `gesture(gesture: GestureType, mask?: GestureMask): T` | 绑定普通手势。 |
| `priorityGesture` | `priorityGesture(gesture: GestureType, mask?: GestureMask): T` | 绑定优先识别手势。 |
| `parallelGesture` | `parallelGesture(gesture: GestureType, mask?: GestureMask): T` | 绑定可与子组件手势同时触发的手势。 |

- 三个接口的 `mask` 缺省值均为 `GestureMask.Normal`。
- `GestureMask.Normal` 不屏蔽子组件手势；`GestureMask.IgnoreInternal` 屏蔽子组件手势。对并行绑定，后者也会屏蔽子组件的系统内置手势。
- `parallelGesture` 的手势事件本身不是冒泡事件；父子同类手势都触发是该接口定义的并行识别结果。
- `priorityGesture` 绑定长按手势时，触发长按时长较短的组件优先响应，`priorityGesture` 设置不改变该规则。
- `gesture`、`priorityGesture`、`parallelGesture` 不支持通过三目运算符动态切换绑定。
- API05 明确这三种绑定接口均不支持在 `attributeModifier` 中调用。

## 运行时处理器管理

`UIGestureEvent` 从 API version 12 起支持，且仅 Stage 模型。它用于按运行时状态管理组件上通过 modifier 绑定的手势。

| 接口 | 签名 | 关键限制 |
| --- | --- | --- |
| `addGesture` | `addGesture<T>(gesture: GestureHandler<T>, priority?: GesturePriority, mask?: GestureMask): void` | 添加普通手势；`priority` 缺省为 `GesturePriority.NORMAL`。 |
| `addParallelGesture` | `addParallelGesture<T>(gesture: GestureHandler<T>, mask?: GestureMask): void` | 添加可与子组件同时触发的手势。 |
| `removeGestureByTag` | `removeGestureByTag(tag: string): void` | 只移除当前组件上通过 modifier 绑定且具有对应标志的手势。 |
| `clearGestures` | `clearGestures(): void` | 清除当前组件上通过 modifier 绑定的全部手势。 |

- 上述接口从元服务 API version 12 起支持。
- `GestureHandler<T>` 是运行时处理器的基础类型；`tag(tag: string)` 用于为处理器设置标志。
- `allowedTypes(types: Array<SourceTool>): T` 从 API version 14 起支持，用于限制处理器接受的输入源。
- 处理器、`UIGestureEvent` 和动态手势管理不等同于通用 `Modifier` 实现机制；后者仍由 `harmonyos-custom-ability` 承接。

## 手势与触点数据

- `fingerList` 的数组下标与 `FingerInfo.id` 对应；先按下但未参与当前手势触发的手指在对应位置为空。
- 优先读取 `fingerInfos`：它只记录参与当前手势的有效触点，缺省为空数组；触屏、鼠标和触摸板产生的记录数量遵循 API05 的输入源定义。
- 手势处理器及事件对象的起始版本、元服务与设备差异需要继续查阅 `16-gesture-types-and-groups.md` 与 `17-gesture-conflict-and-intervention.md`。

## 与相邻技能的边界

- 滚动容器已有内置手势；`List`、`Grid`、`Scroll`、`Swiper`、`WaterFlow` 的组件行为转 `harmonyos-arkui-scrollable-components`。
- 滚动边界下的识别器并行和手势冲突由本技能的 `17` 切片承接，不将其写成滚动组件的通用配置。
- 页面状态和双向绑定使用状态管理 V2；手势 API 文档中的 V1 示例只保留为接口调用事实。
