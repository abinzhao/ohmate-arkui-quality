# QualLens 质镜

面向 HarmonyOS ArkUI 开发者的本地优先质量工具链，提供 **DevEco Studio 工作台、命令行和应用内 Debug Kit HAR** 三个可独立使用的产物。当前版本 **0.1.0**，静态扫描、故障事实分析和知识检索无需配置模型。

[用户文档](docs/user/README.md) · [设计原则](docs/design.md) · [架构说明](docs/architecture.md) · [快速开始](docs/quickstart.md) · [English](README.en.md)

## 能力

| 能力 | 当前范围 |
|---|---|
| ArkTS / ArkUI 检查 | 使用真实 ETS AST、SDK 声明和工程上下文；5 个维度、35 条规则，提供问题位置、依据和人工处置建议 |
| 组件文档与示例 | 生成 HTML、Markdown、JSON 和多页静态站，公共组件示例经真实编译验证 |
| 故障分析 | 提取 JS、Native、Freeze 日志事实，关联规则和源码；证据不足时明确返回不完整，不编造结论 |
| 深度分析 | SourceMap 还原、Freeze 等待链、FD 存量与申请热点、Heap 聚类/版本比较、hitrace 帧耗时 |
| 质量治理 | 变更影响、测试、隐私、包体、依赖、无障碍、资源生命周期和功耗八类只读分析 |
| 离线知识 | 内置去重资料与 141 条故障规则，支持来源检索、按行读取和正文哈希校验 |
| Debug Kit | 应用内查看环境与开关、Mock 规则、网络、日志、存储、ArkWeb、组件树、性能和内存 |
| 统一任务合同 | IDE、CLI 与诊断共用 `TaskSpec` 与 `TaskReport`，统一执行状态、覆盖、发现、证据与缺口 |

静态风险、Heap 增长、帧耗时和 Native 栈候选不能独立证明业务根因。自动修改只覆盖确定性规则的 `safe-local` Quick Fix，不提供跨文件修复、语义 Diff 或状态管理迁移。

## 设计理念

- **本地优先**：扫描、规则匹配、故障事实提取和知识检索默认在本机完成；不内置遥测，不默认上传源码或日志，AI 为可选能力。
- **证据优先**：报告区分现场事实、规则候选、资料引用和模型意见；缺少解析器、SDK、构建身份或现场证据时返回 `incomplete`，不把“未发现问题”写成“没有问题”。
- **确定性优先**：静态规则、日志事实和治理结果由确定性代码产生；模型只能在已有候选和证据内选择、解释和建议，不能补造事实或自行批准副作用操作。
- **统一任务合同**：任务输入记录范围、来源、配置和源码身份，报告固定输出状态、覆盖、发现、证据、复验与缺口，同一份结果可被 IDE、CLI 和外部 Agent 消费。
- **有界资源**：扫描、日志、Heap、Trace、知识读取和模型上下文都有大小、数量、时间或输出上限；超限时截断并标记不完整。
- **最小修改**：默认只给诊断和人工处置建议；`safe-local` 修复只改当前文件，先预览、可撤销、改后自动重跑检查，源码变化时拒绝。
- **非目标**：不做 UI 生成、跨文件自动修复、状态管理迁移，也不把静态风险或构造数据写成业务根因或独立评测结论。

## 安装

发行目录包含三个产物，可使用 `shasum -a 256 -c SHA256SUMS` 校验：

| 文件 | 用途 |
|---|---|
| `quallens-deveco-plugin-0.1.0.zip` | DevEco Studio 插件 |
| `quallens-cli-0.1.0.tgz` | 命令行工具 |
| `quallens-debug-kit-0.1.0.har` | 最低 API20 的应用内调试 HAR |

### DevEco Studio 插件

在 DevEco Studio 中打开 **Settings → Plugins → Install Plugin from Disk**，选择插件 ZIP 后重启，打开 HarmonyOS 工程与 **QualLens** 工作台。插件适配 **DevEco 261.\***；在 **设置 → 工具 → 诊断依赖 → 配置诊断环境** 检查依赖，缺少 Node 时可使用原生引导器安装。

### 命令行

需要 **Node.js 22+**，在安装包所在目录执行：

```sh
npm install --global --ignore-scripts ./quallens-cli-0.1.0.tgz
quallens --version
quallens --help
quallens environment check
```

安装包已包含完整运行资源，不需要检出源码，也不依赖在线下载其他包。当前通过本地 TGZ 分发，尚未发布到公共 npm 仓库。

### Debug Kit HAR

在消费工程中引入 HAR 并在调试构建中初始化即可打开面板；生产构建通过构建期排除移除 Kit。详细接入步骤见 [Debug Kit 接入指南](docs/user/debug-kit-har.md)。

扫描、构建和设备相关能力需要本机安装 DevEco CLI、HarmonyOS SDK，并准备设备或模拟器。缺少依赖时 QualLens 返回不完整结果，不伪造发现。

## 使用

### IDE 工作台

首页按五个任务组织：

- **检查代码**：检查当前文件、当前产品（`entry` 及依赖链上的 HAR）或本次修改；结果区分检查状态、范围、发现与修复验证，详情包含位置、原因、依据、修改建议与确认方式。
- **分析故障**：导入日志、问题包或采样，报告区分日志事实、可能原因、业务判断与缺失证据；无模型时保留规则候选。
- **组件用法**：搜索并按类型或示例状态筛选，Tag 区分组件和方法；每项可直接预览或复制示例，并查看签名、参数、事件与限制。
- **运行与调试**：查看设备、会话、运行入口、设备日志和 Debug Kit 面板说明；未连接设备时不伪造采集状态。
- **上架审核**：从当前产品入口沿依赖链扫描代码、配置、资源和 HAP，默认排除开发/测试模块；结果区分确定问题、候选、待人工、材料缺口和已通过，每条附工程证据、整改建议、验证方式与官方依据。材料为可选增强项，报告支持搜索、筛选、分批和规则能力查看。详见[上架审核材料指南](docs/user/appgallery.md)。

标题栏可直接进入知识、组件用法、历史报告与设置；附加能力统一放入 DevEco 原生 **选项** 菜单，保留宿主停靠与显示选项。历史报告只读，不恢复审批或进程。设置页统一为 **常规 / 模型 / 工具 / 记忆 / 规则** 五个页签。输入区支持附件、`/` 任务、`@` 工程文件和模型选择。

普通文本使用当前已选择的模型直接对话；不需要 `/ask`。未选择模型时保留草稿并提示配置。固定任务默认保持本地检查，`aiAssist` 仅控制附加 AI 复核；上架审核另需本轮显式勾选。发送在 Runtime 确认接收后清理对应草稿，新输入和未消费的补充保留。

### CLI

```sh
quallens scan --project "/path/to/project"
quallens diagnose --project "/path/to/project"
quallens analyze --kind crash --input "/path/to/faultlog.txt"
quallens docs search "ArkUI 状态管理"
quallens appgallery check --project "/path/to/project"
quallens appgallery rules
```

| 命令组 | 用途 |
|---|---|
| `doctor`、`environment check/install` | 工具诊断与依赖安装 |
| `scan`、`analyze`、`diagnose` | 代码检查、日志分析、无模型统一诊断 |
| `appgallery check/rules/rule` | 本地上架预检、规则来源与人工清单；`--ai` 仅使用活动模型 |
| `fix preview/apply/revert` | 对 `safe-local` 规则预览、应用和撤销修复 |
| `deep sourcemap/freeze/fd/heap/trace` | 内置深度分析 |
| `govern impact/tests/privacy/size/dependencies/accessibility/lifecycle/power` | 八类质量治理 |
| `docs catalog/search/read`、`rules catalog/read` | 资料与故障规则检索 |
| `init`、`sync`、`build`、`device`、`emulator`、`logs` | 工程接入、构建与设备操作 |
| `report summary`、`config`、`memory`、`agent` | 报告投影、配置、工程经验与对话分析 |
| `threads list/prune` | 查看并清理过期临时线程记录（会话保留） |

`--format json` 输出稳定 JSON；退出码 **0** 完成、**1** 失败、**2** 不完整/待批准、**130** 取消。产生副作用或修改工程的命令先展示计划，默认不执行；`--apply` 需要真实终端批准，管道或外部 Agent 不能自动批准。完整命令与参数见 [CLI 使用指南](docs/user/cli.md)。

### Debug Kit

`packages/QualLensDebugKit/entry` 是随仓库提供的示例应用：启用调试后打开面板，可切换环境、查看 `hot`/`next-launch` 开关、启用 Mock 并观察真实请求、日志、存储、ArkWeb、组件树、性能与内存数据。数值缺失显示 `—`，不补造采集事实；重启类开关明确“下次启动生效”。

### 深度分析与质量治理

```sh
quallens deep sourcemap --input diagnostics/crash.log --map diagnostics/sourceMaps.map
quallens deep heap --input diagnostics/current.heapsnapshot --baseline diagnostics/before.heapsnapshot
quallens govern impact --changed entry/src/main/ets/pages/Index.ets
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
- [用户文档](docs/user/README.md)：IDE 插件、CLI、Debug Kit
- [设计原则](docs/design.md)、[架构说明](docs/architecture.md)
- [快速开始](docs/quickstart.md)、[性能与稳定性](docs/performance.md)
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

**支持哪些平台和宿主版本？** IDE 插件适配 DevEco Studio 261.\*；CLI 支持 macOS/Linux（Node 22+），Windows 的进程型命令（构建、同步、设备、日志）当前明确阻断。API20 设备运行证据仍缺，最低 API 承诺以验收报告为准。

**双 80% 和 HarmonyOS 6.0+ 的 90% 通过了吗？** 自建冻结集已通过双 80%/双 90% 门禁（ArkUI 27/27、Crash 14/14、Harmony 13/13），详见[验收报告](QualLens验收报告.md)。该结果依赖自建数据与模型逐例复核，不等同官方要求的非实现作者人工复核。

## 交付时间与当前进度

- **交付时间**：完整范围正式交付日期待重新排期；原 2026-12-15～2026-12-29 窗口只对应旧范围。
- **当前进度**：扩展范围按验收出口估算 95%；当前插件 ZIP `16723cf3…` 的 `pnpm check`、`test-all` 24/24、Kotlin/验证 Java 编译、宿主工具页、流式 4/4、protocol 2.1 拒绝旧客户端、presentation EN/ZH 各 405/405 和个人 DevEco 无模型对话已通过；真实 DeepSeek、GlobalLord 实扫与 CLI 覆盖统计修复仍是前序包证据。API20/Windows/DevEco 262+/2 h soak 未验证。官方验收尚未完成，不把估算写成验收通过。
- **进度描述**：0.1.0 本地开发基线于 2026-11-07 完成。2026-11-09 扩充 141 条故障规则与 49 项上架审核目录、IDE 第五任务和默认 AI 对话、CLI 四类导出及可选 Hvigor 预检；七项 Debug Kit 改造的早期设备证据保持原包身份。后续完成唯一工程的旧状态更名迁移，保留原 11 条开发曝光；修复验证页 DOM Storage、未知请求耗时和超大 RSS 上限。最终三件套 ZIP `5bd4aec5…` / HAR `a53ffcf1…` / CLI `dcf555fd…` 构建、24 个源码回归入口、发行回归 5/5、中英文上架/对话宿主关键路径通过；2026-11-10 补齐个人插件正常重启、安装字节与加载日志、五任务首页、审核命令/结果、无模型草稿保护，以及 `/` 候选显示/筛选、方向键/Enter/Esc 和 `@` 文件绑定。最终签名 HAP `25dbf02c…` 的 API26 Web 存储脱敏、DOM、资源/控制台转发、扩展持久恢复及内存缺失显示通过；该 HAP 消费构建的 HAR 与最终发行 HAR 归档 hash 不同，分别登记。论坛公开再分发由项目负责人确认官方同意，已移除许可阻断项并保留来源/版权说明。仍缺 API20 运行、可归因功耗、FD 申请栈、rawheap/Profiler 与 8MiB 因果预算、独立复核、服务卡片真机渲染、完整布局/字体、当前真机错误日志正文及实际提审材料。这些缺口不解除“待交付”结论，详见验收报告。

  2026-11-10 上架检测改为按实际代码、配置和材料触发，输出符合/不符合及候选/缺失三类；具体人工场景与未触发维度也遵循定向判定。报告新增分类搜索、分批展开与内联整改详情，并修复生成结果时自动滚离摘要的问题。上架专项 33/33、全量 24 个回归入口、原生布局与资源校验通过；当前优化 ZIP `03f065aa…` 的 EN/ZH 隔离宿主关键路径与四类导出通过，错误日志均为 0。本轮未重绑旧个人安装和设备证据，未对外发布。

  2026-11-10 后续交互优化 ZIP `74d80298…` 增加组件/方法筛选、类型 Tag 与逐项预览/复制，统一宿主选项菜单，优化预检表单、结果和对话排版，修复知识首条读取及 Markdown 展示。AI 复核增加限长证据线索，并修复 JSON 脱敏破坏转义的问题；成功发送清理旧输入提示。预检 36/36、传输 6/6、Runtime 24/24、流式模型 19 项通过（1 项远端用例跳过），原生源码布局和最终包 EN/ZH UI 专项通过，两轮 ERROR/SEVERE/FATAL 日志均为 0。中间包原生预览编译成功后停在前端加载并超时；最终包的 Previewer 渲染、个人安装、远端模型及完整宿主矩阵未验，未对外发布。

  2026-11-10 记忆与规则优化 ZIP `05f21746…` 增加问题/显式文件匹配、经验溯源去重、候选选择与预算，普通对话共用开发规则；重构记忆页、统一模型表单与对话气泡，修复模态保存/连接测试回调互相等待和词内下划线解析。记忆17/17、候选10/10、Runtime24/24、全量24个本地入口、原生布局和配置兼容通过；当前ZIP的EN/ZH关键路径及宿主流式4/4通过，三轮错误日志为0，63份证据文件绑定当前包。旧候选缓存不可验证，保留原件并停止采用；未验证远端模型、个人安装、API20设备与Previewer渲染，现有协议/图片输入限制和整体交付缺口保持。

  2026-11-10 后续插件 ZIP `991b9638…` 清空并禁用旧 scope 候选，revision 18 → 19，更名前的11条曝光原件保留，当前活动台账56个开发曝光hash不进入独立评测；模型管理统一支持 Local、DeepSeek、OpenAI Chat Completions 与 Anthropic Messages，配置最大输出 token，修复远端工具别名与续接、OpenAI temperature 和 Anthropic 参数校验。Previewer 等待宿主工具窗可用后激活。全量24个本地入口、Provider 12/12、模型流式20/20通过；真实 DeepSeek 最小流式938 ms、两轮工具续接3268 ms，个人安装 JAR 身份一致，连接测试281 ms，知识首条与表单滚动通过。个人 Previewer 的 EagerLabRows 显示五条数据，boundedValue 实际点击调用后输出 `1`，当前启动错误日志为0。当前包 EN/ZH 完整宿主各13项、流式交互4/4通过，三轮错误日志为0，组件画面经实际截图复核。验证新增空白内容帧检查，3/3样本通过；早期 ENOSPC、截图超时和空白帧轮不计通过。完整复验记录见工作区《OHMate-远端模型个人安装与Previewer验证-20261110.md》。OpenAI/Anthropic 真实服务、多模态、签名 thinking、API20设备与整体验收仍缺证据，未对外发布。

  2026-11-10 走查修复：线程账本分离会话与临时线程额度并回收最旧临时线程；CLI 结构化输出只脱敏凭据并保留来源 URL 与工程路径；文档生成超时提升至 600 秒并展示失败原因；CI 区分门禁失败与不完整；上架 AI 未配置模型按不完整退出；设置保存失败回滚显示值；首页增加诊断入口；流式 UI 合并刷新；项目树仅在校验版本变化时计算哈希。`pnpm check`、24 个本地回归入口、Kotlin 重编译与原生布局检查通过；宿主交互、真实模型、API20 与 Windows 未复验。

  2026-11-10 第二轮走查修复：运行页查询真实设备；上架规则目录与内置规则入口可读；Bridge stderr 失败原因、设置内联依赖检查、Quick Fix 验证边界、非 TTY 计划返回、`threads list/prune` 与首页首次使用提示。`pnpm check`、24 个本地入口、`cli.mjs` 18/18、Kotlin 编译与原生布局检查通过；Windows、API20、DevEco 262+ 与宿主真实交互未复验。

  2026-11-10 第三轮：新增 `docs generate`、Bridge 强杀任务可取消、结果失效原因细分；`build:dist` 生成三件套。打包 ZIP 在隔离 DevEco 的宿主 UI 与流式交互通过，真实 DeepSeek 模型 992 ms 返回并观察到 usage。首次宿主运行在后台对话时序检查失败，原样重跑通过，保留抖动风险；Windows、API20、DevEco 262+ 与 2 小时 soak 仍未验证。

  2026-11-10 第四轮：定位“后台对话恢复”抖动来自验证谓词在 EDT 内嵌套 `ui()` 的自我等待，改为直接读取任务与输入区组件状态并保留显式等待条件；当前 ZIP `1529f6dc…` / HAR `f86ba5a0…` / CLI `f8731cff…` 的宿主工具页（EN）与流式 4/4 重跑通过，DeepSeek 真实调用 1343 ms。个人 DevEco 26.0.0.821 安装 JAR `af91cbb4…` 与 ZIP 内 JAR 一致；GlobalLord 真实工程 Core 就绪、五任务可见、`.quallens/agent/threads` 生成 `external-*` 与两个 `ide-tool-*`。发行 CLI 扫描该工程 207 个模块内 ETS、45 条发现、1.16 s；因 200 路径输出上限标记 `incomplete` 且 `coverageSummary` 回算为 200/200（N-01）。个人 IDE 日志复现 `QualLensQuickFixAction` 缺少 intention 描述资源的 SEVERE（N-02）。两项未在本包修复，个人 IDE 内整工程 UI 扫描、API20/Windows/DevEco 262+/2 h soak 仍未验证。

  2026-11-10 第五轮：修复 N-01/N-02 并重出 ZIP `5f3710cb…` / HAR `7d82f9a4…` / CLI `65816fb1…`。`quality.projectScan` 的 scope 输出上限 200 → 500，报告先于截断生成并保留真实 `coverageSummary`；501 文件夹具显示 500 路径、覆盖 501/501，GlobalLord 实扫 207 文件完成（exit 0、45 发现、2.4 s）。新增 `intentionDescriptions/QualLensQuickFixAction/description.html`；隔离宿主执行 SearchEverywhere 后日志无 `Intention Description Dir URL is null`、SEVERE 为 0，`host-tools` 与流式 4/4 PASS。`pnpm check`、`test-all` 24/24、`cli.mjs` 19/19、`check:evidence`、`check:repo` 通过；个人安装 JAR `3fd68273…` 与 ZIP 内 JAR 一致，需重启宿主加载。API20/Windows/DevEco 262+/2 h soak 及个人 IDE 整工程 UI 扫描仍未验证。

  2026-11-10 对话与 UI 收敛：当前三件套 ZIP `16723cf3…` / HAR `edbab10a…` / CLI `84748155…`。无模型发送改为发送前校验，不创建失败任务；Agent 页移除通用标题/页签/操作条，系统错误改为单条通知，用户气泡按内容收缩，新增流式跟随、回到最新、截断提示和上下文折叠。IDE 请求改用独立 `ide-turn-*` 临时线程并纳入回收，修复共享 `ide` artifacts 达上限后阻断对话。Debug Kit 关键交互统一 44vp；修复 260px/150% 下设置·记忆页学习摘要高度少算导致的裁切。最终包 `pnpm check`、`test-all` 24/24、Kotlin/验证 Java 编译、host tools、stream 4/4、protocol 2.1 拒绝旧客户端、presentation EN/ZH 各 405/405 通过；个人 DevEco 重启加载最终 ZIP 后，无模型错误、选择模型直达、返回草稿保留和状态栏 Core-only 已用 Computer Use 验证。
