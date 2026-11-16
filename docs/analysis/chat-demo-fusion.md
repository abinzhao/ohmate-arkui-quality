# chat-demo 源码阅读与 QualLens 融合建议

阅读对象：[deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo)（MIT，`main` 分支，162 个文件、`src` 约 1.9 万行）。本文只依据仓库源码，不依据 README 的功能描述；每条建议都给出文件证据、落点、收益、风险与优先级。

## 结论

chat-demo 值得借鉴的不是“再做一个聊天界面”，而是三件 QualLens 目前偏弱的事：**把长任务的过程讲清楚**（工具步骤时间线、思考与正文分离、引用角标）、**让流式输出在真实设备上稳定**（按渲染耗时自适应节流、SSE 严格解码、视口与滚动处理）、**让本地数据操作可恢复**（事务式导入暂存、可重试错误分类、草稿与会话隔离）。

最值得先做的是「步骤时间线 + 引用角标」和「自适应流式节流」，它们直接改善 DSH 面板和 IDE 侧的结果阅读体验，且不改变 QualLens 的审批与证据模型。会话分支、事务式导入导出属于中等收益、中等成本。前端直连模型、把 API Key 放 `localStorage` 这类做法不适合 QualLens，应明确排除。

## 源码事实

| 观察 | 证据 |
|---|---|
| 纯静态前端，无应用后端；构建用 rspack，状态用 zustand，存储在 IndexedDB | `package.json`、`rspack.config.ts`、`src/services/chat/db.ts` |
| 消息是有分支的树：`parentId` + `selectedChildId`，展示与请求都走当前选中路径 | `src/services/chat/types.ts`、`src/services/chat/branches.ts` |
| 流式层自己实现 SSE 解码，按 WHATWG 规范处理 CRLF/CR/LF、注释保活与跨分片多字节字符 | `src/services/api/sse.ts` |
| 事件合并只保留可识别内容块，工具块按协议原样保存，续写不依赖客户端工具往返 | `src/services/chat/reply.ts` |
| 界面结构由内容块纯计算得出：思考/搜索/打开/查找步骤 + 正文 + 来源列表 | `src/services/chat/view.ts`、`src/components/messages/ReplyArea.tsx` |
| 流式渲染按“上次渲染耗时 × 2、上限 2 秒”节流，避免长回答把主线程压满 | `src/components/markdown/useThrottleMarkdownRender.ts` |
| 历史导入先写暂存 store，全部校验通过后单事务替换正式数据 | `src/services/chat/db.ts`、`src/services/chat/history/importArchive.ts` |
| 错误只做分类，文案由各场景决定；网络/限流/服务端繁忙可重试 | `src/services/api/errors.ts` |
| 附件 `file_id` 失效时重新补传并重发，退避重试有上限，收到内容块后不自动重发 | `src/services/chat/store.ts`（`reuploadInvalidatedFiles`、`waitForRetry`） |
| 移动端用 `visualViewport` 调整容器高度，阻止整页滚动但保留内部滚动与双指缩放 | `src/app/viewport.ts` |
| 会话列表只存摘要，详情缓存上限 5 个，当前/生成中/未保存会话不淘汰 | `src/services/chat/store.ts` |
| 没有单元测试或端到端测试；CI 只跑类型、lint、构建与发布 | `package.json`、`.github/workflows/pages.yml` |

## 建议融合的能力

### 1. 诊断过程的“步骤时间线 + 引用角标”（优先级 P1）

chat-demo 把一次回答拆成 `ThinkingStep`、`SearchStep`、`OpenStep`、`FindStep`、`PreambleStep` 和最终正文，正文里的 `[citation:N]` 在解析阶段就替换成带来源的角标，来源列表带站点名、发布时间与图标（`src/services/chat/view.ts`、`src/services/markdown/parse.ts`、`src/components/messages/ReplyArea.tsx`）。

QualLens 的诊断、扫描和治理报告目前以「发现列表 + 证据 id」呈现，用户需要自己拼出“先读了什么、命中了哪条规则、结论引用了哪份原文”。把 `QualityRun.evidence` 和工具调用序列投影成同样的步骤模型，可以让 IDE 面板与 DSH 卡片按时间线展示：读取工程上下文 → 扫描规则 → 读取 SDK 声明 → 复跑验证 → 结论，每个结论后面挂证据角标，点击跳到对应文件行或证据原文。

落点：`packages/dsh-plugin/src/client/results.ts` 与面板 UI、IDE 侧 `AppGalleryResultPanel` 同级的报告渲染层；数据来自现有 `report.coverage`、`findings[].evidence`、`run.attempts`，不需要新增协议字段。收益是阅读成本明显下降，尤其是几十条发现的长报告。风险是步骤过多会淹没结论，需要默认折叠中间步骤、只展开失败与高风险的步骤。

### 2. 渲染成本自适应的流式节流（优先级 P1）

`useThrottleMarkdownRender` 记录每次提交后的渲染耗时，下一次更新至少等「耗时 × 2」，最长 2 秒，连续片段合并成最新内容；Mermaid 在流式阶段只画完整行，结束后才显示错误（`src/components/markdown/MermaidDiagram.tsx`）。

QualLens 的 Agent 事件流已经是 NDJSON，但 DSH 面板与 IDE 侧仍是“收到就渲染”。长回答或大段代码时，渲染开销会反过来拖慢事件消费，表现为进度卡顿、停止按钮响应变慢。把节流放在渲染层而不是传输层，可以在不丢事件的前提下稳定帧率；配合“流式期间不显示渲染错误”，可以避免用户看到半截 Mermaid/表格就以为出错。

落点：`packages/dsh-plugin/src/client/panel/ui.tsx`、`ui.tsx` 中的消息渲染；IDE 侧对应 Kotlin 面板。收益是可测量的：同一段 20k 字回答的掉帧与输入延迟。风险是节流过度会让“逐字输出”的观感变差，需要对短回答直接透传。

### 3. 会话分支与草稿隔离（优先级 P2）

消息树用 `parentId`/`selectedChildId` 表示版本，切换版本只改选择、不复制历史；草稿按会话 id 独立存放，切换会话时输入内容不串（`src/services/chat/branches.ts`、`src/services/chat/drafts.ts`）。`buildMessageVersions` 在版本列表未变时复用旧对象，避免流式更新重绘整段历史（`src/services/chat/branches.ts`）。

QualLens 的 `threads` 目前是线性记录，重跑诊断只能新建线程。若引入分支，用户可以保留“同一工程、同一问题、不同修复方案”的对比，而不必手工保存多份报告；草稿隔离则直接解决 DSH 面板切换工程时输入被清空的问题。

落点：`packages/agent-runtime/src/session/*`（线程存储）与 DSH 面板的会话切换。收益是复跑与对比体验；风险是存储结构与导出格式要升级，且必须保持旧线程可读。建议先只做“草稿隔离”，分支作为独立小版本。

### 4. 可恢复的错误分类与有限自愈（优先级 P1）

chat-demo 把失败分成 `http/stream/network/interrupted/protocol` 五类，再归一到 `unauthorized/insufficientBalance/tooLarge/rateLimited/serverBusy/network/other`；只有网络、限流、服务繁忙允许重试（`src/services/api/client.ts`、`src/services/api/errors.ts`）。附件失效时清掉 `serverId`、重新上传、退避重发，最多两次，且一旦收到内容块就不再自动重发，避免重复回答（`src/services/chat/store.ts`）。

QualLens 的工具调用失败目前多是一次性失败，用户只能整体重跑。把「可重试」与「不可重试」显式分类，并对“输入已变化/证据读取失败/设备暂时离线”这类可恢复错误做一次有上限的自动重试，可以显著减少无效重跑；同时保留“已产生副作用后不自动重试”的边界，避免重复安装、重复写文件。

落点：`packages/agent-runtime/src/tools/registry.ts` 与 `packages/agent-runtime/src/loop/*`。收益是稳定性与耗时；风险是重试放大副作用，必须只在只读工具上默认开启。

### 5. 事务式导入导出（优先级 P2）

历史导入把会话与附件先写入 `sessionsStaging`/`filesStaging`，全部校验通过后在一个事务里替换正式数据，失败只清暂存（`src/services/chat/db.ts`、`src/services/chat/history/importArchive.ts`）；schema 校验只保留已定义字段，未知片段丢弃而不是整体拒绝（`src/services/chat/history/schema.ts`）。

QualLens 的报告与证据包目前以文件形式导出，导入侧较弱。若支持“导入他人报告做对比”，需要同样的暂存 + 校验 + 原子替换，否则一次坏包会污染本地趋势。收益是协作与对比场景；风险是格式版本管理，必须像 chat-demo 一样显式校验版本并在失败时保留原数据。

落点：`packages/core/src/reports.ts`、CLI `report summary` 与 IDE 的报告面板。建议先做“只读导入预览”，确认无误后再落库。

### 6. 移动端视口与无障碍细节（优先级 P2）

chat-demo 用 `visualViewport` 计算容器高度与偏移，键盘弹出时输入框仍可见；阻止整页滚动但保留内部滚动区域与双指缩放（`src/app/viewport.ts`）。交互控件普遍带 `aria-label`/`aria-pressed`/`role`，主题与动效遵循 `prefers-reduced-motion`（`src/components/base/Select.tsx`、`src/components/chatInput/ChatInput.tsx`、`src/components/chatInput/VoiceButton.module.css`）。滚动采用“距底部 40px 内才跟随”的粘性策略，用户上翻阅读时不抢滚动（`src/components/messages/MessageList.tsx`）。

QualLens 的 DebugKit 面板与 DSH 移动端同样有长列表、键盘与流式输出。这三处细节可以直接转化为验收项：键盘弹出后输入框可见、用户上翻时不自动回底、动效可关闭。收益是移动端可用性；风险很小。

## 不建议照搬的部分

- **前端直连模型并把 API Key 存 `localStorage`**（`src/services/settings.ts`）：QualLens 的模型配置、凭据与审批边界已在本地配置与 TTY 审批中，不能为了简化而把密钥放到浏览器存储。
- **没有测试**：chat-demo 的 CI 只有类型、lint、构建与发布（`.github/workflows/pages.yml`），核心的 SSE 解码、分支路径、导入校验都靠人工验证。QualLens 应保留现有回归体系，只借鉴其结构与边界划分。
- **单文件巨型 store**：`src/services/chat/store.ts` 约 1094 行，承担流式、持久化、导入导出、重命名与删除。QualLens 若引入类似能力，应按“传输 / 状态 / 持久化 / 视图投影”拆开，避免再长出一个千行模块。

## 建议的融合路线

| 阶段 | 内容 | 验收标准 |
|---|---|---|
| 第一步 | 报告步骤时间线 + 证据角标（DSH 卡片与 IDE 面板共用投影） | 同一份报告在两种宿主显示一致；每条结论可跳到证据原文；长报告默认折叠中间步骤 |
| 第二步 | 渲染层自适应节流 + 流式期间隐藏渲染错误 | 20k 字流式回答下输入与停止按钮延迟可测；事件不丢、顺序不变 |
| 第三步 | 只读工具的有上限自动重试 + 错误分类展示 | 网络类失败自动恢复一次；写操作永不自动重试；失败原因可读 |
| 第四步 | 草稿隔离，随后评估会话分支 | 切换工程/会话不丢草稿；旧线程与导出格式保持可读 |
| 第五步 | 报告包导入的暂存与原子替换 | 坏包不污染本地数据；导入前可预览差异 |

## 许可与引用

chat-demo 使用 MIT 许可（`LICENSE`）。若后续直接复制其代码片段，需要在 `THIRD_PARTY_NOTICES.md` 增加来源与许可说明；本文建议的融合方式以重新实现交互与数据结构为主，不引入其运行时依赖（React、zustand、mermaid 等），避免扩大 QualLens 的前端依赖面。
