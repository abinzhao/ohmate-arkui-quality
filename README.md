# QualLens 质镜

![version](https://img.shields.io/static/v1?label=version&message=0.8.2-rc.3&color=2f6feb)
![license](https://img.shields.io/badge/license-Apache--2.0-2f6feb)
![platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey)
![node](https://img.shields.io/badge/node-%E2%89%A5%2022-3c873a)

面向 HarmonyOS ArkUI 开发者的本地优先质量工具链。它把「发现问题、找到位置、核对证据、安排验证」放进同一条链路，覆盖写代码、构建和应用内调试三个阶段。

交付四个可独立使用的产物：**DevEco Studio 工作台、`quallens` 命令行、应用内 Debug Kit HAR、DeepSeek Harness 插件**。静态扫描、故障事实分析与知识检索**不需要配置模型**。

[用户文档](docs/user/README.md) · [快速开始](docs/quickstart.md) · [设计理念](docs/design.md) · [架构说明](docs/architecture.md) · [English](README.en.md)

当前源码版本为 0.8.2-rc.3。见 [发行说明](docs/releases/0.8.2-rc.3.md)及[验收状态](docs/acceptance/0.8.2-rc.3.md)。

## 它解决什么问题

DevEco Studio 的单点调试能力很强，但质量问题常常横跨多个阶段：写代码时看不出的状态粒度问题、构建期才暴露的包体与依赖风险、联调时复现不了的崩溃、上架前才发现的设计与材料缺口。

QualLens 补的是这三段连续性，而不是替换 IDE：

| 阶段 | 入口 | 你得到什么 |
|---|---|---|
| 开发前 | 工作台检查、CLI `scan`、Hvigor 任务 | 问题位置、规则依据与人工处置建议 |
| 提交与构建 | Hvigor 质量任务、SARIF/JUnit、ReleaseGuard | 可进 CI 的确定性结果与门禁 |
| 应用内 | Debug Kit HAR | 开关、Mock、网络、日志、组件树与性能现场 |

## 四个产物

| 产物 | 适用场景 | 入口 |
|---|---|---|
| IDE 插件 | 在 DevEco Studio 内检查、诊断、查文档、审阅设计与上架预检 | **QualLens** 工具窗口 |
| CLI | 终端、脚本、CI 与外部 Agent | `quallens` |
| Debug Kit HAR | 应用运行时的真实请求、日志与性能观察 | 调试构建内初始化 |
| DSH 插件 | 在 DeepSeek Harness 中调用结构化工具与技能 | 插件页安装 TGZ |

## 安装

已公开的四件套及校验清单见 [AtomGit 发行页](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases)。以下示例使用 0.8.2-rc.3 同版本附件；从源码构建时可在 `dist/quallens-0.8.2-rc.3/` 找到本地文件。安装前校验：

```sh
shasum -a 256 quallens-deveco-plugin-0.8.2-rc.3.zip quallens-cli-0.8.2-rc.3.tgz \
  quallens-debug-kit-0.8.2-rc.3.har quallens-dsh-plugin-0.8.2-rc.3.tgz
```

### IDE 插件

1. 在 DevEco Studio 打开 **Settings → Plugins → Install Plugin from Disk**。
2. 选择 `quallens-deveco-plugin-0.8.2-rc.3.zip`，重启 DevEco Studio。
3. 打开 HarmonyOS 工程，在右侧或底部找到 **QualLens** 工具窗口。

插件市场审核通过并上架后，可在 **Settings → Plugins → Marketplace** 搜索 **QualLens** 安装；若暂时搜索不到，请使用本地 ZIP。详见 [IDE 插件使用指南](docs/user/ide-plugin.md)。

### CLI

```sh
npm install --global --ignore-scripts ./quallens-cli-0.8.2-rc.3.tgz
quallens --version
```

已发布到 npm 时也可执行 `npm install --global --ignore-scripts @quallens/cli`。详见 [CLI 使用指南](docs/user/cli.md)。

### Debug Kit HAR

从预发行版下载候选 HAR，放到消费工程内（如 `entry/libs/`），并在消费模块的 `oh-package.json5` 中声明：

```json5
{
  "dependencies": {
    "@quallens/debug-kit": "file:./libs/quallens-debug-kit-0.8.2-rc.3.har"
  }
}
```

执行 `ohpm install`。Debug Kit 只用于调试构建，初始化代码见 [Debug Kit HAR 接入指南](docs/user/debug-kit-har.md)。

### DeepSeek Harness 插件

在 DSH Desktop 的 **插件 → 添加插件** 中可按包名 `@quallens/dsh-plugin` 安装（npm 版本发布后可用）；也可以直接安装发行 TGZ：

```sh
dsh plugin --profile desktop add ./quallens-dsh-plugin-0.8.2-rc.3.tgz
```

按关键词浏览时，在 **插件 → 发现 → 索引源** 添加 `https://atomgit.com/qq_44924880/ohmate-arkui-quality/raw/master/docs/dsh-market-index.json`。详见 [DSH 插件说明](docs/user/dsh-plugin.md)。

## 快速开始

源码评审可先执行以下无设备验证，环境为 Node.js 22.18+、pnpm 8.15.9；默认 `pnpm test` 的 ETS 检测用例还需要真实 DevEco 解析器和 SDK：

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm check
pnpm test
```

完整回归使用 `pnpm test:all`。其中 ETS/SDK 集成用例需要本机 DevEco 工具链；无 SDK 的 CI 使用 `pnpm run test:all --portable`，明确列出未执行的集成入口。详见[10 分钟评审路径](docs/quickstart.md)与 [SDK 可选 CI](docs/ci.md)。

CLI 安装见[安装](#安装)。安装后在工程目录执行：

```sh
quallens environment check
quallens scan --project "/path/to/harmony-project" --archive
```

IDE 插件、Debug Kit 与 DSH 插件的安装步骤见[安装](#安装)。Debug Kit 只在调试构建中引入并初始化，生产构建通过构建期排除移除。

## 能力

| 能力 | 你能做什么 |
|---|---|
| 代码检查 | 检查当前文件、当前产品或本次修改，覆盖 13 个静态维度（含资源生命周期泄漏线索）；问题带位置、依据与处置建议；`--official` 合并官方 lint/arkts，`--codescanner` 合并官方 CodeScanner，`--compat-target` 追加 API 兼容维度 |
| 符号定位 | 基于官方 `serve mcp` 查询定义、引用、实现、调用链与工作区符号；发现行可直接跳转，工程未就绪时明确标记不完整 |
| 报告归档 | IDE 与 CLI 共读本机报告；`quallens report compare` 显示新增、仍存在和本次未检出的发现 |
| 故障分析 | 导入 faultlog 或问题包，得到日志事实、规则候选与证据缺口；证据不足时明确返回「不完整」 |
| 深度分析 | SourceMap 还原、Freeze 等待链与 EventHandler 任务、FD、Heap 聚类与版本比较、hitrace 帧耗时、Native 内存 PSS/DMA/GPU 分布与版本对比 |
| 组件/方法文档 | 生成 HTML、Markdown、JSON 与多页静态站，公共示例经真实编译验证 |
| 设计审阅与 UI 设计 | `/design-preview` 审阅现有工程；`/design` 生成多设备、多页面 HTML 预览与说明文档 |
| 功能验证 | 用自然语言测试计划在真机或模拟器执行步骤，区分通过、未通过、工具不支持与证据不足；`--network`/`--location` 先设置环境并在结束后恢复 |
| 官方检测服务 | 透传 DevEco Testing（内存泄漏、稳定性、性能、UX、上架预检），返回任务号与报告目录；退出码 0 不当作通过 |
| 设备环境 | 浅色/深色一次抓齐、抓图前重置应用、弱网场景、模拟定位、模拟器创建与显示器枚举 |
| 上架预检 | 沿依赖链扫描代码、配置、资源与 HAP，区分确定问题、候选、待人工与材料缺口 |
| 发布素材 | 真机或模拟器抓图后生成设备海报，输出 SVG/HTML/PNG、规格校验与上传清单 |
| 质量治理 | 14 类只读治理：变更影响、测试、隐私、包体、依赖、无障碍、生命周期、功耗、发布配置、多设备、应用配置、状态迁移、架构分层与 Web 安全 |
| 应用内调试 | Debug Kit 面板：开关、Mock、网络与日志、同 Trace 互查、崩溃前轨迹及问题包 |
| 给 Agent 用 | CLI 输出稳定 JSON；IDE、CLI 与诊断共用 `TaskSpec` / `TaskReport`；`quallens serve mcp` 以只读 MCP 服务接入 Claude Code、Cursor、Codex 等 Agent |

## 工作方式

- **本地优先**：扫描、规则匹配、故障事实提取与知识检索默认在本机完成，不内置遥测，不默认上传源码或日志。
- **证据优先**：报告区分现场事实、规则候选、资料引用与模型意见；缺证据时返回 `incomplete`，不把「没发现问题」写成「没有问题」。
- **确定性优先**：静态规则、日志事实与治理结果由确定性代码产生；模型只能在已有候选与证据内解释和建议。
- **统一任务合同**：同一份结果可被 IDE、CLI、Hvigor 与外部 Agent 消费。
- **有界资源**：扫描、日志、Heap、Trace、知识读取与模型上下文都有上限，超限标记不完整。
- **最小修改**：默认只给诊断与人工建议；`safe-local` 修复只改当前文件，可预览、可撤销，改后自动复跑。

静态风险、Heap 增长与帧耗时不能单独证明业务根因。自动修改只覆盖确定性规则的 `safe-local` Quick Fix，不提供跨文件修复、语义 Diff 或状态管理迁移。

## 环境要求

| 项目 | 要求 |
|---|---|
| IDE 插件 | DevEco Studio 261.\* |
| CLI | Node.js 22+；macOS、Linux、Windows（Windows 逻辑查验通过，实机待补） |
| Debug Kit | HarmonyOS 6.0.0（API20）及以上，推荐 API26 工具链；[本版验收范围](docs/acceptance/0.8.2-rc.3.md) |
| 设备能力 | 设备或模拟器；缺少依赖时返回不完整结果，不伪造发现 |
| 模型 | 可选；扫描、检索与故障事实分析不需要模型 |

## 文档

| 文档 | 内容 |
|---|---|
| [文档索引](docs/README.md) | 全部文档的入口 |
| [为什么选择 QualLens](docs/why-quallens.md) · [常见问题](docs/faq.md) | 定位对比与常见疑问 |
| [用户文档](docs/user/README.md) | IDE 插件、CLI、Debug Kit、DSH 插件、上架材料与 Windows 兼容 |
| [故障排查](docs/troubleshooting.md) | 按现象路由到环境、扫描、审批与构建问题 |
| [快速开始](docs/quickstart.md) | 10 分钟评审路径，含无设备验证 |
| [事实快照](docs/_generated/facts.md) | 版本、维度、规则、治理与知识量的单一来源 |
| [兼容性矩阵](docs/compatibility.md) · [术语表](docs/glossary.md) | 支持范围与统一术语 |
| [设计理念](docs/design.md) · [架构说明](docs/architecture.md) | 取舍、边界、模块职责与数据流 |
| [能力矩阵](docs/acceptance/STATUS.md) | 每项能力的逻辑、宿主、设备与独立评测状态 |
| [路线图](docs/roadmap.md) | 方向、进行中事项与明确不做的范围 |
| [发行说明](docs/legal/RELEASE-NOTES.md) · [变更记录](CHANGELOG.md) | 版本内容与变更 |
| [性能与稳定性](docs/performance.md) | 基准协议与实测结果 |

## 课题 4 验收对照

QualLens 长期保留四项核心功能：ArkUI 性能风险静态扫描、组件文档与示例生成、应用内测试开关中心、崩溃信息抓取与 AI 根因分析。HarmonyOS 6.0.0+ 是共用兼容底线。设计审阅、上架预检、工程治理和其他能力也持续维护与改进；版本安排见 [路线图](docs/roadmap.md)，长期约束见 [项目规则](AGENTS.md#长期产品核心官方课题-4)。

| 标准 | 核对入口 |
|---|---|
| 质量问题发现率 ≥80% | [独立复核状态](docs/independent-review/STATUS.md)、[本版验收](docs/acceptance/0.8.2-rc.3.md) |
| 组件/方法文档与示例无编译问题 | [当前示例编译证据](docs/acceptance/TOPIC-4.md) |
| 测试开关与 demo | [Debug Kit 与设备业务验证](docs/user/debug-kit-har.md) |
| 故障模式 ≥50 条、根因正确率 ≥80% | [本版故障证据](docs/acceptance/0.8.2-rc.3.md)、[规则复算](docs/acceptance/TOPIC-4.md) |
| HarmonyOS 6.0.0+ | [API20/API26 运行记录](docs/acceptance/0.8.2-rc.3.md)、[兼容性](docs/compatibility.md) |

证据身份和验证范围见[验收标准与证据](docs/acceptance/TOPIC-4.md)。

## 参与

提交缺陷或建议请通过 [Issues](https://atomgit.com/qq_44924880/ohmate-arkui-quality/issues) 选择「缺陷报告」或「功能建议」模板；空白 Issue 已关闭，模板要求填写版本、出问题入口、复现步骤与脱敏证据。提交缺陷请附最小复现；新增规则请附正反例、适用版本与证据不足场景。详见 [CONTRIBUTING.md](CONTRIBUTING.md)、[AGENTS.md](AGENTS.md) 与[行为规范](CODE_OF_CONDUCT.md)。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告；隐私与数据处理见 [PRIVACY.md](PRIVACY.md) 与[数据处理声明](docs/legal/DATA-PROCESSING.md)。

## 许可

[Apache-2.0](LICENSE)。第三方依赖、知识语料与重型工具的许可边界见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
