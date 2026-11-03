# OHMate技术方案

适用版本：0.1.0。目标读者：产品维护者与贡献者。本文描述当前实现、约束与后续扩展边界；安装和操作统一见 [README](README.md)，交付安排见 [OHMate里程碑计划](OHMate里程碑计划.md)。

## 目标与能力边界

在本地完成“发现风险 → 采集现场 → 核对证据 → 分析候选 → 验证修复”，同时服务 IDE、终端和外部 Agent。确定性分析无需模型；模型只用于可选的解释与工具编排，不拥有额外权限。

已实现 AST / SDK 静态扫描、组件文档、JS / Native / Freeze 事实解析、规则匹配、离线资料、受控工具执行、Debug Kit 及部分重型分析。JS SourceMap、Freeze 等待链、FD 申请栈、Heap 强引用证明和 Trace 因果分析属于后续工作，不以资料收录替代算法实现。

## 模块与依赖

| 模块 | 当前职责 |
|---|---|
| `adapters/deveco` | Kotlin / Swing 工作台、Document 快照、Inspection、宿主审批与 Undo |
| `packages/cli` | 命令参数、终端审批、共享 Runtime 装配 |
| `packages/core-bridge` | IDE 与 Node 之间的本地 stdio 协议 |
| `packages/agent-runtime` | 会话、Provider、工具循环、审批、记忆、MCP、事务与持久化 |
| `packages/core` | 确定性扫描、组件文档、故障事实、知识、接入计划与评测 |
| `packages/toolchain` | 工具发现、固定命令、进程管理、依赖安装与输出解析 |
| `packages/contracts` | schema、输入身份、事件、任务和工具契约 |
| `packages/agent-integrations` | 7 个工作流、外部宿主格式映射及发行接入说明 |
| `packages/hvigor-plugin` | 质量任务、接入恢复、Debug Kit 排除与发布门禁 |
| `packages/OHMateDebugKit` | Debug HAR 与唯一 HarmonyOS 消费/验证工程 |

依赖方向为 IDE / CLI → Bridge 或 Runtime → Core / Toolchain → Contracts。Core 不直接修改用户源码，不依赖宿主；Runtime 不反向依赖 CLI / Bridge。`pnpm check` 检查类型、依赖图和仓库约束。

运行时依赖保留 AJV（schema）与 JSON5（工程配置）；构建依赖保留 esbuild、TypeScript 与 Memlab 离线分析模块。解析器来自实际 SDK，不内置另一份 ArkTS 工具链。依赖及版本以包清单和锁文件为准。

## 执行与证据

IDE 在安全读锁内获取 Document 快照，后台调用 Bridge；Inspection 只消费身份匹配的缓存。请求绑定工程、源码 hash、Document 版本、SDK / 工具和配置世代，旧结果不能覆盖新任务。

任务状态为 queued、running、completed、incomplete、failed、cancelled；连接状态独立。每工程一个 Agent，最多4个分析 Worker。Agent 自动执行最多10轮/180秒，审批等待单独计时。取消、超时和关闭终止本次进程组，状态不明时保留锁及恢复记录。

证据区分现场事实、规则候选、参考资料和模型意见。日志原行、来源 hash 与适用版本必须可追溯；当前源码与故障帧的显式关联，不证明源码属于故障构建。缺少解析器、上下文、构建身份或跨文件证据时返回不完整。

## 修改、工具与授权

局部修复仅允许 safe-local，先预览 Diff，应用前重验原文，使用宿主写命令和 Undo。工程接入按事务记录修改、备份及恢复状态；不静默保存用户草稿，也不覆盖冲突内容。

工具使用登记 schema、固定参数与能力探测，不开放任意 Shell。批准绑定工程、目标、参数、配置世代、工具版本和可执行文件 hash；任何变化使旧批准失效。Skill 正文、模型回答和 MCP 声明不授予权限。

扩展安装、启用与 MCP 启动分开批准。MCP 仅本地 stdio；DevEco 初始化包含同步构建副作用，不能当成纯只读调用。第三方进程不进入 Bridge 地址空间，但不宣称具有操作系统沙箱。

受管诊断依赖按固定归档与完整收据安装到用户 OHMate 目录：互斥锁 → 暂存 → 校验 → 自检 → 原子切换。失败或取消保留旧版本，不改全局工具链。Windows 进程执行尚未开放。

## 知识与重型分析

内置知识由仓库内压缩源快照和官方快照生成，保留路径、原文 hash、来源 URL、版本边界和已有许可。正文按 hash 去重，检索使用构建期分块倒排索引及有界正文缓存；损坏返回错误，不伪装成无结果。发行知识压缩上限24 MiB、展开上限100 MiB。

普通构建不访问外部技能目录。非法 UTF-8 原件保留原字节 hash；替换解码正文带警告，不参与结构化问题生成。已用于开发的资料、fixture 和曝光记录不能作为独立验收样本。

重型分析使用固定上游原件、Memlab 离线依赖、按需发现的 Python / SDK LLVM。执行前复制工程内明确选择的输入，结束前复核输入及工具 hash；结果发布到 `.ohmate/analysis/`，包含收据及报告身份。输入、输出、时限和存储均有界，取消后不发布完成报告。

Heap 聚类和增长仅为候选；同名对象聚合的 Native 栈不能等同唯一申请栈。未知符号、缺少映射或部分解码失败保持不完整。有效设备 Rawheap 和跨平台行为仍待验收。

## 数据与界面

| 位置 | 内容 |
|---|---|
| `.ohmate/agent/config.json` | 带 revision 的工程配置、记忆和规则 |
| `.ohmate/agent/threads/` | 有序事件、checkpoint、intent/result 和观察 |
| `.ohmate/agent/extensions/` | 不可变扩展版本、收据和事务 |
| `.ohmate/agent/development-exposure.json` | 独立评测排重所需曝光 hash |
| `.ohmate/runs/` | 质量报告历史，不直接恢复为当前门禁缓存 |
| `.ohmate/analysis/` | 重型分析结果、输入/工具 hash 和收据 |

凭据在调用时从环境或钥匙串读取，不进入配置、协议或历史；不保存隐藏思维链。默认无模型，启用远端模型时发送脱敏上下文。记忆与改进候选默认关闭，来源变化后停止注入，回放通过不代表结论正确。

IDE 使用宿主组件、语义颜色与统一图标，固定输入区，窄窗口使用历史抽屉。状态明确区分成功、不完整、失败、取消及恢复。Debug Kit 使用 ArkUI V2 / HDS，最低 API20、目标 API26；界面验证分别覆盖几何、实际宿主操作与设备行为。

## 构建、分发与瘦身

采用**不改变资源身份的打包去重**。IDE 仅在 JAR 内保留 Core；运行时仍由 `BundledCore` 校验并释放到缓存，修复损坏文件。移除 ZIP 外层重复 `core/`，不改变 JAR 资源名或缓存协议。

CLI 发行物为本地 npm TGZ，`bin` 注册 `ohmate`；无在线运行依赖、无安装生命周期脚本，包含完整 `runtime/` 和原始 manifest。Agent ZIP 使用相同 npm 元数据，接入资源在目标机器执行 `init` 时才绑定实际路径。原有 Hvigor 接入 ZIP 和 HAR 保留，分别支持已有消费者。

所有渠道共用11份 Core 资源及 manifest，逐文件校验 hash、版本、HAR 身份与许可。CLI 压缩格式由 ZIP 改为 TGZ，但运行资源集合不变；已有受管安装、IDE 导出和离线包格式不变。标准包不分发 Node、DevEco CLI、SDK；完整离线包是可选产物。

清理只处理可再生缓存和生成产物。`pnpm clean --keep-dist` 保留发行文件、依赖、源码、知识、会话和正式文档；下一次源码运行需重新构建。根目录永久保留 README、本文、里程碑计划及 AGENTS，未提交时也不能被清理。安装使用文档集中于 README，不再维护 `docs/` 副本。

未选择裁剪知识、移除平台原件、替换 Memlab 或合并业务模块：这些变化会影响离线覆盖、兼容边界或回归范围，应以独立需求和证据评估。Git 历史与当前依赖不属于本次可删除内容。

## 验证与后续扩展

验证层次：类型与依赖边界 → 纯逻辑与进程/文件故障注入 → 发行包真实安装、搬移与资源校验 → JVM 资源加载/桥接 → 唯一消费工程构建 → 宿主与设备 → 独立样本验收。测试命令集中在 [README](README.md#开发与验证)。

后续诊断能力沿用 Contracts / Core / Toolchain / Runtime / IDE-CLI 边界，先定义事件、时间、进程、构建及原件身份，再增加算法和正反例。Freeze 需要等待对象与 owner 证据，Heap 需要可复核强引用链，FD 需要持续增长和申请栈，性能改进需同条件修复前后设备数据。证据不足不能由模型总结提升为完成。
