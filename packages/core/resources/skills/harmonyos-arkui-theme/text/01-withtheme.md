# 01 WithTheme 基础能力

`WithTheme` 用于设置应用局部页面自定义主题风格，可设置子组件深浅色模式和自定义配色。API10 文档明确其仅支持单个子组件，不支持通用属性和通用事件。

来源补充：历史文档快照（原文已下线，需按事实来源裁决链复核）的“主题 / WithTheme”章节。

## 基础信息

- 起始版本：API version 12。
- 模型约束：仅 Stage 模型。
- 元服务 API：API version 12 起支持。
- 子组件：支持单个子组件。
- 属性：不支持通用属性。
- 事件：不支持通用事件。

## 接口

```ts
WithTheme(options: WithThemeOptions)
```

参数：

| 名称 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `options` | `WithThemeOptions` | 是 | 设置作用域内组件配色 |

## WithThemeOptions

| 名称 | 类型 | 可选 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `theme` | `CustomTheme` | 是 | `undefined` | 自定义作用域内组件缺省配色；默认跟随系统 token 缺省样式 |
| `colorMode` | `ThemeColorMode` | 是 | `ThemeColorMode.SYSTEM` | 指定作用域内组件配色深浅色模式 |

## CustomTheme

```ts
type CustomTheme = import('../api/@ohos.arkui.theme').CustomTheme
```

用于自定义 `WithTheme` 作用域内组件缺省配色。

文档示例中通过实现 `CustomColors` 并传入 `CustomTheme.colors` 自定义颜色，例如：

- `fontPrimary`
- `fontEmphasize`
- `fontOnPrimary`
- `compBackgroundTertiary`
- `backgroundEmphasize`
- `compEmphasizeSecondary`

本技能只记录文档明确示例字段，不扩写完整 `CustomColors` 类型。

## dark.json 要求

设置局部深浅色时，需要添加 `dark.json` 资源文件，深浅色模式才会生效。

示例结构：

```json
{
  "color": [
    {
      "name": "start_window_background",
      "value": "#000000"
    }
  ]
}
```

## 使用边界

- `WithTheme` 作用域只允许单个子组件。
- 标准 ArkUI 组件的局部主题由本技能处理。
- HDS 组件的 `withTheme` 能力由 `harmonyos-ui-design-kit` 处理。
- 需要全局主题配置时，路由到 `harmonyos-app-config`。
