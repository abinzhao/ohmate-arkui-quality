# OHMate

面向 HarmonyOS 开发者的本地质量工具，提供 DevEco IDE 工作台、ArkTS 扫描、组件文档、故障分析、Hvigor 质量门禁与应用内 Debug Kit。

本仓库保留产品源码、资源、依赖锁文件及构建所需工具。协作约束见 [AGENTS.md](./AGENTS.md)，HAR 工程约束见 [Debug Kit 基线](./packages/OHMateDebugKit/AGENTS.md)。

## 构建

需要 Node 22+、pnpm 8.15.9、DevEco 261 SDK 和官方 `devecocli` API26 工具链。Gradle Wrapper 9.1.0、Kotlin 2.2.0，编译目标 JVM 21。`DEVECO_HOME` 可指定 DevEco 安装的 `Contents` 目录；macOS 默认使用 `/Applications/DevEco-Studio.app/Contents`。

知识资料通过 `OHMATE_SKILLS_ROOT` 指定，默认使用上一级工作区的 `.trae/skills`；已核验的官方资料保存在 `packages/core/resources/official/deveco`，作为产品知识输入。

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm build:dist
```

`pnpm build:dist` 在 `dist/ohmate-0.1.0/` 生成 DevEco 插件 ZIP、独立 HAR、无 IDE 接入 ZIP 和 SHA-256 清单。构建时核对 HAR 包身份、最低 API20、字节码标记、manifest 与内嵌文件哈希。构建与打包无需设备签名。

通过 DevEco 的本地插件安装入口选择生成的插件 ZIP，或显式运行 `pnpm install:ide`，重启宿主后生效。运行时需要本机 Node 22+ 和 ArkTS 解析工具链，可通过 `OHMATE_NODE` 与 `OHMATE_ARKTS_PARSER` 指定。模型连接为可选能力，默认只允许本机回环地址；TRAE CLI 通道默认关闭。

## 仓库维护

`pnpm check:repo` 检查 Git 跟踪范围、命令依赖与保留的本地链接；任何已跟踪但命中 `.gitignore` 的文件都会导致检查失败。

测试源码、测试消费工程、Demo、验收文档、日志、快照和临时验证脚本放在仓库外，验证结束后删除。`.gitignore` 过滤这些内容及 HAR/HAP/HSP、ZIP、构建缓存，只允许产品构建和维护所需的脚本进入 Git。

```bash
pnpm clean --dry-run
pnpm clean
```

清理默认删除构建目录、`dist` 和仓库内误留的开发验证内容；依赖目录默认保留，`pnpm clean --dependencies` 可一并删除。清理命令不修改 Git 索引；已跟踪的遗留产物需单独取消跟踪。

构建成功只证明源码可构建。API20 运行、设备功能、UI、Heap/Profiler 及独立质量指标仍需在仓库外的消费工程中验证，不能依据仓库清理或打包结果宣称完整验收通过。
