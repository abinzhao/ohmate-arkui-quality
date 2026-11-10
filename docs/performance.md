# 性能与稳定性验证

## 1. 冒烟基准

```sh
pnpm benchmark:runtime
```

该脚本依次运行依赖边界、仓库检查、敏感信息扫描、默认回归和知识检索，记录每项耗时，并默认以 180 秒/项作为冒烟预算。可通过 `QUALLENS_BENCHMARK_BUDGET_MS` 调整。

这是**工具自身运行时冒烟**，不是大型工程扫描基准，也不是长时稳定性结论。

2026-11-09 本机结果（Node 22.22.0，macOS）：

| 项目 | 耗时 | 预算 |
|---|---:|---:|
| boundaries | 426 ms | 180 s |
| repository | 136 ms | 180 s |
| secrets | 173 ms | 180 s |
| regression | 1,185 ms | 180 s |
| knowledge-search | 173 ms | 180 s |

结果仅对应本机、本提交和该组冒烟任务；不证明 5,000 文件工程或长时运行稳定。

## 2. 大型工程基准结果

验证工程 `packages/QualLensDebugKit` 内置独立 `largefixture` 模块：

- 基线提交 1,000 个 ArkUI 组件文件，覆盖嵌套、状态粒度、图片解码、ForEach、定时器、动画、渲染序列化、重计算等模式。
- 通过 `pnpm large:generate --count 5000` 可生成 5,000 文件；`pnpm benchmark:large --count 5000` 会自动生成、扫描并恢复 1,000 文件基线。
- 生成器：`scripts/generate-large-fixture.mjs`；基准：`scripts/benchmark-large.mjs`；稳定性：`scripts/soak-large.mjs`。

2026-11-09 本机结果（Node 22.22.0，macOS，DevEco 261 SDK）：

| 项目 | 结果 |
|---|---|
| 5,000 文件扫描 | 5,949 ms，峰值 RSS 362 MB |
| 扫描状态 | `incomplete`：达到 5,000 文件/32 MiB 范围上限，风险数达到 2,000 上限，输出保留前 50 项 |
| 1,000 文件稳定性 | 5 次，1,947–2,192 ms，RSS 270–272 MB，增长约 -0.4% |
| 1,000 文件 HAP 编译 | `hvigorw assembleHar` 成功，20 s 左右 |

大型工程不会因为发现数过多而整体失败；扫描返回有界结果、`truncated=true` 和明确缺口。完整结果应使用 CI 报告或按文件扫描。

## 3. 大型工程扫描基准协议

目标：验证 5,000 个 ETS/TS 文件、32 MiB 源码范围内的扫描耗时、峰值 RSS 和截断行为。

建议步骤：

1. 准备一个真实 HarmonyOS 工程或脱敏副本，保持模块结构、SDK 声明和依赖锁文件。
2. 记录 Node、pnpm、DevEco CLI、SDK、工程大小和文件数。
3. 预置 `DEVECO_HOME` 或 `DEVECO_SDK_HOME`，确保解析器可用。
4. 运行：

```sh
/usr/bin/time -l quallens scan --project "<工程>" --format json > scan.json
```

5. 记录：
   - 退出码与 `status`（completed/incomplete/failed）
   - 扫描耗时、峰值 RSS
   - 发现数、覆盖范围和截断项
   - 重复运行 3 次的波动
6. 超过 5,000 文件或 32 MiB 时，确认返回 `incomplete` 和明确缺口，而不是静默截断。

当前仓库已提供 5,000 文件本机基准结果；仍需在多个真实业务工程和不同 SDK/设备组合上复核，不能只用本机单次结果代替。

## 4. 稳定性验证

| 场景 | 方法 | 当前状态 |
|---|---|---|
| IDE 插件长时运行 | 连续扫描/诊断/切换页面 2 小时，观察 RSS、线程和 UI 卡顿 | 未执行 |
| CLI 批处理 | 连续运行 100 次 scan/diagnose，检查进程退出和临时目录 | 未执行 |
| 设备开关中心 | `device-switch.mjs --live-device` | API26 历史证据存在；当前包需重跑 |
| 宿主布局矩阵 | `pnpm test:host --live-host --presentation` | 当前最终包 2026-11-10 EN/ZH 各 405 组合通过；260px/150% 设置·记忆页学习摘要裁切已修复 |
| 资源上限 | 8 份输入/256 MiB、Heap 单份 128 MiB、Trace/SourceMap 单份 64 MiB | 有实现与回归，缺长时压力数据 |

## 5. 已知性能与稳定性缺口

- 5,000 文件扫描已有本机数据，但尚未覆盖多个真实业务工程和不同 SDK/设备组合。
- 已有 5 次 CLI 稳定性冒烟，仍无 2 小时 IDE 插件 soak test。
- Heap 预算门禁未通过。
- 功耗、FD 申请栈和服务卡片渲染仍未验收。
- presentation 矩阵已在当前最终包上通过 EN/ZH 各 405 组合；仍需物理输入、读屏和量化对比度补证。
- 以上缺口不因冒烟基准通过而解除。
