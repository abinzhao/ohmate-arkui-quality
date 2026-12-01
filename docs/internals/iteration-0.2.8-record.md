# QualLens 0.2.8 执行与验收记录

[迭代清单](iteration-0.2.8.md)定义范围。按任务记录实现、逻辑验证、模拟器验证和个人宿主回归；没有对应证据的项保留为待执行。独立评测的准入、签署与结果单列。本记录不保存原件、设备标识或凭据。

## 2026-12-01 · 0.2.8 候选冻结与发行准备

- 版本事实源更新到 0.2.8，源码身份 `30f06353…`（1450 份文件）。四件套：DevEco ZIP `6b3340d3…`、HAR `08d66acc…`、CLI `c02489d9…`、DSH `4da950d9…`，大小分别为 15049719、747228、13303866、11240505 字节。
- 完整回归 46 个入口、702 项：695 通过、7 项条件跳过、0 失败；无 SDK 回归 33 个入口通过、13 个需 SDK 入口未执行。唯一验证工程 28 个示例通过、2 个明确不支持；hmCommunityApp 171 个通过、93 个不支持，两组失败和未验证均为 0，类型错误负向对照通过。
- JinYeYue（139 文件、80 条发现）和 hmCommunityApp（267 文件、223 条发现）只读观察完成，扫描错误 0；无独立人工真值，不计发现率。
- API20 模拟器 6.0.0.48 安装当前 HAP 后，`device-switch.mjs --live-device` 通过 19/19、无跳过，覆盖环境切换、下次启动配置、Mock 四态、过期结果、日志、性能、网络、问题包选择器、崩溃前会话与恢复默认；结束后模拟器恢复 `stopped`。
- `acceptance:proof` 记录故障库 158 条、60 个直接机制；`acceptance:refresh` 与 `acceptance:status --write` 后矩阵一致性通过，独立真实工程评测仍失败，P0 总出口仍不完整。`release:receipt` 与 `release:check` 通过。API26 覆盖安装、个人 DevEco/DSH 宿主和独立评测仍未验证。
- 已推送提交 `8b98001` 到 AtomGit `master`，创建 `v0.2.8` Release 并上传四件套；回下载四个附件核对 SHA-256 与发行回执一致。正式材料已同步为 0.2.8：作品介绍 PPTX/PDF 24 页、作品说明 Markdown/PDF 11 页、材料 ZIP 与核对记录；0.2.7 文件移入 `存档/`。
- 发行 CLI TGZ 离线安装后返回 `0.2.8`，规则目录 158 条/60 个机制；用该包重放两份真实 API20 故障日志，均得到 `conditional` 方案和 `attached` 设备回执，退出 `0`。
- API26 专用模拟器仍安装旧 `0.2.3`；当前 0.2.8 HAP 覆盖安装再次返回 `9568332 install sign info inconsistent`，未卸载旧应用、未生成签名，模拟器已恢复 `stopped`。API26 同签名覆盖安装仍缺候选 HAP。
- 另启干净的 `QualLensApi26Compact`（API26、未安装应用）尝试运行当前 HAP，安装返回 `9568288 insufficient disk memory`；该实例 `/data` 仅 1.8G、剩余 413M，日志目录无删除权限。未改动系统应用，模拟器已恢复 `stopped`。这是模拟器存储限制，不是签名或产品回归结论。

## 2026-12-01 · API20 不可调用值与 BusinessError 设备复测

- D4：在隔离探针（既有 API20 工程副本）新增两类基线：把数值当回调调用，以及 `@ohos.file.fs.statSync` 读取沙箱内不存在的文件。专用 API20 模拟器冷启动、安装本批 HAP 后，逐例先触发系统 jscrash，再在同一触发输入、正常输入和额外负例上复跑；每例观察 6 秒，未新增目标包故障日志，应用仍可响应，随后恢复模拟器为 `stopped`。
- 真实日志分别为 `TypeError: 42 is not callable`（`BoundaryCases.ets:6:3`）和 `Error: No such file or directory` + `Error code:13900002`（`BoundaryCases.ets:20:10`）。后者暴露匹配缺口：API20 faultlog 把业务错误码写在独立的 `Error code` 字段，消息不带 `BusinessError <码>:` 前缀，旧规则因此不分类。现改为：错误名为 `Error`/`BusinessError`、存在数字错误码与非空消息时成立；消息内嵌 `BusinessError <码>:` 时仍要求与独立错误码一致，冲突或缺少错误码仍拒绝。日志正文原样保留，不合成前缀。
- 修复后 `pnpm test diagnosis.mjs` 34/34、`pnpm test repair.mjs` 通过；重建 CLI 重放两份真实日志，均得到 `conditional` 修复计划并把首选源码帧定位到 `BoundaryCases.ets`，设备回执为 `attached`、静态复扫保持 `not-run`，命令退出 `0`。回执分别绑定 HAP SHA-256 `eb482a...`、日志 SHA-256 `abfce5...`/`6a934e...` 和三类输入哈希；报告写明“记录通过，未独立验证”和“故障构建与当前源码对应关系未核对”。
- 本轮是已知隔离探针的设备复跑，不计独立评分；仍缺静态规则复扫回执导入、个人 DevEco/DSH 宿主验收，D4 保持部分完成。

## 2026-12-01 · BusinessError 错误码首屏

- D4/API20：真实 `Error code:13900002` 日志在 HTML 分析结论和 Markdown 日志事实中显示错误码，DevEco 顶部错误行附 `code 13900002`；无错误码日志不新增该行。`pnpm test diagnosis.mjs` 35/35、`node scripts/gradle.mjs unitTest`、`pnpm test:all` 46/46、`pnpm check`、`git diff --check` 通过。
- 错误码含义仍来自本地知识库，不证明业务根因；未做个人宿主视觉走查。

## 2026-12-01 · 静态复扫回执关联

- D4：`analyze` 新增 `--static-rescan`，直接关联 `quallens fix verify` 的 `quallens.fix-verification/1` 回执。回执的 `file` 必须等于报告候选文件，`afterHash` 必须等于当前源码；`stale`、文件不符或源码变化均拒收。关联后静态与设备阶段分别显示，静态阶段记录规则、修复前后发现数和是否消除，不证明运行时行为或业务根因。
- 用核心 `verifyFix` 生成真实回执（`ARKUI-DUPLICATE-ATTRIBUTE`，1 → 0）并重建 CLI 端到端复验：`--static-rescan` 返回 `attached`、`reported-cleared`，命令退出 `0`，报告显示“未独立验证”；在回执生成后改动源码，同一命令返回 `rejected`/`stale` 并退出 `2`。DSH 与 DevEco 修复卡片改为分别显示静态复扫和设备复测，静态回执附规则与前后计数。`pnpm test diagnosis.mjs` 35/35、`pnpm test cli.mjs` 36/36、`pnpm test:dsh` 41/41、`pnpm test bridge.mjs`、`node scripts/gradle.mjs unitTest`、`pnpm check`、`git diff --check` 通过。
- 本轮未把静态回执附到 API20 设备崩溃报告，也未在个人 DevEco/DSH 选择回执；D4 仍为部分完成。

## 2026-12-01 · 同源四件套重建（静态复扫）

- X3：`pnpm build:dist` 成功，源码身份 `690199b8…`（1450 份文件）。四件套 SHA-256：DevEco ZIP `37ba08…`、Debug Kit HAR `f3f2bb…`、CLI TGZ `6cd392…`、DSH TGZ `83b625…`，`shasum -c SHA256SUMS` 4/4 通过；CLI 包内运行时含 `--static-rescan`，DSH 包内含静态回执字段与展示。工作包仍标 0.2.7。
- `pnpm release:check` 退出 1：`MATRIX_ARTIFACT_STALE:har/cli/cli-runtime/dsh`、`ACCEPTANCE_STATUS_FAILED`；`pnpm acceptance:check` 退出 1：`PRODUCT_SOURCE_CHANGED`、`SAVED_MATRIX_STALE_OR_MISSING`、`independent-real-project: failed`、`p0: incomplete`。未刷新矩阵或回执，未冻结或发布。

## 2026-11-30 · 多页采集中途拒签即停止

- C1/Y1/Y9：抓图与设计核验在首次启动成功、返回首屏后自动重启遇到 `9568332` 时，停止后续页面和主题采集，返回失败并提示使用同签名 HAP。抓图保留拒签前的截图；设计核验保留诊断摘要，但不写入本次验收证据。中途重启不重复传卸载标志。
- 先复现旧逻辑把中途拒签标为 `incomplete` 并继续导航。修复后 `pnpm test toolchain.mjs` 45/45、`pnpm check`、`git diff --check` 通过；两条路径均停止发出下一页点击、截图或布局查询。使用此前实测错误格式驱动本地替身，未操作 API26 设备；未收到同签名 HAP，未重打四件套。

## 2026-11-30 · 独立 Freeze 采样的 SDK 版本试编

- D2/H2：本机 Native SDK 的 `hidebug/hidebug.h` 声明 `OH_HiDebug_RequestThreadLiteSampling` 自 API22 起可用，可指定当前进程的目标线程，调用线程会阻塞至完成。该接口还可能返回设备不支持或资源不可用。API20 的 `OH_HiDebug_BacktraceFromFp` 从传入的帧指针回溯，本身不提供按 TID 获取另一线程的帧指针，不能替代独立线程采样。
- 用随 SDK 的 OHOS Clang 15.0.4，对同一个 C 调用按 `aarch64-linux-ohos` 目标执行 `-Werror=unguarded-availability -fsyntax-only`：API20 无版本保护明确退出 `1`，使用 SDK 自身采用的 `__builtin_available(ohos 22.0.0, *)` 后退出 `0`；API22 和 API26 直接调用均退出 `0`。这证明编译兼容边界，未验证设备返回、采样时刻或事故关联。
- API20 已知系统命令未取得独立线程栈，不能把 API22 接口接入当作 API20 解法。本轮不改 HAR、未引入 Native 依赖、未启停模拟器。API26 可在签名条件满足后评估离主线程采样；同事故独立附件、API26 覆盖安装和设备行为继续待验证。

## 2026-11-30 · 同源四件套与已知故障包回归

- X3：产品源码摘要 `a5e915d64667b681e6713b173112492627a2fe36dad5a4a79daaccc7100a187f`（1,449 个文件）。`pnpm build:dist`、四件套 SHA-256 4/4、`pnpm test:all` 46/46（无 SDK 集成跳过）、`pnpm check`、`git diff --check` 通过。CLI、DSH 与 DevEco 包内 CLI 和知识索引逐字节一致。
- D1/D2：以该批 CLI TGZ 重放九份已知问题包，模式 9/9、HTML 首屏日志参考 8/8、原件 SHA-256 不变 9/9，报告均因证据不完整退出 `2`。另重放 API20 系统原件及构建凭据，保持 L103/L839 两份同期栈、`changed`、`capture-proof`，业务根因未确认。以上不进入独立评测。
- X1/X4：个人 DevEco 安装的主 JAR 与本批插件不同，本轮未重启或替换。`pnpm release:check`、`pnpm acceptance:gate` 均退出 `1`，矩阵、P4 与发行回执未绑定到本批源码及产物，独立评测未通过。产物仍标 `0.2.7`，未冻结或发布。

## 2026-11-30 · 实采 Freeze 构建凭据的 DevEco 导入对照

- D2：隔离 DevEco 使用真实 API20 系统原件，原报告即识别两份栈且判为 `changed`。「选择构建凭据」先提交错误的采样哈希，返回 `proof-mismatch`，未采纳构建；再提交原采集凭据，报告标记 `capture-proof`，构建标识与凭据相同。新报告均保留原两份采样和比较结论，无新增附件采样，业务根因未确认；原件 SHA-256 未变。
- 用 `QUALLENS_FREEZE_PROOF_ORIGINAL`、`QUALLENS_FREEZE_PROOF_JSON` 指定本地只读输入，`pnpm test:host --live-host --freeze-supplement` 实测通过。`pnpm check`、`git diff --check` 通过，锁文件无残留。个人 DevEco 本轮验证到打开及关闭系统文件选择器，未成功选取原件，不计作个人宿主补证通过；仍未取得同事故独立第二附件。
- 不传实采输入的原有宿主场景也通过：受控错进程附件被拒，同事故夹具从 1 份补到 2 份。该夹具仅用于回归。

## 2026-11-30 · Quick Fix 源码保护负向走查

- A3：隔离 DevEco 在同一文件实扫出重复属性和深层嵌套。深层嵌套标为手动处理且不提供自动修复候选。预览后编辑，旧计划被拒且不启动复扫；重新扫描后可应用新计划并保留先前编辑；应用后再次编辑，精确撤销拒绝覆盖。每个拒绝分支均逐字比对文档。
- 首轮宿主执行已写出 `PASS`，但检查进程先读取到空文件而失败。验收工具改为先写完整回执再以原子重命名发布。`pnpm test:host --live-host --quickfix` 随后连续 3/3 通过；`pnpm check`、`git diff --check` 通过，夹具和锁文件无残留。没有修改产品实现；个人 DevEco 的通知与现场交互仍待确认。

## 2026-11-30 · Quick Fix 复扫绑定完成报告

- A3：旧验证会在后台线程正常结束后读取同文件的任意缓存，可能把不完整扫描或另一轮的零条发现当作通过。验证现在只接受本次完整结束并发布到当前文件缓存的报告，且需要可比较的修复前计数；失败、取消或结果过期均不签发通过。
- 回归先复现读取另一轮缓存返回零条；修复后 DevEco 单测、`validateQuickFix`、`validateNativeComponents`、Node Quick Fix 11/11 通过。新 DevEco ZIP 在隔离宿主两次实测通过：重复属性预览及取消、确认应用、同文件自动复扫将目标规则减至零、精确撤销后复扫确认原发现恢复。第二轮也确认宿主生成的锁文件变化已恢复。
- 因 Mac 锁屏，本轮未进入个人 DevEco；未核对通知在个人宿主的显示，也未在该宿主操作禁止自动修复的例子。隔离实测使用本地工作包，未发布。

## 2026-11-30 · DevEco 原生宽窗测试尺寸复验

- X2/D2：修复前连续 6 轮中 1 轮复现：请求 920 px，未显示的原生窗口和面板仍为 460 px，正文宽 424 px，原断言却以 920 px 计算比例。通用结果页的原生验证改为在原测试窗口内按目标尺寸布局组件，继续使用原 82% 门槛；不修改产品布局或其他页面的测量方式。
- `node scripts/gradle.mjs unitTest validateNativeComponents` 连续 6/6 通过，包含 Freeze 原件和附件恢复按钮分流。深浅主题及 100%/125%/150% 下，920 px 面板的最小正文宽度为 884 px（96.1%），1440 px 为 1200 px（83.3%）。`pnpm check`、`git diff --check` 通过。
- 此为隔离原生组件验证，个人 DevEco 仍锁屏。本轮没有采集实际停靠窗宽度、文字对比度或真实宿主交互证据。

## 2026-11-30 · Freeze 原件同一时刻栈冲突的恢复指引

- D2：原件在同一时刻记录不同目标线程栈时，以 `original-sample-conflict` 拒绝比较与补交附件，DevEco 只提供「重新导入原日志」；仅附件引入冲突时仍用 `sample-conflict`，保留原件比较结果，可另选附件。CLI、HTML、Markdown 和 DSH 保留对应提示。
- 回归先复现原件冲突被归为缺少采样。修复后 `pnpm test diagnosis.mjs` 33/33、`pnpm test:dsh` 40/40，`pnpm check`、`pnpm build:node`、`git diff --check` 通过。重建 CLI 的两种冲突对照均退出 `2`；真实 API20 原件与构建凭据仍识别 L103/L839 两份采样、`changed`，以根因未确认退出 `2`，原件哈希与凭据一致。
- DevEco 组合验证已运行新增恢复按钮断言，随后在通用结果页的宽窗占比（≥82%）断言失败，原生验证整体未通过。未取得同事故独立附件，未走查个人宿主，上一批四件套不含本轮修改。

## 2026-11-30 · 设备复测回执经 Bridge 保持离线

- D4/X6：真实 stdio Bridge 接受复测回执时，旧工作线程在本地故障分析后仍请求模型提取工程记忆。普通显式启用模型的对照观察到请求，旧版挂接回执又增加一条。修复后，挂接、拒绝回执和显式无模型故障分析均不创建模型请求；正常启用模型的对照仍能收到请求。
- `pnpm test bridge.mjs` 3/3、`pnpm test diagnosis.mjs` 32/32、`pnpm check`、`pnpm build:node` 与 `git diff --check` 通过。用重建 Bridge 重放已有 API20 JSON 故障和真实设备复测回执，报告为 `modelPolicy=none`、`attached`、`reported-pass`，登记四份输入；静态复扫仍为 `not-run`，原日志哈希不变。本轮未重新操作设备，未补静态回执导入，也未重打四件套或验证个人宿主。

## 2026-11-30 · AppGallery 截图审核资料离线引用

- Y7/H3：将仓内已获准再分发的华为开发者论坛文章截图小节加入知识检索。构建时先核对文章原始 SHA-256，再生成可按哈希和行号读取的摘录。结果标明是审核经验，并给出 AGC 截图规格入口；未改动预检规则或调整其他查询的排序。
- 旧索引复现首条为 `startWindow`；新索引首条为「AppGallery 截图：应用市场审核参考」。重建 CLI 离线重放 15 条固定查询，14 条首条引用可读回，`15500001` 仍无匹配。`11100001` 和「列表懒加载」能读回，但首条不够直接，不能计为相关性通过。
- 知识检索（含打包语料）10/10、来源校验 1/1、错误码 14/14、AppGallery 预检 44/44，`pnpm check`、`git diff --check` 通过。桌面能列出个人 DevEco、DSH 进程，但读取两端窗口均返回 `ordinary desktop lock state changed`；没有个人宿主回归结果。
- X3/X4：`pnpm build:dist` 成功，四件套 SHA-256 4/4；从同批 CLI TGZ 解出的运行时重放截图查询，首条定位摘录第 1–12 行。工作包仍标 `0.2.7`；`pnpm release:check` 与 `pnpm acceptance:gate` 均退出 `1`，包含 `PRODUCT_SOURCE_CHANGED`、`SAVED_MATRIX_STALE_OR_MISSING`，未冻结或发布。

## 2026-11-30 · OpenHarmony UIAbility 离线引用

- Y7/H3：新增 [OpenHarmony `UIAbility.onCreate` 官方参考](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-ability-kit/js-apis-app-ability-uiAbility.md#oncreate) 的中文摘要，保留来源、获取日期、摘要 SHA-256 和 CC BY 4.0 署名。来源为 OpenHarmony `master`，未绑定发行版本；已用于开发回归，不作为 HarmonyOS SDK 依据或独立评测真值。
- 新用例先复现 `OpenHarmony UIAbility onCreate` 无结果；重建知识包后 `pnpm run test knowledge-search.mjs --corpus` 9/9、`pnpm test knowledge-issues.mjs` 14/14。实际 CLI 查 6 条，5 条命中均按 ID、哈希和行号读回与搜索一致的正文；OpenHarmony 与 HarmonyOS 查询首条结果来源分离。`AppGallery 截图` 首条仍误排为 `startWindow`。
- `15500001` 仍无匹配。已核对 OpenHarmony 上游《用户首选项错误码》和本机 SDK Preferences 声明：公开接口有 `15500000`，本次未找到 `15500001` 的公开定义；不从 OpenHarmony Native 常量推断 ArkTS 错误码。个人宿主和发行四件套未在本轮复验。

## 2026-11-30 · 常驻 Bridge 连续千文件扫描

- X6：`node packages/QualLensDebugKit/validation/run.mjs bridge.mjs --live-scan-endurance` 通过 3/3。直接从当前源码构建 Bridge，在同一进程内完成 120/120 次扫描，共 48.85 秒。每次覆盖全部 1,000 个 ArkTS 快照，连工程配置共 1,016 项，输入摘要一致。12 次收到 `running` 后取消均返回同请求的取消终态及确认，未收到迟到报告，后续扫描正常完成。
- 扫描耗时 P50 约 392 ms、P95 448 ms。按约 200 ms 采样 242 次，结合每轮结束值，主进程观测 RSS 最高 268 MiB；末 30 轮结束值为 133–152 MiB。这里记录的是采样最大值，不能证明瞬时峰值或数小时内存趋势。三轮短测入口 3/3，`pnpm check` 与 `git diff --check` 通过。
- 本轮仅修改验证探针和台账。未在个人 DevEco 或 DSH Desktop 运行；`running` 事件不标识工作线程实际扫描阶段，仍缺按阶段取消与宿主隐私复验。

## 2026-11-30 · 同批安装版 CLI 端到端复验 API26 拒签

- C1/Y9：离线安装重建的 CLI，在独立临时目录用 DevEco CLI 替身重放原 API26 实测的 `9568332` 两行诊断。抓图与设计核验均实际通过 CLI 终端审批，返回 `failed`、退出 `1`，提示用同签名 HAP 保留旧应用数据。共发出两次替身安装请求，无卸载、截图或录屏；拒签后无布局采集，两个报告均无验收证据。未连接设备或提交真实安装。
- X3：四件套 SHA-256 4/4，源码摘要 `0a49183b47824e164abdcf623355dd0ac1583ed84b54403207b846f0e1e9daaf`。DSH 包内 CLI 与实测 CLI 字节一致；同批 CLI 重放 API20 原件仍是 L103/L839 两份同期栈并显示采集凭据，截断反例按 `original-sample-limit` 拒绝。个人宿主未走查。
- `pnpm test:all` 46/46，SDK 集成无跳过。`pnpm release:check`、`pnpm acceptance:gate` 均退出 `1`，当前正式矩阵与回执未对齐、独立评测未通过，产物仍为本地 `0.2.7` 工作包，未发布。

## 2026-11-30 · API26 拒签时停止采集旧应用画面

- C1/Y1/Y9：重用实际安装拒绝的系统码 `9568332` 和消息 `install sign info inconsistent`。抓图及设计设备核验收到该失败后返回失败，不把旧应用的画面或布局当成本次构建证据，不自动卸载重试，并提示用同签名 HAP 保留数据。
- 回归先复现拒签后仍继续抓首屏；修复后两条入口各只发出一次安装请求，失败后不抓图、录屏或查询业务布局。模拟器安装前的布局服务就绪探测保留。`pnpm test toolchain.mjs` 44/44，`pnpm check`、`git diff --check` 通过。
- 本轮使用实测错误格式驱动替身工具，未重试旧设备上的安装，也未验新 HAP。当前源码摘要 `0a49183b47824e164abdcf623355dd0ac1583ed84b54403207b846f0e1e9daaf`；API26 同签名覆盖安装仍需候选包。

## 2026-11-30 · 同配置 Release 体积实包对照

- C3：在两个临时副本中，以同一本机 API26 SDK、`entry@default` Release 和 `QUALLENS_DEBUG_KIT=off` 实编候选与无 Kit 基线。对账 1216 个输入路径，唯一差异是基线从 `entry/oh-package.json5` 移除 Kit 依赖。两次均完成打包并通过依赖图、源码资源、产物三层静态核对；未签名。
- 两包解压体积均为 **123490 字节**，差值 0；按包内文件内容计算的摘要均为 `fd33f7d80d0314e69ecf71f56da36e3322fcc08daa7d0199eea9e3c7656a826b`，策略摘要相同。未将 ZIP 文件 SHA-256 不同误判为内容不一致。
- 将同批实测体积回执仅放进临时候选副本，重新执行 `devecocli build --modules entry --product default --build-mode release`：`size=passed`，仅缺 `behavior`，仍退出 `1`。未运行设备、未向主工程写入通过回执。当前源码身份与上轮门禁修复相同，`git diff --check` 通过。

## 2026-11-30 · Release 门禁区分静态审计和设备行为

- C3：旧门禁会接受标记 `deviceRun=false` 的静态审计作为设备行为通过。修复后必须单独提交设备运行回执，核对产物内容摘要、策略、时间、五项实际行为及证据文件哈希。没有设备回执时保留 `behavior` 缺口。静态收集器不再生成行为通过；无同配置基线时可用 `--static-only` 仅生成静态审计。
- 新负例在旧实现中未被拒绝；修复后静态回执、错构建和失败的业务冒烟均被拒绝。`pnpm test regression.mjs` 25/25，`pnpm check`、`pnpm build:node`、`git diff --check` 通过。
- 用本机 API26 SDK 实编 `entry@default` Release，`PackageHap` 成功，签名前门禁按预期以 `behavior; size` 缺失退出 `1`。门禁回执确认依赖图、源码资源、产物三层通过；HAP SHA-256 `ce96b86c43e4784bf0ea9807a428f04096dee7ce79c271663d610f81d855d941`，解压 123490 字节。对该实包运行静态收集器，确认只生成 `artifact-audit.json`，未签发行为或体积回执。
- 未进行设备运行或同配置基线体积对比，C3 不销项。当前源码摘要 `2d35b53cc6aad31ab9ce885d1b1d3d6596275b7cc5545c519507092b9831469b`，上一批四件套不含本轮门禁；未签名、未发布。

## 2026-11-30 · Freeze 原件失败与附件失败分流

- D2：原日志有身份冲突或采样解析超限时，DevEco 结果页只提供「重新导入原日志」，复用故障导入表单并保留旧报告。附件超限仍保留原日志采样结果，可另选附件。CLI/HTML/Markdown 与 DSH 摘要区分两类原因和下一步。
- 回归先复现两类超限共用同一原因；修复后 `pnpm test diagnosis.mjs` 32/32、`pnpm test:dsh` 40/40、`pnpm check` 通过。`node scripts/gradle.mjs unitTest validateNativeComponents` 验证三类回执分别渲染重选原件或更换附件的入口；未在个人 DevEco 操作文件选择器。
- 当前源码摘要 `dc779ae4fa151c7830b46787a2f82e67d317f5d7099730d8b6d10a5d3aaad80f`，上一批四件套未包含本轮分流。真实同事故独立附件与个人宿主回归仍待补证。

## 2026-11-30 · Freeze 回执注明构建标识来源

- D2：JSON、Markdown、HTML、DevEco 和 DSH 区分原日志记录、问题包记录和采集方凭据。日志与问题包身份冲突时，复现摘要显示「构建身份未核对」，不拿调用方填写的标识补位。外部凭据不匹配时不将其列为构建依据，仍可显示原日志自身记录的标识。
- `pnpm test diagnosis.mjs` 32/32，覆盖日志、问题包、凭据和三方冲突；`pnpm test:dsh` 40/40，`pnpm test:ide`、`pnpm check`、`git diff --check` 通过。个人 DevEco 与 DSH Desktop 未走查。
- 本地四件套重建、SHA-256 4/4，源码摘要 `3ece480e2c05fac26d79eb996ec38d3f969ab2416064686317f13782c1b60cc8`。打包 CLI 离线安装后重放 API20 实采原件：仍识别两份同期栈，JSON 与 HTML 均把构建标识归于采集凭据，根因未确认；原件哈希不变。`pnpm release:check` 仍退出 `1`，正式矩阵和回执未绑定当前产物。工作包仍标 `0.2.7`，未冻结或发布。

## 2026-11-30 · 普通 Freeze 日志冲突归属统一拒绝

- D2/Y6：深度分析与故障补证现在共用显式事故身份校验。包名、子进程、应用构建、PID、TID 或故障时间冲突时，不比较栈，也不从深度分析给出等待链；重复一致的字段仍允许。Watchdog 的事件对与采样归属校验保留。
- 回归先复现不同子进程混入时仍显示 `stable`；修复后两条入口拒绝六类冲突。`pnpm test diagnosis.mjs` 32/32，`pnpm run test deep.mjs --bundle --live-map` 41 项通过、1 项选用 Trace 检查跳过，`pnpm check`、`pnpm build:node`、`git diff --check` 通过。
- 重建 CLI 重放系统原件：API20 的 L103/L839 两份同期栈仍一致定位，结论 `changed`，根因未确认；同构建不同事故的真实附件仍以 `identity-mismatch` 拒绝，保留原件两份采样。当前源码摘要 `b3e8626cb93e6ffd843ce415df228fc9c142d8c12035aea6278768e36eab0d64`，上一批四件套不含本轮修复。尚无同事故独立附件。

## 2026-11-30 · 打包 Bridge 实测两套已安装解析器

- B3：从同批 DevEco 插件 ZIP 提取 Bridge。先用本机 ArkTSDoc 随附的 `4.9.5-h1.AllScenario.devecostudio.r524` 生成 `LabMetric` 文档，再切换到 ETS SDK 自带的 `4.9.5-r4`。前后符号 ID、示例 SHA-256 和工程摘要相同，只有解析器身份不同；新 Bridge 拒绝旧请求（`STALE`）。
- 用新解析器生成同一示例后实编 `entry@default`，退出 `0`，1 项通过。回执标记实际 SDK `26.0.0.105 Release`，编译 API 26，兼容 API 20。这是打包 Bridge 进程间的真实解析器切换；未切换个人 DevEco 的工程 SDK，也未在界面观察已打开的回执。
- X3/Y9：`pnpm build:dist` 成功，四件套 SHA-256 4/4，绑定源码摘要 `93cee9ae4dac98d9ea0616bfe29029b28ce002408af78437121565fdf6911943`。同批 CLI 离线安装后重放 API20 实采原件和截断反例，确认原件两份同期栈不变、截断证据不可比较，四次退出 `2`；DSH 包内 CLI 与实测 CLI 字节一致。
- D6：同一安装版的规则目录复算 158 个唯一 ID，其中 60 个直接机制；以同一目录哈希逐条读取 60/60。此为打包资源回归，独立故障样本准入仍未完成。
- D1：同一安装版复验九份已知问题包，模式 9/9、HTML 首屏日志源码参考 8/8、原件哈希不变 9/9。均以证据不完整退出 `2`，不纳入独立评测。`pnpm test:all` 46/46，SDK 集成无跳过；`pnpm check`、`git diff --check` 通过。
- `pnpm release:check`、`pnpm acceptance:gate` 均退出 `1`：正式矩阵、回执与当前源码及产物不相符，独立真实工程评测未通过。工作包仍标 `0.2.7`，未冻结或发布。

## 2026-11-30 · 文档示例请求绑定原报告的解析器与工程配置

- B3：DevEco 发起示例编译时带上原报告的工程配置摘要和 ArkTS 解析器版本。Bridge 在执行实际编译前与当前提取结果对比；即使示例文本相同，摘要不符也返回 `STALE`。收到 `STALE` 的文档详情走现有过期状态，撤下旧错误跳转。
- `pnpm run test bridge.mjs --live-doc-sdk` 3/3：真实 Bridge 和消费验证工程在同一示例摘要下拒绝旧解析器和旧工程摘要，使用当前摘要实编 `LabMetric`，编译退出 `0`，单项通过，回执标记实际 SDK 已核验。两条旧摘要输入是受控反例，未在个人宿主实际切换安装的 SDK。
- `pnpm test docs.mjs` 14/14、`node scripts/gradle.mjs unitTest validateNativeComponents`、`pnpm check`、`git diff --check` 通过。仍缺个人 DevEco 中的 SDK 切换、已打开回执刷新、真实错误跳转和 Previewer 恢复。本轮产品源码摘要 `93cee9ae4dac98d9ea0616bfe29029b28ce002408af78437121565fdf6911943`，上一批四件套不含本轮修改。

## 2026-11-30 · Freeze 解析超限不判定栈一致

- D2/Y6：目标线程栈超过 128 帧或日志超过 512 份线程采样时，深度分析保留可读明细并标记不可比较；补证拒绝使用截断输入。HTML、DevEco 和 DSH 报告给出解析超限提示。超限附件不会覆盖已核对的原件采样状态。
- 反例实测修复前截断后仍返回 `stable`；修复后正好 128 帧、512 份可比较，超限反例在两条入口均不可比较。`pnpm test diagnosis.mjs` 31/31，`pnpm test:dsh` 40/40，`pnpm test:ide`、`pnpm check` 和 `git diff --check` 通过。宿主 UI 未在本轮实测。
- 本地重建四件套，SHA-256 4/4，产品源码摘要 `681ad6dc7b94cf440249b4cf26b2b56e4419149aaaa492a2df727fa904d1a752`。离线安装同批 CLI，两条入口重放 API20 原件仍识别同样的两份同期栈，截断对照均显示不可比较，四次均退出 `2`；原件哈希未变。
- `pnpm release:check` 仍退出 `1`：正式回执、P4 与验收矩阵未绑定本轮源码及产物。工作包仍标 `0.2.7`，未冻结或发布。

## 2026-11-30 · Freeze 补证比较不受 32 份展示上限影响

- D2/Y6：故障补证此前复用了深度报告截断后的 32 份采样。第 33 份栈发生变化时，深度分析判为变化，故障补证却报告 32 份且栈一致。现将解析结果与展示分开：两条入口均用解析得到的目标栈，深度报告仍最多展示前 32 份并标明上限。
- 新反例先复现 32 份、`stable`，修复后两条入口均识别变化。原件回执为 33 份且 HTML 可回查第 33 份；将同一原件当附件提交不增加采样；用该附件补齐单份夹具后为 1 → 33，根因保持未确认。
- `pnpm test diagnosis.mjs` 30/30；`pnpm run test deep.mjs --bundle --live-map` 41 项通过，1 项选用 Trace 检查跳过；`pnpm check`、`pnpm build:node`、`git diff --check` 通过。重建 CLI 重放 API20 原件，两条入口都引用 L103/L839，相隔 2.997 秒，判为 `changed` 且以证据不足退出 `2`，原件哈希不变。
- 当前产品源码摘要 `7c12a7eb4a1f69d49b6f9a44e4c90c94fab90d81a3202f6433e9aeeaf59f70ed`；上一批四件套仍对应旧摘要。本轮未取得同事故独立附件或完成个人宿主验证。

## 2026-11-30 · Freeze 比较排除窗口外采样

- D2/Y6：深度分析原来会将过期栈和事故时刻的栈判为同期变化。现在两条入口统一只比较事故前后 30 秒内的目标线程采样。事故时间无效或缺失时，深度分析保留原栈供参考，明确不可比较。新增反例验证 30.001 秒被排除、30 秒纳入、缺时间不下结论；原提交者栈分离用例补齐了明确的事故时间。
- `pnpm run test deep.mjs --bundle --live-map` 41 项通过（含打包 Worker 与真实编译映射），1 项选用 Trace 检查跳过；`pnpm test diagnosis.mjs` 29/29，`pnpm check` 通过。`pnpm build:dist` 成功，四件套 SHA-256 4/4；产品源码摘要 `308a936e65f6faf278dfd83ad875bcbdbd3afec993d47034e4e0c9fee50df573`。产物仍标记 `0.2.7`，供本地验证。
- 离线安装同批 CLI 重放 API20 系统原件，两条入口仍定位 L103/L839、相隔 2.997 秒、判定 `changed`；缺栈衍生输入仍可从 1 → 2，新增引用 L764。全部输入哈希未变，三次均以根因未确认退出 `2`。仍无同事故独立采样附件。
- 同一安装版复验九个已知问题包：模式 9/9、首屏日志源码参考 8/8、原件 SHA-256 不变 9/9；均退出 `2`，不纳入独立准确率。
- `pnpm test:all` 46/46，SDK 集成无跳过；`pnpm test:ide` 通过。DSH 和 DevEco 包内 CLI 与离线实测的 CLI 逐字节一致，DevEco 包内 Bridge 与本轮构建一致；这不替代个人宿主加载与交互。
- `pnpm release:check` 仍退出 `1`：正式回执、P4 及验收矩阵未绑定本轮源码和产物。未把新包当作已冻结或已发布的 0.2.8。

## 2026-11-30 · Freeze 比较涵盖中间采样

- D2/Y6：`deep freeze` 原来只比较首尾，A→B→A 被误判为栈稳定。深度分析与补证改用同一比较逻辑：比较纳入范围的所有时刻，重复采样不增加比较时刻，同一时刻出现不同栈则标记冲突、不可比较。
- 新回归在修复前实际读到 `stable`；修复后 `pnpm run test deep.mjs --bundle --live-map` 40 项通过，1 项选用 Trace 检查未运行；`pnpm test diagnosis.mjs` 29/29，`pnpm check`、`pnpm build:node`、`git diff --check` 通过。
- 用重建 CLI 重放已核对回调构建标识的 API20 系统原件，`deep freeze` 与 `analyze` 均比较 L103/L839 两份栈并判为 `changed`；采样相隔 2.997 秒。缺栈副本补交完整原件后仍从 1 → 2、引用新增的 L764。输入哈希均不变；三次退出 `2`，根因未确认。缺栈对照源于同一原件，仍不能替代同事故独立附件。
- 比较逻辑变更后的产品源码摘要为 `2939e7ea7fbf8cd80485a3257e939d99e6679c2f9390f3db92699ebc0cc387d0`；上一批四件套摘要不适用于本轮。`pnpm acceptance:gate` 仍退出 `1`，当前矩阵、独立项目评测与 P0 回执未通过。

## 2026-11-30 · 同进程重建保留已生效的下次启动值

- C1：恢复时过去把已生效的覆盖与待启动队列一并归类，已生效值会在同进程重建后退回默认。现在从已生效覆盖恢复原值；只有未应用的「下次启动」值继续留在等待队列。同一开关同时有当前值和下一次值时，不互相覆盖。
- 新反例在修复前读到默认值，修复后连续两次同进程重建均保留当前值和待启动值；`pnpm test configuration.mjs` 8/8，`pnpm test regression.mjs` 24/24，`pnpm check`、`git diff --check` 通过。显式编译 Entry 通过，新 HAP SHA-256 `6c9061a9cae2f79b9768bed93d1104367d2d5fb89593b91d501b39af6325ec6e`。
- 修复前 HAP 的设备对照通过：同一 PID 内重建已应用等待重启值，「下次启动」仍待生效；经专用模拟器停止、HDC 断连和 `coldboot` 重连后，预发环境和重启值保留，下次启动值生效。已恢复默认。模拟器限制读取 `/proc/.../boot_id`，重启证据来自实际断连与 DevEco 冷启。
- 修复版 HAP 覆盖安装到 API20，前后两阶段界面构建标识均与 HAP 一致。重复上述冷启对照并追加一次同 PID 重建：已生效的「下次启动」值仍有效，未重新出现等待提示。探针两阶段均通过，已恢复默认，两台专用模拟器均恢复停止。
- 修复后 `pnpm test:all` 46/46，SDK 集成无跳过；`pnpm test:ide` 通过。`pnpm build:dist` 成功，四件套 SHA-256 校验 4/4；源码摘要 `eb6f6a8b70c4b81de3624e6543989162827660bd96828241d028e85919eab88d`。CLI、DSH 中的分析运行时与下述九包复验使用的运行时逐字节一致。当前 `release:check` 与 `acceptance:gate` 仍退出 `1`，正式矩阵、回执和独立评测未通过。
- 补验使用同一已安装 HAP，运行时构建标识相符，设备切换 `prod` 后恢复 `test` 并停用采集。首轮探针未能定位配置键和值，未执行写入；这次只证明环境可切换。`pnpm test configuration.mjs` 8/8，覆盖配置写入拒绝；`pnpm acceptance:check` 仍以 `PRODUCT_SOURCE_CHANGED`、`SAVED_MATRIX_STALE_OR_MISSING` 退出 `1`。
- 同一修复版在 API20 的 `device-switch.mjs --live-device` 独立回执为 19/19、无跳过；产品源码摘要、HAP 哈希和应用构建标识相符。覆盖预发／测试、下次启动开关、四类 Mock、过期结果不写缓存、崩溃前会话及恢复默认。导入和另存仍只到系统选择器。组合脚本因前置 `prod` 探针定位失败退出 `1`，不计作整批通过；开关矩阵子任务已分别核对。
- 调整探针定位后，在同一 API20 HAP 单独补验，退出 `0`：切到 `prod`，尝试将 `apiBaseUrl` 改为本机测试地址，应用拒绝保存并返回 `ENVIRONMENT_READ_ONLY`，重新读取配置行仍为注册值；没有发出请求。修改 `demo.label` 后，不重启进程即可读到运行时新值。恢复 `test`、停用采集后，复查两台专用模拟器均为 `stopped`。当前面板仍允许打开只读字段的编辑器，到保存时才拒绝。

## 2026-11-30 · 持久化修复前的四件套及冻结门禁

- X3/Y9：`pnpm build:dist` 成功，四件套 `SHA256SUMS` 校验 4/4；产品源码摘要 `50212f2ae926504e36ac841ed74eee9504bd517cc4dd660a8f1c36dc9c7dc12d`，覆盖 1448 份产品文件。仍使用源码的 `0.2.7` 版本号，开发验证包未冻结、未发布。
- 将本批 CLI TGZ 装入独立临时目录，`npm install --offline --ignore-scripts` 成功。用新装 CLI 重放回调已核验的 API20 Freeze 原件及凭据：两份样本、L103/L839、`changed`、退出 `2`，业务根因未确认。
- D1：同一个离线安装的 CLI 重放已登记的九份真实问题包：模式 9/9、分析结论首屏日志参考 8/8、原件 SHA-256 不变 9/9。九例均退出 `2`，只作为已知问题链路回归，不计独立准确率。
- X4：`pnpm release:check`、`pnpm acceptance:gate` 均退出 `1`；已有源码、四件套、P4 回执和矩阵不匹配，独立评测未通过。未覆盖原回执或更新正式材料。

## 2026-11-30 · B5 实例示例沿用可选构造参数默认值

- 对 B2 的同源实编回执归类：95 个不支持契约中，54 个含无法安全构造的参数，64 个含不支持的返回类型，原因可重叠。选取同一类的可选构造参数缺口；实例示例省略尾部可选参数，必填依赖无安全值时仍拒绝生成。
- 用相同输入摘要和相同 264 个符号 ID 实编消费工程 Entry 与 HAR：通过数从 169 增至 171，`PreviewRuntime.replaceState` 和 `PreviewRuntime.getTextTemplateValue` 从不支持变为编译通过。原有通过项无回退，失败 0、未验证 0、仍不支持 93。新清单 SHA-256 `b3df685f3b7dc425b46e24c24055e1c394cafe5f980c1b7cd3d446e2486d4f22`。
- 验证工程 `pnpm run test docs.mjs --live-build` 15/15，原来 28 个示例均实编通过、另 2 个不支持；必填依赖负例及真实类型错误对照通过。`pnpm check`、`git diff --check` 通过。此为本地编译证据，尚未冻结候选或在个人 DevEco Previewer 执行示例。

## 2026-11-30 · 验证 Freeze 的同一 API20 HAP 回归开关中心

- C1/C2/C4/C5：沿用已核对设备构建标识的 HAP（SHA-256 `656241575e3d68f1c0a7bf6c4c46e2745a07605587b5bddf802f28a47c4dd2df`），`device-switch.mjs --live-device` 通过 19/19，无跳过。覆盖 test/staging 切换、下次启动配置在应用进程重启后生效，Mock 成功、空、失败、超时、过期结果不回写，GET 200 来源显示、非零性能采样、最新系统崩溃卡片、历史会话导出清单与恢复默认。
- 本轮到达三个导出另存选择器及问题包导入选择器，未把选取界面算作文件往返。未验证 `prod`、系统重启持久化或 API26。两台专用模拟器已恢复停止。
- 在本轮文档生成器变更前，相同产品源码的 `pnpm test:all` 执行 46/46 入口，无 SDK 集成入口跳过。个人 DevEco 与 DSH Desktop 进程均在运行，但系统显示锁屏，未在本轮操作个人宿主。

## 2026-11-30 · Freeze 回调身份不随长正文丢失

- D2：`APP_FREEZE` 即时 Watcher 将系统回传的故障时间、包、进程、PID、会话和构建放在轨迹正文之前；缺失或非法字段写为空值。日志正文仍有限长和脱敏。轨迹时间表示收到时间，首行 `time` 表示事故时间，不用当前会话字段补齐事故身份。
- 使用真实 Collector 代码和替身 HiAppEvent 注入超过上限的回调：修复前 6000 字符处截断导致身份不可读，修复后完整保留不同于当前进程的事故标识，并在无回传或非法字段时留空。`pnpm test panel.mjs` 18/18，`pnpm check`、`pnpm build:node`、`git diff --check` 通过。该回归验证 Debug Kit 对回调载荷的保留，不证明系统实际投递或回传字段。
- 两次 API20 真采 `THREAD_BLOCK_6S` 使用相同的旧 Entry HAP。新原件在两条分析入口均识别出 2 份主线程栈、`changed`；两份分别 31/32 帧，相隔 3000 ms。将它作为早前事故的独立附件，即使提供同构建的哈希绑定凭据，CLI 也以 `identity-mismatch` 拒绝，保留旧事故 2 份。两份原件未修改；这是跨事故拒收对照，不证明同事故独立附件可采纳。
- `build:node` 更新 HAR 但保留了旧 Entry HAP。另行执行 `devecocli build --modules entry --product default --build-mode debug`，确认新 HAP 字节码含回调摘要标记（SHA-256 `656241575e3d68f1c0a7bf6c4c46e2745a07605587b5bddf802f28a47c4dd2df`）；API20 专用模拟器覆盖安装后，界面构建标识与 HAP 一致。
- 新版实触发 `THREAD_BLOCK_6S`，核对目标进程的系统原件。应用重启后，轨迹实际收到同包、同 PID 的 `HiAppEvent.APP_FREEZE` 回调，故障时间与原件相差 0 ms，回传构建标识与 HAP 一致，会话字段存在。探针退出 `0`，采集恢复，两台专用模拟器均恢复 `stopped`。
- 用取证核对的应用构建标识和同一原件哈希绑定凭据。当前 CLI 无模型报告保留构建来源、原件 L103/L839 两份采样，结果 `already-available`、`changed`；退出 `2`，业务根因仍未确认。原件 SHA-256 `2ced2360c6ce682a633132dac8575397ad73d45bc9a33d154a2193ca348ab99d` 未变。`pnpm test diagnosis.mjs` 29/29，`pnpm test:ide` 通过。这验证 API20 的真实回调和报告凭据路径，尚未验证 API26 回调、自然缺栈的同事故独立附件或个人桌面宿主。
- 同一实采原件和凭据交给当前 stdio Bridge，以无模型模式得到相同构建来源、2 份、`changed` 和 L103/L839，终态仍为 `incomplete`。这与 CLI 结果一致，不计为个人 DevEco 图形界面走查。

## 2026-11-30 · API20 Native 回调栈可从关联问题包读回

- D1/C2：桌面导入同会话、同构建且哈希校验通过的问题包时，若 `NativeCrash` 只有结构化回调，保留回调故障线程的有效 PC 帧，标为 HiAppEvent 摘要并提示缺完整 faultlog。有全文时按系统日志解析，不混合回调栈，也不从回调推断业务根因。
- 冷启 API20 专用模拟器，核对应用构建标识后打开上轮保存的同时间戳 Native 卡片，实际读回 32 个 PC 帧、TID 与 `SIGABRT`；未触发新崩溃，采集状态已恢复，两台专用模拟器均为 `stopped`。以实读回调字段和测试会话元数据构造回放包。当前 CLI 退出 `2`，32/32 个 PC 与模块按顺序匹配设备回调及同次系统原件；单独分析未改动原件仍返回 33 帧，其中 1 个 ArkTS 混合帧仅来自原件。
- 新专项在修复前未识别 Native 信号，修复后通过，覆盖非法 PC、其他线程排除、原件优先和 ZIP 不变；`pnpm test diagnosis.mjs` 29/29，`pnpm check`、`pnpm build:node`、`git diff --check` 通过。回放包没有用系统选择器导出，不替代同一保存件在个人 DevEco 的往返核验。

## 2026-11-30 · DSH 统一诊断可提交 Freeze 原件和补证

- D2：`quallens_diagnose` 新增工程相对路径 `faultLog`、`freezeSample`、`freezeProof`，交给内嵌 CLI 的 `diagnose`。原始文本可达 2 MiB，无需把整份日志塞进 32 KB 粘贴字段；拒绝同时传原件路径及粘贴文本、无原件的附件、符号链接。分析仍走本地无模型共享实现。
- `pnpm build:dsh` 通过。解包后直接用内嵌 CLI 处理 API20 实采原件派生的双事件缺栈对照：有构建凭据时 1 → 2、`changed`，去掉凭据时 `identity-missing`、1 → 1、不可比较，两次均退出 `2`。把实际 JSON 交给 DSH 报告渲染，核对原件 L100、附件 L764、采集方构建标识与凭据路径以及「根因待复现」。完整原件 SHA-256 未变。此证据覆盖打包运行时及报告投影，尚未覆盖个人 DSH Desktop 的工具调度或界面操作；两份栈仍来自同一系统原件。

## 2026-11-30 · Freeze 区分采样缺失与归属冲突

- D2：3 秒、6 秒事件的身份都通过核对时，空采样区不再抹掉另一份有效主线程栈；只有一份时仍明确不可比较。线程或进程归属冲突、重复采样区和其他事故身份冲突仍拒绝。`analyze` 与 `deep freeze` 采用同一个 Watchdog 采样归属结果。
- 对 API20 实采系统原件保留两个事件头及采样边界，只在副本中移除 6 秒采样内容。重建 CLI 复核：完整原件 `already-available`、2 份、`changed`；缺栈副本 `missing`、保留原件 L100 的 1 份、不可比较；补交完整原件及绑定两份输入哈希的构建凭据后回到 2 份、`changed`，HTML 和 Markdown 分列原件与附件，新增引用指向完整原件 L764。三种输入的诊断均退出 `2`，业务根因仍未确认。完整原件 SHA-256 未变。
- 新增回归在修复前丢失有效采样；修复后 `pnpm test diagnosis.mjs` 29/29，`pnpm test deep.mjs` 37 通过、3 个选用检查跳过，`pnpm check`、`pnpm build:node`、`git diff --check` 通过。该对照由同一实采原件派生，未验自然缺栈的原件、独立采样附件或 Freeze 系统回调中的构建字段。

## 2026-11-30 · 两份 API20 Trace 的帧预算缺证回归

- Y6：在 API20 专用模拟器上，对同一 Demo 进程执行两次相同的前台启动命令，分别用 `hitrace -t 5 --text ace app graphic` 采集，显示模式为 60 Hz。两份原件解析到 1066、1538 条事件，各有 2 条格式无法解析；目标进程均未获得完整应用帧。两台专用模拟器复查为 `stopped`，未改动应用安装。
- 上一批 CLI 摘要显示「0 个超过帧预算」。现仅在有完整应用帧且每帧预算可计算时提供超预算数与比例；否则 JSON 留空值，Markdown 显示「—」，摘要明确无法评价。新增断言在修复前失败；修复后 `pnpm test deep.mjs` 37 通过、3 项选用检查跳过，`pnpm check`、`pnpm build:node`、`git diff --check` 通过。
- 用重建 CLI 比较两份原件，仍退出 `2`：未提供含构建身份的采集条件清单，且没有完整应用帧；不评价性能前后变化。两份原件 SHA-256 不变。本轮重启后未取得可与历史 Freeze 原件关联的应用回调，构建字段仍未证实。

## 2026-11-30 · 当前本地产物与发版门禁复核

- X3：`pnpm build:dist` 构建 DevEco ZIP、Debug Kit HAR、CLI TGZ、DSH TGZ，`SHA256SUMS` 校验通过 4/4。`productIdentity` 摘要 `35dea423f084b2d9f027d0ac0b23405acab2463d6da413f4bf42beb74308656f`，覆盖 1448 份产品源文件；不包含验证 Demo 的部署身份。产物仍标 `0.2.7`，是当前源码的本地验证包，未冻结、未发布。
- 用本批 CLI TGZ 离线安装，重跑 API20 Freeze 同一原件摘录的补证对照：1 → 2、`changed`、无模型，退出 `2`，输入哈希不变。此结果绑定本批 CLI，不能代替独立附件和宿主验证。`pnpm check`、`pnpm test:all` 通过，46/46 个入口均执行，SDK 集成入口未跳过。
- X4：`pnpm release:check` 和 `pnpm acceptance:gate` 均退出 `1`。当前源码、四件套与旧发行回执和验收矩阵不符，P4 回执过期，独立实机项未通过。未修改旧正式材料，也未覆盖既有门禁来接受待验证项。

## 2026-11-30 · 用真实 Freeze 原件验证 1 → 2 采样补证

- D2：由 API20 实采 `THREAD_BLOCK_6S` 原件摘出含外层事故头和 6 秒采样的对照输入（SHA-256 `94ff09c120cacb1f78dd22f1a619d64cb81787a54060b087abc90f3cb0cc2dfc`）。完整原件 SHA-256 `3388c2c437501e0f118c141e02d443fd5005cd10529cd914f67d631ac92a5677` 未改。构建凭据绑定两份输入及原采集时在设备核对过的应用构建标识。
- CLI 不加附件时为 1 份、不可比较；加完整原件但不给构建凭据时拒绝（`identity-missing`）；补给凭据后采纳 3 秒栈（原件 L100，`19:53:17.440`），计数 1 → 2、`changed`。三次均退出 `2`，根因和责任领域未确认。HTML 和 Markdown 区分原件及附件引用；真实 stdio Bridge 同样在无模型模式返回 1 → 2。
- 这是从同一系统原件摘录的输入对照。两份栈均来自实际采集，但附件并非独立来源，不替代自然形成缺栈的原件、真实独立附件、系统回调构建字段或个人宿主操作验收。

## 2026-11-30 · API20 Native 崩溃界面与故障线程对照

- D1：沿用同一 API20 Debug HAP（SHA-256 `cb0a5b9456ed9bdc31843569dab831bb5c8379f03645ffc09839fe4e74f7b46f`），核对应用运行时构建标识后触发 Demo Native 崩溃。新系统原件的 PID 与崩溃前进程一致、信号为 `SIGABRT`。恢复应用后首张新 `NativeCrash` 卡片可打开堆栈，界面时间戳与原件相差 0 ms。
- 原件故障线程有 32 个 Native PC 帧和 1 个 ArkTS 混合帧。按相对 PC、模块名及顺序核对，应用收到的 32 个 Native PC 帧全部一致；界面回调未提供那 1 个混合帧。探针明确排除 `SubmitterStacktrace`、其他线程和外部日志，不以它们补足界面帧数。
- 严格探针退出 `0`。同一原件经无模型 CLI 重放退出 `0`，保留故障线程 33 帧、分类 `NATIVE-SIGABRT`，未给出源码修改位置。原件 SHA-256 `ccd5e4c1a95c991c89fa319a4c1c649d6bd9bcfc1f362bb867970ce54facef40` 未变。两台专用模拟器均复查为 `stopped`；未重装应用，未单独签收采集配置恢复。

## 2026-11-30 · API20 JSON 崩溃的四帧界面复验

- D1：在 API20 已安装的 Debug HAP（SHA-256 `cb0a5b9456ed9bdc31843569dab831bb5c8379f03645ffc09839fe4e74f7b46f`）核对运行时构建标识，触发 FaultLab 的 JSON 异常。旧进程退出，重开后检查首张新 `JsError` 卡片。界面异常 JSON 的 `exception.stack` 与同次系统原件 `Stacktrace` 各 4 帧、内容及顺序全部一致；错误名和消息一致，事故时间戳相差 0 ms。比较不使用拼接的外部日志。
- 设备探针退出 `0`；同一原件在 CLI 无模型重放退出 `0`，规则分类为 `JS-JSON`，保留 4 帧，原件 SHA-256 `ed1d98e1177aaf4d25f2bec051f9dbb8fd6a388e1382a822ebd3597030f8efb9` 不变。两台专用模拟器均恢复 `stopped`；未重装或额外覆盖采集配置，本轮未签收开关恢复状态。该测试限于单设备预设场景，不计独立根因准确率。

## 2026-11-30 · API20 崩溃界面与同次系统栈完整对照

- D1：冷启 API20 专用模拟器，沿用已安装并核对运行时构建标识的 Debug HAP（SHA-256 `cb0a5b9456ed9bdc31843569dab831bb5c8379f03645ffc09839fe4e74f7b46f`）。触发测试 JS 崩溃，确认旧进程退出，恢复应用后打开第一张新 `JsError` 卡片的「查看堆栈」。
- 从界面异常 JSON 读取 `exception.stack`，与新系统 faultlog 的 `Stacktrace` 整段逐帧核对。两侧错误标记一致，时间戳相差 0 ms，按顺序均为同一帧 `DemoSession.ets:347:15`；该样本只有一帧，不能证明多帧显示或裁切行为。系统原件 SHA-256 `150ecd21975453debe0a44c8679ea105f33f87952b223bf5b5a8d911f52b7bc8`。
- 设备探针退出 `0`，两台专用模拟器复查均为 `stopped`；本轮未重装应用，探针没有单独记录采集开关恢复。当前 CLI 对同一原件无模型重放，保留上述源码帧、原件哈希不变，退出 `2`，没有将测试抛错标为已知业务根因。未验证多帧、Native、两端个人宿主或候选冻结状态。

## 2026-11-30 · 已打开的示例回执随工程输入失效

- B3：文档详情现在在工作台刷新时复用原报告的源码和配置世代校验。已打开的编译回执失效后保留当前契约，显示「编译回执已过期」，隐藏旧错误位置并要求重新生成文档。有效回执仍保留原状态与错误跳转。
- 修复原生验证夹具中四处与现有 `DocsPanel`、`FaultResultPanel` 构造器不匹配的调用，恢复测试入口。`node scripts/gradle.mjs validateNativeComponents` 验证当前回执可保留、失效回执撤下旧状态及跳转、当前契约不变，并通过原有尺寸检查。`pnpm check`、`git diff --check` 通过。
- 未以隔离 Swing 验证代替个人 DevEco 操作。SDK 独立切换后的失效、真实宿主错误跳转和 Previewer 恢复仍待检查。

## 2026-11-30 · 示例编译回执记录实际 SDK

- B3：从本次隔离 Hvigor 构建生成的编译器配置中读取 SDK 版本、编译及兼容 API、ArkTS Loader 版本和发布类型。只接受当前副本、当前构建模式的元数据，不导出本机 SDK 路径。目标 API 与实际 SDK 分开显示；旧回执未记录 SDK、元数据缺失或字段不一致时，显示「实际 SDK 未核验」。
- 在真实验证工程运行 DevEco 的 stdio Bridge 操作 `docs.compileExample`。旧示例摘要返回 `STALE`；最新摘要编译 `LabMetric`，`entry@default`、退出 `0`、1 项通过。回执为目标 API 26，实际 SDK `26.0.0.105 Release`、编译 API 26、兼容 API 20、Loader `26.0.0.105 Release`。
- `pnpm test docs.mjs` 13/13、`pnpm test:ide`、`pnpm check`、`git diff --check` 通过。JSON、HTML、Markdown 和 IDE 回执使用同一编译依据；未在个人 DevEco 走查 SDK 切换后的旧回执刷新、错误跳转或 Previewer 恢复，不将 B3 整项判为通过。

## 2026-11-30 · 发布素材迁移后的离线浏览验证

- Y3：用同一次 API20 模拟器走查的环境、网络、性能三张原图，从当前 CLI 执行 `assets poster --no-capture`，退出 `0`。重生成的批量 HTML、三份单页 HTML 和三份 SVG 与已迁移的浏览器样本逐件 SHA-256 一致。
- 隔离 Chrome 禁用页面网络和缓存，用 `file://` 打开已迁移的批量页和三张单页，页面处于离线状态，12 个内嵌图像均实际解码，无 HTTP(S) 页面请求、无页面脚本异常。260、460、1280 px 下未观察到整页横向溢出。当前 CLI 导出三张 1080×1920 PNG 均在 Chrome 单独打开并解码；本轮用系统栅格器生成的 PNG 与历史文件字节不同，因此分别核对，未用旧 PNG 哈希证明。
- 同三张不同截图校验退出 `0`；用重复图替换一张，实计 2/3 并退出 `2`；缺失文件返回 `CLI_INPUT`、退出 `1`。未改生成器。本轮仍是模拟器试排，个人 DevEco 的状态反馈及物理设备素材未验，不作为商店审核结论。

## 2026-11-30 · Freeze 构建凭据直接绑定原件

- D2：CLI 可单独提交 `--freeze-proof`，DevEco 已有可比较采样时可单独选择构建凭据。凭据的两项摘要都必须与同一原件匹配；继续核对进程、线程、故障时间和已有构建标识。凭据作为独立配置输入记录，采样数、比较状态和根因判定均不变。CLI、Bridge 和 DevEco 凭据补证路径固定本地无模型。
- 重建 CLI 后重放真实 API20 原件及采集凭据：报告显示与设备界面采集回执一致的应用构建标识，保持 `already-available`、2 份、`changed`、退出 `2`，没有采用采样附件。仅在 stdin 副本末尾增加换行即返回 `proof-mismatch`，不展示应用构建标识，实际原件哈希未变。Bridge 收到非法模型配置的对照仍返回本地结果并核对出相同构建。
- `pnpm test diagnosis.mjs` 29/29、CLI 专项 1/1、`pnpm test:ide`、`pnpm build:node`、`pnpm check`、`git diff --check` 通过。该结果验证采集凭据绑定，未验证系统回调字段，也未完成个人 DevEco 文件选择器、独立附件 1 → 2 或 API26 覆盖安装。

## 2026-11-30 · Freeze 报告可回查实际采样

- D2：共享回执分别记录原件中的已核对采样和附件新增采样，保留原始时刻、行号、顶部栈帧；用户界面使用原始时刻，不为未声明时区的日志补标 UTC。HTML、Markdown 列出采样，DevEco 和 DSH 摘要分别显示两类引用。原件身份冲突时不列可信引用；拒绝重复附件时保留原件引用，不显示附件已采用。
- 重建 CLI 重放同一份未改动的 API20 真采原件：JSON、HTML、Markdown 及 `diagnose` 聚合摘要均核对到 `19:53:17.440` 的 L100 和 `19:53:20.434` 的 L764。单独分析为 `already-available`；重复提交同一原件为 `no-new-sample`，两次均保持 2 份、`changed`、退出 `2`，原件哈希未变。
- `pnpm test diagnosis.mjs` 29/29、`pnpm test:dsh` 40/40、`pnpm test:ide`、`pnpm check`、`git diff --check` 通过。个人 DevEco 和 DSH Desktop 的实际展示、独立采样附件 1 → 2、系统回调中的应用构建字段仍未复验；D2 保留部分完成。

## 2026-11-30 · 离线知识区分平台与错误码来源

- Y7：修复显式 `OpenHarmony` 查询混入 HarmonyOS 资料、含多个 API 名时只命中其中一部分的问题。带平台前缀的查询核对完整 API 标识；具体错误码查询优先显示直接以该错误码为标题的条目。
- 重建 CLI 后重放 15 条固定查询，13 条按文档 ID、内容哈希及行号读回首条引用，2 条无命中：`OpenHarmony UIAbility onCreate` 缺本地对应资料，`15500001` 仍缺正文来源。`OpenHarmony 14800014` 命中 OpenHarmony 资料，`HarmonyOS UIAbility onCreate` 命中 HarmonyOS 指南，`code:14800014` 首条直接对应错误码。其余命中不等于相关性全通过，例如 `AppGallery 截图` 首条仍指向 `startWindow`。
- `pnpm test knowledge-search.mjs` 7/7、`pnpm test knowledge-issues.mjs` 14/14，`pnpm build:node`、`pnpm check`、`git diff --check` 通过；个人宿主正文、来源和元数据展示未复验。
- Freeze 构建标识：API20 冷启后已确认应用调试面板和轨迹入口可见。判活超时按钮触发后，旧进程没有存活，14 秒观察窗口内没有新增目标 Freeze 系统原件；没有取得可与同次事故核对的应用回调。两台专用模拟器均复查为 `stopped`，未变更安装和签名。

## 2026-11-30 · 统一 Freeze 事故身份校验

- 反例复现：若外层及两段事件都使用同一个错误进程名，或原件尾部另报不同进程/TID，故障补证拒绝，但独立 `deep freeze` 仍会判为可比较。现在两条入口通过共享校验拒绝包名不匹配及冲突的进程或线程字段，并确认两段事件都归属 AAFWK。诊断回归修复前 28 通过、1 失败，修复后 29/29。
- `pnpm check`、`pnpm build:node` 通过。重放未修改的真实原件，两条 CLI 入口仍显示两份主线程栈、栈变化（2994 ms），均退出 `2`，原件 SHA-256 不变。
- 本机 SDK 声明支持为 `APP_FREEZE` 登记自定义字段。API20 再次触发调试 Demo 的判活超时后，应用端探针停在轨迹导航，未采到 HiAppEvent 回调；不能据此断定字段缺失或回传成功。两台专用模拟器均复查为 `stopped`，本轮未改签名或安装状态。

## 2026-11-30 · 同一 Freeze 事故的两份实采主线程栈

- API20 专用模拟器安装目标 API26、兼容 API20 的 Debug HAP（SHA-256 `cb0a5b9456ed9bdc31843569dab831bb5c8379f03645ffc09839fe4e74f7b46f`）。Debug Lab 延迟到点击处理结束后阻塞主线程，触发一份原始 Hiview `THREAD_BLOCK_6S` 报告。原件 SHA-256 `3388c2c437501e0f118c141e02d443fd5005cd10529cd914f67d631ac92a5677`；其中 3 秒、6 秒事件各有一份同 PID 主线程栈，每份 28 帧，采样时刻相差 2.994 秒。采集回执核对了应用界面构建标识；系统原件未回传应用构建字段。两台专用模拟器均已恢复 `stopped`。
- 旧版把两次事件的 `Fault time` 判成事故冲突。共享解析现在核对外层事故、按顺序出现的两个 AAFWK 事件、包名/进程/PID、终点时间及每段实际主线程栈。重建 CLI 重放未改动原件，返回 `already-available`、2 份采样、`changed`；同原件加采集构建凭据再次提交，返回 `no-new-sample`，2 → 2，回执保留经核对的构建标识。两次均退出 `2`：可比较，业务根因与责任领域仍未确认。
- `quallens deep freeze` 也从同一原件返回两份各 28 帧的栈（原件 L100、L764），时差 2994 ms；HTML 与 Markdown 均展示比较状态，未把重复附件标为采纳。新回归在修复前失败，修复后诊断专项 29/29、深度专项 37 通过及 3 项选用测试跳过；`pnpm build:node`、`pnpm check`、`git diff --check` 通过。该回执证明同一系统原件的两次实采可比较；未验证外部新采样使 1 → 2、API26 覆盖安装、系统回传应用构建字段，以及当前候选在个人 DevEco 和 DSH Desktop 的全矩阵。
- 全库 `pnpm test:all` 46/46 入口通过，SDK 集成入口未跳过。以同一原件走 DevEco 使用的 stdio Bridge，终态技术数据同样返回两份采样、`changed`，任务仍为 `incomplete`；该接口返回技术数据，不是完整 TaskReport，此项也不代替个人 DevEco 界面走查。
- 本轮重新运行 `pnpm release:check` 与 `pnpm acceptance:gate`，均退出 `1`；现有矩阵、发行产物和 P4 回执不对应当前源码，不能据此冻结或放行 0.2.8。

## 2026-11-30 · Freeze 事故时间不再误计为栈采样

- 新负例复现了错误：仅有事故头 `Timestamp` 的未定时堆栈，和一份真正定时的堆栈，被旧解析器计为 2 份并输出「栈已变化」。修复后，裸 `Timestamp` 仅在独立 `Fault time` 之后且时刻不同时兼容为采样标签；明确采样标签和旧格式有效对照仍通过。
- 用重建 CLI 重放真实原件：同事故归档补证仍为 0 → 1、采纳，重复原件仍为 1 → 1、`no-new-sample`；都保持不可比较和退出 `2`，输入哈希不变。诊断专项 28/28，深度专项 37 通过、3 个选用项跳过，`pnpm build:node`、`pnpm check`、`git diff --check` 通过。未取得同事故第二份真实采样。

## 2026-11-30 · API20 崩溃详情与同次系统日志核对

- 沿用已安装 Debug HAP（SHA-256 `c834602e471b80744209a34f21697cec41ba19e2179a6a4514ecdfa1f2ae343b`），按 HAP 字节码核对应用界面构建标识。实触发 JS 测试崩溃，恢复应用后打开首张新 `JsError` 卡片的「查看堆栈」；详情和本次新增系统 faultlog 均包含同一测试错误标记及 `DemoSession.ets:347:15`。系统原件 SHA-256 `2699db8e5eb3ac5abfdf808fc1a01a414e64dffccb683d1867b6dfec4963fe63`。
- 定向脚本退出 `0`，最终恢复原来的停用采集状态；两台专用模拟器均复查为 `stopped`。已覆盖同一事故的错误标记与源码帧，未宣称 UI 与系统栈逐帧相同。

## 2026-11-30 · 当前 CLI 九包首屏复验

- 用包含最新 Heap 修复的本地 CLI 离线重放九个真实问题包。逐个核对历史登记 SHA-256，模式命中 9/9，「分析结论」区源码参考保留 8/8，九份原件哈希不变。两个 Native 包只展示来自故障线程的参考；三个 API20 JS 包的公共分发帧只出现在调用上下文。九例均无模型、退出 `2`；已知样本不进入独立准确率。
- 同一工作区 `pnpm test:all` 执行入口 46/46 通过、无 SDK 集成入口跳过；`pnpm test:ide` 通过。上述测试不替代当前候选在个人宿主或设备上的走查。
- API20 以 SHA-256 `c834602e471b80744209a34f21697cec41ba19e2179a6a4514ecdfa1f2ae343b` 的 Debug HAP 覆盖安装，`device-switch.mjs --live-device` 通过 19/19、无跳过。触发 JS 崩溃并恢复应用后，系统 Crash 第一张可见卡片为触发之后的新 `JsError`，显示最后落盘并可导出上一关联会话。确认上一会话不包含当前网络，走到系统另存选择器，最后恢复默认。此脚本未打开堆栈详情逐帧比对，也没有实际保存该次导出件。两台专用模拟器均已复查为 `stopped`。

## 2026-11-30 · 深度分析实采与 Heap 导入修复

- 同一隔离 Node 进程采集两份真实 V8 Heap（约 5.23/5.29 MB）。旧解析器将 V8 的无名 synthetic root 拒为 `HEAP_ROOT`；现在只在根通过直接 `element` 边指向 synthetic `(GC roots)` 时接受该格式，弱边仍拒绝。已重放两份原件：单份导入和声明同条件的对比退出 `0`；无条件清单或声明不同 GC 策略时退出 `2`，分别为 `unverified` 和 `mismatch`。这不验证设备 Ark Heap 或应用内存泄漏。
- 专用 API20 模拟器以 `hitrace -t 5 --text ace app graphic` 采集验证应用启动，读取 220 条标记，匹配目标进程；其中 2 条事件格式无法解析，目标进程没有可配对的完整应用帧，CLI 如实退出 `2`，不评价帧预算。两类输入哈希未变，两台模拟器均恢复 `stopped`。
- `pnpm test deep.mjs` 37 通过、3 个选用项跳过；新增回归修改前报 `HEAP_ROOT`，修改后通过。`pnpm build:node`、`pnpm check`、`git diff --check` 通过。Trace 同条件双采、分析中取消、旧报告与个人宿主仍待复验。

## 2026-11-30 · 已安装 CLI 的离线与脱敏回归

- 在干净临时用户目录下，用已离线安装的开发 TGZ 运行有效探针工程的 SARIF 扫描、无模型故障分析与上架规则查询，三条命令均退出 `0`。Node 探针在三条入口分别加载 2/1/1 次（扫描含工作线程）；监测的 Fetch、HTTP(S)、Socket、DNS 和 UDP 接口零调用，主动调用 Fetch 的负向对照会被探针截住。
- SARIF 返回 53 条发现并保留源码位置；CLI 故障输出保留源码路径但遮罩测试标记，输入日志未改；规则引用保留 `https://`。该证据只覆盖这三条 CLI 路径与被监测的接口，未覆盖原生宿主、外部子进程和系统层网络审计。

## 2026-11-30 · 真实 Freeze 问题包恢复一份定时采样

- 核对四份留存的 API20 Freeze 系统日志：每份只有一个带时刻的目标线程栈，未发现外部采样附件引用。评审 `api20-freeze.zip` 内看似有两个目标 TID 标记，其中一个是无帧的头部字段；另一个栈有 58 帧，与其对应完整系统原件一致，但 ZIP 内无采样时刻。
- 按故障时间、PID、包名及目标栈核对 ZIP 与系统原件。CLI 重放 ZIP 为 `missing`（0 份）；加原件但不提供构建凭据仍为 `identity-missing`；再加采集回执中的 HAP 摘要及两份日志哈希，采纳原件，恢复 **0 → 1** 份定时目标线程栈。HTML 显示采纳附件并保留业务根因未确认，三次均退出 `2`。ZIP 和完整系统原件 SHA-256 未变。历史采集只记录 HAP 摘要，未在设备上核对应用内构建标识。
- 正向附件采纳已用真实同事故材料验证；同期多次采样比较仍未验证，缺同一事故中独立产生的第二个时刻。

## 2026-11-30 · API20 实测修复回执读回

- 用隔离探针 Debug HAP（构建输入 SHA-256 `8d29059f143004f1d1e758d2743e2664a7ebedfcd321901faeb3902c52c9435b`）重新运行 JSON 截断、URI `%GG`、空列表三例。原入口各产生一份新的目标 JS faultlog；每个修复入口均实测原触发输入、正常和负向边界，随后响应独立按钮。三个复测窗口分别约 12.92、12.34、12.44 秒，均未发现新增目标 faultlog。两台模拟器复查均为 `stopped`。
- 按探针源码的固定输入顺序，从已核对的 UI 输出拆出三类用例附件，并绑定新原件哈希、探针构建和逐例起止时刻。在原探针项目使用 `quallens analyze --device-retest`，三份报告均退出 `0`，HTML 显示「记录通过，未独立验证」，静态复扫仍为 `not-run`。若只用存放日志的空目录作项目根，JSON 回执为 `unsupported`：规则识别成功，但没有源码上下文形成有条件的修复计划。原日志哈希未变。
- `pnpm test cli.mjs` 33/33，`git diff --check` 通过。本轮是已知隔离探针复跑；未覆盖不可调用值、`BusinessError` 或个人宿主，未计独立评分。

## 2026-11-30 · Native 真实日志衍生的 CLI 补证对照

- 使用 API20 实际采集的 Native 系统原件，先与采集回执核对日志 SHA-256 及设备上已观察到的应用构建。原件不含应用构建字段。在临时目录截取原件头和故障 TID，构造明确缺线程栈的输入；另以采集回执中的构建字段标注输入及附件副本。设备原件哈希复验未变。
- CLI 五个对照：无附件为 `missing`，无构建字段为 `identity-missing`，构建标注匹配时采用并显示 33 个故障线程帧，错误构建为 `identity-mismatch`，只有其它线程为 `insufficient`。仅匹配对照退出 `0`，其 HTML 显示「补证后故障线程参考」；其余退出 `2`。五例均未给出源码修改位置。
- 这是同一真实原件的衍生对照；未取得自然形成的缺栈原件与独立采集的同事故附件，不能据此通过 D2 整项或计入独立故障评测。

## 2026-11-30 · 离线安装包的故障规则复算

- 从当前源码重新执行 `pnpm build:node`，用发行打包入口生成 CLI TGZ（SHA-256 `ff0652284fc35853ba3c66826a1fc1897fa725a61ea7d2f0e20793078464e71f`），在临时目录离线安装。该包仍声明 `0.2.7`，是待冻结开发产物。
- 已安装 CLI 的 `rules catalog` 两页共 158 个唯一 ID，规则库 `1.4.0`，SHA-256 `fc90c97321dcba96a8989e373203f11f62d2d7dde9072a64384c4c172c39d0f1`。分类为直接机制 60、信号 30、故障分类 2、静态风险 35、人工定位 31，无工程自定义规则。带目录哈希逐条读回机制 60/60：版本范围与来源字段齐全、来源摘要格式有效，未发现重复检测器或规范化后完全相同的「根因 + 触发条件」。这不替代同义机制人工复核，也不证明适用系统逐项实跑。
- `pnpm test rules.mjs` 21/21（含仓内官方快照摘要对照）。`pnpm release:check` 退出 `1`：已保存回执和矩阵仍与当前源码及产物失配，独立评测门禁未通过；D6/X3/X4 保持原状态。

## 2026-11-30 · Freeze 构建字段单独登记

- Debug Kit 通过 `hiAppEvent.setEventParam` 为 `APP_FREEZE` 单独登记会话与构建标识；登记失败记录告警，继续注册原来的崩溃监听。
- Debug HAP 重新构建、覆盖安装和启动成功；HAP SHA-256 `c834602e471b80744209a34f21697cec41ba19e2179a6a4514ecdfa1f2ae343b`。`runtime-faults.mjs --live-device --cases freeze,json` 在 API20 退出 `0`，设备显示的应用构建与 HAP 一致，采到 Freeze、JSON 崩溃系统原件各 1 份。JSON 原件分析退出 `0`；Freeze 原件分析退出 `2`。Freeze 系统原件未发现登记的构建值或 `quallensBuild` 字段，本轮未验证应用端 HiAppEvent 是否收到该字段。
- 新 Freeze 原件只解析到 1 份采样。已定位先前的 `unreadable`：CLI 要求采样和构建凭据路径都相对 `--project`。改用相对路径重放新原件：无凭据为 `identity-missing`；采集方构建凭据与原件 SHA-256 一致时为 `no-new-sample`，HTML 显示经核对的构建标识，不把重复原件列为已采用；错误的采样摘要为 `proof-mismatch`；绝对采样路径仍拒收。四种情况均退出 `2`，采样数保持 1 → 1，原件 SHA-256 未变。同期比较的正向实测仍待真实第二采样。
- `pnpm check`、`pnpm test diagnosis.mjs` 28/28、`git diff --check` 通过。两台专用模拟器最终均复查为 `stopped`。

## 2026-11-30 · API 声明与现有设备回执对照

H2：本机 ArkTS SDK `oh-uni-package.json` 报告 API `26`、版本 `26.0.0.105`。验证工程目标 API26、兼容 API20。以下 `@since` 来自本机 SDK 声明；API20 一栏为当前清单中已有的实跑范围，不表示另用 API20 SDK 编译。

| 接口与声明来源 | 版本和限制 | API20 实跑与缺口 |
|---|---|---|
| `@ohos.arkui.StateManagement.d.ts` 的 `AppStorageV2.connect`；`repeat.d.ts` 的 `RepeatAttribute` | 均自 API12；Stage 模型。`connect` 可能返回 `undefined`。 | 宿主状态读写已实跑；未新增 `Repeat` 设备对照。 |
| `@ohos.web.webview.d.ts` 的 `runJavaScript(script): Promise<string>`；`web.d.ts` 的 `onInterceptRequest` | 两者自 API9，当前回调类型自 API12。脚本需已绑定的 Web 控制器；拦截回调取不到 POST 正文，返回空值会继续正常加载。Demo 声明 `INTERNET`；拦截范围是宿主转发的 Web 请求。 | DOM 和存储读取及遮罩已实跑；ArkWeb 实际请求详情、API26 候选设备回归待验。 |
| `@ohos.hiviewdfx.hiAppEvent.d.ts` 的 `addWatcher`、`removeWatcher`、`APP_CRASH`、`APP_FREEZE`、`setEventParam` | 监听方法自 API9，两个事件常量自 API11，自定义事件参数自 API12，资源超限事件参数关联自 API20。Debug Kit 分别登记崩溃和 Freeze 的会话与构建字段；登记不能证明系统 Freeze 原件已经含构建字段或独立采样。 | 已有真实崩溃与 Freeze 采集及外置构建核对；尚无同事故第二份采样。 |
| `@ohos.hidebug.d.ts` 的 `dumpJsHeapData` | 单参自 API9，带 `needClean` 的重载自 API24。Debug Kit 以运行时 API24 分支选择重载；同步操作可能影响响应，不用于生产包。 | 尚未实测单参 Heap 导出或 API26 双参分支。 |

H2 保持部分完成：缺独立 API20 SDK 声明/编译对照、弃用与迁移全量核对，以及上述明确未覆盖的功能走查。

## 2026-11-30 · API20 导出件桌面复核

- API 读取返回 `20 `（末尾有空白）；用 `trim()` 确认 API20。冷启后系统包管理器 `bm dump -n` 确认同名应用为 `0.2.7`、`debug=true`、`appProvisionType=debug`。在包管理器已确认安装后，`hdc shell -b` 与 `hdc file recv -b` 仍分别返回 `[Fail][E003001]` 和 `[Fail][E005101] Invalid bundle name`；两个命令的进程码均为 `0`，但没有文件生成，回读检查退出 `3`。两台专用模拟器已复查均为 `stopped`。
- C2 保留先前系统选择器保存、设备内再次导入和只读回放的证据。仍缺同一保存件的桌面字节核验，以及个人 DevEco 导入分析；即使之后读回应用内留存 ZIP，也需独立核对它是否与选择器实际保存件一致。

## 2026-11-30 · API20 扩展面板与采样预算

- 在 API20 实际安装 Debug HAP（SHA-256 `1e03c5e8127da049d294aa43128d78a08cca808dd1e1c2f9080db05eafa04cfe`）并访问本机回环测试页。1.75× 字号实测读取到测试页 DOM、localStorage 测试令牌在调试面板显示为 `[redacted]`、sessionStorage 普通值可读；取消快照无预览，确认后可放大关闭。显示设置恢复通过；扩展首次失败重试已在实例内发生过，本轮跳过。Web 网络标签可切换，但这轮不计通过实际请求检查。
- 同一 HAP 复跑 `--associations --prepare-associations` 和 `--owned-v2` 均退出 `0`。前者验证请求 → 同 Trace 日志 → 返回、日志 → 同 Trace 请求 → 返回，关联请求无重放入口；后者验证编辑宿主状态、确认写入及脱敏备份提示。首轮脚本向下查找页头状态而误判，已改为回页头后等待明确状态。上次崩溃轨迹因未准备而跳过；两台模拟器最后均为 `stopped`，HDC 无端口映射残留。
- `pnpm test panel.mjs` 17/17、`pnpm check`、`git diff --check` 通过。新增受控时钟对照：阻塞采样超预算时从 1 秒降为 2 秒并暂停快照，连续三次健康采样后恢复快照；同成本非阻塞采样不降档。此项是逻辑对照，没有在设备上人为实施卡顿。

## 2026-11-30 · 设备复测回执关联

- `quallens analyze --device-retest` 可本地读入 ArkTS 故障复测回执。核对原日志哈希、模式、触发输入摘要、三个用例类别、附件哈希和观察窗口；记录新增故障或用例失败时显示「记录失败」。命中匹配只证明关联格式和数据一致，保留「未独立验证」、静态复扫状态和原业务根因结论。
- CLI 专项验证接受、记录失败、触发输入不一致、缺少负例、附件篡改；后三类拒收并以证据不完整退出 `2`。故障分析 28/28、DSH 40/40、DevEco 单测、`pnpm check`、`git diff --check` 通过。这一轮是回执导入的夹具验证，未执行新的设备复跑。

## 2026-11-30 · DevEco 文档详情编译入口

- 契约详情新增「编译示例」，经 Bridge 重生成并核对选中示例，再调用随附的隔离编译器，不接受调用方提供编译命令。发现未保存编辑或报告过期时提示保存、重生成；编译回执与 Previewer 分开，首个示例错误可打开只读快照并定位。
- 用真实 Bridge 和验证工程验证错误示例摘要被拒绝、`LabMetric` 在 `entry@default`、目标 API26 编译通过。`pnpm test bridge.mjs` 2/2、`pnpm test:ide`、`pnpm check` 和 `git diff --check` 通过。个人 DevEco 中的点击、错误跳转、窄窗及实际 SDK 身份仍待复验。

## 2026-11-30 · 示例编译回执拒绝过期输入

- Hvigor 验证在启动编译前检查文档源码、工程配置和 ArkTS 解析器身份；编译返回后重新检查活跃工程，再写入编译状态。旧报告不能进入编译，编译途中变化的输入不能获得新的通过回执。
- `pnpm test docs.mjs` 12/12，覆盖旧源码、工程配置和解析器；`pnpm check`、`git diff --check` 通过。真实 `quallensVerifySelectedExamples` 在 `entry@default`、目标 API26 再次编译通过 1 项，回执记录与文档一致的解析器 `4.9.5-r4+ca4c3b349c5f04a7`。未验证宿主自动失效、实际编译 SDK 完整身份和编译中并发编辑。

## 2026-11-30 · 当前开发产物离线安装与真实工程恢复

- `pnpm build:dist` 完成；`SHA256SUMS` 4/4。CLI TGZ `88712238b4631aeb4311082eecd507a360f257f21c853c096cb5a645de0efc48` 与 DSH TGZ `c1850f6860ddba0cc5899523652c65ffac70ab49824a64b46de0d92caa014e23` 内的 CLI 运行时字节一致，也与当前本地构建一致。版本仍标为 0.2.7，属开发产物。
- `npm install --offline --ignore-scripts --no-audit --no-fund --global --prefix <临时目录>` 安装 CLI TGZ 成功。真实验证工程可读取项目上下文；使用已有目录作为单文件报告目标返回 `REPORT_OUTPUT`、退出 `1`。保持源文件和范围不变，改用 `--output - --report-format sarif` 后退出 `0`，得到 SARIF 2.1.0、1 个运行、18 条发现，报告保存在工程外的临时目录。
- 用同一个已安装 CLI 重放真实九包：模式 9/9、HTML 日志参考 8/8、输入 SHA-256 保持 9/9。九例均走无模型路径并以证据不完整退出 `2`，不计入独立评测。`release:check`、`acceptance:check` 和 `acceptance:gate` 均退出 `1`，旧源码、产物和验收矩阵不能签收本批。个人桌面仍处于锁屏状态，未走查当前宿主。
- 当前源码 `pnpm check`、`pnpm test:all` 46/46、`pnpm test:ide` 通过。对账仍有 30 项部分完成、4 项待、4 项受阻、2 项未触发，另 2 项通过本地验证。

## 2026-11-30 · 常驻扫描取消与恢复

- `node packages/QualLensDebugKit/validation/run.mjs bridge.mjs --live-scan-soak` 通过 3/3 用例。真实验证工程中的同一个 Bridge 进程三次收到已进入 `running` 的扫描请求后取消，三次均有取消终态且未收到迟到结果；随后三次在同一进程内用同一输入完成扫描。输入含 1,000 个 ArkTS 快照，报告范围共 1,016 项（含工程配置），摘要三次一致。
- 三次恢复扫描分别用时 378、363、360 ms，结束时 RSS 为 125、136、146 MiB。这里没有测到进程峰值，也不能从三次短测判断长跑内存趋势。未覆盖个人 DevEco 长跑、文件分析中途指定阶段的取消，以及无模型路径端到端网络与脱敏复验。

## 2026-11-30 · 命令行源码补证与 DSH 回执

- CLI `analyze` 支持 `--source-map`、`--symbol-identity` 和可选 `--name-cache`。用实际 CLI 子进程验证文本和 ZIP 输入、匹配构建后还原调用位置、缺凭据保持不足、错构建拒收，以及分析后原件未改。补证走本地无模型分析。`pnpm test cli.mjs` 32/32。
- DSH 聚合诊断现在按共享回执展示 JS/Native 附件是否采用与补证前后位置，以及 Freeze 采样数和可比状态。拒收附件不标为采用。DSH 专项 40/40，`pnpm check`、`git diff --check` 通过；个人 DSH Desktop 界面未走查。

## 2026-11-30 · Freeze 拒绝冲突的事故身份

- 修复原件含两个不同 TID 时，解析器取第一个 TID 后仍可采纳附件的问题。原件或附件的包名冲突也拒收，即使带明确的进程名或附加构建凭据。若原件本身有冲突，即使有两个采样时刻也不输出可比较结论，提示重新提供单一事故原件。
- `pnpm test diagnosis.mjs` 28/28、`pnpm check`、`git diff --check` 通过。用最新 CLI 和留存的真实 API20 原件重放：可核对应用构建标识，同一文件作为附件仍因 `no-new-sample` 拒收，1 → 1，退出 `2`。尚未取得同事故的真实第二采样。

## 2026-11-30 · Hvigor 按符号重验

- 新增显式任务 `quallensVerifySelectedExamples`，用当前文档符号 ID 选择示例。回执独立写入 `.quallens/reports/selected-examples/`；未知或不支持的契约拒绝重验，默认质量门禁和全量编译任务保持原口径。
- 在唯一验证工程真实运行 Hvigor：`entry@default`、目标 API26，所选 `LabMetric` 实编通过；其它 27 项保持未验证、2 项不支持，全量文档的提取缺口仍保留，也未覆盖全量报告。`module-scope.mjs` 7/7、`docs.mjs` 11/11、`pnpm check` 和 `git diff --check` 通过。个人 DevEco 的重验按钮、错误跳转与自动失效仍待。

## 2026-11-30 · 故障修复复验口径

- D4：新故障报告分别记录静态规则复扫和设备复测，保留旧 JSON 的 `verification` 字段。CLI 导出的 HTML/Markdown、DevEco 和 DSH 展示两条状态；设备复测提示记录原触发输入、正常与错误边界、观察窗口及新增故障日志。旧 DevEco 报告明确标记未分别记录。
- `pnpm test diagnosis.mjs` 28/28，覆盖空值、不可调用、JSON、URI 和带错误码的 `BusinessError`；五类都保留适用条件、候选业务调用位置和复测方法，不将日志帧标记为已验证的修改位置。`pnpm test dsh-plugin.mjs` 40/40、`pnpm check` 通过。这一轮没有导入真实复扫或设备复测回执，D4 保持部分完成。前一批四件套不含本轮变更。

## 2026-11-30 · 模拟规则反馈与文档示例安全

- C4：模拟规则编辑的保存回执等待本地写入；写入失败明确提示当前会话已经变化，保留编辑页和规则 ID 供重试。没有持久层时显示仅当前会话生效。模拟规则页显示读库失败、规则竞争顺序和未注册适配器；请求详情显示实测来源字段（宿主场景、规则和失败回退分别标注）。面板专项 16/16，包含写失败、重试及无持久层；Debug HAP 实际编译通过。
- 新版 Debug HAP `a09314fbab15aace115b804fcef729189996ee880ee2cc5eabe6bfa7424df4c2` 已实际覆盖安装到 API20。设备回执 19/19、无跳过，GET 200 请求详情显示「命中宿主场景：success」，最新崩溃首屏、问题包预览及恢复默认再次通过。API20/API26 两实例复查均为 `stopped`。此轮没有在设备上人为制造文件读写故障或调整系统大字号。个人桌面再次返回 `ordinary desktop lock state changed`，未取得本轮 DevEco/DSH 交互证据。
- B3：Hvigor 编译计划可限定报告中的符号 ID，未知 ID 被拒绝。回执记录模块目标、配置目标 API、报告与示例输入摘要、退出码、结果及首个可定位的示例错误。其他模块的警告不算该示例错误，未选中的示例不计通过。文档专项 11/11；IDE 重验入口、SDK 实际版本键和错误跳转仍待。
- B4：重生成不再按文件名清理示例；原生预览复用相同内容，遇到同名异内容拒绝覆盖，保留用户文件和编辑内容。已同步指南，`pnpm test:ide` 通过；个人宿主窄窗、未保存编辑及失败后重试仍需走查。
- Y1：唯一验证工程上真实运行两次静态设计审阅。同产品、同范围比较成功，完整离线报告含 18 个问题组，776 项仍存在、0 新增、0 本次未检出；各项设备验证仍明确显示未验证。改为仅审 `pages/Index` 时拒绝与整工程比较。个人宿主跳转、筛选保持与长 Token 仍待验证。
- 文档实际编译 13/13：唯一验证工程 28 个示例编译通过、2 个明确不支持、0 失败、0 未验证；只重验一个注入类型错误的符号，真实编译定位到该文件，其它符号未计通过。Y2 的原生组件暂存随后进入同一文档站点并获真实编译通过，未验证多页面界面交互。
- `pnpm check`、`pnpm test:all` 46/46、`pnpm test:ide` 通过。用当前源码重打包 DevEco ZIP、DSH TGZ、CLI TGZ 和 HAR，`SHA256SUMS` 4/4；产物仍标 0.2.7，仅供走查。`acceptance:check`、`acceptance:gate`、`release:check` 均退出 `1`；旧验收矩阵与当前源码、四件套均失配，正式独立分母仍为 0。42 项对账：本地验证通过 2、部分 28、待 6、受阻 4、未触发 2。

## 2026-11-30 · 应用构建身份、故障重新采集与导出预览

- 验证应用不再使用固定的 `demo-0.1.0`。Hvigor 将 `ql-build-<UUID>` 写入 Debug 应用，同一值用于调试中心、会话和带会话的问题包。采集工具从 HAP 字节码读取唯一标识，每次触发前从设备界面核对；文件 SHA-256 独立保存。旧应用、错构建或无运行时标识时停止采集。
- API20 重新安装后从同一 Debug HAP 采到新的 JS、Native、Freeze 系统日志各 1 份，构建标识三次核对通过，`runtime-faults.mjs` 正式重跑退出 `0`。验证 HAP SHA-256：`3a399f435c8a9f617ba30299d29d2e78768bf668ce2b8547581b6a7af7522dc2`；应用标识 `ql-build-a464c207-4a0d-45ca-8a3a-b58fbf36b251`。JS 原件已有 `.ets` 行列，不能据此宣称真实缺映射案例已补证；Native 原件自带故障线程，也不能代替缺线程的真实同事故补证。
- Freeze 接受经采集核对的应用构建标识，保留旧 HAP 摘要凭据兼容。正向测试用不同采样时刻得到可比结果，冲突构建被拒；`pnpm test diagnosis.mjs` 27/27。真实 API20 原件只有 1 个目标线程时刻，以同原件和构建凭据对照仍返回 `no-new-sample`、1 → 1、不可比较、退出 `2`。缺真实同事故第二时刻，不能把重跑另一场 Freeze 或重复原件算作补证。
- 问题包新增导出前清单，区分当前会话、上一会话与无匹配会话，展示构建、日志窗口、采样、网络和原始 Heap 的导出范围。缺项继续写入包，Heap 原件仍需单独确认。Release 已实际打包，`debug=false`，字节码无构建标识、故障实验、Kit 或测试地址；行为、体积回执仍缺，门禁按预期拒绝。
- 同一 Debug HAP 的 API20 面板复验 18/18：首张可见卡片为刚触发的 JS 崩溃；当前会话与关联上一会话均打开导出清单，上一会话明确不包含当前网络，确认后均到系统另存选择器。另通过导入选择器入口及恢复默认。此次复验未再次保存并读回新 ZIP，不能以选择器覆盖替代。API20 与 API26 均已恢复停止；API26 未找到经验证的同签名候选，未改现有安装。
- 最新 CLI 对已知九包重跑：模式 9/9、HTML 保留日志参考 8/8、输入哈希不变 9/9，均以证据不全退出 `2`，不计独立准确率。DevEco 单测通过；同源开发四件套 SHA-256 核对 4/4，版本仍为 0.2.7。`acceptance:check`、严格 `acceptance:gate`、`release:check` 仍退出 `1`，缺匹配当前源码和产物的正式回执与独立评测。
- `pnpm check`、`pnpm test:all` 46/46 通过。固定输入下 CLI 连续扫描 10/10，失败、未完成均为 0，P50 约 1.21 秒、P95 约 1.33 秒，RSS 峰值 270 MiB；每轮为新进程，常驻和取消恢复仍待。两批外部故障候选哈希 7/7，材料复核未找到可纳入正式指标的样本；本轮实现方的复核不作非实现者签署。
- 旧 P5 演练工具此前会填入默认人工签署并将工具自产清单作为真值。现在必须显式启用开发演练，产物标记为 `developer-self-review`，不导出人工签署。未加开关的负向验证退出 `1`，指定输出目录仍为空；验收审计专项 14/14。历史自动回执不能用于本版独立验收。

## 2026-11-30 · 真实工程治理与素材走查

- 在真实消费工程的本地副本执行三项治理。无障碍原来遇到属性读取作为函数实参就中断；限定为实际属性调用后，同工程产出 50 条带源码位置的发现，仍保留读屏等未验证项。生命周期检查产出 19 条发现，动态别名未确认。`govern size` 的 `--archive` 和 `--baseline` 原被当成扫描开关，改为按子命令解析后，实际 HAP 产出两节包体报告；未提供构建阶段、签名、安装占用与生产排除证据，保持退出 2。治理专项通过 61 项、3 项显式跳过，CLI 参数专项通过。
- 同一消费工程的 Local Test 全量回执为 68 项（67 通过、1 失败），工具虽退出 0，判断仍以用例回执为准。单用例正向控制 1/1 通过；全量覆盖率 JSON 可解析，包含 `summary` 与 `files`，没有将覆盖率文件存在当作用例通过。消费工程源码未改；QualLens 自身经审批的测试任务界面仍待验证。
- 复用 API20 同一次设备走查的环境、网络与性能三张截图。生成 3 个单页 HTML/SVG 和 3 张 PNG，批量预览与各页资源均可随目录迁移，检查到 12 个内嵌资源，无外部资源依赖。重复文件被识别，3 份输入只计 2 张；缺图返回失败。此为试排素材；尚未用浏览器复核实际渲染和个人宿主交互。
- AppGallery 离线预检在真实消费工程区分 1 项确定问题、3 项候选、4 项材料缺口及 32 项人工核对；未提供工程截图的缺口仍在。验证工程以三张真实截图通过格式、尺寸、数量及文件重复比对，重复和不足三张的对照均被标记。同内容和提交材料真实性仍需人工核验。
- 两项治理修复后的同源四件套 `SHA256SUMS` 4/4 通过：DevEco ZIP `89ecbf98f74b37f0bbd8f0d967a32f3ea208b95263f2906ff1c9f817cf5c6192`；CLI TGZ `fc66594d7318146fd672b1209d8649d8504a6cdd6a3a45f9e6c09d384872f4a0`；DSH TGZ `25893db96a1681b33ce9ef25140696f0189930a780c8e5a7df63e02fdc637114`；HAR `c0844a61f7fbeaa39e12c83d0f7783c92e1150efb0267b2239ab731f03dfc7c0`。严格门禁仍因源码及正式矩阵失配而退出 1。
- `pnpm check`、`pnpm test:all`（46/46 入口）与 `git diff --check` 通过。审查还发现 Demo 会话仍把 `demo-0.1.0` 写作应用侧构建字段。采集侧 HAP 摘要已验证，但两者不能直接等同；C2/C5/D2 的应用内身份还需与构建阶段证据对账。

## 2026-11-30 · 文档契约与千文件基线对照

- 验证工程提取 30 个契约（12 个组件、18 个函数）；真实消费工程默认范围提取 264 个（109 个组件、88 个函数、67 个方法）。294 个契约逐一核对源码路径、HTML 锚点、Markdown 标题和站点详情索引。两份源码清单共提取 77 个事件与 478 个默认值；样本源码无版本注释，另用带 `@since` 的契约验证 Markdown 与 JSON 的语义一致。Markdown 已补充版本条件和返回类型。`pnpm test docs.mjs` 11/11；候选 CLI 单文件入口的 6 个组件与 12 个方法按 ID 核对路径、参数、签名、返回及版本，与各自整工程 JSON 一致。CLI 已保留未纳入的页面缺口；个人 DevEco 源码跳转尚未实测。
- `v0.2.7` 和当前开发源码各扫描同一批 1,000 个注册夹具文件 7 次，输入摘要均为 `0f83f846c6c4369909f405b1d7497463924b8c410a2adc5090156c5dbcfb0184`。两组完整且均无发现。基线／当前：首轮 1029／728 ms、后六轮 P50 408／434 ms、P95 578／487 ms、各轮末最大 RSS 304／298 MiB。单轮样本不足以证明速度变化，RSS 为采样最大值；未复验长时间运行、取消与恢复。
- `p1-quality.mjs` 20/20，包含固定小列表、未知长度列表与嵌套临界值；没有以分层告警推断设备卡顿。`pnpm skill:check` 通过，核对 33 个技能、562 个文件、73 条规则绑定和 78 条依据；15 条上游已知死链仍保留标记，未把本地完整性校验当作上游刷新。
- 当前开发四件套重新打包，`SHA256SUMS` 4/4：DevEco ZIP `fc62570ecca42409aa21264ddf263dc5c90beddc8c608ed7cbf7987b24fa6b45`；CLI TGZ `82da1aeb552441aebaa7c55146d46aa77d65f96c541f8edc55bbcb93d2b83f39`；DSH TGZ `1829f6b9a0565bca67fae3a42010b3d0d07812029877472d62c490b4a3f32dee`；HAR `c0844a61f7fbeaa39e12c83d0f7783c92e1150efb0267b2239ab731f03dfc7c0`。仍按源码版本标记 0.2.7。`release:check` 退出 1，正式回执、矩阵和 P4 源码均未绑定该批产物。

## 2026-11-30 · 官方平台变化台账

| 官方来源与版本 | 核对结果 | 影响、决定与证据 |
|---|---|---|
| [HarmonyOS 26.0.0 发行说明](https://developer.huawei.com/consumer/cn/doc/harmonyos-releases/os-new-feature-2600)，官方更新 2026-11-11，API26 | 新增 V2 组件、懒布局、窗口姿态和材质；新增 ArkTS 容器跨线程拷贝；ArkWeb 新增错误页与 Cookie 重载。 | 本版未接入这些新增接口，核心继续保持 API20 兼容。已核对本机 API26 ETS SDK `26.0.0.105` 的 `runJavaScript` 两种签名；状态、列表、多端接口的 API20/26 完整声明差异和旧版回退仍待。 |
| 同一发行说明的 Performance Analysis Kit 小节 | JS Crash 新增记录早期 so 加载失败；HiDebug 新增内存导出监听。 | 可作为后续可选证据来源，不用于补当前 Freeze 第二采样。本机 API26 声明可见 `APP_FREEZE` 与 `onFaultReportReady()`；签名与权限的完整对照、API26 实跑仍待。 |
| [AppGallery 审核指南 §1.9](https://developer.huawei.com/consumer/cn/doc/App/50104-04)，官方更新 2026-11-27 | 截图要求方向正确、至少三张不同内容，并与实际应用一致。 | 素材功能已有三张和重复检查；内容真实性与方向仍需人工核对。各终端尺寸、配套材料规格和真实样本预检未签收。设备元素等待暂不接入，待核对命令契约与回退后复验。 |

核对日期为 2026-11-30。这是开发阶段核对；每周复查、候选冻结前复查与来源快照更新分别记账。

## 2026-11-30 · 系统选择器往返、Release 隔离与业务根因计分

- API20 完整 Debug 构建和安装通过，未签名输入 HAP SHA-256 `0af1c832e66d105ba6a784788a4a5f36dbf217e5a43165f0d1fd753125cb18e9`。设备内先生成一次 Mock 200，再通过系统选择器把当前会话 ZIP 保存到 Download。重新用选择器进入「我的手机 → Download」，选中同名 ZIP，面板显示「已校验：只读回放」「导入的问题包，不写入当前会话」；点击返回后显示当前会话与当前轨迹。设备 Shell 可见文件大小 8552 字节，但 `hdc file recv` 被权限拒绝，未取回原 ZIP，未验证同一文件在个人 DevEco 中分析。结束后停用本轮启用的采集并恢复 API20 模拟器停止，API26 仍停止。
- API20 同期采样能力探查：系统 `freeze` 目录存在但读取被拒绝，`freeze_ext` 不存在，未发现 `dumpcatcher` 和 `hiprofiler_cmd` 命令。`hidumper -p` 的帮助与目标进程输出可见进程统计和 `wchan`，没有提供可用的同事故目标线程栈。这轮没有新的可比较附件，D2 正向实测仍未完成。
- 验证工程的 Release 配置切换到单独的生产入口，故障实验、FaultLog 扩展、测试网络权限不进入该入口。门禁对验证工程增加故障和 Mock 残留检查，普通消费工程的自有地址不受该检查影响。真实 Release 打包的未签名 HAP SHA-256 `d2c3f26994405d4b30b16435609e0e7443e879f7d939c6cb60a8798ff3673519`；依赖图、产物和源码资源三层通过。清单显示 `debug=false`、独立入口和页面、零扩展、零请求权限；反汇编未发现本工程故障夹具、测试地址和 Kit 标记。签名前门禁仍因缺设备行为、同配置体积回执而拒绝通过；未安装或发布 Release。
- D5 增加独立于 Top1 的事故采集正确/错选率、源码位置、业务根因、修复复验和缺证错误建议率。责任路径、触发条件和决定性证据绑定到冻结真值；漏交结果保持在对应分母内。旧 `double80`、`double90` 不变。两项专项先失败后通过，`regression.mjs` 共 24/24。当前正式分母仍为 0；分数契约和测试夹具不能代替同输入基线/候选离线/候选 AI 三组实测。

## 2026-11-30 · 真实消费工程示例与 Hvigor 门禁

- 从真实消费工程 `hmCommunityApp` 的当前源文件建立本地临时副本，移除构建配置中的签名段，只编译开发示例；原工程未改。工具链 CLI 1.3.12、Hvigor 6.26.4、ohpm 26.0.0.630。目标 API24、兼容 API23。第一轮实编发现生成器调用不可见构造函数和推导不合法的 `AnyType[]` 结果，构建失败时还把警告里出现的其他示例算成失败。
- 禁止生成不可见构造函数的实例调用和样本值，保留可调用的静态方法；复杂数组结果用显式类型接收；仅编译错误行可归因给示例。Entry 复编：582 个契约，263 个示例实际编译通过、0 失败、0 未验证、319 个明确不支持。特意植入一处类型错误后构建退出 `1`，且只把相应错误归给该示例。另一 HAR 模块提取 71 个契约，当前编译入口只支持 Entry，未计入通过数。验证工程再次实编 28 个通过、2 个明确不支持、失败和未验证均为 0，类型错误负向对照通过，`docs.mjs --live-build` 11/11。
- 按 B2 指定的 `validation/docs.mjs --live-build --project` 再跑消费工程默认文档范围，实际执行 Entry `CompileArkTS` 和 HAR `HarCompileArkTS`。264 个契约中，169 个示例实编通过（Entry 151、HAR 18），0 失败、0 未验证、95 个明确不支持；109 个公共组件均生成可编译示例，类型错误负向对照通过。文档清单 SHA-256 `4cd5d455eeb2d820d9c3728d78c908738ffbc66b31de26ce8fcdc6ddd7886ef3`。与上一条的入口扩展扫描范围不同，计数不累加。
- 直接运行 Hvigor `quallensScan -p product=default -p buildMode=debug`：当前工程扫描完成，有 70 条风险，发现门禁按配置拦截，wrapper 退出 `255`。已核对 JSON `completed`、SARIF 70 条结果和 JUnit 合法 XML；CLI 的 `1`/`2` 口径不用于解释 Hvigor 退出码。
- 采集脚本现在拒绝输出目录里残留的 Release HAP，并在本次 Debug HAP 回执中明确写入 `applicationBuildId=sha256:<摘要>`；脚本语法检查通过。该字段用于记录采集输入，不以它替代设备安装与同事故采样的核对。

## 2026-11-30 · 同源开发产物与个人宿主状态

- `pnpm check`、`pnpm test:all`（46/46）、`pnpm build:dist` 与四件套 SHA-256 校验通过。此批仍由本地源码标为 `0.2.7`，仅用于开发验证。DevEco ZIP `e3061b0a01b2232e1432dd7520eaf491b612997720587bab658d9c3c92a16750`；CLI TGZ `d37f8d10e490d74e26be1d02e363b1fac4ee72bd4fbbb8db2746f317d74a8299`；DSH TGZ `3e54042ffe1871dbb166d2b747cb7c0b5a3f2f33ae89d5bd4f7d1e694c18d82d`；Debug Kit HAR `c0844a61f7fbeaa39e12c83d0f7783c92e1150efb0267b2239ab731f03dfc7c0`。
- 个人 DevEco 可看到上一轮 Freeze 报告，DSH Desktop 已打开 QualLens 侧栏并显示扫描报告。DSH CLI 查明当前安装仍指向之前的本地 TGZ；本轮没有在两端加载刚构建的四件套，未覆盖同候选的流式终态、审批拒绝和完整主路径。侧栏可读只证明现装插件可加载。
- DevEco CLI 的 `signature` 帮助只提供 `generate`，会生成材料并写工程配置，未提供复用现存应用签名的能力。API26 仍缺可覆盖现有安装的同签名候选，保持旧应用和数据；两台授权模拟器均为 `stopped`。
- `pnpm release:check` 和严格 `pnpm acceptance:gate` 均未通过。当前源码与已存矩阵、P4 回执和发行产物身份不符（`PRODUCT_SOURCE_CHANGED`、`SAVED_MATRIX_STALE_OR_MISSING`、`P4_SOURCE_STALE`、`MATRIX_ARTIFACT_STALE`）；独立资格与正式分母仍缺。未冻结 0.2.8，未更新正式材料，未提交或发布。

## 2026-11-30 · 问题包 CLI 导入、Native 补证与模型建议校验

- CLI `analyze --input <问题包.zip>` 使用与 DevEco 相同的只读分析入口，强制本地无模型；附件篡改由核心哈希校验拒绝。九个真实 ZIP 用构建后的 CLI 逐一重放，模式 9/9、结构化位置与 HTML 日志参考 8/8、输入哈希前后 9/9 一致，无模型 9/9；九次均退出 `2`（证据仍有缺口）。CLI 回归 30/30。C2 仍缺系统选择器实际保存、设备再导入及个人 DevEco 同批往返。
- Native 补证入口可在 CLI 或 DevEco 选择工程内完整日志，保留原报告。共享层核对进程（含子进程）、应用构建、事故时间、PID、故障 TID 和原因，拒绝身份缺失或冲突的原件。采纳后回执和栈帧证据指向对应附件哈希，只展示故障线程参考，未产生根因或修改位置。故障分析回归 27/27，覆盖错进程、构建、时间、TID、只有其他线程和有效附件；有效附件用测试夹具验证，仍需真实同事故附件及个人宿主走查。
- D3：确认格式合法的模型回答可混入无证据修法。模型的作用收敛为从现有规则候选排序；根因、位置、附件和建议不接受模型自由文本。报告的每步核验给出适用前提和已登记的证据编号。修复回归 32/32，包含吞异常、固定返回成功、猜测文件和旧映射的负例。
- 独立临时目录内，仅用合成 `SIGABRT` 日志显式调用 `deepseek-flash`：返回 `completed`，模型选择 `NATIVE-SIGABRT`，责任领域仍为 `undetermined`，只给一条补证步骤；移除凭据后相同输入回到本地规则。该冒烟未包含知识索引、工程源码、真实日志或盲评样本。`pnpm check` 和 DevEco 单测通过；个人 DevEco/DSH 会话开关、取消及恢复仍待同候选实测。
- 以上改动通过 `pnpm test:all`（46/46 入口）。另外用 DevEco CLI 1.3.12 实编当前验证工程 Release：打包成功，`QualLensReleaseGuard` 因缺行为与体积回执拒绝通过，未关闭门禁。未签名 HAP 的 SHA-256 为 `4fbba070f9fb36f09df11bf9cd64cbc82b3cf5a1f6ea6c6ae177167615f05e3a`。Kit 依赖、运行时标记、调试入口均无残留，`debug=false`，但字节码仍含 `FaultLab`、`DemoSession` 及消费 Demo 的三个测试地址，C3 未通过。
- Freeze 回执保留已核对采集方构建身份，即使附件因无新增采样被拒绝。通过构建后的 CLI 再跑真实 API20 原件：不加凭据为 `identity-missing`；加同一采集回执的 HAP 摘要与原件哈希后为 `no-new-sample`，复现摘要与 HTML 均显示应用构建标识；两次均为 1 → 1、不可比较、退出 `2`。本轮没有加入新的真实采样。包含此改动的故障回归 27/27、DevEco 单测重新通过。

## 2026-11-30 · 签名、最新崩溃与 Freeze 构建凭据复验

- API26：读取现存应用元数据为 `0.2.3`。与上一轮跳过构建的安装对照，指定 `QualLensApi26Capture` 完整重新构建成功，覆盖安装仍退出 `1` / `9568332`。本地未找到经验证可重用的同签名候选，旧包未卸载，实例已恢复 `stopped`。历史另一 API26 实例曾能部署，不作为本轮结果。
- API20：冷启动后逐屏遍历系统崩溃列表，定位到上一轮报错时的那条新卡片，其时间与系统原件相符。原报告的「未显示」实际是首屏漏检：旧卡片占满首屏。面板改为按故障时间降序，设备用例按目标设备本次触发时间核对第一张可见卡片，显式等待系统事件到达，防止把屏外历史卡片当成新的。重新构建安装后 18/18 步通过，含上一会话导出选择器及恢复默认。Debug HAP 摘要 `16723b58688719fa591101805bc3bc40aa2bd6b64e091b020984b9c36b7bda50`。两台模拟器最终均确认 `stopped`。
- Freeze：CLI 与 DevEco 支持显式选择采集方构建凭据，使用 `quallens.freeze-build-proof/1` 绑定构建摘要与两个原件哈希。支持真实 Hiview `PACKAGE_NAME`/`PROCESS_NAME` 和主线程事件只在采样行给出 TID 的格式。附带凭据不放宽进程、故障时间、实际目标线程栈和不同采样时刻的约束；生成的补证报告仍不确认业务根因。
- `diagnosis.mjs` 26/26，覆盖有效凭据使两个时间点可比较、附件变化拒绝。以 API20 的真实系统原件和其采集构建记录走同一 CLI：不带凭据返回 `identity-missing`；带凭据并重复同一原件返回 `no-new-sample`，前后均 1 份且不可比较。这证明身份门槛及重复防护，**还没有真实的第二采样时刻，因此 D2 正向实测未通过**。
- `pnpm test:all` 首轮只在配置测试失败：它仍按旧长版规则要求正文出现 `ArkTS`，而实际设置 API 一直返回现行短版模板。断言改核对现行标题及严格类型、V2 要求，产品模板和个人配置未改；重跑 46/46 入口通过。`acceptance:check` 与 `acceptance:gate` 仍退出 `1`：`PRODUCT_SOURCE_CHANGED`、`SAVED_MATRIX_STALE_OR_MISSING`。
- 离线知识回归执行 12 个查询：`Repeat virtualScroll`、`@Local @Monitor`、`ArkWeb onInterceptRequest`、`HiAppEvent APP_FREEZE`、`15500001`、`11100001`、`801`、`401`、列表懒加载、`canIUse` 回退、AppGallery 截图、OpenHarmony `UIAbility onCreate`。首条引用 12/12 可用来源哈希和行号读取。首条相关性未全部通过，例如 `15500001` 命中 `Text`，OpenHarmony `UIAbility onCreate` 命中 HarmonyOS 安全实践；Y7 仍需平台和错误码排序复验。已为 ArkWeb 协议标签 `API02` 和长错误码被误识别为 SDK 版本新增回归。
- 版本标注修复后 `regression.mjs` 22/22；最新 `pnpm build:dist` 成功，`dist/quallens-0.2.7/SHA256SUMS` 四项均匹配。`pnpm release:check` 仍失败：发行回执、P4 验证和验收矩阵均为旧源码或旧产物，尚未冻结 0.2.8，未发布。

## 2026-11-30 · API20/API26 冷启动与取证复验

| 设备 | 命令与结果 | 验收状态 |
|---|---|---|
| `QualLensApi20Current` | `emulator start --boot-mode coldboot`、`run --module entry --product default --build-mode debug --device QualLensApi20Current` 均退出 `0`，实际设备 API 为 20。`runtime-faults.mjs --live-device --cases freeze` 退出 `0`，采到 1 份新的目标应用 `APP_INPUT_BLOCK` 原件。 | Freeze 采集通过；回执为 `missing`，同期目标采样 `1 → 1`、不可比较。系统原件无应用构建标识和配套采样引用，`/data/log/faultlog/freeze/` 对当前调试权限不可读；正向补证仍待实测。 |
| `QualLensApi20Current` | `device-switch.mjs --live-device` 退出 `1`。已通过 16 步，包括启动、五种 Mock 场景、环境切换、下次启动待生效与重启实效、日志暂停/继续、性能及网络记录、问题包两个选择器。 | 系统生成新 JS 崩溃，应用内面板未观察到对应的新卡片，延迟检查也未在可见卡片中确认；因此上一会话导出和后续恢复默认步骤未通过验收。选择器覆盖不等于实际保存与读回 ZIP。 |
| `QualLensApi26Capture` | `emulator start --boot-mode coldboot` 退出 `0`；`run --module entry --product default --build-mode debug --skip-build --device QualLensApi26Capture` 退出 `1`，系统码 `9568332`，`install sign info inconsistent`。 | 未安装候选、未开始采集；保留原应用与数据。需与现有安装同签名的候选，或单独授权卸载后安装。 |

API20 Debug HAP SHA-256：`e347c5b854a96597f3cb13d508352cb711bb24681d712d82a5b7db96200c9657`。新 Freeze 原件：`0708912d4b5f02922809fabda52941e1caf24ab8853945911d8bdfc857adde80`；对照用新 JS 原件：`d674af5ffdb948c020173ac139038c063bb24465f3c74b88271ef6231afd6175`。两份均为开发验证样本，不计入独立评测。候选四件套 `shasum -a 256 -c SHA256SUMS` 全部一致。两台模拟器均恢复至 `stopped`，未执行卸载、重置或系统设置变更。

## 2026-11-30 16:15:19 CST · D2 补证与同批开发候选回归

- JS 映射现在按缺失、身份冲突/不可读、已解析但证据不足、已提供可信调用线索分别出回执，携带输入附件；位置变化由共享分析层确定。Markdown、HTML、DevEco 和 DSH 聚合投影消费共享数据。缺 Native 故障线程时，DevEco 提供重新导入完整原件的操作，保留旧报告，排除其他线程；该入口暂无同事故附件合并及前后归属回执。没有把可用的映射或故障线程参考当作业务根因。
- `diagnosis.mjs` 新断言先失败、修复后 26/26；`pnpm test:dsh` 40/40、`pnpm test:ide`、`pnpm check` 通过。九个 ZIP 逐一对照已登记的 SHA-256，从共享原件导入层重跑，模式 9/9、HTML 首屏日志参考 8/8。CLI 的文本 `analyze --input` 不接受 ZIP（`CLI_INPUT_UTF8`）；本轮九包结果不计入 CLI ZIP 入口验收。
- ArkUI 扫描 `p1-quality.mjs` 20/20；验证工程 `docs.mjs --live-build` 10/10，实际 Hvigor 编译 28 个示例、失败 0、未验证 0、明确不支持 2，类型错误负向对照通过；尚未重编真实消费工程。Debug Kit `regression.mjs` 21/21，仅为逻辑验证，不能替代设备上的 Demo、问题包往返、debug/release 排除。
- `pnpm build:dist` 生成同一工作区源码的本地验证四件套，仍用源码声明的 `0.2.7` 版本号，未发布。SHA-256：DevEco ZIP `d56c1d4eb7183bbde6c66cfdf983c26b476c4db26a5929ceb14e08da04f5e696`；CLI TGZ `9678413fd568fd8f9e0741d4700a7f0e0152a42885f07eaa7de464391327feef`；DSH TGZ `54697dc36aa483cc91608191aada57f22fadd1a55c7a314538598baad9584589`；Debug Kit HAR `eae75be6b71e8480fa7d3ed76bb97218c08903450e6df40cf9a51ca5ebd9a6ce`。这批产物尚无 API20/API26 运行或个人 DevEco/DSH Desktop 同批回执。
- Freeze 旧原件缺同事故、同应用构建的第二个采样时刻，本轮未以复制字段或合成数据充当实测。专用 `QualLensApi20Current` 与 `QualLensApi26Capture` 当前停止，待获准冷启后重采并恢复停止状态。
- 候选证据复核：QF-01～07 输入 SHA-256 全部一致。QF-01、04、05 超出正式兼容范围或为历史样本；QF-02、03 缺可确认的 API、对应构建与原场景复测；QF-06 仍缺完整 faultlog、对应构建与同场景可核验前后回执；QF-07 尚不能证明系统崩溃。参与实现者的证据核查不等于人工独立签署，正式分母仍为 0，未计分。

## 2026-11-30 15:37:17 CST · 42 项实现与验收对账

「部分」表示存在本版改动或实测，整项条件仍未满足；「待」表示已有能力可以复用，但缺本版交付或验收证据。「受阻」明确缺哪个输入；「未触发」保留 P2 核对条件。发现能力入口、旧版回执或专项测试通过均不自动销项。

| ID | 当前状态 | 依据与待补齐项 |
|---|---|---|
| A1 | 受阻 | 已有评测脚本；缺未曝光项目、非实现者标注及基线/候选同口径 TP/FP/FN。 |
| A2 | 部分 | `p1-quality.mjs` 20/20，覆盖固定／未知长度列表和嵌套临界分层；仍待 A1 外部误报与漏报证据。 |
| A3 | 部分 | 隔离 DevEco 验证重复属性的预览、取消、应用、自动同文件复扫及精确撤销；另验证手动项无自动候选、旧预览和撤销不覆盖后续编辑。逻辑回归拒收不完整、取消及其他扫描的结果；仍需个人 DevEco 通知和现场走查。 |
| A4 | 本地验证通过 | [CLI 指南](../user/cli.md#512-门禁级别)已补本地改动文件、基线、CI 报告和 Hvigor 示例。CLI 30/30，含 0/1/2 门禁和 SARIF/JUnit；趋势 7/7。真实 Hvigor 产出 JSON、SARIF、JUnit，并按门槛拦截。仍需随候选冻结复核。 |
| A5 | 未触发 | 尚无同设备、配置、操作和窗口的配对 Trace。 |
| B1 | 部分 | 两个工程共 294 项源码路径与静态输出对账通过，修复 Markdown 漏版本和返回类型；CLI 两个文件 18 个契约与整工程清单一致，缺个人 IDE 源码跳转复验。 |
| B2 | 本地验证通过 | `validation/docs.mjs` 在验证工程实编 28 项、明确不支持 2；在真实消费工程默认范围实编 169 项（其中 HAR 18）、明确不支持 95。两组失败和未验证均为 0，均通过类型错误负向对照；冻结后需绑定候选回执。 |
| B3 | 部分 | 真实 Bridge 按符号编译 `LabMetric` 并核验实际 SDK；同一示例摘要下，拒绝旧解析器或工程配置摘要。工作台复用失效校验撤下旧错误跳转，原生组件覆盖保留当前契约。仍缺个人宿主中的实际 SDK 切换、旧回执刷新、错误跳转和 Previewer 恢复。 |
| B4 | 部分 | 移除文档生成时按文件名清理，预览拒绝覆盖异内容；IDE 单测通过。仍需个人宿主验证未保存编辑、窄窗与 Previewer 恢复。 |
| B5 | 本地验证通过 | 从 B2 实编差异选取可选构造参数：消费工程相同 264 个契约新增 2 个编译通过示例，既有 169 个不退步；必填依赖仍拒绝生成，类型错误对照通过。待随候选冻结核对。 |
| C1 | 部分 | 0.2.8 当前源码在 API20 模拟器 6.0.0.48 安装后 `device-switch.mjs --live-device` 通过 19/19、无跳过，覆盖环境切换、下次启动配置、Mock 四态、过期结果、日志、性能、网络、问题包选择器、崩溃前会话与恢复默认。仍缺 API26 同签名覆盖安装。 |
| C2 | 部分 | CLI 已直接重放九个真实 ZIP，来源哈希未变，篡改被拒；API20 实际保存候选 ZIP 并通过系统选择器再次导入和只读回放。Download 回读权限被拒，HDC 应用调试目录也拒绝回读；仍缺同一保存件在个人 DevEco 中往返核验。 |
| C3 | 部分 | Debug 实际安装并加载；Release 实包与反汇编已排除 Kit、故障实验与测试地址。隔离副本实编同配置候选及无 Kit 基线，解压体积同为 123490 字节，门禁签收 `size`。仍缺 Release 设备行为及完整负向设备回归。 |
| C4 | 部分 | 已显示 Mock 请求的实际来源与规则竞争说明，区分持久化失败和仅当前会话生效；缺读写失败与大字号设备走查。 |
| C5 | 部分 | 当前和历史会话证据清单已在同一 API20 Debug HAP 走查到系统另存；缺候选真机 ArkWeb。 |
| D1 | 部分 | 九包已在共享层及 CLI 复验，模式 9/9、历史位置 8/8。API20 两次 `JsError` 与同次系统原件全部帧一致（1/1、4/4）；`NativeCrash` 同事故 PC 帧 32/32 对上原件，冷启后可从界面读回，再用测试会话包复验桌面回调摘要；原件独有的 ArkTS 帧不冒充回调帧。仍缺同候选宿主与完整采集归属矩阵。 |
| D2 | 部分 | JS、Native、Freeze 均有共享回执；CLI 实测 SourceMap 正反例、Native 原件衍生对照。DSH 内嵌 CLI 重放同原件衍生的 1 → 2；同构建跨事故实采附件被拒。新版 API20 回调与原件同包、同 PID、故障时间差 0 ms，构建与 HAP 一致；CLI 和隔离 DevEco 均验证了实采原件的构建凭据，隔离 DevEco 也拒绝了错误凭据。仍缺 API26 回调、同事故独立附件、自然缺栈原件和个人 DevEco／DSH Desktop 验收。 |
| D3 | 部分 | 已隔离模型自由文本，核验步骤绑定前提和证据，负例与显式 DeepSeek 合成日志/离线回退通过；尚缺同候选宿主切换验证与独立真值对照。 |
| D4 | 部分 | 五类 ArkTS 建议通过回归；API20 隔离探针的 JSON、URI、空列表、不可调用值和真实 `BusinessError` 五例均已复跑并关联设备回执（后两例为 2026-12-01 补测）。真实 `BusinessError` 由独立 `Error code` 字段识别，消息内嵌错误码冲突或缺少错误码时拒绝。`--static-rescan` 已可关联 `fix verify` 回执并绑定候选文件与当前源码，源码变化或文件不符时拒收；静态与设备阶段分开显示。仍缺真实 API20 崩溃报告附静态回执及个人宿主验收。 |
| D5 | 部分 | 新增单独计分与冻结真值校验，专项回归通过，旧门禁不变；缺合格独立样本、审阅回执，以及同输入的三组实测对照。 |
| D6 | 受阻 | 当前 CLI 开发 TGZ 已离线安装复算 158 条，直接机制 60/60 可按同一目录哈希读回；完成字段和精确重复核对，仍需候选冻结后核对。外部候选缺完整原件、构建身份和非实现者复核。 |
| X1 | 部分 | 个人 DevEco 已验证上一轮 Freeze 主路径，DSH 现装插件可加载侧栏和报告。新构建四件套尚未在两端同时加载，四项入口、流式终态及审批仍待同候选实测。 |
| X2 | 部分 | 隔离原生组件矩阵六轮通过，920/1440 px 通用正文最小占比 96.1%/83.3%。个人宿主仅有历史 Freeze 深色约 290/900–980 px × 四档，仍缺精确停靠尺寸、浅色对比、设置与筛选草稿矩阵。 |
| X3 | 本地验证通过 | 0.2.8 四件套已发布并回下载核对 SHA-256 4/4，源码身份 `30f06353…`（1450 份），`release:check` 通过；CLI/DSH 包含静态复扫与错误码展示。正式材料已同步为 0.2.8，0.2.7 及更早材料归档。 |
| X4 | 受阻 | `acceptance:check` 矩阵一致性通过，但独立真实工程评测仍失败，`acceptance:gate` 退出 2；API26 覆盖安装、个人宿主和独立准确率仍缺证。 |
| X5 | 受阻 | 需 5 名非实现者试用，缺到场与计时记录；不得以开发者复测计数。 |
| X6 | 部分 | 完成千文件基线对照、CLI 固定输入 10/10、同一 Bridge 进程 120 次扫描与 12 次取消恢复，以及三条已安装 CLI 路径的网络探针和结构化脱敏验证；仍缺个人宿主长跑、阶段化取消和宿主隐私实测。 |
| Y1 | 部分 | 验证工程完整报告有 18 组，同身份复检可比，单页/全工程不混比；待个人宿主内验证跳转、长 Token 与筛选保持。 |
| Y2 | 部分 | 生成的原生组件由实际目标 Entry 编译，站点同一符号从未验证变为通过；多页隔离、取消、深浅色和窄窗仍需宿主回归。 |
| Y3 | 部分 | 当前 CLI 以 API20 三张不同页面截图导出预览和单张；隔离 Chrome 离线打开迁移后的四个 HTML、解码 12 个内嵌图，并逐张打开当前三张 PNG。重复和缺图负例通过。仍缺个人宿主反馈和物理设备素材。 |
| Y4 | 部分 | 真实消费工程离线预检、验证工程截图正反例已完成；需真实整套材料、目标终端规格及人工入口走查。 |
| Y5 | 部分 | 真实消费工程三类治理有回执，修复无障碍中断和包体参数；Local Test 同工程有通过与失败回执。缺候选宿主任务和实际读屏等验证。 |
| Y6 | 部分 | API20 同进程两份实采 Trace 均无完整应用帧；改后无预算时不再显示零超预算，配对结论仍为未验证。真实 V8 Heap 根节点兼容、单份导入和采集条件正反例通过。仍缺设备 Ark Heap、有完整帧且身份可核验的 Trace 对照、取消、旧报告和个人宿主实测。 |
| Y7 | 部分 | 重放 15 个固定查询，14 个首条引用可读回；OpenHarmony `UIAbility.onCreate` 和 AppGallery 截图审核引用均已复验。`15500001` 尚无可核验的公开定义，部分实践与错误码结果首条仍不够直接，宿主正文与元数据待复验。 |
| Y8 | 待 | 已有模型与会话功能；缺候选本地/DeepSeek 切换、取消、恢复和审批拒绝验证。 |
| Y9 | 部分 | 当前 CLI TGZ 离线安装、真实工程输出冲突和重试已验证；Hvigor 已有实跑，CLI/DSH 内嵌运行时一致。仍缺 DevEco 262+、Windows 和个人 DSH Desktop 同候选路径。 |
| Y10 | 部分 | API20 同 Trace 往返、状态编辑、大字号 Web DOM/存储遮罩/快照已实测，性能降档有逻辑对照；仍缺 ArkWeb 请求详情、长字段复制及设备侧降档验证。 |
| H1 | 部分 | 已记录官方 API26 发行说明、审核指南及本机 SDK；待每周及冻结前复查。 |
| H2 | 部分 | 已核对官方 API26 变化、本机 API26 SDK 的状态、列表、Web、故障和 Heap 接口签名与起始版本，并逐条关联 API20 已有实跑。缺独立 API20 SDK 对照、弃用与迁移全量核对，以及未覆盖分支的设备复验。 |
| H3 | 部分 | 本地 `skill:check` 和 12 项离线引用读取通过；已新增并复验 OpenHarmony `UIAbility.onCreate` 上游资料，已记录开发曝光、适用范围与许可；其余官方来源刷新与相关性复验待继续。 |
| H4 | 部分 | [DevEco CLI 接入说明](../deveco-cli-integration.md)已更新 Testing/Verify 过时状态。本地 `check/log/ui --help` 退出 0，`testing --help` 退出 1、客户端未安装。确认 CLI 1.3.12、Hvigor 6.26.4、ohpm 26.0.0.630；API20 UI 与真实 Hvigor 命令有回执，API26 与兼容矩阵仍需核对。 |
| H5 | 部分 | 已核对审核指南截图条款及现有素材检查，新增设备等待暂缓；待终端规格、材料与真实样本预检。 |

## 个人 DevEco Freeze 停靠宽度与字号复验

在个人 DevEco Studio 26.0.0.821、深色主题，复用上一轮同一候选插件和同一份 Freeze 补证报告。用宿主的「延伸至右侧／左侧」改变停靠宽度，用宿主缩放提示确认字号；宽度由截图中工具窗左右边界估算，包含工具窗边框，不是 Swing 内容区的精确尺寸。

| 停靠宽度（截图估算） | 100% | 110% | 125% | 150% |
| --- | --- | --- | --- | --- |
| 窄档约 290 px | 可读，拒绝回执和选择按钮可见 | 可读，拒绝回执和选择按钮可见 | 报告保留，补证区随正文滚动 | 补证回执和选择按钮可滚动到达；长内容换行，工具窗标题缩略 |
| 宽档约 900–980 px | 报告和底部操作可见 | 报告和底部操作可见 | 报告和底部操作可见 | 拒绝回执和选择按钮可见，仍为 1 → 1 |

八种组合均保留同一报告；所查看区域未见整页横向滚动。窄档 150% 下从完整报告返回，向下滚动可见「未采用附件」「1 → 1」和「选择采样日志」。缩放时报告仍在，但部分档位切换改变了当前滚动位置。结束后恢复 100% 缩放、原约 520 px 停靠宽度及项目侧栏。

此轮验证范围为 Freeze 报告的深色主题停靠回归。精确 320/920 px 内容区标定、浅色主题对比度、其他任务筛选及草稿保持均未验证，X2 保留待完成。

## 2026-11-30 15:16:27 CST · 个人 DevEco Freeze 回归

- 在个人 DevEco Studio 26.0.0.821 的 `QualLensDebugKit` 工程走通「分析故障 → 选择文件 → 开始分析」。真实原件显示 `APP_INPUT_BLOCK`、「补证前 1 → 补证后 1，无法比较」与「业务根因待复现确认」，与候选 CLI 实测一致。
- 在同一报告用「选择采样日志」选入另一事故的真实原件。报告明确显示「未采用附件」，前后均为 1、无法比较；未展示已采用的附件。滚动后打开「完整报告与证据」，可见分析依据与证据缺口。两份输入副本走查前后的 SHA-256 一致。
- 已在个人宿主当前约 520 像素宽的右侧停靠面板验证上述主路径。分隔条拖动未改变工具窗宽度，宿主调整快捷键提示与 macOS 冲突；未取得 320/920 像素两档或字号矩阵的证据。真实同事故且同应用构建的第二份采样仍缺失；D2 的真实正向补证以及 X1/X2 的剩余宿主矩阵保持待验证。

## 2026-11-30 14:58 CST · 个人 DevEco 回归准备

- 安装前在个人 DevEco Studio 26.0.0.821 确认 `QualLensDebugKit` 已打开，工具窗可见。`pnpm build:ide` 成功，以 `pnpm install:ide --zip` 显式安装包含 Freeze 时间修复的候选 ZIP；ZIP SHA-256 为 `dbc98572b898d97aa2c62eda80598f7bf71f4b2b34aa825a0d27196baed877a1`，安装后的主 JAR 与 ZIP 一致。工程仍使用 `0.2.7` 版本号，本包仅供迭代验证。
- 重启后桌面访问返回 `ordinary desktop lock state changed`，未能确认宿主加载候选或执行界面用例。两份真实 Freeze 原件的本地验证副本已准备，哈希与上次记录一致；待桌面可操作后执行导入、采样数显示、错误附件拒绝及宽窄停靠走查。D2、X1、X2 均未标记通过。

## 2026-11-30 14:55:00 CST · D2 Freeze 模拟器实测

- 专用 API20 模拟器冷启后以 `devecocli run --module entry --product default --build-mode debug --device QualLensApi20Current` 重新构建、安装并启动验证应用，冒烟通过。`validation/runtime-faults.mjs --live-device --cases freeze` 两轮各采得一份新的目标应用 `APP_INPUT_BLOCK`，均保留 62 个故障目标线程帧。两轮 HAP SHA-256 一致：`16d0ff5d3db46dfb7b980cebc059764da78171eabb6887b3f35a2baf126188e0`。
- 首轮发现 Hiview 的 `YYYY/MM/DD-HH:mm:ss` 故障时间未被同期采样对照接受，原日志的有效采样被计为 0。新增失败用例后调整本地时间解析；`pnpm test diagnosis.mjs` 25/25、`pnpm build:node`、`pnpm check` 和 `git diff --check` 通过。修复版在首轮原件重放和第二轮新日志中均读出 1 份采样；只有 1 个采样时刻，因此代码退出 `2`、根因保持未确认。
- 使用真实原件作为补证附件，缺少可核对的应用构建身份时拒绝采用，前后计数不变。系统日志的 `Build info` 属于设备构建，不能填补应用身份。正向采用与回执由测试夹具覆盖；没有取得同事故、同应用构建且有第二采样时刻的真实附件，真实正向补证与个人 DevEco UI 回归均待验证，D2 不标完成。
- 系统原件 SHA-256：首轮 `d1a5321914f1ec87b8c5b6eccbe13207d85c6d117afd9ac5f00ebcaefd33f5a3`，复验 `acca906030c8361048e8b484b4d2a4e57d1063ad785d0ad226fa240f44ec4298`。原件临时保存在仓库外。本次是开发者触发实验，不进入独立评测分母。模拟器已恢复 `stopped`。

## 2026-11-30 14:45:57 CST

| 任务 | 当前状态 | 证据与下一步 |
|---|---|---|
| D2：Freeze 首批 | 首个切片已实现，D2 整项未完成 | `crash.ts` 的 Markdown/HTML 及 DevEco `FaultPanels.kt` 显示已采用附件及其改变范围；拒绝时不展示为已采用，只有单份可信采样时仍不完整。`pnpm test diagnosis.mjs` 先复现缺少回执，修改后 25/25；`pnpm test:ide` 与 `pnpm check` 通过。待用模拟器生成真实现象并回灌；JS、Native、DSH 等余项仍待执行。 |
| H1：起点记录 | 部分完成 | 已通过真实验证工程预检；本机 DevEco CLI `1.3.12`，工程目标 API26、兼容 API20。已核对下列两处官方入口；其余 Kit、SDK、构建工具和 AppGallery 仍需对照。 |
| A1–A5、B1–B5、C1–C5、D1/D3–D6、X1–X6、Y1–Y10、H2–H5 | 待执行 | 未挪用 0.2.7 的实测或旧报告作为本版验收；P2 先核对触发条件并保留处置记录。 |

运行准备：API20 `QualLensApi20Current`、API26 `QualLensApi26Capture` 初始均为 `stopped`。先用 API20 覆盖 Freeze 首批，之后按清单切换设备。模型调用待相关功能验证时，以 DeepSeek Flash 和用户指定的本地凭据完成；未在日志或仓库记录凭据。

官方变化台账（2026-11-30 首批）：

| 来源 | 已见信息 | 适用边界与处理 |
|---|---|---|
| [华为 DevEco Studio 官方概览](https://developer.huawei.com/consumer/cn/deveco-studio/) | 列出状态变量调试、MiniDump 解析、跨语言内存分析；CLI 和 DevEco Code 是两个安装项 | 对应 A、D、Y6、H4。概览未给出目标 CLI 的导出契约和各能力所需 SDK；先记为候选互补来源，待按实际工具验证。 |
| [DevEco CLI 项目仓库](https://atomgit.com/openharmony-sig/deveco-cli) | 官方生态仓库的 `develop` 页可读；显示 `b14154a9` | 分支提交仅用于跟踪，不替换本机稳定基线；下一轮对照官方发行、实际命令帮助和结构化输出。 |
