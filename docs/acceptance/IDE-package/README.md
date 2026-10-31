# IDE 候选包证据

`node scripts/verify-repro.mjs` 从排除.git/构建/依赖目录的干净源码副本，以 `pnpm install --frozen-lockfile --offline` 和 `pnpm build:ide` 重建，见 `repro-result.json`。原始manifest逐包核对；官方HAR归档时间/所有者及SourceMap键顺序可变，逐项比较编译内容，其余JAR与分发条目逐字节比较，不承诺整个ZIP字节相同。副本来自未提交工作区，不创建Git提交。编译依赖本机宿主SDK，SDK与平台JAR不进入发行包。

`pnpm verify:ide` 读取实际ZIP核对允许文件列表、plugin.xml版本/id/261范围、manifest与内容hash、测试插件不随附、原始宿主/包/可复现证据及36项状态。未完成项返回incomplete/exit1。历史JSON不能代替当前源版本验证。

卸载验证使用当前DevEco安装、同一隔离配置和空插件目录重开，检查无OHMate插件加载；用户原插件目录未改动。它验证重开后的插件发现，不宣称点击宿主卸载按钮或动态卸载矩阵已验。实际日志与结论见 `uninstall-result.json`。

用户安装目录由product-info.json的dataDirectoryName发现；`pnpm install:ide` 保留旧插件在plugins之外的ohmate-backups，再解包新ZIP，避免重复插件ID。用户已运行宿主的插件实例需重启才更新。

当前扩展候选ZIP SHA-256为`4c5d82499f3bbf4cc41efd03819f524eea00b8f1bd8d73089f39e80fa748ae68`。`install-result.json`核对9个分发文件与用户安装目录、隔离宿主JAR及其内置资源一致。当前包已安装落盘，正常DevEco尚未重启；隔离实例加载与行为验证见[扩展集成记录](../IDE-expansion-20261030/final-verification/README.md)。先前[正常实例加载证据](../../ui-refactor-2026-10-30/evidence/normal-host-result.json)仅属于其记录的旧候选，不能代替本包的加载验证。
