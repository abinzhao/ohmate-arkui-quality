# IDE-001 仓库基础验收

- 日期：2026-10-29。
- 实际交付：根 pnpm workspace、TypeScript 严格配置、三个独立 Node 包、Gradle 原生 IDE 包、锁文件、AGENTS、README 与实施记录。
- 保留原有文档，两份用户 IDE 文档最初未跟踪；不提交或推送。
- 版本：Node 22.22.0 / pnpm 8.15.9 / Gradle 9.1.0 / Kotlin 2.2.0 / JBR 25.0.2；编译目标 JVM 21。
- `pnpm install` 退出 0，生成 pnpm-lock.yaml；所有内部 Node 依赖使用 workspace。
- `pnpm check` 退出 0；Core/Contracts manifest 无反向依赖。
- `pnpm test:contracts` 4/4，`pnpm test:core` 5/5，`pnpm test:bridge` 2/2，`pnpm test:ide` 3/3；原始输出见同目录日志。
- `pnpm build:ide` 退出 0，实际 ZIP 仅插件 JAR、Core/Bridge 与 LICENSE，无平台 JAR/SDK/模型。
- 初始未实现任务曾由占位脚本明确退出1；真实入口实现后已移除该脚本，不以占位任务成功作为检查。
- 本任务未验证模型、Hvigor、HAR 或完整宿主能力；它们有独立任务。
