# API12 公共无障碍操作参数与自定义动作

## 文档依据

- 主要来源：历史文档快照（原文已下线，需按事实来源裁决链复核）
- `AccessibilityActionOptions`：原文第 7096-7119 行
- `AccessibilityNextFocusParams` 与 `AccessibilityCustomAction`：原文第 7120-7160 行

## AccessibilityActionOptions

`AccessibilityActionOptions` 从 API23 起支持，仅 Stage 模型，当前文档明确仅 Slider 支持：

- `scrollStep` 用于无障碍滚动操作的步数。
- 有效范围为 `[1, (max - min) / step]`。
- 超出范围使用默认值 1。
- 非整数值向下取整。
- 在其它组件使用时可以通过编译，但功能不生效。

该参数只承接 Slider 的无障碍操作步长，不扩展为所有滚动组件的统一步长配置。

## AccessibilityNextFocusParams

`AccessibilityNextFocusParams` 从 API26.0.0 起支持，仅 Stage 模型，用于无障碍自定义下一个焦点处理：

- `isConsiderDescendants` 控制是否查找后代节点中的焦点。
- 默认值为 `false`。

焦点方向、焦点恢复和组合控件播报仍读取已有焦点与导航切片。

## AccessibilityCustomAction

`AccessibilityCustomAction` 从 API26.0.0 起支持，仅 Stage 模型：

- `name` 是自定义操作名称，类型为 `ResourceStr`。
- `name` 文本长度不超过 128 字节，超出部分会被截断。
- `onAction` 是无参数、无返回值的回调。

系统无障碍服务 API、辅助应用状态、节点操作和手势注入转 `harmonyos-accessibility-kit`。本切片只承接应用侧 ArkUI 参数和体验边界。

文档未定义的无障碍动作类型、播报文本生成、焦点算法和系统服务行为不实现。
