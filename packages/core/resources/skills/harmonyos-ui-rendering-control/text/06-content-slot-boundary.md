# `ContentSlot` 混合开发边界

来源：指南02第4913-5123行。

- `ContentSlot` 从 API version 12 起支持。
- 用于 ArkTS 容器承载 Native 层通过 C-API 创建的组件。
- ArkTS 侧使用 `ContentSlot(content: Content)`；`Content` 负责管理 Native 组件。
- 文档列出的 Native 接口包括 `OH_ArkUI_NodeContent_RegisterCallback`、`AddNode`、`InsertNode`、`RemoveNode` 和 `OH_ArkUI_GetNodeContentFromNapiValue`。
- `Content` 与 `ContentSlot` 为一对一绑定；同一个 Content 不能同时显示在多个 ContentSlot。
- 需要多个 ContentSlot 显示相同内容时，应为每个节点创建独立 Content。
- 文档未定义 ContentSlot 直接承载声明式 ArkTS 子组件的能力。

ContentSlot 的占位节点、NodeContent 生命周期、Native 节点树和 C-API 细节主路由到 `harmonyos-custom-ability`；本切片只保留渲染控制选型和绑定边界。
