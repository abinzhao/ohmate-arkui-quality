# Sendable 关系型数据库

## 能力定义

`sendableRelationalStore` 为 RDB 数据提供 Sendable 类型转换能力，适用于 ArkTS 主线程、TaskPool 和 Worker 之间传递数据库查询结果或写入参数。

导入：

```ts
import { sendableRelationalStore } from '@kit.ArkData';
```

API version 12 起支持。

## 转换函数

- `toSendableValuesBucket(valuesBucket)`
- `fromSendableValuesBucket(valuesBucket)`
- `toSendableAsset(asset)`
- `fromSendableAsset(asset)`
- `toSendableValues(values)`
- `fromSendableValues(values)`

## 类型边界

- 普通 `relationalStore.ValuesBucket` 不是 Sendable。
- Sendable `ValuesBucket` 使用 `collections.Map` 等文档定义的集合类型。
- `Asset`、`Assets`、`Uint8Array`、`Float32Array`、`bigint` 的 Sendable 表示必须按文档类型使用。
- 数据库连接、事务和 ResultSet 不因为数据转换而自动变成可跨线程共享对象。
- 资产相关接口暂不支持 DataShare。

## 推荐流程

1. 在工作线程边界前将普通 RDB 数据转换为 Sendable 类型。
2. 将 Sendable 数据传递到并发实例。
3. 在目标边界按需转换回普通 RDB 类型。
4. 由目标线程负责自己的数据库对象和结果集生命周期。

## 并发边界

- TaskPool/Worker 的选型、`@Concurrent` 和线程通信进入 `arkts-concurrency-taskpool-worker-skill`。
- UI 状态对象、普通非 Sendable 对象和状态管理装饰器对象不能直接作为并发数据传递。
- 文档只定义数据转换工具，不定义跨线程共享数据库连接和事务的模型。
