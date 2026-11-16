# 向量数据库

## 能力定义

向量数据库基于 RelationalStore，使用 `floatvector`/`FLOATVECTOR` 存储向量，并支持向量距离计算、相似度查询、向量索引、标量过滤和关系型 SQL。

从 API version 18 起支持通过向量数据库持久化向量数据。

## 能力检查与建库

ArkTS：

```ts
import { relationalStore } from '@kit.ArkData';

const supported: boolean = relationalStore.isVectorSupported();
```

只有系统支持向量数据库时，才使用 `StoreConfig.vector = true` 获取 RdbStore。

常见建表形式：

```sql
CREATE TABLE IF NOT EXISTS test (
  id INTEGER PRIMARY KEY,
  repr FLOATVECTOR(2)
);
```

向量维度必须与字段声明、写入数据和查询向量一致。

C/C++ 使用 `OH_Rdb_GetSupportedDbType` 判断数据库类型，并通过 `OH_Rdb_SetDbType` 配置向量数据库。

## 支持的数据能力

原文列出向量数据库支持：

- `NULL`、`INTEGER`、`DOUBLE`、`TEXT`、`BLOB`、`FLOATVECTOR`
- HarmonyOS 7.0.0 及以上设备的 `GEOMETRY`
- `WHERE`、`LIMIT`、`ORDER BY`、`GROUP BY`、`HAVING`、`UNION`、`UNION ALL`
- L2 距离 `<->`
- 余弦距离 `<=>`
- 常见时间函数和聚合函数

原文明确不支持或有限制的 SQL 能力必须按其支持表处理，例如 `DISTINCT` 不支持。

## 写入与查询

ArkTS 主要接口：

- `getRdbStore`
- `execute`
- `querySql`
- `beginTrans`
- `commit`
- `rollback`
- `deleteRdbStore`
- `isVectorSupported`

向量可以通过 `Float32Array` 参数绑定写入，也可以按文档示例使用向量字面量。查询完成后必须关闭 `ResultSet`。

C/C++ 主要接口：

- `OH_Rdb_SetDbType`
- `OH_Rdb_CreateOrOpen`
- `OH_Rdb_ExecuteV2`
- `OH_Rdb_ExecuteByTrxId`
- `OH_Rdb_ExecuteQuery`
- `OH_Rdb_ExecuteQueryV2`
- `OH_Cursor_GetFloatVectorCount`
- `OH_Cursor_GetFloatVector`
- `OH_Rdb_DeleteStoreV2`

## 向量索引

基础语法：

```sql
CREATE INDEX index_name
ON table_name
USING GSDISKANN(column_name L2);

DROP INDEX table_name.index_name;
```

原文定义：

- 索引类型：`gsdiskann`
- 距离类型：`L2`、`COSINE`
- `QUEUE_SIZE` 范围 `[10, 1000]`，默认 20。
- `OUT_DEGREE` 范围 `[1, 1200]`，默认 60。

向量索引命中条件：

- 查询必须是 `ORDER BY + LIMIT`。
- `ORDER BY` 只能有一个向量距离排序条件。
- 不与 `DESC` 组合。
- 查询距离度量必须与索引创建时一致。

## 磁盘碎片回收

从 API version 20 起支持：

```sql
PRAGMA DISKANN_ASYNC_COLLECTING;
```

该语句异步触发数据库中全部 GSDISKANN 索引的磁盘碎片回收，不阻塞后续语句。实际执行时间受系统负载影响。

## 数据老化与压缩

建表时可以配置：

- `time_col`：必填，整数且非空的时间列。
- `interval`：老化任务执行间隔，原文范围为 5 秒至 1 年。
- `ttl`：数据保留时间，原文范围为 1 小时至 1 年。
- `max_num`：数据量限制，原文范围为 100 至 1024。
- `compress_col`：从 API version 20 起支持，指定需要压缩的 `TEXT` 列。

时间单位和换算规则必须按原文定义使用。

## 边界

- ArkData 向量库是基础存储、索引和距离计算能力。
- Data Augmentation Kit 的多路召回、重排、RAG 和知识加工进入 `harmonyos-data-augmentation-kit`。
- ArkData `intelligence` 的文本/图像嵌入进入 `18-intelligence-vectorization.md`。
- 文档未定义的索引算法、距离函数、模型、跨设备向量同步和自动迁移不实现。
