# QualLens 代码结构说明

本文面向评审者和新贡献者，说明仓库边界、模块职责、依赖方向、任务数据流和验证分层。产品行为以[产品设计](internals/product-design.md)为准，实现约束以[技术方案](internals/technical-design.md)和根 [AGENTS.md](../AGENTS.md) 为准。

## 1. 仓库定位

本仓库是 QualLens 的 Git Monorepo，根目录不是 HarmonyOS APP/HAR 工程。HarmonyOS 工程只有一处：`packages/QualLensDebugKit`，用于 Debug Kit HAR 构建、消费验证和设备验证。

```text
quallens-arkui-quality/
├── adapters/deveco/                 # Kotlin / Swing DevEco Studio 插件
├── packages/
│   ├── contracts/                   # 协议、任务合同、输入身份、报告 schema
│   ├── core/                        # 确定性分析、规则、文档、设计、发布素材、Crash、治理、深分析
│   ├── core-bridge/                 # IDE 与 Node 的本地 stdio 协议
│   ├── agent-runtime/               # 模型传输、会话、工具、审批、记忆
│   ├── toolchain/                   # DevEco CLI / SDK / 进程 / 依赖安装
│   ├── cli/                         # quallens 命令、终端交互、共享装配
│   ├── dsh-plugin/                  # 可选 DeepSeek Harness 工具与 Skill 适配层
│   ├── hvigor-plugin/               # Hvigor 质量任务、接入、生产排除、ReleaseGuard
│   └── QualLensDebugKit/            # Debug Kit HAR + 唯一 HarmonyOS 验证工程
│       └── largefixture/src/main/ets/generated/  # 1,000 个大型验证组件（可生成 5,000）
├── scripts/                         # 构建、检查、打包、清理、基准
├── docs/                            # 架构、设计、用户文档、法务与证据索引
└── .github/                         # CI、Issue/PR 模板
```

## 2. 模块职责

| 模块 | 职责 | 不负责 |
|---|---|---|
| `adapters/deveco` | 工作台、Inspection、Quick Fix、宿主审批、Undo、设置页、历史页 | 不执行确定性分析，不直接拼外部命令 |
| `packages/contracts` | `TaskSpec`、`TaskReport`、`QualityRun`、schema、输入身份、文本范围 | 不依赖其它产品包 |
| `packages/core` | 扫描、组件文档、项目内置 HarmonyOS 设计系统、设计审阅、UI 设计规格/HTML 渲染、发布素材、Crash 事实、知识、融合技能原文与运行时目录（`resources/skills`）、深度分析、治理、质量策略 | 不依赖 IDE、Bridge、Runtime、Hvigor，不修改用户源码 |
| `packages/core-bridge` | 本地 stdio 协议、进程入口、事件转发 | 不承载业务规则 |
| `packages/agent-runtime` | Provider、会话、工具循环、审批、记忆、产物、日志 | 不反向依赖 CLI/Bridge，不自动批准副作用 |
| `packages/toolchain` | 工具发现、固定命令、进程组、依赖安装、输出解析 | 不依赖 Runtime/Core |
| `packages/cli` | 命令解析、终端输出、TTY 审批、Runtime 装配 | 不复制 Core 规则 |
| `packages/dsh-plugin` | DSH 组合包、只读工具、Skill、CLI JSON 投影 | 不直接依赖 Core/CLI 内部、不修改源码、不包装写操作 |
| `packages/hvigor-plugin` | 质量任务、工程接入、Debug Kit 排除、ReleaseGuard | 不修改用户源码，不伪造设备证据 |
| `packages/QualLensDebugKit` | Debug HAR、示例应用、1,000+ 大型验证夹具、Instrument Test、设备/宿主验证 | 不承担 IDE 或 CLI 产品逻辑 |

## 3. 依赖方向

```mermaid
flowchart LR
  IDE[DevEco 插件] --> Bridge[core-bridge]
  IDE --> Runtime[agent-runtime]
  CLI[quallens CLI] --> Runtime
  CLI --> Core[core]
  Bridge --> Core
  Bridge --> Runtime
  Runtime --> Toolchain[toolchain]
  Runtime --> Core
  Hvigor[hvigor-plugin] --> Core
  Core --> Contracts[contracts]
  Toolchain --> Contracts
  Runtime --> Contracts
  DebugKit[QualLensDebugKit] -. 构建/消费 .-> Hvigor
  DSH[DSH 插件] -. CLI JSON .-> CLI
```

约束：

- `contracts` 不依赖产品包。
- `core` 不依赖 IDE、Bridge、Runtime、Hvigor。
- `toolchain` 只依赖 `contracts`，不依赖 Runtime/Core。
- `cli` 和 Bridge 只做装配与传输，不复制规则。
- `dsh-plugin` 只通过 `quallens` CLI 的 JSON 边界调用产品能力，不 import `@quallens/*`；它把 CLI 结果投影为有界 `quallens.dsh-result/1.0`。
- Debug Kit 是独立运行时，不运行依赖扫描或 AI 评测。

`pnpm check` 中的 `scripts/check-boundaries.mjs` 会检查真实导入图。

## 4. 任务数据流

```mermaid
sequenceDiagram
  participant U as 用户
  participant H as IDE/CLI
  participant B as Bridge/Runtime
  participant C as Core
  participant R as 报告/证据
  U->>H: 选择工程、范围、输入
  H->>H: 生成 TaskSpec（输入角色、hash、SDK、配置世代）
  H->>B: 提交任务
  B->>C: executeTask / crash.analyze / governance
  C->>C: 读取源码、AST、SDK 声明、日志事实
  C-->>B: QualityRun + TaskReport
  B-->>H: 事件、状态、报告投影
  H->>R: 归档、导出、历史
```

关键合同：

- **TaskSpec**：输入、范围、来源、审批、执行策略；只记录身份和 hash。
- **TaskReport**：执行状态、覆盖、发现、证据、复验、缺口、产物；`verification` 默认 `not-run`。
- **QualityRun**：兼容旧字段，并携带 `spec/specHash/report`。
- **状态**：`queued/running/completed/incomplete/failed/cancelled`；取消终态不能被迟到结果覆盖。

## 5. 四类核心能力的数据流

| 能力 | 入口 | 主要实现 | 输出 |
|---|---|---|---|
| ArkUI 静态扫描 | 工作台、`quallens scan`、Hvigor | `core/src/module-scope.ts`、`core/src/scan.ts`、`quality-*.ts` | Finding、Evidence、fixPlan、模块范围、SARIF/Markdown |
| 组件文档 | 工作台、`quallensDocs` | `core/src/docs.ts` | HTML/Markdown/JSON、`site/`、示例编译状态 |
| 设计审阅 | 工作台 `/design-preview`、`quallens design preview` | `core/src/design/*` | H7 覆盖矩阵、主题/Token/无障碍/适配等规则、聚合问题组、整改与复检报告 |
| UI 设计 | 工作台 `/design` 对话、`ui-design.generate` 工具 | `core/src/ui-design/*` + `core/src/design-system/*` | 结构化 UI 文档、多设备/多页面 HTML、说明文档 HTML/Markdown、版本链 |
| 发布素材 | 工作台、`quallens assets`、`quallens device capture` | `core/src/assets/*`、`core/src/artifacts.ts`、`agent-runtime` 的 `device.capture` | 默认真机/模拟器抓图、PosterSpec、受管 SVG/HTML/PNG、设备海报系列、规格与布局校验、manifest、上传清单 |
| Debug Kit | 应用内 HAR | `debugkit/src/main/ets/*` | 面板、事件、问题包、日志、性能、Web、组件树 |
| Crash/深度分析 | 工作台、`quallens analyze/diagnose/deep` | `core/src/crash*.ts`、`core/src/deep/*` | 八字段复现报告、规则候选、证据缺口 |

## 6. 扩展点

### 新增静态规则

1. 在 `packages/core/src` 的规则目录添规则定义和正反例。
2. 更新规则版本、知识导出和测试。
3. 确认 `fixCapability`：默认只给人工建议；只有 `safe-local` 才允许 `fixPlan`。
4. 更新 `docs/architecture.md` 或规则文档中的计数。

### 新增 CLI 命令

1. 在 `packages/cli/src` 解析命令。
2. 复用 `core` 用例或 `agent-runtime` 工具，不复制规则。
3. 保持退出码：`0` 完成、`1` 失败、`2` 不完整/待批准、`130` 取消。
4. 副作用命令默认只展示计划，`--apply` 需要真实 TTY。

### 新增 Debug Kit 面板

1. 在 `packages/QualLensDebugKit/debugkit/src/main/ets` 增加模型和视图。
2. 通过 `RuntimeTypes` 和 `Configuration` 访问配置，不绕过事务。
3. 真实采集状态缺失时显示 `—`，不补造数值。
4. 生产构建通过 Hvigor 排除 Kit。

### 新增 DSH 工具

1. 在 `packages/dsh-plugin/src/service.ts` 增加只读 CLI 用例，复用 `quallens` 的 JSON 输出。
2. 在 `tools.ts` 用 `defineTool` 注册工具，输出统一投影为 `quallens.dsh-result/1.0`。
3. 结果必须有界；完整结果写入 `.quallens/dsh/results/`，不把原始日志或 8MB JSON 直接送入模型。
4. 写操作、设备启停和 QualLens 模型调用不进入 DSH 工具面；它们继续走 CLI TTY 审批。

### 新增知识来源

1. 在 `packages/core/resources` 增加可校验来源。
2. 记录 URL、采集时间、正文 hash 和许可证边界。
3. 更新 `THIRD_PARTY_NOTICES.md`。
4. 快照保留来源、正文 hash 和上游许可原文。

## 7. 验证分层

| 层级 | 入口 | 证明范围 |
|---|---|---|
| 类型/边界/仓库 | `pnpm check` | 类型、导入图、链接、敏感信息 |
| 纯 Node 回归 | `pnpm test`、`pnpm test:all` | 规则、协议、知识、CLI、治理、深分析算法 |
| JVM 原生 | `pnpm test:ide <task>` | Kotlin 编译、表单、Bridge、Undo/Quick Fix |
| 宿主 UI | `pnpm test:host` / `test:host-stream` | 真实 DevEco 工作台、布局、流式/审批 |
| 设备 | `pnpm test:device` / `device-switch.mjs` | HAP 安装、面板、开关中心、问题包 |
| 发行 | `pnpm build:dist`、`release-evidence.mjs` | 产物身份、ReleaseGuard、SHA-256 |

各层证据不能互相替代。构建成功不等于设备通过，设备通过不等于独立准确率达标。
