# 00 主题切片索引

本目录依据历史文档快照（原文已下线，需按事实来源裁决链复核）、历史文档快照（原文已下线，需按事实来源裁决链复核）的主题章节与历史文档快照（原文已下线，需按事实来源裁决链复核）的 `WithTheme` 章节整理，面向 AI 检索与路由使用。API10 只补充主题域事实，不创建单体路由。

## 能力覆盖

| 能力 | 起始版本 | 主题 | 主要切片 |
| --- | --- | --- | --- |
| `WithTheme` | API 12 | 局部页面自定义主题风格、深浅色模式、自定义配色 | [01-withtheme.md](./01-withtheme.md) |
| `WithThemeOptions` | API 12 | `theme`、`colorMode` | [01-withtheme.md](./01-withtheme.md) |
| `CustomTheme` | API 12 | 自定义配色 | [01-withtheme.md](./01-withtheme.md) |
| 支持组件列表 | API 12 / API 26.0.0 | 标准 ArkUI 组件支持范围 | [02-supported-components-and-boundaries.md](./02-supported-components-and-boundaries.md) |
| 应用颜色模式与换肤 | API 20 / API 21 / API 26.0.0 | 深浅色资源、颜色模式、高性能切换、Force Dark、应用内主题 | [03-app-color-mode-and-theme-switching.md](./03-app-color-mode-and-theme-switching.md) |
| 标准主题 Token | API 12 / API 20 / API 26.0.0 | `Theme`、`Colors`、`CustomDarkColors`、ThemeControl | [04-theme-api01-tokens.md](./04-theme-api01-tokens.md) |

## 路由

| 场景 | 加载文件 |
| --- | --- |
| `WithTheme` 接口、`WithThemeOptions`、局部深浅色、自定义配色 | [01-withtheme.md](./01-withtheme.md) |
| 判断组件是否支持 `WithTheme`、API 26 新增支持范围、相邻 skill 边界 | [02-supported-components-and-boundaries.md](./02-supported-components-and-boundaries.md) |
| 应用深浅色、颜色模式性能优化、Force Dark、应用内主题换肤 | [03-app-color-mode-and-theme-switching.md](./03-app-color-mode-and-theme-switching.md) |
| `Theme`、`Colors` Token、`CustomDarkColors`、ThemeControl 时机 | [04-theme-api01-tokens.md](./04-theme-api01-tokens.md) |
| `uiAppearance.getDarkMode`、系统字体大小/粗细缩放查询 | [05-ui-appearance.md](./05-ui-appearance.md) |

## 快速边界

- 标准 ArkUI `WithTheme`：本技能。
- HDS `withTheme`：`harmonyos-ui-design-kit`。
- `module.json5 systemTheme`：`harmonyos-app-config`。
- 主题字体和文本渲染：`harmonyos-arkgraphics-2d`。
- 深色模式 UX 校验：`harmonyos-ux-standard-validator`。
- 系统字体缩放和字体粗细适配：`harmonyos-accessibility-aging`。
- 应用配置、`configuration.json`、深色资源目录和 `module.json5` metadata：`harmonyos-app-config`。
