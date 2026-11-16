# 通用类型、谓词与已停止维护接口

## commonType

- 导入：`import { commonType } from '@kit.ArkData';`
- `AssetStatus`：资产附件状态枚举。
- `Asset`：文件、图片、视频等资产附件信息，包含 `name`、`uri`、`path`、`createTime`、`modifyTime`、`size` 和可选 `status`。
- `Assets`：资产数组。
- `commonType.ValueType`：原文定义的通用数据值类型集合，使用时按 API 签名核对。
- 资产大小、URI、状态值和数组结构必须按具体 API 的定义处理，不能跨模块推断。

## ValuesBucket

- ArkTS 导入：`import { ValueType, ValuesBucket } from '@kit.ArkData';`
- 用于以字段名和字段值组成数据集，常见于 RDB/DataShare 写入。
- 原文 API 类型中可能出现 `Record<string, ...>`；这是官方 API 边界事实，不代表项目自定义数据模型可以随意使用索引签名。
- 该类型不是多线程安全类型，多线程同时操作派生实例时需要按文档加锁或避免共享。
- DataShare 相关 `ValuesBucket` 仅可在 Stage 模型下使用。

## DataAbility 谓词

- 模块：`@ohos.data.dataAbility`。
- `createRdbPredicates(name, dataAbilityPredicates)` 可将 DataAbility 谓词转换为 RDB 谓词。
- 原文将其作为兼容能力说明；新增实现优先使用 `relationalStore.RdbPredicates` 或 DataShare 对应谓词。
- 原文未定义自动迁移脚本，当前 skill 不实现自动迁移工具。

## 已停止维护接口

原文明确列出的停止维护接口：

- `@ohos.data.distributedData`
- `@ohos.data.rdb`
- `@ohos.data.storage`
- `@system.storage`
- `data/rdb`

## 迁移原则

- 新实现统一从 `@kit.ArkData` 导入对应模块。
- 轻量 Key-Value 配置迁移到 `preferences` 或 `sendablePreferences`，由 `harmonyos-preferences-persistence` 承接。
- 关系型数据库迁移到 `relationalStore`。
- 分布式键值场景迁移到 `distributedKVStore`。
- 不根据旧模块名称猜测新模块的参数、返回值或兼容行为。

## 并发与资源边界

- `ValuesBucket`、数据对象和谓词实例是否可跨线程使用，以对应 API 文档为准。
- RDB 结果集、事务、资产和 C/C++ 指针需要在使用完成后释放。
- TaskPool/Worker 的选型和 Sendable 规则进入 `arkts-concurrency-taskpool-worker-skill`，ArkData 数据转换进入对应 RDB 切片。
