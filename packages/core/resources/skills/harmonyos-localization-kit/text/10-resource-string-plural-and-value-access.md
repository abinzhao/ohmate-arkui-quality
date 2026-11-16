# 字符串、复数与基础资源访问

## 字符串和数组

`ResourceManager` 可按资源 ID、资源名称或 `Resource` 获取：

- 字符串：`getStringSync`、`getStringValue`、`getStringByNameSync`、`getStringByName`、`getString`。
- 字符串数组：`getStringArrayValueSync`、`getStringArrayByNameSync`、异步 `getStringArrayValue`、`getStringArrayByName`、`getStringArray`。
- 基础值：布尔值、数字和颜色分别使用对应 `getBoolean`、`getNumber`、`getColor` 系列接口。

同一能力存在同步、回调和 Promise 重载时，必须按目标 SDK 的精确签名选择；不能根据相邻资源类型推断任一重载存在。

## 格式化字符串与复数

- 字符串和复数字符串接口接受按占位符顺序传入的 `string | number` 参数。
- 复数资源支持整数和双精度数量的同步接口，以及按 ID、名称或 `Resource` 的 `getPluralString*` 同步/异步接口。
- 多语言复数形式由资源中的 quantity 和数量参数选择；不要在代码中实现语言的单复数分支。
- 原文示例的格式化占位符包括 `%s`、`%d`、`%f`。参数数量、类型和占位符不一致会导致 `9001007` 或 `9001008`。

## 资源引用约束

- 资源类型必须与访问接口匹配，例如 string 接口不能读取 integer 资源。
- 使用 `$string:`、`$integer:` 等资源引用时，超过原文规定的解析上限或循环引用会产生 `9001006`。
- 资源 ID 无效、资源名称无效或当前配置无匹配资源时，按 [16](./16-errors-versions-and-constraints.md) 中的 `9001001` 至 `9001004` 排查。

## 可翻译性

- 面向用户的文案优先使用字符串或复数资源，变化部分使用占位符，不直接拼接多个翻译片段。
- 翻译语境、资源配置与测试流程见 [14](./14-localization-resources-and-translatability.md) 和 [15](./15-localization-testing.md)。
