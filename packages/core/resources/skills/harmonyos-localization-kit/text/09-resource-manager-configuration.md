# 资源管理、Configuration 与匹配

## 资源匹配

`@ohos.resourceManager` 按当前 `Configuration` 获取最匹配的应用或系统资源。原文列出的匹配维度为：

- `locale`：语言、文字和国家地区。
- `direction`：横竖屏。
- `colorMode`：深色或浅色。
- `mcc`、`mnc`：移动国家码和移动网络码。
- `deviceType`：Phone、Tablet、Car、PC、TV、Wearable、2in1。
- `screenDensity`：屏幕密度。

资源目录的命名与工程配置转 `harmonyos-app-config`。本切片只描述运行时资源对象、匹配条件和访问限制。

## 获取 ResourceManager

- Stage 模型从 API 9 起通过 `Context.resourceManager` 获取当前上下文的资源管理对象。
- `resourceManager.getResourceManager(...)` 的回调和 Promise 重载仅可在 FA 模型使用。
- API 20 的 `resourceManager.getSysResourceManager()` 用于系统预置资源；访问失败的原文错误码为 `9001009`。
- `ResourceManager` 仅限基于 TS 扩展的声明式开发范式使用。

## ResourceManager 范围与选择

- 可访问当前 `Context` 对应 HAP/HSP 模块资源以及所有系统资源。
- 单 HAP 获取自身资源、跨 HAP/HSP 获取资源时，参数为名称或 ID 的接口比 `Resource` 参数接口耗时更低。
- 跨 HAP/HSP 需先通过 `createModuleContext` 获取对应模块 Context，再使用名称或 ID 访问；具体 Context API 转 `harmonyos-ability-kit-stage`。
- API 22 及以前，中间码 HAR、字节码 HAR 使用资源 ID 会因无效 ID 异常；API 23 起原文说明可正常访问。

## 枚举与信息读取

- `getConfigurationSync/getConfiguration` 读取设备配置。
- `getDeviceCapabilitySync/getDeviceCapability` 读取设备密度和类型。
- `getLocales(includeSystem?)` 获取应用资源语言，按需包含系统资源。
- `getResourceName(resId)` 是 API 26.0.0 Stage 模型接口。
- `release()` API 12 起废弃且原文说明调用无实际作用，不应作为资源生命周期管理方式。
