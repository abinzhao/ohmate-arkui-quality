# API12 滚动来源、嵌套模式与公共错误码

## 文档依据

- 主要来源：历史文档快照（原文已下线，需按事实来源裁决链复核）
- 公共滚动类型：原文第 6933-7063 行、第 9308-9345 行
- 滚动错误码：原文第 10952-10971 行

## ScrollSource

`ScrollSource` 从 API12 起支持，仅 Stage 模型，用于区分滚动操作来源：

- `DRAG`：拖拽事件。
- `FLING`：拖拽结束后的惯性滑动。
- `EDGE_EFFECT`：`EdgeEffect.Spring` 的边缘效果。
- `OTHER_USER_INPUT`：鼠标滚轮、键盘等其它用户输入。
- `SCROLL_BAR`：滚动条拖拽。
- `SCROLL_BAR_FLING`：滚动条拖拽结束后的惯性滑动。
- `SCROLLER`：Scroller 无动效方法。
- `SCROLLER_ANIMATION`：Scroller 有动效方法。

本类型只描述滚动来源，不替代滚动事件、控制器或滚动组件专有 API。

## NestedScrollMode

文档定义以下嵌套滚动模式：

- `SELF_ONLY`：只自身滚动。
- `SELF_FIRST`：自身先滚动到边缘，再由父组件滚动。
- `PARENT_FIRST`：父组件先滚动到边缘，再由自身滚动。
- `PARALLEL`：自身和父组件同时滚动。

具体父子滚动容器是否支持该模式，以对应滚动组件切片为准。

## 滚动条与响应式类型

- `ScrollBarMargin` 从 API20 起支持，仅 Stage 模型，描述滚动条起始和末尾边距。
- `ResponsiveFillType`、`ItemFillPolicy` 和 `PresetFillType` 的公共定义由布局切片承接；本切片只记录它们在滚动组件中的适用范围。
- `LazyVWaterFlowLayout` 对响应式填充的支持从 API26.0.0 起，不能按其它滚动组件的版本推断。

## 公共错误码

`100004` 表示滚动控制器未绑定组件。调用控制器接口前必须确认：

- 控制器已绑定到目标滚动组件。
- 绑定的组件未被释放。
- 未将同一个控制器绑定到多个滚动组件。

文档未定义的控制器自动重绑定、异常恢复和重试策略不实现。
