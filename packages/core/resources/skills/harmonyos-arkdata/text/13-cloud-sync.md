# ArkData 端云数据同步

## 能力定义

ArkData 端云同步以云为中心，将端侧 RDB 数据上传到云端，并由云端向同账号设备分发，实现端-云-端数据一致性。

这不是 Cloud Foundation Kit。云函数、云数据库、云存储进入 `harmonyos-cloud-development`。

## 同步方式

- 手动同步：应用主动调用 `cloudSync`，选择同步模式和表。
- 自动同步：分布式数据库由系统控制上传和拉取时机，应用不能干预具体时机。

端云同步依赖云服务和网络；网络不可用或质量差时同步可能失败。

## 云侧接入

原文要求：

1. 在 AppGallery Connect 项目中启用云空间服务。
2. 创建 Container。
3. Container 名称与 ArkData 本地数据库名称保持一致。
4. 配置 Record Type，名称与本地表名称保持一致。
5. 云侧字段名称和类型与本地接入字段一致。
6. 生产环境配置实施后，字段不能修改或删除，只能新增。

云侧字段映射：

| 云侧类型 | 本地类型 |
| --- | --- |
| String / Encrypted String | `TEXT` |
| Integer | `INTEGER` |
| Double | `DOUBLE` |
| Bytes | `BLOB` |

原文还要求本地表字段不设置 `NOT NULL`，本地主键需要在云侧配置端侧去重主键。

## 端侧配置

`app.json5` 的 `cloudStructuredDataSyncEnabled` 控制是否接入云同步能力；具体配置字段进入 `harmonyos-app-config`。

证书环境：

- debug 证书连接开发环境。
- release 证书连接生产环境。

用户需要在系统云空间中开启同步开关并保证存储空间充足。

## ArkTS API

导入：

```ts
import { relationalStore, cloudData } from '@kit.ArkData';
```

主要接口：

- `getRdbStore`
- `setDistributedTables`
- `on('dataChange', SUBSCRIBE_TYPE_CLOUD, observer)`
- `off('dataChange', SUBSCRIBE_TYPE_CLOUD, observer)`
- `cloudSync(mode, tables, progress, callback)`
- `setCloudStrategy`
- `setGlobalCloudStrategy`
- `onAutoSyncTrigger`
- `offAutoSyncTrigger`

同步模式包括时间优先、端到云和云到端等，具体枚举以 API 参考为准。

## 端云限制

- 从 HarmonyOS 6.1.0 起支持使用 RDB 进行端云同步。
- 每个应用最多同时打开 16 个关系型分布式数据库。
- 单个数据库最多注册 8 个数据变化回调。
- S4 安全等级数据库不能同步到云端。
- 单个资产大小原文支持范围为 1B 至 50G。
- 同表主键应在设备间保持唯一，不应使用自增主键。
- 删除资产相关数据时，端云同步不会主动删除本地资产文件，需要应用自行处理。
- 端云同步表的列只能新增，不能修改或删除。

## 云端变化游标

需要感知云端删除数据时：

1. `StoreConfig.autoCleanDirtyData` 设置为 `false`。
2. 持久化上次处理的 cursor。
3. 使用 `Field.CURSOR_FIELD` 查询大于上次 cursor 的变更。
4. 根据 `DELETED_FLAG_FIELD` 区分删除和非删除数据。
5. 处理完成后调用 `cleanDirtyData`。
6. 保存新的 cursor。

进程终止或崩溃后无法收到订阅通知；启动时需要通过 cursor 查询。

## 隐私与体验边界

- 需要向用户说明同步数据范围、用途和管理入口。
- 同步开关由系统云空间管理时，应用应引导用户进入云空间设置。
- 不在日志或示例中输出用户数据、账号、Token 或资产敏感信息。
- 文档未定义云端自建服务、跨账号同步和自定义冲突算法，不实现。
