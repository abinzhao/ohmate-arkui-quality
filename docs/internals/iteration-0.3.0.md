# QualLens 0.3.0 迭代方案

状态：执行中（未发布），执行记录见 [iteration-0.3.0-record.md](iteration-0.3.0-record.md)。分析基线：2026-12-02；产品源码 `aa2e74a`（0.2.8）；DevEco CLI `1.3.12`；DeepSeek Harness `841f76d3`（0.2.3-alpha.3）。

关联文档：[0.2.8 迭代清单](iteration-0.2.8.md)、[路线图](../roadmap.md)、[架构说明](../architecture.md)、[DevEco CLI 接入边界](../deveco-cli-integration.md)、[项目规则](../../AGENTS.md)。

## 0. 结论摘要

0.3.0 的主题是**把「发现问题」推进到「定位、解释、复检」**。0.2.8 已经补齐故障补证与复验，本版不再以增加规则数量为主，而是解决三个连续性问题：

1. **找到问题后，能不能立刻找到定义、引用和调用方。** 稳定版 DevEco CLI 已提供本地 MCP 符号服务，本版把它接入扫描结果、Agent 和 IDE，形成符号级定位与影响面入口。
2. **设计审阅能不能解释「为什么不协调」，而不只是报 token 和对比度。** 引入 DeepSeek Harness 的整页关系审查方法和几何规范，补充对齐、分组、圆角、发丝线、层级与图标光学规则，并把覆盖范围显式列出来。
3. **Agent 与工作台能不能长期使用而不丢证据、不撑爆上下文、不牺牲可维护性。** 引入工具流水线、大结果 spill、按 token 压缩、技能按需加载、结构化卡片意图和 Swing 设计 token 层。

版本规模：36 个工作项，其中 P0 16 项、P1 14 项、P2 6 项。P2 不阻塞发布；P0 全部完成且证据通过才允许发布候选。

三条边界必须先说明：

- DevEco CLI 的 `profiler`、`workflow`、`debug`、`mem-analyzer` 等能力目前只存在于 `develop` 分支，未进入 `latest 1.3.12`。本版只做能力探测和适配骨架，不把开发分支能力写成 0.3.0 已交付。
- DeepSeek Harness 仍在开发者预览，npm 为 `0.2.2-rc.5`，仓库 HEAD 为 `0.2.3-alpha.3`。本版只移植机制，不绑定未发布 API；DSH 插件继续维持 `>=0.2.2-rc.1` 的宿主范围。
- 独立准确率、Windows 实机、DevEco 262+ 和真实读屏仍可能受外部条件限制。缺证时按现有规则标记不完整，不以逻辑测试或构建成功替代。

## 1. 版本目标与衡量口径

| 迭代方向 | 0.3.0 目标 | 可观察指标 |
|---|---|---|
| 能力增强 | 官方符号导航、官方检查合并、设计几何规则、Crash binder 链、内存分析适配骨架 | 20 个发现可跳转定义/引用；新增 7 条设计几何规则；官方 lint/arkts 与本地扫描同报告去重 |
| 功能优化 | 降低误报和重复发现，避免大结果被静默截断，长会话可压缩 | 设计规则高严重度误报为 0（复核样本）；1 MB 工具结果可恢复；40 轮会话无孤立 tool 结果 |
| 功能完善 | 证据包、性能门禁、API20/26、Windows/DevEco 262、四件套发行 | 五类验证入口全部执行；四件套 SHA-256 与 `release:check` 一致 |
| 用户体验 | 首次扫描少点击、窄窗可用、审批就地完成、三端结果一致 | 3 次点击进入首次扫描；260 px 可用；DSH 13 个工具卡片一致 |
| 鸿蒙生态更新 | 稳定版 CLI 能力台账、Studio/API/Hvigor/AppGallery 周期核对 | 台账含来源、日期、版本、影响与处理决定；每次发布前复核 |
| 架构与可维护性 | 能力注册表、工具流水线、事件日志、设计 token 层、模块边界 | 新增官方能力只改一处注册；工作台硬编码样式值下降 80%；Core 目录边界检查通过 |

衡量口径只使用可复核的事实：规则数、文件数、页面数、命令退出码、测试入口、产物 hash、真实宿主机版本。效率类收益用对照实验表述，不用“应该更快”。

## 2. 调研事实基线

### 2.1 DevEco CLI

#### 版本与渠道

| 事实 | 结果 | 来源 |
|---|---|---|
| 本机已安装 | `1.3.12` | `devecocli --version` |
| npm `latest` | `1.3.12` | `npm view @deveco/deveco-cli dist-tags` |
| npm `stable` | `1.3.0-stable` | 同上 |
| 本次升级 | `npm install -g @deveco/deveco-cli@latest` 更新 220 个包，版本仍为 `1.3.12` | 本机安装输出 |
| AtomGit `develop` HEAD | `c5c655de`（2026-12-01） | `git log` |
| 与 `latest/v1.3.12` 的距离 | 408 个提交 | `git rev-list --count` |
| 预发布标签 | `latest/v1.3.13-alpha`、`daily/v1.4.0-25`、`daily/v1.5.0-26`、`kb/daily/v1.4.0-26.1` | `git tag` |
| `CHANGELOG.md` | 空文件（0 字节） | 仓库核对 |

结论：**本机已经是最新正式版，没有可升级的稳定版本。** 仓库中更新的能力属于 alpha/daily 通道，不能作为 0.3.0 的稳定交付依据。

#### 1.3.12 实际命令面

从 `devecocli --help` 与本机帮助逐项核对，稳定版顶层命令为：

`build`、`run`、`update`、`device`、`emulator`、`auth`、`skills`、`plugin`、`log`、`create`、`init`、`serve`、`docs`、`ui`、`check`、`signature`、`design2arkts`、`verify`、`testing`。

稳定版**没有** `profiler`、`workflow`、`debug`。`devecocli profiler --help` 会回落到全局帮助，不能据此判断能力存在。

| 命令 | 稳定版能力 | JSON/输出 | 写操作 |
|---|---|---|---|
| `check lint` | Code Linter，支持 `--format json --output-path` | JSON 只写文件，目标文件必须不存在 | `--fix` 才写源码 |
| `check arkts` | ArkTS 静态检查，`file:line:column` | 文本 | `--fix` 才写源码 |
| `check compat` | API 兼容扫描，`records[].codeLocation` | 控制台 JSON、文件 JSON/CSV | 只读 |
| `check compat versions` | 可用版本列表 | JSON | 只读 |
| `log --crash/--stack` | faultlog 归因、采样栈热点 | JSON/report | 只读 |
| `docs search/read/catalog/update` | 本地知识库检索 | `--format json` | `update` 写本地文档 |
| `ui layout/find/wait/scrollsearch/scrolltoend/press_key/screenshot` | 设备 UI 检查与交互 | 部分 JSON | 点击/输入改变设备状态 |
| `serve mcp` | stdio MCP 语言服务 | MCP content | 只读 |
| `serve lsp` | 托管 ArkTS/C++ LSP | LSP | 只读，长驻进程 |
| `design2arkts` / `d2a` | 设计解析、导出、检查、评分 | 部分 JSON | `import --apply` 等写操作 |
| `verify` | 自然语言 UI 验证、AppAnalyzer | 报告 | 需要设备与视觉模型 |
| `testing` | DevEco Testing 透传 | 报告目录 | 显式执行才启动 |

#### 稳定版 MCP 实测

在唯一验证工程内启动 `devecocli serve mcp`，完成 `initialize` 与 `tools/list`，确认工具名包含：

`check`、`hover`、`definition`、`declaration`、`references`、`implementation`、`workspaceSymbol`、`documentSymbol`、`callHierarchy`、`restart`（后四项由源码遥测事件与工具描述交叉核对；实现时仍需逐项探测）。

关键限制：

- 只支持 `.ets` 与 C/C++；工程需处于可解析状态。
- 每文件调用有固定等待，不能按“版本号更高”推断能力。
- MCP 是长驻 stdio 进程，必须有超时、取消、重启和内存上限。

#### develop 分支新增、未进入稳定版

| 能力 | 提交/路径证据 | 对本项目价值 | 0.3.0 处理 |
|---|---|---|---|
| `profiler mem-analyzer trace/tshandle/jsleak` | `profiler-mem-analyzer.ts`、`src/profiler/mem-analyzer/*`；统一 `{code,message,data,meta}`，schemaVersion 1 | 高：内存泄漏链、TS handle、trace 归因 | 只做探测与适配骨架，P2 |
| `profiler record/analyze` | `profiler.ts` 透传 JAR；冷启动、高耗时函数、主线程阻塞、组件复杂度、模块导入 | 高：性能工具链 | P2 观察，不纳入本版验收 |
| `workflow quick-verify` | `workflow` 命令，Lint→API→编译→UI→UX | 中：CI 门禁 | P2 观察；默认会自动改源码，禁止直接接入 |
| `docs-engine` 自包含 | `4a1eead6`，内联 sqlite-wasm/jieba-wasm 等 | 中：离线文档稳定性 | 等待稳定版，当前继续用 knowledgebase 包 |
| `debug` CDP | `debug` 命令，`--json`/NDJSON | 低：当前不做运行时调试托管 | 不接入 |

`design2arkts` 在稳定版已存在，但不属于 develop 新增；本版只做产品边界分析，不接入，见 3.1。

#### 对现有接入的影响

现有 [DevEco CLI 接入边界](../deveco-cli-integration.md) 已覆盖 `check lint`、`check arkts`、`check compat`、`log --crash`、`ui layout/find/screenshot/click`、`testing` 和本地文档。0.3.0 需要补的是：

- `serve mcp` 符号查询；
- `ui wait`、`scrollsearch`、`scrolltoend`、`press_key` 的设备稳定性；
- 官方 lint/arkts 结果与本地扫描的合并去重；
- `check compat versions` 与 SDK 升级场景；
- 对 develop 通道能力的显式探测与“不可用”表达。

### 2.2 DeepSeek Harness

DeepSeek Harness 是 Cordis 驱动的全插件 Agent Harness。对本项目有价值的不是它的模型或产品形态，而是四类可移植机制。

#### Agent 循环与工具管线

| 机制 | 实现位置 | 作用 | 移植判断 |
|---|---|---|---|
| Turn/Step 状态机，历史由事件日志派生 | `packages/core/agent-loop/src/agent.ts` | 轮次、步骤、重试、回放 | 部分移植：事件日志与步骤边界 |
| inbox 双队列，`followup/steer/inject`，`cancel(cause, keepInbox)`，`whenIdle` | `packages/core/agent/src/types.ts`、`agent-loop/src/inbox.ts` | 中途引导、取消语义 | 现有已有 steer，补取消原因与边界消费 |
| 工具批处理：exclusive 屏障 + 有界滚动池，结果按模型序 | `packages/core/tools/src/batch.ts` | 并行正确性 | 现有已有只读并行，补屏障与错误传播 |
| 流水线：pre-execute → 单调 guard → approval → execute wrapper → body → projectContent → post-execute → finalize → tools/result | `packages/core/tools/src/{registry,pipeline}.ts` | 策略、审批、结果改写、观测 | 重点移植 |
| 每步 ToolStep 快照，未知调用 `UNKNOWN_TOOL`，失败补 `TOOL_OUTCOME_UNKNOWN/NOT_STARTED` | agent-loop README | 工具集稳定、历史配对 | 移植 |
| 结果投影 `output.schema/render/presentationMeta`，卡片意图 generic/terminal/diff/read/search/web | `packages/core/tools/src/presentation.ts` | UI 与运行时解耦 | 重点移植 |
| 超时 wrapper、重复调用提醒 3/5/8、结构化 `ToolErrorInfo` | `packages/guard/*` | 防挂起与死循环 | 部分移植 |
| 请求前、副作用前、pre-step 三个 flush 检查点 | `session/session-checkpoint-policy` | 崩溃恢复 | 移植 |

#### 上下文、压缩与大结果

- 计量：4 字符/token 加块与角色开销；CJK 与 JSON Schema 会低估。
- 压缩：`W` 为窗口、`O` 为输出预留、`B=65536`；触发 `floor(min(0.8W, W-O-B))`；逐字保留 `16% × (W-O)`；摘要上限默认 65536；压力重试 1 次、溢出重试 1 次；替换消息带 `<compacted-summary>`；区域必须保持 tool call/result 配对。
- 修剪：仅压力触发后，超过 8192 码点裁为头 4096 + 尾 1024。
- Spill：`maxInlineTokens`（示例 12500），头尾各半，提示省略字节与完整结果路径；保存失败保留原文。
- 持久化：仅追加 `SessionEvent`，JSONL `vN.jsonl.zst`，排他发布 generation，200 ms write-behind；崩溃保留 opened turn，恢复时补 interrupted closer 与未知工具结果。

#### 技能、审批与边界

- 技能：目录只发 `name + description`（≤500），`skill` 工具或 `/name` 才载正文；本地来源有分层优先级。适合承载 ArkUI 规范与检查清单。
- 子代理：provider seam，默认深度 1；本项目 0.3.0 不需要。
- 计划/目标：计划是软引导，Goal 默认 256 轮；本项目暂不需要无人值守批量修复。
- 审批：闭合结果 `allowed-once/rejected/cancelled/unavailable`；`ask/never` 策略；无应答者一律拒绝；`approval/asked|decided` 审计对。
- 沙箱：只对文件效果分级 `read-only/workspace-write/danger-full-access`；本项目继续使用现有审批与资源锁，不引入通用沙箱。

#### 设计审阅与 UI 规范

- 审查单位是整页或整个弹窗；顺序为对齐 → 空间分组 → 整屏密度 → 信息层级 → 控件状态 → 组件选型 → 图标光学 → 控件几何与圆角。
- 先列语义组和跨组关系清单；每条关系需满足“结构同参照、画面可见、状态变化后仍成立”；完整审查用覆盖表记录已查、已修、未修、未查。
- 证据分三类：DSH 实际场景、官方设计系统案例、原创示意图；fixture 只证明它渲染的条件。
- 圆角：R4/8/12/16/20/28 按角色与高度选择；嵌套 `R内=max(0,R外−内缩)`；正圆/胶囊配 `corner-shape: round`；普通表面使用 superellipse(1.5)。
- 样式：语义 token、`light-dark()`、中性边框 0.5px 发丝线、高层表面 `border:0` + elevation 阴影、字体大小与行高配对、`:hover` 放在 `(hover: hover)`、键盘焦点可见、减少动效。
- 客户端：React + CSS Modules，禁用 Tailwind/组件库；工具卡按 intent 注册；审批接管 composer，Enter 批准、Esc 拒绝；i18n 类型化字典，zh/en 必填。

### 2.3 当前项目基线

| 维度 | 当前事实 | 来源 |
|---|---|---|
| 版本 | 0.2.8 | `package.json` |
| 静态检查 | 12 个维度、35 条静态规则 | `docs/_generated/facts.md` |
| 故障库 | 构建态 158 条、60 个直接机制 | `docs/acceptance/STATUS.md` |
| 治理 | 14 类只读分析 | `docs/_generated/facts.md` |
| 上架规则 | 49 条 | 同上 |
| 离线知识 | 562 份文档、33 个技能 | 同上 |
| Agent 预算 | 10 步、180 秒、100000 字符、12 条历史 | `packages/agent-runtime/src/context/bounds.ts` |
| 并行工具 | 默认 4、上限 8，仅无锁只读 | `packages/agent-runtime/src/loop/run.ts` |
| 压缩 | 上下文 70% 触发，摘要 ≤4000 字符 | `loop/run.ts` |
| 官方 CLI 接入 | lint/arkts/compat、crash log、ui layout/find/screenshot/click、testing、docs | `docs/deveco-cli-integration.md` |
| 未接入 | `serve mcp`、`serve lsp`、`ui wait/scrollsearch`、`verify appanalyzer`、`d2a` | 同上 |
| IDE UI | `WorkbenchTokens` 管颜色与宽度断点；`WorkbenchStyles` 管字号；无统一圆角/间距/高度/elevation token | `adapters/deveco/.../ui/` |
| DSH 插件 | 13 个工具、`CardMeta v1`、`--dsw-*` token、内联样式 + `styles.ts` | `packages/dsh-plugin` |
| 能力矩阵 | 独立真实工程评测 `failed`，P0 整体 `incomplete` | `docs/acceptance/STATUS.md` |

当前主要缺口不是“没有功能”，而是：

- 发现与源码符号之间没有官方级跳转；调用链和影响面仍依赖本地 AST 与文本搜索。
- 设计审阅偏 token、对比度、无障碍，缺少对齐、分组、几何、发丝线和层级关系。
- Agent 工具结果以文本观察为主，缺少结构化呈现意图、spill 和严格的流水线阶段。
- 工作台样式常量分散，圆角、间距、控件高度和 elevation 没有统一口径。
- 官方开发分支能力与稳定版能力没有显式区分，存在把 alpha 能力写成已交付的风险。

## 3. 能力匹配与取舍

### 3.1 DevEco CLI 能力矩阵

| 官方能力 | 当前模块 | 价值 | 结论 | 版本项 |
|---|---|---|---|---|
| `serve mcp` 的 definition/references/callHierarchy | Core、Agent、IDE | 高：符号定位、影响面、调用链 | 采纳 | A2、B1 |
| `check lint` JSON + `check arkts` | 扫描、报告、CI | 高：官方规则覆盖 | 采纳并合并去重 | A3 |
| `check compat` / `versions` | 扫描、诊断、SDK 升级 | 中高：升级预检 | 采纳 | A4 |
| `ui wait` / `scrollsearch` / `scrolltoend` / `press_key` | device.capture、设计取证 | 中：降低设备时序抖动 | 采纳 | A5 |
| `serve lsp` | IDE 导航 | 高，但长驻进程与协议成本高 | MCP 优先，LSP 暂缓 | 不做（P2 观察） |
| `design2arkts` inspect/score | 设计审阅、UI 设计 | 中：设计还原评分 | 观察，不替代 H7 | A6 |
| `profiler` / `mem-analyzer` | 深度分析 | 高，但仅 develop | 只做探测与骨架 | A6、B7 |
| `workflow quick-verify` | CI | 中，但默认改源码 | 不接入 | 不做 |
| `debug` CDP | 运行时调试 | 低 | 不接入 | 不做 |
| `signature` | 签名 | 敏感写操作 | 不接入 | 不做 |

### 3.2 DeepSeek Harness 可移植能力矩阵

| 机制 | 当前项目现状 | 移植方式 | 成本 | 结论 |
|---|---|---|---|---|
| 设计审阅关系清单 + 覆盖表 | 有 H7 规则与聚合，无关系覆盖矩阵 | 规则 + 报告字段 + 文档 | 中 | P0 |
| 圆角/发丝线/elevation/light-dark | 设计系统有 token，渲染器未全部采用 | 渲染器 + 自检 | 中 | P1 |
| 工具结果意图卡 | `CardMeta v1` 按 op 分支 | `CardMeta v2` + intent 注册表 | 中 | P0 |
| 工具流水线五阶段 | 工具有校验/审批/执行/观察 | 抽 `pipeline.ts`，统一 guard | 中高 | P0 |
| Spill | 有界观察 + 证据账本，无完整结果落盘 | 新增 spill 存储与读取 | 中 | P0 |
| 压缩阈值与 tool 配对 | 70% + 4000 字符摘要 | token 估算 + 16% 保留 + 配对保护 | 中 | P1 |
| 技能渐进披露 | 路由后加载正文 | 目录 + `skill.read` | 低 | P1 |
| 事件日志与回放 | journal + checkpoint | 追加事件 + derive + 恢复 | 高 | P1 |
| 审批接管与 fail-closed | 有 ApprovalPanel 与票据 | 就地审批 + 审计对 | 中 | P1 |
| 子代理 / Goal / 通用沙箱 | 无 | 不移植 | 高 | 不做 |

### 3.3 取舍原则

- 官方稳定能力优先于自研替代；官方不可用时保留现有本地实现并标记不完整。
- 只读能力先接入，写操作继续走真实 TTY 审批。
- 设计规则先给候选，再给确认；没有画面或设备证据不写“通过”。
- Agent 机制只移植与本项目四项核心和共用基础直接相关的部分，不引入通用 Agent 平台。

## 4. v0.3.0 任务清单

优先级定义：P0 为发布阻断或影响多条主路径；P1 为本版计划交付；P2 为条件满足才进入本版，缺条件顺延。

### A · 官方 DevEco CLI 能力融合

| ID | 优先级 / 类型 | 归属 | 工作项 | 技术路径 | 预期收益 | 验收要点 |
|---|---|---|---|---|---|---|
| A1 | P0 · 功能完善 | 共用基础 | CLI 版本与能力台账刷新 | `scripts/probe-deveco-cli.mjs` 逐命令执行 `--help`；记录命令、参数、MCP 工具名；更新 `docs/deveco-cli-integration.md` | 防止 alpha 能力被当成稳定交付 | 1.3.12 台账完整；`profiler/workflow/debug` 明确不可用；MCP 工具名可复算 |
| A2 | P0 · 能力增强 | 共用基础 | 官方符号导航接入 | 新增 `packages/toolchain/src/commands/mcp.ts`；MCP initialize/tools/list/tools/call；`packages/core/src/symbols/*` 归一化；Agent 工具 `symbol.*`；IDE 结果页跳转 | 发现到定义/引用从分钟级降到秒级 | 20 个发现中 ≥95% 可跳转；调用链深度 3；缺失 MCP 返回不完整；只读 |
| A3 | P0 · 能力增强 | 核心 A | 官方 lint/arkts 与本地扫描合并 | `quality.devecoCheck` 输出与 `scan` 合并；按文件/范围/规则去重；保留 provenance；SARIF `tool.driver` 区分来源 | 一次报告覆盖官方规则与本地规则 | 3 个文件已知问题无重复；官方不可用保留本地并标不完整；SARIF 可校验 |
| A4 | P1 · 能力增强 | 核心 A / 辅助 | API 兼容性进入扫描与诊断 | `check compat versions` 选版本；SDK 目标变化时自动追加 compat 维度；报告显示受影响 API 与位置 | SDK 升级前可见破坏性变更 | 真实工程 source/target 各一例；记录 `codeLocation`；不把“无记录”写成通过 |
| A5 | P1 · 功能完善 | 核心 C / 辅助 | 设备取证稳定性 | `device.capture` 与 `design verify` 使用 `ui wait`、`scrollsearch`、`scrolltoend`、`press_key`；能力探测与回退 | 降低启动等待和列表查找的时序抖动 | 20 步采集无超时抖动；缺能力回退 layout；失败记缺口 |
| A6 | P2 · 生态观察 | 共用基础 | develop 通道适配骨架 | `profiler`/`workflow`/`d2a` 只做 `--help` 探测与录制 JSON 归一化；UI 不暴露未稳定能力 | 1.3.13/1.4 稳定后可快速接入 | 1.3.12 显示不可用；录制样例可归一化；不产生成功假象 |
| A7 | P2 · 观察 | 共用基础 | `serve lsp` 回退方案 | 仅记录协议、生命周期、内存与取消边界；不实现 | 为 MCP 不可用场景留后路 | 有设计记录；无代码接入 |

### B · 深度分析与设计审阅

| ID | 优先级 / 类型 | 归属 | 工作项 | 技术路径 | 预期收益 | 验收要点 |
|---|---|---|---|---|---|---|
| B1 | P0 · 能力增强 | 共用基础 | 符号图缓存与影响面 | `core/src/symbols/index.ts`：文件 hash + SDK + MCP 版本为 key；定义/引用/调用边；上限 500 节点；`.quallens/cache/symbols` | 支撑跳转、调用链、变更影响 | 1,000 文件建图 ≤30 秒；查询 p95 ≤3 秒；命中率 ≥80%；源码/SDK 变化失效 |
| B2 | P0 · 能力增强 | 设计审阅 | 设计几何与对齐规则 | 在 `design-rules.ts` 增加 7 条：圆角尺度、嵌套圆角、组内/组间间距、重复操作列、发丝线、elevation 双描边、图标光学；AST + 资源 token | 发现 token 与对比度规则看不到的“不协调” | 2 个真实工程、20 个页面；每条规则至少 1 个真阳性；复核样本高严重度误报为 0 |
| B3 | P0 · 功能完善 | 设计审阅 | 关系覆盖矩阵与证据分级 | `design.ts` 增加 `relationshipCoverage`：对齐/分组/密度/层级/状态/几何 × 页面；状态 checked/partial/not-checked；证据 static/device | 审阅范围可解释，不把“没查”写成“通过” | 20 个页面每行有状态；设备证据单列；报告与 DSH 卡片可读 |
| B4 | P1 · 功能优化 | 设计审阅 | 误报控制与基线 | 正反例 fixture；confidence；`--baseline`/`--previous`；角色例外表 | 规则可长期使用 | 复核样本误报 ≤10%；高严重度误报 0；基线可抑制已接受项 |
| B5 | P1 · 能力增强 | UI 设计 | UI 设计输出采用几何规范 | HTML 渲染器采用嵌套圆角、发丝线、elevation、`light-dark()`、focus-visible、reduced-motion；新增自检 | 生成的预览更接近真实设计系统 | 12 个页面自检通过；360/600/840；深浅色；无硬编码颜色 |
| B6 | P1 · 功能增强 | 核心 D | Crash binder 链与官方报告字段 | 解析 `log --crash --format json` 的 `key-report`、binder 链、错误码；作为候选链进入报告 | Native/Freeze 调用链更完整 | 9 个已知包不退步；binder 链有来源行；缺失标缺口；不宣称根因 |
| B7 | P2 · 能力增强 | 核心 D | mem-analyzer 适配 | `profiler mem-analyzer trace/tshandle/jsleak` 录制 JSON 归一化；sourcemap/namecache/baseline；能力探测 | 内存泄漏链与 TS handle 分析 | 录制样例通过；真实 CLT 可用时再验收；不可用明确显示 |

### C · Agent 运行时与 DSH

| ID | 优先级 / 类型 | 归属 | 工作项 | 技术路径 | 预期收益 | 验收要点 |
|---|---|---|---|---|---|---|
| C1 | P0 · 架构 | 共用基础 | 能力注册表与工具流水线 | `packages/toolchain/src/capabilities.ts` 统一 probe/invoke/normalize/degrade；`agent-runtime/src/tools/pipeline.ts` 五阶段；所有工具注册 pre/guard/approval/post/finalize | 新增官方能力只改一处；策略不散落 | 全部工具走流水线；绕过测试失败；审批闭合；无行为回归 |
| C2 | P0 · 架构 | 共用基础 | 大结果 spill | `context/spill.ts`；阈值 12.5k token 或 64 KiB；头尾保留；完整结果写 `.quallens/agent/spill/<runId>/`；`evidence.read` 可读 | 1 MB 结果不再静默截断 | 1 MB 扫描结果 spill；模型收到头尾+路径；回答可引用；清理与限额生效 |
| C3 | P1 · 架构 | 共用基础 | token 感知压缩 | `context/tokens.ts` 估算；阈值 `min(0.8W, W-O-B)`；保留 16%；摘要 ≤64k；tool call/result 配对；溢出重试 1 次；`/compact` | 长会话稳定 | 40 轮会话无孤立 tool 结果；上下文用量可见；证据 ID 保留；先确定性修剪 |
| C4 | P1 · 功能优化 | 共用基础 | 技能渐进披露 | 目录只注入 name/description/trigger；`skill.read` 按需读正文；单次最多 2 个、5,000 字符 | 降低上下文占用 | 20 个查询上下文下降 ≥30%；路由结果不变；缺技能返回不完整 |
| C5 | P1 · 架构 | 共用基础 | 追加式会话事件与回放 | `session/event` JSONL；turn/step/tool/answer 事件；derive messages；崩溃恢复；投影缓存 | 可回放、可恢复、可审计 | 中途杀进程后可恢复 opened turn；回放 hash 一致；不保存隐藏思维链 |
| C6 | P0 · 用户体验 | 辅助 · DSH | 工具卡片意图 v2 | `CardMeta v2` 增加 `intent`：findings/timeline/diff/tree/preview/metrics/empty；13 个工具注册；未知回退文本；键盘可达 | 三端结果一致，卡片不再按 op 硬编码 | 13 个工具均有卡片；未知 intent 回退；320/460/920 无溢出；DSH Desktop 实测 |
| C7 | P1 · 用户体验 | 共用基础 | 就地审批与 fail-closed | DSH 客户端审批卡接管输入区，Enter 批准/Esc 拒绝；IDE ApprovalPanel 同语义；审计 `approval/asked|decided` | 审批路径更短且可追溯 | 批准/拒绝/取消/超时；终态不可批；无自动批准 |
| C8 | P2 · 能力 | 共用基础 | 人工修复计划模式 | 计划预览卡 + 逐条人工确认；不写源码；复用 `plan-review` 意图 | 批量修复前先看计划 | 只生成计划；无写操作；拒绝后不执行 |

### D · 工作台与可维护性

| ID | 优先级 / 类型 | 归属 | 工作项 | 技术路径 | 预期收益 | 验收要点 |
|---|---|---|---|---|---|---|
| D1 | P0 · 用户体验 | 辅助 · IDE | Swing 设计 token 层 | 新增 `WorkbenchMetrics.kt`（圆角 4/8/12/16/20/32、间距 4/8/12/16/24、控件高度、hairline、elevation）与 `WorkbenchTypography.kt`；改造首页、检查结果、报告、设置、设计、文档、历史、对话 8 个页面 | 视觉一致、窄窗稳定、样式可维护 | 8 个页面硬编码样式值下降 ≥80%；260/320/460/920；100/125/150%；深浅色 |
| D2 | P0 · 用户体验 | 辅助 · IDE | 视觉合同测试 | 扩展 `validationHostPresentation`；新增 24 组截图与对比度/焦点/溢出断言；`QUALLENS_NATIVE_SNAPSHOTS` | 防止 UI 回归 | 24 组通过；无重叠/裁切/横向溢出；对比度 ≥4.5:1；焦点可见 |
| D3 | P1 · 用户体验 | 辅助 · IDE | 首页与导航减法 | 七任务 + 最近三条；次要入口收进“更多”；面包屑；固定输入区；260 px 断点 | 首次使用更短路径 | 3 次点击进入首次扫描；260 px 可用；无重复品牌头；5 人试用 ≥4/5 完成 |
| D4 | P1 · 用户体验 | 辅助 · IDE | 报告阅读路径 | 时间线与证据徽标统一；首屏覆盖与缺口；下一步动作；导出；键盘导航 | 报告更易读 | 一份扫描报告 5 步读完；可跳源码；无截断；导出可用 |
| D5 | P1 · 可维护性 | 辅助 · DSH | DSH 客户端拆分 | `styles.ts` 拆 token/组件样式；`panel/ui.tsx` 抽 primitives；类型化 i18n 字典；卡片归一化单测 | 降低维护成本 | `pnpm test:dsh` 通过；无硬编码颜色；bundle 增幅 ≤10% |
| D6 | P2 · 可维护性 | 共用基础 | Core 模块边界整理 | `core/src/quality-*` → `quality/`，`crash-*` → `crash/`，`design` 保持；`index.ts` 重导出；边界检查 | 目录可导航 | `pnpm check` 通过；公共 API 不变；无行为变化 |
| D7 | P1 · 功能完善 | 共用基础 | 性能预算 CI | `benchmark:large`、`soak:large` 增加预算阈值；输出 JSON；CI 门禁 | 防止性能回退 | 5,000 文件扫描 ≤基线 +10%；峰值 RSS ≤+10%；取消 ≤2 秒；30 轮稳定 |

### E · 生态、验证与发布

| ID | 优先级 / 类型 | 归属 | 工作项 | 技术路径 | 预期收益 | 验收要点 |
|---|---|---|---|---|---|---|
| E1 | P0 · 功能完善 | 共用基础 | 鸿蒙生态台账 | 在 `docs/compatibility.md` 或独立台账记录来源 URL、核对日期、版本/API、影响入口、处理决定；每周与冻结前复核 | 版本判断有据可查 | 台账覆盖 DevEco CLI/Studio/Hvigor/SDK/AppGallery；每次发布前有复核记录 |
| E2 | P0 · 功能完善 | 核心 C/D | API20/26 运行回归 | 唯一验证工程 17 步脚本；Debug Kit 开关/Mock/问题包；设计取证；证据绑定候选 | 守住 API20 底线 | API20、API26 各一轮；证据含 HAP/工具/设备身份；不以 API26 编译替代 API20 运行 |
| E3 | P0 · 功能完善 | 共用基础 | Windows 与 DevEco 262 宿主 | Windows 实机安装→扫描→报告；DevEco 262 工作台走查；修复或明确不支持 | 扩大可用宿主 | 两条路径有实机证据；不可得时标记不支持，不以逻辑测试替代 |
| E4 | P0 · 交付 | 共用基础 | 0.3.0 四件套发行 | 版本事实同步；`pnpm check`、`test:all`、`build:dist`、`release:check`；四件套 SHA-256；发行说明 | 可复现发行 | 四件套齐全；receipt 绑定源码；README/事实/兼容矩阵无过期 |
| E5 | P0 · 验收 | 共用基础 | 独立评测与门禁 | 冻结 ArkUI/Crash/Harmony 名单与真值；非实现者复核；`acceptance:gate` | 官方指标可信 | 双 80/双 90 门禁有正式分母；缺证标记不完整；不伪造通过 |
| E6 | P1 · 文档 | 共用基础 | 文档与知识同步 | README、用户文档、CLI 文档、兼容矩阵、`docs/_generated/facts.md`；12 个真实知识查询 | 文档与实现一致 | `pnpm check` 文档检查通过；12 个查询首条可达；版本/来源正确 |
| E7 | P2 · 功能完善 | 共用基础 | 知识库内存与 docs 更新 | 评估拆分资源/受管磁盘索引；`docs update` 版本固定；≤80 MB 目标 | 降低常驻内存 | 有对照数据；未达标保留缺口；不伪造优化 |

## 5. P0 技术实现路径

### 5.1 A1 官方 CLI 能力台账

新增 `scripts/probe-deveco-cli.mjs`：

- 读取 `devecocli --version`；
- 对每个顶层命令执行 `--help`，记录退出码、可用参数与子命令；
- 对 `serve mcp` 执行一次 initialize/tools/list，记录工具名；
- 输出 `build/deveco-cli-probe.json`，包含 CLI 路径、版本、帮助 hash、MCP 工具名、探测时间；
- 不根据版本号推断能力；只记录实际帮助和实测结果。

接入点：

- `docs/deveco-cli-integration.md` 增加“1.3.12 稳定版命令面”和“develop 观察项”两节；
- `scripts/release-check.mjs` 读取 probe 报告，缺少当前 CLI 版本时报缺口；
- `packages/toolchain/src/discovery/resolver.ts` 继续按 `--help` 探测，不扩大版本假设。

验收：

- 1.3.12 下 probe 明确输出 `profiler`、`workflow`、`debug` 不可用；
- `serve mcp` 工具名与实测一致；
- 报告可在离线环境复算，不访问外网。

### 5.2 A2/B1 符号导航与符号图

新增模块：

- `packages/toolchain/src/commands/mcp.ts`
  - 启动 `devecocli serve mcp`，stdio JSON-RPC；
  - `initialize`、`tools/list`、`tools/call`；
  - 单次调用超时 8 秒，进程空闲 60 秒退出；
  - 取消时关闭子进程，stdout 只解析 JSON，stderr 有界；
  - 能力探测记录工具名与工程可解析状态。
- `packages/core/src/symbols/index.ts`
  - `SymbolNode`：文件、范围、名称、kind、容器；
  - `SymbolEdge`：definition/reference/implementation/call；
  - 缓存 key：`fileHash + sdkVersion + mcpToolVersion`；
  - 单文件最大 2 MiB，单次最多 500 节点、2,000 引用；
  - 缺失或超限返回 `incomplete`，不补造符号。
- `packages/agent-runtime/src/tools/symbols.ts`
  - `symbol.definition`、`symbol.references`、`symbol.callHierarchy`、`symbol.workspace`；
  - 输入只接受工程内相对路径和 0-based 行列；
  - 输出有界引用列表与证据 ID；
  - effect=`read`，resourceLocks=`[]`，可并行。
- IDE `ResultPanel` / `EvidencePanel`
  - 发现行增加“定义”“引用”“调用方”；
  - 跳转使用宿主 `OpenFileDescriptor`，不做源码修改；
  - 结果绑定当前源码 hash，源码变化后旧跳转显示过期。

验收：

- 在一个真实工程选 20 个发现，覆盖组件、方法、状态、导入四类；
- ≥19 个能跳到定义，≥18 个能列出引用；
- 调用链深度 3 的查询不超过 3 秒；
- MCP 不可用或工程未 READY 时，报告明确 `incomplete`，不显示空结果；
- 全程只读，不修改用户源码。

### 5.3 A3 官方检查合并

改造 `packages/agent-runtime/src/tools/deveco.ts` 与 `packages/core/src/quality-analysis.ts`：

- 新增 `mergeOfficialDiagnostics(local, official)`：
  - 归一化文件路径、UTF-16 范围、规则 ID、严重度；
  - 去重键：`file + start + end + normalizedRule`；
  - 本地规则优先保留语义，官方规则补位置与来源；
  - 冲突时保留两条，标 `provenance=local|official|both`，不静默覆盖。
- `scan` 新增可选 `--official`，默认关闭；IDE 提供“包含官方检查”开关；
- SARIF 输出 `tool.driver.name` 与 `ruleId` 前缀，保证 CI 可区分；
- 官方检查失败时保留本地结果，追加缺口，状态 `incomplete`。

验收：

- 选 3 个文件，每个文件至少 1 个本地发现和 1 个官方发现；
- 合并后同位置同规则只有一条；
- SARIF 通过 schema 校验，规则来源可区分；
- 官方 CLI 缺失时，扫描仍完成本地部分并明确缺口；
- 排除规则（test/mock/generated）对两种来源同时生效。

### 5.4 B2/B3 设计几何规则与覆盖矩阵

在 `packages/core/src/design/design-rules.ts` 增加规则：

| 规则 ID | 检查 | 证据 | 默认严重度 |
|---|---|---|---|
| `DESIGN-RADIUS-SCALE` | `borderRadius` 不在项目圆角尺度（4/8/12/16/20/32） | 属性值与资源 token | low |
| `DESIGN-RADIUS-NESTED` | 子容器圆角 > 父容器圆角 − 内缩 | 父子节点与 padding | medium |
| `DESIGN-SPACING-RELATION` | 同组间距大于组间间距 | `space`/`margin`/`padding` | low |
| `DESIGN-ACTION-COLUMN` | 重复操作列宽度/中心不一致 | 同行按钮宽度与对齐 | low |
| `DESIGN-HAIRLINE` | 中性分隔线 `borderWidth > 1vp` | 属性与颜色角色 | low |
| `DESIGN-ELEVATION-DOUBLE` | 同一表面同时有边框与阴影 | `border` + `shadow` | medium |
| `DESIGN-ICON-OPTICAL` | 图标尺寸与相邻文字行高不匹配 | 图标尺寸、字号、行高 | low |

实现要点：

- 规则只分析当前组件与直接子节点，不跨文件推断尺寸；
- 动态值、变量、资源引用无法解析时给候选，不给确定结论；
- 每条规则带 `confidence`、`suggestion`、`verification`；
- `design.ts` 输出 `relationshipCoverage`：
  - 行：对齐、空间分组、密度、层级、状态、几何；
  - 列：页面、状态（checked/partial/not-checked）、证据级别（static/device）、发现数；
  - 没有检查的页面显式 `not-checked`，不进入“通过”计数。
- 报告顶部先展示覆盖矩阵，再展示问题组；DSH 卡片只展示矩阵摘要与前 5 个问题组。

验收：

- 选 2 个真实工程、20 个页面，至少覆盖列表、表单、详情、设置；
- 每条规则至少 1 个真阳性，复核样本高严重度误报为 0；
- 覆盖矩阵每行有状态，未检查页面可见；
- 设备证据通过 `design verify --evidence` 合并，静态与设备结论分栏；
- 不把“矩阵没有高风险”写成“设计已通过”。

### 5.5 C1 能力注册表与工具流水线

新增 `packages/toolchain/src/capabilities.ts`：

```ts
interface Capability {
  id: string;
  probe: (snapshot: ToolchainSnapshot, signal: AbortSignal) => Promise<CapabilityState>;
  invoke: (input: unknown, signal: AbortSignal) => Promise<CapabilityResult>;
  normalize: (raw: unknown) => unknown;
  degrade: 'unsupported' | 'partial' | 'fallback';
}
```

新增 `packages/agent-runtime/src/tools/pipeline.ts`：

1. `preExecute`：参数 schema、路径边界、资源锁；
2. `guard`：单调只读/写入守卫，拒绝后不可被后续阶段覆盖；
3. `approval`：`allowed-once` / `rejected` / `cancelled` / `unavailable`；
4. `execute`：超时、取消、进程组清理；
5. `postExecute`：结果归一化、脱敏、裁剪；
6. `finalize`：证据 ID、呈现意图、审计事件。

接入要求：

- 所有现有工具（`scan`、`crash`、`diagnose`、`govern`、`deep`、`device`、`design`、`appgallery`、`assets`、`check`）走同一流水线；
- 不再在单个工具里重复审批或路径校验；
- 流水线事件写入 journal，报告只保留摘要。

验收：

- 构造一个跳过流水线的测试工具，必须被注册检查拒绝；
- 审批拒绝后工具 body 不执行，结果状态为 `rejected`；
- 取消后不发布迟到结果；
- 现有工具行为回归通过，退出码不变。

### 5.6 C2 大结果 spill

新增 `packages/agent-runtime/src/context/spill.ts`：

- 触发：结果文本估算 token > 12,500 或字节 > 64 KiB；
- 处理：保留头尾各 50% 预算；中间写省略提示与完整结果路径；
- 存储：`.quallens/agent/spill/<runId>/<callId>.txt`；
- 限额：128 份、总计 16 MiB，按最旧回收；
- 读取：`evidence.read` 校验 runId、callId、hash 后按 offset/length 读取；
- 失败：保存失败时保留原结果，不替换为不可读路径。

验收：

- 构造 1 MB 扫描结果，模型收到头尾与路径；
- 模型回答引用 `evidence.read` 读取原文，引用 ID 可通过 ledger 校验；
- 清理后路径不可读，报告标记缺口；
- 原始日志、Heap、Trace 不进入报告正文。

### 5.7 C6 DSH 卡片意图 v2

改造 `packages/dsh-plugin/src/card.ts` 与 `src/client/card.tsx`：

```ts
type CardIntent =
  | 'findings' | 'timeline' | 'diff' | 'tree'
  | 'preview' | 'metrics' | 'empty' | 'text';
```

- `CardMeta` 增加 `intent`、`title`、`summary`、`rows`、`artifacts`；
- 保留现有 `design`、`assets`、`device` 专用块，作为 intent 的补充；
- 客户端注册 `intent -> renderer` 表；未知 intent 回退 `text`；
- 所有卡片有加载、空、错误、截断状态；
- 键盘可聚焦，按钮有 `aria-label`，中英文案同时注册；
- 面板与卡片共用同一投影，不在客户端拼业务字段。

验收：

- 13 个工具各跑一次，卡片显示标题、状态、摘要、前 5 条发现/缺口；
- 未知 intent 不白屏；
- 320/460/920 px 无溢出；
- DSH Desktop 实机走查通过，深浅色与字号切换正常；
- `pnpm test:dsh` 通过。

### 5.8 D1 Swing 设计 token 层

新增：

- `WorkbenchMetrics.kt`
  - 圆角：4/8/12/16/20/32（按 JBUI 缩放）；
  - 间距：4/8/12/16/24；
  - 控件高度：24/28/32/36；
  - 发丝线：1 px（Swing 最小可绘制单位）；
  - elevation：两级柔和阴影，禁止边框与阴影重复表达同一层级。
- `WorkbenchTypography.kt`
  - display/title/body/meta/caption 五级；
  - 字号与行高配对；
  - 随宿主字体缩放，不写死像素。

改造页面：

- 首页、检查结果、报告详情、设置、设计审阅、UI 设计、历史、对话；
- 页面只引用 token，不写 `JBUI.scale(13f)` 等魔法数；
- 窄窗按钮按内容定宽并换行，不整行拉满；
- 宽窗提高面板屏占比，指标同行显示。

验收：

- 8 个页面中硬编码颜色/圆角/间距值下降 ≥80%；
- 260/320/460/920 px、100/125/150% 字号、深浅色共 24 组无重叠、裁切、横向溢出；
- 正文对比度 ≥4.5:1；
- 键盘焦点可见，Tab 顺序合理；
- `validationHostPresentation` 截图归档。

### 5.9 E4/E5 发布与独立验收

发布前必须执行：

```sh
pnpm check
pnpm test
pnpm test:all
pnpm test:ide
pnpm test:host --live-host
pnpm test:device
pnpm test:dsh
pnpm benchmark:large
pnpm soak:large --iterations 30 --require-complete
pnpm build:dist
pnpm release:check
pnpm acceptance:check
```

独立验收：

- ArkUI、Crash、Harmony 三份名单分别冻结真值与 `truthHash`；
- 非实现作者在计分前复核，未报问题文件也进入分母；
- 双 80/双 90 门禁只在 `audit.eligible` 为真时生效；
- 缺证、失败、超时保留在分母；
- 不以开发回归、合成任务或构建成功替代独立结果。

## 6. 实施顺序与依赖

| 阶段 | 工作 | 依赖 | 验证 |
|---|---|---|---|
| 1. 冻结与探测 | A1、E1、样本准备（A2/B2 的真实工程与页面） | 0.2.8 基线、CLI 1.3.12 | probe 报告、台账、样本清单 |
| 2. 官方能力层 | A2、B1、A3 | A1、MCP 可用 | 20 个发现跳转、合并去重、SARIF |
| 3. 设计分析层 | B2、B3、B5 | 设计系统、样本页面 | 7 条规则、20 页覆盖矩阵、12 页 UI 自检 |
| 4. Agent 基础 | C1、C2、C6 | 现有工具与 DSH 宿主 | 流水线绕过测试、1 MB spill、13 张卡片 |
| 5. 工作台体验 | D1、D2、D3、D4 | token 层、宿主验证 | 24 组布局、3 次点击、报告 5 步 |
| 6. 运行时深化 | C3、C4、C5、C7、B6 | 阶段 4 | 40 轮会话、上下文下降、恢复回放 |
| 7. 生态与发布 | A4、A5、D5、D7、E2、E3、E4、E5、E6 | 前六阶段 | 五类验证、四件套、独立门禁 |

并行约束：

- 同一工作区不并行修改同一文件；A2/B1 与 A3 分属不同模块，可并行；
- D1/D2 必须先 token 层后页面改造，避免样式反复；
- C3/C5 共用会话与上下文模块，串行；
- E2/E3 需要真实设备与宿主，提前预约，不与构建并发。

## 7. 版本发布验收标准

### 7.1 功能验收

| 门槛 | 必须满足 | 证据 |
|---|---|---|
| 四项核心不回退 | 静态扫描、组件文档、Debug Kit、Crash 分析均有当前候选回归 | 对应测试入口与报告 |
| 官方能力 | A1/A2/A3 完成；MCP 不可用时明确不完整 | probe、跳转记录、合并报告 |
| 设计审阅 | B2/B3 完成；覆盖矩阵可读；高严重度误报 0 | 20 页样本、复核记录 |
| Agent 与 DSH | C1/C2/C6 完成；13 个工具卡片三端一致 | 流水线测试、spill 记录、DSH 实测 |
| 工作台 | D1/D2 完成；24 组布局通过 | 截图、对比度、焦点检查 |
| 发布交付 | E4 完成；四件套 SHA-256 与 receipt 一致 | `release:check` |

### 7.2 质量门禁

| 检查 | 通过条件 | 失败处理 |
|---|---|---|
| `pnpm check` | 类型、边界、链接、敏感信息、许可证、文档事实全部通过 | 阻断 |
| `pnpm test:all` | 无新增失败；SDK 缺失时明确列出跳过项 | 阻断（跳过不计通过） |
| `pnpm test:ide` / `test:host` / `test:device` / `test:dsh` | 对应层通过或明确标记未验证 | 阻断对应能力 |
| 性能 | 5,000 文件扫描 ≤基线 +10%，峰值 RSS ≤+10%，取消 ≤2 秒 | 阻断发布，记录对照 |
| 稳定性 | 30 轮 soak 无内存持续增长、无结果漂移 | 阻断 |
| 文档 | README、事实快照、兼容矩阵、CLI 文档与实现一致 | 阻断 |

### 7.3 证据与声明

- 四件套：IDE ZIP、CLI TGZ、Debug Kit HAR、DSH 插件 TGZ；
- 每个产物有 SHA-256，`release:check` 绑定同一源码、版本事实、证据矩阵；
- `acceptance:check` 必须显示真实缺口；`acceptance:gate` 仅在独立资格和双 80/双 90 满足时通过；
- 发布说明分开写“本版交付”“未验证”“已知限制”；
- 不把模式命中、已知样本回归、门禁名称写成业务根因或独立发现率；
- 不把 DevEco develop 通道能力写成 0.3.0 已交付。

### 7.4 退出码约定

- `0`：完成；
- `1`：失败；
- `2`：不完整或待批准；
- `130`：取消。

任何“不完整”不得在发布说明中改写为“通过”。

## 8. 风险与未决项

| 风险 | 影响 | 缓解 |
|---|---|---|
| DevEco CLI develop 快速变化 | 1.3.13/1.4 可能改变命令与 JSON | 只按稳定版实现；probe 先行；适配层隔离 |
| MCP 工程解析慢或不可用 | 符号跳转不完整 | 超时、缓存、能力探测、回退本地 AST |
| 设计几何规则误报 | 用户不信任审阅 | 候选/确认分层、正反例、基线、复核样本 |
| Swing 与 Web 视觉差异 | 三端不一致 | IDE 用 token 层，DSH 用 `--dsw-*`；共享投影不共享像素 |
| 压缩或 spill 丢证据 | 结论不可复现 | 证据 ID、hash、完整结果路径、配对保护 |
| Windows/DevEco 262 无实机 | 发布证据不完整 | 明确不支持；不以逻辑测试替代；后续补齐 |
| 独立评测外部依赖 | 官方指标未验证 | 保持 `incomplete`；不伪造分母或签署 |
| DSH 预览版 API 变化 | 插件加载失败 | 维持宿主范围；录制 fixtures；实机回归 |
| 性能门禁抖动 | CI 误报 | 同机同输入、三次取中位、记录环境 |

未决项：

- `serve mcp` 在大型工程（5,000 文件）的首次解析时间与内存上限，需要实测后确定缓存策略。
- 设计几何规则中“组内/组间间距”的语义分组，静态 AST 只能近似；是否引入页面级布局树需在 B2 样本阶段决定。
- DSH 客户端是否支持 `CardMeta v2` 的所有 intent，需要在 0.2.3-alpha.3 与 0.2.2-rc.5 两个宿主版本各跑一次。
- Windows 实机与 DevEco 262 的可用时间，决定 E3 是 P0 完成还是标记不支持。
- 知识库 ≤80 MB 目标是否纳入 0.3.0，取决于 E7 的对照数据；不达标不顺延其他 P0。

## 9. 明确不做

- 跨文件自动修复、语义 Diff、状态管理迁移的自动执行。
- 自动上传或发布商店素材。
- 子代理、团队协作、云同步、通用沙箱。
- 用设计预览、海报预览或构造数据代替真机、读屏、审核或独立评测结论。
- 让模型补造事实、自行批准副作用或扩大权限。
- 直接把 DevEco `develop` 的 `profiler`、`workflow`、`debug`、`mem-analyzer` 暴露为稳定功能。
- 用 `serve lsp` 替换现有解析器；本版只做 MCP，LSP 仅记录方案。
- 为统一而重写全部 UI；只改影响主路径和可维护性的页面。

## 10. 五个迭代方向覆盖核对

| 方向 | 对应任务 | 结果 |
|---|---|---|
| 能力增强 | A2、A3、A4、B1、B2、B5、B6、B7 | 官方符号导航、官方检查合并、设计几何、Crash binder、内存分析骨架 |
| 功能优化 | B4、C3、C4、D4、D7 | 误报控制、压缩、技能上下文、报告阅读、性能门禁 |
| 功能完善 | A1、A5、B3、C2、C5、E1、E2、E3、E4、E5、E7 | 台账、设备取证、覆盖矩阵、spill、事件日志、生态与发布 |
| 用户体验 | C6、C7、D1、D2、D3 | 卡片、审批、token、视觉合同、首页减法 |
| 鸿蒙生态更新 | A1、A4、A5、A6、E1、E2、E6 | CLI/Studio/API/Hvigor/AppGallery 核对与适配 |

## 11. 交付物

- 本方案：`docs/internals/iteration-0.3.0.md`。
- 评审通过后新增执行记录：`docs/internals/iteration-0.3.0-record.md`。
- 版本发布后更新：`CHANGELOG.md`、`README.md`、`docs/_generated/facts.md`、`docs/compatibility.md`、`docs/acceptance/STATUS.md`。
- 代码与测试按第 4、5 节落地，不在本方案阶段修改产品源码。

## 附录：本次调研命令

```sh
devecocli --version
npm view @deveco/deveco-cli version dist-tags
npm install -g @deveco/deveco-cli@latest
git clone --depth 200 https://atomgit.com/openharmony-sig/deveco-cli.git
git rev-list --count latest/v1.3.12..develop
git clone --depth 100 https://github.com/deepseek-ai/deepseek-harness.git
```

MCP 探测在 `packages/QualLensDebugKit` 内执行，设置 `DEVECO_CLI_DISABLE_TELEMETRY=1`，只发送 `initialize` 与 `tools/list`，不执行设备或写操作。
