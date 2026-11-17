# QualLens 文档索引

按你的目的选入口；不确定时从[快速开始](quickstart.md)开始。

## 第一次接触

| 文档 | 内容 |
|---|---|
| [README](../README.md) | 产品定位、三个产物、快速开始与能力概览 |
| [为什么选择 QualLens](why-quallens.md) | 与 IDE 内置检查、通用 CI 工具的分工与边界 |
| [快速开始](quickstart.md) | 10 分钟评审路径，含无设备验证与环境边界 |
| [事实快照](_generated/facts.md) | 版本、检查维度、规则、治理与知识量的单一来源 |
| [设计理念](design.md) | 要解决的问题、六条设计原则、关键取舍与非目标 |

## 使用指南

| 文档 | 读者 | 内容 |
|---|---|---|
| [用户文档总览](user/README.md) | 最终用户 | 产物选择、安装前准备、发行文件校验 |
| [IDE 插件](user/ide-plugin.md) | DevEco 用户 | 安装、首页七任务、检查、故障、设计、设置与限制 |
| [CLI](user/cli.md) | 终端与 CI 用户 | 环境、命令组、审批、配置、故障排查 |
| [Debug Kit HAR](user/debug-kit-har.md) | HarmonyOS 应用开发者 | 接入、初始化、生产排除与面板能力 |
| [DSH 插件](user/dsh-plugin.md) | DeepSeek Harness 用户 | 工具、技能、结果卡片与侧栏面板 |
| [上架审核材料](user/appgallery.md) | 准备提审的团队 | 材料清单、规则来源与人工核验边界 |
| [Windows 兼容矩阵](user/windows-compatibility.md) | Windows 用户与维护者 | 已接入路径、验证状态与缺口 |
| [故障排查](troubleshooting.md) | 所有用户 | 按现象路由到各产品指南的恢复步骤 |
| [常见问题](faq.md) | 所有用户 | 能力、结果语义、数据与平台的常见疑问 |
| [错误码目录](errors.md) | 所有用户 | 常见错误码、下一步动作与退出码 |
| [兼容性矩阵](compatibility.md) | 规划与评审 | 宿主、工具链、操作系统与设备的支持状态 |
| [术语表](glossary.md) | 所有读者 | 任务合同、结果状态、验收与 HarmonyOS 术语 |

## 架构与实现

| 文档 | 内容 |
|---|---|
| [架构说明](architecture.md) | 目录、模块职责、依赖方向、任务数据流、扩展点与验证分层 |
| [DevEco CLI 能力接入](deveco-cli-integration.md) | 官方命令变化、已接入能力与融合边界 |
| [Skill 能力融合](design/skill-fusion.md) | 精选 HarmonyOS skill 到检查、采集与诊断的映射 |
| [chat-demo 融合建议](analysis/chat-demo-fusion.md) | 外部开源聊天应用的源码观察与可借鉴能力 |

## 验收与证据

| 文档 | 内容 |
|---|---|
| [当前验收出口](acceptance/README.md) | 两个 P0 出口、命令、真实工程观察与复核记录 |
| [能力矩阵](acceptance/STATUS.md) | 每项能力的逻辑、宿主、设备与独立评测状态 |
| [课题 4 标准与证据](acceptance/TOPIC-4.md) | 五条验收标准、复算命令与独立真值边界 |
| [验收修改闭环](acceptance/P3.md) | 脚本、回归、真实编译、发行验证与尚缺的独立/运行证据 |
| [Git、CI 与故障库交付](acceptance/P4.md) | 当前回归、发行身份、8条新增规则和剩余证据 |
| [SDK 可选 CI](ci.md) | AtomGit/GitHub配置、可选SDK、跳过记录与发行物身份门禁 |
| [P1 实施与验收](acceptance/P1.md) | 本轮 P1 范围与证据 |
| [P2 实施与验收](acceptance/P2.md) | 增量扫描、整改验证与收益评测 |
| [验收报告](internals/acceptance-report.md) | 完整验收记录与历史结论 |
| [证据索引](evidence/README.md) | 仓库内外证据、截图与边界 |
| [独立复核](independent-review/README.md) · [状态](independent-review/STATUS.md) | 冻结套件、复核记录与准入状态 |

## 合规与发行

| 文档 | 内容 |
|---|---|
| [隐私政策](../PRIVACY.md) | 本地数据、模型调用与用户权利 |
| [数据处理声明](legal/DATA-PROCESSING.md) | 处理活动、角色、跨境与保留 |
| [模型许可](legal/MODEL-LICENSE.md) | 模型不打包、调用边界与许可责任 |
| [第三方许可](../THIRD_PARTY_NOTICES.md) | 依赖、知识语料、重型工具与待确认项 |
| [发行说明](legal/RELEASE-NOTES.md) | 发行物、变更与已知限制 |
| [变更记录](../CHANGELOG.md) | 逐版本变更明细 |
| [安全策略](../SECURITY.md) | 支持范围、报告方式与安全边界 |

## 产品与规划

| 文档 | 内容 |
|---|---|
| [路线图](roadmap.md) | 方向、进行中事项与明确不做的范围 |
| [产品设计](internals/product-design.md) | 产品目标、本期边界与主路径 |
| [技术方案](internals/technical-design.md) | 实现约束与模块设计 |
| [里程碑计划](internals/milestones.md) | 阶段、出口与交付安排 |
| [缺陷分析与优化方案](internals/defect-analysis-20261110.md) | 历史缺陷清单与优化建议 |

## 参与贡献

| 文档 | 内容 |
|---|---|
| [贡献指南](../CONTRIBUTING.md) | 开发环境、本地验证、提交要求与 DCO 签名 |
| [行为规范](../CODE_OF_CONDUCT.md) | 社区行为准则 |
| [AGENTS.md](../AGENTS.md) | 仓库开发约束与实现边界 |

## 维护约定

- `_generated/facts.md` 由 `pnpm docs:facts` 生成，不手工编辑；`pnpm check` 会校验它是否过期。
- 面向用户的操作说明放在 `user/`，架构与实现说明放在本目录，内部评审材料放在 `acceptance/` 与 `evidence/`。
- 新增文档后同步更新本索引，并运行 `pnpm check` 验证链接。
