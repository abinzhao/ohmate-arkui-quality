# 06 密集型文件与 RDB 场景

来源：`应用框架最佳实践.md` `多线程操作密集型关系型数据库和文件读写`

## 场景定义

主线程承担 UI 绘制、ArkTS 引擎实例创建销毁、事件分发和 Ability 生命周期管理。密集型文件或数据库读写放在主线程会造成卡顿，因此应使用 TaskPool 和 Sendable 降低主线程负载。

## TaskPool 文件读写

文档给出的方式：

- 将写文件、读文件逻辑封装为 `@Concurrent` 函数。
- 通过 `taskpool.execute()` 执行。
- 大文件读取时循环分段读取，避免一次性读取过大内容。

具体 `fileIo` API、文件打开/关闭、路径、错误码由 `harmonyos-core-file-kit` 承接。

## TaskPool 关系型数据库读写

文档给出的方式：

- 在 `@Concurrent` 函数中获取 RDB Store。
- 写入时使用 `batchInsert()`。
- 读取时使用 `RdbPredicates` 查询，并用 `getRow()` / `goToNextRow()` 循环读取结果。
- 使用完 `ResultSet` 后关闭。

具体 `relationalStore`、`RdbStore`、`ResultSet`、`RdbPredicates` API 由 `harmonyos-arkdata` 承接。

## Sendable 文件读写

- 文件写入大数据时，可定义 `@Sendable` 对象存放写入数据。
- 读取结果需要使用 Sendable 支持的数据类型，例如文档示例中的 `collections.Array` 与 `collections.ArrayBuffer`。

## Sendable RDB

- 写入时可用 `@Sendable` class 封装业务数据，再传入 TaskPool 函数。
- 读取时，关系型数据库模块提供 `getSendableRow()` 获取当前行数据的 Sendable 形式。

## 使用原则

- 密集型 I/O 的并发目标是避免阻塞主线程，不是无限增加并发度。
- 跨线程传递数据量大时，优先评估 Sendable。
- 文件句柄、ResultSet、数据库连接等资源必须规划关闭与异常处理路径。
- 具体数据库与文件能力必须联动对应 skill，不在本技能中扩写。
