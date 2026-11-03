# OHMate

面向 HarmonyOS 开发者的本地质量工具，提供 **DevEco Studio 工作台、命令行、Agent 接入和应用内 Debug Kit**。当前版本 **0.1.0**，扫描、故障事实分析和资料检索无需配置模型。

安装、使用、配置和维护说明统一在本页；实现设计见 [OHMate技术方案](OHMate技术方案.md)，阶段目标见 [OHMate里程碑计划](OHMate里程碑计划.md)。

## 能力

| 能力 | 当前范围 |
|---|---|
| ArkTS / ArkUI 检查 | 使用真实 ETS AST、SDK 声明和工程上下文；提供 Inspection、修复预览与 Undo |
| 组件文档 | 生成 HTML、Markdown、JSON 和可验证示例，支持 DevEco Previewer |
| 故障分析 | 提取 JS、Native、Freeze 日志事实，关联规则和源码；证据不足明确返回不完整 |
| 重型分析 | Heap 聚类/版本比较、Rawheap 转换、Native 栈候选、SO BuildID 核对及地址符号化 |
| 离线知识 | 内置 5,701 份去重资料，支持来源检索、按行读取和正文哈希校验 |
| 工具与 Agent | 工具发现、构建、日志、审批、取消、历史、可选记忆、7 个工作流及本地 stdio MCP |
| Debug Kit | 应用内性能、网络、日志、数据与 Heap 采集；Hvigor 管理接入、恢复及生产排除 |

JS SourceMap、Freeze 等待链、FD 申请栈及 Trace 根因分析仍在开发计划中。静态风险、Heap 增长和 Native 栈候选不能独立证明真实故障根因。

## 安装

### DevEco Studio 插件

使用 DevEco 的 **Settings → Plugins → Install Plugin from Disk** 选择发行文件 `ohmate-deveco-plugin-0.1.0.zip`，重启 IDE，打开 HarmonyOS 工程与 **OHMate** 工作台。

插件适配 **DevEco 261.\***。在 **设置 → 工具 → 配置诊断环境** 检查依赖；缺少 Node 时可使用原生引导器，后续安装均展示计划并请求批准。质量检查和 Debug Kit 可分别接入：审阅 Diff → 应用 → 同步 → 构建。

### 命令行

先准备 **Node.js 22+**。从发行目录取得 CLI 安装包，在包所在目录执行：

```sh
npm install --global --ignore-scripts ./ohmate-cli-0.1.0.tgz
ohmate --version
ohmate --help
ohmate environment check
```

该安装包包含完整运行资源，不需要检出源码，也不依赖 npm 在线下载其他包。当前通过本地 TGZ 分发，尚未发布到公共 npm 仓库。全局 npm 的 bin 目录需在终端 PATH 中。

```sh
ohmate docs search "ArkUI 状态管理"
ohmate scan --project "/path/to/project"
ohmate analyze --kind crash --input "/path/to/faultlog.txt"
```

副作用操作默认只展示计划；在自己的交互终端添加 `--apply`，审阅后输入本次批准请求。管道或外部 Agent 不能自动批准。

### 诊断工具链

推荐通过插件工具页或以下命令安装 OHMate 受管依赖：

```sh
ohmate environment install --project "/path/to/project" --apply
```

受管版本为 Node **22.22.0**、DevEco CLI / knowledgebase **1.3.5**，依赖归档由[固定清单](packages/toolchain/src/deveco-packages.json)校验。至少预留 2 GiB 空间；安装到 `~/.ohmate/toolchains/<平台>/`，失败或取消保留旧版本，不修改全局 npm、PATH、Studio 或 SDK。SDK、签名、设备和模拟器镜像另行准备。

需要在终端独立使用官方 CLI 时，可自行安装当前适配版本：

```sh
npm install --global @deveco/deveco-cli@1.3.5
devecocli --version
devecocli --help
```

官方 CLI 命令为 **`devecocli`**；`deveco` 是 DevEco Code 的命令，两者不混用。OHMate 的受管安装不创建官方 CLI 的全局命令。

### 离线安装与发行文件

| 文件 | 用途 |
|---|---|
| `ohmate-deveco-plugin-0.1.0.zip` | IDE 插件，Core 仅在 JAR 内保留一份 |
| `ohmate-cli-0.1.0.tgz` | npm 本地安装包，提供 `ohmate` 命令 |
| `ohmate-debug-kit-0.1.0.har` | 最低 API20 的 Debug byteCodeHar |
| `ohmate-integration-0.1.0.zip` | Hvigor / Debug Kit 接入资源，与 IDE 导出格式一致 |
| `ohmate-agent-integration-0.1.0.zip` | 可安装的 Agent 接入工具包及说明 |
| `ohmate-offline-0.1.0-<平台>.zip` | 可选完整离线包，含 Node 和固定诊断依赖 |
| `SHA256SUMS`、`checksums.json` | 发行文件、运行资源版本与哈希 |

在发行目录运行 `shasum -a 256 -c SHA256SUMS` 校验文件。完整离线包解压后可直接使用：

```sh
./ohmate environment check --project "/path/to/project"
./setup.command --project "/path/to/project"
```

无需预装 Node，安装仍需终端批准。IDE 的“从离线包安装”选择包内 `archives/`。保留整个解包目录；SDK 和业务工程依赖不在该包内。

## 使用

### CLI 命令

公共参数：`--project <工程绝对路径>`、`--format json|text`；默认当前目录和 JSON。完整参数以 `ohmate --help` 为准。

| 命令 | 用途 |
|---|---|
| `doctor`、`environment check/install/download` | 工具诊断、依赖安装与离线归档下载 |
| `scan [--file <相对路径>]`、`analyze --kind crash\|diagnostics\|build` | 代码检查、日志及构建输出分析 |
| `docs catalog/search/read`、`rules catalog/read` | 资料与故障规则；资料可用 `--source builtin\|deveco` |
| `sync`、`build` | 同步和构建；`--product`、`--mode debug\|release` 仅影响本次执行 |
| `device list`、`emulator list/start/stop`、`logs` | 已有设备/模拟器与应用限定日志 |
| `agent`、`skills`、`mcp`、`plugins`、`init` | 对话、工作流、MCP、声明式扩展与外部宿主接入 |
| `config show/update`、`memory show/review`、`evolution` | 配置、上下文复核及可选改进候选 |
| `runtime check/install/use/remove/recover` | 已解包资源的受管版本、切换与恢复 |
| `scaffold preview` | 工程创建参数预览，尚不执行创建 |

退出码：**0** 完成、**1** 失败、**2** 不完整/待批准、**130** 取消。`agent --events` 输出 NDJSON，`serve mcp` 仅输出 JSON-RPC。安装扩展不会自动启用，启用 MCP 不会自动启动服务。

日志需指定 `--device` 和 `--bundle`；默认最近60秒/200条，上限2000条/256 KiB，follow 最多300秒。文本分析上限32000字节，资料每次读取最多200行。缺失解析器、SDK 或证据时返回不完整；空日志不证明无故障。

### 重型分析

IDE 入口：**设置 → 工具 → 更多工具操作**。先将输入放入当前工程，再使用工程相对路径：

```sh
ohmate heavy status
ohmate heavy heap --input snapshots/current.heapsnapshot
ohmate heavy compare --input snapshots/current --baseline snapshots/baseline
ohmate heavy native --input logs/cppcrash.txt
ohmate heavy symbolize --input symbols/libapp.so --offset 0x1234
```

还支持 `hilog` 提取日志、`rawheap` 转换、`match-so --build-id <值>` 校验构建身份，以及 `native-stacks --input <快照> --database <DB> --map <映射> --node-ids <ID列表>` 关联候选。目录聚类可选 `--analysis-mode batch|multi`，比较可选 `experimental`。

Native 栈关联要求八字段 Ark 快照、已有 native hook SQLite DB 和每行“十六进制地址 十进制对象ID”的映射；七字段 V8 快照仅支持 Heap 聚类。按同名对象聚合的栈不等于种子节点的唯一申请栈，不支持从 htrace 自动生成 DB。

每次最多32输入，单份256 MiB、合计512 MiB、180秒；主 Node 堆上限4 GiB。输出最多256 MiB/160项，每200ms检查，超限或取消结束本次进程组。以上不是操作系统硬配额。输入和工具哈希变化时不发布完成报告。

报告及收据保存在 `.ohmate/analysis/`，最多32次/512 MiB，满额后自行归档。文本报告脱敏；转换后的 Heap 保留现场字符串，不自动发送给模型。输入拒绝符号链接、敏感目录及 `.ohmate` 内文件；继续分析转换结果前，将其复制到工程中明确选择的诊断目录。Python 3 和 SDK LLVM 按需使用本机安装，Heap 聚类无需这两项。

### 外部 Agent

安装 CLI 后，为实际工程预览接入：

```sh
ohmate init --skill --agent codex --project "/path/to/project"
ohmate init --mcp --agent codex --project "/path/to/project"
ohmate init --plugin --agent qoder --path "/path/to/ohmate-qoder" --project "/path/to/project"
```

审阅后添加 `--apply`。Codex 写入工程 `.agents/skills/ohmate-*` 或 `.codex/config.toml` 中的 OHMate 段；Qoder 导出后通过 `qoder --plugin-dir "/path/to/ohmate-qoder"` 加载。通用导出使用 `--path`。Agent ZIP 解包目录也可执行 `npm install --global --ignore-scripts .` 获得相同的 `ohmate` 命令。

接入时绑定实际 Node、CLI 和工程路径；移动安装目录后需按收据移除旧接入并重新生成。MCP 只支持本地 stdio，以 `tools/list` 的真实工具为准，不提供任意 Shell 或自动批准。DevEco MCP 初始化包含依赖同步，需要批准。外部 Agent 读取磁盘文件，无法读取 IDE 未保存的草稿。宿主格式生成不代表宿主实际加载或模型已自主使用。

## 配置与数据

| 配置 | 用途 |
|---|---|
| `DEVECO_HOME` | 源码构建使用的 DevEco 宿主目录，macOS 指向 `Contents` |
| `DEVECO_CLI_STUDIO_PATH` / `DEVECO_CLI_CLT_PATH` | 显式 Studio / CLT |
| `OHMATE_NODE` / `OHMATE_DEVECO_CLI` | 显式可执行文件；错误配置需修正或清空 |
| `OHMATE_ARKTS_PARSER` / `DEVECO_SDK_HOME` | 当前 ETS 解析器 / SDK |
| `DEEPSEEK_API_KEY` | 可选模型凭据，仅在调用时读取 |

默认无模型，支持最多16组数字回环端点或显式 DeepSeek 官方 HTTPS 端点。DeepSeek 只接受 `https://api.deepseek.com` 或其 `/v1`，不跟随重定向；macOS 也可从钥匙串 `io.ohmate.deepseek/default` 读取凭据。远端模型会收到脱敏问题、事实、引用及已启用上下文；仅需本地处理时使用无模型模式或本地端点。

工程配置、会话、扩展和开发曝光记录在 `.ohmate/agent/`，质量报告在 `.ohmate/runs/`。记忆和规则默认关闭，来源变化后停止注入并要求复核。凭据不进入配置与日志；配置损坏、冲突和副作用状态不明时不会自动覆盖或重放。扩展进程独立运行，但不具备 OS 沙箱隔离。

## 开发与验证

源码构建需要 Node.js 22+、**pnpm 8.15.9**、DevEco Studio **261 SDK / JVM21**、官方 CLI **1.3.5** 与 **API26** 工具链。macOS 默认宿主目录为 `/Applications/DevEco-Studio.app/Contents`，其他位置设置 `DEVECO_HOME`。

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm check
pnpm build:dist
```

发行文件输出到 `dist/ohmate-0.1.0/`。开发者可用 `pnpm install:ide` 安装到个人 IDE，脚本先备份旧插件，重启生效。终端体验仍使用上文的 TGZ 安装方式。

常用验证：

```sh
pnpm run test --list
pnpm test
pnpm test repository.mjs
pnpm test distribution.mjs
pnpm test knowledge.mjs
pnpm test heavy.mjs
pnpm test cli.mjs
pnpm test:ide validateModelMigration validateSessionInteraction validateNativeComponents validateBundleResources
```

`pnpm test` 默认只运行基础回归；按[覆盖矩阵](packages/OHMateDebugKit/validation/coverage.json)选择其他入口。`repair.mjs`、`knowledge-source.mjs`、`knowledge-issues.mjs`、`knowledge-search.mjs`、`environment.mjs` 分别覆盖修复边界、快照独立构建、错误码、检索和依赖管理。修改发行资源后必须重新构建再测 `distribution.mjs`。

| 专项验证 | 入口与前提 |
|---|---|
| 真实工具页 | `pnpm test:ide validationHostTools` 后执行 `pnpm test:host --live-host`，只启动隔离 IDE |
| LLVM | `pnpm run test heavy.mjs --live-llvm`，使用 SDK 编译合成 ELF |
| 依赖安装 / 离线包 | `pnpm run test environment.mjs --live-install <归档目录>` / `pnpm run test distribution.mjs --offline-archives <归档目录>` |
| 原生 Node 引导 | 设置 `OHMATE_TEST_ARCHIVES` 后运行 `pnpm test:ide validateNodeBootstrap` |
| JVM / Node 桥接 | `pnpm run test bridge.mjs --native` |
| 消费工程 | 在 `packages/OHMateDebugKit` 执行 `devecocli build --modules debugkit entry --build-mode debug` |
| 设备 / 示例 | `pnpm test:device --live-device --output <已存在目录>` / `pnpm run test docs.mjs --live-build --export <已存在目录>` |

唯一 HarmonyOS 验证工程为 `packages/OHMateDebugKit`；设备脚本要求该消费 HAP 已启动及本机签名/设备就绪。UI 修改需在真实宿主验证，组件几何检查和编译不替代设备体验。独立评测须使用冻结真值、独立复核及真实开发曝光记录，开发 fixture 和内置知识不能充当独立样本。

### 维护与瘦身

维护者更新资料时使用已核验来源：

```sh
pnpm knowledge:import "/path/to/reviewed-skills"
pnpm heavy:import "/path/to/verified-recovery"
pnpm build:node
pnpm test knowledge-source.mjs
```

知识导入同时更新快照与清单，重型原件导入拒绝覆盖；禁止手改生成文件、锁文件及第三方原件。普通构建仅使用仓库内资料，不读取外部技能目录，也不依赖 `OHMATE_SKILLS_ROOT`。

在联网机器准备空归档目录，执行 `ohmate environment download <目录> --apply`，再运行 `pnpm package:dist --offline-archives <目录>` 制作当前平台完整离线包。

```sh
pnpm clean --dry-run --keep-dist
pnpm clean --keep-dist
```

清理可再生构建缓存并保留发行目录；下一次源码调试需重新构建。省略 `--keep-dist` 同时清理发行目录，`--dependencies` 另行删除依赖。源码、知识快照、正式文档、验证工程及会话数据保留。Git 历史和依赖不作为无用文件裁剪。

贡献前阅读 [AGENTS.md](AGENTS.md) 及目标模块基线，检查已有 Diff；缺陷附最小复现，新规则附正反例、版本条件和证据不足场景。修改共享契约时同步所有调用方。PR 说明实际行为、验证与未验证范围；不要提交凭据、签名、真实日志、设备标识或构建缓存。

## 支持范围与许可

当前开发验证以 **macOS ARM64、DevEco 26.0.0.821 / 261、API26 消费工程与模拟器**为主。最低 API20、真机系统事件/性能、有效设备 Rawheap、Linux/x64、读屏及物理 IME 仍需独立验收；Windows 执行入口阻断。Codex 已有实际 Skill/MCP 调用验证，Qoder 宿主验收待完成。脚手架创建、图片/PDF/音视频输入、远程 MCP、多 Agent 委派尚未开放。

知识源含200个目录、5,739条路径和5,537份去重正文；加入官方快照后为5,903条路径、5,701份正文。来源、哈希和已有许可保存在[快照清单](packages/core/resources/knowledge/manifest.json)及[官方资料](packages/core/resources/official)。非法 UTF-8 原件保留字节身份，替换解码正文带警告，不生成结构化问题；OpenHarmony master 资料不能代替当前 HarmonyOS SDK 合同。

[重型原件](packages/toolchain/resources/heavy)固定上游提交 `6d88e37ccf2c7c546c5baff7c9c54c0aa88b8d20`，27份文件包含17份已恢复的 LFS 非二进制文件；内置 Memlab 只开放离线 Heap 分析，不下载浏览器。

OHMate 原创代码采用 [Apache-2.0](LICENSE)，第三方资料与工具遵循上游条款，归属见 [NOTICE](NOTICE)。**全量资料的再分发授权尚未全部核对**，公开分发完整知识包前需完成来源级授权核验；当前不宣称全部资料获得开源再许可。

## 交付时间与当前进度

- **0.1.0 本地开发交付基线：2026-11-03**；源码与安装产物可供开发验收，公开发行尚有待办。
- **当前总体进度：约 75%（主观信心估算）**，按里程碑权重计算，不代表诊断准确率、测试覆盖率或正式验收通过率。
- **正式交付目标窗口：2026-12-15～2026-12-29（估算，待排期确认）**。以单人持续投入、设备与独立样本可用为前提；资料授权和独立验收未完成时顺延。分项进度与完成条件见 [OHMate里程碑计划](OHMate里程碑计划.md)。
