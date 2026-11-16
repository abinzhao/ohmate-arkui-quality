# 日期、日历、时区与节假日

## 日历与农历

- `i18n.getCalendar(locale, type?)` 创建日历，支持 buddhist、chinese、coptic、ethiopic、hebrew、gregory、indian、islamic_civil、islamic_tbla、islamic_umalqura、japanese、persian。
- `Calendar` 支持设置 `Date` 或时间戳、设置年月日时分秒、时区、周起始日与首周最小天数；可读取字段、显示名称、周末、时间戳和相差天数，并对限定字段做加减。
- 月份从 0 开始；`compareDays` 按毫秒精度计算，不足一天按一天计。
- API 26.0.0 的 `getChineseCalendar(locale?)`、`ChineseCalendar.setChineseCalendarTime` 与 `ChineseCalendar.checkLeapMonth` 仅限 Stage 模型。农历年份范围为 1900 至 2100，干支年为 1 至 60，月份从 0 开始。

## 时区与夏令时

- `getTimeZone(zoneID?)` 与 `TimeZone` 提供 ID、显示名称、原始偏移、某时刻偏移、支持的时区/城市 ID、城市显示名、城市时区和按经纬度推荐时区。
- API 20 的 `getZoneRules()`、`ZoneRules.nextTransition()` 与 `ZoneOffsetTransition` 用于读取下一跳变点及跳变前后偏移。
- API 26.0.0 的 `isDaylightSavingTime(date)`、`setAppDefaultTimeZoneById(zoneID)`、`getAppDefaultTimeZone()` 仅限 Stage 模型；应用默认时区仅在应用运行生命周期内有效。
- 夏令时跳入可能产生本地时间空缺，跳出可能重复时间。原文建议存储和传输使用 UTC 或 GMT，并在夏令时显示中标明夏令时。

## 日期格式化选择

- 常规区域敏感展示优先使用 `Intl.DateTimeFormat`。
- 需模式或框架字符串时使用 `getSimpleDateTimeFormatByPattern` 或 `getSimpleDateTimeFormatBySkeleton`；API 20 版本接收 `Intl.Locale`，API 18 的 `intl.Locale` 重载已废弃。
- `I18NUtil.getDateOrder(locale)` 可查询年月日顺序；`getTimePeriodName(hour, locale?)` 返回本地化时段名称。
- ISO 标准输出使用 API 26.0.0 的 `ISO8601DateTimeFormat`，其默认时区为 UTC；仅限 Stage 模型。

## 节假日

- `HolidayManager(icsPath)` 解析应用具有读取权限的 iCalendar `.ics` 文件。
- `isHoliday(date?)` 判断节假日；`getHolidayInfoItemArray(year?)` 返回节假日及其多语言名称。
- 节假日数据来源是调用方提供的 `.ics` 文件；文档未定义在线更新、系统节假日库或自动下载能力。
