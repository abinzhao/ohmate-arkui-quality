# 语言偏好与本地化名称

## 系统语言、区域与偏好

`i18n.System` 提供：

- `getSystemLanguage()`、`getSystemRegion()`、`getSystemLocaleInstance()`：读取当前系统语言、国家地区和 `Intl.Locale`。
- `getPreferredLanguageList()`、`getFirstPreferredLanguage()`：读取系统偏好语言列表及首项。
- `is24HourClock()`、`getUsingLocalDigit()`：读取系统时制和本地数字偏好。
- `getSimplifiedLanguage(language?)`：获取语言简化表示；未传参数时按系统语言和地区返回系统支持的方言或简化系统语言。
- `getTemperatureType()`、`getTemperatureName()`、`getFirstDayOfWeek()`：获取温度单位、单位名称和一周起始日。

系统语言、系统地区和系统区域变化可监听公共事件 `COMMON_EVENT_LOCALE_CHANGED`；时制变化使用 `COMMON_EVENT_TIME_CHANGED`，并以事件数据 `24HourChange` 区分时制变化。

## 应用偏好语言

- `setAppPreferredLanguage(language)` 设置应用优先语言；设置为 `default` 后应用重新冷启动才跟随系统语言。
- `getAppPreferredLanguage()` 获取当前应用偏好语言。
- 原文说明应用当前只支持设置一种偏好语言；设置后只影响该应用，资源优先加载其对应语言。
- API 21 起，开发者模式可通过 `param get persist.global.language` 查询系统语言；这不是应用运行时替代 API。

## 名称、语言列表与匹配

- `getDisplayLanguage(language, locale, sentenceCase?)`、`getDisplayCountry(country, locale, sentenceCase?)`：以指定区域显示语言或国家地区名称。
- `getSystemLanguages()`、`getSystemCountries(language)`：获取系统支持的语言及给定语言支持的国家地区。
- `isSuggested(language, region?)`：判断语言是否为地区推荐语言；省略地区时使用 SIM 卡国家地区。
- `I18NUtil.getBestMatchLocale(locale, localeList)`：在候选列表中匹配最接近区域；无匹配返回空字符串。
- `I18NUtil.getThreeLetterLanguage` 与 `getThreeLetterRegion`：将二字母代码转换为三字母代码。

## 使用限制

- 新实现优先传递 `i18n.System.getSystemLocaleInstance()` 返回的 `Intl.Locale`；原文的 `System.getSystemLocale()` API 20 起废弃。
- 不通过硬编码语言码判断语言分支。需要归并方言时，用 `getSimplifiedLanguage` 后结合 `getBestMatchLocale` 和业务候选列表。
- `getDisplay*` 等名称仅用于展示，不能作为存储键、权限判断或业务路由依据。
