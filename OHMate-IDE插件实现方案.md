# OHMate DevEco Studio IDE 插件实现方案

> 文档版本：v1.0  
> 文档状态：已确认实现方案，编码与宿主验证待开展  
> 编制日期：2026-10-29  
> 目标读者：插件、Core、Contracts 与工程接入开发者，测试和验收人员  
> 对应项目版本：0.1.0  
> 开发基线：[技术方案](./OHMate-技术方案.md) · [里程碑计划](./OHMate-里程碑计划.md)  
> 证据声明：平台 API 类及语言注册存在，不等于 OHMate 插件已经构建、安装或运行通过。

## 1. 目标与边界

IDE 插件采用 Kotlin 和 IntelliJ Platform 原生组件，负责交互、编辑器集成、任务生命周期和工程接入。TypeScript Quality Core 负责扫描、组件文档、Crash 分析及其统一结果；工程内 Hvigor 插件负责实际构建检查和 Debug Kit 生产排除。

MVP 必须形成两个闭环：

1. `.ets` 正反例 → 后台扫描 → Inspection 高亮 → 源码定位 → 安全局部修复预览 → 执行 → 撤销 → 重跑。
2. 统一 ZIP 安装 → 工程接入 → Hvigor/HAR 注册 → 单 Entry debug 构建 → release 排除 → 无 IDE 的 CI → 接入撤销。

约束：

- IDE 不复制 Core 规则或知识库，不在 UI 线程或 Inspection 回调中等待外部分析。
- 编辑器未保存内容以文本快照分析；结果必须绑定输入版本。
- Core 不直接写用户源码；写入由 IDE 控制，提供预览、版本校验和撤销。
- 关闭质量扫描不关闭已接入 Kit 的生产排除。
- 跨文件业务修复、实时 IDE/HAR 会话、MCP 和完整 Release Gate 沿用完整版边界。
- 本文细化实现，不修改官方指标、交付截止或 Contracts 已有状态语义。

## 2. 已确认事实与待验证项

截至编制日期，本机安装内容和命令核对结果：

| 项目 | 核对结果 | 来源与边界 |
| --- | --- | --- |
| DevEco Studio | `26.0.0.821` | 安装目录 `Contents/Resources/product-info.json` |
| 宿主 build | `DS-261.23567.138.36.2600821` | `Contents/Resources/build.txt`，对应 IntelliJ 261 基线 |
| `.ets` 文件类型/语言 ID | `ExtendTypeScript` | 随附语言插件描述符；其他宿主版本需单独核对 |
| 宿主 Node | `v24.14.1` | 随附 Node 执行 `--version`，满足目标 Node 22+ 要求 |
| 原生扩展 API | Tool Window、Inspection、External Annotator、写命令、状态栏、提交检查相关类存在 | 宿主平台 JAR；尚未证明 OHMate 注册和运行成功 |
| 当前 OHMate 仓库 | 文档与仓库基础文件，未提供插件/Core/Hvigor/HAR 源码 | 目标目录和测试路径不得表述为当前已实现 |

确认存在的主要类包括 `ToolWindowFactory`、`LocalInspectionTool`、`ExternalAnnotator`、`DaemonCodeAnalyzer`、`WriteCommandAction`、`StatusBarWidgetFactory`、`CheckinHandlerFactory` 和 `CheckinHandler`。

仍需 M0b 证明：最低/当前宿主兼容、`.ets` Inspection 注册与范围映射、Quick Fix 预览/Undo、提交模式支持、Bridge 取消与退出、接入/升级/撤销、单 Entry 生产排除。JVM/Kotlin/Gradle 配套版本和性能预算也在 M0b 冻结。

本机值是核对记录，不作为所有开发者必须采用的安装路径或工具版本。

## 3. 技术选择与替代方案

| 路径 | 收益 | 代价与结论 |
| --- | --- | --- |
| Kotlin 原生 UI + TypeScript Core | 复用统一分析逻辑，编辑器动作与主题适配自然，依赖较少 | MVP 默认；需要稳定本地 Bridge |
| Kotlin + JCEF 展示 + TypeScript Core | 更容易复用 HTML 原型和复杂内容展示 | 增加浏览器兼容、资源和通信成本；明确需要时再引入，写入和导航仍由 Kotlin 控制 |
| Kotlin 实现全部分析 | 减少 Node 进程依赖 | 重建语义分析并增加与 Hvigor/CLI 的复用成本，不作为默认路径 |
| 仅 Tool Window + CLI 调用 | 最快形成任务演示 | 缺少编辑器深度闭环，只能作为早期验证或明确记录的降级 |

原生 UI 是可替换的展示层，替换时保持 Core 契约和原生编辑器动作；重写 Core 的成本较高。若 Bridge 的时延、取消或进程稳定性无法满足预算，先评估 Core 可执行产物或局部适配，不直接重建第二套规则。

责任人：项目负责人。决策与验证位置：`adapters/deveco`、`packages/core-bridge`、Contracts fixture、真实 DevEco 宿主和 `docs/acceptance/`；这些为目标检查路径，随实现创建。

## 4. 架构与职责

```mermaid
flowchart LR
  subgraph IDE["DevEco 插件进程 · Kotlin"]
    UI["Tool Window / 设置"] --> SERVICE["项目级服务"]
    INSPECTION["Inspection / 标记"] --> CACHE["版本化结果缓存"]
    SERVICE --> CACHE
    SERVICE --> FIX["安全修复执行"]
    SERVICE --> INTEGRATION["工程接入"]
  end
  SERVICE --> BRIDGE["本地 stdio Bridge"]
  BRIDGE --> CORE["Quality Core"]
  CORE --> BRIDGE
  INTEGRATION --> PROJECT["工程内固定版本包与配置"]
  PROJECT --> HVIGOR["Hvigor 构建与排除"]
  HVIGOR --> CORE
```

图中的 Core 表示共用分析逻辑：IDE 经 Node 进程调用，Hvigor 在构建执行环境中以库调用复用，不要求 CI 连接 IDE 的常驻进程。

| 模块 | 机制与建议实现类 | 职责和转换面 | 生命周期/检查 |
| --- | --- | --- | --- |
| 原生界面 | `ToolWindowFactory`、Swing、IntelliJ UI；`OhmateToolWindowFactory` | 任务、Finding、Evidence、设置与接入计划的展示 | 内容按需创建，渲染不触发扫描；UI fixture |
| 项目级服务 | `@Service(PROJECT)`、项目绑定协程；`OhmateProjectService` | 管理任务、revision、缓存、取消和跨模块调度 | 构造函数不做重初始化；项目关闭/卸载释放 |
| Core Bridge | 本地 Node、stdio；`CoreBridgeClient` | Kotlin 请求/响应与 Contracts/Quality Run 的适配 | 协议、超时、进程退出与取消 fixture |
| 编辑器集成 | `LocalInspectionTool`、导航、状态栏、Project View 装饰 | 将 Core Finding 映射为问题范围和原生动作 | 只消费有效缓存；高亮/定位 fixture |
| 安全修复 | `LocalQuickFix`、`IntentionAction`、写命令；`SafeFixExecutor` | 编辑计划转换为预览和受控 Document 修改 | 预览、版本冲突、Undo/Redo 和重跑 |
| 工程接入 | 结构解析、变更计划、接入记录；`ProjectIntegrationService` | 随附包与用户工程配置/启动点之间的适配 | 重复接入、升级、撤销、冲突及无 IDE CI |

状态、schema 和结果由 Contracts 约束；Kotlin 层适配宿主模型，不增加规则判定。模型请求仍由 Core 限制为 loopback，IDE 只提供配置与状态展示。

## 5. Core Bridge 与任务生命周期

### 5.1 启动与释放

- 每个项目懒启动一个 Bridge 进程，首次有效扫描或分析请求触发；自动检查不依赖 Tool Window 已打开。
- Node 发现顺序为用户显式配置、当前 DevEco 工具链、PATH；检查版本与可执行文件，不修改全局环境。
- 使用参数数组启动程序，不拼接 shell 命令；固定随附 Core 入口和项目根。
- 项目关闭或插件卸载时取消作用域、关闭协议通道、结束本工具启动的进程并释放监听与缓存。
- Core 退出时将受影响任务标记 failed，保留错误证据，允许显式重试，不无限重启。

Bridge 连接状态与 Quality Run 分开：连接可处于 stopped、starting、ready、stopping、failed；任务继续使用 `queued/running/completed/incomplete/failed/cancelled`。

### 5.2 协议

采用逐行 JSON 请求/响应，`stdout` 只输出协议，`stderr` 输出限量脱敏日志。协议支持请求、进度、结果、错误和取消消息；启动时核对协议/schema/Core 版本。

| 字段组 | 目标字段 | 规则 |
| --- | --- | --- |
| 消息身份 | schemaVersion、requestId、messageType、taskType | ID 唯一关联请求，未知必需版本拒绝 |
| 项目与范围 | projectRoot、module、product、target、目标 API、scope | 核对真实工程，不接受项目外写入目标 |
| 输入身份 | revision、contentHash、配置/规则/组件版本 | 与 Quality Run inputHash 关联 |
| 文本输入 | 文件相对路径、原始文本快照 | 未保存内容也能分析，保留实际换行与编码语义 |
| 响应 | progress、Quality Run、Finding、Evidence、errors | 校验 schema、范围和消息大小，非法输出不转成通过 |
| 控制 | cancelRequestId、取消确认 | 取消关联具体请求，不混用其他任务状态 |

这些是目标协议字段组，具体必填字段、错误码、上限和类型随 M0b/M1 契约验证冻结，不能把示意表当作已经实现的跨语言 schema。

### 5.3 取消与调度

- 文件级自动检查保留最新待执行请求，避免每次按键积累完整扫描；工程扫描和 Crash 分析单独管理。
- 取消发出后使该请求失去发布结果资格；迟到的完成消息不能改写 cancelled 状态。
- 协议取消不等于分析已停止。耗时工作必须协作检查取消，或在可停止的 worker 中执行，不能长期阻塞控制消息处理。
- 超时、进程异常和协议错误停止受影响任务，清理请求映射；进程不可用时导航和已归档结果仍可查看，但旧 Evidence 不作为新输入的通过结论。

## 6. 实时检查、缓存与位置映射

### 6.1 处理链路

`文件打开/文档变化 → 旧结果失效 → 防抖 → 文本快照 → Bridge/Core → 输入版本校验 → 发布缓存 → 刷新受影响文件`

1. 文档变化时立即使旧结果失效，取消或淘汰旧请求。
2. 在短读操作内获取原始文本、Document 版本和工程上下文，随后释放读锁。
3. 在后台调用 Core；不得在读锁、UI 线程或 Inspection 回调中等待外部进程。
4. 返回时核对项目存活、文件身份、revision、contentHash 和配置/规则版本；任一变化均丢弃旧结果。
5. 仅发布当前输入的有效结果，并刷新受影响文件高亮；不反复重启整个工程的检查。

防抖初值建议 300–500ms，属于待测实现参数。用户触发到有效高亮、请求到结果、Bridge 启动、峰值内存和队列上限分别测量，不能把防抖值当作响应预算。

### 6.2 Inspection 与缓存

- 以本机 `ExtendTypeScript` 注册证据作为 Spike 起点；最低/当前宿主分别核对语言 ID，不重新注册 `.ets` 文件类型。
- 优先通用 `PsiFile`、`Document` 和 `TextRange`，不直接绑定华为私有 PSI 实现类。
- `LocalInspectionTool` 仅消费匹配当前输入的缓存，将 Finding 注册到合适的 PSI 元素/文件范围；避免每个 PSI 节点重复请求 Core。
- 必要时评估 `ExternalAnnotator` 的后台适配，但同一 Finding 只由一个路径负责高亮，避免重复诊断。
- 文件删除、重命名、项目关闭及配置/规则变化使相关缓存失效；缓存按项目隔离。
- Inspection 空缓存表示未完成分析。Tool Window/状态栏显示检查中或不完整；工程验收运行显式 Core 任务，不能把未准备的缓存当作完整扫描结果。

### 6.3 范围与输入一致性

- 目标编辑范围使用 UTF-16、从零开始、左闭右开的 offset，行列用于展示；实际表示随 Contracts 冻结。
- 位置基于发送给 Core 的原始文本，不能在计算 hash 后另行归一化换行。
- 覆盖中文、emoji、CRLF、文件头、文件尾、空范围和越界范围；非法范围不显示错误高亮或开放自动修复。
- Finding 去重使用稳定规则 ID、范围和问题实例身份，不依赖翻译后的消息文字。
- IDE 未保存快照与 Hvigor 磁盘输入可以不同，分别记录身份；只有相同输入和版本才要求结果一致。

## 7. 安全局部修复

### 7.1 编辑计划

Core 给出 `safe-local` 候选编辑，Kotlin 检查并执行。目标计划包含文件身份、输入 revision/hash、修改范围、新文本和原文校验信息，字段随 Contracts 冻结。

可自动执行的计划必须局部、确定、可撤销，不涉及跨文件公共 API、业务依赖升级、页面重构、整体状态迁移或源码/资源删除。工程接入是单独枚举的配置和启动点修改，不能借此扩展业务 Fix Plan 范围。

### 7.2 预览

- 使用 `LocalQuickFix`/`IntentionAction` 的预览能力；适配不成立时提供 `IntentionPreviewInfo.CustomDiff`。
- 在文本或非物理文件副本上计算 Diff，不操作真实文件、启动进程、调用模型或执行构建。
- 预览与执行复用纯文本编辑逻辑；不会因预览刷新重复请求分析。
- 计划未准备、范围无效或版本失效时不提供可执行修复。

### 7.3 写入、撤销与复查

1. 用户执行时再次检查当前 revision/hash 和原文；若已经变化，拒绝旧计划并重新分析。
2. 写入进入宿主要求的写安全上下文和原生命令，读写锁范围保持最小。
3. 使用 `WriteCommandAction` 等受支持机制完成 Document 修改，使一次修复对应清晰的 Undo 单元。
4. 预览逻辑独立于实际写命令，不能在非物理预览副本上进入真实写入路径。
5. 修改、Undo 或 Redo 后使结果失效并后台重跑最小检查；执行了修改不等于验证通过。

## 8. 统一分发与工程接入

### 8.1 接入计划

“启用工程质量检查”和“接入应用内 Debug Kit”独立控制。接入服务先识别真实工程、模块、product/target、构建模式、工具链和已有注册，再生成可预览计划：

| 内容 | 修改范围 |
| --- | --- |
| 版本化组件包 | 导出随附 Core/Hvigor/HAR 及版本/校验清单到可复现位置 |
| 构建依赖与注册 | 在真实构建依赖配置和 `hvigorfile.ts` 中注册，保留用户插件 |
| OHMate 配置 | 质量任务、Kit 接入、生产映射及必要输出位置 |
| Kit 宿主接入 | 单 Entry 的受控条件加载与窗口初始化接入点 |
| 接入记录 | 组件版本、校验值、文件、受管理片段和校验信息 |

示例导出位置为工程内 `tools/ohmate/`，并非强制目录。依赖使用相对路径或固定版本，CI 不引用 IDE 安装目录。

### 8.2 修改与恢复

- 结构化解析 JSON5/TypeScript/ArkTS，做最小修改并保留注释；不通过全文序列化覆盖已有文件。
- 已有 import、插件注册和初始化必须识别去重，重复接入不能重复注入。
- 无法可靠识别 Entry 或生命周期位置时，不自动插入，展示缺失项和明确接入位置。
- 预览后应用前再次校验原文。升级/撤销只处理仍匹配的受管理内容，保留用户编辑冲突。
- 必要的依赖安装和工程同步在接入动作的后台阶段执行，不在 UI/写锁或 Hvigor 配置阶段运行；失败或取消显示实际接入/同步状态，不能假装可用。
- 分步接入失败时只恢复本次仍可识别的改动，冲突项保持可见，不覆盖用户后续编辑。
- 撤销先移除 Kit 接入点、依赖和排除配置，再按受管理范围撤销工程内插件；IDE 插件卸载不能代替工程撤销。

### 8.3 与构建隔离的衔接

IDE 只管理接入和展示，Hvigor 在标准构建路径执行分支裁剪、依赖/动态加载配置排除及产物检查。沿用技术方案中的 `OHMATE_DEBUG_KIT=auto/on/off` 与 BuildProfile 规则：

- release/生产有效值为 false，强行请求 `on` 报冲突。
- 所有 release 包均排除 Kit，包括用于联调的 release 包。
- 关闭质量扫描不关闭生产排除；仍 required 的检查未执行不视为通过。
- 单 Entry 不支持的组合显式选择双 Entry 兼容路径并验证五层，不降级为仅隐藏。
- 接入后本地与无 IDE CI 使用同一版本包、配置和任务。

## 9. Build 与 Commit 检查

- Build 的实际阻断由 Hvigor 任务依赖实现；IDE 提供执行、取消、日志和报告入口，不能靠构建完成后的监听替代构建前检查。
- IDE 构建结果必须对应当前 product/target/buildMode、输入和工具版本；旧报告标为失效，不用于新的通过结论。
- Commit 使用当前宿主支持的提交检查扩展，默认提示，显式策略才阻断；`CheckinHandlerFactory` 等类存在不等于所有提交模式已经适配。
- 索引中、模型缺失、Bridge 故障、取消和未保存快照均有明确状态；检查不静默保存、修改源码或改变提交内容。
- 提交范围和工作区内容变化后重核输入，不能复用不匹配的检查结果。

## 10. 原生界面与状态

- Tool Window 通过 `plugin.xml` 注册，内容按需创建；任务入口包括扫描、组件、Crash、历史/Evidence、设置及工程接入。
- 项目级服务使用项目绑定作用域，UI 更新使用宿主对应的调度机制，构造函数不启动模型、全量扫描或依赖安装。
- 原生 UI 使用 IntelliJ 主题、字体、列表、工具栏和 Diff 组件。HTML 原型作为交互参考，不作为真实插件或构建证据。
- 组件文档导出离线静态站点式 HTML，提供目录、参数/事件/插槽/方法、代码示例与编译状态；原生二级文档页支持空提示生成、搜索目录、契约详情和打开HTML预览。设置为二级页，统一管理自动识别工具、多组本地模型、自动检查及分别启停的工程记忆/规则；返回保留草稿和阅读位置，未保存集中处理保存/放弃/继续编辑。
- 对话采用结构化 Markdown 和按内容自然高度的结果、依据、完整性卡片，正文单一纵向滚动。键入`/`拉起可过滤命令、`@`选择工程文本文件，支持上下键/Enter/Esc；文件加载在后台且执行时重核身份。输入区下拉融合工程产品和配置/接入/同步/构建操作、活动模型切换；跨工程服务仍按宿主窗口隔离。命令只路由已声明能力。原生实现优先宿主文本、复用列表及安全HTML阅读；JCEF非必需依赖。
- 记忆和规则由用户录入、编辑和分别启停，工程本地保存，每项16KiB；只作为脱敏的Crash本地模型建议上下文，不覆盖事实、知识必要证据、扫描规则或权限。上下文hash参与请求身份，切换模型或上下文会使旧任务失效。
- 状态栏与 Project View 从缓存读取计数和状态，渲染中不扫描磁盘、调用 Core 或访问慢索引。
- UI 偏好可使用 IDE 持久化能力；共享工程策略写入 `ohmate.config.json5`。原始报告按技术方案输出位置保存，不把临时状态当作 Evidence。
- “检查中、不完整、失败、取消、结果失效”与 completed 分开展示；模型建议不能改变确定性门禁状态。

## 11. 目标代码与构建打包

以下是目标结构，目录随真实实现和测试创建，当前仓库不具备这些源码：

```text
adapters/deveco/
  build.gradle.kts
  src/main/kotlin/io/ohmate/
    service/OhmateProjectService.kt
    bridge/CoreBridgeClient.kt
    inspection/OhmateInspection.kt
    inspection/FindingCache.kt
    fix/SafeFixExecutor.kt
    integration/ProjectIntegrationService.kt
    ui/OhmateToolWindowFactory.kt
    settings/OhmateSettings.kt
  src/main/resources/
    META-INF/plugin.xml
    inspectionDescriptions/
  src/test/
packages/core-bridge/
packages/contracts/
tests/fixtures/
```

- Gradle 编译与测试绑定真实 DevEco 宿主 SDK；插件 ID、依赖、since/until build、Kotlin/JVM 和构建插件版本通过 M0a/M0b 核定。
- 以实际宿主 build 检查兼容，不只按 DevEco 营销版本推断；不捆绑宿主平台 JAR 或私有 PSI 实现。
- ZIP 随附 Core、Hvigor 包、源码 HAR、模板和版本/校验清单，不携带模型或 SDK。
- 包清单与工程导出结果一致；安装、卸载和无 IDE 工程恢复分别验证。
- 构建或 ZIP 结构校验只证明产物阶段通过，真实安装、编辑器行为和设备生产排除另留证据。

## 12. 实施顺序与里程碑

| 阶段 | 实施重点 | 可观察退出条件 |
| --- | --- | --- |
| M0b | 宿主注册、最小 Bridge、Inspection/Quick Fix、接入与排除 Spike | `.ets` 正反例高亮/定位、预览/Undo、取消/退出、接入撤销和无 IDE CI 有原始证据；冻结宿主、协议和预算 |
| M1 | 文本快照、输入身份、UTF-16 范围、协议和编辑计划 Contracts | Kotlin/TypeScript fixture 一致，失败/取消保留，旧版本输入不能发布结果 |
| M2 | 六模块骨架、统一 ZIP、缓存/任务 UI、接入与 Build/Commit | 一个安全修复闭环和一个单 Entry 构建隔离闭环成立，重复接入/升级/撤销不覆盖用户改动 |
| M3 | 扫描、组件文档/编译、Crash 包导入的正式链路 | 同输入 IDE/Hvigor 结果一致，组件失败项保留，Crash missing 不补造 |
| M5/M6 | 真实宿主组合回归、冷启动交付和文档对账 | 候选包可重复构建，required 检查证据齐全，新用户完成接入和结果导出 |

若 M0b 无法证明关键扩展点，不用 Tool Window 演示替代深度能力通过；按里程碑记录不支持/降级并调整实现路径。

## 13. 验证标准

| 属性 | 通过规则 | 检查位置/频率与失败响应 |
| --- | --- | --- |
| 依赖方向 | IDE 不复制规则，Core 不反向依赖 IDE；相同输入 Finding 一致 | Core/adapter/Contract fixture；每次相关变更，失败阻断 |
| 协议兼容 | Kotlin/TypeScript 同主版本往返一致，未知必需版本拒绝，非法输出不通过 | Bridge/Contracts fixture；每次契约变更 |
| 编辑响应 | UI/Inspection 等待外部分析为零，读锁不跨外部等待；p95、内存和队列满足 M0b 预算 | 宿主线程与性能记录；每次候选版，超预算阻断 |
| 结果正确性 | 未保存文本、中文/emoji/CRLF 定位正确，旧请求/配置结果不能覆盖新输入 | 文档/Inspection fixture；每次相关变更 |
| 安全修复 | 预览无副作用，版本冲突拒绝写入，执行/Undo/Redo 后正确失效和复查 | Quick Fix fixture + 真实宿主；每次修复变更 |
| 生命周期 | 关闭项目/卸载后本工具监听、任务、进程释放，迟到消息不更新 UI；取消不显示完成 | 生命周期/Bridge fixture + 宿主；每次候选版 |
| 工程接入 | 重复接入无重复项，升级/撤销保留用户冲突，包版本/校验值一致 | integration fixture；每次模板或组件变更 |
| 构建隔离 | 无 IDE CI、debug/release/变量/daemon 切换和五层生产排除成立，扫描停用仍排除 | Hvigor/HAR fixture + 设备证据；每次候选版/生产构建 |
| 宿主行为 | 最低/当前宿主安装、导航、标记、后台取消及声明的提交模式通过 | 真实宿主矩阵；每次候选版，未执行保持未验证 |

测试重点覆盖行为和故障边界，不以简单方法调用或对实现镜像的断言替代验证。结果保存输入、宿主、工具版本、命令/退出状态和原始材料，内部验证不等于官方通过。

## 14. 风险、停止条件与恢复

| 风险/触发 | 处置 | 原始证据 |
| --- | --- | --- |
| 注册存在但 `.ets` 不高亮或范围异常 | 重核宿主语言与通用 PSI 适配，缺失能力标记不支持 | S-IDE-01 宿主正反例和日志 |
| 同步分析阻塞编辑或取消不生效 | 改为快照、后台队列、有效缓存与可取消执行，不用长超时掩盖 | 线程/时延/取消记录 |
| Preview 修改真实文件或旧计划写入 | 独立纯文本变换与实际写命令，强制再次版本校验 | Quick Fix 副作用/冲突/Undo 用例 |
| 接入重复、升级覆盖用户或撤销丢改动 | 限定受管理片段，预览与原文校验，冲突项保留 | integration before/after 和接入记录 |
| Bridge 无法稳定启动或退出 | 保留错误与导航，显式重试；评估 Core 可执行产物或局部适配 | S-BRIDGE-01 进程与协议记录 |
| CI 引用本机路径、模式切换残留 Kit | 固定组件版本/相对路径，核对缓存输入与构建图，生产排除失败则阻断 | 无 IDE CI 与切换/产物/设备证据 |

## 15. 参考

- [OHMate 技术方案](./OHMate-技术方案.md)
- [OHMate 里程碑计划](./OHMate-里程碑计划.md)
- [MVP 官方基线](../产品分析/MVP官方基线/README.md)
- [IntelliJ Tool Windows](https://plugins.jetbrains.com/docs/intellij/tool-windows.html)
- [IntelliJ Services](https://plugins.jetbrains.com/docs/intellij/plugin-services.html)
- [IntelliJ Code Inspections](https://plugins.jetbrains.com/docs/intellij/code-inspections.html)
- [IntelliJ Threading Model](https://plugins.jetbrains.com/docs/intellij/threading-model.html)
- [Intention Action Preview](https://plugins.jetbrains.com/docs/intellij/code-intentions-preview.html)
- [HarmonyOS 插件上下文](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/ide-build-expanding-context)
- [HarmonyOS 构建版本说明](https://device.harmonyos.com/cn/docs/apiref/harmonyos-guides/ide-hvigor-releasenote)
