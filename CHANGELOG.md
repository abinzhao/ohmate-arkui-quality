# 变更记录

## 0.2.4（2026-11-20）

### 发布一致性与证据闭环

- 新增 `pnpm release:check` 与 `pnpm release:receipt`：统一校验版本事实源、四件套产物、发行回执、P4 证据与能力矩阵，`release:atomgit --apply` 在打标签前强制执行。
- `DISTRIBUTION.json` 升级为 `quallens.distribution-source/2`，记录四件套的 id、文件名、SHA-256、字节数与当前产品源码身份；CI 发行身份检查同步四件套。
- 根包、子包、插件、Debug Kit、SBOM、文档事实与用户文档统一到 0.2.4。

### 设备证据与 Agent 接入扩展

- `device capture` 新增 `--theme light|dark|both`：一次产出浅色与深色两套截图，结束后恢复设备原主题；`assets poster` 默认把两套拆成 `--shots` 与 `--dark-shots`，不再要求手工准备深色截图。
- `device capture` 新增 `--reset-state stop|clear-data`、`--display <ID>` 与默认采集守卫（唤醒/解锁、锁定旋转、延长息屏超时），结果用 `deviceNotes` 记录改过的设备状态。
- `design verify` 新增 `--theme`：按主题采集设计真机证据，证据条目记录 `theme`，深浅两套各自去重。
- 多页采集与设计校验在点击下一个入口前自动返回首屏，避免在子页面里误报入口缺失。
- 新增 `device displays`，列出显示器与分辨率供 `--display` 使用。
- 新增 `test service list` 与 `test service run`：透传 DevEco Testing，返回任务号、报告目录与文件清单；退出码 0 不再被当作通过。
- 新增 `device network start|stop|list` 与 `device location set|clear`：弱网与模拟定位作为设备环境前置；`verify run --network/--location` 会自动设置并在计划结束后恢复。
- 新增 `emulator create`：用本地已下载镜像创建模拟器实例，不下载镜像。
- 新增 `serve mcp`：stdio JSON-RPC 2.0 的只读 MCP 服务，向 Claude Code、Cursor、Codex 等 Agent 暴露 `effect: read` 工具；写操作仍需真实 TTY 审批。
- 能力探测新增 `device viewmode`、`device wake/unlock`、`device screen sleeptime/rotation-lock`、`device app stop/cleardata`、`ui press_key`、`ui display`、`device network-sim`、`device location`、`emulator create`、`testing list/run`。

### 设备证据与功能验证

- 新增 `quallens verify run`：把自然语言测试计划交给设备上的 UI 验证引擎执行，返回步骤结果、脱敏设备日志与截图，写入 `.quallens/verify/<校验ID>/`；结论区分通过、未通过、工具不支持、计划不可执行与证据不足，只有 `verification_failed` 记为未通过。
- `design verify --fold` 支持折叠态设备证据：逐状态切换 `foldable` / `2in1 foldable` / `triplefold` 模拟器，采集首屏并记录 `state`，跨状态按“任一失败即失败”聚合。
- 设备采集改用布局稳定判定：点击后轮询 `ui layout` 至连续两次一致再截图，入口先 `ui wait` 再 `ui find`；首屏被系统弹窗遮挡时通过 `ui window list --all` 记为缺口，不再把弹窗当成应用页面。
- 新增工具链能力探测 `ui.wait`、`ui.window`、`emulator.fold`、`verify.run/log/screenshot`；缺少对应命令时明确标记不可用。

## 0.2.3（2026-11-18）

### 故障联动、跨文件与发行（P2）

- Freeze 崩溃自动附等待链、等待环、整机资源与采样摘要；可跳转完整等待链工具。
- 缺口动作扩展到内存持有链、FD 句柄、Native 地址符号化；新增「用技能复核」，按故障类别选择内置技能并只提交已产出的日志事实与证据。
- 治理新增跨文件规则 `ARCH-APPSTORAGE-SPREAD`：同一 AppStorage 键在多文件写入或大量组件关联时给出候选。
- `pnpm build:dist` 默认产出四件套，新增 `quallens-dsh-plugin-<version>.tgz` 并纳入 `checksums.json`/`SHA256SUMS`。
- 新增 `pnpm release:atomgit`：默认只输出计划；`--apply` 在真实 TTY 下校验工作区、创建或核对标签、构建四件套、创建或更新 Release 并补传缺失附件。标签指向不一致时明确失败。
- README 移除「已知限制」段落；能力矩阵与历史验收文档仍保留各自边界。


### 变更检查与故障定位（P1）

- 「本次修改」改为只扫描未提交的 ArkTS/TS 文件；变更影响面从结果页「查看变更影响」单独运行，名称与行为一致。
- 结果页支持对 `safe-local` 发现直接应用修复，复用既有预览、撤销、重新检查与复验回执。
- 崩溃报告支持显式符号还原：选择工程内 SourceMap、构建清单与名称缓存后重跑同一份日志；构建身份一致才标记“清单一致”，不一致作为缺口，不猜测位置。
- 新增错误码定位链：按错误码聚合模块、资料条目与必须核对的证据，标注“资料匹配，不证明根因”。
- 缺口清单按内容映射到已有入口（还原崩溃位置、采集设备日志、查看应用内现场、配置模型），不新增采集通道。
- 回归：`p1-quality` 增加符号还原与身份不一致用例；`knowledge-issues` 增加错误码定位链断言。

### 检查与故障定位（P0）

- 静态发现按规则严重度分层：违反 ArkTS/容器契约或启动关键配置为高，性能、结构、资源泄漏线索与治理候选为中，提示/主题/本地化为低；`qualityGate` 新增 `high+medium` 策略，CLI `ci --gate` 可显式选择，结果返回 `gatePolicy`。
- 问题详情用「规则依据与适用」替代重复的问题文案，展示规则 ID、技能章节、适用版本与处置方式，并可离线查看依据原文；新增 Bridge 只读操作 `skill.read`，只接受目录内技能与相对路径。
- 故障报告首屏新增崩溃位置卡：优先展示应用帧并可一键跳转，没有源码位置时说明 SourceMap 缺口；候选卡展示证据完整度、判断条件、证据与排除条件。
- `matchPatterns` 为每条候选输出 `evidenceCompleteness`（必要字段命中数）；旧归档报告仍按百分比回退展示。
- 回归：`p1-quality` 增加严重度/门禁与证据完整度用例；`bridge` 增加 `skill.read` 路径与未知技能用例；`cli` 增加 `gatePolicy` 与非法 `--gate` 用例。

### 问题基线与新增门禁

- 新增 `quallens baseline write`：用当前工程扫描结果生成 `.quallens/baseline.json`，支持 `--file`、`--expires` 与 `--reason`；重新生成时保留已有条目的理由、到期时间与接受时间，并修剪已消失的条目。
- 新增 `scan --baseline` 与 `ci --baseline`：在门禁前抑制已确认问题，只对新增发现生效；结果返回 `baseline` 汇总（抑制/新增/过期/失效），报告投影同步重建，不会因基线而少报。
- 指纹由「规则 + 文件 + 消息」组成，不含行号；同一指纹按已接受次数抑制，新增实例仍然保留。
- 基线绑定工程身份，路径必须在工程内且不接受符号链接；缺失、损坏、版本不符或工程错配时明确失败，不退化成全量发现。
- CLI 文本输出新增基线行与门禁阻断项；新增 `BASELINE_MISSING`、`BASELINE_PROJECT`、`BASELINE_FORMAT`、`BASELINE_INCOMPLETE` 错误码说明。
- 修正扫描文本输出读取 `excluded` / `incremental` 的层级错误，排除与增量信息不再被静默丢弃。
- 新增 `baseline.mjs` 回归入口（13 项），覆盖指纹稳定性、计数抑制、到期失效、失效修剪、工程错配与文件安全。

### 跨次趋势

- 趋势聚合从 CLI 下沉到 `@quallens/core`（`quallens.trend/1`），CLI `report trend` 与 IDE 历史页共用同一份投影。
- 新增 Bridge 只读操作 `quality.trend` 与同名工具；IDE 历史页顶部显示「跨次趋势」卡片：归档次数、最近状态、消失/仍在/复发与修复率、高频规则。
- 规则版本、SDK、产品或范围变化时不跨代比较，记为跳过；损坏归档与其他工程归档只进缺口，不影响其余聚合。
- 新增 `trend.mjs` 回归入口（6 项），覆盖空目录、消失/复发、跨代跳过、损坏与错工程归档、`limit` 边界。

### 覆盖率解析兜底

- 覆盖率 JSON 解析新增「按顶层完整对象切分」：官方报告出现尾部多余内容时仍能取到首个完整对象；多个对象并存时优先选择 Istanbul 结构。
- 采用兜底时在 `quallens.tests/1` 写入 `coverageRecovery` 说明，未修复成功仍保留「无法解析」缺口，不伪造覆盖率。
- `test-run.mjs` 增加 3 项回归：尾部多余内容、多对象优选 Istanbul、完全不可解析时保持缺口。

### 知识库索引

- 检索索引由 `delta-brotli-v1` 改为列式 `columnar-delta-v1`：排序词表 + 偏移表 + 连续 posting 字节，加载时不再为每个词条创建对象，按词二分查找后只解码该词 posting。
- 索引包体 6.85 MB → 7.38 MB；加载后堆内存 47 MB → 24 MB；`docs search` 峰值 RSS 270 MB → 220 MB；首次加载 381 ms → 179 ms。
- 旧 `delta-brotli-v1` 仍可读取；列式索引在打开时校验哈希与偏移单调，逐词解码时校验 posting 单调与越界，损坏不会被当成“没有命中”。

## 0.2.2（2026-11-17）

### 验收证据与宿主走查

- 在 DevEco Studio 261 中安装当前插件并实测：首页「入门三步」渲染正常；`⌘⌥⇧E` 在编辑器内触发检查，结果页显示「发现 2 个可改进点」。
- 默认快捷键由 `⌘⌥⇧Q` 改为 `⌘⌥⇧E`（前者与 macOS 系统快捷键冲突、按键被吞）；文档与首页文案按平台显示 `⌘⌥⇧E` / `Ctrl+Alt+Shift+E`，并说明动作需要编辑器焦点。
- `scripts/package-dist.mjs` 的 `until-build` 断言同步到 `262.*`，与插件声明一致。
- P4 证据按当前源码重出：Node 全量 44/44、文档编译 28 与 169 个示例 0 失败、真实工程 3 个只读扫描、API26/API20 开关中心各 17 步通过（崩溃子步骤因夹具时序跳过，边界写入 `P4.json`）。
- 能力矩阵重绑到当前源码（`e5dad03a…`）；独立评测按当前源码重跑（408 用例输入与真值不变，double80/double90 通过），P0 恢复 `passed`。
- 自动签名会写入 keystore 口令；验证后已还原 `build-profile.json5`，敏感信息检查通过。

### CLI 输出与可发现性

- `quallens scan` 的文本输出改为按发现渲染：`文件:行:列 · 规则`、分级计数与建议，不再回落到原始 JSON；`--format json` 保持不变。
- 发现项新增 `line` / `column`（1-based，来自同一份源码文本）；静态扫描、治理与缓存复用路径都补齐，CI 与编辑器可直接跳转。
- 修复 `diagnose` 缺口列表重复打印，以及错误信息重复前缀（`error PROJECT_PATH: Error: PROJECT_PATH: …`）。
- `--help` 按工作流分组（入门、检查、故障、治理、设计、文档、工程、Agent、运行时），并新增 `quallens help <command>`；未知命令给出最接近的拼写建议。
- 新增 `quallens explain <错误码>` 与 `docs/errors.md`，两者共用 `packages/cli/src/errors.ts`；`pnpm docs:errors` 生成，`pnpm check` 校验一致。

### IDE 插件

- 新增编辑器/项目视图动作与快捷键：`Ctrl+Alt+Shift+Q` 检查当前文件，右键菜单可检查当前文件或工程，Tools 菜单打开工作台；动作通过工程服务定位工作台实例，未就绪时重试而非静默失败。
- 首页新增「入门三步」引导（环境、检查、处理建议），产生第一份报告后自动隐藏。
- 插件声明兼容 DevEco Studio 262（`until-build=262.*`）；262 实机验证仍待补。
- 新增 JUnit 单元测试（`pnpm test:ide` 执行 `unitTest`）：覆盖 `TaskCommand` 命令解析、文件引用边界与 `QuickFixEdits` 的越界/重叠/过期校验。

### 核心与文档

- 覆盖率报告解析容忍官方 JSON 的 BOM、注释行、尾随逗号与多包一层结构；仍失败时保持显式缺口。
- 设计审阅 HTML 增加深色模式。
- `docs-facts --check` 增加结论性声明校验：能力矩阵已验证的 API20、长时负载与准确率结论，不允许在 README/FAQ/路线图/发行说明中继续写成「未完成」。
- 新增 `check:i18n`：宿主 `text(中文, English)` 的英文位不得为空或残留中文。
- 同步 README、FAQ、路线图、发行说明、性能文档与历史缺陷分析的过期结论；CI 增加 macOS 无 SDK 源码检查与回归任务。

## 0.2.1（2026-11-16）

> 渠道：AtomGit Release（未发布公共 npm / 插件市场）。相对 0.2.0 的代码变更为 P0–P2 验收出口、增量质量能力、报告阅读路径与流式节流，以及文档体系重构。

### 版本与发行

- 版本号统一到 0.2.1：根包、8 个子包、Debug Kit HAR 与示例工程、DevEco 插件清单、`CORE_VERSION`、SBOM 与运行时标记同步更新。
- 三件套与 DSH 插件按 0.2.1 重建，附件哈希见[发行说明](docs/legal/RELEASE-NOTES.md)。
- 宿主截图重采为 0.2.1 当前包（EN/ZH 各 405/405），中文文档使用中文界面。
- 文档体系重构：产品级 README、文档索引、故障排查、FAQ、术语表、兼容性矩阵、路线图、选型说明与事实快照；内部文档迁入 `docs/internals/`。
- 验收矩阵重绑到 0.2.1 源码与产物身份（基线 `7a30663`），逻辑回归与宿主证据按当前包重跑，设备与 P2 消融证据保持历史或未验证。

### 报告阅读路径与流式渲染节流

- 新增 `quallens.report-timeline/1`：`report.timeline` 把一次运行投影成「扫描范围 → 规则检查 → 发现 → 证据 → 缺口」的阅读路径，每步带计数、状态与最多 6 个证据徽章；DSH 卡片与 IDE 结果页消费同一份投影。
- DSH 卡片新增一行路径摘要，展开后逐步显示证据徽章（悬停显示来源文件或 SDK 声明）；右侧栏概览新增「阅读路径」区块。
- IDE 结果页新增阅读路径条，证据徽章点击后切到 Evidence 页签并选中对应条目；`NativeComponentsCheck` 增加路径渲染与徽章选中断言。
- IDE 流式回答由固定 240 字符阈值改为按渲染耗时自适应节流（耗时 × 2，16–2000ms），并用一次性定时器在流暂停时补最后一帧；`ConversationCheck` 覆盖节流预算边界。
- DSH 面板的结果通知按上一次重绘耗时合并（上限 200ms），快照仍同步更新，连续多个工具结果不再逐条重绘整块面板。

### 增量扫描、整改验证与收益评测（P2）

- `scan --cache` 新增文件级增量复用：按内容 hash、revision 与统一分析身份复用发现/维度结果，规则、SDK、选项、范围或排除清单变化整体失效；缓存原子写入、8 MiB/5000 条上限、损坏降级冷扫描，截断或取消的扫描不写缓存。
- `scan --batch <N>` 新增稳定路径游标续扫，最多 50 批并合并计数、发现、证据与缺口；`data.batches` 保留每批状态，`discoverFiles` 增加 `startAfter`/`next`/`truncated`。
- `ARKUI-DUPLICATE-ATTRIBUTE` 扩展到 14 个单字面量属性，仍排除非字面量、注释与表达式参数。
- 新增 `quallens.fix-verification/1` 整改回执：`fix apply` 写入后自动复跑，按 `(ruleId, message)` 计数判断目标发现消失与新增发现；新增 `fix verify` 复跑最近一次备份。回执状态 `verified`/`not-fixed`/`regressed`/`stale`，源码被再次修改时明确拒绝。
- 修复目标解析改为先做词法边界检查，再逐级拒绝符号链接组件，避免 `realpath` 解析后绕过路径限制。
- 新增 `p2-scan.mjs`、`p2-fix.mjs`、`p2-eval.mjs` 三个回归入口（10/6/2 项）与记忆、设计收益消融回执；42 个入口、528 项中 521 通过、7 条件跳过、0 失败。
- 新增 [P2 实施与验收](docs/acceptance/P2.md) 与 [chat-demo 融合建议](docs/analysis/chat-demo-fusion.md)；能力矩阵重绑到当前 838 份源码，P1 宿主/设备证据转为历史证据。

### 设备测试执行收口

- 支持官方 Instrument Test 的 `class=/test=/result=` 记录与总数校验；失败任务保留错误，拒绝旧报告，用例失败保持失败状态。
- `test run` 的文本输出展示模块、通过/失败/跳过数量和报告路径。
- API26 真机完成三用例正向、临时失败断言及恢复复跑；覆盖率生成受官方初始化 JSON 错误阻塞。

### DeepSeek Harness 插件（可选）

- 新增可选 `@quallens/dsh-plugin` 组合包，提供 `quallens_status`、`quallens_scan`、`quallens_diagnose`、`quallens_govern`、`quallens_deep`、`quallens_query`、`quallens_design_review`、`quallens_appgallery`、`quallens_assets`、`quallens_device`、`quallens_ui_design` 与 `quallens-harmonyos` Skill；不包装源码写操作或 QualLens 模型调用。
- 设备启停、日志采集与崩溃采集同时要求 DSH 审批和真实 PTY，缺少 `ctx.approval`/`ctx.subprocess` 时失败关闭；海报生成默认写入 `.quallens/dsh/assets`。
- 新增 `quallens_heavy`（9 类本地重型分析）、`quallens_check`（官方 lint/ArkTS 与 API 兼容性）和 `quallens_device crash_analyze`（工程内 faultlog 只读分析）；`quallens_scan` findings 补齐 `fixCapability` 与精简 `fixPlan`。
- 修复 CLI 全局 `--mode` 校验把 `crash analyze --mode crash/stack` 误判为 build 模式的问题；工具链子进程透传 `ELECTRON_RUN_AS_NODE`，官方检查把 `HOME` 重定向到工程内以适配 DSH 沙箱。
- 新增 `pnpm build:dsh`，生成 `dist/dsh/quallens-dsh-plugin-0.2.0.tgz`；默认三件套发行合同保持不变。
- 新增 CLI `quallens project` 与 `quallens diagnose --compact`，分别提供轻量工程上下文和有界诊断输出。
- 新增 `pnpm test:dsh` 与 `cli.mjs` 的 `project`/`--compact` 回归。
- 浏览器端为每个 `quallens_*` 工具注册结果卡片（状态、计数、Top findings、缺口、产物），并新增右侧栏 `QualLens` 面板：概览、UI 设计、设计、素材、设备、上架六个页签；面板按钮只把指令交给当前会话模型，不绕过 DSH 审批与 QualLens TTY。
- 卡片与面板改为多页签布局，并全面改用 DSH 设计令牌（`--dsw-alias-*` 语义色、`--dsw-radius-*`、`--dsh-content-font-size`、`--dsh-font-family-*`、`--dsh-hairline-width`、`--dsw-focus-ring-*`、`--dsh-scrollbar-*`），浅色/深色/跟随系统与字号设置下与宿主一致。
- 设计页签新增“审阅维度”卡片与页面/组件计数；素材页签补 `darkShots` 字段；设备页签按动作裁剪指令参数；产物与“查看报告”改走 `tab.actions.openResource` 打开右侧栏文件预览。
- 修复本地安装 DSH 插件后 `quallens-tools` 行未加载：插件不再在运行时 import `@deepseek-ai/dsh-tools`，改为内置 DSL→JSON Schema 的 `defineTool`/`ToolArgsError`；面板与服务不受影响，新会话可看到全部 13 个 `quallens_*` 工具。
- 修复 `renderResult` 不输出 `items` 的问题：设备/模拟器清单、规则目录等此前只给模型一个数量，模型拿不到可操作的名称。
- 修复 `quallens_assets` 的 `locale` 校验：原复用无障碍报告的 `locales` 规则（`zh`/`en_US`/`zh_Hans_CN`）会拒绝渲染器唯一接受的 `zh-CN`，现按 `zh-CN`/`en` 单独校验。
- 卡片与面板文案注册 `quallens` locale 命名空间，`zh`/`en` 双字典跟随 DSH 语言即时切换；发给模型的指令同样跟随语言。
- `QualLens` 页签类型改为按工作区注册：客户端用 `uiSession` + Workspace 控制器定位当前会话的根目录，向 `GET /api/quallens/context` 询问后，只有 HarmonyOS 工程才注册页签类型与引导卡片；切回普通目录时注销，切回工程时重新注册，`~` 这类目录不再出现入口。
- 面板冷启动回填改由宿主重新投影 `.quallens/dsh/results/*.json`（`GET /api/quallens/results`，与卡片同一个 `cardMeta`），新会话或重启后仍能看到上一次的报告。
- 修复 `/api/quallens/*` 路由从未注册的问题：服务构造时 `webServer` 尚未激活，一次性探测落空后所有请求都落到宿主的通用 404；改为 `ctx.inject(['webServer'])` 等待服务后再注册。
- 静态检查不再包含测试与夹具代码：新增 `isTestPath`（`ohosTest`/`test`/`mocks`/`fixtures`/`largefixture` 目录与 `*.test.ets` 等后缀），`check` 与 project 级 `scan` 会排除它们并回传 `excludedTestFindings` / 「已排除 N 条…」。实测同一工程官方检查由 916 条降到 166 条，排除 750 条。
- 设备结果按动作分文件：`device-list.json` / `device-logs.json` / `device-crash-collect.json` 等各自保留，`device.json` 作为「最新一条」镜像供面板回填，不再互相覆盖。
- 设备列表补 `device · phone` 这样的来源标注；载荷没有型号/API 版本时明确登记为缺口，避免把「只拿到身份」当成设备矩阵已验证。
- 新增 UI 设计能力：CLI `quallens design generate/brief` + DSH 工具 `quallens_ui_design`，模型给结构化页面、项目内置设计系统渲染 HTML/说明文档/Markdown/规格 JSON；面板新增第 6 个「UI 设计」页签（需求、范围、设备、配色、风格、主色 + 设备预览框 + 继续修改）。
- 工具卡片改版：默认展示结论行与 2–3 个指标块，发现/缺口/产物收进「详情」；产出型能力（UI 设计、素材、设备、状态、文档）按产出描述，检查型能力才报问题数。
- `quallens-harmonyos` skill 改为按用户说法路由（整体体检 / 扫代码 / 官方规范 / 卡顿崩溃 / 设计 / 上架 / 设备 / 文档），含糊时只问一个问题并给选项；`/quallens` 命令新增「设计一版界面」。
- 修复 `quallens_ui_design` 两个接线问题：`design generate/brief` 缺少 `--input -`；结果 schema 的 operation 枚举缺 `ui_design`。
- 报告预览分级：HTML/SVG/PNG 产物改由宿主 `GET /api/quallens/report` 提供并在浏览器页签打开，素材页签把前 3 张海报画成缩略图；Markdown/JSON/日志仍走文件预览。该路由只读 `.quallens/` 内文件，并允许报告页从应用来源发起的导航与子资源加载。
- 概览新增“较上次”对比（同一工具前后两次结果的数量与新增/消失发现）与“修复预览 → 应用并复检”闭环入口；两者都只派发指令，写入仍由 DSH 审批。
- 新增 `/quallens` 斜杠命令（打开面板或运行扫描/诊断/官方检查/设计审阅/上架预检）与输入框上方的一次性提示条，每个工作区可关闭并记住。
- 发布素材改为抓图优先：CLI `assets poster` 未提供 `--shots` 时自动调用 `device.capture`，在真机/模拟器上启动应用、抓首屏并按 `--labels` 逐页截图；DSH 面板先调 `quallens_device` 的 `capture`，再把返回文件交给 `quallens_assets`；IDE 的“抓图并生成”在无已有截图时自动抓图。抓图仍要求 DSH 审批/真实 TTY。
- 素材页签改为“抓图并生成”主路径：设备、页面入口、启动开关前置，已有截图收进高级开关；默认全选三类设备，语言改为下拉，校验状态不再读取不存在的字段；六个页签改为 3×2 网格，窄侧栏不再把标签截成省略号。
- 修复素材校验指令携带 `output` 导致 `validate` 必然失败；修复质量排除后维度 `findingIds` 残留已删除发现；非法 glob 现在变成可读配置缺口而不是扫描崩溃；排除匹配缓存正则与路径集合。
- 修复深色主题只能借用浅色截图、`brand.surface`/`brand.fontFamily` 未生效、深浅 Logo 不按主题选择、海报页脚按深浅总数计页、上传清单把深浅合计当成单套张数的问题；`--theme dark` 现在可只用 `--dark-shots` 生成。
- 修复 `quallens_check` 的三处数量不一致：`counts.total`（916）与 `counts.findings`（回传 20）分开命名，摘要写明“回传 20 条”，退出码回退到 lint/arkts 的聚合值，样本改为规范化 findings（带 ruleId）。
- 结果文件现在把自己的 artifact 路径写进 `artifacts`，冷启动回填的面板因此能看到“最近产物”；`assets validate` 未指定 `shots` 时自动复用上次海报的输入截图并在摘要里说明。
- 结果卡片与会话存储拆分：`client/store.ts` 去掉 React 依赖（`useSessionCards` 移到 `client/use-cards.ts`），使冷启动回填能在 `pnpm test:dsh` 的 Node 环境中直接回归。
- `tsconfig.json` 排除 `packages/dsh-plugin/src/client/**`：浏览器端由 esbuild 打包，工作区不安装 React 类型，改由 `pnpm test:dsh` 与桌面实机验收覆盖。

### P7/P8/P9 质量能力与发行

- 新增 `concurrency` 扫描维度（Worker/TaskPool/@Concurrent）与 `api-deprecation` 维度（按已安装 SDK 的 `@deprecated`/`@useinstead` 声明匹配）。
- 新增 `govern release-config`（ArkGuard 混淆与 keep 线索）、`govern multidevice`（断点/避让区/方向/deviceTypes）与 `govern app-config`（app/module 配置、入口与资源引用）。
- `govern lifecycle` 新增 RDB `ResultSet` close 配对；治理 Finding 附加 `ruleSource`。
- 修复 `pnpm package:dist` 在 `npm pack` 阶段被 SIGKILL 的问题：关闭 npm update notifier、限制日志级别并增加最多 3 次子进程重试；P8 三件套重建后 dist 与宿主证据绑定一致。
- 新增 `govern migration`（V1→V2 清单）、`govern architecture`（分层/跨层/导入环）与 `govern web-security`（ArkWeb 明文/混合内容/JSBridge/调试开关）。
- 新增 CLI `quallens test run`：固定 `hvigorw test`/`onDeviceTest`，解析 `test_result.txt` 与 `coverageReport.json`，生成 `quallens.tests/1` 报告；执行需真实 TTY 批准。

## 0.2.0 - 2026-11-13

本版把 0.1.0 之后累积的 7 批增量合并为 0.2.0 发行版；三件套版本号、SBOM、
插件描述符、`CORE_VERSION` 与发行文档同步到 0.2.0。

### 全项目走查与真机验证修复

- Debug Kit 设备信息将系统总内存按 GiB 展示，避免 11 位字节数被手机号脱敏规则误判为 `[phone]`。
- 修复设计核验面板未加入允许面板列表导致的 `UNKNOWN_PANEL` 提示和面板不持久化；窗口尺寸与避让区统一标注 vp，颜色模式和横纵断点改为可读名称。
- 日志、网络与轨迹时间统一为 24 小时制；导航/路由状态由数字枚举改为中文状态；帧间隔事件限制为每 30 秒最多一条，避免空闲窗口刷屏。
- CLI `check --format text` 改为按 Finding 渲染，不再输出原始 JSON；官方 ArkTS 检查失败时附带可操作的底层错误摘要。
- 真机验证脚本接受已连接真机或模拟器，不再硬编码 emulator；宿主验证完成后把当前插件 ZIP、HAR、CLI 哈希写回证据文件。
- `live-product.mjs` 移除已废弃的 `--preset` 参数，并递归收集海报输出文件，恢复 DeepSeek 全链路验证。
- README 修正设置页页签数量为四个：常规 / 模型 / 记忆 / 规则。

### Windows 兼容、CLI 检测与设置页优化

- DevEco CLI 自动发现增加 nvm/fnm/Volta/asdf/Scoop、npm 全局目录和登录 shell PATH；Windows 通过 `PATHEXT` 解析 `devecocli.cmd/.exe`，并从 npm shim 解析到 `cli.js`，修复“已安装但未检测到”。
- 首页 CLI 提示改为紧凑两行布局，区分重新检测、手动路径、安装和稍后；避免提示卡大面积空白。
- 设置页内容最大宽度从 960 提升到 1280，收紧分区/行/间距；标签栏切换增加滞后阈值，设置滚动条固定占位并保留滚动位置，减少点击操作时的滚动跳动。
- Windows 进程执行改用 `taskkill /T /F` 关闭进程树；工具链发现支持 Windows DevEco Studio、`node.exe`、`hdc.exe`、`ohpm`/`hvigor`；受管安装增加 Windows Node ZIP 解压、win32 catalog 与 Node 哈希。
- Hvigor 插件、Debug Kit 验证脚本、重型分析、资源栅格化和模型凭据增加 Windows 代码路径；新增 `docs/user/windows-compatibility.md` 兼容矩阵。当前没有 Windows 实机环境，矩阵中的实机验证项仍需补证。

### DevEco CLI 最新版检测与一键安装

- DevEco CLI 不再固定 1.3.5：在线安装从 `registry.npmjs.org` 解析 `@deveco/deveco-cli@latest` 及依赖闭包，实际版本、来源和文件哈希写入 receipt；Node 仍固定 22.22.0。
- 插件首页新增 DevEco CLI 提示条：缺失时提示安装最新版，已安装旧版只提示升级；支持一键安装/升级、手动指定路径和“改用受管最新版”。安装仍保留一次审批。
- CLI `doctor`/`environment check` 显示当前与最新版本；`environment install --apply` 默认安装 latest，支持 `--version` 指定版本；`environment download` 输出解析后的 catalog。
- 显式配置的 `QUALLENS_DEVECO_CLI` 始终优先；受管与 PATH 同时存在时选择版本较高者；latest 不兼容时明确报错，不静默回退。
- 本地 DevEco 文档不再写死 knowledgebase 1.3.5，改为读取已安装包并通过能力探测确认兼容性；离线包保持打包时快照语义。
- 跟进 DevEco CLI 1.3.12 命令面：`ui layout` 的数组 bounds、`ui find`/`ui click --id`、`run` smoke 结果均已兼容；新增 `quality.devecoCheck`（Code Linter/ArkTS）和 `quality.devecoCompat`（API 兼容性 codeLocation），CLI 增加 `quallens check` / `quallens check compat`。
- 崩溃定位接入官方 `log --crash` / `log --stack`：`crash.collect` 在采集后写出 `crash-report.json`（故障线程帧 + 工程内文件/行号），并支持 `--path` 直接分析工程内 faultlog 或采样栈文件（CLI `quallens crash analyze`）；`device.capture` 增加真机 `ui screenrecord` 录屏证据，失败只记为缺口。

### 上架审核精准度与设备海报

- 上架审核新增 `AG-INFO-02:image-spec`：按 9:16 / 3:2 / 16:9 分组建模，校验每设备最低分辨率、单张 ≤5MB、3–10 张数量与重复内容；无法归类的比例单独报出。
- 新增视觉复核通道：模型声明图片能力时，最多 3 张截图随候选发送，检查个人信息、第三方元素、机型外观与宣传一致性；截图 Base64 不进入报告、证据或日志。
- 新增 `appgallery-notes.md` 提审备注草稿，覆盖访问方式、名称/主体差异、备案、单机声明、广告、生成式 AI 资质与隐私同意方式，只含占位符。
- 新增 `device.capture` 一键抓图工具与 IDE“一键抓取截图”：固定 devecocli 子命令重装启动、抓首屏（含权限弹窗）、按标注点击入口逐页截图，产物落在 `.quallens/captures/<id>`。
- 发布素材收敛为“设备宣传海报”：移除品牌 kit、比例海报与 `--preset`/`--ratios`，一页一张、按设备出图，新增 `--dark-shots`、上传清单与逐设备目录导出。
- 海报构图改为双机错位叠放（13.5% 横向重叠、12.5% 纵向错位、后机 0.835）、三枚径向光晕、机身圆角/挖孔/侧键/高光/投影与空气透视；手机竖版“上文案下双机”，平板/电脑“左文案右双机”。
- 海报新增可断言校验：文案与设备 bbox 不相交、对比度 ≥4.5:1、标题 ≤8 字/副标题 ≤20 字、画布尺寸与商店规格一致、SVG 无 NaN。
- 品牌色自动提取：优先 `color.json` 的 brand/primary/accent，其次应用图标平均色（8bit RGB/RGBA 非隔行 PNG）。
- PNG 栅格化下沉到 `core.rasterizeSvg`，IDE 导出与 CLI 共用；`assets.mjs`、`appgallery.mjs`、`toolchain.mjs`、`cli.mjs` 覆盖新契约。

### AI 运行时技能、知识检索与稳定性

- 修复并行只读工具在 `development-exposure` 上互相抢锁导致的 `RESOURCE_BUSY`；同进程按工程串行化并做有界重试。
- 模型流上限从 512KiB 提升到 2MiB；`MODEL_OUTPUT_LIMIT` 时切换“仅回答”兜底轮，错误携带工具名与字节数。
- 工具失败改为 `attempts`，只有权限拒绝等硬失败进入 `missing`；有有效回答时不再因可恢复工具失败显示 `incomplete`。
- 原生工具模式不再在 system prompt 重复工具目录，降低每轮输入 token；上下文窗口按模型 `contextTokens` 计算并在 70% 压缩。
- `knowledge.read` 同时接受 `kbdoc-...` 与 `kb-...`；普通聊天按输入自动检索内置知识库并注入有界参考上下文。
- 新增运行时技能目录与路由：15 个技能、`/skill <id>` 显式选择、触发词匹配、`skill.list`/`skill.read` 工具、`.quallens/agent/skills.json` 启用状态、CLI `skills list|mode|enable|disable`、Bridge `skills.list|apply`。
- Crash AI 对 schema/证据校验失败做最多 3 次有界重试；`pnpm test:all` 增加 `providers.mjs`、`model-stream.mjs`、`bridge.mjs`、`protocol-2.0.mjs`、`skills.mjs`。
- 设置页“记忆 → 运行时技能”新增管理面板：`auto/manual/off` 与逐技能启停，经 Bridge `skills.list|apply` 保存。
- 知识库改为 Agent 首次知识查询时懒加载（`LazyKnowledgeIndex`），普通聊天不再承担约 2.5s 的解压/索引成本。
- 新增 `ai-cases.json` 与 `ai-eval.mjs`：14 条技能路由/知识检索评测，纳入 `pnpm test:all`。
- 对话持久化增强：启动时自动恢复最近一次已归档 Agent 对话，继续携带历史上下文。
- 图片输入：支持 PNG/JPEG/WebP（单张≤3MiB、最多2张），DeepSeek/OpenAI/Anthropic 协议分别映射为 `image_url` 或 Anthropic image block；报告只保留图片元数据与哈希。

### HarmonyOS Skill 能力融合

- 新增 `arkts-contract` 扫描维度与规则来源元数据；Finding/SARIF 保留 skill 路径和章节，不在运行时读取外部 skill 目录。
- 静态规则扩展到 68 条，新增 ArkTS 语法契约、ForEach/LazyForEach/Repeat、List/Grid/WaterFlow 子组件约束、@Param 写入、组件复用、同步图片加载、watcher/HiTrace/生命周期和废弃属性检查。
- 新增 `crash collect` CLI/Agent 工具：固定 hdc 命令采集 faultlog、hilog、设备和构建信息，生成 `capture.json` 并进入复现分析；复现报告新增前置条件、步骤、置信度、采集来源和证据引用。
- Debug Kit 问题包新增 `context.json`（页面/导航栈、配置版本、最近操作、内存样本）；Debug 构建启用 `jsLeakWatcher`，API21+ 新增 `FaultLogExtensionAbility` 延迟故障接收。
- Crash 支持 Freeze 候选；模型可选输出责任域、缺失证据和验证建议；FD 分析提示 20000 句柄审查阈值。

### 设计审阅、对话式 UI 设计、发布素材与运行时设计证据

- 设置页移除工具页签，收敛为常规/模型/记忆/规则；运行环境诊断移至首页弹窗，构建模式与 Debug Kit 请求移至运行与调试，并压缩模型、记忆和规则页的冗余内容。
- 模型输出预算改为任务型：普通对话 4096、Agent 8192、UI 设计单页/自动 8192、整套 12288、设计审阅 8192，思考模式至少 32768；用户显式配置优先，并按已配置的上下文窗口裁剪；设置页、CLI 与 IDE 文档同步说明。
- 设计规范校验把页面模板默认状态计入 DS-STATES，单页入口页不再要求返回；避免模型省略可选字段时产生虚假缺口。
- 新增项目内置 HarmonyOS 设计系统 `packages/core/src/design-system`：统一语义色、字阶、间距、圆角、触控、断点、设备矩阵、页面模板、HDS 组件映射和 H7 检查；UI 设计与设计审阅共用，运行时不读取或引用外部 skill 规则文件。
- UI 设计支持多设备（手机/折叠/平板/电脑）与单页/整套页面；`/design` 输入为空时自动填入“产品/场景、目标用户、支持设备、页面描述、风格/主题、约束”模板，用户直接描述应用时由 Agent 规划页面。
- UI 设计产物新增 `ui-design-doc.html` 与完整 `ui-design.md` 项目说明文档；对话卡片新增说明文档预览与 Markdown 导出，HTML 预览支持设备/页面切换。
- 设计审阅新增沉浸材质与减弱动效线索检查，并把规则来源改为产品内置 `design-system/*`，不再输出外部 skill 路径。
- 输入区模型触发器改为去重短名称并限宽省略；弹层与提示保留完整模型名和真实模型 ID，设置页模型下拉同步使用统一投影。
- 设计审阅改为 `/design-preview` 与独立 `design-review` 任务：读取当前产品页面、组件、主题、颜色和设备声明，输出报告优先的 HTML/Markdown/JSON；移除设计表单、设计板、设计合同、handoff 和 ArkTS 提案。
- 设计审阅规则扩展到主题/对比度、Token 命名、字号底线、触控热区、无障碍名称/角色/图片/输入、焦点、硬编码文案、占位符、RTL、安全区、弹窗上下文、列表虚拟化和返回路径；每条规则关联 H7 基线、影响、整改建议和复检方法。
- 设计审阅将同一规则的多处发现收敛为问题组，报告新增优先整改、规则覆盖矩阵、问题分组证据和运行验证清单；IDE 结果页同步显示分组、优先级和复检项。
- 新增 `/design` 对话式 UI 设计：输入区提供配色、主题、风格、页面类型和设备参数；需求缺少目标用户、页面类型、核心任务或关键内容时先引导补充。Agent 通过 `ui-design.generate` 输出结构化页面规格，固定渲染器生成完整响应式 HTML。
- 对话结果新增 UI 设计卡片、版本链、设计假设、完整 UI 弹窗预览、HTML 导出和基于版本继续修改；HTML 写入 `.quallens/artifacts/ui-design/<designId>`。
- 新增 `assets` 任务：生成 AppGallery 或宣传海报规格、SVG/HTML/PNG、规格校验和 manifest；不自动上传或发布。
- IDE 首页新增“设计审阅”和“UI 设计”两个独立入口；上架审核结果可进入“发布素材”。设计审阅使用原生报告页，UI 设计使用对话卡片和 JCEF 完整页面预览。
- IDE 的“导出设计包/素材包”改为带运行 ID 的目录级多文件导出；素材逐版本输出 SVG/HTML/PNG，并支持工程内 PNG/JPEG 品牌 Logo 嵌入。
- Debug Kit 新增“设计核验”：读取窗口尺寸、避让区、断点、字体缩放和颜色模式。
- CLI 设计命令收敛为 `design preview`；UI 设计在 DevEco 对话中完成。设计审阅/素材共用 Analysis Worker 和 TaskSpec/TaskReport。
- 新增设计与素材回归、CLI/IDE 多文件导出、Logo 路径与格式校验、产品范围排除 fixture、截图数量/重复/格式和 PNG 栅格化验证。
- 新增 `test:live-product` 远端全链路入口：确认实际模型 ID 后验证探测、Agent、Crash、AppGallery AI、设计和素材；证据不保存密钥、提示词或模型原文。
- 设计/素材改为受管产物通道：截图、Logo、SVG、HTML 和文档写入 `.quallens/artifacts/<task>/<runId>`，Bridge 只传引用、大小和哈希，避免高清素材触发 8 MiB 消息上限。
- 素材新增三截图叙事、截图标注、自动字号适配、品牌预设 `assets kit`、Edge/Chrome 无头 PNG 栅格化、ZIP/打开目录导出和同名文件预览。
- 设计审阅新增配色与主题角色覆盖分析；UI 设计新增单文件 HTML 渲染、XSS 转义、外部资源禁用、版本链和响应式 HTML 回归。
- AppGallery AI 对无效或漏项输出最多自动重试两次；Debug Kit 设计核验新增组件快照、布局溢出、裁切、疑似重叠、小触控目标、安全区偏差和前后断点变化证据。
- 新增视觉黄金回归和隔离 DevEco 宿主专项：设计/素材真实目录选择、逐文件选择、覆盖差异、进度/取消/重试、PNG/ZIP，以及预置 DeepSeek Flash 后的真实对话和 AppGallery AI。

## 0.1.0 - 2026-11-10 对话与 UI 收敛

- 对话发送前校验活动模型；未选择模型时不再创建失败任务，草稿、引用和附件保留，并提供“选择模型”直达动作。
- Agent 页面移除通用任务标题、状态摘要和“结果/阅读/证据”页签；系统错误改为单条内联通知，不再渲染成助手回答。
- 用户气泡按内容收缩，结果卡片不再吸收剩余高度；增加状态行、上下文折叠、流式跟随、回到最新和截断提示。
- 统一失败/不完整/已停止状态语义；状态栏只显示 Core 健康度；修正 OpenAI/Anthropic Provider 展示和英文无模型提示。
- IDE 每次请求改用独立 `ide-turn-*` 临时线程，`ide-turn-*` 纳入自动回收，避免共享 `ide` artifacts 达到 128 份后阻断后续对话。
- Debug Kit 将关键交互高度统一到 44vp，覆盖标题栏、操作按钮、筛选、Mock、扩展、组件树和内存面板。
- 宿主证据门禁新增 `current-package-rerun` 与 `verifiedAt` 要求，拒绝仅重绑包身份的旧证据。
- 当前三件套：ZIP `16723cf3…`、HAR `edbab10a…`、CLI `84748155…`。最终包宿主功能、流式 4/4、协议拒绝、presentation EN/ZH 各 405/405 和个人 DevEco 无模型对话通过；260px/150% 设置·记忆页学习摘要裁切已修复。

## 0.1.0 - 2026-11-09

### 品牌与仓库

- 项目名称统一为 **QualLens / 质镜**。
- 全局更新仓库名、包作用域、插件 ID、CLI 命令、数据目录、环境变量、HarmonyOS bundle、Debug Kit HAR、报告 schema 和文档。
- 不保留旧名称兼容别名；旧配置、旧报告和旧发行包需要按迁移说明重新生成。

### 核心能力

- ArkUI 静态扫描：5 个维度、35 条规则，使用真实 ETS AST 和 SDK 声明。
- 组件文档与示例：HTML、Markdown、JSON 和多页静态站同源；安全示例真实编译。
- Debug Kit：环境切换、`hot/restart/next-launch` 开关、Mock 规则、网络条件、日志、性能、内存、Web、组件检查、问题包。
- Crash 与深度诊断：JS/Native/Freeze 事实、规则候选、可选模型复核、八字段复现报告、SourceMap/Freeze/FD/Heap/Trace 分析。
- 质量治理：变更影响、测试、隐私、包体、依赖、无障碍、资源生命周期和功耗八类只读任务。
- CLI、Hvigor 插件和 IDE 工作台共享任务合同与报告投影。

### 交付与合规

- 新增开源社区文件、CI、SBOM、第三方许可清单、隐私与数据处理声明。
- `.gitignore` 不再拦截 `docs/**` 和 `tests/**`。
- 签名配置从受跟踪的 HarmonyOS 工程配置中移除；签名材料必须由用户本地提供。
- 新增敏感信息扫描脚本。

### 已知限制

- 官方要求的非实现作者独立复核和真实开发曝光尚未完成。
- HarmonyOS 6.0.0（API20）设备/模拟器运行证据尚未完成。
- 功耗、FD 申请栈、服务卡片系统渲染和部分宿主布局矩阵仍未通过。
- 以上限制不因本版本存在对应实现而视为验收通过。
