# 标准主题 Token 与 ThemeControl（API01/API11）

来源：

- 历史文档快照（原文已下线，需按事实来源裁决链复核）的 `@ohos.arkui.theme`。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）的自定义组件 `onWillApplyTheme` 章节。

## 主题对象

- `Theme` 表示当前生效主题，可通过 `onWillApplyTheme` 获取。
- `Theme.colors` 是 `Colors` 主题颜色集合。
- `CustomTheme` 可声明 `colors?: CustomColors` 与 `darkColors?: CustomDarkColors`。
- `CustomColors` 和 `CustomDarkColors` 都是 `Partial<Colors>`。
- `darkColors` 未设置时，颜色与浅色 `colors` 一致，不会随颜色模式变化，除非颜色通过 `dark` 目录资源设置。

## Colors Token 范围

文档定义的 token 按职责分组如下：

| 分类 | Token |
| --- | --- |
| 核心语义色 | `brand`、`primary`、`onPrimary`、`container`、`warning`、`alert`、`confirm` |
| 字体色 | `fontPrimary`、`fontSecondary`、`fontTertiary`、`fontFourth`、`fontEmphasize`、`fontOnPrimary`、`fontOnSecondary`、`fontOnTertiary`、`fontOnFourth` |
| 图标色 | `iconPrimary`、`iconSecondary`、`iconTertiary`、`iconFourth`、`iconEmphasize`、`iconSubEmphasize`、`iconOnPrimary`、`iconOnSecondary`、`iconOnTertiary`、`iconOnFourth` |
| 背景色 | `backgroundPrimary`、`backgroundSecondary`、`backgroundTertiary`、`backgroundFourth`、`backgroundEmphasize` |
| 组件色 | `compForegroundPrimary`、`compBackgroundPrimary`、`compBackgroundPrimaryTran`、`compBackgroundPrimaryContrary`、`compBackgroundGray`、`compBackgroundSecondary`、`compBackgroundTertiary`、`compBackgroundEmphasize`、`compBackgroundNeutral`、`compDivider`、`compCommonContrary`、`compBackgroundFocus`、`compFocusedPrimary`、`compFocusedSecondary`、`compFocusedTertiary` |
| 交互色 | `interactiveHover`、`interactivePressed`、`interactiveFocus`、`interactiveActive`、`interactiveSelect`、`interactiveClick` |

API version 26.0.0 新增 `primary`、`onPrimary`、`container`。以非资源 `ResourceColor` 设置它们时，文档定义的字体、图标、组件和交互 token 会按映射关系推导缺省值；不得自行扩展该映射范围。

## ThemeControl

`ThemeControl.setDefaultTheme(theme)` 将自定义主题设为应用内组件默认主题。

- 页面内调用时，必须在页面 `build` 前执行。
- UIAbility 中调用时，必须在 `windowStage.loadContent` 成功回调中执行。
- `setDefaultTheme(undefined)` 可清除先前自定义主题。
- 本能力只影响应用内组件；不支持在 UIAbility 或窗口层直接设置，不支持 C API、Node API 直接设置。

## 适用范围与边界

- 标准 ArkUI `WithTheme`、局部主题与局部深浅色：读取 `01-withtheme.md`。
- 应用深浅色资源、Force Dark、配置和运行时切换：读取 `03-app-color-mode-and-theme-switching.md`。
- HDS `withTheme`：转 `harmonyos-ui-design-kit`。
- 主题 token 的组件具体生效范围以 API01 明确列举的组件为准；文档未列出的组件不应推断支持。
