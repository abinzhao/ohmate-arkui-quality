# QualLens 质镜

面向 HarmonyOS ArkUI 开发者的本地优先质量工具链，提供 **DevEco Studio 工作台、命令行和应用内 Debug Kit HAR** 三个默认可独立使用的产物，以及可选的 **DeepSeek Harness 插件**。当前版本 **0.2.0**，静态扫描、故障事实分析和知识检索无需配置模型。

[用户文档](docs/user/README.md) · [设计原则](docs/design.md) · [架构说明](docs/architecture.md) · [快速开始](docs/quickstart.md) · [English](README.en.md)

## 能力

| 能力 | 当前范围 |
|---|---|
| ArkTS / ArkUI 检查 | 使用真实 ETS AST、SDK 声明和工程上下文；覆盖 ArkTS 契约、结构/状态/属性/性能、并发与废弃 API 等维度，提供问题位置、依据和人工处置建议 |
| 组件/方法文档与示例 | 生成 HTML、Markdown、JSON 和多页静态站，公共组件示例经真实编译验证 |
| 设计审阅 | 从真实工程读取页面、组件、主题和资源，输出配色、Token、页面与设计发现报告 |
| UI 设计 | 通过 `/design` 对话输入需求，支持多设备、单页/整套页面，生成可预览、可导出 HTML/Markdown 说明文档的 HarmonyOS 风格 UI |
| 故障分析 | 提取 JS、Native、Freeze 日志事实，关联规则和源码；证据不足时明确返回不完整，不编造结论 |
| 深度分析 | SourceMap 还原、Freeze 等待链、FD 存量与申请热点、Heap 聚类/版本比较、hitrace 帧耗时 |
| 质量治理 | 变更影响、测试、隐私、包体、依赖、无障碍、资源生命周期、功耗、发布混淆配置、多设备适配、应用配置、状态管理迁移、架构分层和 Web 安全十四类只读分析 |
| 离线知识 | 内置去重资料与 144 条故障规则，支持来源检索、按行读取和正文哈希校验 |
| 发布素材 | 直接在真机或模拟器上抓图，再结合品牌文案生成 AppGallery 宣传海报，输出 SVG/HTML/PNG、规格校验和 manifest |
| Debug Kit | 应用内查看环境与开关、Mock 规则、网络、日志、存储、ArkWeb、组件树、性能、内存和设计证据 |
| 统一任务合同 | IDE、CLI 与诊断共用 `TaskSpec` 与 `TaskReport`，统一执行状态、覆盖、发现、证据与缺口 |

静态风险、Heap 增长、帧耗时和 Native 栈候选不能独立证明业务根因。自动修改只覆盖确定性规则的 `safe-local` Quick Fix，不提供跨文件修复、语义 Diff 或状态管理迁移。

## 设计理念

- **本地优先**：扫描、规则匹配、故障事实提取和知识检索默认在本机完成；不内置遥测，不默认上传源码或日志，AI 为可选能力。
- **证据优先**：报告区分现场事实、规则候选、资料引用和模型意见；缺少解析器、SDK、构建身份或现场证据时返回 `incomplete`，不把“未发现问题”写成“没有问题”。
- **确定性优先**：静态规则、日志事实和治理结果由确定性代码产生；模型只能在已有候选和证据内选择、解释和建议，不能补造事实或自行批准副作用操作。
- **统一任务合同**：任务输入记录范围、来源、配置和源码身份，报告固定输出状态、覆盖、发现、证据、复验与缺口，同一份结果可被 IDE、CLI 和外部 Agent 消费。
- **有界资源**：扫描、日志、Heap、Trace、知识读取和模型上下文都有大小、数量、时间或输出上限；超限时截断并标记不完整。
- **最小修改**：默认只给诊断和人工处置建议；`safe-local` 修复只改当前文件，先预览、可撤销、改后自动重跑检查，源码变化时拒绝。
- **非目标**：不做跨文件自动修复、状态管理迁移，也不把静态风险、设计预览、海报预览或构造数据写成真机验收、审核通过或业务根因。

## 安装

默认发行目录包含三个产物，可使用 `shasum -a 256 -c SHA256SUMS` 校验；DSH 插件 TGZ 为单独的可选产物：

| 文件 | 用途 |
|---|---|
| `quallens-deveco-plugin-0.2.0.zip` | DevEco Studio 插件 |
| `quallens-cli-0.2.0.tgz` | 命令行工具 |
| `quallens-debug-kit-0.2.0.har` | 最低 API20 的应用内调试 HAR |

### DevEco Studio 插件

在 DevEco Studio 中打开 **Settings → Plugins → Install Plugin from Disk**，选择插件 ZIP 后重启，打开 HarmonyOS 工程与 **QualLens** 工作台。插件适配 **DevEco 261.\***；在首页 **配置诊断环境** 检查依赖，缺少 Node 时可使用原生引导器安装，缺少 DevEco CLI 时可一键安装官方 npm 最新版。

### 命令行

需要 **Node.js 22+**，在安装包所在目录执行：

```sh
npm install --global --ignore-scripts ./quallens-cli-0.2.0.tgz
quallens --version
quallens --help
quallens environment check
```

安装包已包含 QualLens 自身运行资源，不需要检出源码。DevEco CLI 是外部依赖：依赖它的命令会自动检测，`quallens doctor` 可查看当前与最新版本，缺失时提示安装官方 npm 最新版；当前通过本地 TGZ 分发，尚未发布到公共 npm 仓库。

### DeepSeek Harness 插件（可选）

构建 `pnpm build:dsh` 后，可在 DSH Desktop 插件页安装 `dist/dsh/quallens-dsh-plugin-0.2.0.tgz`。插件提供 `quallens_status`、`quallens_scan`、`quallens_diagnose`、`quallens_govern`、`quallens_deep`、`quallens_query`、`quallens_design_review`、`quallens_ui_design`、`quallens_appgallery`、`quallens_assets`、`quallens_device`、`quallens_heavy`、`quallens_check` 与 `quallens-harmonyos` 技能。设备启停与日志/崩溃采集需要 DSH 审批并在真实 PTY 中执行；源码写入仍由 QualLens CLI 的 TTY 审批把关。浏览器端为每个工具提供结果卡片，并注册右侧栏 `QualLens` 面板（概览/UI 设计/设计/素材/设备/上架），面板按钮只把指令交给当前会话模型；卡片与面板文案跟随 DSH 语言在中英之间即时切换。详见 [DSH 插件说明](docs/user/dsh-plugin.md)。

### Debug Kit HAR

在消费工程中引入 HAR 并在调试构建中初始化即可打开面板；生产构建通过构建期排除移除 Kit。详细接入步骤见 [Debug Kit 接入指南](docs/user/debug-kit-har.md)。

设备、日志、本机文档和示例编译等能力需要 DevEco CLI；构建与同步还需要 HarmonyOS SDK、hvigor 和 ohpm，设备能力还需要设备或模拟器。缺少依赖时 QualLens 返回不完整结果，不伪造发现；DevEco CLI 缺失时首页会提示安装最新版。

## 使用

### IDE 工作台

首页按七个任务组织：

- **检查代码**：检查当前文件、当前产品（`entry` 及依赖链上的 HAR）或本次修改；结果区分检查状态、范围、发现与修复验证，详情包含位置、原因、依据、修改建议与确认方式。
- **分析故障**：导入日志、问题包或采样，报告区分日志事实、可能原因、业务判断与缺失证据；无模型时保留规则候选。
- **组件/方法文档**：搜索并按类型或示例状态筛选，Tag 区分组件和方法；目录与详情同页，每项可直接预览或复制示例，并可打开完整站点。
- **运行与调试**：查看设备、会话、运行入口、设备日志和 Debug Kit 面板说明；未连接设备时不伪造采集状态。
- **设计审阅**：使用 `/design-preview` 读取当前产品，按 H7 设计基线检查配色/主题、对比度、排版、热区、无障碍、本地化、响应式、安全区、弹窗、列表和状态覆盖；同类问题自动聚合，输出优先整改、规则覆盖矩阵和运行验证清单，不生成设计板或 ArkTS 提案。
- **UI 设计**：使用 `/design` 进入设计模式，选择配色、主题、风格、多选设备和页面范围（自动/单页/整套）；输入为空时自动填入需求模板，也可直接描述应用让 Agent 规划页面。生成结果包含多设备/多页面 HTML 预览、说明文档 HTML 与 Markdown，可弹窗预览并导出。
- **上架审核**：从当前产品入口沿依赖链扫描代码、配置、资源和 HAP，默认排除开发/测试模块；结果区分确定问题、候选、待人工、材料缺口和已通过，每条附工程证据、整改建议、验证方式与官方依据。材料为可选增强项，报告支持搜索、筛选、分批和规则能力查看。详见[上架审核材料指南](docs/user/appgallery.md)。审核结果可直接进入“发布素材”生成海报。

标题栏可直接进入知识、组件/方法文档、历史报告与设置；附加能力统一放入 DevEco 原生 **选项** 菜单，保留宿主停靠与显示选项。历史报告只读，不恢复审批或进程。设置页统一为 **常规 / 模型 / 记忆 / 规则** 四个页签；记忆页包含跨工程个人风格与项目团队法则/项目知识，默认开启并支持静默提取与撤销；运行环境诊断从首页 **配置诊断环境** 进入。输入区支持附件、`/` 任务、`@` 工程文件和模型选择。

普通文本使用当前已选择的模型直接对话；不需要 `/ask`。未选择模型时保留草稿并提示配置。固定任务默认保持本地检查，`aiAssist` 仅控制附加 AI 复核；上架审核另需本轮显式勾选。发送在 Runtime 确认接收后清理对应草稿，新输入和未消费的补充保留。

### CLI

```sh
quallens project --project "/path/to/project"
quallens scan --project "/path/to/project"
quallens scan --project "/path/to/project" --cache          # 复用未变文件的增量结果
quallens scan --project "/path/to/project" --batch 1000     # 大工程分批补扫并合并计数与缺口
quallens diagnose --project "/path/to/project"
quallens analyze --kind crash --input "/path/to/faultlog.txt"
quallens crash collect --device emulator-5554 --bundle com.example.app
quallens test run --module entry --type local --coverage true --apply
quallens docs search "ArkUI 状态管理"
quallens appgallery check --project "/path/to/project"
quallens appgallery rules
quallens design preview --project "/path/to/project" --output design-review
quallens assets poster --project "/path/to/project" \
  --shots shots/01.png,shots/02.png,shots/03.png --theme both --output assets
```

| 命令组 | 用途 |
|---|---|
| `doctor`、`project`、`environment check/install` | 工具诊断、工程上下文与依赖安装 |
| `check`、`check compat` | 官方 DevEco Code Linter/ArkTS 诊断与 API 兼容性代码定位 |
| `scan`、`analyze`、`diagnose`、`crash collect` | 代码检查（`--cache` 增量复用、`--batch` 分批补扫）、日志分析、无模型统一诊断（`--compact` 有界输出）、设备 faultlog/hilog 采集 |
| `appgallery check/rules/rule` | 本地上架预检、规则来源与人工清单；`--ai` 仅使用活动模型 |
| `design preview` | UI、主题、配色、组件与无障碍设计审阅报告；不需要模型 |
| `assets poster/validate` | 设备宣传海报（手机/平板/电脑）、规格与布局校验、manifest 与上传清单；PNG 支持 Chrome/Edge、sips、rsvg-convert |
| `fix preview/apply/revert/verify` | 对 `safe-local` 规则预览、应用、撤销与复跑整改验证（绑定源码/计划 hash，报告目标发现消失与新增发现） |
| `test run` | 执行 Local/Instrument Test，解析结果与覆盖率并生成 `quallens.tests/1`；需 `--apply` 与真实 TTY |
| `deep sourcemap/freeze/fd/heap/trace` | 内置深度分析 |
| `govern impact/tests/privacy/size/dependencies/accessibility/lifecycle/power/release-config/multidevice/app-config/migration/architecture/web-security` | 十四类质量治理 |
| `docs catalog/search/read`、`rules catalog/read` | 资料与故障规则检索 |
| `init`、`sync`、`build`、`device`、`emulator`、`logs` | 工程接入、构建与设备操作 |
| `report summary`、`config`、`memory`、`agent` | 报告投影、配置、工程经验与对话分析 |
| `threads list/prune` | 查看并清理过期临时线程记录（会话保留） |

`--format json` 输出稳定 JSON；退出码 **0** 完成、**1** 失败、**2** 不完整/待批准、**130** 取消。产生副作用或修改工程的命令先展示计划，默认不执行；`--apply` 需要真实终端批准，管道或外部 Agent 不能自动批准。完整命令与参数见 [CLI 使用指南](docs/user/cli.md)。

### Debug Kit

`packages/QualLensDebugKit/entry` 是随仓库提供的示例应用：启用调试后打开面板，可切换环境、查看 `hot`/`next-launch` 开关、启用 Mock 并观察真实请求、日志、存储、ArkWeb、组件树、性能、内存和设计证据。数值缺失显示 `—`，不补造采集事实；重启类开关明确“下次启动生效”。

### 深度分析与质量治理

```sh
quallens deep sourcemap --input diagnostics/crash.log --map diagnostics/sourceMaps.map
quallens deep heap --input diagnostics/current.heapsnapshot --baseline diagnostics/before.heapsnapshot
quallens govern impact --changed entry/src/main/ets/pages/Index.ets
quallens govern release-config
quallens govern multidevice
quallens govern app-config
quallens govern migration
quallens govern architecture
quallens govern web-security
quallens govern dependencies
```

输入使用工程相对路径，文件只读；支持基线比较与采集条件核对。缺少映射、基线或证据时保留缺口，不用空结果证明“没有问题”。详见 [CLI 使用指南](docs/user/cli.md)。

### 模型与外部 Agent

没有模型时，扫描、诊断、知识检索和深度分析均可用。需要对话分析或模型辅助解释时，可配置本地或远端模型：

```json
{
  "models": [{
    "id": "local-native",
    "name": "本地原生工具",
    "provider": {
      "type": "local",
      "endpoint": "http://127.0.0.1:11434/v1",
      "model": "qwen3",
      "reasoning": "low",
      "capabilities": { "tools": true, "reasoning": true, "contextTokens": 32768 }
    }
  }]
}
```

外部 Agent 可通过终端调用 `quallens`，读取磁盘源码并消费 JSON 输出；CLI 无法读取 IDE 未保存的草稿。模型凭据不进入配置、报告或日志。

## 配置与数据

| 配置 | 用途 |
|---|---|
| `DEVECO_HOME` | DevEco 宿主目录（macOS 指向 `Contents`） |
| `DEVECO_CLI_STUDIO_PATH` / `DEVECO_CLI_CLT_PATH` | 显式 Studio / CLT 路径 |
| `QUALLENS_NODE` / `QUALLENS_DEVECO_CLI` | 显式可执行文件 |
| `QUALLENS_ARKTS_PARSER` / `DEVECO_SDK_HOME` | ETS 解析器与 SDK |
| `DEEPSEEK_API_KEY` | 可选模型凭据，仅在调用时读取 |
| `QUALLENS_AI_DEFAULT` | 显式设为 `on`/`off` 覆盖默认模型策略 |

工程配置与报告保存在工程内 `.quallens/` 目录（`agent/`、`runs/`、`analysis/`、`reports/`）。默认不收集遥测，不上传源码、日志或设备标识；使用远端模型时，脱敏后的上下文会发送到所选服务。隐私与数据处理细节见 [PRIVACY.md](PRIVACY.md) 和 [数据处理声明](docs/legal/DATA-PROCESSING.md)。

## 文档

- [文档索引](docs/README.md)
- [用户文档](docs/user/README.md)：IDE 插件、CLI、Debug Kit、DSH 插件
- [设计原则](docs/design.md)、[架构说明](docs/architecture.md)
- [快速开始](docs/quickstart.md)、[性能与稳定性](docs/performance.md)
- [当前验收出口与能力矩阵](docs/acceptance/README.md)
- [验收报告](QualLens验收报告.md)、[变更记录](CHANGELOG.md)
- [第三方声明](THIRD_PARTY_NOTICES.md)

## 贡献

提交缺陷请附最小复现；新增规则请附正反例、适用版本和证据不足场景；修改共享契约时同步所有调用方。不要提交凭据、签名、真实日志、设备标识或构建缓存。详见 [CONTRIBUTING.md](CONTRIBUTING.md)、[AGENTS.md](AGENTS.md) 和[行为规范](CODE_OF_CONDUCT.md)。

## FAQ

**没有模型能用吗？** 可以运行确定性扫描、知识检索、深度分析和工具检测；对话编排与模型解释需要配置模型。

**为何有结果仍显示“不完整”？** 已有发现可继续查看，但缺少必要范围、构建身份或现场证据。按缺失项补充后重新分析，不应把“不完整”理解为“没有问题”。

**重启后历史能继续执行吗？** 归档只供阅读和导出；审批、进程和当前源码检查状态不会恢复，需要重新发起任务。

**SourceMap 还原了行号，为何仍未核对？** 映射能计算位置，不代表它来自故障构建；同版本号也可能对应不同构建，需要匹配的归档清单和文件身份。

**申请热点、强引用链能证明泄漏吗？** 不能单独证明。还需要相同场景下的增长、释放时机和持有路径证据。

**外部 Agent 如何接入？** QualLens 以 CLI 形式提供能力；外部 Agent 在终端调用 `quallens`，读取磁盘源码，无法读取 IDE 未保存的草稿。

**“数据不离端”适用于所有模式吗？** 无模型和本地模型模式在本机处理；显式选择 DeepSeek 等远端配置时，脱敏上下文会发送至所选服务。

**为什么 release 构建被阻断？** 查看 ReleaseGuard 列出的依赖、产物、行为或体积证据缺口；构建出 HAP 不表示生产检查全部通过，不能关闭 Kit 排除检查绕过阻断。

**本期会自动修改业务源码吗？** 只对 `safe-local` 确定性规则提供受控 Quick Fix：预览、编辑当前文件、可撤销并自动重跑；跨文件修复、语义 Diff 和自动提交不提供。

**支持 HarmonyOS 6.0.0 吗？** 产品面向 HarmonyOS 6.0.0（API20）及以上，Debug Kit 最低 API20、目标 API26；当前真机与模拟器均为 API26，API20 运行证据仍缺，不据此宣称 API20 已验收。

**支持哪些平台和宿主版本？** IDE 插件适配 DevEco Studio 261.\*；CLI 支持 macOS/Linux，Windows 代码路径已接入（PATHEXT、`taskkill` 进程树、Node ZIP、Studio 路径），但尚无 Windows 实机证据，详见 [Windows 兼容矩阵](docs/user/windows-compatibility.md)。API20 设备运行证据仍缺，最低 API 承诺以验收报告为准。

**双 80% 和 HarmonyOS 6.0+ 的 90% 通过了吗？** 自建冻结集已通过双 80%/双 90% 门禁（ArkUI 27/27、Crash 14/14、Harmony 13/13），详见[验收报告](QualLens验收报告.md)。该结果依赖自建数据与模型逐例复核，不等同官方要求的非实现作者人工复核。

## 交付时间与当前进度

- **交付时间**：完整范围正式交付日期待重新排期；原 2026-12-15～2026-12-29 窗口只对应旧范围。
- **当前进度**：核心能力已实现并进入验证收口阶段；当前进度改按[能力矩阵](docs/acceptance/STATUS.md)的逻辑、宿主、设备与独立评测出口展示，不再用未校准的百分比替代验收。设计审阅、UI 设计 HTML 渲染、对话工具和 CLI 回归已通过；新增 UI 设计的真实宿主、弹窗预览与设备体验仍需完成专项验证。官方独立验收尚未完成，不把估算写成验收通过。
- **进度描述**：以下为功能概览，当前验收以[能力矩阵](docs/acceptance/STATUS.md)为准。三个真实工程703份源码的先行观察已完成，独立人工真值、真实故障日志及签署仍缺，P0总出口未通过。本轮六项P1已完成专项验收，见[P1验收报告](docs/acceptance/P1.md)。

| 能力 | 预期交付 | 当前实现与边界 |
|---|---|---|
| 检查代码 | 当前产品 `entry` 与依赖链 HAR，兼容官方 `products/features/common`；排除 fixture、validation、测试和生成示例 | 共享范围解析器已接入 IDE/CLI/Hvigor；Hvigor 实测 `entry + debugkit`，72 个文件、50 条产品代码发现，fixture/validation/生成示例为 0；独立复核和真实用户工程覆盖仍待补 |
| 分析故障 | 日志事实、规则候选、可选 AI 根因、八字段复现报告与故障知识库 | 144 条故障规则；自建 Crash 集 Top1 14/14；无模型仍可用规则分析；外部人工复核、真实日志覆盖仍待补 |
| 组件/方法文档与示例 | 公共组件/方法文档、示例生成、真实编译与离线站点 | HTML/Markdown/JSON/站点同源；28 个安全示例真实编译 0 失败，2 个非公共项 unsupported；用户工程覆盖仍待扩大 |
| 设计审阅 | UI、主题、配色、Token、页面组件与设计发现报告 | 从当前产品入口读取页面、组件与资源；输出 HTML/Markdown/JSON；真机、读屏、对比度和 ATS 仍需独立验收 |
| UI 设计 | 对话式需求模板、配色/主题/风格、多设备、单页/整套页面、HTML 预览与 HTML/Markdown 说明文档 | 项目内置 HarmonyOS 设计系统驱动固定渲染器；模型只输出结构化规格；不替代真机验收 |
| 发布素材 | 设备宣传海报系列、规格与布局校验、SVG/HTML/PNG、manifest 与上传清单 | 一页一张、每设备 3–10 页、深浅独立计数、双机错位构图、品牌色自动提取；当前主机已验证 macOS 浏览器栅格化；不自动上传或发布 |
| 运行与调试 | 设备、应用、进程、日志、环境/Mock/网络/性能/问题包闭环 | API26 Debug Kit 开关中心 17/17；API20 运行、物理输入和完整设备矩阵仍未验证 |
| IDE/CLI/Hvigor | 工作台、CLI、CI 门禁复用同一分析合同 | IDE 七任务、逐文件导出/差异/进度/取消、设置页 4 Tab（常规/模型/记忆/规则）、对话/知识库响应式布局、CLI 设计审阅与素材、Hvigor 质量扫描和完整构建已通过；隔离宿主 presentation EN/ZH 各 405 组布局已通过，Windows 真机、DevEco 262+、2 小时 soak 未验证 |
| DSH 插件（可选） | `status/scan/diagnose/govern/deep/query/design_review/appgallery/assets/device/heavy/check` + Skill + 结果卡片 + 右侧栏面板，内置 CLI runtime，独立 TGZ | 包构建、CLI JSON 投影与 PTY 审批协议通过；DSH Desktop 0.2.2-rc.2 实机已验证面板渲染、卡片渲染、中英切换与面板按钮经模型调用 `quallens_scan`/`quallens_design_review`；真实设备授权、素材生成与上架预检的面板路径仍待人工验收 |
| 验收与交付 | 可复核证据、独立指标和正式材料 | `pnpm check`、`test:all` 38/38、原生验证、隔离宿主设计和 UI 设计流程、开启门禁的 Hvigor 构建通过；官方独立复核、API20 运行、真机功耗/FD/rawheap、服务卡片、无障碍及实际提审材料仍缺 |
