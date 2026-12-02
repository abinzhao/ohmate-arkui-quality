# 性能与稳定性验证

以下命令分别验证短任务、大工程和重复扫描。每项结果只对应记录中的版本、工作负载和机器。

| 目的 | 命令 | 结果范围 |
|---|---|---|
| 运行时冒烟 | `pnpm benchmark:runtime` | 边界、仓库、回归、检索 |
| 大工程 | `pnpm benchmark:large` | 5,000 文件夹具，耗时、峰值内存、截断与缺口 |
| 重复扫描 | `pnpm soak:large` | 固定输入多轮结果、耗时和内存变化 |
| 预算门禁 | `pnpm performance:gate` | 读取上面两份 JSON，检查 `violations` 与完成状态 |

`QUALLENS_BENCHMARK_BUDGET_MS` 可设置冒烟预算。速度对比须使用相同源码、输入、SDK 和机器；长时宿主、设备性能与能耗证据分别采集。当前已验证的范围见 [0.2.8 回归记录](acceptance/0.2.8.md)。

`benchmark:large` 与 `soak:large` 支持 `--baseline <上一次 JSON>`：p50/p95 与峰值 RSS 的允许值取基线的 110%，违规写入 `violations` 并以退出码 1 结束；没有基线时使用绝对默认值（p50 120s、RSS 2048 MB）。`soak:large --require-complete` 至少要求 30 轮。

正式比较可在 macOS 上运行 `pnpm run soak:large --iterations 30 --require-complete --output build/performance-cli-soak.json`。可用 `--cli` 指定已安装发行版的 `runtime/quallens.mjs`，用相同工程和 SDK 重跑。输出保留每轮输入身份、耗时、峰值 RSS 与覆盖缺口；任一轮扫描不完整，`--require-complete` 返回 `2`。冷启动轮跑不替代长时间宿主内存观察。

持久宿主可在构建插件和 `validationHostTools` 后执行 `pnpm test:host --live-host --workbench --soak-ms 7200000`。脚本在单独 DevEco 进程反复验证检查、设计、审阅和文档，记录 RSS、线程及子进程回收。输出目录的 `host-soak.json` 保留轮次和采样；不足两小时的短跑只用于开发验证。
