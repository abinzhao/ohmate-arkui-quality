---
name: "harmonyos-arkui-theme"
description: "提供 ArkUI 主题与颜色模式指南，覆盖 WithTheme、CustomTheme、深浅色、Force Dark 和应用内换肤。涉及 ArkUI 主题适配时调用。"
---

# ArkUI 主题技能

本技能依据历史文档快照（原文已下线，需按事实来源裁决链复核）、历史文档快照（原文已下线，需按事实来源裁决链复核）的主题章节、历史文档快照（原文已下线，需按事实来源裁决链复核）的 `WithTheme` 章节及历史文档快照（原文已下线，需按事实来源裁决链复核）中自定义组件的 `onWillApplyTheme` 事实，维护标准 ArkUI `WithTheme`、应用颜色模式、Force Dark 和应用内主题换肤的能力索引、作用范围、版本边界与相邻技能路由。API10、API11 只补充主题事实，不作为单体 Skill 路由。

本技能不是 HDS 技能，也不替代应用配置字段说明。开发鸿蒙页面或组件时，若需求是标准 ArkUI 局部主题作用域、应用内颜色模式、Force Dark 或自定义配色，使用本技能；若是资源目录、`configuration.json`、`module.json5` metadata、状态栏深浅色、Web 深色模式或 HDS 组件 `withTheme`，转交相邻 skill。

## 技能定位

- 作为标准 ArkUI `WithTheme`、颜色模式和应用内主题换肤的检索入口。
- 负责记录 `WithTheme`、`WithThemeOptions`、`ThemeColorMode`、`CustomTheme`、`CustomColors` 的能力边界。
- 负责记录支持组件列表、API 26.0.0 新增支持组件、Stage 模型限制、单子组件限制和 dark.json 生效要求。
- 负责记录指南04定义的深色资源、颜色模式监听、高性能颜色切换、`OH_ArkUI_SetForceDarkConfig` 和 `ThemeControl` 边界。
- 不替代 HDS 组件主题、资源主题配置、ArkGraphics 2D 主题字体、Web 主题通信和深色模式 UX 校验。

## 触发规则

- 用户提到 `WithTheme`、局部主题、局部深浅色、自定义配色、`ThemeColorMode`、`CustomTheme` 时调用。
- 用户需要判断某个标准 ArkUI 组件是否支持 `WithTheme` 时调用。
- 用户需要区分标准 `WithTheme` 与 HDS `withTheme` 或 `module.json5 systemTheme` 时调用。
- 用户涉及 `configColorModeChangePerformanceInArkUI`、`OH_ArkUI_SetForceDarkConfig`、`allowForceDark`、`ThemeControl.setDefaultTheme`、`uiAppearance.getDarkMode`、深色资源或应用内换肤时调用。

## 覆盖范围

- `WithTheme(options: WithThemeOptions)`。
- `WithThemeOptions.theme?: CustomTheme`。
- `WithThemeOptions.colorMode?: ThemeColorMode`。
- `CustomTheme` / `CustomColors` 的局部组件缺省配色。
- 文档明确列出的支持组件和 API 26.0.0 新增支持组件。
- 指南04定义的应用深浅色资源、颜色模式、高性能切换、Force Dark 和应用内 `CustomTheme`。

## 不适用范围

- HDS `HdsNavigation.withTheme` / `HdsNavDestination.withTheme` 和 HDS 组件主题能力 → `harmonyos-ui-design-kit`。
- 深色资源目录和配置字段 → `harmonyos-app-config`；本技能负责指南04定义的颜色模式、Force Dark 和应用内主题行为。
- 状态栏深浅色与沉浸式状态栏文字颜色 → `harmonyos-window-management` / `harmonyos-immersive-effects`。
- 标准信息展示组件 `Counter`、`DataPanel`、`Gauge`、`LoadingProgress` 等具体 API → `harmonyos-arkui-information-display`。
- 应用级 `module.json5 systemTheme` 配置 → `harmonyos-app-config`。
- 主题字体、自定义字体、文本渲染主题字体 → `harmonyos-arkgraphics-2d`。
- ArkWeb 与 Web 页面主题同步 → `harmonyos-arkweb`。
- 颜色资源、深色资源、资源匹配和本地化 → `harmonyos-localization-kit` 或项目资源规范。
- 文档未定义的主题能力、设备差异、组件支持和兼容性结论不实现。

## 文档切片索引

| 切片 | 主题 | 使用场景 |
| --- | --- | --- |
| [00-index.md](./text/00-index.md) | 能力索引 | 快速判断应查哪个切片 |
| [01-withtheme.md](./text/01-withtheme.md) | WithTheme 基础能力 | 局部深浅色、自定义配色、接口参数 |
| [02-supported-components-and-boundaries.md](./text/02-supported-components-and-boundaries.md) | 支持组件与边界 | 支持组件、API 26 新增、相邻 skill |
| [03-app-color-mode-and-theme-switching.md](./text/03-app-color-mode-and-theme-switching.md) | 应用颜色模式与换肤 | 深浅色资源、Force Dark、ThemeControl、应用内换肤 |
| [04-theme-api01-tokens.md](./text/04-theme-api01-tokens.md) | 标准主题 Token | `Theme`、`Colors`、`CustomDarkColors`、ThemeControl 调用时机 |
| [05-ui-appearance.md](./text/05-ui-appearance.md) | 系统外观查询 | `DarkMode`、深浅色、字体大小和字体粗细缩放查询 |

## 推荐执行顺序

1. 判断需求是标准 `WithTheme`、HDS `withTheme`、应用配置主题，还是字体/资源主题。
2. 若为标准 `WithTheme`，读取 `01-withtheme.md`。
3. 若要判断组件是否支持主题作用域，读取 `02-supported-components-and-boundaries.md`。
4. 涉及 `Theme`、颜色 token、深浅色 token 与 `ThemeControl` 时机时，读取 `04-theme-api01-tokens.md`。
5. 涉及应用级深色模式时，优先使用资源目录和系统资源；Web 页面需转 `harmonyos-arkweb` 单独适配。
5. 涉及深色模式视觉、对比度和多端体验时，同步触发设计与 UX 校验技能。
6. 涉及应用配置或 Native/C API 时，分别联动 `harmonyos-app-config` 和 `harmonyos-native-module-integration-skill`。

## 关键限制

- `WithTheme` 从 API version 12 开始支持。
- `WithTheme` 仅 Stage 模型。
- `WithTheme` 支持单个子组件。
- `WithTheme` 不支持通用属性。
- `WithTheme` 不支持通用事件。
- 设置局部深浅色时，需要添加 `dark.json` 资源文件，深浅色模式才会生效。

## 与相邻 skill 的路由关系

- `harmonyos-ui-design-kit`：负责 HDS 组件 `withTheme` 能力；本技能负责标准 ArkUI `WithTheme`。
- `harmonyos-arkui-information-display`：负责标准信息展示组件本体；本技能只记录其是否支持 `WithTheme`。
- `harmonyos-app-config`：负责 `module.json5 systemTheme` 等应用配置主题。
- `harmonyos-arkgraphics-2d`：负责主题字体和文本渲染主题字体。
- `harmonyos-arkweb`：负责 Web 主题通信。
- `harmonyos-native-module-integration-skill`：负责 `OH_ArkUI_SetForceDarkConfig` 等 Native/C API 接入。
- `harmonyos-general-design-assistant` 与 `harmonyos-ux-standard-validator`：负责深色模式和主题体验校验。

## 超出文档边界时的处理

- 不编造 `WithTheme` 支持组件、参数、默认值或兼容性结论。
- 如果需求不在《ArkTS组件-主题.md》或指南04主题切片明确覆盖范围内，必须说明“文档未定义，当前 skill 不实现”，并转交相邻 skill。
