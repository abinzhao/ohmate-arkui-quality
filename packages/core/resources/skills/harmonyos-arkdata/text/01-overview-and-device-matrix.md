# ArkData 总览与设备矩阵

## 能力定义

ArkData 提供数据存储、数据管理和数据同步能力，主要包括：

- 标准化数据定义：统一数据类型和统一数据结构。
- 数据存储：Preferences、键值型数据库、关系型数据库和向量数据库。
- 数据管理：权限管理、备份恢复、数据库加密、数据共享。
- 数据同步：分布式数据对象、KV/RDB 端端同步、RDB 端云同步。

应用创建的数据库保存在应用沙箱中。应用卸载完成后，相关数据库文件及临时文件会被自动清除。

## 组件边界

| 组件 | 主要能力 | 选择依据 |
| --- | --- | --- |
| Preferences | 轻量 Key-Value 配置和变更订阅 | 体量小、无复杂关系 |
| KV-Store | 键值读写、加密、备份、订阅和分布式同步 | 关系较少、跨版本兼容要求较高 |
| RelationalStore | 关系数据、SQL、事务、索引、FTS、备份和同步 | 关系复杂、查询条件多 |
| Vector Store | 向量数据存储、距离计算和向量索引 | 语义向量和相似度检索 |
| DataObject | 内存对象的跨设备协同 | 临时状态、跨端迁移或多端协同 |
| DataShare | 一对多跨应用数据和配置共享 | Provider/Consumer 或共享配置 |
| UDMF | 多对多标准化数据共享 | 统一数据对象和公共数据通路 |

## 模型与语言

- 原文同时提供 ArkTS 和 C/C++ 开发内容。
- DataShare、`dataSharePredicates` 和部分拖拽授权能力要求 Stage 模型。
- 原文部分旧示例包含 FA 模型，仅在对应章节明确标注时使用；新实现必须按当前工程和对应 API 文档核对。
- C/C++ 章节需要同时核对动态库、头文件、指针生命周期和销毁接口。

## 模拟器边界

- KV-Store 在模拟器上只支持本地数据库增删改查，其余能力不支持。
- RelationalStore 在模拟器上只支持本地数据库增删改查，其余能力不支持。
- DataObject 端端能力依赖接续框架；原文说明模拟器上的接续框架当前只支持手机。
- 具体 API 的设备差异以对应 API 章节为准，不能用模拟器支持结论替代真机验证。

## 统一前置检查

1. 确认数据库类型和数据生命周期。
2. 确认是否需要跨设备、跨应用或端云同步。
3. 确认数据安全标签、设备安全等级和是否需要数据库加密。
4. 确认是否需要 Asset、Assets、Float32Array、FTS 或自定义插件。
5. 确认 API version、设备类型、Stage/FA 和模拟器限制。
6. 确认备份、恢复、异常重建和数据库删除策略。

## 数据生命周期

- 内存对象和分布式数据对象不等同于持久化数据库。
- KV/RDB 数据写入数据库持久化文件，不需要像 Preferences 一样依赖显式 `flush`。
- 数据库备份是当前数据库文件的全量备份；恢复会使当前数据库恢复到备份文件状态。
- 数据库临时文件可能包括 `-wal`、`-shm` 等文件，移动或查看数据库文件时必须结合原文的文件规则处理。

## 路由边界

- 轻量用户首选项进入 `harmonyos-preferences-persistence`。
- RDB 向量库基础能力进入 `09-vector-database.md`；Data Augmentation Kit 的检索主流程进入 `harmonyos-data-augmentation-kit`。
- 数据库备份恢复进入 `14-reliability-backup-restore.md`；BackupExtensionAbility 进入 `harmonyos-core-file-kit`。
- 页面、内容卡片和数据状态接入仍需联动 HDS、UX 和状态管理 V2 校验。
