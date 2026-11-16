# 数据库可靠性、备份恢复与异常重建

## 能力范围

原文将数据库可靠性问题归因于存储损坏、空间不足、文件权限、掉电和文件操作冲突，提供：

- KV/RDB 数据库备份与恢复。
- KV 备份删除。
- RDB 异常自动重建。
- C/C++ RDB 异常回调。

备份是数据库全量文件备份；恢复后当前数据库与指定备份一致。

## KV 备份恢复

主要接口：

- `backup`
- `restore`
- `deleteBackup`

限制：

- KV 数据库最多备份 5 份。
- 删除备份用于释放应用沙箱空间。
- 自动备份需要满足原文规定的熄屏和充电状态。

备份文件名、数据库实例和回调错误必须按 `distributedKVStore` API 签名处理。

## ArkTS RDB 备份恢复

主要接口：

- `RdbStore.backup`
- `RdbStore.restore`
- `relationalStore.deleteRdbStore`

备份流程：

1. 获取 RdbStore。
2. 完成建库和建表。
3. 调用 `backup` 指定备份文件名或符合要求的绝对路径。
4. 保存备份结果并处理错误。

恢复流程：

1. 先确认备份文件存在。
2. 关闭不再使用的 ResultSet。
3. 使用允许重建的配置获取 RdbStore。
4. 调用 `restore` 恢复备份。
5. 重新校验表结构和业务数据。

## RDB 异常重建

当出现错误码 `14800011`，原文要求根据业务配置 `allowRebuild`：

- `allowRebuild: true`：数据库异常时允许系统删除并重建空库。
- 原先未开启或为 `false`：再次以 `allowRebuild: true` 开库。
- 重建成功后是空库，需要重新建表并使用备份数据恢复。

恢复前需要关闭所有打开的结果集。关闭已关闭的结果集可能产生 `14800014`，该错误需要按文档处理。

## C/C++ RDB

主要接口：

- `OH_Rdb_Backup`
- `OH_Rdb_Restore`
- `OH_Rdb_RegisterCorruptedHandler`
- `OH_Rdb_UnregisterCorruptedHandler`

从 API version 22 起支持注册数据库异常处理。

异常回调边界：

- `context` 生命周期由业务管理。
- 回调中的 `config` 是临时拷贝，不能在回调外使用。
- `store` 可能为空，不能在回调外保存。
- 回调结束后系统产生的 Store 句柄会释放。
- `restore` 可能因其他写连接占用失败，应按原文等待或在业务空闲时恢复。
- 取消注册时 handler 和 context 必须与注册时一致。

## 备份路径与文件边界

原文列出 KV 和 RDB 的系统备份路径，但应用不应硬编码系统路径作为通用方案。使用 `Context`、数据库配置和文档定义的路径接口。

数据库备份恢复不同于：

- `BackupExtensionAbility` 应用数据备份恢复：进入 `harmonyos-core-file-kit`。
- 云空间端云同步：进入 `13-cloud-sync.md`。
- 数据库加密：进入 `15-encryption-security-and-eclass.md`。

## 不实现内容

- 文档未定义的增量备份、跨应用备份、云端备份协议和备份加密方案。
- 不通过删除测试、吞掉异常或无限重试伪造恢复成功。
