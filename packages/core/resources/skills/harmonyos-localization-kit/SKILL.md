---
name: "harmonyos-localization-kit"
description: "提供 HarmonyOS 本地化开发服务指南，覆盖区域与语言偏好、I18n/Intl 格式化、资源匹配、RTL/Bidi、跨线程资源与本地化测试。涉及国际化、本地化、多语言、时区、资源管理或伪本地化时调用。"
---

# 鸿蒙本地化开发服务

本技能是 HarmonyOS Localization Kit 的专项入口，负责区域标识、语言偏好、日期数字等文化敏感展示、日历时区、电话与文本处理、多语言资源匹配、资源访问、RTL/Bidi 和本地化测试。

## 技能定位

- 仅依据 `text/` 目录中的切片处理本地化能力；切片未定义的 API、行为、权限或兼容性不实现。
- `@ohos.i18n` 处理 ECMA 402 未定义的国际化增强能力；`@ohos.intl` 中原文列出的旧 API 仅用于存量迁移，新增实现优先使用原文指定的 `Intl` 替代项。
- `@ohos.resourceManager` 负责资源访问与按 `Configuration` 匹配，`@ohos.sendableResourceManager` 只负责 `Resource` 与 `SendableResource` 的互转。
- 格式化结果基于 CLDR，属于展示结果；不得硬编码、解析或基于固定格式作业务判断。

## 触发规则

- 国际化、本地化、多语言、区域 ID、Locale、应用偏好语言、语言/国家地区名称、本地数字、24 小时制。
- 日期时间、日历、农历、ISO 8601、时区、夏令时、节假日、电话格式化、度量衡、货币、区域排序、索引、音译、字符标准化、文本实体或编码识别。
- `@ohos.i18n`、`@ohos.intl`、`Intl.Locale`、`Intl.DateTimeFormat`、`Intl.NumberFormat`、`Collator`、`PluralRules`、`RelativeTimeFormat`。
- `resourceManager`、`Configuration`、多语言资源、复数资源、rawfile、系统资源、overlay、`Resource`、`SendableResource`、跨 HAP/HSP 资源访问。
- RTL/LTR、Bidi、镜像语言、文件路径本地化、伪本地化、`en-XA`、`ar-XB`、翻译测试。

## 适用范围

1. 读取系统区域、应用偏好语言和用户偏好，并在区域变化后刷新展示性内容。
2. 使用区域敏感 API 展示日期、时间、数字、货币、单位、电话、语言地区名称和时区名称。
3. 基于资源名称、资源 ID 或 `Resource` 获取当前配置下最匹配的应用或系统资源。
4. 在跨线程前将 `Resource` 转换为 `SendableResource`，在线程侧转回后再传给资源管理接口。
5. 为多语言资源、文本长度、复数、RTL/Bidi 和伪本地化测试建立可验证的实现与验收项。

## 不适用范围

- `app.json5`、`module.json5`、资源目录结构和应用配置字段转 `harmonyos-app-config`。
- `Text`、`Span`、`StyledString` 等组件显示与排版 API 转 `harmonyos-text-skill`；本技能仅处理本地化格式化对象及其产物语义。
- TaskPool、Worker、Sendable 生命周期和线程通信模型转 `arkts-concurrency-taskpool-worker-skill`；本技能仅说明资源对象转换。
- 普通文件读写、URI、Picker 与文件共享转 `harmonyos-core-file-kit`；本技能仅覆盖 `resources/rawfile` 的资源管理接口。
- HDS 组件、导航、布局和视觉规范转 `harmonyos-ui-design-kit`；本技能不扩展 HDS 未定义行为。
- Canvas 或 XComponent 的绘制、节点和 Native 镜像能力转相应专项技能；不得把 UI 方向适配推断为通用绘制镜像。

## 使用原则

- 先按 [text/00-index.md](./text/00-index.md) 路由，再读取命中的主题切片与 [text/16-errors-versions-and-constraints.md](./text/16-errors-versions-and-constraints.md)。
- 新增实现使用 `Intl.Locale` 与文档标注的未废弃接口；旧 `@ohos.intl` API 仅用于识别迁移边界。
- API 23、API 26.0.0 或标注 Stage、卡片、元服务、FA 模型限制的接口，必须逐项核对，不能从相邻接口推断支持范围。
- Stage 模型通过 `Context.resourceManager` 获取资源管理对象；原文中的 `resourceManager.getResourceManager` 仅限 FA 模型。
- 普通应用不得调用系统应用专属的伪本地化区域切换能力；只能在系统已切换测试区域后完成验证。

## 关键限制

- `TimeZone.setAppDefaultTimeZoneById`、符号格式化、农历与编码识别等 API 26.0.0 增量存在 Stage 模型限制，具体以切片为准。
- `Resource` 不可直接跨线程；只能传递由 `resourceToSendableResource` 得到的 `SendableResource`。
- rawfile 相关接口使用相对 `resources/rawfile` 的路径；overlay 不支持 rawfile 和 resfile 目录。
- HAR/HSP 资源 ID 在原文限定的版本场景可能无效，应按切片改用按名称访问或执行文档规定的上下文获取方式。
- 错误码只按原文处理：I18n 参数校验为 `890001` 或 `8900001`，资源管理为 `9001001` 至 `9001010`，通用参数类型错误为 `401`。

## 典型任务映射

| 任务 | 读取切片 |
| --- | --- |
| 系统/应用语言、区域、显示名称与语言匹配 | `02`、`03` |
| 时间日期、农历、时区、夏令时、节假日 | `04`、`07` |
| 数字、货币、单位、电话 | `05`、`07`、`08` |
| 排序、索引、音译、字符和实体识别 | `06` |
| 资源匹配、字符串/复数、媒体、rawfile、系统资源 | `09` 至 `12` |
| 跨线程资源传递 | `13` |
| RTL/Bidi、翻译准备与本地化测试 | `01`、`14`、`15` |

## 相邻技能与路由

- 资源目录、配置文件与资源分类：`harmonyos-app-config`。
- `StyledString` 的渲染、文本方向、Span 与富文本显示：`harmonyos-text-skill`。
- RTL 相关的布局容器和 `Localized*` 参数：`harmonyos-arkui-layout-containers`；本技能负责区域与方向的本地化事实。
- 资源对象在线程间的实际传输：`arkts-concurrency-taskpool-worker-skill`。
- 语言长度、翻译语境、双向文本和文化敏感内容的设计校验：`harmonyos-general-design-assistant`。
- 伪本地化、镜像布局和多端关键路径的体验复检：`harmonyos-ux-standard-validator`。

## 超出文档边界

文档未定义的语言策略、资源匹配优先级、格式化解析规则、系统配置写入权限或设备行为，不得补充为结论。应标记为待核对项，并通过 DevEco 官方文档或对应专项技能获得证据后再实现。
