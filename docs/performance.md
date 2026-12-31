# 性能与稳定性验证

以下命令分别验证短任务、大工程和重复扫描。每项结果只对应记录中的版本、工作负载和机器。

| 目的 | 命令 | 结果范围 |
|---|---|---|
| 运行时冒烟 | `pnpm benchmark:runtime` | 边界、仓库、回归、检索 |
| 知识库增量内存 | `node scripts/benchmark-knowledge.mjs` | 真实知识包、四个正文查询、一个错误码查询及覆盖统计 |
| 大工程 | `pnpm benchmark:large` | 5,000 文件夹具，耗时、峰值内存、截断与缺口 |
| 重复扫描 | `pnpm soak:large` | 固定输入多轮结果、耗时和内存变化 |
| 预算门禁 | `pnpm performance:gate` | 读取上面两份 JSON，检查 `violations` 与完成状态 |

`QUALLENS_BENCHMARK_BUDGET_MS` 可设置冒烟预算。速度对比须使用相同源码、输入、SDK 和机器；长时宿主、设备性能与能耗证据分别采集。当前验证范围见 [0.8.8 验收记录](acceptance/0.8.8.md)；[0.8.5](acceptance/0.8.5.md) 和 [0.8.2-rc.2](acceptance/0.8.2-rc.2.md) 保留作历史参考。

`benchmark:large` 与 `soak:large` 支持 `--baseline <上一次 JSON>`：p50/p95 与峰值 RSS 的允许值取基线的 110%，违规写入 `violations` 并以退出码 1 结束；没有基线时使用绝对默认值（p50 120s、RSS 2048 MB）。`soak:large --require-complete` 至少要求 30 轮。

正式比较可在 macOS 上运行 `pnpm run soak:large --iterations 30 --require-complete --output build/performance-cli-soak.json`。可用 `--cli` 指定已安装发行版的 `runtime/quallens.mjs`，用相同工程和 SDK 重跑。输出保留每轮输入身份、耗时、峰值 RSS 与覆盖缺口；任一轮扫描不完整，`--require-complete` 返回 `2`。冷启动轮跑不替代长时间宿主内存观察。

缓存专项用 `pnpm run benchmark:large --count 5000 --iterations 30 --with-cache`。首轮使用空的临时缓存，后续轮次复用同一缓存，报告每轮命中数和结果覆盖缺口。即使预算通过，触发报告输出上限仍保持 `incomplete`；对照时要使用相同文件集合、SDK、机器和缓存模式。

REL-01 的 5,000 文件冷扫用 `node scripts/benchmark-large.mjs --pressure`。先以 `--source <基线 Git 根> --output <基线 JSON>` 采样，再以 `--baseline <基线 JSON> --output <对照 JSON>` 采当前源码，两侧使用同一版采集器。复算命令为 `node scripts/performance-gate.mjs --scan-pressure <对照 JSON>`。

从 0.8.6 起，这个专项的峰值 RSS 以 **350 MB** 为参考线，实际按**同条件基线峰值的 110%**判定。超过参考线未必失败，低于参考线也不能掩盖相对回退；缺少可比基线返回 2。P50 ≤1,000 ms、P95 ≤1,500 ms，且各不超过同条件基线的 110%。输出同时列出 RSS 参考线、基线与实际相对上限；盲测、产物和 REL-01 清单要求不变。

定位瓶颈时用 `--diagnostics` 单独采集阶段总计、内存与 V8 GC。需要进一步归因时，在临时 bundle 中分别计时两遍源文件解析、跨文件摘要与合并、各组规则和报告收尾。GC 停顿已经包含在各阶段的总耗时中。诊断样本不用于计分；改动后关闭所有探针，以同一夹具、SDK 和启动条件各预热 1 轮、计分 30 轮，保留失败样本和原始对照。

REL-01 对以下五个计时指标同时限制绝对耗时和相对回退。从 0.8.9-rc.1 的预算复核起，有效上限（含边界）为 `min(绝对上限, 基线 + max(基线 × 10%, 毫秒容差))`。基线取同一采集顺序中正式包的同一统计量。宿主进程调度、进入 EDT 前的排队和 Hvigor 热复用时的文件读取均算入实测耗时。正反序各自计分。

| 指标 | 绝对上限 | 毫秒容差 |
|---|---:|---:|
| 宿主首屏 P95 | 600 ms | 16 ms |
| Bridge 冷启动峰值 | 8,000 ms | 150 ms |
| Bridge 热启动 P95 | 3,000 ms | 75 ms |
| 5 MiB 报告取消峰值 | 300 ms | 3 ms |
| Hvigor 复用任务峰值 | 100 ms | 2 ms |

Bridge 热启动 P50 的上限取 1,500 ms 与基线 P50 的 110% 中较小值。5 MiB 报告的首屏投影取 200 ms 与基线峰值的 110% 中较小值，EDT 最大心跳间隔为 100 ms。宿主报告还核对真实 Bridge、实际取消和迟到结果数为零；Hvigor 核对报告复用、额外解析次数为零和采样阶段耗时。

REL-01 的离线 Agent 本地耗时峰值（扣除模拟模型回调耗时）上限固定为 **30 ms**（含 30 ms）。工具调度 P95 仍取 **50 ms** 和同条件基线 P95 的 **110%** 中较小值。基线、离线运行、工具调用次数及结果一致性的核验不变。

两侧的原始结果哈希保持不变。如果旧版自赋值补丁仅删除表达式、新版多删除语句末尾的一个分号，采集器会在计时结束后随对照附上压缩的候选语义报告。门禁先复算候选摘要，再按固定夹具的源码、文件哈希和偏移核验每一条整句删除；仅将这些补丁的结束位置和预期原文还原为旧形式，再复算整份基线摘要。多删一个字符、少一条诊断、混入旧补丁或其它字段变化都不能通过。没有原件的旧对照仍只接受原始摘要相等。预期的 2,000 条输出上限、样本与环境身份按原要求检查。

知识库专项先运行 `pnpm build:node`，再用 Node 22 运行 `node scripts/benchmark-knowledge.mjs [当前知识包] [旧版知识包]`。默认当前包为 `build/node/knowledge.json.gz`，文件名用于兼容既有资源清单；加载器按文件头区分旧 gzip JSON 与索引包。每个包使用 5 个独立进程，分别记录冷加载最大值、六轮混合查询 P95、活动 RSS，以及查询后空闲 1 秒并 GC 后的最大增量 RSS。0.8.0 门禁同时要求 800 ms、120 ms、60 MiB 三项绝对预算，及同条件基线 110% 内、查询结果摘要一致。用 `pnpm performance:gate --knowledge <对照报告>` 从原始样本复算；该用例不代表全量目录导出或两小时宿主的内存。

持久宿主在构建插件和 `validationHostTools` 后仍可执行 `pnpm test:host --live-host --workbench --soak-ms 7200000`。该两小时宿主长测按用户 2026-12-18 决策已移出 0.8.0 验收阻塞（REL-01 必需收据为 12 类，不含 `host-soak`），保留为可选稳定性验证入口。只打开仓库登记的验证工程，先走一轮工作台，随后在同一隔离 DevEco 进程反复验证扫描、导航、设计审阅和离线文档。基线、1h、2h 分别留至少 60 秒的无任务窗口，显式记录 JVM GC，之后采三次 RSS、堆用量、线程和子进程；进行中的工作台轮次也采进程树 RSS。计时从基线 GC 起，预热、末次样本与退出清理另计。

在输出目录用 `pnpm performance:gate --host-soak <host-soak.json>` 复算。1h 宿主 RSS 取三个样本中位数，较基线增加不得超过 120 MB；宿主 RSS、进程树 RSS 或 GC 后堆在三个窗口连续不重叠上移则判失败。关闭真实工程并保持 IDE 进程在运行时，复核插件线程和子进程自然释放；IDE 退出后的夹具清理单独登记。身份变动、采样缺失或短跑不能计为通过；不足两小时的短跑只用于校验采集链路。[0.8.0 发行性能收据](https://atomgit.com/qq_44924880/ohmate-arkui-quality/blob/v0.8.0/docs/internals/iteration-0.8.0-release-performance.json)保留在对应标签，覆盖启动、知识、压力扫描、Node 八项与宿主 5 MiB 报告共 12 类。
