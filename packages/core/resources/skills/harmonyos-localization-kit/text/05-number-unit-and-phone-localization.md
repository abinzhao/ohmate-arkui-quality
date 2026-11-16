# 数字、度量衡与电话号码本地化

## 数字、货币与单位

- 使用 `Intl.NumberFormat` 展示十进制、百分数、货币和单位，并按区域配置分组、精度、舍入、记数法、符号和单位显示。
- `NumberFormat.formatRange` 支持数字范围；`unitUsage` 用于原文定义的面积、身高、道路、风速、体温、天气、燃料、文件大小等使用场景。
- `I18NUtil.unitConvert(fromUnit, toUnit, value, locale, style?)` 在 `SI`、`US`、`UK` 度量体系之间转换并格式化；显示风格仅为 `long`、`short`、`narrow`。
- API 23 的 `AdvancedMeasureFormat` 使用既有 `Intl.NumberFormat`，可按 `UnitUsage` 自动转换合适单位，仅限 Stage 模型。
- `SimpleNumberFormat` 通过数字框架字符串格式化；API 20 使用 `Intl.Locale` 的接口替代 API 18 `intl.Locale` 重载。

## 电话号码

- `PhoneNumberFormat(country, options?)` 基于国家地区创建格式化对象。
- `isValidNumber(phoneNumber)` 判断在该国家地区是否为有效号码。
- `format(phoneNumber)` 支持 `E164`、`INTERNATIONAL`、`NATIONAL`、`RFC3966` 与 `TYPING`；`TYPING` API 12 起支持拨号中的实时格式化。
- `getLocationName(phoneNumber, locale)` 返回归属地，无效号码返回空字符串；API 23 起 `TYPING` 支持实时归属地。
- 查询其他地区号码归属地时，原文要求在号码前加 `00` 加国际区号。

## 展示约束

- 金额的业务精度、舍入规则与存储模型不由格式化 API 决定；格式化只负责显示。
- 数字、货币、单位和电话号码的输出不得由调用方再次手工拼接、截取或解析。
- 旧 `@ohos.intl.NumberFormat` 见 [08](./08-intl-ecma402-and-deprecation.md)，新增实现按原文优先使用 `Intl.NumberFormat`。
