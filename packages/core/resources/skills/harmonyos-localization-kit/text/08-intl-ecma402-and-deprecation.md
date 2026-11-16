# `@ohos.intl` 与 ECMA 402 迁移边界

## 原文覆盖

原文的 `@ohos.intl` 模块覆盖 `Locale`、`DateTimeFormat`、`NumberFormat`、`Collator`、`PluralRules` 与 `RelativeTimeFormat`。首批接口从 API 6 或 API 8 起提供，部分 API 支持 ArkTS 卡片，API 12 起原文列出的接口支持元服务。

## API 20 废弃结论

- `intl.Locale`、`intl.DateTimeFormat`、`intl.PluralRules`、`intl.RelativeTimeFormat` 及其选项类型在 API 20 起废弃。
- 新增实现按原文使用对应 `Intl.Locale`、`Intl.DateTimeFormat`、`Intl.PluralRules`、`Intl.RelativeTimeFormat`。
- `intl.NumberFormat` 和 `intl.Collator` 的旧示例只用于理解原文参数语义；在新实现中使用 `Intl` 时仍须以目标 SDK 的类型定义为准。

## 功能映射

| 原文对象 | 主要用途 |
| --- | --- |
| `Locale` | 区域字符串、最大化/最小化语言、脚本和地区信息 |
| `DateTimeFormat` | 日期时间和日期时间范围格式化 |
| `NumberFormat` | 数字、货币、单位、范围、精度、舍入与表示法 |
| `Collator` | 区域敏感比较、排序和搜索 |
| `PluralRules` | 返回 `zero`、`one`、`two`、`few`、`many`、`other` 类别 |
| `RelativeTimeFormat` | 指定时间单位的相对时间文本和 parts |

## 使用限制

- `Intl` 或旧 `intl` 的格式化输出均只用于展示，受 CLDR 演进影响。
- 原文未列出的 `@ohos.intl` 类、选项或行为不作为本技能结论。
- 复数资源的读取由 ResourceManager 承接，见 [10](./10-resource-string-plural-and-value-access.md)。
