# HarmonyOS Skill 能力融合设计

适用版本：0.2.0

状态：P0-P6 已实施，验证记录见仓库测试输出
目标：把当前工作区 `.codex/skills` 中与 ArkTS/ArkUI 质量、性能风险、崩溃诊断相关的能力，融合进 QualLens 已有的静态扫描、Crash/深度分析和 Agent 诊断链路，而不是在产品运行时读取外部 skill 目录。

## 1. 原则

- **能力融合，不复制 skill 产品形态**：skill 是知识来源和判定依据，最终产出必须是 QualLens 的规则、Finding、证据、任务合同和报告。
- **构建期导入**：只允许构建/维护脚本读取外部 skill；运行时只读取仓库内带 hash 的资源或代码常量。
- **证据优先**：每条规则保留 skill 来源路径、章节/行号范围和 hash；静态规则不把 AST 线索写成运行时根因。
- **保守检测**：只有 AST 可判定的规则进入确定性 Finding；需要类型推断、跨文件语义或运行时证据的规则标记为 `candidate`。
- **最小修改**：新规则默认 `fixCapability: manual`，不引入自动修复。

## 2. Skill 到能力的映射

| 能力 | 主要 skill | 融合方式 |
|---|---|---|
| ArkTS 语法/契约检查 | `arkts-grammar-standards` | 新增 `arkts-contract` 维度，AST 检测器 |
| ArkUI 渲染/列表检查 | `harmonyos-ui-rendering-control`、`harmonyos-arkui-scrollable-components` | `page-performance` / `component-spec` 规则 |
| 组件复用检查 | `harmonyos-arkui-component-reuse` | `page-performance` 规则 |
| 状态管理 V2 检查 | `arkts-state-management-v2` | `state-granularity` / `component-spec` 规则 |
| 性能静态扫描 | `harmonyos-ui-dev-debug-tuning` | `page-performance` 规则与风险分类 |
| 事件/属性契约 | `harmonyos-arkui-common-events-attributes` | `common-attributes` / `component-spec` 规则 |
| 崩溃采集 | `harmonyos-performance-analysis-kit`、`arkts-runtime-fix` | Debug Kit 上下文、宿主 `crash.collect` |
| JS/Native/Freeze 诊断 | `hmos-jscrash-analysis`、`hmos-cppcrash-analysis`、`hmos-appfreeze-analysis` | `fault-rules`、`crash-patterns`、Freeze 决策树 |
| FD/Heap 诊断 | `hmos-fdleak-analysis`、`hmos-jsleak-analysis` | `deep/fd.ts`、`deep/heap.ts` 规则与阈值 |
| 错误码/模块定位 | `hmos-apifault-analysis` | 知识检索与诊断报告模板 |
| AI 根因分析 | 上述 DFX skill 的 playbook | 候选约束、证据 ID 校验、责任域和复现步骤 |

## 3. 规则来源元数据

新增 `packages/core/src/quality-rule-sources.ts`，为每条新规则记录：

- `skill`：skill 目录名。
- `path`：skill 内相对路径。
- `section`：章节或规则名。
- `hash`：来源文件内容 SHA-256；由 `pnpm skill:pack` 生成并写入 `packages/core/resources/skill-packs/manifest.json`，`pnpm skill:check` 校验。

`QualityAnalysis.add` 在生成 Finding 时附加 `ruleSource`，不改变既有 Finding 必填字段和消费者行为。

## 4. 分阶段

- **P0**：设计文档、规则来源元数据、Finding `ruleSource`、规则版本更新。
- **P1**：`arkts-contract` 维度；ArkTS 语法规则；ForEach/LazyForEach/Repeat/List/Grid/WaterFlow、@Param 写入、Image.syncLoad、hiAppEvent watcher 生命周期规则。
- **P2**：启动/资源、动画生命周期、序列化/并发、更多性能分类。
- **P3**：宿主 `crash.collect`、faultlog/hilog 采集、复现报告 v2。
- **P4**：Debug Kit 上下文 v2、FaultLogExtensionAbility、jsLeakWatcher、HiTraceChain。
- **P5**：AI 诊断 v2、Freeze/CPP/FD/Heap 决策树。
- **P6**：评测、文档、全量验证。

## 5. 已实施范围

- P0：`quality-rule-sources.ts`、Finding `ruleSource`、SARIF 规则来源、`scripts/skill-pack.mjs` 与 `packages/core/resources/skill-packs/manifest.json`（40 个精选来源的 hash）。
- P1：`arkts-contract` 维度与 12 条 ArkTS 规则；ForEach/LazyForEach/Repeat/List/Grid/WaterFlow、@Param、Image.syncLoad、hiAppEvent watcher、废弃坐标/属性规则。
- P2：aboutToReuse/aboutToAppear/@Monitor 同步工作、列表可见性、HiTraceChain、preventDefault 规则。
- P3：`crash.collect` 固定 hdc 命令、faultlog/hilog/设备/构建采集、复现报告 v2 字段。
- P4：问题包 `context.json`、页面/导航/配置/内存上下文、Debug-only `jsLeakWatcher`、API21+ `FaultLogExtensionAbility` 延迟故障接收。
- P5：Freeze 候选、可选模型 `diagnosis`（责任域/缺失证据/验证建议）、FD 20000 阈值提示；CPP/Heap 复用既有规则与深度分析。
- P6：README/CLI/技术方案同步、全量测试。

## 6. 验收

- 每条新规则有正例、反例和来源元数据。
- 现有 validation 语料不新增误报。
- `pnpm test:all`、`pnpm check`、`git diff --check` 通过。
- 新规则默认不产生自动修复。
- 运行时不得读取 `/Users/bytedance/Documents/my-demo/HM/ohmate-studio/.codex/skills`。

## 7. 风险

- 部分 skill 切片标注“历史文档快照（原文已下线，需按事实来源裁决链复核）”，落地前以 SDK/官方文档复核。
- AST 规则无法证明运行时行为，启发式结果必须保留证据边界。
- API 版本以 SDK 声明和 target API 为准。

## 8. 运行时技能路由（0.1.0 增量）

- 运行时仍不读取外部 `.codex/skills`；技能正文来自内置 `knowledge.json.gz`，外部目录只在构建/维护期使用。
- `packages/core/src/skill-catalog.ts` 定义 15 个运行时技能的触发词、入口和文件清单；`packages/QualLensDebugKit/validation/skills.mjs` 校验其与 `skill-packs/manifest.json` 一致。
- `SkillStore` 保存 `.quallens/agent/skills.json`（`auto`/`manual`/`off`、`enabled`、`disabled`）；`routeSkills` 只做本地词项匹配，最多注入 2 个技能的短契约。
- `skill.list`/`skill.read` 暴露目录和按需正文；技能文本只作为开发指导，不授予权限、不替代确定性扫描或证据。
- 普通聊天在领域词、错误码或问题意图命中时自动检索知识库，注入有界参考上下文；`knowledge.read` 同时接受 `kb-...` 和 `kbdoc-...`。
