# OHMate

面向 HarmonyOS 开发者的本地质量工具。DevEco 原生工作台、命令行与外部 Agent 共用 ArkTS 扫描、故障事实分析、离线知识、受控工具链及 Agent Runtime；应用内 Debug Kit 提供现场采集，Hvigor 插件负责接入和生产门禁。

当前源码版本 **0.1.0**。模型可选；没有模型也能扫描、检索资料、检查工具及使用经批准的同步、构建、日志能力。TRAE 模型通道已移除，原有知识来源保留。下文区分源码能力、验证范围和后续项，不将构建成功当作设备或模型准确率验收。

## 可以做什么

| 能力 | 当前实现 | 使用边界 |
|---|---|---|
| ArkTS/ArkUI 扫描 | 真实 ETS AST、SDK 声明、工程/文件扫描、原生 Inspection 与安全修复预览 | 缺解析器或上下文返回不完整；静态风险不代表实测卡顿 |
| 组件文档 | 源码契约、说明和示例、离线 HTML/Markdown/JSON、DevEco Previewer | 示例带 @Entry/@Preview；方法点击调用；未知 API 不补造 |
| 故障与诊断 | JS/Native 事实、规则候选、可选模型 Top1；Freeze 事件、线程和资源观察；显式关联当前源码 | Freeze 不输出已确认根因；源码关联不证明故障构建一致 |
| 内置知识 | 分块倒排索引、目录/检索/按行读取、错误码与 API 资料 | 带来源/hash/版本；资料命中不等于检测器覆盖或现场根因 |
| DevEco 工具链 | Node/Studio/CLT/SDK/CLI 发现、ohpm 同步、Hvigor 构建、hdc 设备、有界 hilog、已有模拟器启停 | 只执行已登记命令，不提供任意 Shell；按实际版本探测能力 |
| 本机 DevEco 文档 | 可选使用已安装的本地文档引擎 | 与内置知识分开；当前核对版本1.3.5，缺包不自动下载 |
| Agent 工作台 | 工具循环、补充输入、独立取消、审批、历史、证据和恢复 | 每工程单个 Agent；拒绝/不完整工具不能被最终回答升级为完成 |
| Skill/MCP/扩展 | 内置7个工作流、逐步加载、声明式扩展安装/启停、stdio MCP Client/Server | 安装、启用、启动分别处理；权限不由 Skill 或 MCP 声明授予 |
| 记忆与改进 | 工程记忆/规则、来源失效检测、候选提取/回放/确认启用/撤回 | 默认关闭；回放只证明确定性观察可复现，不证明建议正确 |
| 外部 Agent | Codex 工程 Skill/MCP 接入；Qoder 原生格式导出；通用目录导出 | Codex 0.142.5 实测加载与调用；Qoder宿主待验；Agent 不加载 IDE JAR |
| Debug Kit/接入 | CPU/PSS/VM堆、绘制回调、业务计时、Heap、系统事件；接入 Diff/事务/恢复 | 依赖设备/API；生产产品排除 Kit，缺门禁证据阻断 |
| 脚手架 | 名称/API/设备/目标检查及官方创建命令预览 | **仅预览**，不自动创建工程 |

## 快速开始

### 构建与产物

源码构建需要 Node.js 22+、pnpm 8.15.9、DevEco 261 SDK 和官方 `devecocli` API26 工具链。仓库使用 Gradle Wrapper 9.1.0、Kotlin 2.2.0、JVM21。macOS 默认宿主路径为 `/Applications/DevEco-Studio.app/Contents`，可用 `DEVECO_HOME` 指定。

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build:dist
```

`dist/ohmate-0.1.0/` 生成以下文件，所有资源来自同一次构建：

| 文件 | 用途 |
|---|---|
| `ohmate-deveco-plugin-0.1.0.zip` | DevEco 原生插件 |
| `ohmate-debug-kit-0.1.0.har` | 最低 API20 的 byteCodeHar |
| `ohmate-integration-0.1.0.zip` | 无 IDE 接入资源 |
| `ohmate-cli-0.1.0.zip` | CLI；与无 IDE 接入包使用相同 manifest |
| `ohmate-agent-integration-0.1.0.zip` | 离线 `runtime/` 与宿主接入说明，解包后生成实际宿主资源 |
| `checksums.json`、`SHA256SUMS` | 包校验值、manifest 与运行入口身份 |

打包校验实际 ZIP/JAR/HAR 内容、版本、最低 API、字节码标记和逐文件 SHA-256，保留运行时依赖许可原文。Node、SDK、DevEco CLI 不随包分发。构建和打包无需设备签名；目前构建/工具执行验证基于 macOS，Windows 执行明确阻断。

### DevEco IDE

通过 DevEco 的本地插件安装入口选择插件 ZIP；或在确定安装当前构建时运行：

```sh
pnpm install:ide
```

安装脚本备份旧插件，重启 DevEco 后生效。打开实际 HarmonyOS 工程及 OHMate 工作台，检查工具状态、选择产品，再运行当前文件/工程检查。质量检查与 Debug Kit 可独立接入，先审阅 Diff，再分别应用、同步、构建；应用完成不代表构建成功。

工作台提供任务/历史、输入、审批和证据；设置包含模型、工具、记忆、规则、关于。工具页进入知识、设备/日志、本机文档、扩展和脚手架预览。当前附件仅支持显式导入有界 UTF-8 文本/Markdown/日志；图片、PDF、音视频和思考强度尚不开放。

标题和全局操作使用 DevEco 工具窗标题栏，子页共用返回入口。组件文档可直接打开 Previewer；`ohmateVerifyExamples` 对生成示例临时登记页面并编译，结果回写站点和机器清单，未编译内容保持未验证。

### CLI

源码构建后从仓库根执行；使用 CLI ZIP 时解包后将入口换为实际 `ohmate.mjs` 路径：

```sh
node build/node/ohmate.mjs --version
node build/node/ohmate.mjs --help
node build/node/ohmate.mjs doctor
node build/node/ohmate.mjs docs search "ArkUI 状态管理"
node build/node/ohmate.mjs scan --project "/absolute/path/to/project"
node build/node/ohmate.mjs scan --project "/absolute/path/to/project" --file "entry/src/main/ets/pages/Index.ets"
```

没有发布到 npm 的全局 `ohmate` 安装命令，不使用猜测的包名。帮助、工具发现和内置知识不要求完整 HarmonyOS 工具链；扫描需要真实工程/解析器，构建及设备操作需要对应工具。

普通输出默认 JSON（`schemaVersion: "1.0"`），可加 `--format text`；`agent --events` 为 Bridge2.0 NDJSON，`serve mcp` 仅输出 JSON-RPC。退出码：**0完成、1失败、2不完整/待批准、130取消**。

安装、配置、构建等副作用默认只返回计划或待批准结果；添加 `--apply` 后还需在真实交互终端审阅并输入当次请求ID。没有 `--yes`；非交互运行即使带 `--apply` 也不执行副作用。Agent 工具审批沿用相同策略。

## 命令

公共参数为 `--project <工程绝对路径>`、`--format json|text`；省略工程时使用当前目录。全部选项见 `--help` 返回的 `commandOptions`。

| 入口 | 关键参数/行为 |
|---|---|
| `doctor` | 工具身份与逐能力可用状态 |
| `scan` | `--file` 单文件；省略时扫描真实模块 `src/main/ets`，最多500文件/4MiB |
| `docs catalog` | `--source builtin|deveco`；内置目录可用 `--offset`、`--limit` |
| `docs search <query>` | 默认内置知识；可选 `--source deveco` |
| `docs read <id>` | 使用搜索/目录返回ID；内置支持 `--hash`、`--start`、`--end`，最多200行 |
| `rules catalog` | 版本化故障模式目录；`--offset`、`--limit`（1–100） |
| `rules read <id>` | 现象、条件、根因、定位、修复及样例；可用 `--hash`绑定目录版本 |
| `analyze` | `--input <文本文件或->`、`--kind crash|diagnostics|build`；CLI文本上限32000字节，来源标为用户提供 |
| `agent` | `--prompt`、可选 `--model <配置ID>`、`--skill <来源限定key列表>`、`--thread`、`--events` |
| `sync`、`build` | `--product`、`--mode debug|release`、`--apply`；仅覆盖本次选择 |
| `device list`、`emulator list` | 列出实际设备与已有实例 |
| `emulator start/stop` | `--name <已有实例名>`、`--apply` |
| `logs` | 必须 `--device`、`--bundle`；`--level`、`--tail`、`--from`、`--to`、`--follow`、`--apply` |
| `scaffold preview` | `--name <UpperCamelCase>`、`--target <路径>`；可选 `--api`、`--bundle`、`--device-type` |
| `skills list/show` | `show <来源限定key>`；`--path` 读取已登记引用 |
| `skills/mcp/plugins install` | 本地声明式JSON包；可选 `--path`、`--prefix`；预览后 `--apply` |
| `skills/mcp/plugins enable/disable/remove` | 指定ID；移除扩展前停用，`--target-key`限定卸载消费者 |
| `plugins list/inspect/recover` | 版本/归属/包检查及中断恢复；恢复需审批 |
| `mcp list/check` | `check <id> --apply`批准本次启动/目录检查，退出时关闭 |
| `serve mcp` | 本地 stdio Server，无 HTTP 监听和自动审批工具 |
| `init` | `--skill`/`--mcp`/`--plugin`三选一，`--agent codex|qoder|generic`；非Codex需显式路径 |
| `config show/update` | `update --input <完整配置JSON> --revision <旧revision>`，预览后 `--apply` |
| `memory show/review` | `review memory|rules`；可选 `--sources <工程相对文件列表>`、`--revision` |
| `evolution list/enable/disable` | 查看/控制改进候选功能，默认关闭 |
| `evolution extract` | `--thread`、`--turn`、`--target memory|skill`、`--name`、`--trigger`，可用 `--input`修改建议正文 |
| `evolution replay/activate/reject/withdraw <id>` | 回放、确认启用、拒绝、撤回；每步独立预览/审批 |
| `runtime check/install/use/remove/recover` | 离线受管CLI安装、校验、版本切换和恢复 |

日志默认近60秒、最近200条、I级；`--from`/`--to`表示距当前的秒数，`--follow`为观察时长（最多300秒），上限2000条/256KiB。空结果不能证明无故障。不提供任意 hdc Shell、镜像创建/下载、许可接受或重置。

`agent --events` 的 stdin 可发送 `{"type":"steer","text":"补充内容"}` 或 `{"type":"cancel"}`；补充在工具边界消费。SIGINT/SIGTERM取消本次任务；具体是否执行过副作用以 intent/result 及恢复状态为准。

## Skill、MCP 与外部 Agent

内置7个工作流随包离线分发：质量扫描、组件文档、故障诊断、工具检查、构建验证、Debug Kit 接入、HarmonyOS 文档。目录先加载元数据，再按需加载正文/引用；同名按来源限定key选择，不能提高工具权限。

OHMate内部扩展使用[声明式包契约](./packages/agent-runtime/src/extensions/bundle.ts)，含manifest、Skill正文、MCP与工具声明。`skills install`/`mcp install`是能力过滤入口，输入仍为该JSON包；不直接解压任意第三方ZIP、不运行hook。安装不会启用扩展，启用不会启动MCP。版本/hash、目标归属和收据用于冲突检查、卸载与中断恢复。

外部宿主使用配套包或已构建CLI生成：

```sh
node build/node/ohmate.mjs init --skill --agent codex --project "/absolute/path/to/project"
node build/node/ohmate.mjs init --mcp --agent codex --project "/absolute/path/to/project"
node build/node/ohmate.mjs init --plugin --agent qoder --path "/absolute/path/to/ohmate-qoder" --project "/absolute/path/to/project"
```

这些命令默认只预览。审阅后在用户交互终端添加 `--apply`。Codex Skill写入工程 `.agents/skills/ohmate-*`，MCP只管理 `.codex/config.toml` 中OHMate段；Qoder导出原生manifest、Skill和`.mcp.json`，由 `qoder --plugin-dir`加载。通用导出使用 `--path`。宿主资源绑定当前Node/CLI/工程路径，应在稳定位置执行；移动后需按收据移除并重新生成。

外部 `ohmate-cli` 工作流提供CLI检查、安装预览和调用指引。生成配置不代表宿主加载成功；核对实际Skill目录、MCP `tools/list`及真实调用。CLI/MCP读取磁盘，不会取得IDE未保存Document。Codex原生插件格式尚未实现。

OHMate MCP仅本地stdio，支持2024-11-05、2025-03-26、2025-06-18协议；工具名为`ohmate_`前缀，以目录为准。外部副作用返回`requiresApproval`，需用户在CLI/IDE重新发起并审阅对应动作；不跨会话转移审批。不会输出自批工具或递归转发MCP。

内置DevEco MCP适配当前核对1.3.5。其初始化包含ohpm/Hvigor操作，因此按构建审批；仅登记已校验的只读ArkTS查询。第三方stdio服务独立进程运行，但不是OS沙箱；不支持远程MCP或任意采样授权。

### 受管CLI安装

也可把已下载、已解包的运行资源装入用户级版本目录：

```sh
node build/node/ohmate.mjs runtime install "/absolute/path/to/unpacked-cli" --release 0.1.0 --manifest-hash "<manifest.json的SHA256>"
```

使用发行清单里的确切manifest哈希，预览后添加 `--apply`。默认写入 `~/.ohmate/runtime`；`--home <已存在基目录>`改为该目录下的`.ohmate/runtime`。不下载Node/CLI、不改PATH、不运行npm安装脚本。`runtime check`返回受管启动包装和固定版本入口；`runtime use <hash>`切换后续启动，`runtime remove`仅解除活动版本，保留旧版本供固定路径消费者使用。

## Agent、记忆与本地数据

共享Runtime管理Thread/Turn/Step、工具登记、策略、资源锁、观察产物和有序事件。默认最多10轮/180秒自动执行/100000字符上下文；历史最多12条、合计32000字符，单次模型45秒。审批独立计时。80%上下文软阈值触发裁剪，必要时至多一次派生摘要；原始观察仍按hash保留。

模型不能执行任意Shell、写源码、自批或改权限。审批绑定工程、参数、工具/可执行身份和配置版本；文件或工具变化使旧批准失效。取消、超时和关闭回收本次进程；未确认副作用/清理结果时保留锁与恢复记录，不盲目重放。

| 位置 | 内容 |
|---|---|
| `.ohmate/agent/config.json` | 模型、工具、产品、记忆/规则开关与来源元数据；revision原子保存 |
| `.ohmate/agent/threads/` | 事件、checkpoint、intent/result及观察；不保存隐藏思维链 |
| `.ohmate/agent/extensions/` | 不可变扩展版本、目标收据和事务 |
| `.ohmate/agent/host-config/` | 宿主受管配置段收据，不保存无关宿主配置 |
| `.ohmate/agent/evolution/` | 改进候选、回放和版本状态 |
| `.ohmate/agent/development-exposure.json` | 开发曝光hash，用于独立评测排重 |
| `.ohmate/runs/` | 质量报告历史，最多100份有效报告 |

旧`.idea/ohmate.xml`只读迁移一次，原字节保留；旧TRAE活动模型迁为空，其他模型和用户文本保留。损坏/冲突配置不默认覆盖；历史不会恢复为当前Inspection或门禁缓存。

记忆/规则各保留16KiB正文，默认关闭；新请求核对工程、SDK、规则及显式绑定文件。来源变化后停止注入，可通过复核重新确认。新敏感文本拒绝入库，旧敏感文本保留但不注入。

改进候选从已有completed Agent报告显式提取，核对hash链与真实工具步骤，可编辑正文和触发条件。流程为**提取→确定性只读回放→审阅Diff→批准启用**；支持拒绝抑制与版本撤回。它不自动修改产品源码、权限或用户手写文本；回放通过不代表建议语义或模型准确率达标。取消、拒绝、撤回不清除开发曝光记录。

## 模型与工具配置

设置支持最多16组本地数字回环或DeepSeek官方端点。新工程无模型；“添加DeepSeek”默认地址`https://api.deepseek.com`、模型`deepseek-flash`，需按账号可用模型修改。只允许官方HTTPS根路径或`/v1`，禁止重定向；当前为非流式JSON、关闭thinking。

| 配置 | 作用 |
|---|---|
| `DEVECO_HOME` | 构建宿主`Contents`目录；工具发现也可使用 |
| `DEVECO_CLI_STUDIO_PATH` / `DEVECO_CLI_CLT_PATH` | 显式官方工具链位置 |
| `OHMATE_NODE` / `OHMATE_DEVECO_CLI` | Node/DevEco CLI可执行路径 |
| `OHMATE_ARKTS_PARSER` | 当前工具链ArkTS解析器 |
| `DEVECO_SDK_HOME` | 工具发现使用的SDK目录 |
| `OHMATE_SKILLS_ROOT` | 知识构建输入，默认上一级工作区`.trae/skills` |
| `DEEPSEEK_API_KEY` | Provider调用时读取的环境凭据 |

macOS未设置模型环境凭据时读取钥匙串服务`io.ohmate.deepseek`、账户`default`。凭据不进入表单、工程配置、历史、日志或模型身份。选用DeepSeek会发送脱敏的问题、事实、引用片段和已启用上下文；脱敏不保证移除全部业务敏感内容。确定性能力不调用模型。

OHMate启动的DevEco子进程关闭遥测和更新检查，不传播模型凭据。同步/构建仍可能按工程依赖访问网络，这与离线资料检索不同。

## 知识、检测与 Debug Kit

知识构建收录技能资料及`packages/core/resources/official/{deveco,best-practices,openharmony}`中的官方快照，保留URL、采集时间、hash和版本。运行时使用随包资源，无需连接外部知识服务。非法UTF-8资料保留原字节hash和警告，仅允许替换解码正文检索，不生成结构化问题。错误码需要API/模块/版本消歧。

静态性能覆盖渲染期JSON/同步文件工作、高频回调、空回调、无状态组件机会、已解析组件外部属性、单子项Row、文本/颜色叠层、GridItem尺寸、不规则Grid跳转、瀑布流触底/预取、拖动距离与动画时长。32vp/500ms是内部人工审查策略，不是SDK上限或实测延迟。未知组件、跨文件未知尺寸、截断片段保持不完整；显式`arkui-body`片段保留原文映射且不自动修复。

规则0.6.0还覆盖位图解码缩放、动画驱动布局、生命周期动画、销毁中写状态/异步操作，以及组件定时器和Emitter订阅的清理线索。检查只覆盖当前文件，配对调用存在不能证明所有分支释放；实际内存与帧成本须设备测量。

IDE知识页的“故障规则”及CLI/Agent/MCP的`knowledge.rules`读取同一份内置库。`ohmateFaultRules`生成`.ohmate/reports/fault-rules.json`与同源Markdown；每条包含现象、触发条件、根因、定位方法、修复建议、代码/日志特征、版本、严重度及引用。直接机制、信号、静态风险、人工流程分别计数，样例标明真实节选、官方案例或合成输入。

团队扩展文件为工程根`ohmate.fault-rules.json`，形态为`{"schema":"ohmate.fault-rules/1.0","rules":[...]}`。追加条目使用相同完整字段，ID为`TEAM-*`、`classification="procedure"`、`detector=null`；最多100条/1MiB。扩展提供人工定位知识，不能覆盖内置检测器或执行脚本。新增自动检测仍需修改分析器并增加正反例回归。

Debug Kit提供应用CPU/PSS、当前VM堆、窗口绘制回调、业务计时、Heap快照及启动/主线程/滑动/高CPU/功耗/资源超限系统事件。收到时间、发生时间、会话/构建关联分开核对。HAR最低API20，Heap在API20–23和24+使用不同入口；消费产品target/compatible均须达到20，不自动提高API。

质量与Kit接入独立；release/生产产品在内存构建配置中排除Kit。ReleaseGuard在打包后、签名前核对有效依赖图、资源、反汇编与内容身份，缺证据阻断。模拟器不能代替真机性能、API20或Heap/Profiler验证。

## 验证

唯一持久HarmonyOS验证工程为`packages/OHMateDebugKit`，含HAR、Entry消费者、Instrument Test和`validation/`。不另建工程；普通文件系统故障fixture不作为设备或HarmonyOS工程证据。

```sh
pnpm check
node packages/OHMateDebugKit/validation/run.mjs --list
node packages/OHMateDebugKit/validation/run.mjs
node packages/OHMateDebugKit/validation/run.mjs repair.mjs
node packages/OHMateDebugKit/validation/run.mjs rules.mjs
node packages/OHMateDebugKit/validation/run.mjs panel.mjs
node packages/OHMateDebugKit/validation/run.mjs docs.mjs --live-build
node packages/OHMateDebugKit/validation/run.mjs agent-runtime.mjs
node packages/OHMateDebugKit/validation/run.mjs cli.mjs
node packages/OHMateDebugKit/validation/run.mjs bridge.mjs --native
node packages/OHMateDebugKit/validation/run.mjs distribution.mjs
node packages/OHMateDebugKit/validation/run.mjs agent-integrations.mjs --live-codex-host
node scripts/gradle.mjs validateModelMigration validateSessionInteraction validateNativeComponents validateBundleResources
```

`--list`输出需求/入口/环境门槛；省略入口只运行基础回归，**不表示全部用例**。发行验证需先构建`build/node`。MCP、安装、记忆、改进、工具链等入口见[覆盖矩阵](./packages/OHMateDebugKit/validation/coverage.json)。协议替身只验证故障边界；Swing组件检查不能代替真实IDE、IME、读屏或Undo/Redo。

消费HAP首页启用采集后，`FaultLab`提供六类有界性能负载、九类需确认的JS崩溃，以及列表、状态、图片、动画和生命周期对照。生命周期静态反例默认不挂载；普通操作不会自动触发崩溃。`docs.mjs --live-build --export <已存在目录>`在唯一工程临时登记示例页，编译后恢复原文件，输出同源HTML/Markdown/JSON；中断恢复数据保留在`.ohmate/docs-validation`，未恢复前拒绝再次运行。

真实网络与Web实验可启动本地夹具：

```bash
node packages/OHMateDebugKit/validation/fixture-server.mjs --serve
# 另一个终端，将已连接模拟器的本机端口转发到开发机：
hdc -t <模拟器序列号> rport tcp:18765 tcp:18765
node packages/OHMateDebugKit/validation/device.mjs --live-device --output <已存在目录>
node packages/OHMateDebugKit/validation/device.mjs --live-device --operations --output <另一已存在目录>
```

设备脚本要求唯一消费HAP已在前台、恰好一个连接的模拟器；按当前节点位置操作并记录结果。夹具只监听`127.0.0.1:18765`，提供`/items`与`/web`，无外部数据。验证结束停止夹具，并用`hdc fport ls`核对后只移除本次新增的转发。设备与IDE UI验证应串行进行，不与修改该工程源码的验证同时运行。

真实宿主验收辅助包由 `node scripts/gradle.mjs validationHostAgent validationHostPresentation validationHostExtensions` 构建，不随产品发行。只对已启动的隔离 DevEco 执行，参数依次为明确的PID、全新输出目录、隔离配置目录和唯一工程绝对路径：

```sh
"$DEVECO_HOME/jbr/Contents/Home/bin/java" -jar adapters/deveco/build/libs/ohmate-host-validation.jar "$PID" "$OUTPUT" "$ISOLATED_CONFIG" "$VALIDATION_PROJECT"
"$DEVECO_HOME/jbr/Contents/Home/bin/java" -jar adapters/deveco/build/libs/ohmate-host-presentation.jar "$PID" "$LAYOUT_OUTPUT" "$ISOLATED_CONFIG" "$VALIDATION_PROJECT"
"$DEVECO_HOME/jbr/Contents/Home/bin/java" -cp "adapters/deveco/build/libs/ohmate-host-extensions.jar:$DEVECO_HOME/lib/*" HostExtensionsCheck "$PID" "$EXTENSIONS_OUTPUT" "$ISOLATED_CONFIG" "$VALIDATION_PROJECT"
```

流程验收覆盖审批拒绝/取消/允许与恢复、扫描/证据、文档、Crash关联边界和接入Undo/Redo。接入测试先验证手写接入冲突，再临时调整本工程入口并逐字节恢复；不要指向业务工程。布局验收使用真实浮动工具窗，切换260/460/920px、两种已安装主题和100/125/150%字号后恢复，不代表物理IME或读屏验收。扩展验收使用无可执行代码的专用JSON包，核验安装/启停/更新/版本恢复/卸载及模型表单取消；卸载后按产品策略保留不可变版本审计字节。

独立评测必须提供实际开发工程：

```sh
node packages/OHMateDebugKit/validation/run.mjs evaluate.mjs "/absolute/path/dataset.json" - build/node/knowledge.json.gz "/absolute/path/development-project"
```

入口核对冻结真值、独立复核、知识包、输入/来源/contextHash及持久开发曝光账本；缺项、损坏或污染退出2。资格通过后以结果文件替换`-`计算性能发现率和Crash Top1正确率；失败/取消/拒答/缺输出保留在冻结分母。规则命中、模型调用成功和根因准确率分别统计，作者开发回归不能证明“双80%”。

## 当前验证范围与后续项

| 状态 | 范围 |
|---|---|
| 已有开发证据 | TS/包边界、协议/CLI/事务/恢复回归、真实JVM→Node；原生页面18种尺寸/字号/主题组合；macOS工具发现、唯一工程同步/构建、本地文档及DevEco MCP符号查询；API26模拟器有界日志/取消 |
| 外部宿主实测 | Codex 0.142.5 App Server加载8个导出Skill、发现28个MCP工具、真实源码读取/hash核对及CLI版本调用；使用隔离配置，未启动模型Turn，不证明模型自主选用工具的效果 |
| 模拟器启停实测 | 指定原本停止的API26手机实例完成启动→状态核验→停止，其他实例状态不变；过渡期允许serial为空，终态未确认仍返回不完整 |
| 原生宿主实测 | 隔离DevEco 26.0.0.821加载发行插件；任务/历史焦点、页面导航、资源身份、知识原文、设备查询、审批拒绝/取消/允许及恢复、扫描/Evidence、组件文档、Crash机制与关联分离、接入冲突及Undo/Redo原文恢复；扩展安装/启停/更新/回退/卸载及模型表单取消 |
| 宿主待验收 | 物理IME候选、系统读屏；Qoder未取得本机加载证据 |
| 设备/指标待验收 | 最低261宿主版本、API20运行、真机系统性能事件、Heap/Profiler、独立“双80%” |
| 后续实现 | 脚手架自动创建、图片/PDF/音视频输入和思考强度、Codex原生插件格式、远程MCP、多Agent委派、通用Shell/远程执行、无人值守自改源码 |
| 后续优化 | 知识包冷加载内存：当前语料开发测量约846MiB RSS，尚不能宣称低内存 |

上述待验收项不计入已验证支持范围。安装与真实宿主验证完成后，以对应证据更新本表。

## 项目结构与维护

| 目录 | 职责 |
|---|---|
| `adapters/deveco` | Kotlin/Swing工作台、Document快照、Inspection、Undo及IDE用例编排 |
| `packages/contracts` | 公共schema、身份、事件、工具、Skill/扩展合同 |
| `packages/core` | 确定性扫描、文档、故障事实、知识、接入计划和评测 |
| `packages/agent-runtime` | session/loop/context/providers/tools/policy/skills/mcp/memory/evolution/storage |
| `packages/toolchain` | 发现、固定命令、进程生命周期、输出解析 |
| `packages/core-bridge` | IDE stdio协议与进程入口 |
| `packages/cli` | 参数/终端/事件与共享用例装配 |
| `packages/agent-integrations` | 内置工作流、宿主格式映射和接入包资源 |
| `packages/hvigor-plugin` | 质量任务、生产排除和发布门禁 |
| `packages/OHMateDebugKit` | 产品HAR与唯一验证工程 |
| `scripts` | 构建、许可/资源打包、仓库检查、安装和清理 |

依赖方向为IDE/CLI→Runtime→Core/Toolchain→Contracts；Runtime不反向依赖CLI/Bridge/接入包。真实源码导入图检查拒绝跨包深导入和循环依赖。

```sh
pnpm check:repo
pnpm clean --dry-run
pnpm clean
```

清理默认删除build/dist及误留中间产物，保留依赖与唯一工程持久源码；`--dependencies`同时删除依赖。清理不修改Git索引、不授权推送或发布。协作契约见[AGENTS.md](./AGENTS.md)和[Debug Kit工程基线](./packages/OHMateDebugKit/AGENTS.md)。

实现参考DevEco CLI的工具职责和Codex的循环/运行管理设计，代码独立实现，来源见[NOTICE](./NOTICE)。代码使用[Apache-2.0](./LICENSE)；知识原文和外部工具保留各自来源及许可边界。
