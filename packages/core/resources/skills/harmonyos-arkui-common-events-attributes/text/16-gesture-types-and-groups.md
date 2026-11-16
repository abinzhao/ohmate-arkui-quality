# 基础手势类型、事件与组合

本切片依据 `ArkUI (方舟UI框架) - API05.md` 的“基础手势”和“GestureGroup”章节整理。普通手势对象均继承 `GestureInterface<T>`；逐项设备、元服务和 Stage 限制必须以原始组件切片事实为准。

## 基础手势

| 手势 | 构造参数 | 关键事实 |
| --- | --- | --- |
| `TapGesture` | `count`、`fingers`、`distanceThreshold` | 默认单击、单指；`count < 1`、`fingers < 1` 或未设置时按默认值处理。双击先绑定且与单击共存时，单击回调有 300ms 延迟。 |
| `LongPressGesture` | `fingers`、`repeat`、`duration` | 默认长按时长为 500ms。API 15 的处理器选项可通过 `isFingerCountLimited` 控制是否检查手指数。部分优先响应系统双指长按的设备从 API 18 起不会触发应用双指长按。 |
| `PanGesture` | `fingers`、`direction`、`distance` | 默认最小滑动距离为 5vp。缩放组件后，实际识别距离按 `scale` 比例变化。API 15 的处理器选项支持 `isFingerCountLimited`；`distanceMap` 从 API 19 起可按输入源设置最小距离。 |
| `PinchGesture` | `fingers`、`distance` | 支持鼠标和键盘输入的设备可通过 Ctrl 加鼠标滚轮触发。默认触发手指数为 2、最小识别距离为 5vp；API 15 的处理器选项支持 `isFingerCountLimited`。 |
| `RotationGesture` | `fingers`、`angle` | 最少 2 指、最多 5 指，最小角度变化为 1 度；不支持触控板双指旋转触发。API 15 的处理器选项支持 `isFingerCountLimited`。 |
| `SwipeGesture` | `fingers`、`direction`、`speed` | 默认最小速度为 100vp/s；速度小于等于 0 时按默认值处理。API 15 的处理器选项支持 `isFingerCountLimited`。 |

## 事件回调

- `TapGesture`、`SwipeGesture` 使用 `onAction((event: GestureEvent) => void)`。
- `LongPressGesture`、`PanGesture`、`PinchGesture`、`RotationGesture` 支持 `onActionStart`、`onActionUpdate`、`onActionEnd` 和取消回调。
- 这四类手势的无参数 `onActionCancel(() => void)` 从 API 12 起可用；带 `GestureEvent` 参数的取消回调从 API 18 起可用。
- `PanGesture.onActionUpdate` 在 `fingerList` 包含多根手指时，每次回调只更新一根手指的位置。
- 长按成功后，`fingerList` 和 `fingerInfos` 只在仍有手指按下时更新；手指抬起时不更新。
- 手势事件详情、`fingerInfos`、`axisPinch`、旋转角度和识别器状态转 `17-gesture-conflict-and-intervention.md`。

## `GestureGroup`

```arkts
GestureGroup(mode: GestureMode, ...gesture: GestureType[])
```

- `mode` 未显式设置时默认 `GestureMode.Sequence`；至少传入两个基础手势才启用组合识别。
- `GestureMode.Sequence` 按注册顺序识别；前一个手势失败时，后续手势也失败，只有最后一个手势可响应 `onActionEnd`。
- `GestureMode.Parallel` 允许组内手势同时识别。
- `GestureMode.Exclusive` 在组内一个手势成功后使其他手势失败。
- 单击与双击组合时，双击必须排在单击之前，否则双击不生效。
- `GestureGroupHandler` 是 API05 定义的运行时组合处理器；处理器集合可以包含点击、长按、滑动、快滑、捏合、旋转和嵌套手势组处理器。

## 手势与滚动容器

- `List`、`Grid`、`Scroll`、`Tabs` 等组件通常拥有内置滑动手势；自定义 `PanGesture` 可能与其竞争。
- 优先通过 `17` 切片中定义的判定、并行和触摸测试接口处理冲突，不重复绑定相同目的的手势。
- 智慧手势不属于 `GestureGroup` 或普通处理器范围，转 `harmonyos-arkui-smart-gesture`。
