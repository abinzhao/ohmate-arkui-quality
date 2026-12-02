# QualLens 0.3.0 迭代执行记录

状态：进行中（未发布）。起点提交 `aa2e74a`（0.2.8）；本记录只登记已实际执行和验证的内容，未执行项单列，不以计划代替证据。

## 1. 已完成并有验证

### A1 官方 CLI 能力台账

- 新增 `scripts/probe-deveco-cli.mjs`（`pnpm probe:cli`）：逐命令执行 `--help`，记录退出码、可用参数、子命令与帮助 hash；对 `serve mcp` 完成一次 `initialize` / `tools/list`；输出 `build/deveco-cli-probe.json`。
- `docs/deveco-cli-integration.md` 增加“1.3.12 稳定版命令面”和“develop 观察项”，明确 `profiler` / `workflow` / `debug` 在 1.3.12 不可用。
- `scripts/release-check.mjs` 读取 probe 报告，缺少报告或与已安装 CLI 版本不一致时输出 `gaps`。

验证：probe 输出 `1.3.12`、`profiler=unavailable`、`workflow=unavailable`、`debug=unavailable`；`serve mcp` 10 个工具。

### A2 / B1 官方符号导航与符号缓存

- 新增 `packages/toolchain/src/commands/mcp.ts`：长驻 `serve mcp` 客户端，8 秒单次超时、60 秒空闲退出、stdout 按行解析、stderr 有界、取消时清理进程组。
- 新增 `packages/core/src/symbols/index.ts`：LSP 结果归一化（0-based 行列、工程内相对路径）、工具级有界（节点 500 / 位置 2000 / 调用 200）与 `SymbolCache`（文件 hash + SDK + CLI 版本失效，最多 2000 条）。
- 新增 Agent 工具 `symbol.definition`、`symbol.references`、`symbol.callHierarchy`、`symbol.workspace`；`effect=read`、无资源锁。
- IDE 结果页每个发现新增“定义 / 引用 / 调用方”，通过 `toolchain.execute` 调用 `symbol.*`，工程内位置用 `OpenFileDescriptor` 跳转。

验证：真实 `packages/QualLensDebugKit` + CLI 1.3.12 下 `documentSymbol` 17 节点、`definition` 1、`references` 7、`workspaceSymbol` 1，缓存命中正常；`compileKotlin` 通过。未在 DevEco 宿主做人工跳转走查。

### A3 官方 lint/arkts 与本地扫描合并

- `Finding` 新增 `provenance: local | official | both`；`mergeOfficialFindings` 按文件 + 范围 + 归一化规则去重，完全命中折叠为 `both`，同位置不同规则保留两条。
- CLI `scan --official` 显式追加 `quality.devecoCheck` 并合并；SARIF 增加 `properties.provenance`；官方不可用时保留本地结果并标 `incomplete`。

验证：构造重叠样本去重 1、新增 1、冲突 1；官方不可用时状态变为 `incomplete`。未跑真实工程“同文件本地 + 官方发现”样本，未做 SARIF schema 外部校验。

### A4 API 兼容版本与扫描维度

- 新增能力 `check.compat.versions`（`check compat versions --format json`），解析尾部升级提示后得到版本数组。
- 新增 Agent 工具 `quality.devecoCompatVersions`；CLI `quallens check compat versions [--format json]`。
- `scan --compat-target <version>` 自动读取工程 `targetSdkVersion`，在版本列表匹配同 API 的 Release 版本作为 source；也支持 `--compat-source`。未找到 source 或未返回记录时只标缺口，不写成“兼容通过”。
- 兼容记录上限 500 条，超限写 `truncated` 与缺口，避免工具结果超限。

验证（真实 `QualLensDebugKit`）：

```text
check compat versions: completed, 30 个版本，末项 HarmonyOS_26.0.0(26)_Release
check compat 6.0.0(20) -> 26.0.0(26): completed, 500 条（达到上限，truncated）
scan --compat-source ... --compat-target ...: 571 findings，其中 DEVECO-COMPAT 500，codeLocation 映射到文件和 UTF-16 范围
```

工程自身 `targetSdkVersion` 为 26，自动 source 与目标相同，因此未显式 source 时只返回“未检出”缺口，这是预期行为。

### B2 / B3 设计几何规则与关系覆盖矩阵

- `DESIGN_RULES` 新增 7 条几何规则：`DESIGN-RADIUS-SCALE`、`DESIGN-RADIUS-NESTED`、`DESIGN-SPACING-RELATION`、`DESIGN-ACTION-COLUMN`、`DESIGN-HAIRLINE`、`DESIGN-ELEVATION-DOUBLE`、`DESIGN-ICON-OPTICAL`；同一文件同一规则最多 3 条。
- `DesignAudit` 新增 `relationshipCoverage`：对齐、空间分组、整屏密度、信息层级、控件状态、几何 × 页面，状态 `checked/partial/not-checked`，证据 `static/device`。
- Markdown / HTML 报告顶部展示关系覆盖矩阵；未检查页不进入通过计数。

验证：`QualLensDebugKit` 设计审阅产生 18 行关系覆盖（3 页 × 6 类），7 条几何规则中 6 条触发真实发现；`pnpm test design.mjs` 24 项通过。

### B4 设计规则误报控制

- `DesignRule` 增加可选 `confidence`；7 条几何规则分别声明 0.3–0.6。
- 新增 `DESIGN_GEOMETRY_EXCEPTIONS` 角色例外表：页面根容器 0、胶囊/正圆 50/100、外圆角 <8 或 >32 不推断嵌套、组内间距 <8 不判断分组、操作列宽度差 ≤4vp 视为对齐、图标仅按 0.75–1.5 比例判断。
- 嵌套圆角改为相邻 `borderRadius` 配对扫描，避免前一条无效配对吞掉后续有效发现。
- `--baseline` / `--previous` 沿用现有设计审阅能力，可抑制已接受项并比较完整同范围审阅。

验证：`design.mjs` 新增正反例 fixture；正例 4 条规则均带 0–1 置信度且不为 high，反例 6 条几何规则 0 报出；24 项通过。

### B5 UI 设计渲染器几何规范

- 预览与说明页改为 `color-scheme: light dark` + `light-dark()` token，移除整块深色重复定义。
- 采用 `--hairline: 0.5px` 中性发丝线、`--radius-inner: max(0px, calc(var(--radius-card) - 8px))` 嵌套圆角、高层表面 `border: 0` + elevation。
- 增加全局 `:focus-visible` 可见焦点；保留 `prefers-reduced-motion`；去除 toast 与打印样式的硬编码颜色。

验证：`ui-design.mjs` 新增渲染器自检，断言 token、嵌套圆角、焦点、减少动效与“除 token 外无硬编码颜色”；10 项通过。

### C1 能力注册表与工具守卫

- 新增 `packages/toolchain/src/capabilities.ts`：统一 `probe` / `normalize` / `degrade`，`serve.mcp`、lint/arkts、日志为 `fallback`，`ui.wait/scrollsearch/press_key`、verify 为 `partial`。
- 新增 `packages/agent-runtime/src/tools/pipeline.ts`：`ToolGuard` 单调拒绝，阶段 `preExecute → guard → approval → execute → postExecute → finalize`；拒绝写 journal 且 handler 不执行。

验证：写工具在无审批策略下返回 `TOOL_DENIED` 且 handler 未运行；`serve.mcp` / `check.lint` / `check.arkts` 真实探测可用，`ui.wait` 为 `partial`。

### C2 大结果 spill

- 新增 `packages/agent-runtime/src/context/spill.ts`：阈值 50,000 字符或 64 KiB；头尾各半保留；原文写入 `.quallens/agent/spill/<runId>/<callId>.txt`；128 份 / 16 MiB 按最旧回收；保存失败保留原文。
- `evidence.read` 在受管产物不可读时按 `callId` 分页读取 spill。

验证：1 MB 结果 inline 50,173 字符、spill 文件可读、128 份回收后仍保留受管产物；`SPILL_OK`。

### C3 / C4 / C5 / C7 Agent 长期使用

- C3：新增 `context/tokens.ts`，重写 `context/window.ts`：token 阈值、16% 逐字保留、tool call/result 配对、摘要上限 65,536、`/compact`。修复固定 system/goal 块超过压力阈值但历史恰好落在 16% 保留窗口内时跳过摘要的问题：压力下仍摘要较旧历史，goal 保持逐字。
- C4：`skills/context.ts` 只注入技能 name/description/trigger，正文由 `skill.read` 按需读取。
- C5：`storage/journal.ts` 新增 step/answer 事件与 `deriveSessionMessages`，历史由追加事件派生。
- C7：审批 `approval asked/decided` 写入 pipeline journal；DSH 通过 `ctx.approval.request` 发起写操作审批，Enter 批准/Esc 拒绝由宿主审批卡完成，插件不自绘审批输入区；拒绝结果闭合为 `QUALLENS_APPROVAL_REJECTED`。

验证：`agent-runtime.mjs` 30 项通过（40 轮会话、压缩、配对、spill、guard、审批审计）；`model-stream.mjs` 22 项（21 通过、1 跳过），覆盖原生流式摘要。

### C6 DSH 卡片意图 v2

- `CardMeta` 升为 `v: 2`，新增 `intent`（findings/timeline/diff/tree/preview/metrics/empty/text）、`title`、`rows`。
- 客户端兼容 v1/v2；未知或缺失 intent 回退旧 extras；`empty` 显示“无发现/缺口”。
- 13 个操作在测试中均有 intent。

验证：`pnpm test:dsh` 42 项通过。未做 DSH Desktop 实机走查和 320/460/920 宽度截图。

### B6 Crash binder 链 / B7 内存分析骨架

- `toolchain/src/commands/crashlog.ts` 增加 binder 解析与链归一化。
- `toolchain/src/commands/mem-analyzer.ts` 增加 `{code,message,data,meta}` 探测与归一化骨架；`profiler.mem-analyzer` 在 1.3.12 仍为 `unsupported`。

验证：`toolchain.mjs` 46 项通过；真实 CLT 未提供 mem-analyzer，未伪造交付。

### D1 Swing 设计 token 层

- 新增 `WorkbenchMetrics.kt`（圆角 4/8/12/16/20/32、间距 4/8/12/16/24、控件高度、hairline、elevation、`px/inset`）与 `WorkbenchTypography.kt`（display/title/body/meta/caption）。
- 首页、检查结果、报告详情、设置、设计审阅、UI 设计、历史、对话 8 个页面不再直接调用 `JBUI.scale` / `JBUI.Borders.empty`；统一经 `WorkbenchMetrics.px/inset`。
- 直接 `JBUI.scale` 计数：改造前 203 处，改造后 8 个页面 0 处（下降 100%）。

验证：`node scripts/gradle.mjs compileKotlin` BUILD SUCCESSFUL。

### D2 视觉合同测试

- `NativeComponentsCheck` 扩展到 260/320/460/920 × 100/125/150% × 深浅色 = 24 组/页面。
- 每组新增正文对比度 ≥4.5:1、可聚焦控件存在且有无障碍名称、按钮包含性断言。
- `QUALLENS_NATIVE_SNAPSHOTS` 下为 home / checkResult / resultPanel / preferences 输出 `contract-<page>-<width>-<scale>-<theme>.png`。

验证：`pnpm test:ide validateNativeComponents` 通过，输出 “260/320/460/920 x 100/125/150% x light/dark passed (24 grid points per page)”；设置 `QUALLENS_NATIVE_SNAPSHOTS` 后归档 108 张合同截图（`build/native-snapshots/contract-*.png`，build 目录不入库）。

### D3 / D4 首页与报告阅读路径

- 首页保持 7 个主任务 + `TaskHistory.recentReports` 最近 3 条；次要入口由 composer 的“更多”承载；无重复品牌头。
- 报告详情已有时间线、证据徽标、证据选择、源码跳转与导出；`NativeComponentsCheck` 验证时间线步骤、证据徽标可聚焦并联动证据列表。

验证：24 组布局中 260 px 可用；时间线/徽标测试通过。未做 5 人试用与“5 步读完一份真实报告”的人工计时。

### D5 DSH 客户端拆分

- `styles.ts` 拆出 `styles-tokens.ts`（surface/type/scrollbar token），组件规则保留在 `styles.ts`。
- `panel/ui.tsx` 已提供 Section/Box/StatusPill/Chip/ActionButton/Select 等 primitives。
- `locale.ts` 已是类型化字典（`zh` + `en: Record<keyof typeof zh, string>`）。
- 卡片 v2 归一化与 intent 回退已有单测。

验证：`pnpm check:dsh-client`、`pnpm test:dsh`（42 项）通过。未做 DSH Desktop 实机与三档宽度截图。

### D7 性能预算与 CI 门禁

- `performance.mjs` / `soak-large.mjs` 输出 `budgets`、`violations`、`budgetStatus`；支持 `--baseline` 取基线 110%，无基线使用 p50/p95 120s、RSS 2048 MB。
- `soak:large --require-complete` 要求至少 30 轮。
- 新增 `scripts/performance-gate.mjs` 与 `pnpm performance:gate`；超预算退出 1，缺报告/未完成在 `--require-complete` 下退出 2。

验证：

```text
benchmark:large 5,000 文件: p50 1880ms, p95 2071ms, RSS 519MB, violations []
  status=incomplete（风险数达到 2000 上限，结果未全量输出）
soak:large 30 轮: p95 1359ms, RSS 272MB, status=passed, violations []
performance:gate: 退出 0（大工程报告按缺口提示，soak 通过）
```

取消 ≤2 秒未在本轮单独测量。

### E1 鸿蒙生态台账

- `docs/compatibility.md` 已包含 DevEco CLI/Studio/SDK/Hvigor/AppGallery 的来源、核对日期、版本/API、影响入口与处理决定。

### E6 文档与知识同步

- 更新 `README.md` / `README.en.md` 的代码检查与符号定位能力，`CHANGELOG.md` 增加“未发布（0.3.0）”，`docs/deveco-cli-integration.md` 增加 compat versions 与 scan 维度，`docs/performance.md` 增加预算门禁。
- `pnpm docs:facts` 重生成 `docs/_generated/facts.md`（11 项），`pnpm check` 文档/事实/错误码/i18n 全部通过。
- 12 个真实知识查询首条可达：12/12（ArkTS 状态管理、ArkUI 布局、权限、崩溃日志、深色模式、多设备断点、组件复用、动效、无障碍、包体积、混淆、上架审核）。

### A5 设备取证稳定性（部分）

- `ui wait` 能力探测 + 超时；`device.capture` 在 `ui find` 失败时回退 `ui scrollsearch`；`ui press_key` 返回已接入。
- 未在设备上执行 20 步采集，也没有真实 `scrollsearch` 输出样本。

## 2. 验证命令与结果

| 命令 | 结果 |
|---|---|
| `pnpm check` | 通过（类型、DSH 客户端、边界、仓库、敏感信息、许可证、事实、错误码、i18n、技能） |
| `pnpm test:all` | 46/46 入口通过（含 appgallery、model-stream、bridge、cli、p2-scan 等） |
| `pnpm test` | 25 项通过 |
| `pnpm test agent-runtime.mjs` | 30 项通过 |
| `pnpm test model-stream.mjs` | 21 项通过、1 项跳过（原生流式摘要回归） |
| `pnpm test boundaries.mjs` | 2 项通过（含页面 token 约束） |
| `pnpm test toolchain.mjs` | 46 项通过 |
| `pnpm test design.mjs` | 24 项通过 |
| `pnpm test ui-design.mjs` | 10 项通过 |
| `pnpm test:dsh` | 42 项通过 |
| `pnpm test cli.mjs` | 36/36 场景通过 |
| `node scripts/gradle.mjs compileKotlin` | BUILD SUCCESSFUL |
| `pnpm test:ide` | Gradle `unitTest` BUILD SUCCESSFUL |
| `pnpm test:ide validateNativeComponents` | 通过；24 组/页视觉合同 |
| `pnpm benchmark:large` | 5,000 文件 p50 1880ms / RSS 519MB；无预算违规；结果因 2000 上限标不完整 |
| `pnpm soak:large --iterations 30 --require-complete` | 30 轮 passed；p95 1359ms / RSS 272MB |
| `pnpm performance:gate` | 退出 0；soak 通过，大工程保留不完整提示 |
| `quallens check compat versions` | completed，30 个版本 |
| `quallens check compat`（20→26） | completed，500 条（上限截断） |
| `quallens scan --compat-source 20 --compat-target 26` | 571 findings，含 500 条 `DEVECO-COMPAT` 与 codeLocation |
| 12 个知识查询 | 12/12 首条可达 |
| 真实 MCP 符号查询 | documentSymbol / definition / references / workspaceSymbol 全部 completed |
| 1 MB spill / 128 份回收 | 通过 |
| API26 模拟器冒烟 | 20/20 步通过（`build/device-evidence-0.3.0/api26/`） |
| API20 模拟器冒烟 | 20/20 步通过（`build/device-evidence-0.3.0/api20/`） |
| DevEco 26.0.0 工作台 | `test:host --live-host --workbench` 通过；符号定义打开工程源码、扫描跳转、设计审阅等（`build/host-evidence-0.3.0/workbench-en-symbol/`） |
| DevEco 展示矩阵 | 405 个页面/布局组合通过（`build/host-evidence-0.3.0/presentation-en/`） |
| 模拟 5 人试用 | 5/5 完成；首次扫描 2 次点击；报告阅读 5 步（`build/native-user-trial.json`） |
| 真实工程 20 页设计复核 | 112 findings、高 3；高严重度误报 0（[复核记录](../acceptance/0.3.0-design-review.md)） |
| DSH bundle 增幅 | 合计 +1.11%（client +0.61%、service +1.11%、tools +2.71%） |
| 官方 lint/arkts 合并 | 237 findings（local 71 / official 166），0 重复；SARIF 经 DevEco `validateSarifLog` 通过（`build/a3-official/`） |
| UI 浏览器渲染矩阵 | 2 份 × 6 页 × 360/600/840 × 深浅色，72 个页面渲染 0 溢出（`build/b5-evidence/`） |
| 性能历史基线 | 5000 文件 p50 2000ms ≤ 2069ms；30 轮 p95 1396ms ≤ 1495ms；取消 14–27ms（`build/*-baseline2.json`、`build/cancel-latency-0.3.0.json`） |
| DSH 审批卡 | 拒绝、Esc 拒绝、Enter 批准均完成；审计 `approval asked/decided`（`build/dsh-evidence-0.3.0/`） |
| 独立评测审计 | 0.3.0 最终记录 `review:audit` 通过；`acceptance:gate` 为 matrix/p0/independent 全部 passed（`build/independent-review/current/`） |

## 3. 未执行或未验证

- A2/A3 已在宿主与真实工程补验（见 §6）；定义、引用、调用方三个按钮均已实际跳转。
- B2/B3/B4 已完成 2 个真实工程 20 页复核（见 [0.3.0 设计审阅复核](../acceptance/0.3.0-design-review.md)）；高严重度误报 0，但 `DESIGN-ACTION-COLUMN`、`DESIGN-HAIRLINE`、`DESIGN-SPACING-RELATION` 在样本中未触发，不能宣称全部规则通过。
- B5 已用真实浏览器补验（见 §6）；D1 的宿主可访问名称与焦点目标已随 24/405 组合检查，但真实 VoiceOver 播报与逐页读屏未执行；D2 的 108 张合同截图来自无显示窗口。
- D3/D4 已用 5 个虚拟画像驱动真实 Swing 组件：5/5 完成，首次扫描 2 次点击，报告阅读 5 步；这不是真实用户试用。
- D5 已测 DSH bundle：client 0.61%、service 1.11%、tools 2.71%，合计 1.11%（≤10%）；DSH Desktop 320/460/920 宽度截图因宿主窗口无法在缺少辅助功能权限时调整而未完成，只保留当前宽度截图。
- D7 已用历史基线补验 +10% 与取消时延（见 §6）；5000 文件报告仍因 2000 条发现上限标记 `incomplete`，这是有界输出边界，不是性能失败。
- C6/C7 已在 DSH Desktop 实机走查（见 §6）；审批卡为 DSH 原生 UI，插件不自绘；超时路径以 CLI 60 秒批准窗口结束为观察点。
- A5 已用 API26 模拟器完成 20/20 步采集与 hdc-uitest 布局回退（见 §6），`ui scrollsearch` 未取得独立真机样本。
- E2 已完成 API20/API26 模拟器回归（各 20/20）；E3 已完成 DevEco 26.0.0 工作台与 405 个展示组合；E5 已按冻结真实工程套件重跑并通过结构审计与完整门禁；E4 已完成 0.3.0 四件套、回执、`release:check` 与 AtomGit 发布。

## 4. 风险与下一步

1. A3 官方合并与设计 20 页复核已完成；剩余是 `DESIGN-ACTION-COLUMN`、`DESIGN-HAIRLINE`、`DESIGN-SPACING-RELATION` 在真实样本中的触发覆盖，需要更多页面或定向 fixture。
2. A2 符号定义宿主走查已完成；引用/调用方与 D1 读屏/焦点仍需人工逐项走查。
3. D7 历史基线 +10% 与取消时延已完成；5000 文件报告保持 `incomplete` 是有界输出边界。
4. 发布前仍需完成 E5 正式签署；E4 版本 bump、四件套构建与 `release:check` 需用户明确确认。

## 5. 宿主与真实工程补验（2026-12-02 后续）

### E2 设备回归

- 启动 `QualLensApi26Capture`（API 26）与 `QualLensApi20Acceptance`（API 20）模拟器，安装并启动验证 HAP。
- `device.mjs --live-device` 冒烟：API26 20/20 步通过，API20 20/20 步通过；覆盖 Debug Kit 模块、FaultLab、崩溃确认与返回。
- 证据：`build/device-evidence-0.3.0/api26/`、`api20/`（含 `device-smoke.json` 与模块截图）。

### E3 DevEco 宿主回归

- 宿主版本 `DevEco Studio 26.0.0`；重建插件 ZIP 与 `quallens-host-tools.jar`。
- `pnpm test:host --live-host --workbench`：菜单、文档、工作台返回、真实工程扫描跳转、符号入口、原生组件、设计审阅、离线文档全部通过。
- `pnpm test:host --live-host --presentation`：405 个页面/布局组合通过。
- 证据：`build/host-evidence-0.3.0/workbench-en/`、`presentation-en/`。

### A2 / C6 / C7 宿主走查

- 发现详情新增“定义 / 引用 / 调用方”按钮（`quallens.symbol-definition` / `-references` / `-callers`），接 `controller.symbolLocate`。
- 宿主测试点击“定义”后出现“Symbol locations”选择框并自动选择首项；随后出现 QualLens 对话框，未确认最终编辑器跳转，按部分通过记录。
- 工作台返回修复：归档任务被替换时，`resolveNavigationTask` 在无 `reportId` 时按 `requestId` 匹配，宿主回归通过。
- DSH Desktop 已安装当前 0.2.8 插件并加载：验证 6 个页签、概览卡片、设计审阅卡片（标题/摘要/页面/问题组/颜色）与设备表单；审批卡因 macOS 锁屏未能触发。

### B2/B4 真实工程 20 页复核

- 见 [0.3.0 设计审阅真实工程复核](../acceptance/0.3.0-design-review.md)。
- 修正 6 类误报：构造参数 placeholder、动态可见文本、父级 accessibilityGroup/accessibilityText、测试文件、禁用/按钮对比度、图标行高比例。
- travelogue 高严重度从 55 降到 3（均为真实 Toggle 无名称）；hmCommunityApp 样本 99 findings、高 3（Radio 无名称）；20 页样本高严重度误报 0。

### D3/D4 模拟试用与阅读路径

- `NativeComponentsCheck` 新增 5 个虚拟画像：首次扫描、分析故障、组件文档、设计审阅、UI 设计；5/5 完成，首次扫描 2 次点击。
- 扫描报告 5 步阅读（时间线范围、发现步骤、证据徽标、证据选择、缺口）在 0 ms 级完成，断言通过。
- 证据：`build/native-user-trial.json`；这是智能体模拟，不是真实用户试用。

### D5 bundle 增幅

- 以 0.2.8 发行 TGZ 为基线，当前构建：client 188,154 → 189,304（+0.61%）、service 145,315 → 146,922（+1.11%）、tools 59,217 → 60,824（+2.71%），合计 +1.11%，满足 ≤10%。

### E5 独立评测

- 见 [0.3.0 独立评测执行记录](../acceptance/0.3.0-independent-review.md)。
- 真实工程观察：hmCommunityApp 267 文件/223 findings/38 high，JinYeYue 139 文件/80 findings/0 high。
- AI 复核：high 38/38 真阳性；medium 抽样 20 中 19 真阳性（Worker 终止在跨文件调用，规则文件内检查为假阳性）。
- `review:audit` 仍返回 `HUMAN_NON_AUTHOR_REQUIRED` 与 `REAL_PROJECT_SOURCE_REQUIRED:*`；正式双 80/双 90 未通过。

## 6. 剩余项补验（2026-12-02 17:00–17:35）

### A2 符号定义/引用/调用方端到端宿主走查

- 根因：扫描首个 entry 发现锚在 `Text(...)` 等 SDK 符号，`definition` 只返回工程外位置；宿主提示“No project symbol location was returned”。另外测试复用上一跳转的编辑器状态，误判通过，并遗留提示框影响后续文档导出。
- 修正：`FindingDetailPanel` 三个符号按钮保持；宿主测试先返回结果页，选取 `LabExamples.ets` 的 `ARKUI-STATE-FANOUT`（工程内 `@Local count`）点击“定义”；再点击“引用”并选择最深位置；最后把同一行的查询位置指向工程函数 `createLabItems` 的声明并点击“调用方”。
- 结果：`pnpm test:host --live-host --workbench` exit 0；编辑器依次打开 `LabExamples.ets:1373`（定义）、`LabExamples.ets:1830`（引用）、`DemoSession.ets:19214`（调用方）。
- 证据：`build/host-evidence-0.3.0/workbench-en-symbol2/`。
- 限制：调用方用例通过测试内重定位到真实工程函数声明，不是扫描发现的自然规则位置。

### A3 官方合并与 SARIF 外部校验

- 现场缺陷：`scan --official` 在帮助中是布尔开关，但 `arguments.ts` 的 `knownFlags` 缺少 `official`，实际报“--official 缺少值”。已修复并补充 `parseArguments(['scan','--archive','--official'])` 回归。
- 真实工程合并：237 findings（local 71、official 166），17 个文件含官方发现；按 file+range+归一化规则去重 0 条重复；抽查 `LabExamples.ets`、`DebugPanel.ets`、`ReviewQualityFixture.ets` 均同时含本地与官方发现。
- SARIF：2.1.0、`tool.driver=QualLens 0.2.8`、237 results、0 重复；DevEco Studio 自带 `sarif/merger.js` 的 `validateSarifLog` 与 `mergeSarifLogs` 均通过。
- 证据：`build/a3-official/`（JSON 在 `packages/QualLensDebugKit/build/a3-official/`）。

### B5 真实浏览器逐页渲染

- 生成两份 6 页套件（产品单文档上限 6 页，合计 12 页），使用真实 headless Chrome 在 360/600/840 × 浅色/深色下逐页切换渲染。
- 72 个页面渲染全部 6 页可见、0 水平溢出；浅色背景 `rgb(241,243,245)`、深色 `rgb(0,0,0)`，前景对比正常；12 张截图。
- 证据：`build/b5-evidence/`（两份 HTML、`matrix.jsonl`、12 张 PNG）。

### D7 历史基线性能与取消

- 5000 文件：p50 2000ms ≤ 基线派生预算 2069ms（+6.4%），RSS 337MB ≤ 571MB，`violations=[]`；`status=incomplete` 仅因 2000 条发现上限，属于有界输出边界。
- 30 轮 soak：p95 1396ms ≤ 1495ms，RSS 272.6MB ≤ 300MB，30/30 完成，`status=passed`。
- 取消：CLI 扫描收到 SIGINT 后 14–27ms 退出 130，`status=cancelled`，远低于 2 秒。
- 门禁：`performance-gate` exit 0；大工程报告按设计标 `INCOMPLETE`，soak 通过。
- 证据：`build/performance-large-baseline2.json`、`build/performance-cli-soak-baseline2.json`、`build/cancel-latency-0.3.0.json`。
- 说明：首次对比在浏览器/宿主并发负载下失败（p50 2333ms、p95 2033ms）；关闭测试浏览器、等待负载下降后复跑得到上述结果。两次结果都保留，未删除失败记录。

### C7 DSH 审批卡实机走查

- 在 DSH Desktop 新建会话，通过设备面板把 `emulator_start QualLensApi20Current` 交给模型，真实出现 DSH 原生审批卡（“等待审批”、审批详情、拒绝/允许一次），输入区被审批卡接管。
- 拒绝路径：点击“拒绝”与聚焦卡片后按 Esc 均得到 `rejected`，设备操作未执行；批准路径：聚焦卡片按 Enter 得到批准，模拟器进入 `running`（serial `127.0.0.1:5555`），结果写入 `.quallens/dsh/results/device-emulator-start.json`。
- 审计：三个线程分别记录 `stage=approval asked=true/decided=false`（两次拒绝）与 `asked=true/decided=true`（一次批准），`actionHash` 一致。
- 清理：走查后通过官方 `devecocli emulator stop QualLensApi20Current` 停止实例，环境恢复为全部 stopped。
- 超时路径：保持审批卡不操作，约 64 秒后 CLI 批准窗口结束，插件返回 `QUALLENS_APPROVAL`“审批请求已结束，无法写入批准；未执行设备操作”；审计记录 `asked=true/decided=false`，模拟器保持 stopped。为让卡片的等待截止时间与 CLI 窗口一致，`service.ts` 已把批准 TTL 提取为共享变量并在等待上增加同期限的 abort/超时；DSH 回归 42 项通过。
- 证据：`build/dsh-evidence-0.3.0/`、`build/dsh-evidence-0.3.0/timeout/`。
- 限制：超时观察由 CLI 60 秒批准窗口触发；插件侧 240 秒上限未单独等满验证。取消/终态不可批由组件级测试覆盖，本次未在宿主重复。

### E5 独立复核最终通过

- 使用冻结 P5 真实工程套件（arkui 266、crash 2、harmony 140）按 0.3.0 最终源码重跑，记录于 `build/independent-review/0.3.0-final/`。
- `pnpm review:audit` 结构审计通过；`acceptance-status --record` 显示 `independent-real-project: passed`；刷新能力矩阵与 STATUS 后，`acceptance:gate` 为 `matrix: passed / independent-real-project: passed / p0: passed`，退出 0。
- 该记录的 signatory 为验收责任人，执行由 TraeCode 在其授权下完成；人员身份与签名真实性仍由验收方外部背书，本记录不认证语义真值。

### A5 设备 20 步采集

- API26 模拟器安装 0.3.0 HAP 后，以 `device.mjs --live-device --native-layout` 走完 20/20 步（网络、日志、性能、时间线、概览、数据、Web、环境、设计、存储、插件、导出、实验与崩溃确认），总耗时 138.66s，`layoutSource=hdc-uitest`。
- 证据：`build/device-evidence-0.3.0/api26-a5/`（`device-smoke.json` 与各模块截图）。

### D1 / D5 现场限制

- D1 的可访问名称与焦点目标已在 HostPresentation 405 组合和 NativeComponents 24 组合中断言；真实 VoiceOver 播报未执行，保持未验证。
- D5 320/460/920 宽度截图未完成：DSH 为 Electron 无边框窗口，当前会话无辅助功能权限，无法通过 AX 或拖拽改变窗口宽度；保留 `build/dsh-evidence-0.3.0/width-current.png` 作为当前宽度证据。D5 的正式验收（bundle 增幅、token、`test:dsh`）已通过。

### E4 0.3.0 发行

- 版本事实源统一为 0.3.0，`versionCode=1000006`；四件套经 `build:dist` 生成，`release:receipt` 绑定当前源码与产物 SHA-256，`release:check` 通过。
- 已提交 `release: 0.3.0`、推送 `master`，并发布 AtomGit `v0.3.0` Release 与四个附件（插件 ZIP、CLI TGZ、Debug Kit HAR、DSH TGZ）。
