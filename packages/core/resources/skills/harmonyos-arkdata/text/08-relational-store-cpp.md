# C/C++ 关系型数据库

## 适用范围

本切片承接原文 RelationalStore C/C++ 指南，包括数据库配置、CRUD、谓词、游标、事务、资产、附加数据库、插件、备份恢复和数据库关闭。

动态库：

- `libnative_rdb_ndk.z.so`
- `libhilog_ndk.z.so`

常见头文件：

```cpp
#include <database/data/data_asset.h>
#include <database/rdb/oh_cursor.h>
#include <database/rdb/oh_predicates.h>
#include <database/rdb/oh_value_object.h>
#include <database/rdb/oh_values_bucket.h>
#include <database/rdb/relational_store.h>
```

## 配置与开库

原文主要 API：

- `OH_Rdb_CreateConfig` / `OH_Rdb_DestroyConfig`
- `OH_Rdb_SetDatabaseDir`
- `OH_Rdb_SetStoreName`
- `OH_Rdb_SetBundleName`
- `OH_Rdb_SetModuleName`
- `OH_Rdb_SetSecurityLevel`
- `OH_Rdb_SetEncrypted`
- `OH_Rdb_SetArea`
- `OH_Rdb_SetCustomDir`
- `OH_Rdb_SetReadOnly`
- `OH_Rdb_CreateOrOpen`
- `OH_Rdb_CloseStore`
- `OH_Rdb_DeleteStoreV2`

开库配置必须包含数据库路径、名称、包名、模块名、安全区域和安全等级；使用完配置、Store 和临时对象后按顺序释放。

## CRUD 与查询

原文覆盖：

- `OH_Rdb_Execute`
- `OH_Rdb_Insert`
- `OH_Rdb_InsertWithConflictResolution`
- `OH_Rdb_Update`
- `OH_Rdb_UpdateWithConflictResolution`
- `OH_Rdb_Delete`
- `OH_Rdb_Query`
- `OH_VBucket` 的文本、整数、浮点、Blob、Asset 和 Assets 写入
- `OH_Cursor` 的移动、列读取、行数和销毁
- `OH_Predicates` 的条件构造、LIKE、NOT LIKE、GLOB、NOT GLOB

游标、谓词、ValueBucket、ValueObject 和资产对象使用完成后必须销毁。

## 事务

原文主要 API：

- `OH_RdbTrans_CreateOptions`
- `OH_RdbTransOption_SetType`
- `OH_Rdb_CreateTransaction`
- `OH_RdbTrans_Execute`
- `OH_RdbTrans_Insert`
- `OH_RdbTrans_InsertWithConflictResolution`
- `OH_RdbTrans_UpdateWithConflictResolution`
- `OH_RdbTrans_Delete`
- `OH_RdbTrans_Query`
- `OH_RdbTrans_Commit`
- `OH_RdbTrans_Rollback`
- `OH_RdbTrans_Destroy`

事务类型包括 `DEFERRED`、`IMMEDIATE` 和 `EXCLUSIVE`。写事务冲突时按文档处理 `14800024`，不得通过无限重试掩盖锁问题。

## 资产与附加数据库

- 使用 `OH_Data_Asset_*` 创建、设置、读取和销毁单个或多个资产。
- 表字段类型使用 `ASSET` 或 `ASSETS`。
- `OH_Rdb_Attach` 可附加数据库，`OH_Rdb_Detach` 用于分离。
- 附加加密数据库不支持。
- 附加操作会影响日志模式和并发行为，执行前必须关闭相关游标和写操作。

## 插件与排序

- `OH_Rdb_SetLocale` 设置排序规则。
- `OH_Rdb_SetPlugins` 配置 FTS 等动态库。
- 动态库数量、路径、架构和依赖必须符合原文限制。

## 边界

- C/C++ 向量库专用 API 进入 `09-vector-database.md`。
- C/C++ 备份恢复、加密和异常回调进入 `14-reliability-backup-restore.md` 与 `15-encryption-security-and-eclass.md`。
- CMake、Native 模块集成和 N-API 工程结构联动 `harmonyos-native-module-integration-skill`。
- 本切片不补充原文未定义的 RAII 封装、线程模型或数据库迁移框架。
