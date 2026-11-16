# ArkData API、错误码与 FAQ 索引

## ArkTS API 模块

原文 API 章节包含：

- `@ohos.data.commonType`
- `@ohos.data.dataAbility`
- `@ohos.data.dataShare`
- `@ohos.data.dataSharePredicates`
- `@ohos.data.distributedDataObject`
- `@ohos.data.distributedKVStore`
- `@ohos.data.preferences`
- `@ohos.data.sendablePreferences`
- `@ohos.data.relationalStore`
- `@ohos.data.sendableRelationalStore`
- `@ohos.data.unifiedDataChannel`
- `@ohos.data.uniformDataStruct`
- `@ohos.data.uniformTypeDescriptor`
- `@ohos.data.ValuesBucket`
- `@ohos.data.intelligence`
- `@ohos.data.cloudData`
- `@ohos.data.UdmfComponents`

模块名是 API 参考章节名称；新代码导入路径优先使用对应的 `@kit.ArkData` 聚合入口。

## 关系型数据库对象索引

`relationalStore` API 参考覆盖：

- Functions：开库、删除、SQL、备份、同步、分布式表和工具函数。
- `RdbStore`：CRUD、事务、同步、备份恢复、资产、端云策略相关接口。
- `ResultSet`：游标移动、列读取、批量读取、行数据、关闭。
- `LiteResultSet`：轻量查询结果。
- `Transaction`：事务读写、提交、回滚、关闭。
- 其他 Interfaces：`StoreConfig`、`CryptoParam`、资产、进度和配置类型。
- `RdbPredicates`：筛选、逻辑组合、排序、分组、设备和云端条件。
- Enums/Types：安全等级、同步模式、分词器、冲突处理、值类型和分布式表类型。

查询具体签名时，加载 `07-relational-store-arkts.md` 或 `08-relational-store-cpp.md`，不要根据相近 API 名称猜参数。

## 重点错误码

### RDB

- `14800000`：内部错误或参数/SQL 等问题。
- `14800010`：路径或动态库加载相关问题。
- `14800011`：数据库文件异常，按 `allowRebuild`、备份和恢复流程处理。
- `14800014`：对象或结果集已关闭。
- `14800015`：并发、连接或附加数据库相关限制。
- `14800017`：关键数据库配置变化。
- `14800024`：数据库文件或写连接锁定。
- `14800047`：WAL 文件或资源释放相关问题。
- `14800051`：分布式表类型不匹配。
- `14801001`：上下文环境不满足 Stage 要求。
- `14801002`：`dataGroupId` 非法。

### DataShare

- `15700000`：内部错误。
- `15700014`：共享配置参数、URI、长度或数量限制问题。

### 分布式数据对象

- `15400001`：创建内存数据库失败，例如 Session 冲突。
- `15400002`：assetKey、URI 或资产数量等参数错误。
- `15400003`：对象已经设置 Session，需要先退出。

### 分布式 KV

- `15100000`：参数错误。
- `15100001`：订阅或结果集数量超过限制。
- `15100002`：已有数据库的 Options 配置变化。
- `15100003`：数据库损坏。
- `15100005`：数据库或结果集已关闭。
- `15100006`：加密密钥更新失败。

### Preferences

Preferences 错误码由 `harmonyos-preferences-persistence` 承接，常见范围包括 `15500000`、`15500010`、`15500019`、`15501001` 和 `15501002`。

### UDMF 与 Intelligence

- `20400001`：重复设置拖拽通道共享选项。
- `31300000`：智慧数据平台服务或模型加载异常。
- `801`：具体设备或系统能力不支持。

## ArkData FAQ

### 数据库文件为什么包含多个文件

RDB 可能生成 `.db`、`.db-wal`、`.db-shm`、`.key_lock`、`.pub_key`、`.db-dwr` 和 `.db-compare` 等文件。具体文件含义取决于 WAL、加密和数据库配置。

### 加密数据库为什么不能用 SQLite 打开

加密数据库文件不是普通 SQLite 明文文件，直接使用 `sqlite3` 会出现数据库格式错误。应使用 ArkData RDB API 和正确的加密参数。

### RDB 查询为什么卡顿或内存增长

检查单次查询数据量、SQL 复杂度、结果集和事务是否关闭；必要时按文档使用分批查询和并发数据转换。

### 如何查看 SQL

原文列出 `getInsertSqlInfo`、`getUpdateSqlInfo`、`getDeleteSqlInfo` 和 `getQuerySqlInfo` 等接口，用于获取对应 SQL 信息。使用前按 API 版本核对是否可用。

### 数据库损坏如何处理

优先关闭结果集和事务，确认错误码，再按 `14-reliability-backup-restore.md` 执行备份恢复或允许重建。不能直接删除数据库后宣称数据已恢复。

## 版本和设备边界

- API version 18：向量数据库和 Preferences GSKV 等能力出现重要版本分界。
- API version 20：内容卡片、向量库碎片回收等能力出现重要版本分界。
- API version 22：RDB 密钥更新和 C/C++ 异常处理能力出现重要版本分界。
- API version 23：RDB 单版本分布式表能力出现重要版本分界。
- API version 26：DataShare 配额、拖拽 URI 授权、同步 schema 兼容字段和部分 Intelligence 设备能力出现版本差异。
- HarmonyOS 7.0.0：向量数据库 `GEOMETRY` 和部分加权查询能力按原文支持。

以上只是路由索引，不替代具体 API 的起始版本和设备矩阵。

## 超出边界

- 不编造错误码对应的恢复操作。
- 不把 `801` 解释成所有场景相同的原因。
- 不把指南示例中的代码变量、数据库名称或路径当作通用固定值。
- 文档未定义的 API、参数、设备行为和性能结论必须明确说明未定义。
