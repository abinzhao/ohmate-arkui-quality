# 同应用跨设备数据同步

## 总体规则

同应用跨设备同步用于可信组网内同一应用的数据同步。移动终端不常在线且无中心，因此原文明确：该场景只支持最终一致性。

按生命周期选择：

- 临时过程数据：分布式数据对象。
- 持久键值数据：分布式 KV。
- 持久关系数据：RDB 分布式表。

跨设备同步需要先检查设备安全等级、数据安全标签和 `ohos.permission.DISTRIBUTED_DATASYNC` 权限，具体权限流程联动分布式服务和权限配置 skill。

## KV 端端同步

同步模式：

- `PULL_ONLY`：拉取远端数据。
- `PUSH_ONLY`：推送本端数据。
- `PUSH_PULL`：双向同步。

主要接口：

- `createKVManager`
- `getKVStore`
- `put`
- `get`
- `on('dataChange')`
- `sync(deviceIds, mode, delayMs?)`

数据库类型：

- `SINGLE_VERSION`：多个设备共享一份记录，冲突按文档定义的最新写入规则处理。
- `DEVICE_COLLABORATION`：按设备维度隔离数据，不存在同一记录冲突，但不支持修改远端同步数据。

限制：

- 设备协同数据库 Key 不超过 896 Byte，Value 小于 4 MB。
- 单版本数据库 Key 不超过 1 KB，Value 小于 4 MB。
- 单个应用最多打开 16 个分布式 KV 数据库。
- 单个数据库最多注册 8 个数据变化回调。
- 应用不支持自定义冲突解决策略。

## RDB 端端同步

主要接口：

- `setDistributedTables`
- `sync`
- `on('dataChange')`
- `off('dataChange')`
- `obtainDistributedTableName`
- `remoteQuery`

分布式表模式：

- 多设备协同表：API version 23 前的默认模式；不同设备数据隔离存储，使用 `obtainDistributedTableName` 查询，不能修改其他设备同步来的数据。
- 单版本表：API version 23 起支持；同步数据写入本地表，支持配置 schema 和对端同步数据修改。

限制：

- 每个应用最多同时打开 16 个关系型分布式数据库。
- 单个数据库最多注册 8 个数据变化回调。
- 不支持复合键表作为分布式表。
- 同一数据库的端端分布式表必须使用同一种存储机制。
- 同一张表不能同时配置为端端分布式表和端云分布式表。

## 单版本表 schema

文件路径和名称固定：

```text
entry/src/main/resources/rawfile/arkdata/schema/sync_schema.json
```

主要字段：

- `dbSchema`
- `version`
- `bundleName`
- `dbName`
- `tables`
- `tableName`
- `deviceSyncFields`
- `cloudType`
- `fields`
- `columnName`
- `type`
- `primaryKey`
- `autoIncrement`
- `notNull`
- `backwardCompatiblePolicies`

关键约束：

- `deviceSyncFields` 至少一个字段，且字段必须存在于表和 schema 的 `fields` 中。
- schema 版本变化时必须增加 `version`。
- 同步列只能新增，不能减少。
- 解冲突列只能有一个，不能变化。
- 解冲突列必须具备唯一性，不能为 null。
- 非自增主键必须同步，且解冲突列必须为主键。
- 自增主键不能直接同步；需要配置非主键唯一列作为解冲突列。
- 表中的 UNIQUE 列必须同步。
- `NOT NULL` 且无默认值的列必须同步。
- 无主键表不支持单版本表模式。

## 边界

- 设备发现、网络 ID 和权限申请联动 `harmonyos-distributed-service-kit`。
- 应用接续、跨端迁移和跨设备 Call 场景进入 `harmonyos-free-flow` 与 `12-distributed-data-object.md`。
- 端云同步进入 `13-cloud-sync.md`。
