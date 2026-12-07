# QualLens 0.5.0 迭代方案

状态：已实施并发布（0.5.0，2026-12-03）；本文件保留规划基线，验证范围见 [0.5.0 验收记录](../acceptance/0.5.0.md)。分析基线：2026-12-03；产品版本 `0.4.1`，源码 `0b55e79`；兼容底线 HarmonyOS 6.0.0（API20），目标工具链 API26 / DevEco Studio 26.0.0。

关联文档：[路线图](../roadmap.md)、[能力矩阵](../acceptance/STATUS.md)、[架构说明](../architecture.md)、[DevEco CLI 接入边界](../deveco-cli-integration.md)、[项目规则](../../AGENTS.md)、[0.3.0 迭代方案](iteration-0.3.0.md)。

## 0. 结论摘要

0.5.0 的主题是 **HarmonyOS 7 / API 26 适配与发布前质量闭环**。0.4.1 的四项核心能力已经完整，当前主要缺口不是规则数量，而是四类连续性：

1. **生态基线连续性**：DevEco 261 宿主、API 版本语义化 `26.0.0`、DevEco Studio 26.0.0 的新工具与新行为变更。
2. **发布态故障可定位性**：Release 构建经过混淆后，`hstack` 还原、崩溃 dump、`NativeModuleErrorInfo` 与 `LIFECYCLE_TIMEOUT` 尚未进入同一报告链路。
3. **上架合规可复用性**：AppAnalyzer 上架合规体检、AGC 上架测试与白皮书六维已经形成官方入口，QualLens 现有 49 条上架规则需要导入、映射与去重，而不是另起一套结论。
4. **HarmonyOS 7 设计语言与 PC 覆盖**：`systemMaterial`、材质等级、沉浸光感、8 档断点、PC 窗口与键鼠交互仍缺少静态审阅和证据矩阵。

版本规模建议：P0 12–15 项、P1 6–8 项、P2 4–6 项。P0 全部完成且证据通过才允许发布候选；P1 未完成不得写成已交付；P2 不阻塞发布。

三条边界必须先说明：

- 官方 AppAnalyzer、CodeScanner、Profiler、`hstack` 的结果与结论不被 QualLens 伪造或升级。QualLens 只做导入、合并、归档、门禁与证据边界表达。
- 发布态符号还原依赖同构建的 mapping/symbol 文件；缺件时只能标 `incomplete`，不得用公共分发函数或其他线程栈猜源码位置。
- 独立双 90%、Windows 实机、物理读屏、真实 AppGallery 审核结论仍受外部条件限制。缺证时保持未验证，不以构建、单测或模拟器结果替代。

## 1. 版本目标与衡量口径

| 迭代方向 | 0.5.0 目标 | 可观察指标 |
|---|---|---|
| 能力增强 | 发布态崩溃还原、AppAnalyzer 导入、HarmonyOS 7 设计审阅、CodeScanner 26、API26 规则 | 3 份 Release 混淆崩溃还原到源码；1 份真实 AppAnalyzer 报告导入并合并；4 组新设计规则；C++ 资源泄漏可定位；API26 规则样例通过 |
| 功能优化 | 官方结果与本地结果统一合并；新规则分级与性能门禁校准 | 同一工程三方结果 0 重复；5000 文件扫描在 110% 预算内；中级告警不淹没 |
| 功能完善 | 宿主/设备证据、独立评测、故障库、文档与回归 | 证据绑定当前产物 SHA-256；去重机制 ≥60；`pnpm check`、`test:all`、文档检查通过 |
| 用户体验 | 首页「发布前体检」闭环；结果页新增官方体检、恢复态堆栈、PC/多设备区块 | 单入口完成四类检查；320/920 px 无横向溢出；筛选与详情可保留 |
| 鸿蒙生态更新 | 官方变化台账、API26/DevEco 26/AppGallery/设计语言快照、DevEco Code/CLI 接入预研 | 台账含日期、来源、版本、影响、处理结果；四态区分资料同步/实现/验证/暂不接入 |
| 架构与可维护性 | 新任务复用 `TaskSpec`/`TaskReport`；能力探测与降级集中登记；不新增第二验证工程 | 新任务三端字段一致；能力注册表只改一处；唯一验证工程规则保持 |

衡量口径只使用可复核的事实：规则数、文件数、页面数、命令退出码、测试入口、产物 hash、真实宿主机版本。效率类收益用对照实验表述，不用「应该更快」。

## 2. 官方事实基线（2026-12-03）

| 领域 | 已核对事实 | 对 0.5.0 的处理 |
|---|---|---|
| HarmonyOS / API | HarmonyOS 7（API 26）已发布；API 版本改为语义化 `26.0.0`；新增 `systemMaterial`、`materialLevel`、`ImmersiveMaterial`、V2 组件、`LazyColumnLayout/LazyVWaterFlowLayout`、`@ComponentActive/@ComponentInactive`、智慧手势等 | A1 先支持语义化版本解析与比较；A5 再补 API26 新组件/行为变更规则 |
| DevEco Studio | 26.0.0 支持 API26 工程；Code Scanner 支持全工程资源泄漏（ArkTS+C++）；8 档断点预览；Profiler 新增 Native Leaks 泳道；支持崩溃 dump 解析；`hstack` 6.1.0 可还原混淆堆栈；新增 Car 模拟器与设备投屏 | A1 宿主兼容与能力探测；A2 接入 `hstack`/dump；A5 接入 CodeScanner C++/全工程 |
| DevEco CLI | 26.0.1 Command Line Tools 集成 `codescanner`；既有 `check lint/arkts/compat`、`log --crash/--stack`、`docs`、`serve mcp` 等命令面继续演进 | A1 以实际 `--help` 探测为准；A5 增加 `codescanner` 全工程与语言范围 |
| 性能 | 应用快启/hyperstartup、预加载、冷启网络预建链、QUIC 长连接、LTPO；UI 高性能开发与帧率分析持续更新 | A7 增加启动性能画像；B2 复测性能门禁 |
| 故障与错误处理 | JS Crash 新增 `NativeModuleErrorInfo`（最早 20 条 so 加载失败）；AppFreeze 新增 `LIFECYCLE_TIMEOUT`（API26）；HiDebug 新增内存导出监听器；faultlogger/HiAppEvent 继续作为事实来源 | A2 解析新字段并分诊；A6 深度分析接入内存快照；C2 补充故障机制 |
| 设计 | HarmonyOS 7「空间美学」；沉浸光感支持 HDS 组件 `systemMaterialEffect`；`systemMaterial`、材质等级、ImmersiveMaterial 能力探测；可变字体；多设备断点与响应式布局 | A4 扩展设计审阅；A6 增加 PC/多设备覆盖 |
| 应用审核与服务 | AppAnalyzer 上架合规体检覆盖质量体验、隐私、生态；AGC 上架测试覆盖兼容性/稳定性/性能/功耗/UX/隐私；白皮书 v1.0 提六维；AIGC 需显式/隐式标识；Skill 审核规范暂不支持拟人化 Skill；常规审核约 24 小时 | A3 导入 AppAnalyzer 报告并映射官方体检项；A8 预研 Skill/AIGC 审核；D1 形成发布前闭环 |
| 社区高频问题 | API 升级后 URI 授权失效、自动签名网络域名、PC 应用窗口/桌宠透明、可变字体单文件打包、Text 字号与自适应冲突、DevEco Code/CLI 使用 | B5 进入知识库 FAQ；D4 进入环境诊断与快速帮助 |

事实来源与访问日期见文末「来源」。本表只记录已核对资料，不表示对应能力已经实现或验证。

### 2.1 官方体检与审核中可直接映射的硬阈值

| 检查项 | 官方口径 | 0.5.0 映射 |
|---|---|---|
| 深色模式 | 系统切换深色后界面呈深色风格，无识别性问题 | AppGallery 预检 + 设计审阅 |
| 色彩对比度 | 图标/标题与背景 >3:1；正文 >4.5:1；避免 <1.9 | 复用现有 `DESIGN-CONTRAST`，补设备/场景说明 |
| 字号 | 手机/折叠/平板推荐 ≥12vp、最小 8vp；PC 推荐 ≥14vp、最小 10vp；智慧屏推荐 ≥16vp、最小 14vp | 复用现有设备字号底线，报告显示目标设备 |
| 状态栏 | 状态栏适配、沉浸一体、前景色可读、不遮挡 | AppGallery 预检新增静态/设备检查项 |
| 应用图标 | 前景/背景分层，1024×1024，不自行切圆角或加内边距 | AppGallery 预检新增图标结构检查 |
| 权限用途 | `reason` 明确场景、完整短句、非空白、多 HAP 一致 | AppGallery 预检新增文本检查 |
| 定向推送 | 隐私政策明示、显著区分、可关闭且关闭有效 | AppGallery 预检新增材料/文本线索 |
| 生态适配 | 应用内容体现 HarmonyOS 操作系统介绍/选项 | AppGallery 预检新增材料检查 |
| AIGC | 生成合成内容显式标识、文件元数据隐式标识、相关材料 | 现有 `AG-FL-06` 扩展为可核对的材料清单 |
| PC UX | 窗口响应式、窗口形态切换、键鼠/悬停/右键 | A6 新增 PC 质量画像 |

## 3. 当前能力与差距

当前事实以 [事实快照](../_generated/facts.md) 与 [能力矩阵](../acceptance/STATUS.md) 为准：

| 能力域 | 0.4.1 现状 | 0.5.0 缺口 |
|---|---|---|
| 静态检查 | 13 个维度、35 条静态规则；官方 lint/arkts 合并；CodeScanner SARIF；API 兼容扫描 | API26 新组件/行为变更规则；CodeScanner C++ 与全工程语义；语义化 API 版本 |
| 故障分析 | JS/Native/Freeze 事实、分诊、规则候选、SourceMap、设备复测 | `hstack` 发布态还原；崩溃 dump；`NativeModuleErrorInfo`；`LIFECYCLE_TIMEOUT` |
| 深度分析 | smaps、Heap、FD、Trace、Freeze、Native 内存 | HiDebug 内存快照；Profiler Native Leaks 报告 |
| 设计审阅 | 主题/对比度/字号/热区/无障碍/响应式/材质/几何等规则；设备证据 | `systemMaterial`/材质等级/ImmersiveMaterial；HDS 组件；8 档断点；PC 窗口状态 |
| 上架预检 | 49 条规则、自动/人工/AI 分组、HAP 与材料缺口 | AppAnalyzer 报告导入；官方体检项映射；PC UX；Skill/AIGC 材料 |
| 治理 | 15 个治理命令；变更影响、测试、隐私、包体、依赖、无障碍、生命周期、功耗等 | PC/2in1 专项；新 API26 行为；与设计/上架的交叉去重 |
| 组件文档 | 公共契约、示例、HTML/MD/JSON/静态站、真实编译核验 | API26 新组件/HDS 组件覆盖；可变字体相关示例 |
| Debug Kit | 开关、Mock、网络、日志、存储、组件树、性能、崩溃前轨迹、问题包 | 新系统版本回归；PC/多设备面板适配 |
| Agent/DSH | `serve mcp`、13 个 DSH 工具、审批与 PTY、记忆/规则 | DevEco Code/CLI Skills 接入；Skill 项目审核 |
| 证据 | 矩阵、宿主/设备证据、独立评测入口 | DevEco 26 宿主；API26/PC 设备；独立样本与盲标 |

当前主要缺口不是「没有功能」，而是四类连续性没有打通：新工具的结果没有进入同一证据链、发布态崩溃没有还原闭环、官方体检没有与本地规则合并、HarmonyOS 7 的设计与 PC 场景没有静态/设备双证据。

## 4. 迭代工作项

优先级定义：**P0** 为本版发布门槛；**P1** 为本版争取，未完成不得写成已交付；**P2** 为下一版或预研，不阻塞发布。

### 4.1 能力增强

| ID | 工作项 | 优先级 | 可观察验收 / 证据 |
|---|---|---|---|
| A1 | **DevEco 26 / API26 基线适配**：宿主声明、Gradle/Kotlin 兼容、`targetSdkVersion/compatibleSdkVersion` 语义化解析、`check compat` 输出、SDK 26 快照 | P0 | 真实 DevEco Studio 26.0.0 宿主完成 7 任务、设置、Quick Fix、文档预览走查；API20/API26 模拟器各 20/20；`26.0.0` 与 `20` 比较用例通过；证据写入 `docs/acceptance/0.5.0.md` |
| A2 | **发布态崩溃定位**：接入官方 `hstack` 与崩溃 dump；解析 `NativeModuleErrorInfo`、`LIFECYCLE_TIMEOUT`；报告区分「还原位置/原始栈/无法还原」 | P0 | 3 份 Release 混淆崩溃还原到源码；1 份缺 mapping 标 `incomplete`；1 份 API26 生命周期超时分诊正确；不得把公共分发函数当修改位置 |
| A3 | **AppAnalyzer 上架合规导入**：读取 AppAnalyzer 报告目录，映射质量体验/隐私/生态检查项；与现有 49 条 `AG-*` 规则合并、去重、保留 provenance | P0 | 1 份真实 AppAnalyzer 报告成功导入；新增 ≥20 项可核对检查；应用/元服务/PC 三个真实工程各 1 份报告；静态结果不得写成审核通过 |
| A4 | **HarmonyOS 7 设计审阅**：`systemMaterial`、`backgroundSystemMaterial`、`activatedBackgroundSystemMaterial`、`materialLevel`、ImmersiveMaterial 能力探测、HdsNavigation/HdsTabs `systemMaterialEffect`；8 档断点矩阵 | P0 | 新规则在验证工程逐条命中并可定位；1 个真实页面输出 8 档断点覆盖矩阵；与现有 `DESIGN-IMMERSIVE-MATERIAL` 去重；误报复核记录 |
| A5 | **CodeScanner 26 + API26 静态规则**：全工程扫描、C++ 规则、SARIF 合并去重；API26 新组件/行为变更规则（含 `shadow` 行为变更样例） | P0 | 真实工程检出 C++ 资源泄漏；合并后 0 重复；API26 规则样例通过；5000 文件扫描在 110% 预算内 |
| A6 | **PC/2in1 质量画像**：窗口响应式、窗口形态切换、键鼠/悬停/右键、断点适配；接入设计审阅、治理与设备抓图 | P1 | PC 模拟器/2in1 设备 3 种窗口状态；设计、治理、抓图各 1 份证据；未验证项明确标注 |
| A7 | **启动性能画像**：快启点风险、启动同步 IO/解析、lazy import、预加载 | P1 | 验证工程 3 个样例；静态发现与 Trace/人工结论分开；不把静态规则写成实测延迟 |
| A8 | **Skill/Agent 审核预研**：Skill 清单、intents、AgentCard 配置、AIGC 标识与安全评估材料缺口 | P1 | 2 个 Skill 样例；对齐官方 Skill 审核规范；不自动判定审核结论 |

### 4.2 功能优化

| ID | 工作项 | 优先级 | 可观察验收 / 证据 |
|---|---|---|---|
| B1 | **官方结果与本地结果统一合并**：CodeScanner C++、AppAnalyzer、`check compat` 共用 Finding/证据/provenance | P0 | 同一工程三方结果 0 重复；报告可区分「官方事实/本地规则/AI 候选」 |
| B2 | **新规则分级与门禁校准**：避免中级告警淹没；`performance:gate` 与 5000 文件预算复测 | P0 | 预算违规非零退出；`incomplete` 不被误判为性能失败；5000 文件扫描 p50/p95 与 RSS 记录 |
| B3 | **新任务纳入统一合同**：`TaskSpec`/`TaskReport`、CLI JSON/TTY/退出码、IDE/DSH 投影 | P0 | 新任务在 IDE/CLI/DSH 三端字段一致；取消/超时/不完整语义不变 |
| B4 | **报告归档与对比**：新任务类型可归档、可比较、可导出 SARIF/JUnit | P1 | 同身份报告可比较；不可比退出 2；历史页可筛选 |
| B5 | **知识库更新**：API26 错误码、AppAnalyzer/审核政策、社区 FAQ、设计规范快照 | P1 | 来源 URL/正文 hash/版本可校验；检索首条可回读；内存预算不退化 |

### 4.3 功能完善

| ID | 工作项 | 优先级 | 可观察验收 / 证据 |
|---|---|---|---|
| C1 | **独立评测补强**：新增 API26/Release 崩溃/PC 场景冻结样本，非作者盲标 | P0（流程） | 样本准入齐备；未达标保持 `failed/incomplete`，不得伪造双 90% |
| C2 | **故障库扩容**：`LIFECYCLE_TIMEOUT`、`NativeModuleErrorInfo`、`systemMaterial` 降级、`hstack` 等机制 | P0 | 去重后独立机制 ≥60；总数与机制数分列，不混用 |
| C3 | **文档与 AGENTS 同步**：能力矩阵、roadmap、CHANGELOG、兼容性说明 | P0 | `pnpm docs:facts --check` 通过；AGENTS 与真实配置一致 |
| C4 | **回归套件**：新增 hstack/AppAnalyzer/API26/PC 专项 | P0 | `pnpm test:all` 通过；新入口纳入 CI portable 列表 |
| C5 | **宿主/设备证据**：DevEco 26.0.0、API20/API26、PC 模拟器、Windows、物理读屏 | P1 | 每项证据绑定当前产物 SHA-256；未执行项明确列出 |
| C6 | **离线与隐私复核**：新导入路径零网络、零遥测；敏感内容不进入报告/日志 | P1 | 离线探针确认；日志与报告脱敏检查通过 |

### 4.4 用户体验

| ID | 工作项 | 优先级 | 可观察验收 / 证据 |
|---|---|---|---|
| D1 | **首页「发布前体检」工作流**：代码 → 设计 → 上架 → 故障证据一页汇总 | P0 | 单入口完成四类检查；结果页给出「官方体检/QualLens/待补证据」三段式 |
| D2 | **结果页新增区块**：官方体检结果、恢复态堆栈、PC/多设备覆盖 | P0 | 320/920 px 无横向溢出；按钮按文案定宽；筛选可保留 |
| D3 | **导入与配置体验**：AppAnalyzer 报告、hstack 映射、PC 设备选择 | P1 | 失败时展示真实 stderr 尾部；缺文件给出可操作恢复路径 |
| D4 | **社区 FAQ/快速帮助**：API 升级授权、签名域名、PC 窗口、可变字体、Text 字号 | P1 | 知识库可检索到；首条正文可读；标注来源与适用版本 |
| D5 | **窄/宽/PC 布局**：新卡片在 260/320/460/920 px 与 PC 窗口下可用 | P1 | 无整页横向溢出；主操作可达；拖动窗口不丢详情/筛选 |

### 4.5 鸿蒙生态更新

| ID | 工作项 | 优先级 | 可观察验收 / 证据 |
|---|---|---|---|
| E1 | **官方变化核对台账**：日期、来源、适用版本、影响、处理结果 | P0 | 每项区分「已同步资料/已实现/已验证/暂不接入」 |
| E2 | **快照更新**：HarmonyOS 7/API26、DevEco 26、AppGallery 政策、设计语言 | P0 | 快照含 URL/正文 hash/采集时间；运行时不联网 |
| E3 | **DevEco Code / DevEco CLI Skills 接入预研**：把 scan/diagnose/appgallery 暴露为 Skill/MCP | P1 | 在 DevEco CLI 中可列出并调用；不绕过审批、不改源码 |
| E4 | **PC/Car/多设备、A2A/Skill 生态预研** | P2 | 只输出可行性结论，不进入 0.5.0 发行承诺 |
| E5 | **官方社区问题归档**：高频问答进入知识库或诊断提示 | P2 | 每条含来源链接、适用版本与证据边界 |

## 5. 实施顺序与依赖

1. **A1 生态基线**：先确认 DevEco 26 宿主、SDK 26、语义化 API 与 CLI 命令面，避免后续工作建立在错误版本假设上。
2. **A2/A3/A5 官方输入**：`hstack`/dump、AppAnalyzer、CodeScanner C++ 三者可以并行，但都必须先完成能力探测与失败降级。
3. **A4/A6 设计与 PC**：先做静态规则与覆盖矩阵，再做设备/模拟器证据；模拟器结论不得替代真机。
4. **B1/B2 合并与门禁**：等 A2/A3/A5 至少各有一个真实样本后再合并，避免用构造数据定义去重规则。
5. **C/D/E 证据与体验**：最后统一报告、文档、矩阵与发布材料；未完成项按原状态保留。

依赖关系：

- A1 阻塞 A2/A3/A4/A5。
- A2 阻塞 B4 的崩溃报告对比。
- A3 阻塞 B1 的上架结果合并。
- A4 阻塞 A6 的 PC 设计审阅。
- B1、B2 阻塞 C3 的文档事实更新。

## 6. 验收门槛与证据

### 6.1 命令门槛

```sh
pnpm check
pnpm test:all
pnpm performance:gate
pnpm test:host --live-host
pnpm test:device
pnpm acceptance:gate
```

说明：

- `pnpm acceptance:gate` 若因独立评测缺证退出 1，是规则要求，不是运行失败；不得伪造刷新或改写为通过。
- 设备、宿主、真实模型与 AppGallery 审核结论分别绑定对应证据，不用一个入口的通过代表全部。
- 版本号 bump、四件套构建与平台发布需单独确认后执行。

### 6.2 证据目录（建议）

| 证据 | 路径 | 要求 |
|---|---|---|
| 本版验收记录 | `docs/acceptance/0.5.0.md` | 逐项列出已实现、已验证、未验证与缺口 |
| 宿主证据 | `build/host-evidence-0.5.0/` | 绑定插件 ZIP、宿主版本、页面/尺寸矩阵 |
| 设备证据 | `build/device-evidence-0.5.0/` | 绑定 HAP、API20/API26/PC 设备与步骤 |
| AppAnalyzer 导入 | `build/appanalyzer-0.5.0/` | 原报告 hash、导入结果、合并/去重记录 |
| hstack 还原 | `build/hstack-0.5.0/` | 原日志、mapping/symbol、还原前后栈、缺件标记 |
| 独立评测 | `docs/independent-review/` | 冻结样本、曝光去重、非作者签署；未满足保持 0 样本 |

### 6.3 指标口径

- 新规则必须分别报告分母、命中、误报与置信度，不用总命中数替代准确率。
- API20 兼容底线不能回退；API26 构建/旧证据不能替代 API20 运行。
- 双 80/双 90 只在独立资格审计通过后生效；已知样本回归、模拟器冒烟与门禁名称不计入。
- 性能数字必须给出机器、文件数、轮次、p50/p95、RSS 与预算来源。

## 7. 风险与不做什么

| 风险 | 影响 | 缓解 |
|---|---|---|
| DevEco 26 宿主 API/插件兼容变化 | 插件无法加载或页面异常 | A1 先在隔离宿主验证；保留 261 回退说明；不根据版本号推断能力 |
| `hstack` 缺 mapping/symbol | Release 崩溃无法还原 | 报告标 `incomplete`，提示补件；不猜位置 |
| AppAnalyzer 报告格式变化 | 导入失败或字段错位 | 能力探测 + 版本化解析；失败保留本地结果并标不完整 |
| 新规则告警洪水 | 中级告警淹没高严重度 | 先分级、基线抑制、5000 文件预算复测 |
| PC/断点/读屏证据不足 | 结论外推 | 模拟器与真机分列；未执行项不写成通过 |
| 官方 Skill/AIGC 政策演进 | 规则过期 | E1 台账 + E2 快照；审核结论只作候选 |

明确不做：

- 不替代 DevEco Code 的代码生成/修复，不替代 AppAnalyzer、CodeScanner、Profiler。
- 不自动提交商店，不把静态规则命中写成审核通过。
- 不做跨文件自动修复、语义 Diff 或状态管理迁移。
- 不让模型补造事实、自行批准副作用或扩大权限。
- 不在独立评测未达标时宣称双 90%。
- 不新增第二个 HarmonyOS 验证工程。

## 8. 来源

访问日期：2026-12-03。以下链接用于本方案的事实核对；仓库运行时不依赖这些链接。

- [HarmonyOS 7（API 26）新能力一览](https://developer.huawei.com/consumer/cn/features/)
- [HarmonyOS 26.0.0 OS 新增和增强特性](https://developer.huawei.com/consumer/cn/doc/harmonyos-releases/os-new-feature-2600)
- [HarmonyOS 26.0.0 版本概览](https://developer.huawei.com/consumer/cn/doc/harmonyos-releases/overview-2600)
- [DevEco Studio 26.0.0 新增和增强特性](https://developer.huawei.com/consumer/cn/doc/harmonyos-releases/deveco-studio-new-features-2600)
- [Code Scanner 代码检查（ArkTS/C++，全工程资源泄漏）](https://device.harmonyos.com/cn/docs/apiref/harmonyos-guides/ide-code-scanner)
- [codescanner 命令行工具](https://device.harmonyos.com/cn/docs/apiref/harmonyos-guides/ide-command-line-codescanner)
- [AppAnalyzer 上架合规体检](https://device.harmonyos.com/cn/docs/apiref/harmonyos-guides/ide-app-analyzer-ag-policy)
- [应用审核指南](https://developer.huawei.com/consumer/cn/doc/distribution/app/50104)
- [应用审核 Checklist](https://developer.huawei.com/consumer/cn/doc/app/50170)
- [审核时长说明](https://developer.huawei.com/consumer/cn/doc/50117)
- [鸿蒙应用与元服务上架质量测试白皮书 v1.0](https://alliance-communityfile-drcn.dbankcdn.com/FileServer/getFile/cmtyPub/011/111/111/0000000000011111111.20261104181205.78990500785527698547412226738114:50001231000000:2800:1583A38F6AE24BE64F646066F88362BC3CB6A94F2B65865516AA1B6517D1DC40.pdf?needInitFileName=true)
- [AGC 上架测试](https://developer.huawei.com/consumer/cn/doc/App/agc-help-cloudtest-releasetest-0000002289646673)
- [UI 高性能开发](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/ui-performance-overview)
- [帧率问题分析](https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-zhenlv)
- [JS Crash 检测](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/jscrash-guidelines)
- [AppFreeze 检测](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-Guides/appfreeze-guidelines)
- [应用快启](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/hyperstartup-application)
- [HarmonyOS 设计规范](https://developer.huawei.com/consumer/cn/design)
- [沉浸光感最佳实践](https://developer.huawei.com/consumer/cn/doc/best-practices/bpta-spatiality-immersive)
- [HDS 沉浸光感材质](https://device.harmonyos.com/cn/docs/apiref/harmonyos-guides/ui-design-hds-component-material)
- [响应式布局](https://developer.huawei.com/consumer/cn/doc/best-practices/bpta-multi-device-responsive-layout)
- [Skill 信息安全审核与上架规范](https://developer.huawei.com/consumer/cn/doc/service/skill-review-standards-0000002623371049)
- [DevEco Code 解读](https://developer.huawei.com/consumer/cn/blog/topic/03222249086225144)
- [DevEco CLI 介绍](https://developer.huawei.com/consumer/cn/blog/topic/03217015440145116)
- [HarmonyOS 7 智能体全景](https://developer.huawei.com/consumer/cn/blog/topic/03229390719229029)
- [API 26 升级配置项与常见问题](https://developer.huawei.com/consumer/cn/blog/topic/03229256051709189)
- [华为开发者论坛问答专区](https://developer.huawei.com/consumer/cn/forum/)
