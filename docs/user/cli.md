# QualLens CLI 使用指南

0.8.9-rc.1 使用 `npm install --global --ignore-scripts ./quallens-cli-0.8.9-rc.1.tgz` 安装。在工程根执行 `quallens status` 查看 Debug Kit 的 API、设备范围与替代方式。以下 npm 稳定渠道示例使用 0.8.8。

## 目录

- [1. 环境要求](#1-环境要求)
- [2. 安装与升级](#2-安装与升级)
- [3. 快速开始](#3-快速开始)
- [4. 公共参数](#4-公共参数)
- [5. 常用命令](#5-常用命令)
- [6. 审批与安全](#6-审批与安全)
- [7. 配置](#7-配置)
- [8. 数据与隐私](#8-数据与隐私)
- [9. 故障排查](#9-故障排查)
- [10. 错误码](#10-错误码)
- [11. 当前限制](#11-当前限制)

## 1. 环境要求

- Node.js 22 或更高版本。
- macOS、Linux 或 Windows 终端；Windows 代码路径已接入，实机验证待补（见 [Windows 兼容矩阵](windows-compatibility.md)）。
- 设备、日志、本机文档和示例编译等能力需要本机安装 DevEco CLI；构建与同步还需要 HarmonyOS SDK、hvigor 和 ohpm。
- 只使用资料检索和故障事实分析时，不要求模型。

## 2. 安装与升级

通过 [npm](https://www.npmjs.com/package/@quallens/cli/v/0.8.8) 安装指定版本：

```sh
npm install --global --ignore-scripts @quallens/cli@0.8.8
quallens --version
```

安装最新稳定版可省略版本后缀。离线安装请从[正式发行入口](README.md#获取发行文件)下载并校验同版本 TGZ，或使用本地构建目录 `dist/quallens-0.8.8/` 内的文件。在包所在目录执行：

```sh
npm install --global --ignore-scripts ./quallens-cli-0.8.8.tgz
quallens --version
quallens --help
```

安装包包含 QualLens 自身运行资源，不需要检出源码。DevEco CLI 是外部依赖：`quallens doctor` 可查看已安装版本和 QualLens 推荐的稳定版；缺失时可用 `quallens environment install --apply` 从官方 npm 安装推荐版。安装仍会在真实 TTY 中展示版本、来源和目标目录并等待确认。确保 npm 全局 bin 目录在 `PATH` 中。

在 macOS 或 Linux 上试用本地 TGZ 时，可通过独立前缀保留现有安装：

```sh
ql_prefix=$(mktemp -d)
npm install --offline --ignore-scripts --no-audit --no-fund \
  --global --prefix "$ql_prefix" ./quallens-cli-0.8.8.tgz
"$ql_prefix/bin/quallens" --version
```

升级时安装新的 TGZ 覆盖旧版本。卸载：

```sh
npm uninstall --global @quallens/cli
```

## 3. 快速开始

```sh
quallens doctor --project "/path/to/project"
quallens project --project "/path/to/project"
quallens environment check --project "/path/to/project"
quallens environment install --apply --project "/path/to/project"
quallens check --project "/path/to/project" --check-mode both
quallens check compat versions --project "/path/to/project"
quallens check compat --project "/path/to/project" --source-version 'HarmonyOS_6.0.0(20)_Release' --target-version 'HarmonyOS_26.0.1_Release'
quallens crash analyze --project "/path/to/project" --path ".quallens/crash/<时间戳>/jscrash-xxx.log"
quallens crash analyze --project "/path/to/project" --path "diagnostics/sample-stack.txt" --mode stack --limit 20
quallens scan --project "/path/to/project"
quallens diagnose --project "/path/to/project"
quallens diagnose --compact --project "/path/to/project"
quallens docs search "ArkUI 状态管理"
```

`quallens project` 只读取工程上下文（产品、模块、SDK），不执行扫描；`quallens doctor` 检查 Node、DevEco CLI、SDK 和工程识别状态，并显示当前版与推荐稳定版。缺少 DevEco CLI 时按提示执行一键安装；已安装旧版只提示升级，不静默替换。显式配置的 `QUALLENS_DEVECO_CLI` 始终优先。QualLens 不修改全局 PATH、npm、Studio 或 SDK。

需要试用指定版本（包括预发布版）时，可用 `quallens environment install --version <准确版本>` 预览；计划通过依赖检查后再加 `--apply` 审批安装。含生命周期安装脚本的依赖会被拒绝。默认安装和 `environment download` 使用 QualLens 随包固定的稳定版与依赖清单；npm 的 `latest`、`stable` 标签及版本范围都不是有效的显式版本。结构化状态保留 `latest` 字段供既有消费者读取，其值表示推荐的受管版本。

`quallens check` 调用官方 DevEco CLI 的 Code Linter / ArkTS 检查，返回文件、行、列、规则和修复建议；`quallens check compat` 读取官方 API 兼容性记录并定位到 `codeLocation`。两者都不修改源码。

兼容性检查仅支持目标版本晚于源版本的升级比较。用 `check compat versions` 获取原始版本名；`scan --compat-target` 按 `--product` 选择的产品匹配 `targetSdkVersion`，未找到对应 Release 或只有 API 号且有多个 Release 时，使用 `--compat-source` 指定。验证应用在较早系统上的运行情况，需核对该系统的 SDK、API 和 SysCap，并在对应系统上运行。

独立检查退出码 0 表示报告完整，零记录表示本次未检出；退出 1 表示版本参数或官方检查失败；退出 2 表示结果不完整，例如报告缺失或截断。JSON 中可用 `stage`、`processStatus`、`recordCount` 和 `truncated` 区分原因。联合扫描会保留本地结果，兼容阶段失败或覆盖不完整时整体退出 2。

`quallens crash analyze` 调用官方 `devecocli log --crash|--stack --format json` 分析工程内 faultlog 或采样栈文件，保留崩溃类型、故障线程帧和工程内文件/行号；工程外系统库路径只保留原始帧文本，不当作可跳转位置。

## 4. 公共参数

| 参数 | 说明 |
|---|---|
| `--project <路径>` | 工程绝对路径；默认当前目录 |
| `--format json\|text` | 输出格式；交互终端默认文本，管道默认 JSON |
| `--apply` | 仅对带副作用的命令开启真实终端审批；不会自动批准 |
| `--help` | 查看当前命令帮助 |

退出码：

| 退出码 | 含义 |
|---:|---|
| 0 | 完成 |
| 1 | 失败 |
| 2 | 不完整或待批准 |
| 130 | 取消 |

`agent --events` 输出 Bridge 2.1 NDJSON；`stream` 增量与结构化事件分开。

## 5. 常用命令

### 5.1 代码检查

```sh
quallens scan --project "/path/to/project"
quallens scan --project "/path/to/project" --file "entry/src/main/ets/pages/Index.ets"
quallens scan --project "/path/to/project" --format json
```

结果包含文件、范围、规则、说明、建议和证据。支持安全修复的规则会附带修复计划。`--cache` 是显式增量缓存，位于用户目录 `~/.quallens/cache/scan/<project-hash>`，不会从工程目录读取缓存；`--archive` 强制冷扫描，不复用缓存发现，保证归档结果来自本次分析。

### 5.1.0 报告导出与本机历史

```sh
quallens scan --output reports/scan.sarif --report-format sarif
quallens diagnose --compact --output reports/diagnosis.json
quallens ci --output - --report-format junit
quallens scan --archive
quallens report list
quallens report show <runId>
quallens report compare <runId>
quallens report archive --input run.json
quallens skill inspect packages/QualLensDebugKit/validation/skills/gaps
quallens skills list
```

`scan`、`diagnose`、`deep` 和 `heavy` 分析可用 `--output` 保存已有报告，默认 JSON；`scan` 也支持 SARIF。单文件输出必须是工程内新路径，不能覆盖已有文件。`--output -` 只向 stdout 写一份报告，不能和 `--format` 同用。`ci` 的目录模式仍写入四份报告，`-` 模式需显式选 `json`、`sarif` 或 `junit`，退出码沿用质量门禁。输出或归档失败会保留原任务状态作为诊断信息。

`scan` 和 `ci` 使用 `--archive` 才把基线过滤前的扫描报告保存到 `.quallens/runs/`。`report list/show` 与 IDE 历史读取同一份归档。`diagnose` 汇总支持 JSON 导出，聚合结果不作为扫描历史。

`report archive` 把一份终态 QualityRun JSON 写入 `.quallens/runs/`，支持 scan、design-review、appgallery、preflight、governance 与 crash；不写入检查缓存。`report compare` 读取指定报告，与它之前最近一次完整且同身份的报告比较；scan 使用范围/产品/SDK/规则/配置身份，设计审阅、上架与发布前体检使用任务/范围/规则/配置身份。结果显示「新增」「仍存在」「本次未检出」；未检出不等于已复验修复。没有可比历史时退出 `2`，JSON 保留原因；归档缺失或损坏按输入错误处理。对比不会改写归档或 CI 门禁。

`skill inspect <目录>` 只做 Skill 上架材料静态预检：核对清单、AgentCard、intents、AIGC 显式/隐式标识与安全材料缺口，并列出危险模式候选；不运行 Skill，也不判定审核通过。

`skills list` 可离线查看全部技能及启用状态。固定快照的失效链接逐项给出替代文件或退役原因；来源路径大小写冲突单独标注。社区候选显示人工决策和适用范围。`--format json` 的 `sourceReview` 包含复核日期、原始引用与替代路径，`communityReview` 保留已登记的正反例。

### 5.1.1 问题基线与新增门禁

存量工程接入时，先确认当前问题，再让门禁只拦截新增问题：

```sh
quallens baseline write --project "/path/to/project" --reason "存量确认"
quallens ci --project "/path/to/project" --baseline
```

- `baseline write` 用本轮工程扫描结果生成 `.quallens/baseline.json`；`--file` 可指定工程内其它路径，`--expires` 设置统一到期时间，`--reason` 记录确认理由。
- 0.8.9-rc.1 的 `/2` 基线对源码发现加入组件、方法和表达式锚点，移动同一语句仍能命中。旧 `/1` 基线的多实例匹配会保留在结果里，计入 `needsReview`。运行 `quallens baseline write --dry-run --format json` 可预览重建条目，再按需写入。
- `scan --baseline` 与 `ci --baseline` 在结果中返回 `baseline` 汇总（抑制、新增、过期、失效）；被抑制的条目不会让报告显得“更干净”。
- 条目到期后自动失效，对应问题重新出现；`baseline write` 会修剪已消失的条目，并保留已有条目的理由与到期时间。
- 基线绑定工程身份；复制或切换工程后需要重新生成。基线缺失、损坏或版本不符时命令明确失败，不会退化成全量发现。
- 扫描状态为失败或取消时不能写成基线；不完整且没有任何发现时同样拒绝，避免把“没看到”当成“没有问题”。

### 5.1.2 门禁级别

```sh
quallens ci --project "/path/to/project" --gate high+medium
quallens ci --project "/path/to/project" --official --gate high
```

用 `--output reports/ci` 指定目录时默认生成 `quallens.junit.xml`；只把 JUnit 发到 stdout 时用 `--output - --report-format junit`，无需再传 `--format`。

默认 `--gate high` 只阻断高严重度发现（违反 ArkTS/容器契约或启动关键配置）。`--gate high+medium` 同时阻断性能与结构类风险；结果中的 `gatePolicy` 记录本次使用的级别。

`--official` 追加本地 DevEco 官方 ArkTS 检查，按同次产品扫描的 `.ets` 源码核对签名和诊断。合法的备份回调不会仅因静态建议而阻断；实际不兼容的签名按编译错误处理。没有可用 SDK、源码改变或官检未完整覆盖时退出 `2`，可从 `officialArkts` 和 `missing` 查到原因。

扫描完整且发现命中门禁时退出 `1`。扫描缺证且仍能生成报告时退出 `2`，即使已发现命中门禁的问题；JSON 同时保留这些问题与缺证原因，JUnit 将该次扫描标为 `incomplete`。任务执行失败仍退出 `1`。`scan` 和 `ci` 不受模型工具的 50 条发现、500 个文件路径摘要上限影响；实际扫描的文件、发现数量和读取边界仍会限制覆盖范围并标明缺口。

本地先对改动的 ArkTS 文件快速检查，CI 再扫描完整工程、按基线拦截新增问题：

```sh
# 在工程根执行，替换为本次改动的工程内文件路径。
quallens scan --file "entry/src/main/ets/pages/Index.ets"

# 仅首次接入时生成基线，先人工复核存量发现。
quallens baseline write --reason "存量问题已审核"
```

CI 复用已审核的基线。在当前工作目录留存本次报告，再按原退出码结束 CI 步骤：

```sh
scan_status=0
quallens ci --baseline --gate high+medium --output reports/ci || scan_status=$?
# CI 的产物上传步骤应在失败时也运行，收集 reports/ci/scan.sarif、
# reports/ci/quallens.junit.xml、reports/ci/scan.json 和 reports/ci/scan.md。
case "$scan_status" in
  0) echo "检查通过" ;;
  1) echo "门禁未通过或命令失败；查看报告和 stderr" >&2 ;;
  2) echo "本次扫描不完整；补齐报告所列证据后重跑" >&2 ;;
esac
exit "$scan_status"
```

已接入 QualLens Hvigor 插件的工程也可从工程根用 `./hvigorw quallensScan` 产出 `.quallens/reports/scan.sarif` 和 `scan.junit.xml`；`./hvigorw quallensQuality` 执行已接入的质量任务。如果工程没有本地 `hvigorw`，改用 DevEco 安装目录中的 Hvigor wrapper。Hvigor 会重新核对工程、SDK、规则及扫描输入，只复用完整且哈希校验通过的历史报告；它仍会读取当前输入来校验，不能当作仅扫描改动文件。Hvigor 的任务失败由构建工具报告，需要区分 `1` 和 `2` 的 CI 步骤使用上面的 CLI。

只重验部分示例时，从 `quallensDocs` 输出的 `.quallens/reports/components.json` 复制 `symbols[].id`，再运行：

```sh
QUALLENS_EXAMPLE_SYMBOLS='替换为实际符号ID' ./hvigorw quallensVerifySelectedExamples
```

多个 ID 用英文逗号分隔。回执和构建日志写到 `.quallens/reports/selected-examples/`；成功退出只表示选中的示例均通过实际编译。全量示例验证仍用 `quallensVerifyExamples`。

编译前后都会核对文档读取过的源码、工程配置和 ArkTS 解析器。回执将目标 API 与本次 Hvigor 实际记录的编译 SDK 版本、编译 API 分开列出；没有可靠的构建元数据时标为「实际 SDK 未核验」。收到 `STALE` 时应重新生成文档再运行；旧回执只代表当时的输入。

文档的「公共 API 欠账」分开统计有说明的公开契约和已编译的可生成示例。JSON 的 `debt.rows` 保留声明位置、可核验的具名重导出、示例文件和状态；编译诊断指向具体示例时同时给出错误位置。旧回执或当前示例身份变化不会继续计入已验证覆盖。

需要比较历史时，重复执行相同范围和配置的 `quallens scan --archive`，用 `quallens report list` 取得本次 ID，再执行 `quallens report compare <runId>`。只有两份完整且身份一致的扫描可以比较；「本次未检出」仍需用同范围复扫或对应运行场景确认修复。

### 5.2 修复预览与应用

```sh
quallens fix preview --project "/path/to/project" --file "entry/src/main/ets/pages/Index.ets"
quallens fix apply --project "/path/to/project" --file "entry/src/main/ets/pages/Index.ets"
quallens fix revert --project "/path/to/project" --file "entry/src/main/ets/pages/Index.ets"
```

`fix` 只处理当前文件中的安全修复计划：

- 预览不写源码。终端显示带行号的增删差异；管道默认仍输出 JSON，可用 `--format text` 读取差异。
- `apply` / `revert` 默认只返回计划；加 `--apply` 后，先在真实终端展示本次差异，再要求批准。批准后发现源码或文件身份已变化时，不覆盖原文件，请重新预览。
- 应用前在 `.quallens/fix-backups` 准备撤销记录；无法保存记录就不写入。正常完成的记录按最近 20 份清理，尚未确认的恢复记录保留。
- 写入与复验分别显示。复验未通过或回执保存失败时，仍可通过原文件的撤销记录恢复；若文件在修复后又有修改，撤销会拒绝覆盖。

### 5.3 故障分析

```sh
quallens analyze --kind crash --input "/path/to/faultlog.txt"
quallens analyze --kind crash --input "/path/to/faultlog.txt" --no-model
quallens analyze --kind crash --input "/path/to/issue.zip" --format json
quallens crash collect --device emulator-5554 --bundle com.example.app --max-faultlogs 4 --from 10m --to 0
quallens analyze --kind diagnostics --input "/path/to/log.txt"
quallens analyze --kind build --input "/path/to/build.log"
```

故障日志的文件/stdin 输入上限为 2 MiB，与 Core 的日志边界一致；`diagnostics` 和 `build` 文本仍为 32 KB。普通 Agent 的诊断文本预算仍为 32 KB，CLI 的大日志入口不会放宽 Agent 上下文。输入相对路径以命令工作目录为准；同时指定其他 `--project` 时建议使用绝对日志路径。`--no-model` 保持本地确定性分析，不读取模型凭据。

Crash 结果包含日志事实、可能机制、八字段复现报告和证据缺口。`--no-model` 只使用确定性规则。

Debug Kit 问题包可直接以 `.zip` 文件导入。CLI 与 DevEco 使用相同的归档、附件哈希和故障归属校验；分析在本地完成，不解压文件到磁盘、不运行包内动作、不调用模型。原件保持不变，证据不足仍返回退出码 `2`。

崩溃分析的 `.json` 文件应为含日志原文及有效 SHA-256 的 QualLens Crash Case。外部 JSON 不按崩溃原件接收；请提供原始 faultlog 文本或受支持的 QualLens 问题包。

JS 堆栈需要还原时，可在同一次分析中提供工程内的 SourceMap 和同构建凭据：

```sh
quallens analyze --project . --input faultlog.txt \
  --source-map diagnostics/sourceMaps.map \
  --symbol-identity diagnostics/symbol-identity.json --format json
```

`--input` 也可传问题包；可选 `--name-cache` 一并提供工程内的名称缓存。补证始终在本地完成。凭据需绑定原日志、映射文件和构建身份；缺少或冲突时，映射结果不能作为已核验的业务调用位置。`evidenceSupplement` 记录采用状态、附件及补证前后的调用线索。

已经在设备上复跑 ArkTS 修复时，可使用 `quallens analyze --project . --input faultlog.txt --device-retest diagnostics/retest.json --format json` 附上回执。回执 `schema` 为 `quallens.device-retest/1`，包括：

- `faultSha256`：原日志 SHA-256；使用 ZIP 时取其中的故障日志正文。`modeId` 为本次规则识别的故障模式 ID。
- `candidateBuildId`：候选应用的 `ql-build-<UUID>` 或 `sha256:<HAP 的 SHA-256>`。`originalInputSha256`、`replayInputSha256` 分别为原触发输入和复跑输入的 SHA-256，二者须一致。
- `window`：UTC 的 `start` 与 `end`；`newFaults` 为该观察窗口内新增的目标故障数。
- `checks`：各一条 `original-trigger`、`normal`、`negative`。每条记录 `role`、`outcome`（`pass` 或 `fail`）、工程内附件 `path` 和 `sha256`。

回执和附件绑定通过后，报告会显示复测记录的通过或失败。结果由采集方提供，QualLens 未独立验证设备事实；它不改变静态规则复扫状态，也不确认业务根因。`analyze` 退出码表示分析状态；回执结果应读取 `deviceRetest.outcome`。

静态规则复扫可关联 `quallens fix verify` 输出的 `verification` 回执：先将其保存为工程内 JSON 文件，再执行 `quallens analyze --project . --input faultlog.txt --static-rescan diagnostics/fix-verification.json --format json`。回执 `schemaVersion` 为 `quallens.fix-verification/1`，`file` 必须与报告候选文件一致，`afterHash` 必须等于当前源码 SHA-256；`status` 为 `stale`、目标文件不符或源码已变化时拒收。关联后报告分别显示静态规则复扫和设备复测；静态阶段记录规则、修复前后发现数及是否消除，但不证明运行时行为或业务根因。两项回执可同时提供，互不覆盖。

对原始 Freeze 文本，可用 `quallens analyze --project . --kind crash --input faultlog.txt --freeze-sample diagnostics/samples.txt --format json` 补证。`--freeze-sample` 和 `--freeze-proof` 都使用相对 `--project` 的路径；传绝对路径时会拒收附件。此操作总是本地无模型。统一报告的 `freeze-samples` 覆盖项给出补证前后采样数，技术详情中的 `freezeSupplement` 保留采用状态、栈对比和附件哈希。附件不匹配或业务根因未确认时，报告仍可能不完整（退出码 `2`）。[采样格式与匹配条件](ide-plugin.md#53-重新分析与补充证据)。

如果系统原件没有构建标识，但采集方保留了两份原件与同一 HAP 的部署对应记录，可以加 `--freeze-proof diagnostics/build-proof.json`。凭据的 `schema` 为 `quallens.freeze-build-proof/1`，`buildId` 可以是运行时核对过的 `ql-build-<UUID>`，或沿用 `sha256:<部署对应的 HAP 构建产物 SHA-256>`。`faultSha256` 和 `sampleSha256` 分别为原日志与采样原件的 SHA-256。应用构建标识与 HAP 文件摘要是两个独立字段。凭据用于绑定采集方记录与选中的原件，不提供系统签名认证，也不替代同事故、同进程、同线程和不同采样时刻的校验。只有一个采样时刻仍显示不可比较。

如果同一份 Hiview `THREAD_BLOCK_6S` 原件已包含匹配的 3 秒和 6 秒主线程栈，可直接分析原件。报告比较两次实际采样；重复提交原件不会增加采样数。栈相同或变化只描述采样结果，业务根因仍须核对触发条件和等待依赖。

仅核对原件的应用构建标识时，可单独传 `--freeze-proof diagnostics/build-proof.json`。此时 `faultSha256` 和 `sampleSha256` 都填写原件 SHA-256；报告标注采集方构建凭据，不会增加采样数。原件已有采样或仍缺采样的状态保持原样。

Native 日志缺故障线程时，使用 `quallens analyze --project . --input faultlog.txt --native-log diagnostics/full-native.log --format json`。两个日志须能核对进程、应用构建、故障时间、PID、故障 TID 与故障原因；补充文件相对 `--project`，须为工程内普通文本文件。回执记录附件哈希、候选前后及故障线程源码参考；不会用其他线程替代，也不会把源码参考判为根因。

#### 同样本对照

```sh
quallens crash compare --project . --input diagnostics/fault.log
quallens crash compare --project . --manifest diagnostics/cases.json --model my-model \
  --output diagnostics/comparison.md --report-format markdown
quallens crash compare --project . --manifest diagnostics/cases.json --save --compact --format json
quallens crash compare show <报告ID> --project . --format json
```

默认只跑本地规则，不读取模型配置。传入 `--model` 后，终端会展示已配置的模型、服务来源、样本数、待发数据类别和计划哈希；输入界面提示的当次请求 ID 批准。可使用数字回环兼容服务，或显式配置的 DeepSeek、OpenAI 兼容及 Anthropic 服务。模型仅收到限定的故障分类、关键帧结构、规则候选和证据编号；日志、源码、附件原件和人工标注保留在本地。两组共享同一份解析证据，模型不能改写源码位置，发送不跟随重定向或切换服务。旧 `analyze` 的分析方式不变。

独立 CLI 没有交互终端时，先用 `--plan` 生成只读预览。核对 `data.model.origin`、数据类别及逐例哈希和字节数后，用原参数和完整的 `data.planHash` 再执行一次。输入、模型配置或分析依据变化时，旧哈希会被拒绝；规则结论仍在返回数据中。计划哈希用于比对本次范围，不能作为 DevEco 或 DSH 的审批凭据，也不应存作长期的自动批准。

```sh
quallens crash compare --input diagnostics/fault.log --model my-model --plan --format json
quallens crash compare --input diagnostics/fault.log --model my-model \
  --confirm-plan <刚核对的64位计划哈希> --format json
```

新报告为 `quallens.crash-comparison/2`，支持 JSON 和 Markdown。规则组或已批准的对照可显式留档；拒绝、计划失效或取消时保留返回的规则结果。DevEco 与 DSH 由各自的宿主单次审批，DSH 不接受管道批准；`show` 兼容读取同工程已保存的两版报告摘要。

清单版本为 `quallens.crash-compare-manifest/1`，例如：

```json
{
  "schemaVersion": "quallens.crash-compare-manifest/1",
  "cases": [
    {
      "caseId": "sample-1",
      "input": "diagnostics/fault.log",
      "truth": {
        "expectedPattern": "JS-UNDEFINED-READ",
        "repairLocation": { "file": "entry/src/main/ets/pages/Index.ets", "line": 19 },
        "verification": "使用相同输入复跑并检查错误是否消失"
      }
    }
  ]
}
```

将脱敏文本或已校验的问题包放在工程普通目录，清单内所有路径都相对工程根。每批最多 100 例、总输入 128 MiB，串行执行且最长 15 分钟；每例模型复核最长 45 秒。可选 `attachments` 支持 `sourceMap`、`symbolIdentity`、`nameCache`、`hstackOutput`、`freezeSample`、`freezeProof`、`nativeLog`、`deviceRetest`、`staticRescan`，传工程相对路径。需要保持纯规则的补证仍标为跳过模型。

无人工标注时只比较结果和耗时。命中率只评价首选故障机制；超时、无效响应等保留规则结果，但不计为模型命中。报告显示两组耗时和模型额外耗时的 P50/P95，增强组耗时含共享规则阶段。退出码 `0` 表示完成、`2` 表示部分结果、`1` 表示输入或写入失败、`130` 表示取消。JSON 导出是默认格式，也可显式选 Markdown；不会覆盖已有文件。`--save` 将报告保存到当前工程的本地受管目录，`show` 只按 ID 返回摘要。

### 5.4 统一诊断

```sh
quallens diagnose --project "/path/to/project"
quallens diagnose --compact --project "/path/to/project"
quallens diagnose --project "/path/to/project" --input "/path/to/faultlog.txt"
quallens diagnose --project "/path/to/project" --artifact trace --artifact-input "diagnostics/app.htrace"
```

`diagnose` 固定按无模型执行：工程上下文、静态扫描、资源生命周期、依赖质量，并按输入追加变更影响、崩溃日志或深度分析。结果标记覆盖、发现、证据和缺口。`--compact` 把发现限制为 50 条、证据限制为 20 条（单条 500 字符），供 DSH 等外部 Agent 消费；完整内容仍应使用单项任务。

```sh
quallens diagnose --project . --compact --fault-log diagnostics/freeze.log \
  --freeze-sample diagnostics/samples.txt --freeze-proof diagnostics/build-proof.json --format json
```

`--fault-log` 读取工程内的原始文本日志（最多 2 MiB），与 `--input` 二选一。可追加采样、构建凭据或两者；路径均相对 `--project`。诊断摘要保留采纳状态、补证前后采样数及来源行号。采样可比较时，根因仍可能未确认。

### 5.5 深度分析

```sh
quallens deep sourcemap --project "/path/to/project" --input "diagnostics/crash.log" --map "build/default/intermediates/sourceMap.json"
quallens deep freeze --project "/path/to/project" --input "diagnostics/appfreeze.txt"
quallens deep fd --project "/path/to/project" --input "diagnostics/fd.txt"
quallens deep heap --project "/path/to/project" --input "diagnostics/heap.heapsnapshot"
quallens deep trace --project "/path/to/project" --input "diagnostics/app.htrace"
```

输入文件必须是工程内的普通文件。二进制 `.rawheap` 先用 `quallens heavy rawheap --input diagnostics/heap.rawheap` 转为 `.heapsnapshot`。缺失符号、映射、采样或时间信息时，结果会明确标记为不完整。

`deep trace` 按实际帧预算分别列出帧数和超预算帧数。部分帧预算未知时，不计算全局超预算比例；混合周期不再被表示为单一刷新周期。使用 `--baseline` 对比时，若实际周期与清单声明冲突，结果保持不完整；手动指定的帧预算只用于计算，不能验证设备刷新率。

`deep freeze` 与故障补证均只比较事故前后 30 秒内、时间不同的目标线程栈。深度报告最多展示前 32 份明细；这个展示上限不影响比较。缺少有效事故时间时，深度分析保留可读取的栈供参考，但不判定同期变化。

### 5.6 资料与规则

```sh
quallens docs search "AppFreeze 日志规格"
quallens docs catalog --source builtin
quallens docs read <文档ID> --source builtin
quallens docs generate --file "entry/src/main/ets/components/Foo.ets"
quallens rules catalog
quallens rules read <规则ID>
```

`docs generate --file` 只提取指定文件的组件与方法契约；未选的其他页面不计缺口。文件确实缺失时会报告错误。完整站点仍由 IDE 的组件/方法文档页导出。

资料和规则结果带来源、版本范围和内容哈希。内置资料查询可在开头指定平台，例如 `quallens docs search "OpenHarmony 14800014"`。显式 OpenHarmony 查询只使用标记为 OpenHarmony 的资料；对于本地没有的接口，会返回空结果。查询具体错误码时，直接以该编号为标题的条目优先于正文提及。

### 5.7 质量治理

```sh
quallens govern impact --project "/path/to/project" --changed "entry/src/main/ets/pages/Index.ets"
quallens govern tests --project "/path/to/project" --changed "entry/src/main/ets/pages/Index.ets" --report "reports/junit.xml"
quallens govern privacy --project "/path/to/project"
quallens govern size --project "/path/to/project"
quallens govern dependencies --project "/path/to/project"
quallens govern accessibility --project "/path/to/project"
quallens govern lifecycle --project "/path/to/project"
quallens govern power --project "/path/to/project"
quallens govern release-config --project "/path/to/project"
quallens govern multidevice --project "/path/to/project"
quallens govern app-config --project "/path/to/project"
quallens govern migration --project "/path/to/project"
quallens govern architecture --project "/path/to/project"
quallens govern web-security --project "/path/to/project"
```

十四类治理均为只读分析。`release-config` 读取模块 `build-profile.json5`、`obfuscation-rules.txt` 与 `consumer-rules.txt`，只报告混淆开关、keep 线索和缺口，不修改构建配置；`multidevice` 检查断点、避让区、方向与 `deviceTypes`；`app-config` 检查 `app.json5`/`module.json5` 结构、入口和资源引用；`migration` 输出 V1→V2 清单；`architecture` 检查分层、跨层导入与导入环；`web-security` 检查 ArkWeb 明文、混合内容、JSBridge 与调试开关。报告只给出静态证据和缺口，不替代真实测试、设备交互或功耗测量。

工具按文件和位置排序，每页最多返回 50 条发现，可用 `--limit` 缩小每页。JSON 中 `data.data.findingPage` 给出当前范围、总数、`nextOffset` 和 `key`；继续时保留原命令参数，加 `--offset <nextOffset> --page-key <key>`。输入变化会拒绝续页，请从第一页重新检查。真实扫描缺口仍单独报告。

`govern accessibility --matrix-device phone --matrix-source entry/src/main/ets/pages/Index.ets` 读取待验体验矩阵；两个筛选条件可以单独使用。设备支持 `phone`、`foldable`、`tablet`、`pc`，依模块声明过滤；折叠屏匹配手机声明只表示待验范围。JSON 从 `data.data.matrixPage` 取行、来源和续页 key。保留设备和页面筛选再传 `--offset`、`--page-key`；换筛选条件、修改源码或重新选择产品后须从第一页重读。矩阵每行仍需设备核验。

`govern dependencies` 以同模块或适用的统一锁为依据核对实际安装包，按文件逻辑字节统计。多个模块引用同一物理文件只计一次；缺锁、没有安装目录、链接出工程或读取超限时保留未知，统计不等于磁盘分配空间。

`govern size --product default` 先列出已选产品各模块及 target 的现有工件。用 `--archive <工程内工件路径>` 分析选中的文件；`--report <工程内构建JSON>` 可附上从 `build --format json` 保存的任务回执。历史工件单列，归档哈希不符时不得用旧回执。使用 `--baseline` 及 `--baseline-archive` 对比时，需要匹配产品、模块、target、模式和工具链。ZIP 归档可以核对包内内容；gzip HAR 当前只提供归档字节和哈希。签名、运行和设备安装占用须另行核对。

### 5.7.1 测试执行

```sh
quallens test run --project "/path/to/project" --module entry --type local --coverage true --apply
quallens test run --project "/path/to/project" --module entry --type instrument --coverage true --scope "Suite#case" --apply
```

`test run` 通过固定 `hvigorw test` / `hvigorw onDeviceTest` 执行模块测试，读取模块 `.test/default` 下的 `test_result.txt` 与 `coverageReport.json`，生成 `quallens.tests/1` 报告并写入 `.quallens/reports/tests/`。执行会构建/安装并运行用例，必须 `--apply` 且真实 TTY 批准；`--asan` 只用于 Instrument Test。支持官方 `class=/test=/result=` 记录、JSON 和 PASS/FAIL 文本，并核对官方汇总总数。用例失败返回退出码 1；缺少或过期结果、格式未知、覆盖率生成失败返回 `incomplete`。终端直接展示用例计数、报告路径与下一步建议，完整执行输出保留在 JSON 结果中。

官方覆盖率 JSON 带 BOM、注释行、尾随逗号或尾部多余内容时，会在解析失败后尝试最小清洗与按顶层完整对象切分；采用兜底时报告写入 `coverageRecovery` 说明修复方式。仍然无法解析或不是 Istanbul 结构时保留显式缺口，不用空覆盖率冒充结果。

结果中的 `guidance` 是“下一步动作”而不是新规则：未识别用例、存在失败用例、请求覆盖率但没有可用 Istanbul 数据、本次为设备测试时，会分别给出窄 scope 复现、覆盖率产物核对或设备要求等建议，并保留技能依据（`skill`/`path`/`section`/`hash`）。指引不改变报告状态、覆盖率结论或退出码。

### 5.8 工程接入、同步与构建

```sh
quallens init --project "/path/to/project"
quallens init --project "/path/to/project" --apply
quallens sync --project "/path/to/project" --product default --mode debug
quallens build --project "/path/to/project" --product default --mode debug
```

`init` 默认只展示计划；`--apply` 需要真实终端批准。可用 `--plan-hash` 防止计划漂移。同步和构建只影响本次请求的产品与构建模式。

构建与同步的文本结果先给出可用的错误码、首个可处理的诊断和源码位置。用 `--format json` 查看各步骤、诊断覆盖、进程退出码和输出头尾；诊断被截断不等于构建失败。位置未核验、超时、取消或没有匹配诊断时，结果会如实标注。

首错符合已验证格式时，附离线解释、匹配范围和复验建议；只有错误码时不会直接下结论。历史构建日志可用 `quallens analyze --kind build --input build.log` 只读分析，日志中的源码位置不会自动绑定到当前文件。

### 5.9 设备与日志

```sh
quallens device list
quallens device displays --device "<设备ID>"
quallens emulator list
quallens emulator start --name "设备名称"
quallens emulator stop --name "设备名称"
quallens logs --device "<设备ID>" --bundle "com.example.app"
```

`device displays` 调用 `ui display list` 列出显示器与分辨率，返回的 display ID 可直接用于 `device capture --display`；输出不是 JSON 时保留原文并标记缺口。只接受已连接设备或已有模拟器实例。日志默认最近 60 秒、最多 200 条；上限 2000 条 / 256 KiB；`follow` 最多 300 秒。空日志不证明没有故障。

`quallens crash collect --device "<设备ID>" --bundle "com.example.app"` 使用固定 hdc 命令，默认采集最多 4 份 faultlog。它核对目标包名或 `包名:子进程` 和日志头部归属，按可识别的故障时间优先选取最近记录；无法直接取得匹配日志时回退到 `HiviewFaultLogger`。采集清单写入工程 `.quallens/crash/<时间戳>/capture.json`，包括默认最近 10 分钟按应用 PID 过滤的 hilog、设备型号/API 版本和 bundle dump。`--from`/`--to` 接受秒数或分钟数（如 `600`、`10m`、`30s`），`--to 0` 表示现在。CLI 支持 `log --crash` 时对首份已核对的 faultlog 额外写出 `crash-report.json`；Native 工程位置仅来自故障线程。设备缺失、权限不足或日志为空返回 `incomplete`；不执行用户提供的 shell，不伪造采集成功。

### 5.10 报告与 Agent

```sh
quallens report summary --input "run.json"
quallens report summary --input "scan.json" --rule-id ARKUI-LIST-UNSTABLE-KEY
quallens agent --project "/path/to/project" --prompt "分析当前检查结果"
quallens agent --project "/path/to/project" --prompt "分析当前检查结果" --events
```

Agent 需要模型配置。没有模型时仍可使用 `scan`、`diagnose`、`docs`、`rules` 和 `deep`。

规则 ID 必须完整匹配。这个视图保留原扫描状态、范围和缺口，不重新执行扫描，也不能归档成扫描或用于质量门禁。旧报告没有附加说明时仍可查看发现、版本及来源。故障知识仍用 `rules catalog` 和 `rules read`。

### 5.11 线程记录

```sh
quallens threads list --project "/path/to/project"
quallens threads prune --project "/path/to/project" --older-than 7
```

`threads list` 区分会话线程与临时线程（`external-*`、`ide-tool-*`）并返回数量与体积；`threads prune` 只清理超过保留期的临时线程，默认只返回计划，`--apply` 需真实终端批准，会话目录不会被自动删除。

### 5.12 上架审核自查

```sh
quallens appgallery rules --limit 49
quallens appgallery rule AG-PR-02
quallens appgallery check --project "/path/to/project" --output ".quallens/reports/review"
quallens appgallery check --artifact "entry/build/default/outputs/default/entry-default-signed.hap"
quallens appgallery check --metadata "quallens.appgallery.json5" --privacy-policy "docs/privacy.md" --screenshots "docs/screenshots" --portfolio "quallens.apps.json5"
quallens appgallery check --capture --device "emulator-5554" --labels "首页,设置,详情"
quallens appgallery check --ai
```

审核包含 49 条来源可定位的规则，按应用价值、同质化、用户权益、应用信息、隐私、发布流程和素材七个维度展示。扫描从当前产品入口沿模块依赖链进行，默认排除开发、测试和 fixture 模块；自动发现 `entry/build/default/outputs/default` 下的 HAP。默认只做本地分析；`completed` 仅表示扫描执行完成，人工项和材料缺口单独展示，不代表通过华为审核。

`--ai` 只使用已选择的默认模型，未选择时仍生成本地结果，返回 `MODEL_REQUIRED` 和退出码 2。Key 不会写入工程配置或报告。

`--capture` 会先在已连接设备/模拟器上启动应用并抓图，再把工程内截图路径作为 `screenshots` 参与预检；不能与 `--screenshots` 同时使用。抓图需要真实 TTY 批准。系统隐私/权限弹窗不在应用 `ui layout` 的可访问树里，工具点不到；如果首屏停在隐私弹窗或启动检查失败，命令会阻止预检并提示先在设备上手动同意，再用 `--no-launch` 重试。

材料路径必须是工程内的规范相对路径，拒绝符号链接和凭据文件。元数据与应用清单各最多 256 KiB，隐私政策最多 1 MiB；截图路径最多 20 项，每个目录最多列出 200 项、单张最多 10 MiB。当前核对图片头、截图数量/重复、图标引用和 HAP `module.json` 发布标记；视觉内容、交互、市场状态和材料真实性需人工核验。元数据格式见 [上架审核材料指南](appgallery.md)。

`--output` 输出同源的 `appgallery.json`、`appgallery.md`、`appgallery.sarif` 和 `appgallery-checklist.md`，导出前重新核对输入身份。导出目录不能覆盖输入材料或位于截图目录中。完整报告受管产物最多 8 MiB；超过终端观察上限时明确标记截断，使用导出文件读取全量发现。

### 原生 ArkUI 组件生成

```sh
quallens design component --project "/path/to/project" --name DeviceField --template form-field
quallens design component --project "/path/to/project" --name DeviceField --template form-field --apply --preview-hash "<previewHash>"
```

离线模板包括 `empty-state`（空态）、`list-item`（可操作列表项）和 `form-field`（表单字段）。存在多个产品时通过 `--product` 明确目标。可选 `--contract <designId|合同路径> --page <路由或标题> --component <合同中声明的组件>`，生成内容仍采用选定的原生模板。模板使用标准 ArkUI 和 V2 状态，不需要模型。局部文本可传资源；`form-field` 的可访问标签用已本地化的字符串传入。空态与表单字段使用目标唯一 entry 模块中浅色、深色对比度均至少 4.5:1 的语义文字及背景资源。未找到符合条件的配色时使用系统外观；列表按钮保留系统交互状态。

预览只显示两个新文件，`--apply` 必须在真实终端确认后才写入 `.quallens/artifacts/native-component/<id>`。工程已有同名组件或示例时，请更换名称。将源文件和示例移到同一源码目录并用目标 SDK 编译；生成状态不代表编译通过。

### 5.13 设计审阅

```sh
quallens design preview --project "/path/to/project" --output design-review
quallens design preview --project "/path/to/project" --pages "pages/Index,Detail"
quallens design preview --project "/path/to/project" --include-tests --pages "TestPage"
quallens design preview --project "/path/to/project" --evidence "design-evidence.json" --contract "<designId|合同路径>" --baseline
quallens design verify --project "/path/to/project" --device "emulator-5554" --density 480 --apply
quallens design verify --project "/path/to/project" --device "QualLensFoldVerify" --fold "open,half-open,close" --apply
quallens design verify --project "/path/to/project" --device "emulator-5554" --theme both --labels "首页,设置" --apply
```

`--pages` 支持半角逗号、全角逗号和换行。未指定时审阅产品页；指定后只审命中的页面，全未命中时保留空范围和未命中清单。默认排除测试源，只有显式加 `--include-tests` 才计入测试页；该范围不作为发布产品的覆盖证明。

设计审阅不需要模型。`--output` 输出 `design-review.html`、`design-review.md` 和 `design-review.json`，同时写入 `.quallens/artifacts/design-review/<runId>`。报告覆盖主题与对比度、Token、排版、热区、无障碍、本地化、响应式、安全区、弹窗、列表、返回路径、页面状态、材质范围与降级、页签密度、提交处理中状态和握姿可达；同一规则的多处发现聚合为问题组，并给出 H7 依据、影响、整改建议、复检方法和运行验证清单。规则覆盖只统计触发结构真实出现的文件，未出现材质或可交互节点时对应规则为不适用；字号底线按目标设备分别判定。

`--evidence` 读取项目内的 `quallens.design-evidence/1.0` 文件；缺省读取 `.quallens/design-evidence.json`。验证记录只有在目标设备类型、采集时间、源码指纹 `audit.sourceHash` 和所用合同时的 `audit.contractHash` 均对应本次审阅时，才参与已通过/失败计数。记录指纹前需确认运行包确实由对应输入构建。单次 `design verify` 的布局记录没有这类绑定时仍可查阅，但保留待验证状态；运行结果不会把静态发现改为通过。`--contract` 接受 `design-contract.json`、UI 设计规格 JSON 或 designId，对比页面、状态和组件。`--baseline` 复用 `.quallens/baseline.json`，只保留新增发现，报告仍显示抑制数量。

整改后用相同产品、页面、设备和合同再执行 `quallens design preview --project <工程> --previous <上次的-runId>`。`audit.comparison` 以及导出的审阅报告显示新增、仍存在和本次未检出。完整审阅且未使用抑制基线才可对照；旧报告不可读或审阅范围变化时会说明原因。本次未检出不等于已复验修复。

`design verify` 需要 `--apply` 与真实 TTY 批准：在已连接设备或模拟器上读取 `ui layout`，只断言布局能证明的事实（可点击节点越界、零尺寸热区、缺少可读名称、落在状态栏/导航条区域；提供密度时再判定 40vp 热区），把结果写入 `.quallens/design-evidence.json`，不声称读屏、对比度或动效通过。密度优先取 `--density`，其次尝试 SDK 自带 `hdc shell wm density`，都没有时明确标记“热区未判定”。

`--labels "首页,详情"` 会先用 `ui find`/`ui click` 逐页进入再采集，最多 8 项。每次采集都先确认前台是应用：锁屏、桌面或前台为空时不写入任何“通过”证据；点击后界面与已采集页面完全相同则不计为独立页面，并在 `missing` 说明。多页证据按“任一页失败即失败、未出现的检查项不补通过”聚合。

`--theme light|dark|both` 先切换 `device viewmode` 再采集，`both` 先浅后深，结束后恢复设备原主题；读不到原主题时不恢复，并在 `deviceNotes` 说明需要手动确认。证据条目记录 `theme`，深浅两套各自去重，不会因为布局 dump 相同而互相吞掉。缺少 `device viewmode` 时该主题不采集并在 `missing` 说明。

`--fold` 只对 `foldable`、`2in1 foldable` 与 `triplefold` 模拟器生效：逐状态调用 `emulator fold`，等待布局连续两次 dump 一致后采集首屏，最后恢复展开态再执行 `--labels` 导航；证据条目记录 `state`，跨状态同样按“任一失败即失败”聚合。真机、手机模拟器或不支持的折叠状态不会伪造成通过，而是在 `missing` 说明。

采集等待使用布局稳定判定而不是固定延时：点击后轮询 `ui layout`，连续两次结果一致才截图；入口未出现时先 `ui wait <selector>` 再 `ui find`。首屏若被系统弹窗遮挡，`ui window list --all` 会把它记为缺口，不把弹窗当成应用页面。

对话式 UI 设计在 DevEco 工作台中使用 `/design` 完成，不属于 CLI 固定任务；生成预览 HTML、说明文档 HTML、说明文档 Markdown、规格 JSON 与 `design-contract.json`，受管产物位于 `.quallens/artifacts/ui-design/<designId>`。`palette: "project"` 会读取工程 `base/element/color.json` 的真实品牌色，而不是内置色板。

有结构化规格时，可离线执行 `quallens design generate --project <工程> --input revision.json`。如只改某一页，输入 `parentDesignId`、`targetPageId`，以及完整的 `spec`（其 `id` 必须与 `targetPageId` 一致）。新版本保留旧版本的其它页面、流程、预览设置和配色；原版本仍可打开。要修改整套设计的设置，请生成整套版本。

### 5.14 发布素材

```sh
# 默认抓图：在已连接的模拟器/真机上启动应用，抓首屏，再按页面入口逐页抓图
quallens assets poster --project "/path/to/project" \
  --device "emulator-5554" --labels "首页,设置,详情" --theme both --output assets
# 已有截图时显式传入；加 --no-capture 可避免抓图
quallens assets poster --project "/path/to/project" \
  --shots "shots/home.png,shots/detail.png,shots/settings.png" --theme both --output assets
# 深色截图与浅色截图一一对应
quallens assets poster --project "/path/to/project" \
  --shots "shots/01.png,shots/02.png,shots/03.png" \
  --dark-shots "shots/01-dark.png,shots/02-dark.png,shots/03-dark.png" \
  --title "更快找到问题" --subtitle "本地优先的鸿蒙质量证据" \
  --annotations "发现问题,定位证据,完成整改" --devices phone,tablet,pc --output assets
# 单独抓图，返回工程内相对路径
quallens device capture --project "/path/to/project" --device "emulator-5554" --labels "首页,设置" --apply
# 一次抓浅色与深色两套，并在抓图前清空应用数据
quallens device capture --project "/path/to/project" --device "emulator-5554" \
  --labels "首页,设置" --theme both --reset-state clear-data --apply
quallens assets validate --project "/path/to/project" --shots "shots/01.png,shots/02.png,shots/03.png"
```

`assets poster` 默认是抓图优先：没有 `--shots` 且没有 `--no-capture` 时，先在已连接的模拟器或真机上启动应用，抓首屏，再按 `--labels` 的页面入口逐页点击截图；每个 label 一页，首屏自动一页。抓图属于设备写操作，需要真实 TTY 批准；非交互环境请用 `--shots` 提供已有截图，或先运行 `quallens device capture --apply` 再传路径。`--device` 留空时要求当前只有一个可用设备；`--no-launch` 只抓当前屏幕，不启动应用。

抓图默认**复用已安装的应用**，只有显式加 `--reinstall` 才会先卸载再安装。`--theme light|dark|both` 一次产出对应主题的截图，文件名带 `light-`/`dark-` 前缀，结果里每张图带 `theme`；`assets poster --theme both` 会自动把两套拆成 `--shots` 与 `--dark-shots`，不再要求手工准备深色截图。`--reset-state stop|clear-data` 在启动前停止应用或清空应用数据，让首屏是真实首屏（`clear-data` 会重新触发系统隐私弹窗）。`--display <ID>` 把截图指向指定显示器。卸载会清掉应用数据，系统隐私弹窗每次都会重新出现，所以默认不卸载：在设备上手动同意一次后，后续抓图就能拿到干净首屏。`device capture`、`assets poster`、`appgallery check` 都支持同一个 `--reinstall`。

系统以 `9568332` 拒绝覆盖安装时，抓图及设计设备核验停止，不将现有应用的画面用作新构建的证据。要保留现有应用数据，请用与已安装应用同签名的 HAP 重试。

抓图默认开启采集守卫：先唤醒并解锁设备，锁定屏幕旋转并把息屏超时延长到 10 分钟，结束后恢复为自动旋转与 30000ms。旋转锁定与息屏超时在官方 CLI 里没有读取接口，原值不可读，结果会在 `deviceNotes` 明确写出改过什么；`--no-stabilize` 可完全跳过这两项。

系统隐私/权限弹窗不在应用 `ui layout` 的可访问树里，`ui find`/`ui click` 点不到；如果首屏停在隐私弹窗，或抓图返回“应用启动后崩溃/未完成/空白屏”，命令会阻止生成并提示先在设备上手动同意，再用 `--no-launch` 重试。

`assets` 只产出按设备出图的宣传海报：手机 1080×1920、平板 1920×1280、电脑 1920×1080，每页截图一张海报，深浅两套各自独立计数。每设备需 3–10 页；`--dark-shots` 与 `--shots` 一一对应，缺省时深色海报复用同页浅色截图；只给 `--dark-shots` 且 `--theme dark` 时可生成纯深色系列。`--annotations` 最多 10 项，按页顺序显示；抓图时未显式提供 annotations 会用 `--labels` 作为每页标注。`--logo` 是通用 Logo，`--logo-light`/`--logo-dark` 提供明暗主题版本；三者都接受工程内 PNG/JPEG 相对路径，最多 5 MiB。`--font-scale` 支持 0.8–2.0，`--font` 指定海报字体，`--surface` 参与海报底色混合，`--locale` 选择 zh-CN 或 en 文案；`--accent` 留空时读取工程 `color.json` 的品牌色，其次取应用图标平均色。

截图、Logo、SVG、HTML、Markdown、manifest、`upload-checklist.md` 和规格 JSON 都写入 `.quallens/artifacts/assets/<runId>`；Bridge 结果只返回受管产物引用，不内联图片 Base64。`--output` 导出受管目录、原始输入副本，并按设备分目录输出同名 PNG。PNG 优先使用 Chrome/Edge 无头浏览器，macOS 回退 `sips`，Linux 回退 `rsvg-convert`/ImageMagick。标题超过 8 字、副标题超过 20 字、文案与设备重叠、对比度低于 4.5:1、截图重复或页数不足都会形成明确缺口；命令不会自动上传或发布。

### 5.15 功能验证

```sh
quallens verify run --project "/path/to/project" --device "emulator-5554" \
  --test-plan "打开首页，点击设置，确认出现主题选项" --apply
quallens verify run --project "/path/to/project" --plan-file plan.md --apply
quallens verify run --project "/path/to/project" --test-plan "刷新首页，确认出现离线提示" \
  --network 3 --location "39.9042,116.4074" --apply
```

`verify run` 把自然语言测试计划交给设备上的 UI 验证引擎执行，返回步骤结果、设备日志与截图，写入 `.quallens/verify/<校验ID>/`；设备日志落盘前脱敏。它需要多模态模型：未配置时返回 `incomplete` 并给出 `devecocli verify init` 配置指引，不把“没有模型”当成验证失败。

结论只有五类：`passed`、`failed`、`unsupported`、`invalid-plan`、`incomplete`。只有 `verification_failed` 记为未通过；`unsupported`、`invalid_plan`、`execution_error`、`inconclusive` 与缺少 `failType` 一律保持 `incomplete`，不升级为失败。退出码：通过 `0`、未通过 `1`、其他 `2`。`--bundle` 缺省时从 `AppScope/app.json5` 读取；`--log-keywords` 过滤设备日志；`--no-fresh-start` 复用当前应用状态。

`--network <场景ID>` 在测试计划前启用弱网场景，结束后 `device network-sim stop`；`--location "纬度,经度"` 启用模拟定位，结束后 `device location disable`。两者都会写进 `preconditions`，任一未能启用会进入 `missing`，不会静默降级成“真实网络/真实定位”。

### 5.16 官方检测服务（DevEco Testing）

```sh
quallens test service list
quallens test service run --service MemLeakTest --bundle "com.example.app" \
  --device "emulator-5554" --duration 10 --apply
quallens test service run --service StandardTest --bundle "com.example.app" \
  --type performance,stability --duration 10 --apply
```

`test service list` 只读列出服务与安装状态，不需要批准；`test service run` 需要 DevEco Testing 客户端与 `devecocli` 登录，属于设备写操作，需要 `--apply` 与真实 TTY 批准。

**退出码 0 不代表通过。** 服务失败时客户端仍返回 0，因此命令只承认两类可观察事实：出现 `[ERROR]` 或错误码记为 `failed`；出现 `[REPORT]` 报告目录记为 `inconclusive`，返回 `taskId`、`reportDir`、报告目录内文件名与大小（最多 40 个），并明确提示“服务结论需读取报告”。两者都没有时记为 `incomplete`。`inconclusive` 与 `incomplete` 的退出码都是 `2`，不会让 CI 误判为通过。

`--duration` 为分钟（1–1440），`--type` 只接受逗号分隔的小写类型（如 `performance,stability`）；其它服务专属参数请直接使用 `devecocli testing run`。服务未安装、未登录或地区不支持时，命令返回明确的不可用或失败原因，不伪造报告。

### 5.17 设备环境与模拟器

```sh
quallens device network list
quallens device network start --id 3 --device "emulator-5554" --apply
quallens device network stop --apply
quallens device location set --lat 39.9042 --lng 116.4074 --apply
quallens device location clear --apply
quallens emulator create "phone-api26" --image-root "/opt/emulator/images/26" --apply
```

`device network list` 只读列出场景与 ID，不需要批准；`device network start|stop` 与 `device location set|clear` 透传 `device network-sim`、`device location`，修改的是设备全局状态，必须带 `--apply` 并在真实终端批准（`stop`/`clear` 这类恢复动作同样需要批准）。`emulator create` 只使用本地已下载镜像，不下载镜像，创建后在模拟器列表里确认实例存在才返回 `completed`。

`emulator create` 支持 `--screen-profile`、`--storage`（GB，2–1023）、`--memory`（GB，2–32）与 `--force`；名称、镜像路径和数值都在进入 CLI 前校验，不拼接 shell。

### 5.18 MCP 服务

```sh
quallens serve mcp --project "/path/to/project"
```

`serve mcp` 以 stdio 启动 JSON-RPC 2.0 的 MCP 服务，支持 `initialize`、`tools/list`、`tools/call`、`ping`、`shutdown`、`resources/list`、`resources/read` 与 `prompts/list`（提示模板列表为空）。资源提供当前工程上下文与最近报告。客户端配置示例：

```json
{
  "mcpServers": {
    "quallens": { "command": "quallens", "args": ["serve", "mcp", "--project", "/path/to/project"] }
  }
}
```

只暴露 `effect: read` 的工具（静态检查、故障事实、知识检索、设计审阅、治理分析、设备列举等），工具名把 `.` 换成 `_`，例如 `quality.projectScan` → `quality_projectScan`。**抓图、验证、修复、构建等写操作不会出现在工具列表里**：MCP 客户端无法完成真实 TTY 审批，写操作仍需在终端用 CLI 执行。`tools/call` 返回 `content` 文本数组，`isError` 只在 `failed` 时为 true；`incomplete` 会保留在文本载荷的 `status` 与 `missing` 中，不会升级为成功。

- 无效请求对象（包括 JSON `null`、数组或非法字段类型）返回 JSON-RPC `-32600`，不会使服务退出；JSON 语法错误返回 `-32700`。
- 工具调用和资源读取共用一条 FIFO 宿主通道，排队与执行中的请求合计最多 64 个；超出返回 `-32603`。`ping`、工具目录和取消通知不等待这条通道。
- 客户端发送 `notifications/cancelled`，在 `params.requestId` 中填写目标 `tools/call` 的请求 ID。排队中的调用不会再执行，执行中的调用收到取消信号；取消以 `-32800` 响应，不影响其他请求，也不发布迟到的成功结果。未知或已结束 ID 的取消是无操作；重复在途工具 ID 返回 `-32600`。
- 正常 stdin EOF 会等待已受理请求完成；`shutdown` 或 SIGINT/SIGTERM 则终止排队和在途工作、结束输入等待并释放宿主。取消不回滚已产生的只读观察，仍不允许写操作或绕过审批。

MCP 服务只写 stdout 的 JSON-RPC 帧，不会在末尾追加 CLI 结果帧；日志与错误写 stderr。

## 6. 审批与安全

带副作用的命令先展示动作、对象、请求 ID 和有效期。批准必须输入当次请求 ID；管道、重定向和外部 Agent 不能自动批准。

QualLens 不提供任意 Shell 执行，不自动写业务源码（安全修复除外），不跨文件修复，不自动提交或推送。

## 7. 配置

工程规则、记忆与工具配置位于工程 `.quallens/agent/config.json`；模型设置与 IDE 共用，保存在当前用户的本机目录。常用环境变量：

| 环境变量 | 用途 |
|---|---|
| `QUALLENS_NODE` | 显式 Node 可执行文件 |
| `QUALLENS_DEVECO_CLI` | 显式 DevEco CLI |
| `DEVECO_HOME` | DevEco 宿主目录 |
| `DEVECO_SDK_HOME` | HarmonyOS SDK |

模型配置示例：

```json
{
  "defaultModelId": "local",
  "models": [{
    "id": "local",
    "name": "本地模型",
    "provider": {
      "type": "local",
      "endpoint": "http://127.0.0.1:11434/v1",
      "model": "qwen3",
      "capabilities": { "tools": true, "reasoning": true, "contextTokens": 32768 }
    }
  }]
}
```

远端支持 DeepSeek 官方 HTTPS、OpenAI Chat 与 Anthropic Messages，后二者支持自定义 HTTPS 基础地址。本地使用数字回环，无认证服务可留空。Key 按协议和规范化 API 地址存储，旧 Key 需重新录入一次。

```sh
quallens model settings status
quallens model settings save --input models.json --revision 0 --apply
quallens model settings set --model deepseek-flash --apply
quallens probe
quallens model list --model deepseek-flash
quallens agent --prompt '检查当前工程' --reasoning high --conversation <会话UUID>
quallens context compact <会话UUID>
```

保存前以 `status` 返回的修订号为准；`models.json` 只含模型参数。Key 在真实终端中无回显输入；`clear --apply` 清除所选模型对应地址的共用 Key。要导入旧工程的模型参数，先运行 `model settings import` 预览，再附上该修订号和 `--apply`。全局默认项为空时，`probe` 需显式选择模型。故障复核继续按次批准；DSH 缺 Key 或无法读取本机设置时保留规则结果。

### 7.1 全局记忆、项目记忆与候选

```sh
quallens memory show --project "/path/to/project"
quallens memory path --scope global
quallens memory path --scope project
quallens memory migrate --project "/path/to/project" --apply
quallens memory sync --target codex --apply
quallens memory learnings --project "/path/to/project"
quallens memory review memory --project "/path/to/project"
quallens evolution list --project "/path/to/project"
```

`memory show` 展示全局/项目记忆、规则与预算状态；`memory path` 输出可直接编辑的文件路径；`memory migrate` 把旧 `config.memory` 和用户全局规则迁移到可编辑文件；`memory sync` 把 `~/.agents/AGENTS.md` 的个人风格显式同步到 Codex/Claude/Cursor/Copilot 全局文件，默认只预览，`--apply` 需真实终端确认。`memory learnings` 展示本机报告经验及来源。复核默认仅预览，应用仍需真实终端确认。

从 0.8.8 起，手改项目 Markdown 后，`memory show` 的 `projectKnowledge.reconciliation` 为 `needed` 时，已改内容不会直接进入会话。用 `memory review memory` 核对预览里的 `fileReview.text`，确认为本次工程知识后再加 `--apply`；审批期间文件再次变化会拒绝保存。未改的已拒绝或过期条目继续保留原状态。超过 200 条或字节上限时，先将不再使用的内容备份到工程记忆路径以外，再从受管 Markdown 移除并复核；系统不会自动淘汰。

全局个人风格跨工程生效，项目 `AGENTS.md`/嵌套 `AGENTS.md` 作为团队法则优先于个人风格；项目知识保存在 `.quallens/agent/memory/project.md`，可手动编辑。记忆默认开启，任务完成后由当前模型静默提取项目知识并写入 auto 区，保留审计与撤销；没有模型时跳过。标准预算 32 KiB（团队法则 12 + 个人风格 4 + 项目知识 12 + 经验 2 + 候选 2），紧凑 16 KiB，最小 8 KiB；单条最多 2 KiB，自动每次最多 3 条 / 3 KiB。来源变化、隐私内容或未确认候选不注入，不授予工具权限。

## 8. 数据与隐私

- 质量报告：`.quallens/runs/`，最多 100 份。
- 深度分析输出：`.quallens/analysis/`，最多 32 次 / 512 MiB。
- 修复备份：`.quallens/fix-backups/`，最多 20 份。
- 工程记忆与规则：`.quallens/agent/`。
- 默认不上传源码、日志或报告；配置远程模型后，脱敏上下文会发送到所选服务。

## 9. 故障排查

**`NODE_VERSION` 错误**

升级到 Node.js 22 或更高版本。

**找不到 DevEco CLI 或 SDK**

执行 `quallens doctor`。缺少 DevEco CLI 时运行 `quallens environment install --apply` 安装推荐稳定版；也可以设置 `QUALLENS_DEVECO_CLI` 指定已有版本。SDK 仍通过 `DEVECO_HOME` 或 `DEVECO_SDK_HOME` 配置。

**工程未被识别**

确认 `--project` 指向包含 `build-profile.json5`、`oh-package.json5`、`hvigorfile.ts` 和 `AppScope/app.json5` 的工程根。

**结果不完整**

查看 `missing`、`coverage` 和 `gaps`。缺失解析器、SDK、符号、设备或证据时，QualLens 不会补造结论。

**无法批准**

审批需要真实交互终端。在 CI、管道或外部 Agent 中，副作用命令保持待批准状态。

**日志为空**

确认设备、bundle 和时间范围正确。空日志只说明本次过滤范围没有记录，不证明没有故障。

## 10. 错误码

```sh
quallens explain PROJECT_PATH
```

输出错误码含义、下一步动作与相关命令。常见码与按前缀归类的说明见[错误码目录](../errors.md)；退出码为 `0` 完成、`1` 失败、`2` 不完整或待批准、`130` 取消。

## 11. 当前限制

- Windows 使用 `taskkill /pid <pid> /T /F` 关闭进程树；代码路径已接入，实机验证待补。
- API20 设备运行需要在目标设备上单独确认。
- 静态扫描、Heap 增长、帧耗时和 Native 栈候选不能独立证明业务根因。
- 功耗、FD 申请栈和服务卡片渲染需要设备侧证据。
- 深层分析有输入数量、单文件大小和总大小限制，超出时返回不完整。
- DevEco Testing 只解析 `[ERROR]`、错误码与 `[REPORT]` 等可观察标记，不解析服务报告正文；报告结论仍需人工或后续能力读取。
- 屏幕旋转锁定与息屏超时没有读取接口，抓图结束后恢复的是固定值（自动旋转、30000ms），原值不可知。
- `serve mcp` 只暴露只读工具；抓图、验证、修复与构建必须回到终端完成真实 TTY 审批。
- 弱网、模拟定位、模拟器创建与多显示器都依赖已安装的 DevEco CLI 能力；探测不到时返回缺口，不回退到伪造结果。
