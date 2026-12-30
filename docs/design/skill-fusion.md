# HarmonyOS Skill 能力融合设计

适用版本：0.6.0

状态：P0-P7 已实施，验证记录见仓库测试输出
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
- `hash`：来源文件内容 SHA-256；由 `pnpm skill:pack` 从仓库内技能原文生成到 `packages/core/resources/skills/catalog.json`，`pnpm skill:check` 逐条比对技能文件与规则依据。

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

- P0：`quality-rule-sources.ts`、Finding `ruleSource`、SARIF 规则来源；技能来源 hash 现由 `pnpm skill:pack` 生成的 `packages/core/resources/skills/catalog.json` 与 `SOURCES.json` 承载（见 §12）。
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
- `packages/core/src/skill-catalog.ts` 只声明类型与读取逻辑，运行时技能清单由 `packages/core/resources/skills/catalog.json` 生成；`packages/QualLensDebugKit/validation/skills.mjs` 校验目录、文件与规则依据一致。
- `SkillStore` 保存 `.quallens/agent/skills.json`（`auto`/`manual`/`off`、`enabled`、`disabled`）；`routeSkills` 只做本地词项匹配，最多注入 2 个技能的短契约。
- `skill.list`/`skill.read` 暴露目录和按需正文；技能文本只作为开发指导，不授予权限、不替代确定性扫描或证据。
- 普通聊天在领域词、错误码、显式技能或相关工程文件命中时检索；疑问句本身不会触发。合并显式资料后统一裁剪。`knowledge.read` 同时接受 `kb-...` 和 `kbdoc-...`。

从 0.8.8 起，运行 `node scripts/skills-check.mjs --validity` 可离线查看固定快照、适用范围、复核日期、每条失效引用的替代资料或退役理由，以及团队规则能否计入检测。原始技能文本和来源 hash 保留。[社区技能广场](https://matrix.openharmony.cn/#/skillSquare) 仅提供候选；贡献者应注明来源及适用系统，按[官方 API 参考](https://developer.huawei.com/consumer/cn/doc/doccenter-references/api/development-intro-api)核对，在兼容下限及目标 SDK 各回放正例和反例，并提交人工审阅。证据未齐时保留参考身份。`TEAM-*` 仅为人工定位知识；新增自动规则需另立检测器、证据和回归。


## 9. 故障分析与规则

- `arkts-concurrency-taskpool-worker-skill` 进入运行时技能目录（当时的清单为 16 个技能、45 个文件，现由 §12 的仓库内技能包取代）。
- 新增 `concurrency` 扫描维度：`ARKUI-WORKER-NOT-TERMINATED`、`ARKUI-WORKER-UI-CODE`、`ARKUI-CONCURRENT-THIS`、`ARKUI-TASKPOOL-IN-LOOP`，来源为并发 skill 的 Worker/TaskPool 规则。
- 新增 `api-deprecation` 扫描维度：`ARKTS-DEPRECATED-API` 读取当前安装 SDK 的 `ets/api/*.d.ts` 与 `ets/kits/*.d.ts` 的 `@deprecated` / `@useinstead` 声明，只匹配实际导入的符号；接口方法级废弃和更深的重导出链保留为缺口。
- 新增 `govern release-config` 治理操作：读取模块 `build-profile.json5`、`obfuscation-rules.txt`、`consumer-rules.txt`，输出混淆开关、关键 keep 开关、文件名/属性/导出混淆风险与 HAR/HSP consumer rules 缺口；不修改构建配置。
- 运行时仍不读取外部 `.codex/skills`；所有新增来源在 `quality-rule-sources.ts` 中保留 skill/path/section/hash。


## 10. 质量治理

- 新增 `govern multidevice`：读取模块 `deviceTypes`，检查硬编码断点、`expandSafeArea`/全屏后的内容避让缺口、固定方向回退与 phone-only 声明；依据 4 个多设备 skill。
- 新增 `govern app-config`：检查 `app.json5` 的 bundleName/版本/图标/名称、模块 type/deviceTypes/mainElement、ability `srcEntry`、user_grant 权限 reason/usedScene 与 `$string:` 引用；依据 `harmonyos-app-config`。
- `govern lifecycle` 新增 `RESOURCE-RESULTSET-UNPAIRED`：同作用域绑定 `relationalStore.getRdbStore` 后的 `query/querySql` 结果需调用 `close()`；跨函数/回调持有保留缺口。
- 治理 Finding 现在也附加 `ruleSource`（skill/path/section/hash），与扫描 Finding 使用同一来源目录。

## 11. 交付与使用

- 新增 `govern migration`：基于 `hmos-arkui-statemgt-migration` 输出 V1 装饰器/应用级状态/渲染 API 清单、V1→V2 映射与混用提示；不自动改装饰器。
- 新增 `govern architecture`：基于 `hmos-arkui-mvvm-pattern` 与 `harmonyos-project-patterns` 检查分层、跨层导入、导入环与 build/@Builder 中的网络/数据库/文件调用。
- 新增 `govern web-security`：基于 `harmonyos-arkweb` 检查明文 URL、mixedMode、JSBridge permission/删除注册、Web 调试开关与通用访问路径。
- 新增 CLI `quallens test run`：固定 `hvigorw test`/`onDeviceTest`，解析 `test_result.txt` 与 `coverageReport.json`，生成 `quallens.tests/1`；执行需真实 TTY 批准。

## 12. 技能资料事实源

目标从"构建期导入外部目录"改为"技能原文就是仓库资产"，运行时与维护流程都不再依赖工作区 `.codex/skills` 或 `.trae/skills`。

### 12.1 目录

```text
packages/core/resources/skills/
├── selection.json    # 入选清单：id、档位、分类、能力入口、触发词、上游已知死链
├── SOURCES.json      # 生成：来源快照 revision、逐文件 SHA-256、许可证文件
├── catalog.json      # 生成：运行时目录（名称/描述/触发词/文件清单/规则绑定）
└── <skill-id>/       # 技能原文，逐文件与上游内容一致
```

### 12.2 流水线

| 命令 | 作用 |
|---|---|
| `pnpm skills:extract [--check]` | 从仓库内 `knowledge/skills.json.gz` 还原入选技能；`--check` 只校验 |
| `pnpm skill:pack [--check]` | 由技能原文与 `selection.json` 生成 `catalog.json` |
| `pnpm skill:check` | 校验清单/目录/hash/规则依据/技能内链接；已并入 `pnpm check` |
| `pnpm knowledge:import packages/core/resources/skills` | 只用融合技能重建知识源快照；不再接受工作区 `.codex/skills` |

### 12.3 入选范围

- 只收录能改变产品某个入口判定结论或建议质量的技能；纯业务 Kit、游戏、硬件集成与脚手架技能不收录。
- A 档 27 个：已有规则依据的 16 个，加上 11 个"规则已引用但此前无法路由"的技能（工程配置、Web 安全、V1→V2 迁移、MVVM、多设备四件套、废弃接口、工程范式、ArkData）。
- B 档按薄维度缺口分批补齐，当前已收录 6 个：`harmonyos-arkui-theme`（color-modes）、`harmonyos-localization-kit`（localization）、`harmonyos-background-tasks`（power）、`harmonyos-accessibility-aging`（accessibility）、`hmos-local-test` 与 `hmos-instrument-test`（tests）。
- 第一条落地的新规则：`ARKTS-DEPRECATED-API-AHEAD` 用 `hmos-arkts-deprecated-interface-checker` 的"项目分析（compileSdkVersion 与 compatibleSdkVersion）"小节判定"目标 API 低于声明废弃版本"，与现行废弃 `ARKTS-DEPRECATED-API` 分开，避免把未来废弃写成当前问题。
- 阶段二已落地的判定：`RESOURCE-DARK-EXTRA`（dark 有、base 无）、`RESOURCE-LOCALE-EXTRA`（locale 有、base 无）、`POWER-BACKGROUND-TASK-UNPAIRED`（后台任务无对应停止）、`A11Y-FOCUS-SELF-LOOP` 与 `A11Y-FOCUS-CYCLE`（焦点自指与双节点循环）；同时为 `ARKUI-HARDCODED-COLOR`、`RESOURCE-DARK-MISSING`、`RESOURCE-LOCALE-MISSING`、`RESOURCE-PLACEHOLDER-MISMATCH`、`POWER-ACTIVITY-REVIEW` 补齐技能依据。
- `tests` 维度不做静态规则：`packages/core/src/test-guidance.ts` 把 `quallens.tests/1` 的现场状态映射为带技能依据的下一步建议（未识别用例、失败用例、覆盖率缺失、设备测试），随 `quallens test run` 与 `govern tests` 的 `details.guidance` 输出；指引不改变报告状态、覆盖率结论或退出码。当前 33 个技能、73 条规则绑定、4 条测试指引依据。

### 12.4 边界

- `check-repository` 跳过 `resources/skills/**` 的 Markdown 链接检查；技能内链接由 `skill:check` 校验，上游已知死链必须显式登记在 `selection.json`，新增断链会让检查失败。
- 技能原文按上游内容原样保存，不做链接改写；`catalog.json` 与 `SOURCES.json` 由脚本生成，不手工编辑。
- 运行时不读取文件系统：`catalog.json` 在构建时内联，`skill.read` 仍通过知识库按 hash 读取正文。
- 语料范围与融合范围一致：`knowledge/skills.json.gz` 与 `knowledge.json.gz` 只含入选技能加官方快照（562 份文档、6.85 MB），首次加载 381 ms、索引 RSS 218 MB（此前 200 技能为 2,883 ms / 677 MB）。正文以压缩体分发，错误码目录单独打包并在首次错误码查询时解压。
