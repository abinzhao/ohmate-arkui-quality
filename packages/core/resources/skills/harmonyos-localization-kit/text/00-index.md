# 本地化开发服务索引

## 文档依据

- 历史文档快照（原文已下线，需按事实来源裁决链复核）：Localization Kit 指南与 `@ohos.i18n`、`@ohos.intl`、`@ohos.resourceManager`、`@ohos.sendableResourceManager` API。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）：既有 UI 国际化、组件镜像、Canvas 文本方向与 XComponent 边界。

本文档仅重构上述来源中的能力。未在切片中出现的 API、权限、版本或实现行为不属于本技能依据。

## 场景路由

| 场景 | 切片 |
| --- | --- |
| 本地化原则、区域 ID、系统能力与设备/版本总览 | [02](./02-localization-overview-and-locale-id.md) |
| 系统和应用语言、用户偏好、显示名称 | [03](./03-language-preferences-and-name-localization.md) |
| 日期、日历、农历、时区、夏令时、节假日 | [04](./04-date-calendar-timezone-and-holiday.md) |
| 数字、货币、度量衡、电话号码 | [05](./05-number-unit-and-phone-localization.md) |
| 排序、索引、字符、音译、文本实体、编码 | [06](./06-sorting-text-entity-and-encoding.md) |
| I18n 高级日期/数字格式化与富文本格式化 | [07](./07-i18n-advanced-formatting.md) |
| 旧 `@ohos.intl` API 的迁移边界 | [08](./08-intl-ecma402-and-deprecation.md) |
| `Configuration`、ResourceManager 与资源匹配 | [09](./09-resource-manager-configuration.md) |
| 字符串、数组、复数与基础值资源 | [10](./10-resource-string-plural-and-value-access.md) |
| 媒体、rawfile、Symbol、overlay 与差异化资源 | [11](./11-resource-media-rawfile-and-symbol.md) |
| 跨 HAP/HSP、系统资源与资源 ID 兼容 | [12](./12-resource-override-cross-package-and-system.md) |
| `Resource`、`SendableResource` 与跨线程转换 | [13](./13-sendable-resource-and-global-types.md) |
| RTL/LTR、Bidi、镜像与本地化路径 | [01](./01-ui-internationalization-and-rtl.md) |
| 多语言资源、可翻译性与复数文案 | [14](./14-localization-resources-and-translatability.md) |
| 伪本地化与语言测试 | [15](./15-localization-testing.md) |
| 错误码、废弃项、版本、模型与实现限制 | [16](./16-errors-versions-and-constraints.md) |

## 相邻技能

- 配置与资源目录：`harmonyos-app-config`。
- 文本组件和 `StyledString` 渲染：`harmonyos-text-skill`。
- 方向相关布局属性：`harmonyos-arkui-layout-containers`。
- 线程模型、TaskPool、Worker 和 Sendable 约束：`arkts-concurrency-taskpool-worker-skill`。
- 设计与 UX 检查：`harmonyos-general-design-assistant`、`harmonyos-ux-standard-validator`。

## 检索原则

- 优先按业务场景选切片，不因源文档中 API 相邻而跨域使用。
- API 的起始版本、废弃、模型与元服务限制以具体切片为准。
- 格式化返回值只用于界面展示；资源和区域行为不得从示例输出推断为固定规则。
