# QualLens 0.2.8 代理第三方验收报告

验收日期：2026-12-02（Asia/Shanghai）
产品版本：0.2.8
产品源码身份：`d95bf08811b6994a073674e3f2ccbda83f08562dfbbb53048fe42b215dc4562b`（1450 份文件）
验收执行：TraeCode 以非实现者视角执行；不是项目规则要求的“非作者真人签署”。

## 身份与边界

- 本次验收按第三方试用方式执行：只读扫描两个真实工程、在 API20/API26 模拟器操作 Debug Kit、在隔离 DevEco 中导入真实问题包并完成完整工具流、使用 DeepSeek Flash 做显式模型链路。
- 智能体模拟复核记录见 `build/agent-simulation-review/20261202/`，签署标签为“阿斌（智能体模拟）”，`independent=false`、`officialEligible=false`、`reviewMode=developer-self-review`。这不是官方独立真人验收，不能用于替换非作者签署。
- 现有官方独立复核记录绑定旧源码，当前源码已变化；官方 `independent-real-project` 仍为 failed。
- 未读取、记录或输出模型密钥；模型凭据仅由验收脚本从 `.local-model-key` 安全读取。

## 已修复问题

| 问题 | 修复 |
|---|---|
| 文档重生成未删除旧 `QualLens_*.ets` | `QualLensProjectService` 在 docs 生成前清理受管示例，保留用户文件；失败作为缺证 |
| 文档预览拒绝替换同内容受管示例 | `ComponentPreview` 只对 `QualLens_*.ets` 允许内容替换，用户文件仍拒绝覆盖 |
| `docs.mjs --project` 依赖内置夹具 | 外部工程模式跳过 `VersionedContract` 内置夹具，只跑真实提取与实编 |
| ShiHe 默认文档根不匹配 | 默认 `docsRoots` 增加 `component`；ShiHe 无需额外配置即可实编 |
| `password` 目录被误判为凭据 | `sourcePath` 改为按文件名而非任意路径段判断敏感词；新增回归用例 |
| hmCommunityApp 大文件扫描缺口 | 该文件实为 8 KB；修复路径误判后扫描 `completed`、223 条发现、无缺证 |
| API26 旧实例覆盖路径 | `QualLensApi26Capture` 安装当前 HAP 后开关中心 19/19 通过 |
| 知识库窗口不在主面板导致演示矩阵失败 | `HostPresentationCheck` 识别无模态知识窗口；405 组矩阵通过 |
| 宿主完整工具流被文档断言阻断 | 修复后 `pnpm test:host --live-host` 全量通过 |
| 宿主证据未绑定当前产物 | 重绑插件 ZIP、HAR、CLI 哈希与六项证据；`check:evidence:strict` 通过 |
| 历史 v026 证据缺失 | 仍标记“未验证”；已由当前 P4 证据覆盖 0.2.8 出口，不改写历史 |

## 环境

| 项 | 值 |
|---|---|
| DevEco Studio | `/Applications/DevEco-Studio.app`，隔离宿主按脚本启动 |
| DevEco CLI | 1.3.12 |
| Node | v22.22.0 |
| API20 模拟器 | `QualLensApi20Current`，HarmonyOS 6.0.0(20) |
| API26 模拟器 | `QualLensApi26Capture` / `Pura 90 Pro Max 262`，HarmonyOS 7.0.0(26) |
| 真实工程 1 | `/Users/bytedance/Documents/my-demo/HM/hmCommunityApp/Application`，target API24 / compatible API23 |
| 真实工程 2 | `/Users/bytedance/Documents/my-demo/HM/ShiHe`，target/compatible API26 |
| 模型 | DeepSeek Flash，探测成功并观察到用量 |

ShiHe 工作区存在验收前已有的未提交修改，本次只读扫描与临时副本编译，未改动原工程源码。

## 最终结果

| 项目 | 结果 | 证据 |
|---|---|---|
| `pnpm check` | 通过 | 命令回执 |
| `pnpm test:all` | 46/46 入口通过；703 项中 696 通过、7 条件跳过、0 失败 | `build/p4-evidence-028/full-node.log` |
| `pnpm run test:all --portable` | 33/33 入口通过；13 个 SDK 入口跳过 | `build/p4-evidence-028/portable-node.log` |
| 唯一工程文档实编 | 28 个示例通过，2 个明确不支持，0 失败/未验证 | `build/p4-evidence-028/unique-docs/` |
| hmCommunityApp 文档实编 | 109/109 公共组件有示例；171 通过，93 不支持，0 失败/未验证 | `build/p4-evidence-028/real-docs/` |
| ShiHe 文档实编 | 28 通过、6 不支持、0 失败；外部工程夹具用例跳过 | `build/acceptance-20261202/logs/shihe-docs.log` |
| hmCommunityApp 扫描 | completed；223 条（38 高 / 45 中 / 140 低），无缺证 | `build/p4-evidence-028/real-projects/` |
| ShiHe 扫描 | completed；125 条（11 中 / 114 低），无缺证 | `build/p4-evidence-028/real-projects/` |
| 设计审阅 | 两工程各 20 条发现 | `build/acceptance-20261202/design/` |
| 治理 | 两工程各 10 项，缺口见证据 | `build/acceptance-20261202/governance/` |
| 上架预检 | hmCommunityApp 11 符合 / 4 候选 / 36 缺失；ShiHe 13 符合 / 2 候选 / 54 缺失 | `build/acceptance-20261202/appgallery/` |
| API20 开关中心 | 19/19 通过 | `build/p4-evidence-028/api20/device-switch.json` |
| API26 开关中心 | 19/19 通过（旧实例与新实例均通过） | `build/p4-evidence-028/api26/device-switch.json` |
| 问题包设备往返 | API26 保存 8.67 KB ZIP 并重新导入，只读回放成功 | 本报告验收记录 |
| 桌面问题包导入 | 1 帧、5 条轨迹、3 个附件、缺证 6 项；无效 ZIP 保留旧报告 | `build/acceptance-20261202/host/host-issue-crash.log` |
| IDE 完整工具流 | 通过：导航、三轮设置/工具/依赖/分析器、治理、历史、文档预览、知识库、菜单 | `build/acceptance-20261202/host/host-tools-fixed2.log` |
| IDE 演示矩阵 | 405 组合通过 | `build/acceptance-20261202/host/host-presentation3.log` |
| Quick Fix 宿主 | 预览、取消、应用、复扫、撤销、旧计划保护通过 | `build/acceptance-20261202/host/host-quickfix.log` |
| 320/920 px 停靠与离线文档 | 通过 | `build/acceptance-20261202/host/host-docked.log` |
| IDE 流式/审批 | 4/4 通过 | `build/acceptance-20261202/host/host-stream-fixed.log` |
| DSH 专项 | 41/41 通过 | `build/acceptance-20261202/host/dsh.log` |
| DevEco 适配器单测 | 通过 | `build/acceptance-20261202/host/ide-unit.log` |
| DeepSeek 全链路 | models、probe、agent、crash、appgallery-ai、design、assets 全部 PASS | `build/acceptance-20261202/live/` |
| 宿主与模型证据 | `host: verified`、`live: verified` | `pnpm check:evidence:strict` |
| `pnpm release:check` | `release: passed`，`matrix: passed` | 命令回执 |
| `pnpm acceptance:gate` | 退出 2：`independent-real-project: failed`、`p0: incomplete` | 命令回执 |

## 智能体模拟复核

- 入口：`node packages/QualLensDebugKit/validation/run.mjs acceptance/acceptance.mjs --self-review --reviewer=abin-agent-simulated`
- 结果：`reviewMode=developer-self-review`、`independent=false`、`officialEligible=false`、`status=passed-self-review`、`double80=true`、`double90=true`
- 记录：`build/agent-simulation-review/20261202/developer-review.json`、`suite.self-review.json`、`self-review-report.json`、`agent-signature.json`
- 边界：该结果使用已冻结的开发自审套件/结果，只能说明模拟复核在套件上通过，不证明当前源码的独立发现率/业务根因正确率，也不满足项目规则要求的人工独立签署。

## 仍不能由代理消除的阻塞

- 官方独立真人复核、真值签署与同输入三组计分；`acceptance:gate` 因此仍退出 2。
- Windows 实机、DevEco 262+ 个人宿主、读屏/物理输入、Release 设备行为回执等运行环境项仍需对应实机证据。
- 历史 v026 证据因本地清理缺失，已标为未验证；不影响当前 0.2.8 P4 证据链。

## 证据索引

- P4 与设备证据：`build/p4-evidence-028/`
- 原始日志、扫描、设计、治理、上架、宿主与模型证据：`build/acceptance-20261202/`
- 智能体模拟复核：`build/agent-simulation-review/20261202/`
- 验收矩阵：`docs/acceptance/STATUS.md`、`docs/acceptance/capabilities.json`
- 发行回执：`docs/acceptance/DISTRIBUTION.json`

## 结论

本轮发现的技术问题已全部修复并回归：完整 Node 回归 46/46、IDE 宿主完整工具流与 405 组演示矩阵、API20/API26 开关中心 19/19、问题包设备与桌面往返、Quick Fix、流式审批、DeepSeek 全链路、宿主与模型证据均通过，`release:check` 通过。

`independent-real-project` 仍为失败，P0 总出口仍不完整；该缺口只能由符合项目规则的非作者真人复核与签署关闭，不能用智能体模拟替代。
