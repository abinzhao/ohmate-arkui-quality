# I18n 高级格式化

## 自定义日期时间格式

- `SimpleDateTimeFormat` 由模式字符串或框架字符串创建，`format(date)` 返回本地化字符串。模式支持单引号包裹的自定义文本，框架不支持。
- API 26.0.0 的 `SymbolDateTimeFormat` 继承 `Intl.DateTimeFormat`，可通过 `amPMSymbol` 定制上午/下午符号；数组长度不少于 2。
- `SymbolDateTimeFormat` 支持 `format`、`formatToParts`、范围格式化、`parse` 与 `resolvedOptions`，仅限 Stage 模型。
- `formatRange` 和 `formatRangeToParts` 不使用自定义符号。`parse(text, lenientMode)` 的宽松模式会处理原文示例中的非常规日期，如“5月32日”。

## 自定义数字格式

- API 26.0.0 的 `SymbolNumberFormat` 继承 `Intl.NumberFormat`，可定制零、NaN、正负号、无穷和分组符号，仅限 Stage 模型。
- 支持格式化值和范围、返回 parts、解析与读取解析后的配置。
- `parse(text, lenientMode)` 无法正确解析使用自定义符号的本地化数字字符串；宽松模式可识别原文列举的错误千分符。

## 富文本格式化

- `StyledDateTimeFormat` 使用 `Intl.DateTimeFormat` 或 `SimpleDateTimeFormat`，按年、月、日、时、分、秒、时段、星期、纪元和时区名称配置 `TextStyle`，返回 `StyledString`。
- `StyledNumberFormat` 使用 `Intl.NumberFormat` 或 `SimpleNumberFormat`，按整数、小数点、小数部分和单位配置 `TextStyle`，返回 `StyledString`。
- API 20 的 `StyledNumberFormat` 构造函数使用 `Intl.NumberFormat`；API 18 使用 `intl.NumberFormat` 的重载已废弃。
- `StyledString` 的组件渲染、样式和交互不属于本技能，转 `harmonyos-text-skill`。

## 实现限制

- 高级格式化只改变显示或文档定义的解析结果，不改变业务数据存储策略。
- API 26.0.0 的格式化与解析能力必须同时检查起始版本和 Stage 模型限制。
