# 差异化、跨包与系统资源

## 差异化资源

- `getOverrideConfiguration()` 获取可用于差异化资源的配置。
- `getOverrideResourceManager(configuration?)` 返回按指定配置匹配资源的 ResourceManager；可用于在浅色模式下读取深色资源等场景。
- `updateOverrideConfiguration(configuration)` 更新差异化资源管理对象配置。
- 差异化资源仅限应用自身资源和系统资源，不包括主题资源。

## overlay 资源

- `addResource(path)` 在运行时加载指定 HSP 或 HAP 的 overlay 资源；`removeResource(path)` 移除并还原被覆盖资源。
- path 必须为可访问 HSP/HAP 资源包绝对路径；原文错误码为 `9001010`。
- overlay 不支持 rawfile 和 resfile。它不等于应用内主题系统或 HDS 主题切换。

## 跨 HAP/HSP

- 跨包资源先获取对应模块 Context，再优先使用资源名称或 ID 接口。
- 在中间码 HAR、字节码 HAR 的 API 22 及以前，`$r(...).id` 可能为 `-1`；原文建议使用 `getStringByName()` 等按名称接口。
- API 23 起，中间码 HAR、字节码 HAR 的资源 ID 访问可正常使用，仍须按真实 SDK 版本判断。

## 系统资源

- API 20 起用 `resourceManager.getSysResourceManager()` 获取系统资源管理对象。
- 旧 `resourceManager.getSystemResourceManager()` API 20 起废弃。
- 系统资源未映射到应用沙箱时获取失败，错误码为 `9001009`；不得假设所有系统资源均可访问。
