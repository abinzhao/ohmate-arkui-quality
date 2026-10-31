# Hvigor 与质量接入阶段证据

当前 DevEco 26.0.0.821 工具链，API26 fixture 的临时副本；使用本机真实 `tools/hvigor/bin/hvigorw.js`。未使用 IDE UI 或模型替身证明宿主通过。

| 验证 | 原始输出 | 结果 |
| --- | --- | --- |
| 任务图 | `task-tree.log` | 实际质量任务接入 PreBuildApp 之前；taskTree 仅展开顶层 |
| 质量任务 | `quality.log` | Scan、Docs、聚合实际执行，exit 0 |
| 相同输入再执行 | `repeat.log` | 内容/环境身份核对后 UP-TO-DATE，exit 0 |
| 示例 | `examples.log` | 全部 4 个支持示例实际参与 ArkTS 编译，exit 0 |
| 高风险构建 | `required-block.log` | 质量任务报告后 exit 255；未进入 CompileArkTS |
| 恢复后构建 | `build.log` | 真实 assembleApp exit 0，未签名 |
| 模块高风险 | `module-required-block.log` | entry assembleHap exit255，CompileArkTS前阻断 |
| 模块正常 | `module-build.log` | entry assembleHap exit0 |
| alternate产品 | `alternate-product.log` | 真实声明产品release构建exit0 |

`pnpm verify:hvigor` 可重新运行九项，生成 `build/hvigor-verification`。`result.json` 是执行结果，`scan.junit.xml`/`scan.sarif` 是恢复后的报告。

行为回归 `test:integration` 验证预览无写入、原文冲突、重复接入、受管理包篡改和撤销保留用户内容。Core 只生成计划；原生 VFS 写命令及无 IDE 消费者负责应用。真实 HAR 未随附。

`DEVECO_CLI_STUDIO_PATH=<Studio> pnpm exec tsx scripts/verify-hvigor-edges.mts`：真实Hvigor源码/配置/target/product/buildMode、规则/Core/schema常量变化及损坏报告重查；生成示例编译错误/缺依赖失败，官方构建入口启动后取消并释放进程。原始日志与身份在 [hvigor-edges](./hvigor-edges/result.json)。API20只独立调用插件任务函数核对扫描缓存，未冒充API20 SDK编译。版本常量在临时包注入，用于缓存身份验证，不是历史发行版本验收。

ETS SDK快照版本未进入缓存键先被 [失败回归](./parser-cache-before-fix.log) 捕获，修复为languageVersion+sdkVersion，Integration4项通过。

真实接入Undo/Redo/冲突、Build取消/输入变化和提交回调策略见[原生边界](../../evidence/6317550ad69680944701a3890cd97313bff68c04cd416cb6734f76c9a3b5e5f2.json.gz)。真实进程中断与恢复见[重开恢复](../../evidence/74c47f25ceba0bc6ee2a42fc91563de0c92ed59c9adb2a3846601c9da3942bc7.json.gz)。IDE-025自身范围完成；跨版本升级/同步、完整VCS面板检查、最低宿主和正式预算仍归IDE-031/032/035。
