# QualLens 质镜

面向 HarmonyOS 开发者的本地质量工具，提供 **DevEco Studio 工作台、命令行、Agent 接入和应用内 Debug Kit**。当前版本 **0.1.0**，扫描、故障事实分析和资料检索无需配置模型。

维护、验证、FAQ 与贡献说明在本页；面向最终用户的三个产物操作文档见 [用户文档](docs/user/README.md)（IDE 插件 / CLI / Debug Kit HAR）。需求见 [产品设计](QualLens产品设计.md)，实现设计见 [技术方案](QualLens技术方案.md)，代码结构见 [架构说明](docs/architecture.md)，设计理念见 [设计原则](docs/design.md)，评审快速路径见 [快速开始](docs/quickstart.md)，性能与稳定性见 [性能验证](docs/performance.md)，英文概览见 [README.en.md](README.en.md)，阶段目标见 [里程碑计划](QualLens里程碑计划.md)，验证结果见 [验收报告](QualLens验收报告.md)。

## 快速导航

[文档索引](docs/README.md) · [用户文档](docs/user/README.md) · [架构](docs/architecture.md) · [设计原则](docs/design.md) · [快速开始](docs/quickstart.md) · [性能](docs/performance.md) · [English](README.en.md) · [能力](#能力) · [统一任务合同](#统一任务合同) · [安装](#安装) · [使用](#使用) · [配置与数据](#配置与数据) · [开发与验证](#开发与验证) · [FAQ](#faq)

## 能力

| 能力 | 当前范围 |
|---|---|
| ArkTS / ArkUI 检查 | 使用真实 ETS AST、SDK 声明和工程上下文；工程扫描识别服务卡片 form 扩展与元服务 bundleType；提供 Inspection、位置、依据和人工处置建议 |
| 组件文档 | 生成 HTML、Markdown、JSON 和可验证示例，支持 DevEco Previewer |
| 故障分析 | 提取 JS、Native、Freeze 日志事实，关联规则和源码；证据不足明确返回不完整 |
| 重型分析 | Heap 聚类/版本比较、Rawheap 转换、Native 栈候选、SO BuildID 核对及地址符号化 |
| 内置深度分析 | SourceMap还原、Freeze同步等待链、FD存量/申请热点、Heap强引用链、hitrace帧耗时；Core/CLI共用实现 |
| 质量治理 | 变更关联、测试结构与覆盖导入、权限关系、实际HAP归因、依赖清单、体验矩阵、资源配对及后台活动；证据不足逐项标明 |
| 离线知识 | 内置 5,901 份去重资料，支持来源检索、按行读取和正文哈希校验 |
| 工具与 Agent | 工具发现、构建、日志、审批、取消、历史、可选记忆与改进候选 |
| Debug Kit | 应用内性能、网络、日志、数据与 Heap 采集；首页三组十模块，显示真实采集状态与模块计数；Hvigor 管理接入、恢复及生产排除 |
| 统一任务合同 | `TaskSpec` 记录输入、范围、来源与执行策略；`TaskReport` 统一执行状态、覆盖、发现、证据、复验与缺口；IDE、CLI 与诊断共用 |

CAP-01～07 与功耗后台治理属于本期必需范围，实现与验收进展见验收报告。静态风险、Heap增长、帧耗时和Native栈候选不能独立证明业务根因。本期只提供一条受控`safe-local` Quick Fix 闭环，不做跨文件自动修复、语义Diff或状态管理迁移。

### 官方合作能力与产物

| 官方能力 | 主要入口 | 产物与当前状态 |
|---|---|---|
| ArkUI 性能风险静态扫描 | 工作台扫描、`quallens scan`、Hvigor 质量任务 | 5 个扫描维度、35 条静态风险规则；对确定性规则提供`fixPlan`安全的 Quick Fix 闭环；冻结集 27/27、精确率 90% |
| 组件文档与示例 | 工作台组件文档、`quallensDocs`、`quallensVerifyExamples` | 公共组件 100% 示例；多页静态站 `site/` 与 `components.html/md/json` 同源；示例 28 通过/0 失败/2 unsupported |
| 应用内调试开关中心 | Debug Kit 面板与示例应用 | 双环境、`hot/restart/next-launch` 开关、成功/空/错误/超时 Mock、Mock 面板内新增/覆盖/删除、正常/慢速/断网条件、stale、状态历史与确认回放、恢复默认；设备脚本验证开关中心主路径与 `next-launch`，`restart` 由真机“重建调试运行时”入口验证；Mock 编辑/网络条件/状态回放由模型回归覆盖，面板交互待真机复验 |
| 崩溃抓取与 AI 根因 | Debug Kit 自动采集；工作台/CLI Crash | 八字段复现报告、问题包、规则首选与默认 DeepSeek；冻结集 Top1 14/14 |
| 故障模式知识 | `quallensFaultRules`、`quallens rules catalog/read` | 141 条（54 直接机制、29 信号分类、35 静态风险、23 人工定位），含官方复现步骤/影响范围字段，JSON/Markdown 同源 |

官方验收标准逐项状态见 [验收报告](QualLens验收报告.md#官方验收标准逐项状态)；未取得合格冻结集或 API20 运行证据时保持未验收。

## 统一任务合同

IDE 工作台、CLI、统一诊断和 Crash 分析共用同一份任务输入与报告投影，定义在 [`packages/contracts/src/task.ts`](packages/contracts/src/task.ts)。

- **TaskSpec**：记录任务类型、输入角色与来源、工程/模块/文件范围、配置与源码身份、模型策略和输出上限。只登记身份和哈希，不复制原始日志正文或本机绝对路径；审批票据仍由 Runtime 单独管理。
- **TaskReport**：固定输出执行状态、实际覆盖、`coverageSummary`、发现、证据、复验状态、缺口和产物。`verification` 默认 `not-run`，完成不等于复验通过。
- **QualityRun**：保留既有顶层字段，新增可选 `spec`、`specHash` 和 `report`；协议版本为 `1.1`，旧 `1.x` 读取方忽略新字段即可继续工作。
- **消费方式**：CLI 的 JSON 输出在来源为 `QualityRun` 时提供顶层 `task/spec/specHash/report/coverage/findings/verified`；聚合诊断提供 `task/report/coverage/findings`。Agent 直接读取同一 `QualityRun`；原生工作台使用同一报告展示执行、覆盖、发现与复验。
- **边界**：只有实际运行产生的报告才能进入合同；未执行任务、缺失证据或截断输出必须保留为缺口，不得补造完成或复验结论。

## 安装

### DevEco Studio 插件

使用 DevEco 的 **Settings → Plugins → Install Plugin from Disk** 选择发行文件 `quallens-deveco-plugin-0.1.0.zip`，重启 IDE，打开 HarmonyOS 工程与 **QualLens** 工作台。

插件适配 **DevEco 261.\***。在 **设置 → 工具 → 配置诊断环境** 检查依赖；缺少 Node 时可使用原生引导器，后续安装均展示计划并请求批准。质量检查和 Debug Kit 可分别接入：审阅 Diff → 应用 → 同步 → 构建。

### 命令行

先准备 **Node.js 22+**。从发行目录取得 CLI 安装包，在包所在目录执行：

```sh
npm install --global --ignore-scripts ./quallens-cli-0.1.0.tgz
quallens --version
quallens --help
quallens environment check
```

该安装包包含完整运行资源，不需要检出源码，也不依赖 npm 在线下载其他包。当前通过本地 TGZ 分发，尚未发布到公共 npm 仓库。全局 npm 的 bin 目录需在终端 PATH 中。

```sh
quallens docs search "ArkUI 状态管理"
quallens scan --project "/path/to/project"
quallens diagnose --project "/path/to/project"
quallens diagnose --project "/path/to/project" --input "/path/to/faultlog.txt"
quallens diagnose --project "/path/to/project" --artifact trace --artifact-input "diagnostics/app.htrace"
quallens analyze --kind crash --input "/path/to/faultlog.txt"
quallens analyze --kind crash --input "/path/to/faultlog.txt" --no-model
quallens probe --project "/path/to/project"
```

副作用操作默认只展示计划；在自己的交互终端添加 `--apply`，审阅后输入本次批准请求。管道或外部 Agent 不能自动批准。

### 诊断工具链

推荐通过插件工具页或以下命令安装 QualLens 受管依赖：

```sh
quallens environment install --project "/path/to/project" --apply
```

受管版本为 Node **22.22.0**、DevEco CLI / knowledgebase **1.3.5**，依赖归档由[固定清单](packages/toolchain/src/deveco-packages.json)校验。至少预留 2 GiB 空间；安装到 `~/.quallens/toolchains/<平台>/`，失败或取消保留旧版本，不修改全局 npm、PATH、Studio 或 SDK。SDK、签名、设备和模拟器镜像另行准备。

需要在终端独立使用官方 CLI 时，可自行安装当前适配版本：

```sh
npm install --global @deveco/deveco-cli@1.3.5
devecocli --version
devecocli --help
```

官方 CLI 命令为 **`devecocli`**；`deveco` 是 DevEco Code 的命令，两者不混用。QualLens 的受管安装不创建官方 CLI 的全局命令。

### 离线安装与发行文件

最终产品只包含三类：**IDE 插件、CLI、Debug Kit HAR**。接入资源由 IDE 插件在工程接入流程中导出，不再单独发行接入 ZIP；Agent 接入和完整离线包为可选补充，不属于默认三件套。

| 文件 | 用途 |
|---|---|
| `quallens-deveco-plugin-0.1.0.zip` | IDE 插件，Core 仅在 JAR 内保留一份 |
| `quallens-cli-0.1.0.tgz` | npm 本地安装包，提供 `quallens` 命令 |
| `quallens-debug-kit-0.1.0.har` | 最低 API20 的 Debug byteCodeHar |
| `quallens-offline-0.1.0-<平台>.zip` | 可选完整离线包，含 Node 和固定诊断依赖 |
| `SHA256SUMS`、`checksums.json` | 三类发行物、可选包的版本与哈希 |

在发行目录运行 `shasum -a 256 -c SHA256SUMS` 校验文件。完整离线包解压后可直接使用：

```sh
./quallens environment check --project "/path/to/project"
./setup.command --project "/path/to/project"
```

无需预装 Node，安装仍需终端批准。IDE 的“从离线包安装”选择包内 `archives/`。保留整个解包目录；SDK 和业务工程依赖不在该包内。

## 使用

### IDE 工作台

首页按 **检查代码、分析故障、组件用法、运行与调试** 四个任务组织；工程名称与模块/SDK 分两行显示，Core 未启动时就近提供“重新连接”。任务行与最近报告整行可点击，文本区域不会拦截点击。最近报告最多显示三条，使用短标题与一行结果摘要，并可“查看全部”进入历史。深度诊断、质量治理、知识、分析与工具、改进候选从标题栏 **更多** 进入，不再占据首屏。

- **检查代码**：选择当前文件、整个工程或本次修改。变更范围读取未提交的 ArkTS/TS 文件；“检查内容”以只读说明卡展示固定规则与修改影响，只保留一个“开始检查”主操作。结果固定展示检查状态、检查范围、发现数量与修复验证。问题详情包含位置、为什么是问题、依据、怎么改、修改预览与改完怎么确认；操作区按主次分组，技术详情默认收起，并可回到完整报告查看 Evidence 与审批。
- **Quick Fix**：对带`fixPlan`的确定性规则，在源码警告处使用 Alt+Enter 或 Inspection 快速修复，先查看修复前后预览；应用后通过通知“撤销本次修复”恢复，自动重跑检查并在通知中给出“已验证/未通过”和“重新检查”。只修改当前文件，源码已变化会拒绝。
- **分析故障**：导入日志、问题包或采样。报告区分日志事实、可能原因、业务判断、排查摘要与还缺什么；无模型时保留规则候选，不把规则首选写成模型结论。
- **组件用法**：目录展示公开契约、示例状态与编译状态；详情展示签名、参数、事件、示例和限制，DevEco 预览由用户显式触发。
- **运行与调试**：展示设备/会话信息、运行入口、设备日志和应用内调试面板说明。未连接设备时不伪造采集状态。

标题栏的**历史报告**为只读页面，可按标题、状态或摘要搜索；质量报告与工具结果最多保留100份归档，重启后可查看、导出。历史不恢复审批或进程，也不作为当前检查通过的依据。归档写入失败会在历史页提示。

输入区支持附件、`/` 任务、`@` 工程文件和模型选择；分析范围位于输入区上方。设置页未保存草稿离开前会确认，普通页面切换不会取消已启动的工程任务。

**设置**只有一个页面，页签为 **常规 / 模型 / 工具 / 记忆 / 规则**。常规页集中外观、检查偏好、AI 辅助、数据与隐私、关于；不再有独立的“常用设置”或“完整设置”入口。提醒、默认检查范围、AI 辅助（默认关闭）与报告保留保存在工程 `.quallens/agent/ui.json`；自动检查写回共享配置。设置页发起的复核在该页完成并就地确认审批，不切换到对话结果页。

**设置 → 规则**提供规则长度限制（效果优先/精简优先）、全局默认规则（`harmonyos-default.md`，可切换不使用）与工程规则（创建/导入/编辑/复核）。默认规则覆盖 API 兼容、State V2、性能与资源释放、安全隐私、可访问性、验证边界等 HarmonyOS 工程约束。全局与工程规则由 ProjectMemory 合并注入；精简模式限制两段预算。内置资源仍由 BundledCore 在启动时校验。

**设置 → 记忆**除手写工程记忆外，还展示“工程经验”摘要。ProjectMemory 会自动读取工程内的 `AGENTS.md`、`CLAUDE.md`、`GEMINI.md`、`QUALLENS.md`、`.github/copilot-instructions.md`、`.cursorrules` 与 `.trae/rules/*.md`，按 8 份/单份 4 KiB/合计 8 KiB 的上限脱敏注入；完成的检查、治理与故障分析会以最多 100 份、最近 40 份参与聚合的方式记录常见规则与高频文件，保存在 `.quallens/agent/knowledge`。这些内容只用于解释和定位参考，不改变确定性扫描结论、不上传，也不替代人工复核。CLI 可用 `quallens memory learnings` 查看摘要。

### 调试面板示例（Debug Kit）

`packages/QualLensDebugKit/entry` 是随仓库提供的调试面板示例应用：启用调试后打开面板，在“环境与配置”切换“本机服务/断网验证”，查看 `hot`、`next-launch` 开关并启用 Mock；示例应用首页“网络实验”提供真实请求及成功、空、错误、超时场景，配置变化后旧结果标记过期。`demo.limit` 为下次启动生效开关，需要重启应用后观察。生产构建通过构建期排除移除 Kit。

面板首页按“环境与请求 / 运行观察 / 工具与资料”三组展示十个模块；顶部状态卡显示真实采集状态、当前环境、事件/体积、会话/构建/设备，模块行显示真实计数 badge。数值缺失显示 `—`，不补造采集事实；重启类开关只声明“下次启动生效”。模块详情继续使用真实数据与既有操作，设备交互仍需按下方设备脚本验证。

组件用法任务输出 `components.html`、`components.md`、`components.json` 与多页静态站 `site/`；故障规则库通过 Hvigor 任务 `quallensFaultRules` 导出 `.quallens/reports/fault-rules.json` 与 `fault-rules.md`。团队可在工程根 `quallens.fault-rules.json` 追加最多 100 条 `TEAM-*` 人工定位规则。

### CLI 命令

公共参数：`--project <工程绝对路径>`、`--format json|text`；默认当前目录。交互终端默认输出人类可读文本；管道、文件重定向或显式 `--format json` 输出稳定 JSON。

JSON 输出保留原 `schemaVersion/status/code/data/missing`。QualityRun 来源还会增加顶层 `task`、`spec`、`specHash`、`report`、`coverage`、`findings`、`verified`、`summary`；聚合诊断增加 `task`、`report`、`coverage`、`findings`、`verified`、`summary`。其中 `report` 为统一 `TaskReport`，可直接用于跨 IDE/CLI 的报告消费：

```sh
quallens analyze --kind crash --input faultlog.txt --format json \
  | jq '{task,status,coverage,findings:(.findings|length),verified}'
quallens report summary --input run.json
quallens scan --project "/path/to/project" --format text
```

| 命令 | 用途 |
|---|---|
| `doctor`、`environment check/install/download` | 工具诊断、依赖安装与离线归档下载 |
| `scan [--file <相对路径>]`、`analyze --kind crash\|diagnostics\|build` | 代码检查、日志及构建输出分析；Crash 结果包含八字段复现与机制候选 |
| `fix preview\|apply\|revert --file <相对路径>` | 只处理 safe-local fixPlan：预览、应用、撤销；每次重新扫描并核对 contentHash/expectedText，`--apply` 需真实 TTY 批准，备份最多20份 |
| `init [--action apply\|remove\|recover]` | 预览并应用工程接入；`--apply` 需真实 TTY 批准，可选 `--plan-hash` 防止计划漂移 |
| `diagnose` | 无模型统一诊断：工程上下文、静态扫描、资源、依赖，按输入追加变更/崩溃/深度分析 |
| `report summary --input <run.json>` | 读取已有 `QualityRun` 或 `quallens.diagnosis/1`，输出统一报告投影 |
| `docs catalog/search/read`、`rules catalog/read` | 资料与故障规则；资料可用 `--source builtin\|deveco` |
| `sync`、`build` | 同步和构建；`--product`、`--mode debug\|release` 仅影响本次执行 |
| `device list`、`emulator list/start/stop`、`logs` | 已有设备/模拟器与应用限定日志 |
| `agent` | 对话分析；支持 `--events` NDJSON 与终端 steer/cancel |
| `config show/update`、`memory show/learnings/review`、`evolution` | 配置、工程经验摘要、上下文复核及可选改进候选 |
| `runtime check/install/use/remove/recover` | 已解包资源的受管版本、切换与恢复 |
| `scaffold preview` | 工程创建参数预览，尚不执行创建 |
| `deep sourcemap/freeze/fd/heap/trace` | 本地符号、卡死、句柄、内存及帧耗时分析 |
| `govern impact/tests/privacy/size/dependencies/accessibility/lifecycle/power` | 八类工程治理；只读分析与证据导入 |

退出码：**0** 完成、**1** 失败、**2** 不完整/待批准、**130** 取消。`agent --events` 输出 Bridge 2.1 NDJSON。

需要审批的命令先展示动作、对象、请求 ID 与有效期；批准必须输入当次请求 ID，管道或外部 Agent 不能自动批准。`--apply` 只开启真实 TTY 确认，不改变审批绑定。

日志需指定 `--device` 和 `--bundle`；默认最近60秒/200条，上限2000条/256 KiB，follow 最多300秒。文本分析上限32000字节，资料每次读取最多200行。缺失解析器、SDK 或证据时返回不完整；空日志不证明无故障。

### 内置深度分析

先将资料放在当前工程的诊断目录中，使用相对路径：

```sh
quallens deep sourcemap --input diagnostics/crash.log --map diagnostics/sourceMaps.map
quallens deep freeze --input diagnostics/freeze.log
quallens deep fd --input diagnostics/fd-current.log --baseline diagnostics/fd-before.log
quallens deep heap --input diagnostics/current.heapsnapshot --baseline diagnostics/before.heapsnapshot --node-ids 123,456
quallens deep trace --input diagnostics/trace.txt --pid 123 --frame-budget 16.67
```

Heap、FD、Trace的基线可省略；Trace不填帧预算时读取现场刷新周期，不默认套用60Hz。Heap不填对象ID时展示占用/增长较高对象的代表引用链。只分析支持的hitrace文本；二进制htrace应先通过对应工具导出，不能更改扩展名冒充文本。

提供基线时可附加`--identity diagnostics/capture.json`核对采集条件。清单使用`schema: "quallens.capture-comparison/1"`、`mode: "same-build" | "version-comparison"`，`current`和`baseline`各含`inputHash`（对应文件SHA-256）、`deviceProfile`、`osVersion`、`scenario`、`captureConfig`、`durationMs`和`buildId`；Trace另含`refreshRateHz`，Heap另含`gcPolicy`，FD另含`processSession`。除版本对比的buildId外，条件需一致。清单缺失或条件不同会保留描述统计并标记不完整；文件hash错配直接拒绝。清单一致仅表示调用方记录一致，不是设备身份认证或因果证明。

Freeze按完整执行栈比较采样，提交者栈单列为异步来源；FFRT任务和EventHandler队列仅在TID明确匹配时关联。持锁关系需要显式所有者记录，同库调用不能证明持锁。系统测量无时间或超出窗口时不用于排除压力。FD专项表按持有PID/申请PID区分资源关系，同一dmabuf的多份FD不重复累计buffer字节；Top未出现的类型不按0比较。Heap单列`native_size`，不把它写成JS保留大小；Trace异步墙钟耗时不计入同步自身耗时。

SourceMap支持v3映射和Ark规范化路径。`--name-cache`可提供同构建名称缓存；`--identity`可提供[技术方案](QualLens技术方案.md#内置深度分析)定义的归档清单。缺少清单时还原位置标为“未核对”，错配直接拒绝；日志的Fingerprint不能替代应用构建身份。

输入最多8份、总256MiB；Heap单份128MiB、Trace/SourceMap单份64MiB，其余一般8MiB，JS/Freeze日志由分析器限制2MiB。文件只读，分析结束复核原件；拒绝工程外路径、符号链接和敏感路径。结果包含摘要、结构化表格和Markdown；没有映射、截断或证据不足时保留缺口。

### 质量治理

八项任务共享工程识别、源码与资料身份校验，可从 CLI 调用：

```sh
quallens govern impact --changed entry/src/main/ets/pages/Index.ets
quallens govern tests --changed entry/src/main/ets/pages/Index.ets --report diagnostics/test-results.json
quallens govern privacy --report diagnostics/disclosures.json
quallens govern size --archive entry/build/default/outputs/default/entry-default-unsigned.hap --report diagnostics/build.json
quallens govern dependencies
quallens govern accessibility --locales en_US,ar
quallens govern lifecycle --report diagnostics/resources.json
quallens govern power --report diagnostics/power-current.json --baseline diagnostics/power-before.json
```

`--changed`接受逗号分隔的新增、修改和删除路径；当前显式指定变更，不自动读取 Git。`--report`均可省略，此时保留静态分析及待补证项。多产品工程使用`--product`。包体比较同时提供`--baseline`构建报告及`--baseline-archive`对应HAP/HSP。

报告入口采用下表的 JSON 清单。测试可引用 JUnit XML，构建可引用 Hvigor 2.0 JSON，资源可引用事件原件，功耗可引用 hitrace 文本；QualLens读取并核对原件哈希。其它格式使用归一化字段，不能只改文件后缀。调用者声明不等于采集方认证。

| 类型与`schema` | 必需字段 |
|---|---|
| 测试 `quallens.tests/1` | `sourceHashes`：全部待验ETS/TS相对路径→SHA-256；`cases`：`file/name/status`及可选`suite`，状态为`passed/failed/skipped/not-run`；或用`native`引用JUnit；可选`coverage`为以相对路径为键的Istanbul结构 |
| 披露 `quallens.privacy/1` | `disclosures`：`permission/purpose`列表；用于核对声明用途，不替代授权交互记录 |
| 构建 `quallens.build/1` | `archiveHash/product/mode/targetApi/tools`；`phases`：`name/durationMs/status`，状态为`completed/failed/skipped`；或用`native`引用Hvigor原件 |
| 资源 `quallens.resources/1` | `sourceHashes`；`observations`：`file/kind/before/after/iterations/waitMs/gc`，计数为非负数 |
| 资源实例 `quallens.resources/2` | `sourceHashes`；`capture`：`sessionId/bundle/pid/scenario/startedAt/endedAt/iterations/waitMs/gc`；`native`引用`resource-events`原件 |
| 功耗 `quallens.power/1` | `conditions`：`device/os/scenario/bundle/durationSeconds/foreground/temperatureC/batteryPercent/emulator/startedAt`；`events`：`bundle/at/name`及可选`value/unit`；实测能耗可提供`energyMwh/measurement` |

时间采用可解析的ISO时间；设备字段使用脱敏标识。功耗比较核对同设备、系统、场景、持续时间、前后台、温度及电量。未提供采集起点、模拟器数据或条件不一致时只保留描述统计。CPU和事件次数不换算成电量。

原件引用使用工程相对路径，`contentHash`为原始UTF-8文件的SHA-256：

- 测试：`native: { format: "junit", file, contentHash, suiteFiles }`，`suiteFiles`把JUnit的`classname`或套件名映射到源码路径；有`file`属性时优先采用该属性。`native`与`cases`二选一。拒绝DTD/外部实体、未闭合XML、数量不符和重复用例身份；失败、跳过和未执行分别保留。
- 构建：`native: { format: "hvigor", file, contentHash }`，与`phases`二选一；解析`version: "2.0"`的`duration`事件。未结束阶段不补0毫秒，嵌套/并行耗时不累加为总时长；原件与产物仍需分别绑定。
- 资源：`native: { format: "resource-events", file, contentHash }`；原件为`{ schema: "quallens.resource-events/1", captureHash, events }`。`captureHash`使用Contracts的`stableHash(capture)`；每个事件提供`sequence/at/action/allocationId/resourceId/kind/site`，`action`为`allocate/release/observe`，`site`为源码相对`file`及从1开始的`line/column`。`kind`与静态资源类别一致；时间带时区、位于采集窗口，序号严格递增但允许间隔。同一句柄释放后可复用，但必须使用新的`allocationId`。源码hash、精确位置、原件和会话身份分别核对，拒绝乱序、同时复用和篡改。
- 功耗：`trace: { file, contentHash, pid, bundle, anchor: { bootSeconds, wallTime } }`。锚点把Trace单调时钟映射至ISO时间，仅关联所选应用和采集窗口内的完整帧/计数点。重叠时间不证明因果；缺锚点不关联。

测试治理按静态导入关联变更与用例，未关联的文件给出补测建议。API治理沿本机SDK的Kit导出和命名空间读取声明，保留行号与哈希；按参数数量区分重载，比较`since`与最低兼容API，复杂类型由编译诊断复核。

隐私与资源分析支持本地函数及相对导入辅助函数的参数、返回值和常量别名，按调用点隔离来源并保留跨文件路径。隐私覆盖定位结果经对象/数组和JSON序列化流向HTTP/文件；资源支持将句柄传入释放辅助函数。递归、16层调用/50000步上限、遮蔽、重赋值及已识别成员修改均保留缺口；回调、动态分派及跨调用对象副作用仍需人工复核。配对位置不证明所有执行分支释放。Native资源检查识别NAPI引用、异步工作、句柄作用域和线程安全函数的同块配对及覆盖候选，宏、模板、分支和引用计数不能据此判定安全。

资源实例分别显示“记录已释放 / 记录仍持有 / 未观测释放”，提供事件指针与静态申请、释放位置匹配结果。事件由采集方提供，当前不自动插桩；缺少释放记录不能单独证明泄漏，也不能把构造事件当成设备实测。

工程输入上限5000份/32MiB，单份源码1MiB；显式报告单份8MiB、HAP/HSP单份128MiB、全部显式输入256MiB。ZIP最多20000项、展开256MiB，校验路径、CRC与压缩率，不解压到用户工程。报告提供摘要、发现、结构化表格及Markdown；SDK权限定义不可用、动态路径未解析或资料过期时返回不完整。

### 重型分析

IDE 入口：**标题栏 → 更多 → 分析与工具**。先将输入放入当前工程，再使用工程相对路径：

```sh
quallens heavy status
quallens heavy heap --input snapshots/current.heapsnapshot
quallens heavy compare --input snapshots/current --baseline snapshots/baseline
quallens heavy native --input logs/cppcrash.txt
quallens heavy symbolize --input symbols/libapp.so --offset 0x1234
```

还支持 `hilog` 提取日志、`rawheap` 转换、`match-so --build-id <值>` 校验构建身份，以及 `native-stacks --input <快照> --database <DB> --map <映射> --node-ids <ID列表>` 关联候选。目录聚类可选 `--analysis-mode batch|multi`，比较可选 `experimental`。

Native 栈关联要求八字段 Ark 快照、已有 native hook SQLite DB 和每行“十六进制地址 十进制对象ID”的映射；七字段 V8 快照仅支持 Heap 聚类。按同名对象聚合的栈不等于种子节点的唯一申请栈，不支持从 htrace 自动生成 DB。

每次最多32输入，单份256 MiB、合计512 MiB、180秒；主 Node 堆上限4 GiB。输出最多256 MiB/160项，每200ms检查，超限或取消结束本次进程组。以上不是操作系统硬配额。输入和工具哈希变化时不发布完成报告。

报告及收据保存在 `.quallens/analysis/`，最多32次/512 MiB，满额后自行归档。文本报告脱敏；转换后的 Heap 保留现场字符串，不自动发送给模型。输入拒绝符号链接、敏感目录及 `.quallens` 内文件；继续分析转换结果前，将其复制到工程中明确选择的诊断目录。Python 3 和 SDK LLVM 按需使用本机安装，Heap 聚类无需这两项。

### 外部 Agent

QualLens CLI 可直接由外部 Agent 通过终端调用；安装后使用 `quallens --help` 查看命令。CLI 只读取磁盘文件，无法读取 IDE 未保存的草稿；资料引用、规则候选与现场事实分别核对。

## 配置与数据

| 配置 | 用途 |
|---|---|
| `DEVECO_HOME` | 源码构建使用的 DevEco 宿主目录，macOS 指向 `Contents` |
| `DEVECO_CLI_STUDIO_PATH` / `DEVECO_CLI_CLT_PATH` | 显式 Studio / CLT |
| `QUALLENS_NODE` / `QUALLENS_DEVECO_CLI` | 显式可执行文件；错误配置需修正或清空 |
| `QUALLENS_ARKTS_PARSER` / `DEVECO_SDK_HOME` | 当前 ETS 解析器 / SDK |
| `DEEPSEEK_API_KEY` | 可选模型凭据，仅在调用时读取；设置后 Crash 分析默认启用 DeepSeek |
| `QUALLENS_AI_DEFAULT` | 显式设为 `on`/`off` 覆盖默认模型策略 |

默认规则首选；存在 `DEEPSEEK_API_KEY` 或钥匙串 `io.quallens.deepseek/default` 时，Crash 默认启用 `deepseek-flash`，无凭据时保持“规则首选 + 模型可选”。支持最多16组数字回环端点或显式 DeepSeek 官方 HTTPS 端点。DeepSeek 只接受 `https://api.deepseek.com` 或其 `/v1`，不跟随重定向；macOS 也可从钥匙串 `io.quallens.deepseek/default` 读取凭据。远端模型会收到脱敏问题、事实、引用及已启用上下文；仅需本地处理时使用无模型模式或本地端点。

统一诊断入口 `quallens diagnose` 固定按无模型执行：依次运行工程上下文、静态扫描、资源生命周期、依赖质量，并按显式输入追加变更影响、崩溃日志与 Heap/Trace/Freeze/FD 深度分析。它不读取上述凭据，崩溃子任务只使用确定性规则候选（`ai.status=not-configured`）；`quallens analyze --no-model` 与工具参数 `modelPolicy=none` 提供相同的显式收窄。汇总报告标记覆盖状态、缺口与截断，不复制原始日志、Heap 或 Trace 正文。

启用模型时，DeepSeek 使用流式响应与原生工具调用：文本和推理增量按会话展示，工具结果以调用 ID 回传；输出被截断或流中断时本轮工具调用不执行。本地 OpenAI 兼容端点默认只启用流式文本，可在模型配置中显式设置 `capabilities.tools=true` 启用原生工具，未启用时继续使用 JSON 决策适配器。`provider.reasoning` 可设为 `off/low/medium/high/max`，不支持该档位的适配器会在配置校验阶段失败。最终回答必须原样引用本轮真实证据 ID，否则结果标记为不完整。`agent --events` 输出 Bridge 2.1 NDJSON，`stream` 增量与结构化事件分离；2.0 客户端会被显式拒绝。

模型配置示例（`config update` 或 `.quallens/agent/config.json`）：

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

工程配置、会话和开发曝光记录在 `.quallens/agent/`，质量报告在 `.quallens/runs/`。记忆和规则默认关闭，来源变化后停止注入并要求复核。凭据不进入配置与日志；配置损坏、冲突和副作用状态不明时不会自动覆盖或重放。Skill、MCP 与扩展能力已下线，旧配置仅以 `retiredFields` 保留原值、不生效。

原生工具在同一批调用内只对“无资源锁的只读工具”并行，默认上限 4（可配置至 8）；读写混合、资源冲突、审批等待和工具失败均回到串行或停止后续调度，结果始终按模型调用顺序记录。报告 `timing` 记录模型耗时、工具等待、审批等待、模型调用次数、`timing.parallel`（并行批次数、调用数、最大并发），以及服务返回的 `usage.input` / `usage.output`；未返回用量时保持 `null`，不估算。`quallens probe` 或设置页的“测试连接”只发送一次最小请求校验端点、凭据、协议与工具声明，不写入报告、历史或日志。

**阶段 6 证据门禁已通过；整体验收未通过，发布未冻结（API20、设备证据与外部独立评审待补）。** 2026-11-08 的历史发行五件套为：插件 ZIP `27acca99dd40a05e5d36493f2ce88e373f82c61029ab8b0f096f2cd426eee666`、Debug HAR `1f23cc6f51c369baa2c2c5b057e6a5e9427731dc1abd157bf78bb0c7ee0aa6ba`、接入 ZIP `a71a2a70d9cb2edce07d515cc4c9127ed9ab4940de16f58d3e58ba71dafd6dca`、CLI TGZ `e16ad3109904614d4211967e2e1d0ec9cbca0abf1f98166f63f3949d5444d0b0`、Agent ZIP `7d2c8cc296c5752dd9a0599ae83123369909695235219119bf5517802e6b0787`。2026-11-09 当前三件套为：插件 ZIP `360b37079d236db0a4f3b2e4706c9d96ddcd6f11be764d95ac536b07708dcbc3`、Debug HAR `f4221177afc3e6fff775a7b47dea8ac96ed1e97e2333e6942728ad5d41571e0b`、CLI TGZ `eb97587389bfd078cbfd1946472f7387a21f487b3205998576b4052ecf727036`；完整清单见 `dist/quallens-0.1.0/SHA256SUMS`。旧包 `84e09362…`、`f1b17d26…`、`f8cd46cd…`、`3eb0ea56…`、`590e4164…` 均为历史证据，不适用于当前发行。

2026-11-08 历史包的验证结果：宿主工具走查连续通过；Agent UI 五项与协议 2.1 拒绝 2.0 通过；布局矩阵英文 378/378、中文 378/378 通过；`distribution.mjs` 5/5 通过；`pnpm check:evidence:strict` 退出 0；`host-acceptance.json` 当时绑定历史包 ZIP/HAR 与 presentation 项。API26 真机开关中心 17/17、问题包往返、Heap 双快照、Freeze/FD、Release 启动与测速证据保存在 `<外部真机证据目录>/`；个人 DevEco 当时已替换为历史发行 ZIP 并由日志确认加载。重命名前曾将 `host-acceptance.json` 重绑到当时的三件套 SHA-256，并扩展为同时校验 CLI TGZ；重命名后已重新构建并重绑到当前三件套。2026-11-09 重命名后重跑：`host-stream` 4/4 通过、`protocol-2.0` 通过、`host-tools` 功能步骤通过（含大型验证夹具治理）、`presentation` EN/ZH 各 405/405 通过；`host-acceptance.json` 已绑定当前三件套，`pnpm check:evidence:strict` 退出 0。整体验收仍因 API20、设备证据与外部独立评审保持未通过。

仍未取得：API20 设备运行；可归因的 bundle 级功耗读数（设备充电/满电，HiProfiler `xpower-plugin` 在 shell 身份下无法加载）；FD 同进程 FdTrack 申请栈（零售机无 `libfdtrack`）；服务卡片内容渲染（V1 复验仍空白，根因在系统卡片渲染器）；非作者人工独立评审与真实开发曝光核对；个人 DevEco 工作区截图（macOS 锁屏）。整体验收未通过，不得写“官方验收通过”。

证据清单位于 `packages/QualLensDebugKit/validation/evidence/`：`host-acceptance.json` 绑定插件 ZIP / Debug Kit HAR 的 SHA-256、五项 Agent UI 场景与 presentation 矩阵，`live-providers.json` 记录 DeepSeek 的运行结果。`node scripts/check-evidence.mjs --write-template --force` 只生成未验证模板；`pnpm check:evidence` 只读汇总且未验证时仍退出 0；`pnpm check:evidence:strict` 要求上述宿主项与 live 结果全部有证据，否则退出 2。当前三件套已重建并重绑，presentation EN/ZH 各 405/405、host-stream、protocol 与 host-tools 均通过，严格门禁当前退出 0；整体验收仍受 API20、设备证据和外部独立评审限制。

真实 Provider 联调需要显式开关，结果只记录状态、时延、错误码与是否观察到用量：

```sh
QUALLENS_LIVE_DEEPSEEK=1 DEEPSEEK_API_KEY=<key> QUALLENS_LIVE_EVIDENCE=packages/QualLensDebugKit/validation/evidence/live-providers.json \
  pnpm run test model-stream.mjs
```

## 开发与验证

源码构建需要 Node.js 22+、**pnpm 8.15.9**、DevEco Studio **261 SDK / JVM21**、官方 CLI **1.3.5** 与 **API26** 工具链。macOS 默认宿主目录为 `/Applications/DevEco-Studio.app/Contents`，其他位置设置 `DEVECO_HOME`。

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm check
pnpm build:dist
```

发行文件输出到 `dist/quallens-0.1.0/`。开发者可用 `pnpm install:ide` 安装到个人 IDE，脚本先备份旧插件，重启生效。终端体验仍使用上文的 TGZ 安装方式。

`build:ide`已包含Node/HAR构建。构建、打包及带`--bundle`的验收按顺序执行；它们共用`build/node`，不能与另一条重建命令并行。

常用验证：

```sh
pnpm run test --list
pnpm test
pnpm test:all
pnpm benchmark:runtime
pnpm benchmark:large --count 5000
pnpm soak:large --iterations 5
pnpm test repository.mjs
pnpm test distribution.mjs
pnpm test contracts.mjs
pnpm test diagnosis.mjs
pnpm test knowledge.mjs
pnpm test heavy.mjs
pnpm test cli.mjs
pnpm run test deep.mjs --bundle
pnpm test:ide validateModelMigration validateSessionInteraction validateNativeComponents validateBundleResources
```

`pnpm test` 默认只运行基础回归；`pnpm test:all` 运行无需 DevEco/设备的纯 Node 入口；`pnpm benchmark:large` 会在唯一验证工程中生成 5,000 个大型验证文件、扫描后恢复 1,000 文件基线，结果写入 `docs/performance-large.json`；`pnpm soak:large` 做重复扫描稳定性冒烟。按[覆盖矩阵](packages/QualLensDebugKit/validation/coverage.json)选择其他入口。专项带选项时统一使用`pnpm run test`，避免pnpm快捷命令消费参数。`repair.mjs`、`knowledge-source.mjs`、`knowledge-issues.mjs`、`knowledge-search.mjs`、`environment.mjs` 分别覆盖故障/规则边界、快照独立构建、错误码、检索和依赖管理。修改发行资源后必须重新构建再测 `distribution.mjs`。

| 专项验证 | 入口与前提 |
|---|---|
| 真实工具页 | `pnpm test:ide validationHostTools` 后执行 `pnpm test:host --live-host`，只启动隔离 IDE |
| 宿主主题与字号 | 先构建`validationHostPresentation`，再执行`pnpm test:host --live-host --presentation`；检查260/460/920px、浅深主题与100/125/150%字号，物理输入与读屏另验 |
| 宿主 Agent UI | 先构建`validationHostStream`，再执行`pnpm test:host-stream --live-host`；用真实Workbench UI驱动合成任务验证流式/审批/取消/result，并执行`pnpm run test protocol-2.0.mjs`验证2.0拒绝 |
| Live 模型证据 | `pnpm test:live`；至少一个真实提供方成功，DeepSeek 可用`DEEPSEEK_API_KEY`或macOS钥匙串；无凭据项明确`skipped`，不伪造成功 |
| LLVM | `pnpm run test heavy.mjs --live-llvm`，使用 SDK 编译合成 ELF |
| 依赖安装 / 离线包 | `pnpm run test environment.mjs --live-install <归档目录>` / `pnpm run test distribution.mjs --offline-archives <归档目录>` |
| 原生 Node 引导 | 设置 `QUALLENS_TEST_ARCHIVES` 后运行 `pnpm test:ide validateNodeBootstrap` |
| JVM / Node 桥接 | `pnpm run test bridge.mjs --native` |
| 深度分析 | `pnpm run test deep.mjs --bundle`；`--live-map`需唯一工程release编译映射，`--trace <文件>`需指定采集资料 |
| 质量治理 | `pnpm run test governance.mjs --bundle --live-project`；需已构建CLI和唯一工程的实际HAP，分别验证协议、输入身份、八类分析和输出上限 |
| 消费工程 | 在 `packages/QualLensDebugKit` 执行 `devecocli build --modules debugkit entry --build-mode debug` |
| Quick Fix 边界 | `pnpm test:ide validateQuickFix`；`pnpm run test quickfix.mjs` 覆盖预览、应用、重跑、撤销和过期拒绝 |
| API20 矩阵 | `pnpm run test api20.mjs`；覆盖组件/状态、导航、持久化、网络、图片、并发和崩溃事实，不宣称设备执行 |
| 开发者自审评测 | `pnpm run test acceptance/acceptance.mjs --self-review`；生成`suite.self-review.json`和`developer-review.json`，明确`officialEligible=false` |
| ReleaseGuard 证据 | `pnpm run test release-evidence.mjs --candidate <HAP> --baseline <无Kit基线HAP> --output packages/QualLensDebugKit/.quallens/release-evidence --policy <policyIdentity>` |
| 设备基础冒烟 | `pnpm test:device --live-device --output <已存在目录>`；已安装并前台运行验证 HAP |
| 设备开关中心 | `node validation/device-switch.mjs --live-device --output <已存在目录>`；逐项验证环境、Mock、stale、重启待生效、日志、性能图、HAR、问题包导入导出与恢复默认；`--skip-crash`跳过会累积系统崩溃事件的步骤 |
| 崩溃前会话导出 | `node validation/device-crash.mjs --live-device --output <已存在目录> --hap <HAP>`；干净安装后触发一次崩溃并导出关联会话，避免多次崩溃事件累积 |
| 文档站点与示例 | `pnpm run test docs.mjs --live-build --export <已存在目录>`；生成多页静态站并真实编译全部安全示例 |
| 冻结评测门禁 | `pnpm run test acceptance/acceptance.mjs --freeze`；`--audit-only` 复算双80/双90门禁 |

唯一 HarmonyOS 验证工程为 `packages/QualLensDebugKit`；设备脚本要求该消费 HAP 已启动及本机签名/设备就绪。UI 修改需在真实宿主验证，组件几何检查和编译不替代设备体验。独立评测须使用冻结真值、独立复核及真实开发曝光记录，开发 fixture 和内置知识不能充当独立样本。

### 独立评测

维护者入口：`pnpm run test evaluate.mjs <名单或套件.json> <结果.json或-> <knowledge.json.gz> <真实开发工程>`。`-`只审计资格；`--freeze`在资格通过后另存`.frozen.json`，不修改原文件或已复核真值。退出码：0为审计/计分完成，2为资格不足，3为套件指标未过线；0不表示整体产品验收通过。

开发者自审入口：`pnpm run test acceptance/acceptance.mjs --self-review`生成`dataset/suite.self-review.json`、`developer-review.json`和`self-review-report.json`；审核结果明确`reviewMode=developer-self-review`、`independent=false`、`officialEligible=false`，指标通过时状态仅写`passed-self-review`。该结果用于内部回归与交付前自检，不能替代官方要求的非实现作者独立复核。API20写法与兼容矩阵入口为`pnpm run test api20.mjs`，只验证源码解析、扫描和版本声明，不宣称API20设备运行。

单名单沿用`schemaVersion: "1.0"`及`cases`，仅输出该名单指标，不能证明双80%。正式套件为`schemaVersion: "quallens.acceptance/1.0"`，使用以下字段：

| 字段 | 合同 |
|---|---|
| `id / frozenAt / authorIds / reviewerId / reviewedAt` | 套件身份、冻结时刻、规则作者及非作者的协议复核；先冻结三个名单，再复核覆盖协议，最后冻结套件 |
| `datasets.arkui / crash / harmony` | 三个独立的完整名单对象；任务分别仅`scan / crash / harmony`，每份保留`id / frozenAt / denominatorHash / cases` |
| `strata` | `{api, scenario, minCases}[]`；API≥20，按协议预先约定故障/治理场景和最少案例数，每层必须有阳性真值；未声明、缺层或数量不足阻断 |
| `protocolHash` | 用Core导出的`acceptanceProtocolHash`封存三个名单hash及分层要求，非作者复核后不得随结果改动 |
| `cases[].provenance` | 来源URL/hash、获取时间、独立性、污染声明、复核人/时间及`truthHash`；`truthHash`由Core同名函数计算，冻结不能重签被改动的真值 |
| Harmony真值 | `system: {api, scenario}`与`expectedIssues: [{mechanism, location}]`；位置为`{kind, identity, start?, end?}`，`source`用UTF-16半开区间，`frame / resource`用预先约定的精确身份 |

三个名单的输入路径均相对套件文件目录，原文hash与扫描范围会核验。知识URL/hash、开发曝光hash、上下文hash以及跨名单来源重叠会阻断资格。分层规模与覆盖范围由独立评审确定，工具不会替代评审宣称已覆盖全部HarmonyOS问题。

结果文件包含`startedAt / protocolHash / outcomes: {arkui: [], crash: [], harmony: []}`；单名单使用`denominatorHash / outcomes: []`。每个结果以`id / inputHash / runPath / runHash`绑定实际`QualityRun` JSON，`runPath`相对结果文件目录，`runHash`是文件原始UTF-8字节的SHA256。扫描发现和Crash首选直接从原件提取；Crash还校验首选来源、规则候选及全部证据。未返回、失败、取消、拒答或不完整均留在冻结分母，不能用未绑定原件的“completed”记录计分。

Harmony异构报告另需独立盲审提取`extraction: {issues, pointers, reviewerId, reviewedAt, runHash}`：`issues`每项包含`mechanism / api / location / evidenceIds`，`pointers`逐项指向运行原件中的JSON Pointer，`extraction.runHash`为Core `stableHash(run)`。工具检查原件、指针、证据及时间；机制解释、API适用性和复核人身份仍由外部审查担保，不能从真值生成预测。

发现率按问题实例一对一匹配机制和API；定位率按阳性案例计算，该案例的全部真值位置均匹配才通过。阴性案例保留并报告误报。报告同时返回逐规则、逐API/场景统计；`double80`与`double90`分别要求两个指标均过线，资格或结果缺失时为`null`，不填造百分比。

### 维护与瘦身

维护者更新资料时使用已核验来源：

```sh
pnpm knowledge:import "/path/to/reviewed-sources"
pnpm heavy:import "/path/to/verified-recovery"
pnpm build:node
pnpm test knowledge-source.mjs
```

知识导入同时更新快照与清单，重型原件导入拒绝覆盖；禁止手改生成文件、锁文件及第三方原件。普通构建仅使用仓库内资料，不读取外部资料目录。

在联网机器准备空归档目录，执行 `quallens environment download <目录> --apply`，再运行 `pnpm package:dist --offline-archives <目录>` 制作当前平台完整离线包。

```sh
pnpm clean --dry-run --keep-dist
pnpm clean --keep-dist
```

清理可再生构建缓存并保留发行目录；下一次源码调试需重新构建。省略 `--keep-dist` 同时清理发行目录，`--dependencies` 另行删除依赖。源码、知识快照、正式文档、验证工程、`.idea`配置及会话数据保留。Git 历史和依赖不作为无用文件裁剪。

贡献前阅读 [AGENTS.md](AGENTS.md) 及目标模块基线，检查已有 Diff；缺陷附最小复现，新规则附正反例、版本条件和证据不足场景。修改共享契约时同步所有调用方。PR 说明实际行为、验证与未验证范围；不要提交凭据、签名、真实日志、设备标识或构建缓存。

## FAQ

**没有模型能用吗？** 可以运行确定性扫描、知识检索、内置深度分析和工具检测。对话编排与可选模型解释需要配置模型。

**为何有结果仍显示“不完整”？** 已有发现可继续查看，但缺少必要范围、构建身份或现场证据。按结果中的缺失项补充后重新分析，不应将“不完整”解释为“没有问题”。

**重启后历史能继续执行吗？** 归档只供阅读和导出。审批、进程及当前源码检查状态不会恢复，需要重新发起任务；写入失败时先检查历史面板提示。

**SourceMap还原了行号，为何仍未核对？** 映射能够计算位置，不代表它来自故障构建。需要匹配的归档清单及文件身份；同版本号也可能对应不同构建。

**申请热点、强引用链能证明泄漏吗？** FdTrack包含已经关闭的申请；Heap强引用说明快照时仍可达。还需要相同场景的增长、释放时机及持有路径证据。

**外部 Agent 如何接入？** QualLens 以 CLI 形式提供能力；外部 Agent 在终端调用 `quallens`，读取磁盘源码，无法读取 IDE 未保存的草稿。

**“数据不离端”适用于所有模式吗？** 无模型和本地模型模式在本机处理；明确选择DeepSeek等允许的远端配置时，脱敏上下文会发送至所选服务。

**如何排查release构建被阻断？** 查看ReleaseGuard列出的依赖、产物、行为或体积证据缺口。构建出HAP不表示全部生产检查通过，不能关闭Kit排除检查绕过阻断。

**为什么测试参数没有生效？** 使用`pnpm run test deep.mjs --bundle`等完整形式；`pnpm test`快捷入口可能将选项交给pnpm自身解析。

**本期会自动修改业务源码吗？** 只对`fixCapability=safe-local`的确定性规则提供受控 Quick Fix：先在 IDE 预览，再执行当前文件内的局部编辑，可撤销并自动重跑检查；写入前核对文件 revision、contentHash 和原文，源码变化会拒绝。CLI 提供 `quallens fix preview|apply|revert`，每次重新扫描，`--apply` 需真实 TTY 批准，备份写入 `.quallens/fix-backups` 并最多保留 20 份。跨文件修复、语义Diff、状态管理迁移和自动提交仍不提供。工程接入和依赖安装继续先显示配置修改计划。

**能否删除项目外的产品分析目录？** 当前正式产品合同集中在本项目的产品设计、技术方案和里程碑；运行与构建不依赖该目录。删除历史资料属于单独的文件管理操作。

**支持 HarmonyOS 6.0.0 吗？** 产品面向 HarmonyOS 6.0.0（API20）及以上，Debug Kit 最低 API20、目标 API26；当前真机与模拟器均为 API26，API26 自建集发现/定位 13/13。API20 运行证据仍缺，按用户授权标注，不据此宣称 API20 已验收。

**组件示例为什么有 2 项标记 unsupported？** 参数或返回值无法安全构造、组件未导出等情况下保留原因，不生成不可编译示例。公共组件示例覆盖率为100%；当前验证工程为 28 项编译通过、0 失败、2 个非公共项 unsupported。

**双80%和HarmonyOS6.0+的90%通过了吗？** 自建冻结集已通过双80%/双90%门禁（ArkUI 27/27、Crash 14/14、Harmony 13/13），详见验收报告。该结果依赖用户授权的自建数据与 DeepSeek 逐例复核，不等同官方要求的非实现作者人工复核；失败、拒答和超时必须保留在冻结分母。

## 交付时间与当前进度

- **交付时间**：完整范围正式交付日期待重新排期；原 2026-12-15～2026-12-29 窗口只对应旧范围。
- **当前进度**：实现范围估算 95%；官方验收尚未通过，不把估算写成验收通过。
- **进度描述**：0.1.0 本地开发基线已于 2026-11-07 完成；三件套构建（IDE 插件、CLI、Debug Kit HAR）、Agent UI/协议与发行验证通过；宿主布局矩阵 EN/ZH 各 405/405 与严格证据门禁已在 2026-11-09 通过。API26 真机开关中心、问题包往返、Heap/Freeze/FD 与 Release 启动证据已归档。2026-11-09 完成 Debug Kit 七项能力改造，并在 API26 真机验证：三环境与环境覆盖、Mock 规则命中（GET /items→200，规则计数1）、JSON 树、轨迹/Crash Tab、组件树 72/256 与 72/2000、属性47/样式52、Web 概览/快照/DOM 13节点、内存面板与分级采样恢复 1000ms 均通过；HAR 与 HAP 构建、`pnpm check` 与模型回归通过。同日完成官方知识库 P0+P1 扩充：bpta 快照 314 份、DevEco 20 份、capabilities 22 份、OpenHarmony 错误码 8 份；故障规则升至 1.1.0（141 条，新增官方复现步骤/影响范围字段），知识、错误码与规则回归通过。该知识覆盖不构成独立准确率或设备验收。剩余风险集中在 API20 真机运行、可归因功耗读数、FD 申请栈、外部非实现作者独立复核、服务卡片系统渲染缺陷，以及 Web 存储内容/资源事件和 260–1200px/100–200% 字体完整矩阵；这些未完成项不解除“待交付”结论。
