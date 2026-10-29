# OHMate HarmonyOS ArkUI 智能开发质量工具链技术方案

> 文档版本：v1.0  
> 文档状态：最终开发基线  
> 编制日期：2026-10-29  
> 对应项目版本：0.1.0  
> 官方 MVP 交付截止：2027-01-13  
> 适用范围：架构、开发、测试、交付与验收  
> IDE 实现细化：[DevEco Studio IDE 插件实现方案](./OHMate-IDE插件实现方案.md)  
> 证据声明：本文严格区分“目标设计”“已实现”“已验证”和“待验证”。内部验证不等于官方验收通过。

## 1. 决策摘要

### 1.1 决策问题

如何把官方要求的四项能力交付为可在开发、CI 和应用内调试三个阶段持续工作的工具链，同时满足单人开发、本地优先、HarmonyOS 6.0.0+ 和 2027-01-13 截止约束？

### 1.2 最终决策

MVP 以一个 DevEco Studio 插件 ZIP 作为统一安装包，随附 Quality Core、可导出的 Hvigor 插件包、Debug Kit HAR 和版本/校验清单。开发者通过 IDE 的工程接入页面启用相关能力，工具链仍在开发、构建/CI 和应用内三个阶段分别运行：

| 运行组件 | 分发与接入 | MVP 职责 |
| --- | --- | --- |
| DevEco Studio IDE 插件 | 用户安装一次，统一管理工程接入、升级和撤销 | Inspection、Intention/Quick Fix、Tool Window、Project View 标记、状态栏、后台任务、构建/提交检查、源码定位 |
| OHMate Hvigor 插件 | 随 IDE 分发，导出到工程并注册；无 IDE 的 CI 可独立运行 | 构建配置变换、扫描、组件资产验证、Debug Kit 生产排除、质量门禁和报告归档 |
| OHMate Debug Kit HAR | 随 IDE 分发，辅助接入单 Entry 的受控启动点 | 允许调试的非生产构建内提供全页面浮动入口、测试面板、环境/开关/Mock、面包屑、Crash 包与脱敏导出 |

IDE 与 Hvigor 使用同一套 Core 和版本化 Evidence；HAR 复用 Contracts，负责配置、采集和问题包导出，不在应用内携带 Node Core 或模型。统一安装不改变三个运行组件的独立构建、测试和许可边界。

应用默认保留一个 Entry 和一套业务源码，通过构建参数、条件加载、分支裁剪及 Hvigor 依赖排除分别生成 debug/release 包。所有 release 构建及显式声明的生产构建排除 Kit；双 Entry 仅作为经验证的兼容方案。同一个二进制的运行时开关只能改变显示和执行，不能移除已打包内容。

CLI 保留为 Core 的开发、评测、排障和 Hvigor 不可用时的降级入口，但不再作为 MVP 的 CI 产品形态。

### 1.3 官方 MVP 合同

1. ArkUI 性能风险静态扫描。
2. 公共组件文档与调用示例生成。
3. 应用内测试开关中心及完整 Demo。
4. 崩溃上下文抓取、复现报告与 AI 根因分析。
5. ArkUI 性能问题发现率不低于 80%。
6. Crash Top 1 根因正确率不低于 80%。
7. 故障模式知识不少于 50 条。
8. 支持 HarmonyOS 6.0.0 及以上的问题分析。
9. 交付源码、测试、设计理念、代码结构、功能说明和使用说明。

DevEco 深度集成、Hvigor 插件和 Debug Kit HAR 是本项目选择的实现形态，不表述为官方额外规定。

### 1.4 目标与非目标

**目标**

- 三个入口使用同一规则、知识、状态、schema 和证据语义。
- 静态结果可定位，运行时结果可追溯，AI 结论受输入证据约束。
- MVP 从编辑、构建到应用内调试形成可复现闭环。
- 单 Entry 的 release/生产有效构建图和产物排除 Debug Kit，关闭质量扫描不关闭生产排除。
- 两项 80% 指标使用运行前冻结的独立评测集。

**MVP 非目标**

- 不建设云端扫描服务或设备农场。
- 不提供任意全仓自动重构。
- 不实现实时 IDE 与 HAR 双向遥控；MVP 通过问题包导入导出协作。
- 不覆盖 UI 设计、一多适配、素材工作台和完整 Release Gate。
- 不替代 DevEco Studio 编辑器、预览器、断点调试器或系统 Profiler。

## 2. 架构决策记录

### 2.1 ADR-001：IDE 统一分发接入，CI 运行 Hvigor 插件

**状态**：已接受。

| 驱动力 | 说明 |
| --- | --- |
| HarmonyOS 工程一致性 | Hvigor 已是工程构建入口，质量任务可获得 product、target、module 和构建上下文 |
| CI 可移植性 | 本地和 CI 调用同一构建任务，减少独立脚本漂移 |
| 可增量执行 | 自定义任务可声明 input/output，未变化时跳过 |
| 门禁时序 | 可在明确构建阶段运行，不把耗时逻辑放入配置阶段 |
| 单人维护 | Core 仍保持独立，Hvigor 只做适配，不复制规则 |

**选择**

- 交付 TypeScript 形式的 `@ohmate/hvigor-plugin`。
- DevEco ZIP 随附插件包、Core 及版本/校验清单；工程接入页面提供启用、修改预览、升级和撤销。
- 导出的包使用工程内相对路径或固定版本依赖，CI 不引用开发者电脑上的 IDE 安装目录。
- 配置阶段允许读取必要工程配置、校验、轻量确定的内存配置变换和任务注册，不执行扫描、下载、依赖安装或模型调用。
- 耗时任务在执行阶段运行，并声明 input/output；可并行的工作使用 worker。
- CI 主入口是 Hvigor 质量任务，输出结构化 Evidence 和门禁状态。
- Debug Kit 的生产排除接入标准构建路径，不依赖用户手工运行 Gate，也不受质量扫描开关影响。

**未选择**

| 方案 | 原因 |
| --- | --- |
| Headless CLI 作为 CI 主形态 | 简单但脱离 product/target/module 构建上下文，容易形成第二套编排 |
| 常驻服务 | 增加部署、鉴权、成本和数据外发边界，不符合本地优先 |
| 仅依赖 IDE 插件 | 无法覆盖无界面 CI |

**代价与回退**

- 代价：增加工程接入、升级、撤销和组件版本管理；受 Hvigor API 与 DevEco 版本兼容约束，必须建立兼容矩阵。
- 回退：当目标宿主无法加载 Hvigor 插件时，可直接调用同一 Core 的 CLI 执行质量任务并标记降级；CLI 结果不能替代 Debug Kit 生产隔离证据。
- 重新评审触发：官方 Hvigor 插件 API 无法稳定注册任务，或目标 CI 环境不能运行支持版本。

官方依据：

- [自定义 Hvigor 插件](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/ide-hvigor-plugin)
- [自定义插件和任务优化实践](https://developer.huawei.com/consumer/cn/doc/doccenter-deveco-studio/ide-plugin-task-practice)

### 2.2 ADR-002：单 Entry 构建隔离 + Debug Kit HAR + ArkUI Overlay

**状态**：已接受。

| 驱动力 | 说明 |
| --- | --- |
| 全页面可达 | 当前应用窗口内切换页面后仍可访问调试入口 |
| 权限最小化 | 不申请系统全局悬浮窗权限 |
| 业务干扰控制 | 浮层可关闭、可拖动、可避让安全区和键盘 |
| release 隔离 | 生产有效构建图和最终产物排除 HAR |
| 接入成本 | 同一 Entry 和业务源码按构建模式切换，避免默认要求新增 Entry |
| 可复用 | HAR 提供公开初始化、注册、挂载和导出契约 |

**选择**

- 发布源码 HAR `@ohmate/debug-kit`。
- HAR 随 DevEco ZIP 分发；宿主通过工程接入页面添加受控启动点和构建配置。
- 默认单 Entry：在工具生成的 `BuildProfile.DEBUG` 条件内按需动态加载 Kit，自定义构建参数决定是否允许初始化。
- release/生产构建执行分支裁剪，并在依赖收集与编译前移除 Kit 的有效依赖和动态加载配置，排除其资源与调试配置。
- 普通业务组件不得静态导入 Kit；业务共用依赖不得随 Kit 一并删除。
- 使用当前应用窗口的 `OverlayManager` 挂载 44×44 vp 浮动入口。
- “全页面”定义为：已注册应用窗口内的所有页面；多窗口应用需对每个 WindowStage 分别挂载。
- 点击浮动入口打开应用内调试/测试面板。
- 不使用系统全局悬浮窗、闪控球或需要受控权限的窗口类型。

**未选择**

| 方案 | 原因 |
| --- | --- |
| 每个页面手工插入按钮 | 接入分散，容易遗漏，页面切换状态不统一 |
| 应用子窗口作为默认入口 | 移动设备和分屏场景下跟随能力弱于 Overlay，生命周期和焦点更复杂 |
| 系统全局悬浮窗 | 需要受控权限且设备范围受限，不符合手机 MVP |
| release 包保留 HAR、运行时隐藏 | 仍存在代码、资源、依赖和误开启风险 |

**代价与回退**

- 代价：宿主必须提供稳定根 UIContext；多窗口需要逐窗口注册；构建配置变换、裁剪表达式及增量缓存需要逐工具链验证。
- 构建兼容：目标工具链无法证明单 Entry 排除时，标记该接入方式不支持，由项目负责人选择双 Entry 隔离方案并重新完成五层验证；不得静默改为仅隐藏。
- Overlay 回退：OverlayManager 不可用时，允许调试的非生产构建可使用显式测试页面入口；该组合标记为能力降级。
- 重新评审触发：单 Entry 生产排除未通过、目标 API 或宿主架构无法稳定保持 Overlay，或无障碍/焦点问题无法修复。

官方依据：

- [OverlayManager 浮层](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides-v5/arkts-create-overlaymanager-V5)
- [HarmonyOS 依赖配置与编译行为](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-Guides/ide-hvigor-dependencies)
- [获取自定义编译参数](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/ide-hvigor-get-build-profile-para-guide)
- [插件上下文](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/ide-build-expanding-context)
- [构建版本说明：分支裁剪及依赖配置](https://device.harmonyos.com/cn/docs/apiref/harmonyos-guides/ide-hvigor-releasenote)

### 2.3 ADR-003：MVP 纳入深度 IDE 集成

**状态**：已接受。

**选择**

- MVP 提供 Tool Window、Inspection、Intention/Quick Fix、Project View 问题标记、状态栏、后台任务和构建/提交检查。
- 深度能力仅覆盖官方四项能力及其必要支撑，不在 MVP 扩展为通用代码助手。
- Quick Fix 只覆盖局部、确定、可撤销的修复；跨文件 Fix Plan 进入完整版。

**代价**

- DevEco 宿主扩展点、ArkTS PSI/位置映射和版本兼容成为 MVP 关键路径。
- Kotlin 插件与 TypeScript Core 之间需要稳定的本地桥接协议。

**回退**

- 某个宿主版本不支持特定深度扩展点时，保留 Tool Window 与源码导航并将缺失能力标记“不支持”；是否满足验收需与验收方对齐。

## 3. 范围分层

### 3.1 官方 MVP

| 能力域 | MVP 交付 |
| --- | --- |
| IDE | 统一安装包、工程接入/升级/撤销、深度 DevEco 插件及官方四能力入口 |
| CI | 随 IDE 分发、工程内独立运行的 `@ohmate/hvigor-plugin`、配置、任务、报告和样例流水线 |
| 应用内 | `@ohmate/debug-kit` HAR、单 Entry 构建隔离、全页面浮动入口、面板和 Demo |
| 扫描 | 官方三类风险优先、语义规则、独立发现率评测 |
| 组件 | 支持矩阵、自包含 HTML 文档、ArkTS 示例和真实编译 |
| 崩溃 | 面包屑、Crash 包、本地 AI、复现报告、独立 Top 1 评测 |
| 知识 | 52 条现有知识逐条复核，最终不少于 50 条有效模式 |
| 兼容 | HarmonyOS 6.0.0/API 20 起分层验证 |
| 交付 | 源码、产物、测试、文档、许可、证据索引和验收申请材料 |

### 3.2 完整版

- 跨文件 Fix Plan、Impact Graph、自动验证和恢复。
- IDE Connected、Standalone、Headless Runtime Session 实时协议。
- MCP 与策略化 CI。
- UI 设计、Design Tokens、ArkUI Diff 和真机走查。
- 一多适配矩阵、截图/节点对比和基线保护。
- 上架截图、宣传海报和多语言 Asset Pack。
- 用户工程 Release Gate。
- CAP-01 至 CAP-07 智能质量治理。

完整版不占用 MVP 指标和兼容关键路径。

## 4. 总体架构

```mermaid
flowchart LR
  IDE[DevEco Studio Plugin] --> BRIDGE[Local Core Bridge]
  BRIDGE --> CORE[OHMate Quality Core]
  IDE --> SETUP[Project Integration / Upgrade / Revert]
  BUNDLE[Bundled Hvigor / HAR / Version Manifest] --> SETUP
  SETUP --> HVIGOR[Project Hvigor Plugin]
  SETUP --> BOOTSTRAP[Single Entry Conditional Bootstrap]
  HVIGOR --> CORE
  HVIGOR --> VARIANT[Build Configuration / Dependency Transform]
  VARIANT --> APP[Debug Non-production Entry HAP]
  VARIANT --> PROD[Release / Production Entry HAP]
  PROD --> GUARD[Kit Exclusion Evidence]
  CLI[CLI / Evaluation Harness] --> CORE

  CORE --> SCAN[ArkUI Semantic Scanner]
  CORE --> DOCS[Component Documenter]
  CORE --> CRASH[Crash Analyzer]
  CORE --> MODEL[Loopback Local Model]
  CORE --> EVIDENCE[Evidence Store / Reports]
  CRASH --> KB[Versioned Fault Knowledge]

  BOOTSTRAP --> APP
  APP --> KIT[OHMate Debug Kit HAR]
  KIT --> OVERLAY[ArkUI Overlay + Test Panel]
  KIT --> PACKAGE[Crash / Context Package]
  PACKAGE --> IDE
  PACKAGE --> CLI
```

### 4.1 架构原则

1. **一套 Core**：扫描、组件、崩溃、评测和 schema 不在适配器中复制。
2. **适配器薄层**：IDE 负责宿主交互和工程接入，Hvigor 负责构建配置、生命周期和门禁，CLI 保留批处理入口；三者不复制规则。
3. **本地优先**：MVP 不依赖远端服务；模型只接受 loopback endpoint。
4. **证据优先**：规则、AI 和门禁结论必须引用可追溯输入。
5. **构建隔离**：单 Entry 的生产有效构建图和产物排除 Debug Kit；运行时开关不能替代依赖排除与裁剪证据。
6. **失败显式**：解析失败、取消、超时、不支持和缺字段进入结果，不转成通过。
7. **统一分发、独立执行**：工程接入后本地构建和 CI 不依赖 IDE 常驻或本机安装路径。

### 4.2 数据流

**开发阶段**

`编辑/保存 ArkTS → IDE Inspection → Core 增量扫描 → Finding → 源码高亮/Quick Fix → 后台验证 → Evidence`

**CI 阶段**

`工程内固定版本插件 → Hvigor 解析 product/target/module/buildMode → 构建配置与依赖变换 → OHMate task → Core → JSON/SARIF/JUnit/摘要 → Gate → CI 归档`

**应用内阶段**

`单 Entry 的非生产 debug 构建 → 受控启动点加载 HAR → 注册环境/开关/Mock → Overlay 浮动入口 → 面板操作 → 业务反馈/面包屑 → Crash 包 → IDE/CLI 分析`

**工程接入与生产构建**

`IDE 修改预览 → 导出版本化包/注册插件/添加启动接入点 → 同一 Entry 选择构建模式 → release/生产排除 Kit → 正常编译/资源合并 → 产物检查 → 签名/归档`

**崩溃阶段**

`崩溃前持久化 → APP_CRASH/外部日志 → session 关联 → 脱敏包 → 知识检索 → 本地模型 → Top 1/候选/复现报告`

### 4.3 信任边界

| 边界 | 规则 |
| --- | --- |
| IDE ↔ Core Bridge | 本机进程、固定协议、项目根限制、输入 revision 和取消 ID |
| IDE ↔ 工程接入 | 修改预览、组件版本/校验值、接入记录；撤销只处理本工具拥有且未冲突的改动 |
| Hvigor ↔ Core | 同进程库调用，配置文件视为不可信输入并校验 |
| 构建配置 ↔ Runtime Kit | 生产策略优先于用户开关；运行时不能重新启用被排除的 Kit |
| HAR ↔ 业务应用 | 仅显式注册能力；不反射读取未注册状态 |
| 导出包 ↔ 分析器 | schema 校验、大小限制、脱敏、未知关键字段拒绝 |
| Core ↔ 模型 | 仅 loopback；输入字段白名单；输出不得改变 Evidence |

### 4.4 交互方式

| 路径 | 选择 | 未选择及原因 |
| --- | --- | --- |
| IDE ↔ Core | 本机 stdio 请求/响应，支持进度事件和取消 | 不开放 HTTP 端口，减少鉴权和端口冲突 |
| IDE → 工程 | 导出随附包，预览后注册 Hvigor 与 Kit 接入点 | 不把 IDE 安装目录作为 CI 依赖路径 |
| Hvigor ↔ Core | 构建期批处理与本地库调用 | 不持续轮询文件，不启动常驻 CI 服务 |
| HAR ↔ 宿主 | 进程内注册表和状态变更 | 不反射扫描业务状态，不拦截未注册请求 |
| HAR → IDE/Core | 用户触发的版本化问题包 | MVP 不建立持续实时连接，避免会话与协议挤压指标关键路径 |
| 系统 Crash → HAR | HiAppEvent 异步事件和下次启动关联 | 不依赖致命崩溃后的同步回调 |
| Core ↔ 模型 | 单次本地请求/响应 | 不把模型放入扫描、构建或门禁关键路径 |

持续 Runtime Session、推送和实时双向配置属于完整版。MVP 不通过高频轮询模拟实时能力。

### 4.5 关键运行依赖采用条件

| 依赖 | 支持与调试 | 变更/替换路径 | 失败降级 | 退出条件 |
| --- | --- | --- | --- | --- |
| Core Bridge | IDE 日志、请求 ID、健康状态和进程退出码 | 固定协议；可替换 Core 可执行产物 | 停止当前任务，保留 Tool Window 和错误证据 | 宿主无法稳定管理本地进程 |
| Hvigor | 任务图、Build Analyzer、input/output 和 worker 日志 | 版本适配层或项目脚本式插件 | CLI 运行同一 Core 并标记降级 | 目标 CI 无法运行支持版本 |
| Debug Kit HAR | Demo、设备日志、Overlay 节点和 release guard | 公开契约 + 单 Entry 构建隔离；双 Entry 兼容方案 | Overlay 可降级到显式测试页；构建隔离失败则不支持该接入方式 | 无法证明生产排除或影响业务主流程 |
| Preferences | 沙箱文件、容量、水位、反序列化错误 | schema 版本化和迁移 | 上下文标记 missing，不阻塞应用 | 持久化开销或可靠性不满足预算 |
| 本地模型 | 模型版本、参数、资源、时延和逐例输出 | 更换许可兼容模型或知识检索策略 | 确定性能力继续；AI 验收保持未完成 | 无许可模型能达到正确率和预算 |

## 5. 有界上下文与职责

| 上下文 | 职责与检查路径 | 上游 | 下游 | 关系与转换面 |
| --- | --- | --- | --- | --- |
| Contracts | schema、状态、版本、哈希和错误码；`packages/contracts` | 无 | 全部 | Shared Kernel；生成/校验各语言类型 |
| Quality Core | 扫描、文档、崩溃、评测；Core 测试 | Contracts | IDE/Hvigor/CLI | 供应者；不感知宿主 UI |
| DevEco Adapter | IDE 生命周期、工程接入/升级/撤销、源码位置、背景任务、UI；插件测试 | Core/Contracts | 开发者/消费工程 | Anti-Corruption Layer；Kotlin ↔ Core RPC |
| Hvigor Adapter | 构建配置与依赖变换、任务图、生产排除、门禁和报告；fixture 工程 | Core/Contracts | 本地构建/CI | Anti-Corruption Layer；Hvigor target ↔ Quality Run |
| Runtime Kit | 注册配置、Overlay、面包屑和包导出；HAR Demo | Contracts | 应用/分析器 | Customer/Supplier；ArkTS 包 ↔ Crash Case |
| Knowledge & Model | 候选知识和受约束推断；独立评测 | Crash Case | Core | Conformist；不修改原始输入 |
| Evidence | 原始结果、版本和统计；验收脚本 | 全部 | 报告/门禁 | Shared Kernel；只聚合已执行事实 |

责任人：项目负责人；本地检查路径为对应模块测试、fixture、Demo 和 `docs/acceptance/` 证据索引。

## 6. 目标仓库结构

```text
ohmate-arkui-quality/
  packages/
    contracts/                 JSON Schema、TypeScript/ArkTS/Kotlin 契约
    core/                      扫描、组件、Crash、模型、评测
    cli/                       开发、评测和降级入口
    hvigor-plugin/             可发布的 Hvigor 插件
    core-bridge/               DevEco 长驻本地 Core 进程
  adapters/
    deveco/                    Kotlin 插件、统一 ZIP、工程接入与随附包清单
  runtime/
    ohmate-debug-kit/          ArkTS 源码 HAR
  demo/
    OHMateDemo/
      products/
        phone/                 单 Entry，受控启动点与 debug/release 构建变体
      features/                Demo 业务与页面，各构建变体共用
  knowledge/
    crash-patterns/            版本化故障模式
  tests/
    evaluation/                独立扫描与 Crash 冻结集
    fixtures/                  IDE、Hvigor、HAR 集成工程
  examples/
    ci/                        Hvigor CI 示例
    integration/               HAR 和插件接入示例
  docs/
    acceptance/                协议、原始结果和证据索引
    architecture.md
    usage.md
  third-party/
```

### 6.1 当前到目标的迁移

以下按既有结构记录列出迁移目标，不表示源码路径当前存在；实际工作区证据边界见第 18 节。

| 当前 | 目标 | 处理 |
| --- | --- | --- |
| `core/src` | `packages/core` + `packages/cli` | 先保持导入兼容，再分离 CLI |
| `adapters/deveco` | 原路径保留 | 增加 Bridge、Inspection、工程接入与统一分发 |
| Demo 内运行时逻辑 | `runtime/ohmate-debug-kit` | 先抽纯模型/服务，再抽 UI Overlay |
| `examples/ci` YAML + CLI | 工程内固定版本 Hvigor fixture 与 CI 示例 | CI 无 IDE 安装依赖，CLI 降级保留 |
| `tests/evaluation` | 扫描/Crash 双独立集 | 内部合成集不作为官方集 |

不一次性空建全部目录。每个目录随第一个真实消费者和测试一起创建。

Demo 默认一个 product/target 映射到 `products/phone` 的单 Entry，保留相同 bundleName、版本和业务源码，以 debug/release 构建模式切换。已有消费工程保留自己的 product/target；接入时记录生产 product 映射，不按名称猜测生产身份。

IDE 随附包导出到消费工程可复现的相对路径（示例：`tools/ohmate/`），接入记录包含组件版本、校验值和受管理的改动范围。该路径是接入示例，不要求所有用户工程重构目录。

双 Entry 兼容方案可采用 `products/phone` 与 `products/phoneDebug` 共用 Feature 的结构，互斥选择 Entry；只有经验证并显式选择兼容接入的工程使用该结构。

## 7. 共享契约

### 7.1 Quality Run

```text
schemaVersion
runId
taskType
producer
projectId
scope
inputHash
environment
status
startedAt
finishedAt
findings[]
evidence[]
missing[]
errors[]
```

状态固定为：

`queued / running / completed / incomplete / failed / cancelled`

### 7.2 Finding

```text
id
ruleId
category
severity
confidence
file
range
message
evidence
applicableVersions
suggestion
fixCapability
status
```

`fixCapability` 只允许：

- `none`
- `manual`
- `safe-local`
- `planned-cross-file`

MVP IDE 只自动执行 `safe-local`。

### 7.3 Evidence

```text
id
source
sourceVersion
inputHash
contentHash
createdAt
environment
artifactPath
result
missing[]
```

哈希只用于完整性和失效判断，不宣称防伪。输入、规则、知识、模型、SDK、构建或设备变化后，相关 Evidence 失效。

### 7.4 Crash Case

```text
appIdentity
buildIdentity
system
sessionId
contextStatus
error
stack
externalLogPath
breadcrumbs[]
configuration
missing[]
redaction
```

上下文包不包含密钥、身份数据、请求正文或任意业务对象快照。

### 7.5 兼容策略

- schema 使用语义版本。
- 新增可选字段保持向后兼容。
- 删除、改义或新增必填字段提升主版本。
- 不理解高版本关键字段时拒绝相应操作；不得静默丢失后继续判定通过。

## 8. DevEco Studio IDE 插件

本节定义总体边界，模块、协议、缓存、修复与工程接入的实现细化见 [IDE 插件实现方案](./OHMate-IDE插件实现方案.md)。

### 8.1 技术边界

- Kotlin + IntelliJ Platform 原生 UI 插件，MVP 优先 Swing/宿主组件；JCEF 仅在明确需要时引入展示层。
- 原生界面、项目级服务、Core Bridge、编辑器集成、安全修复、工程接入六模块分工，规则逻辑保留在 Core。
- 通过项目级长驻 Core Bridge 调用 TypeScript Core。
- Bridge 使用结构化本地 stdio/RPC，不开放网络端口。
- 每个请求携带项目根、文件 revision、任务 ID 和取消 ID。
- 插件不实现第二套规则或知识库。
- 每个项目懒启动 Bridge，项目关闭/插件卸载释放本工具任务、监听和进程。

### 8.2 MVP 功能

| 入口 | MVP 行为 |
| --- | --- |
| Tool Window | 扫描、组件、崩溃、任务历史、Evidence 和 Kit 包导入 |
| 工程接入 | 启用工程质量检查、接入 Debug Kit、修改预览、版本状态、升级和撤销 |
| Inspection | 编辑/保存时增量执行官方范围规则并高亮源码 |
| Intention/Quick Fix | 展示解释、修复预览和安全局部修复 |
| Project View | 文件/模块 Finding 计数和阻断标记 |
| Status Bar | Core、模型、当前任务、Kit 包和门禁状态 |
| Build Check | 手动或配置触发当前范围检查 |
| Commit Check | 默认提示；团队显式配置后才能阻断 |
| Background Task | 进度、取消、日志、失败和重试 |

### 8.3 实时检查约束

- 输入变化后旧结果按 revision 失效。
- 未完成解析不得显示“无问题”。
- UI 线程只做调度和展示，扫描在后台。
- 使用编辑器原始文本快照覆盖未保存修改；请求/结果绑定 revision、内容 hash、配置和规则版本。
- Inspection 只消费匹配当前输入的缓存，不同步等待 Core；外部等待不持有 PSI/Document 读锁。
- 返回时校验项目、文件和输入身份，丢弃迟到/过期结果，只刷新受影响文件；空缓存不视为完整扫描通过。
- 文件级 Inspection 使用增量缓存；工程级任务独立运行。UTF-16 范围、中文/emoji/CRLF 和越界处理通过 fixture 后冻结。
- Core Bridge 崩溃时自动停止当前任务并保留错误，不循环拉起。

### 8.4 Quick Fix 约束

MVP 至少为一条确定规则提供完整闭环：

`Finding → 解释 → Diff 预览 → 写入 → 撤销 → 最小检查`

预览在文本/非物理文件副本上计算，不写真实文件或启动进程；执行时再次核对输入和原文，通过原生写命令应用局部编辑，使用 IDE Undo/Redo，并在修改或撤销后使结果失效和后台复查。

禁止在 MVP 自动执行：

- 跨文件公共 API 修改；
- 依赖升级；
- 页面结构重写；
- 状态管理整体迁移；
- 删除源码或资源。

### 8.5 IDE 验收

1. 真实 DevEco Studio 安装和卸载插件。
2. 打开 HarmonyOS 工程后识别根、module、product、target 和 SDK。
3. Inspection 命中正例且不误报配套反例。
4. Finding 可跳转到正确文件和范围。
5. Quick Fix 可预览、执行、撤销并重跑。
6. 工程任务可取消，取消不显示完成。
7. Bridge 退出、模型缺失和源码变化均有明确降级。
8. Build/Commit 检查不会静默修改源码。
9. 一次安装后可预览并接入随附 Hvigor/HAR；重复接入不重复注册，升级和撤销保留用户改动。
10. 停用扫描后生产排除仍生效；完整移除接入点、Kit 和相关构建配置后才能卸载工程内插件。
11. 未保存快照、中文/emoji/CRLF、旧请求淘汰、预览无副作用、版本冲突、Undo/Redo 和项目关闭释放通过。

### 8.6 统一分发与工程接入

- ZIP 随附 Core、Hvigor 插件包、源码 HAR、接入模板及版本/校验清单，不随包分发模型或 SDK。
- “启用工程质量检查”和“接入应用内 Debug Kit”是独立选项；新增依赖、构建注册和启动接入点先展示 Diff，再执行接入。
- IDE 识别真实工程根、模块、product/target、构建模式与工具链，使用当前支持的依赖和插件注册机制，不创建占位工程文件。
- 导出的包和注册配置在新环境可按文档恢复；CI 不读取 IDE 安装目录，不要求 IDE 运行。
- 接入记录追踪组件版本、校验值、文件和修改范围；升级只更新受管理内容，发生用户编辑冲突时保留原文并展示差异。
- 停用质量检查仅改变质量任务策略；仍被声明为 required 的检查未执行时，Gate 不得显示通过。Kit 生产排除独立生效。
- 撤销/卸载先检查受管理改动是否仍匹配，移除 Kit 接入点与依赖后再撤销插件注册；冲突项不覆盖。

## 9. OHMate Hvigor 插件

### 9.1 交付形态

- TypeScript 项目形式的可复用插件包。
- 插件与 Core 使用明确的版本范围。
- 包随 DevEco ZIP 分发，IDE 辅助导出到消费工程并在项目或模块 `hvigorfile.ts` 注册插件。
- 同时保留源码、独立包和手动接入说明，供 CI/无 IDE 场景使用；工程依赖使用相对路径或固定版本，不能指向本机 IDE 目录。
- 插件读取根级 `ohmate.config.json5`。

### 9.2 任务模型

每个目标注册以下逻辑任务，最终名字在 M0b 按目标 Hvigor 版本冻结：

| 任务 | 输入 | 输出 | 默认门禁 |
| --- | --- | --- | --- |
| `<target>@OhmateScan` | ArkTS 源码、规则和目标版本 | Quality Run、JSON、SARIF | 执行错误/不完整失败；Finding 按策略 |
| `<target>@OhmateDocs` | 公共组件源码和支持矩阵 | HTML 文档、ArkTS 示例、JSON 清单 | 缺失或生成失败 |
| `<target>@OhmateVerifyExamples` | 生成示例和宿主 | JUnit/JSON、构建日志 | 任一声明项未验证或编译失败 |
| `<target>@OhmateReleaseGuard` | 构建身份、排除后的有效依赖图和产物 | Kit 排除 Evidence | 配置冲突、未证明排除或发现残留 |
| `<target>@OhmateGate` | 上述任务结果 | 汇总报告和最终状态 | 任一 required 检查失败 |

聚合任务不得隐式连接设备或调用远端模型。

生产排除是标准构建路径的必要步骤：依赖排除与分支裁剪配置先于收集/编译，构建图与产物检查在相应输出可用时执行并阻断不合格构建；不能只挂在手动 Gate 上。具体任务依赖和生命周期位置在 M0b 冻结。

### 9.3 配置

```json5
{
  schemaVersion: "1.0",
  qualityChecks: {
    enabled: true
  },
  debugKit: {
    enabled: false,
    productionProducts: []
  },
  scope: {
    include: ["**/*.ets"],
    exclude: ["**/build/**", "**/oh_modules/**"]
  },
  rules: {
    profile: "mvp",
    severityThreshold: "high"
  },
  components: {
    roots: ["components", "utils"],
    supportMatrix: "ohmate-components.json"
  },
  gate: {
    required: ["scan", "docs", "examples", "releaseGuard"],
    failOnIncomplete: true
  },
  reports: {
    directory: "build/ohmate",
    formats: ["json", "sarif", "junit", "markdown"]
  }
}
```

以上为目标配置示例，新增接入字段随 M1 Contracts 冻结，不代表当前已实现 schema。`qualityChecks.enabled` 控制质量任务；`debugKit.enabled` 表示工程允许接入 Kit，默认关闭；`productionProducts` 记录已有工程明确的生产 product，单 product Demo 可为空，但 release 始终排除 Kit。

构建环境变量 `OHMATE_DEBUG_KIT` 接受 `auto/on/off`，缺省为 `auto`。非生产 debug 构建中，`auto` 使用项目设置，`on/off` 显式覆盖；未完成 Kit 接入时请求 `on` 报配置错误。release/生产构建的有效值始终为 false，显式请求 `on` 报冲突并阻断。最终布尔值生成到 `BuildProfile.OHMATE_DEBUG_KIT`，来源与构建身份写入 Evidence。

具体字段由 Contracts schema 校验。未知字段给出警告；未知必需版本拒绝执行。环境变量与生产映射参与输入身份和增量缓存，不沿用上一构建的值。

### 9.4 生命周期与性能

- 配置阶段仅执行必要工程配置读取、校验、轻量确定的内存配置变换和任务注册，不执行扫描、依赖安装、网络、下载、模型请求或大规模源码生成。
- 通过当前工具链支持的插件上下文 API 修改当次有效配置，不在每次构建中覆写受版本控制的源码、依赖清单或锁文件。
- 依赖与动态加载配置变换必须在相应依赖收集/任务图形成前生效；支持版本和回调时序在 M0b 验证后冻结。
- 任务声明源码、配置、规则、schema、组件版本、product/target/buildMode、生产映射与规范化环境变量为输入身份，报告目录为 output。
- 未变化时任务应显示为 up-to-date。
- 文件扫描可提交 worker；报告聚合在任务结束时串行完成。
- 任务取消或 worker 失败时结果为 `cancelled` 或 `failed`。
- CI 保存配置、工具版本、原始报告和退出状态。

### 9.5 报告语义

| 格式 | 用途 |
| --- | --- |
| JSON | 权威机器结果和 Evidence |
| SARIF | 代码问题平台或 CI 注释 |
| JUnit XML | 示例、规则和门禁用例结果 |
| HTML | 自包含组件文档与阅读预览，不作为机器门禁输入 |
| Markdown | 人工摘要，不作为机器门禁输入 |

### 9.6 Hvigor 验收

1. 在 API 20 与 API 26 fixture 工程加载插件。
2. 本地和 CI 执行同一聚合任务。
3. 无改动二次执行命中增量跳过。
4. 正例工程门禁失败，修复后通过。
5. 解析失败、配置错误和任务取消不显示通过。
6. 正常 Kit 接入在 release 构建中被排除；故意绕过排除留下依赖/代码/资源或强行启用 Kit 时守卫失败。
7. 报告可由原始输入复算。
8. 从无 IDE 的新环境恢复工程内固定版本包并构建；关闭质量检查后生产排除仍执行。
9. debug → release → debug 切换、环境变量变化和 daemon 复用均无依赖/资源/结果缓存串用。

## 10. OHMate Debug Kit HAR

### 10.1 工程形态

HAR 包名：`@ohmate/debug-kit`。

推荐消费工程分层：

```text
products/phone/          单 Entry HAP，包含受控启动接入点
features/*               各构建变体共用的业务 HAR，不静态导入 Kit
common/                  公共能力，不反向依赖 Kit
tools/ohmate/            IDE 导出的版本化工具包与接入记录（示例路径）
```

默认同一个 Entry、同一套业务源码分别生成 debug/release HAP，保留用户工程已有分层与 product/target。IDE 辅助注册 Hvigor、添加单一受控启动接入点和 Kit 依赖；release/生产构建从有效依赖图中排除 Kit。

不使用 `devDependencies` 承载运行时 HAR。官方构建文档说明除辅助类型声明外，不建议把运行依赖配置在 `devDependencies`。

不支持单 Entry 隔离的工具链可显式选择双 Entry 兼容方案：生产 Entry 不引用 Kit，debug Entry 接入 Kit，两者共用 Feature、按 product 互斥构建。兼容选择和五层验证分别记录，不把单 Entry 未验证写成通过。

#### 10.1.1 构建参数与运行时开关

| 参数/开关 | 生效阶段 | 职责 |
| --- | --- | --- |
| `qualityChecks.enabled` | 构建配置 | 控制质量任务策略，不关闭 Kit 生产排除 |
| `debugKit.enabled` | 工程接入/构建配置 | 允许该工程接入 Kit，不是应用内显示开关 |
| `OHMATE_DEBUG_KIT=auto/on/off` | 构建环境 | 按第 9.3 节覆盖允许初始化的请求，不能绕过生产策略 |
| `BuildProfile.DEBUG` | 工具生成的构建参数 | 判断实际可调试状态，作为受控加载的外层条件 |
| `BuildProfile.OHMATE_DEBUG_KIT` | 工具生成的布尔参数 | 记录当次构建是否允许初始化 Kit |
| 宿主 `enabled` | 非生产 debug 包运行时 | 控制浮动入口及关闭态工作，不改变包内容 |

release/生产构建必须不可调试、Kit 有效值为 false；生产 product 被误用为 debug 或显式要求启用 Kit 时，配置检查阻断。MVP 所有 release 包均排除 Kit，包括用于联调的 release 包；需要 Kit 的测试使用允许调试的非生产 debug 构建。

#### 10.1.2 条件加载与构建排除

1. 在 Entry 的受控启动点使用 `BuildProfile.DEBUG` 外层条件，自定义构建布尔值控制是否初始化；Kit 通过变量动态 import 按需加载，不在公共业务模块中静态导入或 re-export。
2. 接入点使用宿主本地契约描述注册能力，不让生产业务类型依赖 Kit 实现。具体 ArkTS 表达式、导入形式和生命周期在 fixture 编译后冻结。
3. debug 接入配置声明 Kit 依赖及 `arkOptions.runtimeOnly.packages`；runtimeOnly 是动态加载配置，不是排除机制。
4. release/生产配置启用 `arkOptions.branchElimination`，按支持版本使用 `getBuildProfileOpt/setBuildProfileOpt`、`getDependenciesOpt/setDependenciesOpt` 或官方按构建模式配置依赖的机制，在依赖收集前排除 Kit 并移除其动态加载配置。
5. 排除 Kit 及仅为 Kit 服务的传递依赖，保留业务共用依赖；资源和配置优先随依赖排除。目标版本支持时可补充源码 HAR 动态编译排除、HAR 资源过滤和调试专属配置过滤，不能用单项过滤代替完整验证。
6. 产物沿正常编译、资源合并和签名流程生成；不在已生成的 HAP 中直接删除文件或篡改字节码。

官方资料已确认 BuildProfile、分支裁剪和插件上下文机制；本机 `hvigor-ohos-plugin 6.26.4` 的类型与 schema 包含相应能力。该证据只证明机制和配置入口存在，不证明 OHMate 已完成排除；最低/当前工具链、API 20/26、源码 HAR 和增量切换由 M0b Spike 验证。未经验证不升级 SDK 或强行套用新版本能力。

### 10.2 公共契约

目标 API 采用以下职责，不在本文冻结未经 SDK 核对的具体签名：

| 契约 | 职责 |
| --- | --- |
| initialize | 初始化上下文、存储、脱敏和 Crash 会话 |
| registerEnvironment | 注册允许切换的测试环境 |
| registerFlag | 注册类型化开关、默认值和生效策略 |
| registerMockAdapter | 注册业务请求边界和 Mock 能力 |
| attachOverlay | 为一个 UIContext/WindowStage 挂载浮动入口 |
| detachOverlay | 页面窗口销毁时移除节点和监听 |
| recordBreadcrumb | 写入脱敏业务步骤 |
| exportIssuePackage | 生成 schema 化问题包 |
| restoreDefaults | 清除测试覆盖并恢复宿主默认值 |

实现前通过 ArkTS API 检索和编译 fixture 冻结实际类型签名。

### 10.3 全局浮动入口

- 允许调试的非生产构建已初始化 Kit，且宿主配置 `enabled=true` 后，在已注册应用窗口的页面上显示入口。
- 使用 `OverlayManager`，显示范围在当前窗口安全区。
- 入口默认 44×44 vp，可贴边拖动，避让系统栏和键盘。
- Overlay 容器使用透明命中策略，除按钮外不阻塞业务触摸。
- 支持读屏标签、键盘焦点和大字体。
- 页面切换保留显示状态；窗口销毁时移除 ComponentContent。
- 多窗口逐窗口挂载，不把一个窗口的 UIContext 复用于其它窗口。

### 10.4 面板信息架构

| 页签 | 内容 |
| --- | --- |
| 概览 | 应用、系统、构建、Kit 版本、当前环境和存储状态 |
| 配置 | 环境、功能开关、有效值、来源和恢复默认 |
| Mock | 已注册场景、成功/错误/超时、命中记录 |
| 上下文 | 页面、生命周期、用户步骤、请求摘要和丢弃数 |
| 问题 | 最新 Crash 包、缺失项、脱敏预览和导出 |

MVP 不在应用内执行 AI 根因分析。

### 10.5 环境、开关和 Mock

- 未注册项不可见、不可写。
- 优先级：临时测试覆盖 > 当前环境 > 构建默认值。
- MVP 支持 `hot` 生效；`restart` 和 `next-launch` 进入完整版。
- Mock 只通过应用显式注册的请求适配器工作，不承诺透明拦截全部网络库。
- MVP 动作：固定成功响应、错误和超时。
- 请求发起时冻结配置快照；后续配置变化使旧结果标记 stale。
- 切换失败保留旧有效值。

### 10.6 崩溃上下文

1. 启动时创建非敏感 session ID。
2. 页面、生命周期、配置、Mock 和请求摘要写入限量环形日志。
3. 当前和上一 session 限量持久化到 Preferences。
4. 通过 HiAppEvent `APP_CRASH` 或外部日志关联故障。
5. 异步事件到达后生成 Crash Case；失败时输出已有内容和 `missing`。
6. Native Crash 外部日志只有路径时，IDE/CLI 合并原始堆栈。

既有记录包含 12 条面包屑、Preferences 和 session 关联基础，当前工作区证据待复核；HAR 抽取和真实 Crash 仍需完成。

### 10.7 release 五层排除

| 层 | 通过条件 |
| --- | --- |
| 依赖 | 当次生产有效构建图无 Kit 及其调试专属传递依赖；业务共用依赖保留 |
| 源码与资源 | 裁剪后的参与编译代码与合并资源无 Kit 加载分支、面板路由、调试资源和文案 |
| 产物 | HAP/HSP 字节码与资源无 Kit 模块、调试协议/schema、端口和调试资源残留 |
| 行为 | 启动后无 Kit 入口、监听、Preferences 和采集任务，不影响业务自身同类能力 |
| 体积 | 与无 Kit 同配置基线无异常增量 |

工作区可以保留受控 debug 接入源码和已安装的 Kit 包；生产检查针对有效构建图、裁剪结果和最终产物，不把整个仓库中出现 Kit 名称直接判为残留。无副作用的宿主接入占位或构建标记可存在，但不得保留可执行调试能力，其增量纳入体积对照。

任一层失败或未取得必需证据即 release guard 失败。编译成功和简单字符串扫描不能替代字节码、资源及运行行为验证；设备行为证据按构建身份关联，无法自动执行的检查保持未验证。

### 10.8 HAR 验收

1. 单 Entry 的非生产 debug 构建启用 Kit 后，所有注册页面可见浮动入口。
2. 关闭开关后移除浮层并停止非必要工作。
3. 环境、开关、三类 Mock、旧快照、恢复默认和失败保留旧值通过。
4. 页面切换、前后台、旋转、键盘和窗口销毁无残留。
5. 至少一个真实 Crash 自动关联上下文。
6. 导出包通过 schema 和脱敏检查。
7. 生产产品五层排除通过。
8. 同一 Entry 在 debug/release 间切换和增量/daemon 复用无残留；CI 无 IDE 环境完成相同排除。
9. 构建变量不能强行启用生产 Kit，静态导入绕过受控接入时阻断；关闭质量扫描后排除仍生效。

## 11. 四项官方能力实现

### 11.1 ArkUI 语义扫描

扫描流水线：

`文件发现 → 解析 → 结构/符号模型 → 规则执行 → 去重 → Finding → 报告`

MVP 优先规则域：

| 域 | 必须覆盖 |
| --- | --- |
| 组件嵌套 | 结构深度、复杂 build 和嵌套边界 |
| 状态更新粒度 | 实际依赖范围、对象整体替换和无效更新 |
| 通用属性支持 | 目标组件、API 版本和属性支持条件 |

每条规则必须有：

`ID、依据、适用版本、触发条件、排除条件、正例、反例、位置、建议、修复能力`

当前 12 条源文本规则是迁移输入，不直接视为语义扫描已完成。

### 11.2 组件文档与示例

- 运行前冻结支持矩阵。
- MVP 支持 `export struct`、`@Param`、`@Event`、Builder/插槽、导出函数和公开类方法。
- 文档包含用途、导入、参数、默认值、事件、插槽、版本条件和示例。
- 默认产物为可离线阅读的自包含 HTML；IDE 预览、CI 归档和下载共用同一内容。代码块、目录和契约表格统一呈现，动态文本转义，原始 Markdown 不作为可执行 HTML 注入。HTML 生成成功与真实示例编译通过分别记录，JSON 清单仍为机器权威。
- 示例使用真实相对导入路径。
- 声明支持项全部进入清单，失败项不得移除。
- Hvigor 负责示例编译和 JUnit 结果，IDE 展示状态。

### 11.3 应用内测试中心

由 Debug Kit HAR 提供，Demo 证明：

- 至少两套测试环境；
- 类型化开关；
- 成功、错误和超时 Mock；
- 请求快照和 stale 状态；
- 恢复默认；
- 无 IDE 连接时独立运行；
- 同一 Entry 的 release/生产构建完全排除，双 Entry 仅用于明确记录的兼容组合。

### 11.4 Crash 与 AI 根因

Core 输入：

- Crash Case；
- 原始 faultlog/堆栈；
- 系统、应用和构建身份；
- 版本化知识库；
- 可选本地模型配置。

输出分层：

| 层 | 内容 |
| --- | --- |
| 事实 | 错误类型、堆栈、源码位置、时间线和 missing |
| 知识 | 匹配模式、必要证据、反例和历史修复 |
| AI | Top 1、备选根因、置信度和证据引用 |
| 建议 | 最小修复、验证步骤、风险和回滚 |

模型缺少必要证据时必须拒答，不得为提高指标猜造根因。

## 12. 本地模型与知识库

### 12.1 模型

- MVP 只接受 loopback OpenAI-compatible endpoint。
- 不内置密钥。
- 模型许可、版本、量化、参数和最低资源写入评测记录。
- 模型输出必须通过 schema 和证据引用校验。
- 模型不可修改原始 Finding、Crash Case 或评测真值。

### 12.2 知识

每条模式至少包含：

`patternId、名称、适用版本、触发信号、必要证据、排除条件、根因、修复、验证、来源`

现有 52 条需逐条进行：

1. 独立机制去重。
2. 来源和版本核对。
3. 触发证据与反例补齐。
4. 修复和验证可执行性复核。
5. JS/ArkTS 与 Native 支持范围标记。

## 13. 安全、隐私与供应链

| 维度 | MVP 规则 |
| --- | --- |
| 数据位置 | Core、Hvigor、IDE、HAR 和模型默认本机执行 |
| 网络 | 确定性能力不联网；模型仅 loopback |
| 源码写入 | 仅经 Diff 预览的 IDE 工程接入/升级/撤销及 `safe-local` Quick Fix，受管理范围可追溯 |
| 凭据 | 不进入配置、日志、报告、模型输入和导出包 |
| 运行时 | HAR 只读取显式注册配置和脱敏摘要 |
| 导入包 | schema、大小、路径、哈希和内容校验；不执行脚本 |
| 构建插件 | 仅变换当次有效构建配置，不下载代码、不运行未知命令、不修改签名材料或发布操作 |
| 第三方 | 保存版本、来源、许可证和校验信息 |
| 生产 | release guard 验证无 Kit 残留 |

## 14. 兼容矩阵

| 层 | 最低基线 | MVP 验证 |
| --- | --- | --- |
| HarmonyOS | 6.0.0 / API 20 | API 20 与当前 API 26 分层运行 |
| DevEco Studio | M0b 冻结一个最低版本和一个当前版本 | 安装、Inspection、Quick Fix、任务、取消和导航 |
| Hvigor | 与上述 DevEco 配套版本 | 插件加载、任务图、增量、worker 和 CI |
| Node.js | Core 当前为 22+ | macOS 本地和 CI |
| 设备 | Phone | 模拟器 + 至少一台授权真机或验收认可设备 |
| 工程 | APP、源码组件、ArkTS | HAR/HSP/Native 按能力声明 |
| Crash | JS/ArkTS；可行的 Native | 日志来源与符号条件分别记录 |

开发 API 26 构建通过不代表 API 20 运行已经证明。未执行组合保持“未验证”。

构建矩阵额外覆盖单 Entry 的 debug/release、Kit 接入/未接入、构建变量覆盖、生产映射、增量/daemon 切换，以及显式选择的双 Entry 兼容组合。构建工具版本与应用 API 基线分开记录，不能用新工具字段存在推断旧工具支持或要求用户自动升级。

## 15. 测试与评测

### 15.1 测试层次

| 层 | 内容 |
| --- | --- |
| Unit | 规则、文档、schema、知识检索、脱敏、评测统计 |
| Contract | Kotlin/TypeScript/ArkTS 对同一 fixture 读写一致 |
| Integration | IDE Bridge、工程接入/升级/撤销、Hvigor fixture、单 Entry HAR 宿主、Crash 包导入 |
| Host | 真实 DevEco Studio 与 Hvigor 生命周期 |
| Device | Overlay、面板、Mock、Preferences、APP_CRASH 和 release |
| Evaluation | 独立扫描集和独立 Crash 集 |

### 15.2 ArkUI 发现率

```text
发现率 = 正确发现的真值问题实例数 / 运行前冻结集中的全部真值问题实例数
```

- 开发集与独立验收集分开。
- 按“规则 + 位置 + 问题实例”去重。
- 解析失败和不支持语法保留在统计中。
- 同时报误报、漏报和每类风险结果。
- 主指标达到 80%。

### 15.3 Crash Top 1

```text
Top 1 正确率 = Top 1 与冻结真值一致的案例数 / 运行前冻结的全部案例数
```

- 拒答、超时、失败和错误 Top 1 不从分母移除。
- 另报回答覆盖率、已回答正确率和拒答率。
- 主指标达到 80%。
- 内部合成 10 例不能作为官方独立集。

### 15.4 文档、Demo 与兼容

- 声明支持范围内的文档和示例全部生成并编译。
- Debug Kit Demo 的成功、错误、超时、恢复和生产隔离均有原始证据。
- API 20、API 26、IDE、Hvigor、HAR 和 Crash 支持分别记录，不合并成一个“兼容”结论。

## 16. 架构适应度函数

| 属性 | 规则/阈值 | 来源 | 频率 | 失败响应 | 检查路径 |
| --- | --- | --- | --- | --- | --- |
| 单一规则源 | IDE/Hvigor/CLI 对同 fixture 的 Finding ID、位置和状态完全一致 | Contract fixture | 每次合并 | 阻断 | `tests/contracts` |
| 分发可复现 | ZIP 清单、工程导出包版本/校验值一致，无 IDE 的 CI 可恢复并执行 | 工程接入 fixture | 每次候选版 | 阻断 | integration / CI fixture |
| 依赖方向 | adapters/runtime 不被 Core 反向依赖 | 依赖图 | 每次合并 | 阻断 | Core 构建检查 |
| schema 兼容 | 同主版本往返不丢必需字段 | Contract tests | 每次合并 | 阻断 | `packages/contracts` |
| IDE 响应 | UI 线程不执行扫描；文件扫描预算由 M0b 冻结 | IDE telemetry | 每次候选版 | 阻断候选版 | IDE host test |
| Hvigor 配置阶段 | 仅必要配置读取、校验、轻量内存变换和注册；无扫描/安装/网络/模型；无改动任务可 up-to-date | Build Analyzer | 每次候选版 | 阻断 | Hvigor fixture |
| HAR 关闭态 | 无 Overlay 节点、无采样定时器、无持续写盘 | Device evidence | 每次候选版 | 阻断 | Demo debug product |
| release 隔离 | 五层排除全部通过 | Hvigor guard + 产物 | 每次 release | 阻断 | production fixture |
| 构建切换 | debug/release、变量和 daemon 切换不串用依赖、资源或 Evidence；扫描停用不关闭排除 | 切换 fixture | 每次候选版 | 阻断 | Hvigor / HAR fixture |
| 指标完整性 | 失败/拒答/超时保留在分母 | 原始评测结果 | 每次规则/模型变更 | 阻断指标声明 | evaluation scripts |
| Evidence 失效 | 输入或版本变化后旧 Evidence 不可判定通过 | Contract tests | 每次合并 | 阻断 | Evidence tests |

M0b 必须冻结具体性能预算，包括 IDE 文件级 p95、工程扫描时间与峰值内存、Hvigor 增量开销、HAR 空闲/开启开销、队列和磁盘上限。在预算冻结前不得宣称性能验收通过。

## 17. 风险登记

| 风险 | 概率 | 影响 | 缓解 | 证据/决策记录 |
| --- | --- | --- | --- | --- |
| DevEco 深度扩展点不稳定 | 中 | 高 | 首周验证 Inspection、Intention、提交检查和 PSI；逐版本矩阵 | M0b host spike |
| Kotlin ↔ Core Bridge 延迟或崩溃 | 中 | 高 | 长驻进程、revision、取消、健康检查和单次重启上限 | Bridge contract |
| Hvigor API 版本漂移 | 中 | 高 | 冻结最低/当前版本，任务适配层和 CLI 降级 | ADR-001 |
| Hvigor 任务拖慢构建 | 中 | 中 | 配置阶段仅轻量变换和注册；input/output、worker 和 Build Analyzer | Hvigor performance |
| HAR 无法构建隔离 | 中 | 高 | 单 Entry 条件加载、裁剪和依赖排除；失败组合显式选择双 Entry 兼容方案并验证五层 | ADR-002 |
| 接入与缓存漂移 | 中 | 高 | 包版本/校验清单、受管理改动、无 IDE CI、构建变量与模式切换回归 | M0b / M2 integration fixture |
| Overlay 影响业务触摸/焦点 | 中 | 高 | 透明命中、44vp、无障碍、窗口生命周期和设备测试 | HAR UI tests |
| API 20 能力不足 | 中 | 高 | API/SysCap 分层、降级入口、与验收方对齐 | Compatibility matrix |
| 语义解析无法达到 80% | 中 | 高 | 官方三类优先、人工真值、反例和分类缺口 | Scan evaluation |
| 本地模型无法达到 80% | 中 | 高 | 知识约束、证据格式、模型比较和早期基线 | Crash evaluation |
| 52 条知识质量不足 | 中 | 高 | 独立性、来源、版本、反例和验证逐条复核 | Knowledge review |
| 单人容量不足 | 高 | 高 | 冻结完整版；每周以退出条件裁剪非官方增强 | Milestone review |
| 文档与实现漂移 | 中 | 中 | 两份开发权威文档、证据索引和候选版自检 | M4/M5 checklist |

## 18. 当前实现基线

截至 2026-10-29，以下为既有基线记录。当前工作区未提供对应源码、产物和原始测试结果，需重新定位并复核；统一分发、工程接入与单 Entry 排除均为待实现/待验证目标。

| 域 | 既有记录（待复核） | 与最终方案的差距 |
| --- | --- | --- |
| Core | 12 条源文本规则、文档生成、Crash 匹配、评测、CLI；Node 17/17 | 语义扫描、Contracts 拆分、独立评测 |
| DevEco | 三任务 Tool Window、ZIP 构建和结构验证 | 统一 ZIP、工程接入/升级/撤销、Bridge、Inspection、Quick Fix、标记、状态栏、提交/构建检查、真实宿主 |
| CI | CLI 和 YAML | 工程内正式 Hvigor 插件、配置变换、任务、报告、增量和无 IDE CI |
| Demo | 两环境、开关、三类 Mock、请求快照、8/8 Local Test、Debug HAP | HAR 抽取、Overlay、单 Entry 构建隔离与缓存切换、设备与 release |
| Crash Runtime | 12 条面包屑、Preferences、HiAppEvent session | HAR 化、真实 APP_CRASH、Native 日志 |
| Knowledge/AI | 52 条唯一模式、loopback 模型适配器、内部合成集 10/10 | 逐条复核、主链路和独立集 |
| 兼容 | compatible API 20、API 26 构建 | API 20 运行、宿主和设备矩阵 |

## 19. 完整版演进

### Full Core

- 跨文件 Fix Plan、Impact Graph、验证编排和恢复。
- IDE/HAR 实时 Runtime Session、能力协商和一次性令牌。
- MCP 与扩展 CI 策略。

### Product Workbench

- Design Project、Design Tokens、ArkUI Diff。
- Adaptation Profile/Matrix 和真机基线。
- Asset Pack 和策略化 Release Gate。

### Governance

- CAP-01 变更影响与回归守护。
- CAP-02 测试质量智能。
- CAP-03 隐私权限链审计。
- CAP-04 构建与包体质量。
- CAP-05 依赖、API 与开源治理。
- CAP-06 无障碍与本地化质量。
- CAP-07 资源生命周期、功耗与后台质量。

## 20. 正式交付物

1. DevEco Studio 插件源码和统一 ZIP，随附 Core、Hvigor 插件包、Debug Kit HAR、接入模板及版本/校验清单。
2. `@ohmate/hvigor-plugin` 源码、可独立消费的包、配置 schema、工程接入/升级/撤销说明和无 IDE 的 CI 示例。
3. `@ohmate/debug-kit` HAR、单 Entry 接入示例、Demo、debug/release 切换与生产排除证据；兼容组合另附双 Entry 说明。
4. Quality Core、CLI 降级入口和 Contracts。
5. 规则包、支持矩阵和 50+ 有效故障模式。
6. 独立扫描/Crash 评测集、原始结果和统计脚本。
7. API 20 起的 IDE、Hvigor、HAR、Crash 分层兼容矩阵。
8. 性能、稳定性、隐私、第三方和模型许可记录。
9. 设计理念、代码结构、功能说明、使用说明和 FAQ。
10. 最终源码标签、产物校验值、验收报告和证据索引。

## 21. 参考

- [OHMate 里程碑计划](./OHMate-里程碑计划.md)
- [OHMate IDE 插件实现方案](./OHMate-IDE插件实现方案.md)
- [鸿蒙生态开源共建课题详情及交付要求](https://atomgit.com/harmony-connect/topic-details-and-delivery)
- [鸿蒙插件开源共建活动](https://atomgit.com/org/harmony-connect/discussions/1)
- [自定义 Hvigor 插件](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/ide-hvigor-plugin)
- [自定义插件和任务优化实践](https://developer.huawei.com/consumer/cn/doc/doccenter-deveco-studio/ide-plugin-task-practice)
- [获取自定义编译参数](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/ide-hvigor-get-build-profile-para-guide)
- [插件上下文](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/ide-build-expanding-context)
- [构建版本说明](https://device.harmonyos.com/cn/docs/apiref/harmonyos-guides/ide-hvigor-releasenote)
- [HarmonyOS 依赖配置与编译行为](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-Guides/ide-hvigor-dependencies)
- [OverlayManager 浮层](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides-v5/arkts-create-overlaymanager-V5)
