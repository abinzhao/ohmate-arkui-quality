# 手势判定、识别器干预与事件对象

本切片依据 `ArkUI (方舟UI框架) - API05.md` 的“手势控制”和“手势公共接口”章节整理。仅处理普通手势识别；智慧手势和系统动作提案转 `harmonyos-arkui-smart-gesture`。

## 自定义判定

| 接口 | 起始版本 | 作用与限制 |
| --- | --- | --- |
| `onGestureJudgeBegin((gestureInfo, event) => GestureJudgeResult)` | API 11 | 手势即将成功时按 `GestureInfo` 和 `BaseGestureEvent` 返回判定结果。`Text` 上不支持对点击事件做自定义判定。 |
| `onGestureRecognizerJudgeBegin(callback)` | API 12 | 以识别器维度做判定；设置后 `onGestureJudgeBegin` 失效。 |
| `onGestureRecognizerJudgeBegin(callback, exposeInnerGesture)` | API 13 | 可控制是否暴露内部手势；API05 明确该能力当前仅支持 `Tabs`。 |
| `onTouchTestDone(callback)` | API 20 | 触摸测试结束后取得命中的识别器；只可在回调内同步调用参数方法。 |
| `onGestureCollectIntercept(callback)` | API 26.0.0 | 当前节点及更高优先级节点的事件和手势收集完成后干预结果。返回非枚举值按 `GestureCollectIntervention.CONTINUE` 处理。 |

- `onTouchTestDone` 可调用 `preventBegin()` 阻止指定识别器参与后续处理；系统按从内向外顺序执行各节点的回调。
- `onGestureCollectIntercept` 可返回 `CONTINUE`，或返回 `DISCARD_LOWER` 丢弃低优先级节点收集结果，阻止向更低优先级父节点透传。

## 识别器并行

| 接口 | 起始版本 | 适用范围 |
| --- | --- | --- |
| `shouldBuiltInRecognizerParallelWith` | API 12 | 为系统内置手势与响应链其他组件手势建立并行关系。 |
| `shouldRecognizerParallelWith` | API 26.0.0 | 为非内置手势与响应链其他组件手势建立并行关系。回调为异步回调。 |

- 两个接口返回 `GestureRecognizer` 时建立并行关系；内置手势接口返回 `undefined` 时不建立关系。
- 嵌套滚动仅在确有内置手势和滚动边界需求时使用；不将该机制扩写为所有手势的默认配置。
- `GestureRecognizer` 的类型、目标信息、唯一 ID、绑定节点后代判断、启用状态和 `GestureRecognizerState` 必须按 API05 定义调用。状态枚举包括 `READY`、`DETECTING`、`PENDING`、`BLOCKED`、`SUCCESSFUL`、`FAILED`。

## 手势事件数据

- `GestureEvent` 继承 `BaseGestureEvent`；普通回调读取的事件属性应按手势类型收窄。
- `fingerList` 保留所有触点索引位置，未参与当前手势的先按下手指可能对应为空；`fingerInfos` 从 API 20 起只保留有效触点，缺省为空数组，优先用于遍历。
- `GestureInfo` 提供 `tag`、手势类型和 `isSystemGesture`。未暴露类型的系统内置手势其类型值为 `-1`，`isSystemGesture` 默认 `false`。
- `FingerInfo` 提供全局、局部和屏幕坐标；`getCurrentLocalPosition()` 从 API 26.0.0 起获取相对组件实时位置的坐标。
- `PinchGestureEvent.axisPinch` 从 API 21 起可读取双指缩放比例。
- `LongPressGestureEvent.repeat` 表示是否为重复触发；`PanGestureEvent`、`PinchGestureEvent`、`RotationGestureEvent`、`SwipeGestureEvent` 的专有位移、缩放、旋转和速度数据只能按对应事件类型读取。

## 关联边界

- `hitTestBehavior`、`responseRegion`、`onTouchIntercept` 等命中测试和基础事件能力仍以本 skill 的通用事件切片为准。
- `stopPropagation` 不会自动停止父组件手势识别。
- 滚动组件的 API、滚动边界和嵌套滚动配置转 `harmonyos-arkui-scrollable-components`；本切片只负责识别器干预。
- 原始示例中的 V1 状态装饰器不作为新增 ArkTS 实现模板；新代码使用状态管理 V2。
