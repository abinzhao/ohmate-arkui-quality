---
intent: '为 QualLens 0.8.3 实现 Issue #95：在 DevEco、CLI、DSH 提供同样本纯规则与本机模型复核对照。'
success_criteria: '两组共用冻结证据；人工标注可复算；模型失败仍保留规则结果；三端通过原定入口和各自真实宿主验收。'
risk_level: high
auto_approve: true
branch: master
worktree: false
---

# QualLens 0.8.3 · 崩溃分析同样本对照实施计划

设计依据：[Issue #95](https://atomgit.com/qq_44924880/ohmate-arkui-quality/issues/95)、0.8.3 迭代记录与已确认的三端方案。本地基线为 `master@1ff0087`；先核对工作树，在原分支和原目录实施。运行仓库命令使用 Node 22.22.0 / pnpm 8.15.9。在批次内先建立失败证据，再实现并回归；同一问题连续两次修正无效时停在该问题，记录已知边界。

## 修订方案 · 共享引擎与外发契约

完成顺序：共享引擎与外发契约 → CLI 单例及批量 → DevEco 交互 → DSH 默认沙箱内审批 → 同一候选验收。以下旧版批次、步骤和运行证据保留为历史记录，旧 Step 8 的真实回环推理不再是新版验收条件。

| 场景 | 共享契约 |
| --- | --- |
| 纯规则 | `runCrashComparison` 不传 `review`。解析一次得到冻结的规则、证据和定位；不读取模型配置或凭据。只在规则证据完整时标记完成。 |
| 预检与授权 | `review.modelId` 选定已配置服务，由受信宿主对 `quallens.crash-review-send/1` 进行当次授权。预览包含目标来源、样本数、数据类别、逐例消息哈希和大小；计划哈希绑定工程、清单、输入、附件、配置和消息，不是可移植授权凭证。等待后整批复核身份，串行发送时逐例再核对，禁止跟随重定向或切换模型。 |
| 外发数据 | `quallens.crash-review-evidence/1`，单例消息上限 24 KiB。只含已允许的故障枚举、关键帧索引和类型、规则候选及匹配证据标记；不含日志原文、文件名、函数名、源码、附件、工程记忆或真值。Freeze 与原有确定性补证保持规则路径。 |
| 模型输出 | 模型只选择已有、具备全部必要证据的候选，或明确弃权。只核对结构化选择和证据引用，说明与验证建议由本地规则生成。单例最多 45 秒、一次请求；批量规则加复核总预算 15 分钟，保留完成或已尝试的记录。 |
| 报告和兼容 | `quallens.crash-comparison/2` 支持未请求复核、待批准、拒绝、失效、取消和服务失败等状态；保留规则结果。共享报告读写兼容 `/1`。保留旧回环入口作为兼容路径；新契约逐端接入，不能以共享自动化取代真实服务和宿主验收。 |

本批验证：共享专项 15/15，模型适配 14/14，原诊断 36/36，离线隐私 3/3，原 CLI 52/52、Bridge 4/4、DSH 63/63。外发内容使用合成夹具检查三种远端适配的实际请求投影，未访问真实模型服务；新版三端接入、宿主原生审批和独立准确率比较仍待验证。

## 修订方案 · DevEco 与 DSH 接入

- DevEco 通过 `crash.review` 接入共享报告与请求专属审批。首次导入强制本地规则；分析结果页只保留专用模型复核入口。核对模型、外发类别及样本数后才可允许发送，原报告独立保留。取消、重跑与导出仍绑定导入报告和输入世代。
- DSH 优先探测 `crash-compare/v2`。不传模型只跑规则；传模型时，用宿主沙箱服务包装实际 PTY 参数，在原生允许一次后才回复该终端的当次请求 ID。读取报告仅投影聚合信息；只读模式不留档。受限沙箱缺少完整后端时拒绝复核，不采用无沙箱终端。旧 CLI 保留原兼容路径。
- 验证范围：Bridge 实际 stdio、DSH SDK 流程与 CLI 真实终端覆盖批准、拒绝、取消、变化失效、摘要和回读。已用安装版 DSH 0.3.0-rc.4 的沙箱与 PTY 服务实测 `workspace-write` 拒绝、失效、批准和 `read-only` 批准四种路径，使用本地 HTTP 夹具并检查只读不留档。安装版后端验证不等于 Desktop 审批卡片验收。
- 中间批次结果：Bridge 4/4、旧协议 1/1、共享对照 15/15、离线隐私 3/3、DSH 65/65，CLI 真实终端专项和 `pnpm check` 通过。Gradle 原生单测 28/28、组件验收与插件构建通过；隔离 DevEco 工具窗按当时产物验证了本地导入、审批、取消、重跑、宽窄两档、导出和副本失效。最终状态以候选验收记录为准。

## 修订方案 · 独立 CLI 接入

- 单例和批量均默认只跑规则。选模型后，交互终端确认当次请求 ID；非交互调用先用 `--plan` 预览，再以相同参数提交整串 `--confirm-plan`。计划绑定输入、规则、知识、运行时和配置的身份，包含凭据引用身份但不包含凭据值。更换输入或范围后旧计划不发出请求；原规则结果仍返回。
- `--output` 显式导出 JSON 或 Markdown；`--save` 留存规则报告或批准后完成的对照记录；`show` 兼容两版同工程摘要。DSH 专用参数不能搭配独立 CLI 的非交互确认，旧数字回环协议仅作为 DSH 兼容路径保留。

## 候选验收 · 2026-12-23

Issue #95 的三端入口已实现。以下结果对应本地候选，包内版本仍为 `0.8.2`；没有改动正式发行状态。验证基线为 `master@1ff0087` 上的当前实现，产品运行时源码摘要为 `8c229502261d434809696b31d2259bed35a8401ea2ce403dce39eca8b9e73bb3`。

| 验收项 | 结果与证据 |
| --- | --- |
| 共享契约与回归 | `pnpm check` 通过；`pnpm test:all` 61/61 个入口通过，1096 通过、8 个未启用的条件子用例、0 失败。共享对照 15/15、Bridge 4/4、DSH 65/65、离线隐私 3/3。覆盖规则和复核共用冻结证据、外发白名单、模型输出约束、错误与取消降级及按冻结分母计分。 |
| 独立 CLI | 自动化走查真实终端允许和拒绝、非交互预览与确认、输入变化零外发、JSON/Markdown 导出、两版摘要回读。离线安装候选 TGZ 后，用一份合成 Native 崩溃清单验证官方 DeepSeek：规则、未确认及旧计划均零请求；正确计划仅发 1 次、965 字节，HTTP 200，模型约 962 ms。规则组与模型组均选择 `NATIVE-SIGABRT`，样本身份及定位相同。响应模型 ID 为 `deepseek-flash`，无可核对的独立模型版本，报告记为未知。1/1 仅用于确认执行链路，不作准确率结论。 |
| DevEco 停靠工具窗 | 用候选 ZIP 在原 `packages/QualLensDebugKit` 工程运行 `pnpm run test:host --live-host --crash-compare-focus --plugin-zip=<候选 ZIP>`，DevEco Studio `26.0.0.821` 通过。使用本机 HTTP 夹具，实际核对拒绝、批准、取消、重跑、宽窄两档、JSON/Markdown 导出、导入副本变化和原报告保留；临时设置已恢复。原生 Kotlin 单测 28/28。 |
| DSH 安装及原生后端 | 安装版 `0.3.0-rc.4` 在隔离 Headless 配置离线安装并组合候选。通过实际 `LocalSandboxProvider` 和 `LocalSubprocessRuntime` 跑通 7 个场景：纯规则、拒绝、输入失效、取消、允许、只读允许、HTTP 503。六次真实 PTY 全程采用完整沙箱；批准前零请求，只读零留档，失败保留规则摘要，留档可回读。审批决定由验证器提供，会话投影不含原始日志、路径或逐例结果。 |
| 同源分发 | `pnpm build:dist` 成功，分发专项 `pnpm test distribution.mjs` 5/5；CLI、DevEco、DSH 中 `quallens.mjs`、压缩知识库和重型工具元数据逐项 SHA-256 相同，四件套均匹配候选校验清单。 |
| DSH Desktop 启动与审批卡片 | **通过。** 外层 `sandbox-exec` 曾导致渲染进程初始化失败；独立启动保留 Chromium 原生沙箱，`pnpm run test dsh-desktop-smoke.mjs --live-host` 通过。同一候选 TGZ 在 Desktop `0.3.0-rc.4` 的一次性配置离线安装，在原验证工程的“工作区内修改”模式通过下列 4 个场景。 |
| 独立业务准确率 | **未验收。** 未发现针对当前候选的合格非作者冻结盲样和签署记录。自建样本与既有运行记录只作回归。需由非实现者先按[独立复核约定](../independent-review/README.md)冻结未曝光样本及人工真值，再用同一清单运行两组，由复核人核对分母和报告并签署。 |

### DSH Desktop 原生交互补录

会话驱动和故障复核均使用本机回环夹具，只处理一条合成日志。实际卡片显示目标地址、所选模型、1 例、三类证据及本地保留范围，批准前没有复核请求或留档。

| 实际操作 | 复核请求 / 新报告 | 宿主审计与结果 |
| --- | --- | --- |
| 点击“拒绝” | 0 / 0 | `rejected`，会话返回规则摘要和未批准提示。 |
| 点击“允许一次” | 1 / 1 | `allowed-once`，只向选定的端点发送结构化摘要；会话返回报告 ID 和合计。 |
| 按 ID 回读摘要 | 0 / 0 | 同一工程、同一报告 ID、计数一致；不传入日志正文、路径或逐例结果。 |
| 批准后点击“停止生成” | 1 / 0 | 请求已到回环服务。桌面显示“已停止”，宿主审计为 `aborted/user`；等待服务延迟约 7 秒尝试返回后，未生成报告或回写成功状态。 |

首个未能归因到测试按钮动作的放行请求单独记账，不计入上述用例。隔离桌面及夹具均已停止，原验证工程的配置已恢复、测试日志和自产报告已清理。脱敏回执和实际卡片截图为 `build/issue95-candidate-q8ITWg57/dsh-desktop-approval.json`、`dsh-desktop-approval.png`。

候选的完整 SHA-256 见本地 `build/issue95-candidate-q8ITWg57/artifact-identity.json`。当前运行时入口摘要 `fe1dabadc31de3327739762aace9d726cefedef6b81b211320f16ff6b572ff96`；知识库摘要 `4dbf903cb42d378d89c4581eaa1c47f5ee07abfb880763fb7d278ce6a7f6045c`。真实桌面验收不替代独立业务准确率。

## 历史批次与执行步骤

以下为旧回环方案及过程记录；出现口径冲突时，以前面的修订方案和候选验收为准。

| 批次 | 工作范围 | 进入下一批的条件 |
| --- | --- | --- |
| B0：基线 | 原分支、既有改动、崩溃与 DSH 回归 | 保存命令和结果；既有失败有证据，不混入当前实现 |
| B1：共用引擎与 CLI | 冻结证据、模型复核、评分、报告、单例及批量 | 专项回归通过；真实本机模型取证独立登记 |
| B2：DevEco | 当前故障单例、受控输入、结果页和导出 | Bridge / 原生回归通过；隔离 DevEco 停靠工具窗走查 |
| B3：DSH | 独立工具、单次授权、本机小批量和报告摘要 | 插件与 CLI 组合通过；在目标宿主验证授权、不泄露与降级 |
| B4：交付验证 | 全量回归、兼容、使用文档和证据对账 | 三端均有实际结果；未验证项保留为未验收 |

基线实测：`pnpm test diagnosis.mjs` 36/36、`pnpm test report-compare.mjs` 2/2、`pnpm test:dsh` 60/60，均退出 0，无跳过；使用 Node 22.22.0，关闭默认模型。本轮只验证现有行为。

B1 开发验证：对照专项 6/6、CLI 52/52、原故障诊断 36/36、问题包与符号 8/8、模型适配 14/14、离线脱敏 3/3、历史报告比较 2/2，`pnpm check` 通过。HTTP 夹具已覆盖请求和导出；真实本机模型（Step 8）待验收。

B2 验证：Bridge 4/4、旧协议 1/1、Kotlin 单测通过。隔离 DevEco 停靠窗实测通过：选择本机模型、取消与重跑、宽窄布局、JSON/Markdown 导出、导入副本变化拦截、原报告保留。模型为本机 HTTP 夹具。

B3 验证：DSH 63/63、CLI 52/52、离线隐私 3/3；真实伪终端确认拒绝或批准后输入变化均产生零模型请求。候选内置 CLI 声明 `crash-compare/v1`。安装版 DSH 0.3.0-rc.4 的 Desktop 配置仅由 Electron 管理；未安装到日常宿主，Desktop 审批走查（Step 14）待验收。

实机复验：`pnpm test:all` 61/61 个入口通过（8 个需额外现场的条件用例跳过），Kotlin 28/28，`pnpm check` 通过。临时目录打包并运行分发测试 5/5；DevEco、CLI、DSH 的运行时与知识资源同源。隔离 DevEco 停靠窗用本机 HTTP 夹具复验通过。

待验收：本机回环模型列表接口返回 HTTP 401，未取得可核验的真实推理结果（Step 8）。用安装版 DSH 0.3.0-rc.4 的内置判定核对候选 TGZ，兼容、无豁免；隔离桌面启动时 Electron 沙箱初始化和单例套接字创建失败，未进入审批界面（Step 14）。Step 16 仅通过自动化和分发验收。

### 旧版执行合同

- **依赖和责任**：Core 负责解析、定位、候选和校验；Contracts 定义版本化数据；Runtime 负责显式选择本机模型、批量编排与评分；DevEco 通过 Bridge 读取能力并发异步请求，CLI 直接使用 Runtime，DSH 通过 CLI 的 JSON 契约接入。DSH 不依赖内部包，三端不另算分。使用现有模型适配器、配置、任务、审批和导出机制，不新增依赖。
- **输入和身份**：单例接受现有故障日志和受控问题包。批量清单 `quallens.crash-compare-manifest/1` 记录 `caseId`、工程相对输入路径、可选附件及可选人工标注（预期机制、实际修复位置、复测依据）。拒绝重复 ID/内容、越界路径和符号链接，复用原导入及单包解压限制。初始预算：清单 ≤256 KiB，CLI 每批 ≤100 例、合计输入至多 128 MiB、总计最多 15 分钟；DSH 每批 ≤5 例，批准后执行预算 5 分钟。已准入后不可读、损坏和取消的样本留账。按原件、已采纳附件及有效上下文内容哈希固定样本，按分析实现、故障规则、知识库及有效配置固化运行身份，不使用包含模型身份的旧 `QualityRun.inputHash` 直接配对。一个任务锁定一个模型配置；支持记录服务/模型实际版本，读取不到时标为未知。
- **模型边界**：规则首选、触发位置和必要证据先冻结。模型只能选择已有候选，输出必须携带该候选必要证据；不得改变定位、采纳自由文本为业务根因或据此执行修复。只允许显式选择 `local` 数字回环配置，禁重定向、不回退远端、不读取远端凭据。真值、原始日志、问题包或附件原件、工程记忆及模型原始回复不向模型或 DSH 对话传送；本机模型只收到允许的脱敏结构化证据。已有规则限定为本地确定性处理的补证路径继续只跑规则，并记明原因。验证真实服务前，用无敏感夹具在隔离环境验证请求数据；数字回环只证明客户端目标，本机服务本身需通过断外网实跑确认。
- **状态、计时和评分**：区分模型成功、超时、不可达、无效输出、证据或策略跳过、取消、预算未运行。模型单例复核暂按 45 秒总预算（含有界重试），按单调时钟分别记录规则耗时和模型额外耗时；增强组总耗时为两者之和，P50/P95 报告样本数，耗时缺失不记 0。批量默认串行并设总期限；停止后保留已完成记录。只有冻结标注才能判断首选机制命中，报告分母固定为有可评分真值的已准入样本，失败和未运行不得悄悄剔除，规则兜底不计为模型命中。单列改对、改错、改判后仍错、未改判及规则候选未覆盖。实际修复位置只做人工核对，未标注行只显示差异。内部自测不宣传为独立盲评。
- **入口和报告**：新增 CLI `quallens crash compare --input <日志> --model <配置ID>`，批量以 `--manifest <清单>` 代替 `--input`；支持显式 JSON / Markdown 导出。版本化报告 `quallens.crash-comparison/1` 用同一份数据投影；旧 crash 归档、旧命令和默认规则行为保留。处理完成、部分完成、错误和取消按现有 CLI 语义（0/2/1/130）；模型命中率本身不决定退出码。
- **DSH 执行边界**：独立 `quallens_crash_compare` 工具；本次运行须原生允许一次，授权绑定项目、CLI 请求、清单/样本身份及模型配置。会话输出仅允许状态、聚合计数、耗时和本地报告 ID，禁回传路径、逐例明细、原始 stdout/stderr、提示词或模型回复。受管目录中仅保存本次显式运行的报告；同工程按 ID 读摘要，浏览完整报告需在本机操作。旧 CLI、宿主缺审批/子进程能力或回环受阻时明确降级到提示使用本机 CLI；不关闭沙箱、不扩大权限。
- **验收和范围**：维护者按下列命令复核。功能通过以规则对照、隐私、失败保护与三端走查为准，不预设本地模型必须比规则准。业务准确率仍需合格的独立盲样。Debug Kit HAR、Hvigor、远端模型和旧诊断行为无新增功能。计划不包含发布、远端推送或提交。

## Steps

- [x] **Step 1: B0 · 记录实现前基线**
action: 核对 AGENTS.md、CLAUDE.md、git status --short --branch、git diff 与当前版本；记录诊断、归档比较及 DSH 专项输出和退出码，不覆盖已有改动。
loop: false
verify: pnpm test diagnosis.mjs && pnpm test report-compare.mjs && pnpm test:dsh
gate: auto

- [x] **Step 2: B1 · 建立共享合同失败用例**
action: 新增 packages/QualLensDebugKit/validation/crash-comparison.mjs，将其登记在同目录 run.mjs 与 coverage.json。用合成日志和可控本机模型替身断言两组共享证据身份、只解析一次、模型不能改定位，并覆盖规则组零模型调用；第一条断言检查 Core 比较入口存在，失败标识为 CRASH_COMPARE_CONTRACT_RED。
loop: false
verify: 'output=$(pnpm test crash-comparison.mjs 2>&1); code=$?; test "$code" -ne 0 && printf "%s\n" "$output" | grep -q "CRASH_COMPARE_CONTRACT_RED" || { printf "%s\n" "$output"; exit 1; }'
gate: auto

- [x] **Step 3: B1 · 冻结证据与公开报告类型**
action: 在 packages/contracts/src/crash-comparison.ts 定义清单、报告、状态与身份字段，通过 packages/contracts/src/index.ts 导出；在 packages/core/src/crash.ts 拆出确定性分析和候选复核，普通 crash 仍用原封装。新增 packages/core/src/crash-comparison.ts 按同一份冻结数据生成两个结果，复用现有导入、证据校验及符号还原。
loop: until 同输入与旧诊断专项通过
max_iterations: 2
verify: pnpm test crash-comparison.mjs && pnpm test diagnosis.mjs
gate: auto

- [x] **Step 4: B1 · 分类处理本机模型结果**
action: 在 packages/agent-runtime/src/providers/index.ts 和 packages/core/src/crash.ts 传递可判定的超时、连接失败、无效响应与中止原因，保留旧分析的兼容字段。在 crash-comparison.mjs 覆盖重定向拒绝、仅回环、禁远端回退、取消、缺证跳过、规则结论保留和 45 秒总期限（用可控时钟缩短测试）。
loop: until 本机限制与降级回归通过
max_iterations: 2
verify: pnpm test crash-comparison.mjs && pnpm test providers.mjs && pnpm test offline-privacy.mjs
gate: auto

- [x] **Step 5: B1 · 批量编排并复算评分**
action: 在 packages/agent-runtime/src/evaluation/crash-comparison.ts 组装显式模型配置与串行批量。复用 packages/core/src/evaluation.ts 的证据及机制判定，报告同时给出配置、规则、知识和样本身份。增加改对、改错、错改、缺真值、候选未覆盖、超时计分、取消剩余行、P50/P95 与端到端计时的夹具。
loop: until 逐例评分、分母和计时可复算
max_iterations: 2
verify: pnpm test crash-comparison.mjs
gate: auto

- [x] **Step 6: B1 · 接入 CLI 单例和批量**
action: 在 packages/cli/src/arguments.ts 注册 crash compare；在 packages/cli/src/crash-compare.ts 校验单例/清单互斥、路径、大小、模型配置及预算，调用 Runtime；由 packages/cli/src/index.ts 分派。测试正常、部分失败、输入错误和取消退出码，保证 JSON stdout 单一合法文档，普通 analyze、crash analyze、report compare 不变。
loop: until CLI 正反向和旧命令回归通过
max_iterations: 2
verify: pnpm test cli.mjs && pnpm test report-compare.mjs
gate: auto

- [x] **Step 7: B1 · 导出与摘要回读**
action: 在 packages/cli/src/crash-compare.ts 与 packages/cli/src/render.ts 加入 Markdown/JSON 投影和显式导出。在 packages/agent-runtime/src/evaluation/crash-comparison-artifacts.ts 实现有界的受管报告原子写入、按报告 ID 验证工程归属及摘要回读；失败不覆盖原件或旧报告。CLI 增加 crash compare show，并给支持能力的 CLI JSON 版本响应添加 crash-compare/v1 标记；旧响应仍可读。用夹具验证损坏、跨工程、取消与误覆盖。
loop: until CLI 导出、摘要和兼容测试通过
max_iterations: 2
verify: pnpm test cli.mjs && pnpm test crash-comparison.mjs
gate: auto

- [ ] **Step 8: B1 · 核验离线和真值隔离（旧验收口径，已由修订方案替换）**
action: 先审阅实际模型请求和报告字段，只用脱敏夹具；随后在已安装的实际本机模型上、禁止外网条件下串行跑完同一批样本，记录模型可核对版本、耗时、样本数和规则/模型状态。模型或可核验样本缺失则标记未验证；不安装、不下载、不上传。
loop: false
verify:
  type: human-review
  check: '检查请求字段与脱敏记录；核对实际运行回执及模型端点、断外网条件和分母，不能把夹具当作本机模型实测或独立盲评。'
gate: human

- [x] **Step 9: B2 · 接入 DevEco 的 Bridge 请求**
action: 在 packages/core-bridge/src/main.ts 添加独立 runtime operation crash.compare，复用现有身份检查、进度及取消，锁定同工程内已导入的证据。以 packages/QualLensDebugKit/validation/protocol-2.0.mjs 和 bridge.mjs 补齐错误身份、取消、晚到结果与旧协议回归；避免将完整批量或原始输入返回 IDE。
loop: until Bridge 终态与旧协议回归通过
max_iterations: 2
verify: pnpm test bridge.mjs && pnpm test protocol-2.0.mjs
gate: auto

- [x] **Step 10: B2 · 实现原生工作台入口和结果**
action: 在 adapters/deveco/src/main/kotlin/io/quallens/ui/WorkbenchController.kt、同目录 FaultPanels.kt 和 ../service/QualLensProjectService.kt 增加当前故障对照入口、只含本地模型的选择、独立运行状态及结果。复用同一 ui 目录 CrashSourceController.kt 的源码跳转和 ReportExportController.kt 的显式导出模式；按任务 ID、工程和源码世代回填，宽窗并排、窄窗堆叠。在 adapters/deveco/src/test/kotlin/io/quallens/ui/CrashComparisonTest.kt 断言证据已变或报告切换时不会误覆盖当前结果。
loop: until Kotlin 回归与主流程断言通过
max_iterations: 2
verify: pnpm test:ide && pnpm test bridge.mjs
gate: auto

- [x] **Step 11: B2 · 实际 DevEco 停靠工具窗走查**
action: 在 packages/QualLensDebugKit/validation/ide/HostToolsCheck.java 和 validation/host-tools.mjs 增加实际宿主的点击断言；隔离 DevEco 中核对宽窄窗、单例启动、取消、重跑、导出、导入快照变化及原报告保留；源码世代变化由原生回归覆盖。使用本次专用产物，结束恢复隔离宿主状态。
loop: false
verify: pnpm run test:host --live-host --crash-compare-focus
gate: auto

- [x] **Step 12: B3 · 绑定 DSH 单次授权和 CLI 执行**
action: 在 packages/dsh-plugin/src/tools.ts 和 service.ts 加入 quallens_crash_compare；在 packages/cli/src/crash-compare.ts 和 approval.ts 复用真实 TTY 的批准回传，批准前固定工程、样本/清单及选择的本机模型，不接受模型自批或重用已消费请求。DSH 限制小批量，登记任务 ID 以接入既有取消；旧 CLI 缺 crash-compare/v1 只禁用新工具。
loop: until 授权、取消和兼容测试通过
max_iterations: 2
verify: pnpm test:dsh && pnpm test cli.mjs
gate: auto

- [x] **Step 13: B3 · 限制会话输出并支持查摘要**
action: 在 packages/dsh-plugin/src/normalize.ts 增加摘要白名单投影，在 operations.ts 注册运行和查摘要动作。报告 ID 只解析当前工程受管记录；源路径、逐例字段、stdout/stderr、模型原始答复及异常中的任意字符串不得进入会话工具结果。用包含标识串的夹具校验正常、超时、宿主能力缺失、拒绝、中止和报错路径。
loop: until DSH 隐私和回读专项通过
max_iterations: 2
verify: pnpm test:dsh && pnpm test offline-privacy.mjs
gate: auto

- [x] **Step 14: B3 · 审阅授权链并验目标 DSH 宿主**
action: 执行 pnpm build:dsh 生成同源 DSH 候选，在隔离目标宿主验证允许一次、拒绝、取消、不支持回环、报告回读、旧 CLI 及缺宿主能力；审查批准前零模型调用，批准后只调用选定本机服务，逐个核对会话观察值不含明细。不修改用户日常宿主配置；宿主不具备条件则登记未验收。
loop: false
verify:
  type: human-review
  check: '核对实际 DSH 宿主、插件/CLI 身份、授权交互及模型观察内容；分别保留允许、拒绝、取消和失败关闭的证据。'
gate: human

- [x] **Step 15: B4 · 补齐三端使用说明**
action: 更新 docs/user/cli.md、docs/user/ide-plugin.md、docs/user/dsh-plugin.md 及 AGENTS.md 对应产品约束；示例只使用合成日志、项目相对路径与占位模型配置，解释评分边界、实际修复位置、本机服务及授权降级。保留工作区 0.8.3 迭代记录的简短发行条目。
loop: until 文档与命令契约一致
max_iterations: 2
verify: pnpm check && git diff --check
gate: auto

- [x] **Step 16: B4 · 全量回归、同源分发和交付对账**
action: 跑完整 Node/SDK 回归、Kotlin 原生测试与分发检查；核对 IDE 与 DSH 随附运行时包含同一 Core/CLI 与知识版本。审阅最终差异和本次产物，单列真实本机模型、DevEco、DSH 通过或缺证；清理本次临时文件，保留最小可复核证据。
loop: false
verify: pnpm test:all && pnpm test:ide && pnpm test distribution.mjs && git diff --check
gate: auto
