# DeepSeek Harness 插件

QualLens 提供一个可选的 DeepSeek Harness（DSH）组合包，把确定性 HarmonyOS/ArkTS/ArkUI 检查暴露为模型工具，并附带 `quallens-harmonyos` 技能用于路由和证据解释。

## 目录

- [产物](#产物) · [构建](#构建) · [安装](#安装)
- [工具](#工具) · [工具卡片](#工具卡片) · [右侧栏面板](#右侧栏面板) · [语言](#语言)
- [抓图后生成素材](#抓图后生成素材) · [设备操作的审批](#设备操作的审批)
- [官方静态检查的沙箱例外](#官方静态检查的沙箱例外) · [修复预览](#修复预览)
- [配置](#配置) · [边界](#边界) · [验证](#验证)

## 产物

- npm 包名：`@quallens/dsh-plugin`
- 已发布附件：见 [AtomGit 发行页](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases)
- 本地构建包：`dist/dsh/quallens-dsh-plugin-0.8.7-rc.1.tgz`；`dist/quallens-0.8.7-rc.1/` 也包含同名文件
- 市场索引：`docs/dsh-market-index.json`，每个发行目录也附带 `dsh-market-index.json`
- `pnpm build:dist` 会与 IDE、CLI、Debug Kit 一起构建。

## 构建

```sh
pnpm build:dsh
```

该命令先构建 `build/node` 的 CLI 运行资源，再生成 `dist/dsh/quallens-dsh-plugin-0.8.7-rc.1.tgz`。插件包内置 `quallens.mjs`、知识索引和重型分析资源，不要求全局安装 `quallens`。

## 安装

发布到 npm 后，可在 DSH Desktop 的 **插件 → 添加插件** 中输入完整包名 `@quallens/dsh-plugin`，确认 Host 读出的名称、简介和版本后安装。DSH 通过注册表检查该包是否声明了组合包；来源可选官方 npm 或中国大陆镜像，私有源不会自动回退到公共源。

需要按关键词浏览时，在 **插件 → 发现 → 索引源** 添加市场索引：

```text
https://api.atomgit.com/api/v5/repos/qq_44924880/ohmate-arkui-quality/raw/docs/dsh-market-index.json?ref=master
```

该索引随正式版更新。试用候选请从预发行版下载对应 TGZ。

当前源码构建声明 DSH 宿主最低版本为 `0.2.2-rc.1`，不设上限。已发布版本以对应安装包和市场索引中的声明为准；外置 QualLens CLI 仍按独立的协议版本范围检查。

离线安装时，使用同版本本地 TGZ，或从 [AtomGit 发行页](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases) 获取已公开附件，在 DSH Desktop 的 **插件** 页面选择“从文件安装”。使用 DSH CLI 时，先打开一次桌面应用初始化 `desktop` 配置，再完全退出应用，然后在 TGZ 所在目录执行：

```sh
dsh plugin --profile desktop add ./quallens-dsh-plugin-0.8.7-rc.1.tgz
```

四件套本地构建包位于 `dist/quallens-0.8.7-rc.1/`，命令中替换为对应路径即可。

安装后重启或重载插件，在 **插件** 页面核对版本，再从侧栏打开 QualLens。插件注册了 `@quallens/dsh-plugin/service`、`/tools`、`/skill`，`quallens-client` 负责把 `./client` 提供给渲染器。DSH Desktop 0.4.0-rc.1 可从 CLI 安装本地 TGZ，但该版本的 Desktop 配置由应用管理，`dsh --profile desktop --dump-config` 会拒绝读取；用桌面界面核对是否加载。

## 工具

| 工具 | 作用 |
|---|---|
| `quallens_status` | 读取 QualLens CLI 版本和当前 HarmonyOS 工程上下文（产品、模块、SDK） |
| `quallens_scan` | 扫描当前产品或一个工程内文件，返回有界 findings、coverage、gaps 和结果文件 |
| `quallens_diagnose` | 统一诊断（compact），可追加变更影响、崩溃日志、Freeze 补证和 Heap/Trace/Freeze/FD |
| `quallens_crash_compare` | 本地崩溃规则、经单次批准的大模型复核，或按报告 ID 读取当前工程摘要 |
| `quallens_govern` | 十四类治理：impact/tests/privacy/size/dependencies/accessibility/lifecycle/power/release-config/multidevice/app-config/migration/architecture/web-security |
| `quallens_deep` | 深度分析：sourcemap/freeze/fd/heap/trace |
| `quallens_query` | 检索/读取内置 HarmonyOS 文档与故障规则，返回来源哈希 |
| `quallens_design_review` | H7 设计审阅：页面、组件、主题配色、无障碍启发式；产物留在受管目录 |
| `quallens_ui_design` | 用项目内置设计系统把结构化 UI 文档渲染成 HTML、说明文档与规格 JSON |
| `quallens_appgallery` | 上架预检与规则查询（`check`/`rules`/`rule`），不启用模型复核 |
| `quallens_assets` | 设备海报生成（`poster`）与海报校验（`validate`）；默认先 `quallens_device` 的 `capture` 抓图，再把返回的 `files` 作为 `shots` |
| `quallens_device` | 设备/模拟器列举、工程内崩溃日志分析（`crash_analyze`）、抓图（`capture`：首屏 + 每个 label 一页）与设备操作（`emulator_start`/`emulator_stop`/`logs`/`crash_collect`） |
| `quallens_heavy` | 本地重型分析：`status`/`heap`/`compare`/`native`/`hilog`/`rawheap`/`native_stacks`/`symbolize`/`match_so` |
| `quallens_check` | 官方 DevEco Code Linter / ArkTS 检查（`official`）与 API 兼容性定位（`compat`） |
| `quallens_preflight` | 发布前体检只读汇总：代码、设计、上架与已有故障证据；不伪造官方体检或审核结论 |
| `quallens_design_evidence` | 合并并核对工程内设计设备证据与合同复检；只读，不调用设备、不把布局证据写成读屏/焦点结论 |
| `quallens_skill_preflight` | Skill/Agent 上架材料静态预检：清单、AgentCard、intents、AIGC 标识与安全材料缺口；不执行 Skill、不判定审核结论 |
| `quallens_fault_preflight` | 按关键词或分类预检内置故障规则目录；只列依据与缺口，不自动诊断或选唯一根因 |
| `quallens_task` | 查看当前工程内 DSH 启动的分析任务进度，或按 taskId 取消；不终止任意进程、不绕过审批、不回滚已发生的写入 |

分析 Freeze 时，可用 `faultLog` 指定工程内原始文本日志（最多 2 MiB），再用 `freezeSample`、`freezeProof` 指定采样及构建凭据。三个路径都相对工程根；`faultLog` 和粘贴文本 `crashText` 二选一。QualLens 在本地执行诊断，摘要保留采样变化、来源行号和采集方构建凭据；栈可比较时仍需核对业务根因。`quallens_task` 只覆盖当前工程由 DSH 启动的分析与故障对照任务。取消中止指定的调用，旧审批不会复用。

### 故障规则与大模型复核

- `action=run`：传工程相对路径 `input` 或 `manifest`（二选一）。省略 `model` 时只跑规则，不联网。传已配置的 `model` ID 时，原生审批会显示目标服务、模型、样本数和发送类别。选择「允许一次」后才发送结构化摘要；原始日志、源码、附件不发送。输入、模型配置或宿主沙箱策略变化时不会沿用旧批准。
- 模型复核使用 QualLens 与 DevEco 共用的本机模型设置。它在会话原有沙箱中运行；设置或 Key 不可读时保留纯规则结果，可改在 DevEco 复核。每批最多 5 例、总预算 5 分钟；通过 `quallens_task` 查看进度或取消。拒绝发送时仍可查看规则摘要。
- `action=show`：传已保存的 `reportId`，同一工程内只读摘要，不调用模型。会话仅接收状态、计数、耗时和可用的报告 ID；只读沙箱不落盘。旧 CLI 仅沿用原本的回环兼容路径。

## 抓图后生成素材

生成海报不再要求用户先提供截图。默认顺序是：

1. 调 `quallens_device`，`action="capture"`，可选 `device`，用 `labels` 指定页面入口；首屏自动抓一张，每个 label 再抓一张。抓图需要 DSH 审批并在真实 PTY 中执行。
2. 把返回的 `files`（工程内相对路径）作为 `shots` 调 `quallens_assets` 的 `poster`；同一组 labels 可作为 `annotations`。
3. 少于 3 张时仍生成，但结果会明确给出页数缺口；建议用 2–3 个页面入口补足，而不是让用户手写截图路径。

只有用户明确给出已有截图路径时，才跳过抓图直接传 `shots`。

上架预检也支持同样的抓图入口：上架页的“抓图并预检”会先调 `quallens_device` 的 `capture`，再把返回的 `files` 作为 `screenshots` 调 `quallens_appgallery` 的 `check`。系统隐私/权限弹窗不在应用可访问树里，若抓图返回启动崩溃/未完成/空白屏，先让用户在设备上手动同意，再用 `--no-launch` 重试。抓图默认复用已安装的应用，面板的“重新安装”开关（对应工具的 `reinstall`）关闭时不会卸载，卸载会清掉已同意的隐私状态。

## 工具卡片

插件同时提供浏览器端 `./client`（`dsh.client`，`platform: web`），为每个 `quallens_*` 工具注册紧凑卡片：状态徽章、计数、Top findings、缺口、产物链接，以及设计审阅的配色/问题组、素材的变体与校验、设备的终态与日志行数。卡片读取随结果持久化的 `presentationMeta`；没有该载荷的旧结果回退为文本展示。

报告类结果还带一条「阅读路径」：扫描范围 → 规则检查（已检查/总数）→ 发现 → 证据 → 缺口，按报告真实计数生成；展开详情可看到每一步的证据徽章，悬停显示来源文件或 SDK 声明。路径与徽章来自 CLI 报告的 `report.timeline`，卡片只做有界投影，不自行推断步骤。

## 右侧栏面板

同一份浏览器端还注册一个右侧栏页签 `QualLens`（`sidebarRightTabs` 的 `quallens.dashboard`，正文键 `@quallens/dsh-plugin/panel`），也可从右侧栏开始页的 QualLens 卡片打开。页签类型只在当前会话所在工作区是鸿蒙工程时注册：客户端用会话身份从 Workspace 控制器取到根目录，向宿主 `GET /api/quallens/context` 询问后再注册；`~` 或普通 Node 目录既没有卡片也没有页签，切换会话或工作区会重新判定。面板顶部是标题、状态回执与六个页签，正文按页签切换：

| 页签 | 内容 |
|---|---|
| 概览 | 最近一次诊断/扫描/状态的状态徽章与高中低计数、覆盖与缺口、按事实给出的下一步、扫描/诊断/官方检查/工程状态/质量治理按钮、最近产物 |
| UI 设计 | 需求、范围、设备、配色模式、风格与主色；结果显示设备框、页面清单、假设与设计系统检查，可预览、查看说明、导出 Markdown 并继续修改 |
| 设计 | 审阅摘要、页面与组件计数、语义色板、问题组、审阅维度；页面过滤与目标设备筛选；重新审阅、生成设计简报、查看报告 |
| 素材 | 标题/副标题/行动文案/主题/设备/语言/设备/页面入口/输出目录表单；抓图并生成、已有截图（高级）、校验；变体与校验结果 |
| 设备 | 设备与模拟器列表、启停、日志采集、崩溃分析与崩溃采集表单；终态、hilog 行数/本应用命中/时间窗与缺口 |
| 上架 | 最近预检的高风险/人工项/材料缺口计数；截图留空时可先抓图再预检，或直接运行预检/查看规则 |

样式全部走 DSH 自己的设计令牌：`--dsw-alias-*` 语义色、`--dsw-radius-*` 圆角、`--dsh-content-font-size` / `--dsh-font-family-*` 字号与字体、`--dsh-hairline-width` 发丝线、`--dsw-focus-ring-*` 焦点环、`--dsh-scrollbar-*` 滚动条。因此面板与卡片在浅色、深色和系统跟随三种外观下都与宿主一致，DSH 调字号时面板同步缩放。

面板自身不执行 QualLens：每个按钮只把一条指令交给当前会话的模型，由模型调用对应的 `quallens_*` 工具。因此模型宿主、审批和 TTY 门禁都不变，面板不会绕过任何 `requiresApproval` 结果。会话控制器不可用时，指令改为复制到剪贴板，并在标题栏说明原因；指令只带该动作真正读取的参数，例如 `action="list"` 不会附带日志调优项。

产物路径与「打开文件」走 `tab.actions.openResource`，在右侧栏打开文件页签；宿主未提供时退回 `openFile`，再退回复制路径。

面板的数据有两个来源，且都投影同一份文件：工具卡片结算时把有界结果写入模块内的会话存储，卡片滚出视野或面板稍后打开仍可读到；面板首次打开时还会请求宿主 `GET /api/quallens/results`，由宿主重新投影 `<工程>/.quallens/dsh/results/*.json`（与卡片同一个 `cardMeta`），因此重启或新开会话也能看到上一次的报告。没有结果时各区块显示空态并给出可执行按钮。

设计报告的 HTML 和海报的 PNG / SVG 支持原样预览。DSH Desktop 通过当前应用已认证的 `GET /api/quallens/report` 读取工作区内的报告，直接在 QualLens 面板中展示。HTML 在没有同源权限的沙箱中运行，只允许内置交互脚本；图片按图片资源显示。预览失败时可重试或打开原文件，返回后保留原页签。Web 宿主保留原有浏览器页签入口。Markdown、JSON、日志和目录继续走文件预览。

报告路由只接受 GET，只服务回环或已登记主机，检查登记的工作区与 `.quallens/` 文件范围。桌面预览复用现有宿主认证和文件边界。

概览页签会把「喂给它的那个工具」的最新结果与它替换掉的上一次结果对比——会话存储保留了上一张卡片——给出数量变化与新增/消失的发现。结果里带发现时，同一张卡片还提供 **修复预览**（模型只给最小 diff 就停）与 **应用并复检**（模型应用 safe-local 改动后重跑官方检查）。两者都只拼一条指令，写入仍由 DSH 审批把关。

概览顶部同时展示同一份阅读路径，并在结果密集到达时合并重绘：面板的会话存储同步更新快照，渲染通知按上一次重绘耗时延迟（上限 200ms），连续多个工具结果不会逐条重绘整块面板。

新装即可被发现：`/quallens` 列表面板与六个一次性动作（共七行），输入框上方还有一条每个工作区只出现一次、可关闭的提示条。

`quallens_ui_design` 是新增的设计能力：模型只给出页面、区块与条目，项目内置设计系统（`packages/core/src/ui-design`）渲染出预览 HTML、说明文档、规格 JSON 与 Markdown，落在 `.quallens/artifacts/ui-design/<designId>/`。模型文本不会变成 HTML；需求不足时工具返回缺失项与填写模板，而不是生成一张空页面。继续修改时把上一次的 `designId` 作为 `parentDesignId` 传入，同一份设计逐版演进。

工具卡片现在先给结论行与两三个指标块（「已生成第 1 版 · 2 页 · 2 个设备」「发现 20 个问题，3 个高优先级」「还有 1 项没覆盖，结论要打折」），发现、缺口、附加信息与产物收进 **详情**；产出型能力说"产出了什么"，只有检查型能力才说"发现了什么问题"。自由对话仍是普通文本，卡片只用于工具结果。

`quallens-harmonyos` skill 按用户说法路由，而不是按工具名：「整体体检」「扫一下代码」「跑一下 lint」「帮我设计一个页面」「能不能上架」「抓一下日志」各自对应一个工具；说法含糊时只问一个问题并给两三个选项，不列工具清单。

## 语言

卡片与面板文案走 DSH 客户端 locale 服务的 `quallens` 命名空间，`zh` 与 `en` 两套字典同时注册。切换 DSH 的 **设置 → 通用 → 语言** 会立即重渲染，不需要重启；按钮发给模型的指令也跟随当前语言。工具结果正文（例如覆盖维度名、摘要）由 QualLens CLI 或模型生成，不随界面语言翻译。

只读工具可能在 `.quallens/dsh/results/` 写入有界结果 JSON，不会修改 ArkTS/ArkUI 源码。会写用户可见文件的只有两处：`quallens_assets` 的 `poster`（默认输出到 `.quallens/dsh/assets`）和 `quallens_appgallery` 的 `output`，两者都必须是工程内相对目录。

## 设备操作的审批

`capture`、`emulator_start`、`emulator_stop`、`logs`、`crash_collect` 会改变或采集设备状态，因此有两道门：

1. DSH 先通过 `ctx.approval` 询问用户，只有 `allowed-once` 才继续；拒绝时返回 `requiresApproval`，不会执行任何设备命令。
2. 因为 QualLens 仍要求真实 TTY，插件用 `ctx.subprocess.spawnTerminal` 分配 PTY，读取 CLI 输出的 `请求 ID：<uuid>`，在拿到 DSH 授权后才写入 `approve <uuid>`。

`list`、`emulator_list` 和 `crash_analyze` 是只读的，走普通 shell 通道。若当前 DSH 组合没有 `ctx.subprocess` 或 `ctx.approval`，设备写操作会失败关闭（`requiresApproval`），不会降级为无审批执行。

## 官方静态检查的沙箱例外

`quallens_check` 调用 DevEco Code Linter 时，linter 自身会派生辅助进程，被 DSH 文件沙箱拦截（`spawn EPERM`）。该命令因此单独在文件沙箱之外运行，并把 `HOME` 重定向到 `<工程>/.quallens/dsh/home`，使其写入仍留在工程内；其余工具继续沿用会话的沙箱策略。

## 修复预览

`quallens_scan` 的 finding 现在带 `fixCapability`（`safe-local`/`manual`）和精简的 `fixPlan`（`file`、`edits`、`preview`）。真正应用修复仍走 CLI 的 TTY 审批。

## 配置

组合包行 `quallens` 支持：

| 字段 | 默认值 | 说明 |
|---|---|---|
| `cliPath` | 空 | 空表示使用内置 runtime；也可填绝对脚本/可执行文件或 PATH 命令 |
| `projectRoot` | 空 | 空表示从会话目录向上寻找 HarmonyOS 工程 |
| `timeoutMs` | `600000` | 单次 CLI 超时 |
| `maxFindings` | `20` | 返回给模型的 findings 上限（1–50） |
| `maxArtifactBytes` | `8388608` | 结果 JSON 上限 |
| `checkEnvironment` | `false` | status 时是否额外运行 `quallens environment check` |

## 边界

- `completed` 只表示任务执行完成，不表示工程通过。
- `incomplete` 保留解析器、SDK、材料或覆盖缺口。
- 静态发现、AI 候选、人工项和材料缺口必须分开。
- 设计审阅不等于真机、读屏、对比度或字体缩放测试；上架预检 `completed` 不等于华为审核通过；海报校验通过也不等于商店接收。
- 设备日志可能为空或被截断，空日志不证明应用无故障。
- `crash_analyze` 只给出日志里的 top project frame，不证明根因已修复；`quallens_heavy` 的 preview 是候选产物，需人工复核。
- 不暴露 `fix apply`、`init --apply`、`build/sync --apply`、配置写入、`quallens agent` 或 `appgallery --ai`。这些写操作继续要求在真实终端完成 QualLens 的 TTY 审批。

## 验证

```sh
pnpm test:dsh
pnpm check
```

`test:dsh` 覆盖结果裁剪、诊断/治理/深度投影、查询规范化、状态映射、审阅/上架预检/素材/设备投影、PTY 审批输出解析、shell 引号和工程根识别；CLI 的 `project` / `diagnose --compact` 由 `pnpm test cli.mjs` 覆盖。DSH Desktop 的实际安装、真实设备授权和模型调用仍需在目标 profile 上人工验收。

macOS 桌面启动验证（需要已安装 DSH Desktop 和图形会话）：

```sh
pnpm run test dsh-desktop-smoke.mjs --live-host
```

命令使用独立的临时配置启动安装版 DSH，检查 Chromium 渲染进程带有 `seatbelt-client` 并连续存活至少 5 秒，结束后关闭验证实例。请在普通终端直接运行；如果再用 `sandbox-exec` 包装 Electron，Chromium 的 Seatbelt 初始化可能报 `Operation not permitted`。本机拒绝代理只用于验证空配置的启动，不代表系统已断网。该命令不验证插件审批卡片。


> `quallens test run` 会构建/安装并执行用例，必须由用户在真实终端以 `--apply` 批准；DSH 不提供自动执行工具，也不把 DSH 审批当作 QualLens TTY 审批。
