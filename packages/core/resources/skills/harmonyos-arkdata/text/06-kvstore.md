# 键值型数据库（KV-Store）

## 适用场景

键值型数据库以唯一 Key 组织 Value，适合关系较少、需要跨设备兼容或不希望维护复杂数据库版本的数据。

原文覆盖：

- 单版本数据库 `SINGLE_VERSION`
- 多设备协同数据库 `DEVICE_COLLABORATION`
- 本地读写、订阅、加密、备份和恢复
- 端端同步见 `11-device-sync-and-schema.md`
- E 类数据库见 `15-encryption-security-and-eclass.md`

## 创建流程

1. 使用 `createKVManager` 创建 `KVManager`。
2. 使用 `getKVStore` 创建或获取指定类型的 KV 数据库。
3. 等待数据库实例获取成功后再执行读写。
4. 通过 `put`、`get`、`delete` 完成数据操作。
5. 通过 `closeKVStore` 或 `deleteKVStore` 释放或删除数据库。

导入：

```ts
import { distributedKVStore } from '@kit.ArkData';
```

主要接口：

| 接口 | 作用 |
| --- | --- |
| `createKVManager(config)` | 创建 KV 管理器 |
| `getKVStore(storeId, options, callback)` | 获取 KV 数据库 |
| `put(key, value, callback)` | 新增或覆盖键值 |
| `get(key, callback)` | 获取键值 |
| `delete(key, callback)` | 删除键值 |
| `closeKVStore(appId, storeId, callback)` | 关闭数据库 |
| `deleteKVStore(appId, storeId, callback)` | 删除数据库 |

## 数据和容量限制

- 设备协同数据库：每条记录 Key 长度不超过 896 Byte，Value 长度小于 4 MB。
- 单版本数据库：每条记录 Key 长度不超过 1 KB，Value 长度小于 4 MB。
- 每个应用最多同时打开 16 个分布式 KV 数据库。
- 单个数据库最多注册 8 个数据变化订阅。
- 事件回调中不允许执行阻塞操作，例如直接修改 UI。
- `Value` 的具体类型必须按 `distributedKVStore.ValueType` 和 API 签名使用。

## Options 重点

原文示例中出现的配置包括：

- `createIfMissing`
- `encrypt`
- `backup`
- `autoSync`
- `kvStoreType`
- `schema`
- `securityLevel`

打开已有数据库时，Options 中影响数据库创建方式的配置不能随意变更；具体错误见 `20-api-errors-and-faq.md`。

## Schema

当需要校验结构化 Value 时，可以配置 `FieldNode`、`Schema`、字段类型、可空属性、默认值、索引、模式和跳过字节数。

- 未配置 Schema 时，Value 按 API 支持的基础类型处理。
- 配置 Schema 后，写入值需要符合 Schema。
- Schema 的字段、索引和模式必须按原文 API 定义，不从 RDB schema 推断。

## 订阅

- 使用 `on('dataChange', subscribeType, callback)` 订阅数据变化。
- 使用对应 `off` 取消订阅。
- 订阅回调只处理数据变化通知，不执行长时间或阻塞任务。

## 备份恢复

- `backup`：创建 KV 数据库备份。
- `restore`：从备份恢复。
- `deleteBackup`：删除指定备份并释放空间。
- 键值数据库最多可以备份 5 份。
- 自动备份需要在熄屏且充电状态下执行，具体条件以原文为准。

## 边界

- Preferences 轻量配置进入 `harmonyos-preferences-persistence`。
- KV 端端同步进入 `11-device-sync-and-schema.md`。
- 分布式数据对象进入 `12-distributed-data-object.md`。
- 文档未定义的冲突解决策略、自动迁移脚本和跨数据库转换不实现。
