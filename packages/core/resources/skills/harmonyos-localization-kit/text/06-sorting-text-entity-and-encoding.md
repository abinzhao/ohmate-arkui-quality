# 排序、字符、实体与编码处理

## 排序与索引

- 区域敏感排序使用 `Intl.Collator`，并按 `usage`、`sensitivity`、`ignorePunctuation`、`collation`、`numeric` 与 `caseFirst` 配置。
- `i18n.getInstance(locale?)` 创建 `IndexUtil`；`getIndexList()` 获取区域索引，`addLocale(locale)` 合并多区域索引，`getIndex(text)` 获取文本索引值。
- 索引列表首尾的省略项和某个文本无索引时的空字符串是 API 行为，调用方不能自行假设字母集合或拼音规则。

## 字符、音译与标准化

- `Unicode` 可判断首字符的数字、空格、空白、RTL、表意文字、字母、大小写与通用类别。
- API 26.0.0 的 `Unicode.detectEncoding(bytes)` 返回原文列举的编码名称和 0 至 100 的置信度，仅限 Stage 模型。
- `Transliterator.getAvailableIDs()` 查询支持的转换 ID；`getInstance(id).transform(text)` 执行音译。中文多音字可能无法按正确读音转拼音。
- `Normalizer.getInstance(NFC | NFD | NFKC | NFKD).normalize(text)` 执行 Unicode 文本标准化。
- `getLineInstance(locale)` 返回 `BreakIterator`，可设置文本、读取可换行点、前后移动、查询当前位置和判断边界。

## 文本实体

- `EntityRecognizer(locale?)` 根据区域识别文本实体。
- `findEntityInfo(text)` 当前仅识别 `phone_number` 与 `date`，返回实体类型、起止位置。
- 该能力不等于通用 NLU、联系人解析或日期业务解析；原文未定义的实体类型不应推断支持。

## 路由边界

- 组件索引条的 UI 展示转 `harmonyos-arkui-information-display`。
- 文本渲染、换行样式与富文本组件转 `harmonyos-text-skill`。
