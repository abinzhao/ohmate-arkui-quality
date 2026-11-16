# uiAppearance 字体缩放查询

来源：历史文档快照（原文已下线，需按事实来源裁决链复核）的 `@ohos.uiAppearance` 章节。

`uiAppearance` 从 API version 20 开始提供系统字体缩放查询：

| API | 说明 |
| --- | --- |
| `uiAppearance.getFontScale()` | 获取系统当前字体大小缩放比例。 |
| `uiAppearance.getFontWeightScale()` | 获取系统当前字体粗细缩放比例。 |

两个接口的系统能力均为 `SystemCapability.ArkUI.UiAppearance`，原文列出的错误码为 `500001`（内部错误）。

## 使用边界

- 本切片只补充查询接口事实，不替代 `onConfigurationUpdated` 与 `config.fontSizeScale` / `config.fontWeightScale` 的生命周期适配路径。
- 深浅色模式查询 `uiAppearance.getDarkMode()` 转 `harmonyos-arkui-theme`。
- 应用页面应根据目标端形态做字号、粗细、截断、重排与读屏复检，不能将单次查询当作适配完成。
