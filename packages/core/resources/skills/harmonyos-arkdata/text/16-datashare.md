# DataShare 跨应用数据共享

## 能力定义

DataShare 支持数据提供方和数据访问方之间的一对多数据共享，提供增、删、改、查、订阅和共享配置能力。

导入：

```ts
import { dataShare, dataSharePredicates } from '@kit.ArkData';
```

DataShare 和 `dataSharePredicates` 仅支持 Stage 模型。

## 共享配置

从 API version 20 起支持应用间配置共享。

配置发布方：

- 静态配置放在 `shared_config.json`。
- `module.json5` 通过 `crossAppSharedConfig` 引用配置。
- 动态配置使用 `publish`、`delete` 和 `deleteMyPublishedData`。

配置访问方：

- `get` 获取配置。
- `on('dataChange')` 监听变化。
- `off('dataChange')` 取消监听。

通用流程：

1. `createDataProxyHandle()` 创建句柄。
2. 构造 URI、Value 和 allowList。
3. 使用 `DataProxyConfig` 指定共享配置类型。
4. 检查每条 `DataProxyResult`。
5. 不再使用时取消监听。

## 配置字段限制

- URI 格式：`datashareproxy://{bundleName}/{path}`。
- 同一应用内 URI path 不能重复。
- URI 最大长度为 256 字节。
- API version 26.0.0 前值长度上限为 4096 字节。
- API version 26.0.0 起可通过 `maxValueLength` 扩展到 102400 字节。
- API version 26.0.0 前最多 32 个配置项，之后最多 64 个。
- `allowList` 数组最多 256 个元素。
- API version 26.0.0 起支持 `"all"` 表示允许所有应用访问。

## 静态配置

静态共享配置文件根节点为 `crossAppSharedConfig`，每个配置包含：

- `uri`
- `value`
- `allowList`

发布方需要在 `module.json5` 正确引用 profile 资源；配置字段本身由 `harmonyos-app-config` 承接。

## 谓词

`DataSharePredicates` 用于数据访问条件，常用于更新、删除和查询。

原文覆盖的谓词能力包括：

- 等值、范围、集合和逻辑组合。
- 排序、分组和分页。
- LIKE、模糊和其他按 API 定义的条件。

`DataSharePredicates` 不是多线程安全对象，多线程同时操作派生实例需要按文档进行保护。

## 权限与边界

- DataShareExtensionAbility 和静默访问能力在原文中存在系统应用开放限制，不能默认生成三方应用方案。
- 跨应用敏感数据授权策略如果原文未定义，当前 skill 不实现。
- 具体数据库仍需联动 RDB 或 KV 切片。
- 剪贴板服务进入 `harmonyos-basic-services-kit`，UDMF 数据结构进入 `05-uds-and-content-components.md`。
