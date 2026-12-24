# QualLens 文档索引

按你的目的选入口；不确定时从[快速开始](quickstart.md)开始。

## 第一次接触

| 文档 | 内容 |
|---|---|
| [README](../README.md) | 产品定位、四个产物、快速开始与能力概览 |
| [为什么选择 QualLens](why-quallens.md) | 与 IDE 内置检查、通用 CI 工具的分工与边界 |
| [快速开始](quickstart.md) | 10 分钟评审路径，含无设备验证与环境边界 |
| [事实快照](_generated/facts.md) | 版本、检查维度、规则、治理与知识量的单一来源 |
| [设计理念](design.md) | 要解决的问题、六条设计原则、关键取舍与非目标 |

## 使用指南

| 文档 | 读者 | 内容 |
|---|---|---|
| [用户文档总览](user/README.md) | 最终用户 | 产物选择、安装前准备、发行文件校验 |
| [IDE 插件](user/ide-plugin.md) | DevEco 用户 | 安装、首页八个任务、检查、故障、设计、设置与限制 |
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
| [DevEco Code/CLI Skill 接入预研](internals/deveco-skill-integration.md) | 命令映射、MCP 只读边界、Skill 草案与未验证项 |
| [PC/Car 与 A2A 预研](internals/multidevice-a2a-preflight.md) | PC 可扩展点、Car 阻塞与 A2A/Skill 生态边界 |

## 验收与证据

| 文档 | 内容 |
|---|---|
| [当前验收出口](acceptance/README.md) | 两个 P0 出口、命令、真实工程观察与复核记录 |
| [0.8.2-rc.3 候选验证记录](acceptance/0.8.2-rc.3.md) | 正式版功能基线的构建和验证范围 |
| [0.8.2-rc.3 候选发行说明](releases/0.8.2-rc.3.md) | RC2 之后的改动 |
| [0.8.5-rc.2 候选验收](acceptance/0.8.5-rc.2.md) | 当前改动、验证结果和预发行边界 |
| [0.8.5-rc.2 发行说明](releases/0.8.5-rc.2.md) | 当前候选的产品变更 |
| [0.8.2 正式发行准备记录](acceptance/0.8.2.md) | 上一版本准备记录 |
| [0.8.2 发行说明](releases/0.8.2.md) | 上一版本的产品变更 |
| [0.8.2-rc.2 验收记录](acceptance/0.8.2-rc.2.md) | 已封存候选的验证范围 |
| [0.7.1 验收记录](acceptance/0.7.1.md) | 上一版验证范围与证据边界 |
| [0.7.0 验收记录](acceptance/0.7.0.md) | 上一版候选的验证范围 |
| [0.6.0 验收记录](acceptance/0.6.0.md) | 历史发行证据 |
| [能力矩阵](acceptance/STATUS.md) | 每项能力的逻辑、宿主、设备与独立评测状态 |
| [课题 4 标准与证据](acceptance/TOPIC-4.md) | 五条验收标准、复算命令与独立真值边界 |
| [通用回归与 API26 SDK 回归](ci.md) | AtomGit/GitHub 作业分线、跳过记录与发行物身份门禁 |
| [验收报告](internals/acceptance-report.md) | 本版评审入口与边界 |
| [DevEco 261 启动与回归证据](internals/iteration-0.8.0-startup-261.json) | 启动原始样本、宿主回归与证据边界 |
| [独立复核](independent-review/README.md) · [状态](independent-review/STATUS.md) | 冻结套件、复核记录与准入状态 |

## 合规与发行

| 文档 | 内容 |
|---|---|
| [隐私政策](../PRIVACY.md) | 本地数据、模型调用与用户权利 |
| [数据处理声明](legal/DATA-PROCESSING.md) | 处理活动、角色、跨境与保留 |
| [模型许可](legal/MODEL-LICENSE.md) | 模型不打包、调用边界与许可责任 |
| [第三方许可](../THIRD_PARTY_NOTICES.md) | 依赖、知识语料、重型工具与待确认项 |
| [发行说明](legal/RELEASE-NOTES.md) | 发行物、变更与已知限制 |
| [变更记录](../CHANGELOG.md) | 本版变更明细 |
| [安全策略](../SECURITY.md) | 支持范围、报告方式与安全边界 |

## 产品与规划

| 文档 | 内容 |
|---|---|
| [路线图](roadmap.md) | 方向、进行中事项与明确不做的范围 |
| [0.8.2 迭代对账](internals/iteration-0.8.2.md) | 审查 35 项逐条状态、正式发行必需项和验收顺序 |
| [0.8.0 迭代合同](internals/iteration-0.8.0.md) · [M0 基线](internals/iteration-0.8.0-m0-baseline.md) | 新旧宿主兼容矩阵、48 项需求、性能门禁与实施基线 |
| [0.6.0 迭代方案](internals/iteration-0.6.0.md) | 0.6.0 的可信收口、工作台体验修复、验收结果与后续边界 |
| [产品设计](internals/product-design.md) | 产品目标、本期边界与主路径 |
| [技术方案](internals/technical-design.md) | 实现约束与模块设计 |
| [里程碑计划](internals/milestones.md) | 阶段、出口与交付安排 |

## 参与贡献

| 文档 | 内容 |
|---|---|
| [贡献指南](../CONTRIBUTING.md) | 开发环境、本地验证、提交要求与 DCO 签名 |
| [行为规范](../CODE_OF_CONDUCT.md) | 社区行为准则 |
| [AGENTS.md](../AGENTS.md) | 仓库开发约束与实现边界 |

## 维护约定

- `_generated/facts.md` 由 `pnpm docs:facts` 生成，不手工编辑；`pnpm check` 会校验它是否过期。
- 面向用户的操作说明放在 `user/`，架构与实现说明放在本目录，内部评审与迭代报告放在 `acceptance/` 与 `internals/`。
- 原始验收样本、日志、截图、采样包与临时脚本不随仓库保留；正式文档只记录脱敏结论、验证命令与摘要。确需保留的复算入口清单和少量门禁输入按要求登记在 `internals/`。
- 新增文档后同步更新本索引，并运行 `pnpm check` 验证链接。
