# 02 支持组件与边界

本切片整理 `WithTheme` 支持的系统组件和相邻能力边界，支持范围依据历史文档快照（原文已下线，需按事实来源裁决链复核）的完整列表维护。

## API 12 起支持组件

`WithTheme` 文档列出的支持系统组件包括：

- `TextInput`
- `Search`
- `Button`
- `Badge`
- `Swiper`
- `Text`
- `Select`
- `Menu`
- `TimePicker`
- `DatePicker`
- `TextPicker`
- `Checkbox`
- `CheckboxGroup`
- `Radio`
- `Slider`
- `Progress`
- `QRCode`
- `Toggle`
- `TextClock`
- `PatternLock`
- `Divider`

## API 26.0.0 起新增支持

从 API version 26.0.0 开始新增：

- `CalendarPicker`
- `UIPickerComponent`
- `TextArea`
- 属性字符串
- `Gauge`
- `DataPanel`
- `RichEditor`
- `MenuItem`
- `MenuItemGroup`
- `Image`
- `ImageAnimator`
- `Counter`
- `bindSheet`
- `LoadingProgress`

## 与本仓库 skill 的路由关系

| 需求 | 路由 |
| --- | --- |
| 标准 ArkUI `WithTheme`、`ThemeColorMode`、`CustomTheme` | `harmonyos-arkui-theme` |
| HDS `HdsNavigation.withTheme` / `HdsNavDestination.withTheme` | `harmonyos-ui-design-kit` |
| 应用配置 `module.json5 systemTheme` | `harmonyos-app-config` |
| 标准按钮与选择控件在 `WithTheme` 下的组件 API | `harmonyos-arkui-buttons-selection` + 本技能 |
| 标准菜单组件在 `WithTheme` 下的组件 API | `harmonyos-arkui-common-events-attributes` + 本技能 |
| `Divider` 组件 API | `harmonyos-arkui-layout-containers` |
| Text、RichText、属性字符串、TextArea、Search、RichEditor 具体 API | 对应文本/输入 skill |
| `Counter`、`DataPanel`、`Gauge`、`LoadingProgress` 等信息展示组件 API | `harmonyos-arkui-information-display` + 本技能 |
| 深色模式、对比度、主题体验校验 | `harmonyos-ux-standard-validator` / `harmonyos-general-design-assistant` |

## 不实现内容

- 文档未定义所有支持组件的完整主题 token 映射，当前 skill 不实现。
- 文档未定义 `CustomColors` 全字段清单，当前 skill 不扩写。
- 文档未定义 HDS 组件和标准 `WithTheme` 的替代关系，当前 skill 不推断。
- 文档未定义主题与资源匹配的完整规则，转到资源/配置相关 skill。
