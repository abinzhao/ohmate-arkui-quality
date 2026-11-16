---
name: "harmonyos-arkdata"
description: "提供 HarmonyOS ArkData 数据定义、持久化、分布式同步、跨应用共享、安全、向量化与调试工具指南。涉及 @kit.ArkData 或对应数据能力时调用。"
---

# HarmonyOS ArkData 方舟数据管理技能

Use Skill: harmonyos-app-dev-orchestrator

本技能是 `@kit.ArkData` 数据管理能力的统一入口。除用户首选项专题外，负责按官方文档路由到标准化数据定义、键值数据库、关系型数据库、向量数据库、分布式数据、跨应用共享、可靠性与安全、ArkData 智慧数据、端云策略及数据库调试工具。

## 技能定位

- 作为 ArkData 方舟数据管理的专题入口，处理数据定义、数据存储、数据同步、数据共享、数据库可靠性与安全。
- 只依据本技能 `text/` 切片与源文档历史文档快照（原文已下线，需按事实来源裁决链复核）。
- 原文同时包含 ArkTS 与 C/C++ 内容；生成方案时必须保持语言、Stage/FA 模型、API 版本和设备差异的边界。
- 不替代 ArkTS 状态管理 V2、Cloud Foundation Kit、Basic Services Kit、自由流转、Data Augmentation Kit、通用密码学或 Preferences 专题技能。

## 触发规则

- 用户提到 `ArkData`、`@kit.ArkData`、方舟数据管理、关系型数据库、RDB、`relationalStore`、`RdbStore`、`RdbPredicates`、`ResultSet`、`Transaction`。
- 用户提到 `sendableRelationalStore`、跨线程传递数据库查询结果、`ValuesBucket` 转换、`TaskPool` 与 RDB 数据传递。
- 用户提到 `distributedKVStore`、`distributedDataObject`、分布式键值数据库、分布式数据对象、端端同步、`sync_schema.json`。
- 用户提到 `dataShare`、`dataSharePredicates`、`DataProxyHandle`、共享配置、跨应用数据共享。
- 用户提到 `UDMF`、`unifiedDataChannel`、`uniformDataStruct`、`uniformTypeDescriptor`、`UnifiedData`、`ContentFormCard`、拖拽数据授权、`utd.json5`。
- 用户提到 `vector`、`FLOATVECTOR`、`floatvector`、`gsdiskann`、向量索引、数据老化、数据压缩。
- 用户提到 `backup`、`restore`、`allowRebuild`、数据库异常重建、`rekeyEx`、数据库加密、`SecurityLevel`、E 类数据库、数据分级。
- 用户提到 ArkData `intelligence`、文本/图像嵌入、数据向量化、`cloudData`、端云同步策略。
- 用户提到 `arkdata` 数据库调试工具、`preference_kv`、`preference_xml`、`sqlite3` 调试数据库。

## 覆盖范围

- ArkData 架构、数据形态选择、沙箱生命周期、模拟器与真机差异。
- `commonType`、`ValuesBucket`、DataAbility 谓词和已停止维护接口。
- UTD、UDS、预置类型、自定义 `utd.json5`、统一数据通路和内容卡片。
- KV 数据库、关系型数据库、Sendable RDB、向量数据库、资产、FTS、事务和结果集。
- KV/RDB 端端同步、分布式数据对象、跨端迁移、多端协同、端云同步和同步 schema。
- 数据库备份恢复、异常重建、加密、密钥更新、数据分类分级和 E 类数据库。
- DataShare、跨应用共享配置、UDMF 多对多数据共享和拖拽授权。
- ArkData Intelligence 文本/图像嵌入、文本分块和模型生命周期。
- Preferences、Vector Store、SQLite 数据库调试工具的 ArkData 使用边界。
- ArkTS API、ArkUI 组件、C/C++ NDK API、错误码、版本和设备差异索引。

## 不适用范围

- 用户首选项 `preferences` 与 `sendablePreferences`：路由到 `harmonyos-preferences-persistence`。
- Cloud Foundation Kit 的云函数、云数据库、云存储：路由到 `harmonyos-cloud-development`。
- Data Augmentation Kit 的 RAG、retrieval、knowledgeProcessor、localChatModel：路由到 `harmonyos-data-augmentation-kit`。
- 通用 HUKS、加解密、密钥生成、密钥导入导出和通用访问控制：路由到 `harmonyos-universal-keystore-kit` 或 `harmonyos-crypto-architecture-kit`。
- 剪贴板服务与系统粘贴板 API：路由到 `harmonyos-basic-services-kit`；仅当需要 UDMF 数据结构或统一数据对象时回到本技能。
- 自由流转的应用接续、跨设备拖拽、跨设备剪贴板场景：路由到 `harmonyos-free-flow`；仅通用分布式数据对象 API 查询时使用本技能。
- Core File Kit 的文件备份恢复扩展、文件 URI、文件端云同步和分布式文件访问：路由到 `harmonyos-core-file-kit`；数据库自身 backup/restore 仍由本技能承接。
- 纯 UI 状态持久化、`PersistenceV2`、`AppStorageV2`：路由到 `arkts-state-management-v2`，不替代业务数据持久化。

## 文档切片索引

| 切片 | 主题 | 使用场景 |
| --- | --- | --- |
| [00-index.md](./text/00-index.md) | ArkData 总索引 | 判断应加载哪个切片 |
| [01-overview-and-device-matrix.md](./text/01-overview-and-device-matrix.md) | 总览与设备矩阵 | 能力选型、版本和模拟器差异 |
| [02-common-types-and-deprecated.md](./text/02-common-types-and-deprecated.md) | 通用类型与废弃接口 | `commonType`、`ValuesBucket`、迁移边界 |
| [03-utd-and-custom-types.md](./text/03-utd-and-custom-types.md) | UTD 与自定义类型 | `uniformTypeDescriptor`、`utd.json5` |
| [04-utd-prebuilt-types.md](./text/04-utd-prebuilt-types.md) | UTD 预置类型 | 文件后缀、MIME、类型层级 |
| [05-uds-and-content-components.md](./text/05-uds-and-content-components.md) | UDS 与内容卡片 | 标准化数据结构、C/C++ UDS、`ContentFormCard` |
| [06-kvstore.md](./text/06-kvstore.md) | KV 数据库 | 持久化、加密、订阅、备份 |
| [07-relational-store-arkts.md](./text/07-relational-store-arkts.md) | ArkTS 关系型数据库 | 建库、CRUD、事务、FTS、结果集 |
| [08-relational-store-cpp.md](./text/08-relational-store-cpp.md) | C/C++ 关系型数据库 | NDK RDB、资产、事务、插件 |
| [09-vector-database.md](./text/09-vector-database.md) | 向量数据库 | 向量字段、距离、索引、老化、压缩 |
| [10-sendable-relational-store.md](./text/10-sendable-relational-store.md) | Sendable RDB | 跨并发实例的数据转换 |
| [11-device-sync-and-schema.md](./text/11-device-sync-and-schema.md) | 端端同步 | KV/RDB 同步、分布式表、schema |
| [12-distributed-data-object.md](./text/12-distributed-data-object.md) | 分布式数据对象 | Session、资产、迁移、多端协同 |
| [13-cloud-sync.md](./text/13-cloud-sync.md) | 端云同步 | 云侧部署、策略、游标、脏数据 |
| [14-reliability-backup-restore.md](./text/14-reliability-backup-restore.md) | 可靠性与备份恢复 | backup、restore、异常重建 |
| [15-encryption-security-and-eclass.md](./text/15-encryption-security-and-eclass.md) | 加密与安全分级 | 数据库加密、S1-S4、E 类数据库 |
| [16-datashare.md](./text/16-datashare.md) | DataShare | 跨应用共享配置和谓词 |
| [17-udmf-channel.md](./text/17-udmf-channel.md) | UDMF 数据通路 | 多对多共享、延迟数据、拖拽授权 |
| [18-intelligence-vectorization.md](./text/18-intelligence-vectorization.md) | 数据向量化 | 文本/图像嵌入、分块、模型 |
| [19-database-debug-tools.md](./text/19-database-debug-tools.md) | 数据库调试工具 | `arkdata`、Vector Store、SQLite |
| [20-api-errors-and-faq.md](./text/20-api-errors-and-faq.md) | API 与错误码索引 | 模块索引、错误码、FAQ |

## 推荐执行顺序

1. 先识别数据能力归属，按切片路由，不一次性加载全部 ArkData 内容。
2. 确认语言（ArkTS/C/C++）、Stage/FA 模型、设备范围、起始 API 版本和 Beta 标注。
3. 先确认数据库类型、同步方式、数据安全等级、是否需要资产、是否需要备份恢复。
4. 区分“官方 API 类型事实”和“项目代码落地约束”：官方文档可出现 `Record<string, ...>`，项目自定义类型仍需遵守具名 interface/class 和 ArkTS 规范。
5. 数据库、分布式数据、UDMF、DataShare 和端云同步先评估敏感数据边界，不在日志中输出敏感字段。
6. 文档未定义的 API、参数、行为、限制或最佳实践，必须明确写出“文档未定义，当前 skill 不实现”。

## 关键限制

- 统一使用 `@kit.ArkData` 导入，禁止继续推荐已停止维护的 `@ohos.data.storage`、`@ohos.data.rdb`、`@ohos.data.distributedData`、`@system.storage`、`data/rdb`。
- RDB 普通数据单条建议不超过 2MB；大数据量查询建议单次不超过 5000 条，并考虑分批查询和及时关闭结果集。
- 向量数据库使用前必须按文档检查系统能力、向量字段、距离度量和索引命中条件。
- 分布式数据对象与 UDMF 文档均说明不会解析用户数据内容，存储路径安全性较低，不建议传输个人敏感数据和隐私数据。
- `dataShare`、`dataSharePredicates` 和部分拖拽授权能力仅可在 Stage 模型下使用。
- `intelligence` 的设备支持随 API 版本和具体接口变化，必须加载 `18-intelligence-vectorization.md`，不得使用笼统设备结论。
- `cloudData` 只覆盖 ArkData 端云同步策略，不等同于 Cloud Foundation Kit。
- E 类数据库必须同步检查 `ohos.permission.PROTECT_SCREEN_LOCK_DATA`、EL5 路径和锁屏状态处理。

## 与相邻 skill 的路由关系

- `harmonyos-preferences-persistence`：承接轻量 Key-Value 首选项，优先级高于本技能。
- `harmonyos-cloud-development`：承接 Cloud Foundation Kit 云函数、云数据库、云存储。
- `harmonyos-basic-services-kit`：承接剪贴板服务；需要 UDMF 数据模型时联动本技能。
- `harmonyos-free-flow`：承接自由流转场景；其中分布式数据对象的通用 API 可参考本技能。
- `harmonyos-data-augmentation-kit`：承接 Data Augmentation Kit；其中 RDB 数据源、向量库和倒排库配置可联动本技能。
- `harmonyos-core-file-kit`：承接文件 URI、分布式文件、文件端云同步和 BackupExtensionAbility；本技能只承接数据库备份恢复。
- `harmonyos-universal-keystore-kit`、`harmonyos-crypto-architecture-kit`：承接通用密钥和密码学能力；本技能只承接数据库加密参数与安全等级。
- `harmonyos-app-config`：承接 `module.json5`、`app.json5`、`crossAppSharedConfig`、`cloudStructuredDataSyncEnabled` 等配置字段。
- `arkts-development-specifications`：提供 ArkTS 类型安全、异常处理、废弃 API 迁移与项目代码约束。
- `arkts-concurrency-taskpool-worker-skill`：承接 TaskPool/Worker/Sendable 的通用并发选型；本技能承接 ArkData 数据转换和数据库约束。

## 超出文档边界时的处理

- 仅以本技能 `text/` 目录中的切片和源文档为依据。
- 不编造 ArkData API、字段、枚举、错误码、设备支持或性能结论。
- 如果原文存在版本差异、设备差异或指南与 API 参考的表述差异，保留差异并要求按具体 API 版本核对，不自行合并成单一结论。
- 文档未定义的能力不实现；通用 HUKS、云数据库、RAG、文件备份扩展等能力必须转交相邻 skill。
- 如果需求依赖未文档化能力，明确说明“文档未定义，当前 skill 不实现”，并给出已文档化替代路径。
- 如果文档显示能力已停止维护，禁止继续生成新实现，只能给出迁移到 `@kit.ArkData` 对应模块的方向。
