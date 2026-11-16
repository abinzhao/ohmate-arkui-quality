# 错误码、版本与实现约束

## 参数错误

- `401`：通用参数错误，通常是必填参数缺失或类型错误。
- `890001`、`8900001`：I18n 参数校验失败。原文要求以接口实际报错为准，并检查参数值是否合法。

## 资源管理错误码

| 错误码 | 原文定义的排查方向 |
| --- | --- |
| `9001001` | 资源 ID 无效，或 HAR/HSP 等场景的 ID 为 `-1` |
| `9001002` | 资源 ID 无匹配资源、类型不匹配或资源引用解析失败 |
| `9001003` | 资源名称无效 |
| `9001004` | 资源名称无匹配资源、类型不匹配或资源引用解析失败 |
| `9001005` | rawfile 相对路径无效 |
| `9001006` | 资源循环引用，原文说明解析引用超过 20 次 |
| `9001007` | 按 ID 获取的资源格式化失败 |
| `9001008` | 按名称获取的资源格式化失败 |
| `9001009` | 无法访问未映射到应用沙箱的系统资源 |
| `9001010` | overlay 路径不存在或当前应用无访问权限 |

## 版本与模型

- `@ohos.i18n` 首批接口从 API 7 起；`@ohos.intl` 首批接口从 API 6 起；具体接口的卡片、元服务和设备限制不统一，必须以条目为准。
- `@ohos.intl` 中原文列出的 `Locale`、`DateTimeFormat`、`PluralRules`、`RelativeTimeFormat` 在 API 20 起废弃，应使用 `Intl` 对应能力。
- `@ohos.resourceManager` 首批 API 从 API 6 起；Stage 模型 API 9 起通过 `Context.resourceManager` 获取对象；`getSysResourceManager` 从 API 20 起。
- `@ohos.sendableResourceManager`、global `SendableResource` 从 API 12 起；global `RawFileDescriptor` 从 API 8 起，global `Resource` 从 API 9 起。
- API 26.0.0 的 ChineseCalendar、SymbolDateTimeFormat、SymbolNumberFormat、ISO8601DateTimeFormat、编码识别、部分 Bidi 与应用默认时区 API 仅限 Stage 模型。

## 通用限制

- 不能因同一模块的接口支持元服务、卡片、设备或 Stage 模型，就推断其他接口同样支持。
- 示例中的时间、格式化输出、语言名称、资源值和系统资源均不是稳定业务常量。
- 当文档未定义目标 API、版本、权限或错误行为时，必须标记为待核对，而不是以相近 API 补全。
