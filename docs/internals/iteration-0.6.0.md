# QualLens 0.6.0 迭代方案

状态：已实施并合并至 `master`（合并提交 `f8d48df`），本地回归、隔离宿主走查、API20/API26 模拟器与开关中心回归通过；四件套已发布，独立评测未执行。分析基线：2026-12-07；产品版本 `0.5.0` → `0.6.0`；兼容底线 HarmonyOS 6.0.0（API20），目标工具链 API26 / DevEco Studio 26.0.0。

关联文档：[路线图](../roadmap.md)、[能力矩阵](../acceptance/STATUS.md)、[0.6.0 验收记录](../acceptance/0.6.0.md)、[0.6.0 发行说明](../releases/0.6.0.md)、[项目规则](../../AGENTS.md)、[0.5.0 迭代方案](iteration-0.5.0.md)。

## 0. 结论摘要

0.6.0 的主题是 **可信收口**。0.5.0 已补齐 API26、发布态崩溃与上架合规的能力面，但审计发现若干「结论不可信」的缺口：版本锁让新版 CLI 无法被 DSH 插件调用、门禁把排除项当缺证、所有发现置信度固定为 1、编译期规则未按高危登记、官方失败事实会被本地规则吞掉。本迭代不扩大能力面，只修复这些会误导用户与 CI 的判定问题，并同步处理工作台首批体验缺陷。

范围口径：

- 本迭代范围以本文件「1. 范围」为准；未列入的候选（首次成功向导、PC/2in1 键鼠规则、DevEco Skill/MCP 分发、配置向导、覆盖度语义拆分）转入 0.7.0 候选，不计入 0.6.0 交付。
- 官方结果不被伪造或升级。AppAnalyzer 官方 `fail` 与本地 `compliant` 冲突时只新增候选项，不覆盖官方事实。
- 独立双 90%、真实宿主走查、Windows 实机、物理读屏仍受外部条件限制；缺证时保持未验证，不以构建、单测或模拟器结果替代。

## 1. 范围

| 方向 | 0.6.0 交付 | 可观察完成标准 |
|---|---|---|
| 能力增强 | 扫描发现置信度分级；hstack 符号身份认证；AppAnalyzer 官方冲突候选 | 启发式规则 `confidence < 1`；哈希一致时 `identityBasis=caller-manifest`；冲突项以 `:conflict` 候选出现 |
| 功能优化 | DSH CLI 兼容窗口区间化；排除项不再进入 `missing`；API26 编译期规则按高严重度阻断 | 0.5.0/0.6.0 CLI 可被 DSH 调用；含测试目录的工程门禁不再恒为 `incomplete`；`gates.mjs` 覆盖高危阻断 |
| 功能完善 | SourceMap 还原率分母修正；无单位字号判定修正；V1 状态规则降级 | 无法还原帧显式计数；`.fontSize(14)` 不误报；`DESIGN-V1-STATE` 为中级 |
| 用户体验 | 工作台网格、最近报告、双击打开、状态色、设置反馈、删除确认、快捷键、深色对比度、无障碍名称 | 隔离宿主英文/中文各 405 个展示组合通过；`validateNativeComponents` 覆盖 4 列网格、双击/Enter、状态色与开关无障碍名称 |
| 鸿蒙生态更新 | 版本与文档统一到 0.6.0；Debug Kit changelog 补齐当前版本段 | `pnpm version:bump` 覆盖 19 个文件；`pnpm check` 通过 |
| 架构与可维护性 | 版本兼容逻辑独立为 `packages/dsh-plugin/src/version.ts`；插件不再硬编码 `0.3.0` | 兼容窗口单点维护；接入计划版本按语义化格式校验 |

## 2. 实现明细

### 2.1 可信度与门禁（P0）

- `packages/dsh-plugin/src/version.ts`（新增）：`MIN_CLI_VERSION=0.2.0`、`MAX_CLI_VERSION_EXCLUSIVE=0.7.0`，导出 `isSupportedCliVersion`。
- `packages/dsh-plugin/src/service.ts`：`ensureVersion` 改用区间判定，错误信息给出上下界；修复 0.5.0 CLI 被所有工具拒绝的问题。
- `packages/core/src/scan.ts`：排除项只保留在 `quality.data.excluded`，不再写入 `missing`；`finding()` 使用规则置信度。
- `packages/core/src/quality-rule-severity.ts`：`ARKUI-API26-CONTAINER`、`ARKUI-API26-DECORATOR`、`ARKUI-API-VERSION` 登记为高严重度；新增 `qualityRuleConfidence`。
- `packages/core/src/index.ts`：导出 `qualityRuleConfidence`。
- `QualLensProjectService.kt`：`entry/.cxx` 等 C++ 预览构建生成目录不再计入工程输入，避免目录事件使文档报告失效；`scripts/clean.mjs` 同步清理 `.cxx`。

### 2.2 发布态崩溃与上架合规（P0）

- `packages/core/src/crash.ts`：hstack 分支按 `identity.json` 的 schema、`logHash`、`mapHash` 计算 `verified`；SourceMap 还原分母改为符号帧与事实帧较大值，无法还原帧显式计数。
- `packages/core/src/appgallery/appgallery-appanalyzer.ts`：官方 `fail`/`warn` 且本地 `compliant` 时新增 `${checkId}:conflict` 候选项，保留官方事实。

### 2.3 设计审阅（P1）

- `packages/core/src/design/design.ts`：`FONT-SCALE` 只匹配显式 `vp`/`px`，无单位按 `fp` 处理。
- `packages/core/src/design/design-rules.ts`：`DESIGN-V1-STATE` 降为中级，标题改为「V1 状态装饰器（存量需评估）」。

### 2.4 工作台体验（P1）

- `TaskHomePanel.kt`：任务网格上限 2 → 4 列；快捷键提示统一为 `Ctrl+Alt+Shift+E`。
- `TaskHistory.kt`：最近报告包含 `failed`/`cancelled`。
- `CheckPanels.kt`：列表双击或 Enter 打开详情；检查状态按真实状态着色；选中筛选项使用 `onAccent`。
- `PreferencesPanel.kt`：设置反馈移入常驻页脚；删除规则前确认；版本回退值改为 `0.6.0`。
- `WorkbenchTokens.kt` / `WorkbenchStyles.kt`：新增 `onAccent`，深色主题强调色上的文字改为深色。
- `WorkbenchKit.kt`：开关行无障碍名称随状态同步。
- `FaultPanels.kt`、`DocsPanels.kt`、`ComposerPanel.kt`、`KnowledgePanel.kt`：强调色前景统一为 `onAccent`。
- `ProjectIntegrationService.kt`：接入计划版本按 `^\d+\.\d+\.\d+$` 校验，不再硬编码 `0.3.0`。

## 3. 验证与未验证

已执行：

- `pnpm check`：导入图、仓库、敏感信息、许可证、事实快照、错误码、双语文案与技能检查全部通过。
- `./gradlew compileKotlin`：`BUILD SUCCESSFUL`（仅存量弃用警告）。
- `pnpm clean` + `pnpm build:node`：清理 15 个生成路径后重建，Debug Kit HAR 与 Bridge/Core/CLI 构建成功，`BuildProfile` 与锁文件自动刷新为 0.6.0。
- `pnpm build:dist`：四件套本地构建到 `dist/quallens-0.6.0/`，含校验和与 0.6.0 市场索引。
- `pnpm test:host --live-host`：隔离 DevEco 26.0.0 走查 13 项通过（导航、三轮设置/工具/依赖/分析器、治理、历史、两轮文档预览、知识库、文档页、统一菜单）。
- `QUALLENS_HOST_LOCALE=en/zh pnpm test:host --live-host --presentation`：英文、中文各 405 个展示组合通过（宽度、字号、浅色/深色/高对比、裁切/重叠/无障碍名称与对比度）。
- `./gradlew validateNativeComponents`：新增并通过 4 列任务网格、双击/Enter 打开、状态色映射与开关无障碍名称断言。
- 设备冒烟：API26 与 API20 模拟器各安装启动并通过 20 项模块/实验室/导出/返回检查。
- 专项回归：`gates.mjs` 4/4、`dsh-plugin.mjs` 44/44、`p2-scan.mjs` 15/15、`release-crash.mjs` 6/6、`appanalyzer.mjs` 4/4、`design.mjs` 26/26。
- `pnpm test:all`、`pnpm performance:gate`：结果见 [0.6.0 验收记录](../acceptance/0.6.0.md)。

未执行：

- 物理点击、物理读屏、IME 候选与个人 IDE 手工走查；模拟器/展示矩阵不能替代真机物理交互。
- 独立评测（需非实现者盲标），`acceptance:gate` 按规则保持未通过。
- 真机、Windows 实机、完整 `device-switch`/响应式/崩溃采集流程。
- 发行平台操作结果以实际发布回执为准。
