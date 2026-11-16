# ArkTS 关系型数据库

## 能力定义

`relationalStore` 基于 SQLite，提供关系型数据库的建库、表结构管理、SQL、谓词、CRUD、事务、结果集、FTS、资产、备份和分布式表能力。

导入：

```ts
import { relationalStore } from '@kit.ArkData';
```

## 建库

常用 `StoreConfig` 字段：

- `name`
- `securityLevel`
- `encrypt`
- `cryptoParam`
- `dataGroupId`
- `customDir`
- `rootDir`
- `isReadOnly`
- `persist`
- `allowRebuild`
- `autoCleanDirtyData`
- `tokenizer`
- `vector`
- `enableSemanticIndex`

配置规则：

- `name` 是数据库标识，不能随意包含路径分隔符。
- `dataGroupId` 仅在 Stage 模型下使用。
- 数据库创建后不能直接改变关键创建参数，改变加密状态应使用文档定义的密钥更新能力。
- 内存数据库不支持加密、备份、恢复、跨进程和分布式能力。
- 数据库的安全等级、加密、向量库和端云配置必须在创建阶段统一设计。

## 基本 API

| API | 作用 |
| --- | --- |
| `getRdbStore(context, config)` | 获取 RDB |
| `execute` / `executeSql` | 执行 SQL |
| `querySql` | 通过 SQL 查询 |
| `insert` | 插入单行 |
| `update` | 按谓词更新 |
| `delete` | 按谓词删除 |
| `query` | 按谓词查询 |
| `createTransaction` | 创建事务 |
| `deleteRdbStore` | 删除数据库 |
| `backup` / `restore` | 备份和恢复 |
| `isTokenizerSupported` | 检查 FTS 分词器 |

具体签名和 API 版本见 `20-api-errors-and-faq.md`。

## 数据类型与字段

原文示例覆盖：

- `number`
- `string`
- `boolean`
- `Uint8Array`
- `bigint`
- `Asset`
- `Assets`
- `Float32Array`（向量库）

典型 SQL 类型：

- `INTEGER`
- `REAL` / `DOUBLE`
- `TEXT`
- `BLOB`
- `ASSET`
- `ASSETS`
- `UNLIMITED INT`
- `FLOATVECTOR`

一条普通数据建议不超过 2 MB；超出后可能出现插入成功、读取失败。

## 版本与事务

- 首次创建数据库时版本默认为 0。
- 建表、升级和降级应按数据库版本处理。
- 推荐用事务保证数据库升级流程的原子性。
- 事务失败应回滚，成功后提交。
- 同一时间只支持一个写操作，写事务和结果集必须及时释放。
- 原文 API 参考还定义事务数量、参数数量和锁等待等限制，见错误码切片。

## 查询与结果集

- `RdbPredicates` 用于构造筛选、排序、分组和设备条件。
- `ResultSet` 默认位于第一条数据之前，需要移动游标后读取。
- 使用 `getLong`、`getDouble`、`getString`、`getValue` 等接口时，必须匹配列类型和精度要求。
- 查询完成后必须调用 `close` 释放结果集。
- 大数据量查询建议单次不超过 5000 条，简化 SQL、分批查询，并将密集型操作移出 UI 主线程。
- `bigint` 不适合用于大小比较、范围和排序谓词，写入时必须保持明确的 bigint 类型。

## FTS

- 可通过 `tokenizer` 配置分词器。
- 使用前通过 `isTokenizerSupported` 检查平台支持情况。
- 原文示例覆盖英文分词和 ICU 中文分词。
- 自定义分词器动态库加载需要遵守插件路径、数量和架构限制。

## 资产

- 资产字段需要使用 `ASSET` 或 `ASSETS`。
- 资产包含 URI、路径、名称、创建时间、修改时间、大小和状态等信息。
- 资产跨线程和 DataShare 的限制分别见 Sendable RDB 和 DataShare 切片。

## 边界

- 向量数据库专用字段、距离计算和索引进入 `09-vector-database.md`。
- C/C++ RDB 进入 `08-relational-store-cpp.md`。
- 端端同步和端云同步进入 `11-device-sync-and-schema.md` 与 `13-cloud-sync.md`。
- 数据库异常重建和备份恢复进入 `14-reliability-backup-restore.md`。
- 不根据 SQLite 通用经验扩展文档未定义的 ArkData 行为。
