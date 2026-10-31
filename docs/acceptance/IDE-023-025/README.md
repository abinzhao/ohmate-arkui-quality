# 文档与真实示例编译阶段证据

- 环境：DevEco 26.0.0.821 / API26，工作区 Node22.22.0；临时副本的 default product / entry@default / debug。
- 源码：`tests/fixtures/OHMateIdeFixture/entry/src/main/ets/components/QualityCard.ets` 与 `utils/QualityMath.ets`。
- 实际命令：`DEVECO_HOME=/Applications/DevEco-Studio.app/Contents DEVECO_CLI_STUDIO_PATH=/Applications/DevEco-Studio.app JAVA_HOME=/Applications/DevEco-Studio.app/Contents/jbr/Contents/Home pnpm verify:examples`。
- 结果：退出 0；4 个支持示例均 passed。由验证页导入参与真实 CompileArkTS，33 个构建任务执行，产生临时未签名 HAP。临时副本完成后清理。
- 原始材料：[构建日志](./examples-build.log)、[机器报告与编译清单](./examples-result.json)。
- `pnpm check` 与 Core 17/17 通过；包含旧输入拒绝、真实路径、公开契约、动态 HTML 转义及未知类型不支持案例。
- 最新文档已接原生工作台，4项展示/离线HTML导出一致通过，IDE-023/024完成。真实Hvigor注册/增量/JUnit/required与无IDE恢复证据见[构建](../IDE-025-033/README.md)和[导出包](../IDE-bundle/README.md)。完整失败编译/取消与缓存身份矩阵仍未齐全，IDE-025保持未完成。
