# 屏幕朗读语义模式

来源：历史文档快照（原文已下线，需按事实来源裁决链复核）。

## 非文本按钮

- 可点击但没有可见文本的控件必须提供准确标注，包括自定义控件中的虚拟按钮区域。
- `accessibilityText` 只描述核心内容，不重复控件类型、状态或“单指双击”等系统提示。
- 自定义可点击组件应按实际语义设置 `accessibilityRole`。

## 插画、视频和动画

- 有信息价值的插画应与对应说明形成一个语义组，通常通过 `accessibilityGroup(true)` 暴露一个焦点。
- 纯装饰元素不应获得无障碍焦点。
- 视频和动画不能只依赖视觉变化表达关键内容；播报文本应描述其业务含义。

## 多语言

- 无障碍标注支持的语言应与应用界面一致。
- 不要通过固定顺序拼接多个字符串构造播报文案，需考虑阿拉伯语等不同书写方向和语序。
- 文案资源与格式化由 `harmonyos-localization-kit` 协同处理。

## 自定义状态

- 系统默认状态标签不能准确表达业务语义时，可使用 `accessibilityStateDescription`。
- 状态描述应与 `accessibilitySelected` 等真实状态同步。
- 不得在 `accessibilityText` 中重复状态、类型和操作提示，避免冗余播报。

## 排除焦点

- 单个无信息价值组件可使用 `accessibilityLevel('no')`。
- 整个装饰容器及后代均不应识别时可使用 `accessibilityLevel('no-hide-descendants')`。
- `accessibilityGroup(true)` 会聚合子节点；除明确设置为可识别的子节点外，后代默认不独立聚焦。
