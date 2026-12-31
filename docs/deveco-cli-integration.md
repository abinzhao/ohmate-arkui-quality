# DevEco CLI 能力分析与接入边界

分析对象：`https://atomgit.com/openharmony-sig/deveco-cli`，发行标签 `latest/v1.3.12@48dd3361`；本机独立 CLI `1.3.12`，DevEco Code 0.2.6 随包 CLI 为 1.3.4。本文记录 QualLens 已接入、已验证和暂不接入的能力，避免把“命令存在”写成“能力已验收”。

## 1. 命令面变化

| 官方命令 | 用途 | QualLens 处理 |
|---|---|---|
| `build` / `build clean` | 官方构建入口 | 现有构建仍走 hvigor/ohpm；未替换 |
| `run` | 构建、安装、启动，并默认做崩溃/空白屏 smoke 检查 | `device.capture` 解析 `Smoke: FAIL_CRASH` / `FAIL_BLANK` 并写入 missing |
| `device list` | 设备目录 JSON | 已使用；保持 `--format json` |
| `emulator list/start/stop` | 模拟器目录与生命周期 | 已使用；只操作已有实例 |
| `log` | 设备日志；`--crash` / `--stack` 本地故障分析 | 设备日志已使用；`crash.collect` 采集后自动跑 `--crash`，`--path` 可直接分析工程内 faultlog/采样栈（CLI `quallens crash analyze`） |
| `check lint` | Code Linter，支持 `--format json --output-path` | `quality.devecoCheck` 已接入 |
| `check arkts` | ArkTS 静态检查，输出 `file:line:column` | `quality.devecoCheck` 已接入 |
| `check compat` | API 兼容性检查，JSON 记录含 `codeLocation` | `quality.devecoCompat` 已接入；`scan --compat-target` 可追加维度 |
| `check compat versions` | 列出可用于兼容检查的 SDK 版本（JSON） | `quality.devecoCompatVersions` 已接入；`quallens check compat versions` |
| `ui layout` | 布局树 JSON，`bounds` 为数组 | `device.capture` 兼容数组 bounds |
| `ui find` | Selector DSL 查找元素 | `device.capture` 优先使用；失败回退 layout |
| `ui click` | 坐标、节点 ID 或 Selector 点击 | 优先使用 `--id` |
| `ui screenshot` | 截图 | 已使用 `--path` |
| `ui screenrecord` | 真机录屏 | `device.capture` 的 `record=true` 使用 `start/stop`；失败只记 missing |
| `verify` | 自然语言 UI 验证 | 已提供 `quallens verify run`；需要设备与视觉模型，缺环境时报告不完整 |
| `verify appanalyzer` | AppAnalyzer 本地体检 | 未接入；需要 CLT 安装源和初始化 |
| `serve lsp` | ArkTS/C++ LSP，支持定义、引用、悬浮、诊断 | 未接入；长驻进程和协议适配成本较高 |
| `design2arkts` / `d2a` | 设计到 ArkUI 页面工作流 | 未接入；与现有 `/design` 的边界需产品确认 |
| `testing` | DevEco Testing 透传 | 已提供 `quallens test service list/run`；需要单独安装 DevEco Testing，执行检测须 `--apply` 和真实终端审批 |
| `signature` | 自动签名 | 未接入；属于签名/发布敏感操作 |

### 1.1 1.3.12 稳定版命令面（2026-12-02 实测）

由 `pnpm probe:cli` 逐命令执行 `--help` 并完成一次 `serve mcp` initialize/tools/list，结果写入 `build/deveco-cli-probe.json`（可选 `--json` 输出到 stdout，`--project` 指定探测工程）。台账只记录实测帮助与 MCP 工具名，不按版本号推断能力。

| 命令 | 帮助探测 | 稳定版状态 | QualLens 处理 |
|---|---|---|---|
| `build` / `run` / `update` | 可用 | 稳定 | 构建仍走 hvigor/ohpm；`run` 只用于 smoke |
| `device` / `emulator` | 可用 | 稳定 | 已接入；只操作已有设备/实例 |
| `log` | 可用 | 稳定 | `crash.collect` 已接入 `--crash` / `--stack` |
| `check lint` / `arkts` / `compat` / `compat versions` | 可用 | 稳定 | `quality.devecoCheck` / `devecoCompat` / `devecoCompatVersions` 已接入；版本字符串含括号，需原样引用 |
| `ui layout/find/click/screenshot` | 可用 | 稳定 | `device.capture` 已接入 |
| `ui wait/scrollsearch/scrolltoend/press_key` | 可用 | 稳定 | 已接入设备取证 |
| `serve mcp` | 可用 | 稳定 | 已接入符号导航 |
| `serve lsp` | 可用 | 稳定 | 仅记录，MCP 优先 |
| `docs search/read/catalog/update` | 可用 | 稳定 | 已接入本地文档 |
| `verify` | 可用 | 稳定 | 需要设备与视觉模型；缺环境时不完整 |
| `design2arkts` / `d2a` | 可用 | 稳定 | 仅边界分析，不接入 |
| `testing` | 顶层透传，`--help` 退出 1 | 需单独安装 DevEco Testing | 已接入 `quallens test service` |
| `signature` | 可用 | 稳定 | 不接入 |
| `profiler` / `workflow` / `debug` | 帮助回落为全局帮助 | **不可用** | 只做探测骨架（A6），不写成已交付 |

共享 socket 模式的 `serve mcp` 在本机列出 9 项：`check`、`hover`、`definition`、`declaration`、`references`、`implementation`、`workspaceSymbol`、`documentSymbol`、`callHierarchy`。`restart` 只在独立服务且实际注册时可用。只支持 `.ets` 与 C/C++，工程需处于可解析状态；长驻 stdio 进程必须有超时、取消和重启边界。

### 1.2 本机三种执行入口

0.8.9-rc.1 在 macOS / DevEco Studio 261 上用三个入口分别取证：

| 入口 | 实际命令或工具 | 本机结果 |
| --- | --- | --- |
| PATH 中的独立 DevEco CLI 1.3.12 | `design2arkts --help`、`d2a --help`、`serve mcp` | 两个别名均命中；符号服务列 9 项。DevEco Testing 和 AppAnalyzer 缺本地依赖。 |
| DevEco Code 随包 CLI 1.3.4 | 同一组帮助探针和 MCP 握手 | 两个设计转换名均回到根帮助；符号服务列 10 项，包含 `restart`。 |
| DevEco Code 0.2.6 项目接口 | `deveco debug skill`、`deveco mcp list` | 能发现 CLI 包内 Skill；一次列举读到 QualLens 的 75 个只读工具。Code 用户协议后的会话调用另验。 |

可用 `pnpm probe:cli --cli <实际可执行文件> --output <输出.json>` 逐入口核对。工具台账保存实际路径、版本、帮助结果与服务端工具名。`check scan` 在上述两套 CLI 都回到父级帮助。官方市场上次本区域查询不可达；本地项目 Skill 的发现可单独验证。

### 1.3 上游开发分支

以下能力只存在于 AtomGit `develop`（2026-12-01 `c5c655de`），未进入 `latest 1.3.12`，不作为当前交付依据：

| 能力 | 当前处理 |
|---|---|
| `profiler mem-analyzer trace/tshandle/jsleak` | 只做 `--help` 探测与录制 JSON 归一化骨架（B7），真实 CLT 可用时再验收 |
| `profiler record/analyze` | 不纳入本版验收；record 属于显式设备写操作 |
| `workflow quick-verify` | 不接入；默认自动修改源码，与只读边界冲突 |
| `debug` CDP | 不接入 |
| `docs-engine` 自包含 | 等待稳定版，当前继续使用 knowledgebase 包 |


## 2. 已接入的代码定位能力

### `quality.devecoCheck`

- 调用 `devecocli check lint <path> --format json --output-path <tmp>/report.json`。
- 调用 `devecocli check arkts <files...> --project <root>`。
- 解析 `file`、`line`、`column`、`severity`、`rule`、`message`。
- 将行列转换为 UTF-16 offset，生成 QualLens `Finding`，保留文件、范围、规则和修复建议。
- 不传 `--fix`，不修改源码；检查失败时保留已返回诊断并标记不完整。

### `quality.devecoCompat`

- 调用 `devecocli check compat --source-version <v> --target-version <v> --format json`。目标必须晚于源版本，进程失败时返回脱敏原因与失败阶段。
- 从报告读取 `records[].codeLocation` 及总数。单次最多保留 500 条诊断，截断和缺少报告均记为不完整；完整零记录只说明本次未检出。
- 将 `Removed` / `Break` 等变更标为高严重度，其余为中等。
- 适合在 SDK 升级、API 替换和跨版本兼容评审中使用。

### `quality.devecoCompatVersions`

- 调用 `devecocli check compat versions --format json`，解析 `versions` 数组并剔除尾部升级提示。
- 版本字符串有 `HarmonyOS_6.0.0(20)_Release` 与 `HarmonyOS_26.0.0_Release` 两种格式。传给 compat 时用引号包住原始名称。
- `quallens check compat versions [--format json]` 直接输出版本列表。
- `scan --compat-target <version>` 会读取所选产品的 `targetSdkVersion`，匹配对应 Release。只有 API 号且有多个 Release、找不到精确版本或版本列表不可用时，提示传 `--compat-source` 并保留本地扫描结果。

### `crash.collect`（官方 `log` 分析）

- 设备采集后调用 `devecocli log --crash --path <faultlog> --format json`，把 `key-report.threads[].frames` 解析为帧列表，并解析出 `file`/`line`/`column`；结果写入 `.quallens/crash/<时间戳>/crash-report.json`。
- `crash.collect` 新增 `path` 入参（工程内 faultlog 文件或目录），无需设备即可分析；`mode: stack` 走 `log --stack --path <file> --limit <n>`，输出 `summary` 与 `hotspots`。
- 帧文本只用于定位：工程外系统路径（如 `/system/lib64/*.so`）保留 `raw` 但不产出 `file`，避免把系统库当成可跳转代码。
- CLI 入口：`quallens crash analyze --path <file> [--mode stack] [--limit 20]`。

### `device.capture`

- 使用 `ui find base64=<selector>` 查找文本入口，避免旧版递归解析布局的脆弱性。
- 优先 `ui click --id <nodeId>`；无节点 ID 时使用 bounds 中心坐标。
- 兼容新版 `ui layout` 的 `bounds: [x1,y1,x2,y2]` 和旧版字符串 bounds。
- 解析 `run` 的 smoke 结果，崩溃/空白屏不静默通过。

## 3. 建议后续融合

1. **`serve lsp`**：为“从诊断定位到定义/引用”增加只读 LSP 查询；需要长驻进程、初始化握手和取消边界，建议独立需求。
2. **`verify appanalyzer`**：作为可选体检工具；必须明确 CLT 安装源、初始化和失败边界，不能替代 QualLens 现有静态检查。
3. **`ui wait` / `scrollsearch`**：用于启动等待、列表滚动和入口查找；应先补设备场景的取消与超时验证。
4. **`design2arkts`**：与现有 UI 设计能力存在重叠，先做产品边界分析，不直接接入。

## 4. 安全边界

- 只调用固定子命令，不拼接 Shell。
- 不自动执行 `--fix`、`signature` 或任意设备文件/数据库操作；DevEco Testing 检测只在显式执行并获准后启动。
- 录屏只在显式 `record=true` 且真机、能力探测通过时启动，结束失败只记为缺口。
- 官方检查只读源码；不把 `No defects found` 写成“工程已验收”。
- 命令版本通过 `--help` 能力探测；不按版本号推断参数存在。

2026-11-30 本机探测（DevEco CLI `1.3.12`）：`check --help`、`log --help`、`ui --help` 均退出 `0` 并返回帮助；`testing --help` 退出 `1`，提示未找到 DevEco Testing 安装。该结果只核对了命令入口，未在本轮执行设备操作或检测服务。实际使用方式见 [CLI 指南](user/cli.md)。
