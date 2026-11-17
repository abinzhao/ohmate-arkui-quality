# QualLens 当前缺陷分析与优化方案

> 分析基线：`master`，2026-11-10。本文是本地分析记录，不调用任何需求方案生成或平台上报流程。
> 结论口径：实现存在、测试通过、宿主可操作、独立验收通过是四个不同层级；当前项目已经具备前两层的大部分证据，但官方整体验收仍未通过。

## 1. 结论摘要

### 1.1 工程基础是健康的

- `pnpm check` 通过：7 个包、170 份源码，仓库链接、敏感信息、开源材料检查均通过。
- `node scripts/test-all.mjs` 通过：24/24 个本地入口全部通过。
- `adapters/deveco` 的 `compileKotlin --rerun-tasks` 通过，仅有宿主 API 弃用和泛型转换告警。
- 现有 P0/P1 走查项中，线程账本耗尽、结构化输出被过度脱敏、CI incomplete 退出码、设置保存回滚等问题已有修复和回归。

### 1.2 当前最明显的用户可见问题

截图中“未选择模型”导致失败时，同一句错误至少出现在四个位置：

1. 通用结果页摘要；
2. 对话回答正文；
3. “未完成”折叠状态行；
4. 底部输入区错误提示。

这不是单纯文案重复，而是状态模型和页面结构共同造成的：配置前置条件被创建成一次失败的 Agent 任务，再由通用任务结果页和对话面板同时渲染。用户会误以为模型已经执行并返回了错误，而不是“请求尚未开始”。

### 1.3 官方验收仍未完成

根据项目内产品和验收文档，当前未闭环的主要出口是：

- 非实现作者独立复核、真实开发曝光核对；
- HarmonyOS 6.0.0 / API20 设备或模拟器运行；
- 可归因功耗读数、FD 申请栈；
- 服务卡片真机内容渲染；
- 物理输入、读屏和量化对比度仍需补证；presentation 已按当前包重跑；
- 真实提审材料、实际 AGC 提审行为、HarmonyOS 设备端读屏和量化对比度；
- Windows 进程型命令、DevEco 262+ 和 IDE 2 小时 soak。

因此，README 中的“95%”只能理解为实现范围估算，不能写成验收通过。

## 2. 官方验收要求与当前实现对照

| 官方要求 | 当前实现/证据 | 结论 |
|---|---|---|
| ArkUI 性能风险静态扫描 | IDE、CLI、Hvigor 共用 Finding/TaskReport；自建冻结集 ArkUI 27/27、精确率 90% | 自建集达标，独立复核未完成 |
| 组件文档与示例生成 | 公共组件示例 100%，28 个安全示例真实编译 0 失败，2 个非公共项 unsupported | 开发验证满足，真实用户工程覆盖仍需扩大 |
| 应用内调试开关中心 | API26 真机开关中心 17/17，环境、Mock、日志、性能、问题包等已覆盖 | API26 满足；API20 运行未验证 |
| Crash 抓取与 AI 根因分析 | 自建 Crash 集 Top1 14/14，规则可独立运行，模型失败不升格 | 自建集达标；外部人工复核未完成 |
| 故障模式知识 ≥50 条 | 141 条，含直接机制、信号分类、静态风险和人工定位 | 数量达标，真实日志样例和自动检测覆盖率不能等同 |
| HarmonyOS 6.0.0+ | compatible API20、target API26；API20 只有源码矩阵 | 声明满足，运行证据缺失 |
| 示例编译与格式 | HTML、Markdown、JSON、多页站点同源 | 开发证据满足 |
| IDE 视觉与交互 | 当前最终包 EN/ZH 各 405 组合通过；260px/150% 学习摘要裁切已修复；物理输入、读屏、量化对比度未完成 | 布局矩阵通过，物理输入与无障碍仍需补证 |
| 源码、测试、设计、结构、说明 | 文档、验证代码、冻结评测和发行说明齐全 | 文档存在，但存在历史证据混排和数字不同步 |

### 2.1 证据口径问题

已修复：`packages/QualLensDebugKit/validation/evidence/host-acceptance.json` 现在把 presentation 和 protocol 都标为 `current-package-rerun`；`presentation-en.json` / `presentation-zh.json` 均带当前包 `packageSha256`，EN/ZH 各 405 结果绑定 `16723cf3…` 包，`check:evidence` 显示 host/live 均 verified。历史 405 与当前包结果已在文档中分开。

建议：

- 把 `verifiedCurrentPackage`、`verifiedHistoricalPackage`、`identityReboundOnly` 分成三个字段；
- strict gate 对“当前包仅重绑”的项目返回不完整或明确警告；
- 验收报告首页只列当前包结论，历史证据移到独立附录。

## 3. 对话 UI / UX 问题

### C-01 P1：无模型发送被建模成失败任务，产生虚假历史记录

**现象**

- 用户输入文字后，发送按钮仍可用；
- Runtime 尚未调用模型，任务先被加入 `tasks`；
- 模型检查失败后任务进入 `failed`；
- 首页最近报告和历史会看到一次“对话分析 · 任务失败”，但没有报告正文。

**源码**

- `adapters/deveco/src/main/kotlin/io/quallens/ui/WorkbenchController.kt:923` 无条件调用 `service.runTask`；
- `adapters/deveco/src/main/kotlin/io/quallens/service/QualLensProjectService.kt:616-622` 先创建任务；
- 同文件 `:691` 才检查活动模型；
- `adapters/deveco/src/main/kotlin/io/quallens/ui/TaskHomePanel.kt:153-155` 会展示所有非归档任务。

**影响**

- 用户看到失败任务，却无法从任务本身恢复；
- 失败任务污染最近报告；
- “草稿已保留”是正确的，但“任务已失败”是错误的产品语义。

**建议**

- 在 `sendConversation()` 创建任务前做同步预检：没有 active model 时不创建 `QualityTask`；
- 输入区显示一条可执行提示：`尚未选择模型` + `选择模型` 按钮；
- 保留 prompt、引用、附件和草稿 revision；
- 只有 Runtime 真正开始执行后才创建任务并进入 `queued/running`；
- 把“配置缺失、引用失效、输入超限”统一归类为前置校验错误，不写入任务历史。

### C-02 P1：通用结果页标题、徽标和状态重复

**现象**

- 宿主标题栏已经有“对话分析”；
- 内容区又显示“对话分析”徽标和“对话分析”标题；
- 下面再显示“失败/未完成”；
- 再显示同一句错误摘要。

**源码**

- `TaskResultPanel.kt:137-148` 固定绘制 badge、title、status、summary；
- `TaskResultPanel.kt:275-309` 对 Agent 仍使用通用任务标题和摘要；
- `WorkbenchPanel.kt:251` 已由宿主标题栏承载页面名称。
- `ConversationPanel.kt:198-203` 又把 `failed` 显示成“未完成”，与通用状态“失败”不一致。

**建议**

- Agent 页面不要复用通用任务头部；
- 内容区只保留一条紧凑元信息：模型名、状态、耗时；
- 页面标题由宿主标题栏负责；
- 失败状态只出现一次，使用状态文字 + 图标，不再用 badge + title + status + summary 四层重复。

### C-03 P1：对话页显示“结果 / 阅读 / 证据”三个通用页签

**现象**

- 对话没有生成报告时仍显示三个页签；
- “阅读”和“证据”对普通聊天没有稳定语义；
- 当前选中的“结果”实际上是对话容器，不是任务结果。

**源码**

- `TaskResultPanel.kt:76-84` 创建三个页签；
- `TaskResultPanel.kt:295-296` 只根据 `runtimeReport` 控制阅读页；
- `TaskResultPanel.kt:351-355` Agent 仍然渲染通用结果页签。

**建议**

- Agent 类型隐藏通用页签；
- 需要时使用“回复 / 过程”两个局部切换，且只在有内容时出现；
- 证据、引用和上下文统一放到“分析过程与上下文”折叠区；
- 没有 steps、evidence 或 report 时，不显示空页签和空折叠行。

### C-04 P1：系统错误被渲染成助手回答

**现象**

- `task.message` 在没有 answer 时被当作 response 正文；
- 用户在视觉上会把它理解成模型回答，而不是系统阻断。

**源码**

- `ConversationPanel.kt:137-141`：`task.message` 作为最后兜底回答；
- `TaskResultPanel.kt:301-309` 同时把 `task.message` 作为摘要。

**建议**

- 增加 `ConversationNotice`/`SystemEvent` 渲染类型；
- 错误结构固定为：标题、原因、影响、下一步动作；
- 错误不进 assistant message 流；
- 重试入口只出现在错误卡内，不再保留底部通用“重新执行”重复入口。

### C-05 P1：用户气泡固定 70% 宽，短消息也占满整行

**现象**

- “当前项目有哪些问题”只有一行，却占约 70% 内容宽度；
- 气泡看起来像大面积色块，用户消息和回答的视觉重量失衡。

**源码**

- `ConversationPanel.kt:175-187` 的 `bubbleWidth()` 始终返回 `span * .70`；
- 现有测试只断言宽度 `<= 340`，没有断言短文本应按内容收缩。

**建议**

- 气泡宽度改为“自然宽度 + padding”，上限 70–72%；
- 最小宽度只保证按钮/空内容可读；
- 长文本仍按最大宽度换行；
- 增加 260/460/920 下短消息、长消息、中英混排和长单词的布局断言。

### C-06 P1：结果卡片在 BoxLayout 中被拉高，产生大面积空白

**现象**

- 失败态对话在用户气泡和底部操作区之间出现大块空白；
- 内容没有在错误后自然结束，视觉上像被剩余视口高度拉长。

**源码**

- `TaskResultPanel.kt:245-258` 将 `resultCard` 直接加入纵向 `BoxLayout`；
- `TaskResultPanel.kt:259-264` 外层滚动区在内容不足时跟随视口高度；
- `resultCard` 没有限制 `maximumSize`，会被分配剩余高度；
- `ConversationPanel` 的 BorderLayout 再把这个高度传给中间区域。

**建议**

- 对话内容容器使用顶部对齐的消息流，禁止结果卡片吸收剩余高度；
- 给 `resultCard` 设置 `maximumSize = preferredSize.height`；
- 对话页不套用通用结果卡片的 North/Center/South 三段结构；
- 只保留一个滚动区，滚动区底部留固定 padding，不靠空白撑满；
- 增加组件边界断言：错误文本结束后，结果卡高度应与内容自然高度一致，不能把视口剩余高度变成空白。

### C-07 P2：错误、模型状态和 AI 状态重复，且没有直接修复动作

**现象**

- 模型触发器显示“未选模型”；
- 旁边 AI 标签又显示“未选模型”；
- 输入区错误再显示“请选择已配置的模型”；
- 文案让用户去“设置 > 模型”，但没有可点击入口。

**源码**

- `ComposerPanel.kt:99-115` 和 `:542-550`；
- `ComposerPanel.kt:205` 与 `:530` 的错误提示。

**建议**

- 模型下拉只保留一个状态；
- 未选模型时，把主操作改为“选择模型”或禁用发送并给出就近说明；
- 增加“打开模型设置”动作，并保留草稿；
- 清除错误时只清除与模型相关的那一条，不影响其它输入错误。

### C-08 P2：远端 Provider 标签不准确

**现象**

- OpenAI 和 Anthropic 的 Provider 会被统一显示成“OpenAI 兼容 · 本地”；
- 用户可能误以为请求发往本机。

**源码**

- `ConversationPanel.kt:84-88` 只识别 `deepseek`，其它类型全部落到本地 OpenAI 兼容；
- 设置页已经区分 `openai` 和 `anthropic`：`PreferencesPanel.kt:818-822`。

**建议**

- 统一用 `QualLensPreferences.providerType()` 或共享展示映射；
- 至少覆盖 `local / deepseek / openai / anthropic` 四种；
- 远端 Provider 明确显示“远端”，并与隐私提示保持一致。

### C-09 P2：英文宿主缺少无模型错误的翻译

**现象**

- 英文宿主中，无模型失败仍可能显示中文“请选择已配置的模型…”；
- 对话正文、输入区错误和通用摘要直接使用 `task.message`。

**源码**

- `WorkbenchText.kt:12-64` 没有该错误文本映射；
- `ConversationPanel.kt:140` 直接使用 `task.message`；
- `ComposerPanel.kt:530` 直接接收原始错误字符串。

**建议**

- 把错误码和用户文案分层：内部 `MODEL_REQUIRED`，显示层按 locale 映射；
- 对错误 message 建立结构化 code + params；
- 英文宿主增加 no-model 错误回归断言。

### C-10 P2：状态栏把 Core 健康度和最近任务状态拼在一起

**现象**

- 截图底部出现“QualLens Core 就绪 · 失败”；
- 用户无法判断“失败”是 Core 失败还是最近任务失败。

**源码**

- `QualityIndicators.kt:318-327` 固定拼接 Core 状态和 `tasks.lastOrNull().status`。

**建议**

- 状态栏只显示 Core/连接健康度；
- 当前任务状态放到工作台内部；
- 如果必须保留任务状态，使用两个独立 widget 或明确“最近任务：失败”。

### C-11 P2：流式长回答没有“跟随最新”行为

**现象**

- `ConversationPanel.update()` 只更新文本和 revalidate，没有自动滚动；
- 长回答增长时，新增内容可能落在当前视口之外；
- 用户手动上滚阅读后，没有“跳到最新”提示。

**源码**

- `ConversationPanel.kt:54-154` 没有 viewport 滚动逻辑；
- `TaskResultPanel.kt:259-264` 的滚动区只负责外层容器。

**建议**

- 当用户距离底部小于阈值时自动跟随；
- 用户主动上滚后停止跟随，并显示“回到最新”按钮；
- 流式更新和结果替换分别处理滚动锚点；
- 在 host-stream 测试中加入长回答滚动断言。

### C-12 P2：长回答和历史截断没有明确提示

**现象**

- 回答、用户消息和历史都有硬上限；
- 当前 UI 没有统一的“已截断/已隐藏早期消息”提示。

**源码**

- `ConversationPanel.kt:70` 只取最后 12 条历史；
- `ConversationPanel.kt:141` 和 `:161` 使用 `take(16000)`；
- `WorkbenchUiState.kt:48` 在超过 10 条或 24000 字符时删除旧轮次。

**建议**

- 在历史顶部显示“较早消息已折叠/超出上下文预算”；
- 对单条消息截断显示标记和完整报告/导出入口；
- 统一 UI、Runtime、CLI 的历史上限，或明确不同层的语义。

### C-13 P2：输入卡片和标题栏的视觉语言偏移动端

**现象**

- 输入卡片使用 `WorkbenchSurface(24)`，实际绘制圆角为 48px；
- 用户气泡半径 20，整体偏胶囊化；
- 标题栏同时有返回、历史、新任务、组件、知识、设置和宿主动作，窄窗下图标密集。

**源码**

- `ComposerPanel.kt:27` 的 `WorkbenchSurface(24)`；
- `ComposerPanel.kt:368-380` 的输入卡片绘制；
- `QualLensToolWindowFactory.kt:50-60` 的六个标题栏动作。

**建议**

- IDE 工具窗卡片半径收敛到 8–12px；
- 标题栏保留返回、新任务、更多，历史/组件/知识/设置进入分组溢出菜单；
- 窄窗下隐藏低频动作，保留键盘焦点和 tooltip；
- 统一输入区、结果卡、弹层和空态的圆角层级。

### C-14 P2：对比度和可访问性仍有量化缺口

**现象**

- 浅色主题的 `tertiary` 在 canvas 上约为 2.85:1；
- 浅色主题的 `danger` 在 canvas 上约为 3.93:1；
- 多处 9–10.5px 辅助文字使用 `tertiary`。

**源码**

- `WorkbenchTokens.kt:20-27`；
- 83 处 `WorkbenchStyles.tertiary` 使用点（静态统计）。

**建议**

- 正文/辅助文字至少满足 4.5:1，关键状态色按实际背景测量；
- 不要只用颜色表达失败/不完整，增加图标和语义名称；
- 高对比度主题下重新取色，不沿用普通主题的浅灰；
- 增加宿主实际主题截图和自动对比度采样，不以几何矩阵替代。

### C-15 P2：现有对话测试主要覆盖正向路径，截图问题可以“测试通过”

**现象**

- 原生组件测试验证了用户气泡存在、宽度不超过 340、回答没有卡片；
- 没有断言短消息应按内容收缩；
- 没有断言 Agent 页面隐藏“结果/阅读/证据”；
- 没有断言失败错误只出现一次；
- 没有断言没有模型时不会创建失败任务；
- 没有断言流式长回答的滚动位置和“回到最新”。

**源码**

- `packages/QualLensDebugKit/validation/ide/NativeComponentsCheck.java:467-482` 只检查气泡类型和宽度上限；
- `packages/QualLensDebugKit/validation/ide/HostStreamCheck.java:87-96` 只读取 answer 文本；
- `packages/QualLensDebugKit/validation/ide/ConversationCheck.java` 主要覆盖意图、历史和 ACK，没有 UI 失败态。

**建议**

- 新增失败态组件快照/边界断言；
- 新增“无模型发送不创建任务”的控制器测试；
- 新增 Agent 页签可见性和标题唯一性断言；
- 新增流式长文本的滚动锚点测试；
- 把 EN/ZH 的无模型错误文案纳入宿主断言。

## 4. 对话页之外的剩余问题

### 4.1 IDE 与宿主

- protocol 和 presentation 均已按当前包重跑；presentation EN/ZH 各 405/405 通过。
- 物理鼠标、IME、读屏、焦点移动和真实对比度未完成全量验证。
- 2 小时 IDE soak 未执行，长会话的内存、线程、Bridge 重启和 EDT 卡顿没有数据。（2026-11-16 更新：已由 [P1](../acceptance/P1.md) 以 7,200,270 毫秒 / 23 轮补测通过。）
- DevEco `since-build=261`、`until-build=261.*`，262+ 不支持；Windows 进程型命令仍阻断。
- 运行与调试页已有真实设备查询，但尚未完成“设备 → 应用 → 进程 → 日志”的完整闭环。

### 4.2 CLI 与自动化

- 当前 24 个本地入口通过，P0/P1 修复有效；Windows、API20、DevEco 262+ 仍未验证。
- TTY Ctrl-C 修复已有代码路径，但当前包专项复验仍不充分。
- 证据重绑、历史产物和当前源码的边界容易混淆，需要在文档和门禁中显式区分。

### 4.3 Debug Kit HAR

- API26 开关中心 17/17 通过，但 API20 运行仍缺证据。
- 服务卡片 V1 真机渲染仍失败，属于系统渲染器缺陷，但不能写成 Debug Kit 通过。
- 功耗和 FD 申请栈仍缺可归因证据。
- Debug Kit 已将标题栏、操作按钮、筛选、Mock、扩展、组件树和内存面板的关键交互统一到 44vp；仍需在设备端大字体、横屏和长文案下补截图验证。
- 面板大量使用 9–12fp 固定文字、固定宽度和双栏/表格布局；虽然部分触控尺寸达到 44vp，但在大字体、窄屏、横屏和长文案下仍需设备端截图验证。
- 网络、Web、存储、扩展依赖宿主适配器或登记，这是能力边界，不应在 UI 中暗示“自动抓包/自动发现全部资源”。

### 4.4 文档与验收材料

- `docs/legal/RELEASE-NOTES.md` 的 `test:all` 已同步为 24 个入口；历史 405 与当前包结果已分开。
- 发行说明曾把历史 405 组合和最终包身份混排，容易让读者误以为当前包已通过；本轮已改为当前包 EN/ZH 405/405 结果并绑定包哈希。
- 验收报告包含大量历史段落、当前证据和外部条件，缺少一个“当前包唯一状态表”。
- 建议增加机器可读的 `acceptance-status.json`，由 CI 生成当前包、当前环境、当前日期的 `pass/partial/missing`，文档只引用该状态。

## 5. 建议的优化方案

### 阶段 A：先修对话状态和结构（P0）

目标：没有模型时只出现一次错误，不创建失败任务，不污染历史；对话页不再复用通用结果页头部。

改动点：

- `WorkbenchController.sendConversation()`：发送前校验 active model；
- `QualLensProjectService.runTask()`：把前置条件错误和 Runtime 执行错误分开；
- `ConversationPanel`：新增系统通知、错误卡和消息流布局；
- `TaskResultPanel`：Agent 分支隐藏通用 badge/title/status/summary/页签；
- `ComposerPanel`：单一模型状态、就近设置动作、发送前置提示。

验收：

- 无模型发送后任务数不增加；
- 草稿、引用和附件保持不变；
- 错误只出现一次，且提供“选择模型”动作；
- 英文宿主显示英文错误；
- 重新选择模型后可以原草稿直接发送。

### 阶段 B：重构对话布局（P1）

目标：把“任务结果页 + 聊天”改成真正的对话页。

改动点：

- 用户消息自然宽度，最大 72%；
- 回答无卡片、完整宽度、明确角色语义；
- 系统事件独立于回答；
- 错误后内容自然结束，不吸收剩余高度；
- 只保留一个滚动区；
- 没有 steps 时不显示折叠行；
- 移除 Agent 的“结果/阅读/证据”页签。

验收：

- 260 / 460 / 920 宽度下无裁切、无重叠、无异常空白；
- 100% / 125% / 150% 字号下错误卡和输入区完整；
- 短消息、长消息、代码块、表格和长单词均可读；
- 用户上滚后不被流式更新强行拉回，靠近底部时自动跟随。

### 阶段 C：统一视觉和可访问性（P1/P2）

目标：让插件更像 DevEco 原生工具窗，而不是移动端聊天应用。

- 统一半径：卡片 8–12，气泡 12–16，按钮按宿主规范；
- 修正 tertiary/danger 的浅色对比度；
- 标题栏低频动作进入“更多”或按宽度折叠；
- 统一状态术语：`failed=失败`、`incomplete=结果不完整`、`cancelled=已取消`；
- 状态栏只显示 Core 健康度，任务状态留在工作台；
- 增加 accessibleName、焦点回流、tooltip 和键盘路径；
- 长内容增加截断标记和完整导出入口。

验收：

- 中英文宿主各自完成失败态、无模型态、流式态、取消态和审批态走查；
- 关键文字对比度 >= 4.5:1，状态不只依赖颜色；
- 键盘可以完成“输入 → 选择模型 → 发送 → 停止 → 重试”；
- 真实 IME 上屏不会误触发送。

### 阶段 D：补齐验收证据（P1）

目标：把“实现存在”变成“当前包可复核”。

1. 当前 ZIP 的 presentation EN/ZH、protocol 2.1、host-stream 4/4 和 host-tools 已按当前包重跑；下一步补物理输入、读屏和量化对比度；
2. 将 evidence 状态拆分为 current / historical / rebound；
3. 补 API20 真机或模拟器安装、启动、开关中心和关键路径；
4. 补 2 小时 IDE soak、Windows 进程命令、DevEco 262+ 兼容矩阵；
5. 补可归因功耗、FD 申请栈、服务卡片真机渲染；
6. 完成非实现作者独立复核和真实开发曝光核对；
7. 同步 README、验收报告、里程碑、发行说明和 CHANGELOG，禁止历史包证据被写成当前结论。

## 6. 建议的提交顺序（直接在 master）

不新建分支，按小步提交，每个提交都能独立回滚和验证：

1. `fix(conversation): validate model before task creation`
2. `refactor(conversation): dedicated message and system notice layout`
3. `fix(conversation): hide generic result tabs and duplicate header`
4. `fix(ui): stabilize bubble width and remove stretched blank area`
5. `fix(i18n): localize conversation precondition errors`
6. `fix(ui): improve contrast, radius and title action overflow`
7. `test(host): add no-model, long-stream and narrow-width conversation checks`
8. `docs(acceptance): separate current package evidence from historical rebind`

## 7. 完成标准

本轮优化完成时，至少应同时满足：

- `pnpm check`、`pnpm test:all`、Kotlin 编译通过；
- 新增的对话失败态、无模型态、流式长回答和 260/460/920 布局断言通过；
- 当前 ZIP 的 EN/ZH 宿主关键路径通过，且证据绑定当前包而非旧包重绑；
- 用户能在一个位置看到失败原因，并能用就近动作恢复；
- 对话页没有重复标题、无意义页签、异常空白和重复错误；
- 文档明确区分“开发验证”“自建指标”“当前包验收”和“官方独立验收”。

## 8. 2026-11-10 实施结果

已完成并验证：

- 无模型发送改为发送前校验，不创建失败任务，草稿保留，错误只出现一次，并提供“选择模型”直达设置·模型页；
- Agent 页面隐藏通用标题、状态摘要、页签和操作条，系统错误改为单条内联通知；
- 用户气泡按内容收缩，流式跟随、回到最新、截断提示和上下文折叠完成；
- IDE 请求改用独立 `ide-turn-*` 临时线程并纳入回收，修复共享 `ide` artifacts 达上限后阻断对话；
- OpenAI/Anthropic Provider 展示、英文无模型提示、状态栏 Core-only、对比度和输入卡圆角已调整；
- Debug Kit 关键交互高度统一到 44vp；
- 当前最终三件套：ZIP `16723cf3…`、HAR `edbab10a…`、CLI `84748155…`；
- `pnpm check`、`test-all` 24/24、Kotlin/验证 Java 编译、host tools、stream 4/4、protocol 2.1 拒绝旧客户端、presentation EN/ZH 各 405/405 通过；260px/150% 设置·记忆页学习摘要裁切已修复；
- 个人 DevEco 重启加载最终 ZIP 后，无模型错误、选择模型直达、返回草稿保留、状态栏 Core-only 通过 Computer Use 实测。

仍未完成或未验证：

- 非实现作者独立复核、真实开发曝光、API20 运行、可归因功耗、FD 申请栈、服务卡片真机渲染、Windows、DevEco 262+ 和 2 小时 soak 仍需外部条件；
- 物理输入、读屏和量化对比度仍需补证。

