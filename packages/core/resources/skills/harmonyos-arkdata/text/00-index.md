# ArkData 文档切片索引

本技能依据：

- 源文档：历史文档快照（原文已下线，需按事实来源裁决链复核）
- 使用入口：`@kit.ArkData`

## 能力路由

| 需求关键词 | 首选切片 |
| --- | --- |
| ArkData 架构、存储选型、模拟器差异、Stage/FA | `01-overview-and-device-matrix.md` |
| `commonType`、`ValuesBucket`、废弃接口 | `02-common-types-and-deprecated.md` |
| UTD、自定义类型、`utd.json5` | `03-utd-and-custom-types.md` |
| UTD 预置类型、文件后缀、MIME、类型层级 | `04-utd-prebuilt-types.md` |
| UDS、`UnifiedData`、标准数据结构、`ContentFormCard` | `05-uds-and-content-components.md` |
| KV 数据库、`distributedKVStore`、键值持久化 | `06-kvstore.md` |
| RDB、SQLite、`relationalStore`、事务、ResultSet、FTS | `07-relational-store-arkts.md` |
| C/C++ RDB、`OH_Rdb_*`、资产、NDK 事务 | `08-relational-store-cpp.md` |
| 向量库、`FLOATVECTOR`、`gsdiskann`、向量索引 | `09-vector-database.md` |
| `sendableRelationalStore`、Sendable ValuesBucket | `10-sendable-relational-store.md` |
| KV/RDB 端端同步、分布式表、`sync_schema.json` | `11-device-sync-and-schema.md` |
| `distributedDataObject`、Session、跨端迁移、资产同步 | `12-distributed-data-object.md` |
| `cloudSync`、端云策略、云侧部署、游标 | `13-cloud-sync.md` |
| backup、restore、`allowRebuild`、数据库损坏 | `14-reliability-backup-restore.md` |
| 数据库加密、`rekeyEx`、S1-S4、E 类数据库 | `15-encryption-security-and-eclass.md` |
| DataShare、DataProxy、跨应用共享配置 | `16-datashare.md` |
| UDMF 数据通路、延迟数据、拖拽授权 | `17-udmf-channel.md` |
| `intelligence`、文本/图像嵌入、文本分块 | `18-intelligence-vectorization.md` |
| `arkdata`、Vector Store、SQLite 数据库调试 | `19-database-debug-tools.md` |
| ArkTS API、错误码、FAQ、版本索引 | `20-api-errors-and-faq.md` |

## 存储形态选择

1. 轻量配置和用户偏好：`harmonyos-preferences-persistence`。
2. 关系较少的键值数据：`06-kvstore.md`。
3. 结构化关系数据、复杂查询和事务：`07-relational-store-arkts.md` 或 `08-relational-store-cpp.md`。
4. 向量存储与相似度查询：`09-vector-database.md`。
5. 短生命周期、同应用跨设备对象协同：`12-distributed-data-object.md`。
6. 持久数据的端端同步：`11-device-sync-and-schema.md`。
7. 端云中心化同步：`13-cloud-sync.md`。
8. 跨应用公共配置：`16-datashare.md`；多对多过程数据：`17-udmf-channel.md`。

## 路由边界

- Preferences 由 `harmonyos-preferences-persistence` 主承接；本技能只保留 ArkData 总览中的选型和路由边界。
- Data Augmentation Kit 的 RAG、retrieval、knowledgeProcessor、localChatModel 不由本技能承接。
- Cloud Foundation Kit 的云函数、云数据库、云存储不由本技能承接。
- 自由流转场景优先进入 `harmonyos-free-flow`；仅查分布式数据对象 API 时回到本技能。
- 通用文件备份恢复进入 `harmonyos-core-file-kit`；数据库文件 backup/restore 仍查本技能。
- 通用 HUKS 与密码学 API 进入对应安全 skill；本技能只描述数据库加密配置、分级标签和 E 类数据库边界。
- 设计、UX、状态管理和 ArkTS 语言规范仍遵循上层强制路由，不在本技能中替代。

## 统一处理原则

- 先确认 ArkTS/C/C++、Stage/FA、设备类型和 API 版本。
- API 参考中的签名、参数、返回值、错误码和限制以对应主题切片为准。
- 指南与 API 参考出现版本或设备差异时，保留差异，不自行推导统一结论。
- 文档未定义的能力必须说明“文档未定义，当前 skill 不实现”。
