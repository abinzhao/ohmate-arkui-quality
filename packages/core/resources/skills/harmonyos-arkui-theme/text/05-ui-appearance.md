# uiAppearance 系统外观查询

来源：历史文档快照（原文已下线，需按事实来源裁决链复核）的 `@ohos.uiAppearance` 章节。

## 能力与版本

`uiAppearance` 从 API version 20 开始支持，用于查询系统当前的基础外观信息。

| API | 返回值 | 说明 |
| --- | --- | --- |
| `getDarkMode()` | `DarkMode` | 获取系统当前深浅色模式。 |
| `getFontScale()` | `number` | 获取系统当前字体大小缩放比例。 |
| `getFontWeightScale()` | `number` | 获取系统当前字体粗细缩放比例。 |

`DarkMode` 只定义：

- `ALWAYS_DARK`：系统始终为深色。
- `ALWAYS_LIGHT`：系统始终为浅色。

## 错误与边界

- 系统能力为 `SystemCapability.ArkUI.UiAppearance`。
- 三个查询接口在原文中均列出 `500001`，表示内部错误。
- 本模块只提供查询；原文未定义监听、设置系统外观或应用颜色模式的 API。

## 路由

- 深浅色资源、应用内主题、Force Dark、`WithTheme` 和主题 Token 仍由本技能其他切片承接。
- 字体缩放与字体粗细的页面适配、生命周期更新和适老化体验转 `harmonyos-accessibility-aging`。
- 视觉对比度和多端体验仍需联动设计与 UX 校验。
