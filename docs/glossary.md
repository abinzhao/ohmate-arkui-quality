# 术语表

文档、报告与代码注释使用同一套术语。定义与实现冲突时，以表中「权威出处」为准。

## 名称

| 名称 | 说明 |
|---|---|
| QualLens / 质镜 | 产品名。代码、包名与发行物使用 `quallens` |
| OHMate | 早期项目名，仅出现在历史文档与部分目录名中，不是当前产品名 |

## 产物

| 术语 | 定义 | 权威出处 |
|---|---|---|
| IDE 插件 | DevEco Studio 内的 QualLens 工作台 | [IDE 插件](user/ide-plugin.md) |
| CLI | `quallens` 命令行，供终端、CI 与外部 Agent 使用 | [CLI](user/cli.md) |
| Debug Kit | 应用内调试 HAR，展示开关、Mock、网络、日志、性能等 | [Debug Kit](user/debug-kit-har.md) |
| DSH 插件 | 可选的 DeepSeek Harness 组合包 | [DSH 插件](user/dsh-plugin.md) |
| Hvigor 插件 | 构建期质量任务、Debug Kit 生产排除与 ReleaseGuard | [架构说明](architecture.md) |

## 任务与结果

| 术语 | 定义 | 权威出处 |
|---|---|---|
| TaskSpec | 任务输入合同：范围、来源、配置、审批策略与输入身份 hash | [架构说明](architecture.md) |
| TaskReport | 任务输出合同：状态、覆盖、发现、证据、复验、缺口与产物 | [架构说明](architecture.md) |
| QualityRun | 兼容旧字段的运行记录，携带 `spec`、`specHash` 与 `report` | [架构说明](architecture.md) |
| Finding | 一条发现，含位置、规则、严重级别与处置建议 | [架构说明](architecture.md) |
| Evidence | 支撑发现的证据，例如源码片段、SDK 声明、日志行或文件 hash | [架构说明](architecture.md) |
| Coverage | 实际检查到的范围；与缺口一起决定结论强度 | [能力矩阵](acceptance/STATUS.md) |
| Gap | 未能检查或缺少证据的部分，报告中显式列出 | [能力矩阵](acceptance/STATUS.md) |
| `incomplete` | 结果状态：已有发现可用，但缺必要证据，不能当作完整结论 | [设计理念](design.md) |

## 修复与门禁

| 术语 | 定义 | 权威出处 |
|---|---|---|
| `safe-local` | 规则能力标记：只允许修改当前文件、可撤销的确定性修复 | [设计理念](design.md) |
| `fixPlan` | 修复计划：目标文件、原文 hash、替换内容与预期效果 | [CLI](user/cli.md) |
| 整改验证 | 修复后自动复跑，判断目标发现消失、新增发现或源码已变化 | [本版回归](acceptance/0.2.5.md) |
| ReleaseGuard | release 构建门禁：检查依赖、产物、行为与体积证据 | [Debug Kit](user/debug-kit-har.md) |

## 验收与证据

| 术语 | 定义 | 权威出处 |
|---|---|---|
| 能力矩阵 | 15 项能力的逻辑、宿主、设备与独立评测状态 | [能力矩阵](acceptance/STATUS.md) |
| 双 80 / 双 90 | 独立评测门禁：发现与定位两组指标分别达到 80% / 90% | [验收出口](acceptance/README.md) |
| 冻结套件 | 评测前固定、之后不再调整的样本与协议 | [验收出口](acceptance/README.md) |
| 人工真值 | 非实现作者逐例标注的正确答案 | [验收出口](acceptance/README.md) |
| 独立复核 | 由非实现作者完成、带签署与逐例记录的复核 | [独立复核](independent-review/README.md) |

## HarmonyOS 术语

| 术语 | 定义 |
|---|---|
| HAP | HarmonyOS 应用包 |
| HAR | 静态共享包，可被应用依赖 |
| ohpm | HarmonyOS 包管理器 |
| Product | 由 `entry` 与依赖链上的 HAR 组成的可运行产品 |
| H7 | 项目内置的 HarmonyOS 7 设计基线规则集，用于设计审阅 |
| DevEco CLI | 华为官方命令行工具，供构建、设备与文档能力调用 |
