# ArkData 数据库调试工具

## 适用范围

原文介绍基于 `hdc shell` 的三类调试工具：

- Preferences 数据库：`preference_kv`、`preference_xml`
- Vector Store 数据库：`vector`
- SQLite 数据库：`sqlite3`

这些工具用于调试应用，不用于生产数据管理。

## 通用前置条件

1. 获取 HDC。
2. 开启开发者选项并连接设备或模拟器。
3. 应用必须是可调试应用。
4. 进入目标调试应用的沙箱路径。
5. 确认目标数据库文件路径和文件标签。
6. 使用工具打开数据库后再执行命令。

不得在非目标应用路径下尝试创建或打开数据库，也不得绕过系统权限。

## Preferences 工具

启动形式：

```bash
arkdata -t preference_kv
arkdata -t preference_xml
arkdata -t preference_kv -f <database-file>
```

公共参数：

- `-t`：`preference_kv`、`preference_xml` 或 `vector`。
- `-f`：数据库文件路径。
- `-p`：页面大小；Preferences 工具按原文规则处理。
- `-c`：缓存大小；Preferences 工具按原文规则处理。
- `-h`：帮助。

命令：

- `.help`
- `.q` / `.quit`
- `get key:<name>`
- `put key:<name>` 后输入 `value:<value>`
- `delete key:<name>`
- `delete`
- `scan`

约束：

- `preference_xml` 支持全表查询，`preference_kv` 不支持。
- 数字和布尔值带引号与不带引号时类型不同。
- 命令行仅支持 string、number、boolean；其他类型按原文转为 string。
- HDC 使用中文可能乱码，工具不支持中文输入。
- 从 HarmonyOS 6.0.0 起支持。

## Vector Store 工具

启动：

```bash
arkdata -t vector
arkdata -t vector -f <database-file>
```

命令：

- `.help`
- `.q` / `.quit`
- `.mode <table|print>`
- `.table`
- `.index`
- `.schema`
- `.count`
- 标准 SQL 的建表、改表、索引、增删改查。

约束：

- SQL 命令长度最大为 `1024 * 1024 - 1`。
- 不支持中文输入。
- 支持 Phone、PC/2in1 和模拟器，具体能力仍以工具版本为准。

## SQLite 工具

进入：

```bash
sqlite3 <database-file>
```

常用 SQLite 命令：

- `.help`
- `.open <database>`
- `.databases`
- `.tables`
- `.show`
- `.schema`
- `.schema <TABLE>`
- `.quit` / `.exit`

SQL 可用于建表、查询、插入、更新和删除。

边界：

- 加密 RDB 文件不能直接用 SQLite 打开，会出现 “file is not a database”。
- 非调试应用路径没有创建或修改数据库的权限。
- SQLite 命令不需要分号；SQL 语句需要按 SQLite 语法执行。
- 开启 WAL 时，查看数据库需要同时关注 `-wal`、`-shm` 等临时文件。

## 路由边界

- DevEco CLI/HDC 的工具链执行和设备管理联动 `harmonyos-deveco-cli`。
- UI Inspector、UI 状态和渲染调试进入 `harmonyos-ui-dev-debug-tuning`。
- Preferences API 进入 `harmonyos-preferences-persistence`。
- 本切片不定义生产环境数据库管理、权限绕过、加密破解和自动化清理命令。
