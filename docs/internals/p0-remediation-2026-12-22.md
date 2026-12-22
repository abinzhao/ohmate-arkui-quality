# QualLens 0.8.1 P0 整改与验收记录

审查基线：`master@3e290e5`。当前为本地修订候选；[验收状态](../acceptance/STATUS.md) 中的历史证据不转记到本次候选。

| 编号 | 已实现 | 验收及剩余条件 |
|---|---|---|
| P0-01 | 分开记录运行源码、Demo、构建输入和包装身份；根 CHANGELOG 纳入 HAR 缓存；三个发布入口核对已提交候选、发行说明、四件套和市场索引的准备回执 | 身份变更和无回执阻断已通过本地验证。没有满足完整发行门禁的候选，未执行远端发布 |
| P0-02 | 模拟及结构审计与独立通过分开；正式门复核外部可信公钥签名，并要求重算冻结指标 | 签名正负向回归通过。真实项目与故障真值、非作者签署及双 80/双 90 结果待取得 |
| P0-03 | 跨文件扫描跨批补齐；首批拒读后继续，超出源码预算保留未覆盖项 | 单批/分批发现和拒读后的继续扫描已回归；5,001 个快照分 21 批仍命中跨文件规则，并按预算标记不完整；正式性能收据待测 |
| P0-04 | 读取模块实际使用的页面表，以真实编译源码映射证明 Entry 示例参与编译；回执记录目标和页面资源 | 标准和自定义页面表正负实编成功；唯一工程 28 通过、2 不支持，真实消费工程 178 通过、86 不支持；公共组件分别 10/10、109/109，有效示例无失败或未验证 |
| P0-05 | HTTP、Web、失败回退共用 Mock 总开关；启动恢复规则不改写开关 | 两档设备已验证 HTTP Mock、真实本地请求和全局 Mock 开与关跨进程重启保留。Web 真实本地请求已验证，Web Mock 拦截和失败回退场景未完成设备验收 |
| P0-06 | API21+ 调试宿主预登记与扩展同名的观察者；有界脱敏、原子暂存、入库后确认 | 两档设备均观察到 JS Crash 后的上一会话轨迹。API26 的冻屏后自发 `SIGKILL` 实验已验收系统拉起、暂存、重启入库与关联 ZIP；自然冻屏复验原进程在 60 秒后恢复，未通过自然退出验收；真机未验收 |
| P0-07 | 候选构建回执绑定源码与 HAP 字节；设备报告核对应用内构建 ID，API20 和 API26 分别必需；DSH 共享输出协议补齐 `timeline`、`stages` | 真实消费工程实编已通过。个人 DevEco 的单文件和工程报告均已打开完整修复预览；工程复验时目标文件已打开。DSH 桌面单文件扫描、对话回写、侧栏及报告预览已通过。两台备用模拟器同包安装、启动与构建 ID 核对均通过；完整设备报告仍为 0/2 |

- `pnpm check`：通过。DevEco `check arkts`：退出 0，有 SDK 兼容等告警；Code Linter 报告所检文件为 0，不算覆盖。
- `pnpm test:all`：59/59 个入口通过，904 个子项中 896 通过、8 个条件跳过、0 失败。最后补核 HAR 的 `readme.md` 包装身份后，`acceptance-status.mjs` 18/18 通过。
- `node packages/QualLensDebugKit/validation/prepare-device.mjs p0-demo-candidate`：产出候选 Debug HAP，源码与字节哈希可核验，未配置签名。
- `pnpm acceptance:gate`、`pnpm release:check`、`pnpm release:readiness`：均退出 1。当前源码与历史矩阵及发行回执不符，同时缺独立真值、当前宿主/设备证据、发行性能和当前提交的 CI 回执。发行就绪为 1 就绪、5 待补、2 未通过。

## 个人宿主和模拟器验收补录

候选源码身份：`be69f6c08bc5df9edfa592417e2865da845542de7a364c85b0d35164faf80a44`。`pnpm build:ide`、`node scripts/build-dsh.mjs` 均成功。验收使用本机已安装的个人宿主，结果限于以下实际操作。

| 验证对象 | 实际结果 | 边界 |
|---|---|---|
| DevEco Studio 26.0.0.821 · 右侧停靠窗 | 插件加载、Core 就绪；从宿主动作运行工程扫描，报告 `23c71159-7ae1-4418-ad44-f3b676843396` 为 `completed`，87 个文件、85 条发现、0 个未纳入。报告分页与问题详情可打开 | ZIP SHA-256：`b6dad9b702b107fa11642f877ab1c3d948040054a9eaab410e539c4f95be59d8`。未覆盖完整布局、读屏和文档预览 |
| DevEco Studio · Quick Fix | `ResourceLabExamples.ets:7:9` 的 `ARKUI-IMAGE-DECODE-SIZE` 显示 `.autoResize(true)` 差异；「预览安全修复」提示“源码已变化或该问题不支持安全修复，请重新检查”。磁盘文件 SHA-256 与计划 `contentHash` 一致 | 完整预览未通过。点击「在代码中打开」后未观察到对应编辑器切换，未取得单文件重扫证据。未应用修改。可从 `WorkbenchController.applyFindingFix` 至 `QuickFixService.candidate` 核对报告 revision 与宿主缓存的身份检查；具体拒绝条件待复现确认 |
| DeepSeek Harness Desktop 0.3.0-rc.4 | 实际「插件 → 已安装」可启用候选；在空白会话选中 `QualLensDebugKit` 工作区后，右侧 QualLens 面板出现，概览、UI 设计、审阅、素材、设备、上架 6/6 页签都能切换并显示对应空态或表单 | TGZ SHA-256：`fe25e987890e154cf2045d99b38b14378986b1c99cae5c388a2a021fc1f7a94d`。标准 CLI 安装中途遇到其它插件的离线缓存缺失，使用候选 TGZ 的实际文件短时替换已解析安装目录。未验收标准安装、模型派发、工具回写与报告预览；未发送模型请求 |
| 设备 · DevEco CLI 1.3.12 | `emulator list` 确认 `QualLensApi20Current`（API20）与 `QualLensApi26Compact`（API26）均为 `stopped`。现有 HAP 为 `entry-default-unsigned.hap`，构建 ID `ql-build-9a54858f-e0cd-4773-8964-5fc55db7bad1`，SHA-256 `fbda1943b183d6838b32dc627a2e38c5fbb5f65021db305c733cdc33de84eafa` | 只读预检通过。未启动、安装或签名，不计入设备验收 |

走查结束后，DevEco 原插件和 DSH 原包均已恢复并核对文件哈希。DSH QualLens 开关恢复到禁用，依赖清单、锁文件与模块状态文件与备份字节一致。该记录不刷新正式验收矩阵。

授权后复验：

| 项目 | 实际结果 |
|---|---|
| 模拟器启停 | `devecocli emulator start --boot-mode coldboot QualLensApi20Current QualLensApi26Compact` 退出 0，列表确认两台均为 `running`，分别对应 API20 与 API26。`devecocli emulator stop QualLensApi20Current QualLensApi26Compact` 报告两台均停止，复查列表确认均为 `stopped` |
| 调试签名 | 在真实 Demo 工程执行 `devecocli signature generate --product default --type debug`，退出 1，提示先执行 `auth login`。`build-profile.json5` 与运行前备份逐字节一致。未安装包，未产出设备业务证据 |
| 个人 DevEco 复验 | 同一候选 JAR 启动，实际编辑器打开 `ResourceLabExamples.ets`，工作台显示「QualLens Core 就绪」。随后桌面会话锁定，未取得新单文件报告与预览证据。原插件已原位恢复并校验哈希；示例文件哈希未变 |
| 宿主本地回归 | `node scripts/gradle.mjs validateQuickFix --offline -x bundleCore` 退出 0，`QuickFixCheck PASS`；`pnpm test:dsh` 退出 0，49 通过、0 失败。两者是逻辑回归，未覆盖桌面 Quick Fix 预览和 DSH 工具派发、结果回写、报告预览 |

个人 IDE 打开工程时自动重写了 `entry/oh-package-lock.json5`；退出后恢复了走查前的锁文件。`git diff --check` 通过，重算候选源码身份与未签名 HAP 回执一致。

华为开发者登录成功后的复验：

| 项目 | 实际结果 |
|---|---|
| 签名与构建 | `devecocli signature generate --product default --type debug` 和 `prepare-device.mjs p0-demo-signed-current` 退出 0。签名 HAP 为 `entry-default-signed.hap`，构建 ID `ql-build-3bcfe762-3cbd-4d96-8b6a-6e695c452a59`，SHA-256 `8fde00f2abb549b780b0abacfbf8fa98c23c27e6a396e26bb58a7f0ecef8a978`，签名构建源码身份 `74e681392e04a89b41c89f02d3c71bd09a3d99c7d853b2e374f0ef03bae129d1` |
| API20 · `QualLensApi20Current` | `hdc install -r` 的安装正文为 `9568332 install sign info inconsistent`。只读查询确认旧 Demo 仍安装；未卸载。HDC 进程退出码为 0，实际安装按正文判为失败 |
| API26 · `QualLensApi26Compact` | `hdc install -r` 的安装正文为 `9568288 install failed due to insufficient disk`。设备 `df -k /data` 可用 `436348` KiB，未查询到 Demo 已安装；未清理存储。HDC 进程退出码为 0，实际安装按正文判为失败 |
| 个人 DevEco · 单文件安全修复 | `ResourceLabExamples.ets` 的单文件报告 `484c3b74-c3f8-4cb4-8735-947fdc8ea997` 完成，1 个文件、3 条发现。打开 `ARKUI-IMAGE-DECODE-SIZE` 的完整并排预览，可见一处 `.autoResize(true)` 差异；退出预览后源码 SHA-256 不变。先前工程报告预览拒绝的原因未确认，应用、撤销和复验未执行 |
| 个人 DSH · 桌面工具 | 候选可启用；本机 `127.0.0.1` 夹具通过自定义 OpenAI Chat Completions 地址返回测试模型，Desktop 成功列出它。桌面再次锁定前，未切换到该模型并发出扫描；工具派发、结果回写和报告预览仍未验证。未发送远端模型请求 |

两台模拟器最终均为 `stopped`，签名前的 `build-profile.json5` 与宿主插件均已恢复并校验。DSH 清单恢复到原禁用状态，本轮回环提供商条目已移除、夹具服务已停止。正式设备证据仍为 0/2：候选应用未安装运行，未观察到应用内构建 ID 与设备业务结果。签名构建回执保留其实际身份，恢复签名前配置后不可将它直接登记为当前工作区的设备通过记录。

修复前，DSH Desktop 在隔离的公开 Demo 副本中使用已选的 `TRAE CLI / DeepSeek-V4.1-Flash-1214 MAX` 完成一次会话，调用一次 `quallens_scan`，扫描 `ResourceLabExamples.ets`。

| DSH 验收步骤 | 结果 |
|---|---|
| 工具派发、扫描及落盘 | 通过。`scan.json` 的状态为 `completed`，返回码 `OK`，检查 1 个文件、0 个缺口，发现中严重度 2 条、低严重度 1 条。SHA-256 为 `267093fa689d3a187d351363afd7dd5746d31af86edc234016dc412d8a775a89` |
| 对话工具结果回写 | 未通过。宿主错误为 `tool "quallens_scan" returned invalid output: "value.timeline" is not a declared property (additionalProperties: false)`。归一化扫描结果含 `timeline: []`；[共享工具 schema](../../packages/dsh-plugin/src/tools.ts#L10)未声明该属性且禁用额外属性。[结果类型](../../packages/dsh-plugin/src/normalize.ts#L79)还声明了可选 `stages`，共享 schema 同样未声明；本次扫描未返回 `stages`，其宿主影响待复验 |
| 侧栏同步及报告预览 | 通过。侧栏从已落盘结果显示「静态扫描 · 完成」、3 条发现和当前文件覆盖 1/1；点击「最近产物」中的 `scan.json` 后在 DSH 右侧 JSON 页签内看到 `schemaVersion`、`operation` 和 `completed` |

上述桌面复验未修改产品代码或模型配置；样例源码哈希与验收前一致，原插件及禁用状态已复原。该会话与报告保留在隔离 Demo 工作区。

DSH 输出协议修复与回归：

- 共享协议声明可选 `timeline` 和 `stages`，保留顶层及新增字段内的未知属性拒绝规则。类型检查约束共享协议与 `DshResult` 的顶层字段一致。
- `pnpm test:dsh` 基线 49/49；修复前新增 3 项通过所锁定的 DSH SDK 工具执行管线复现协议错误（49/52）；修复后 52/52，覆盖空时间线、保留证据与阶段，以及拒绝未知字段和非法证据类型。`pnpm check` 通过。
- 按发布打包参数构建新的 `tools.js`，其余插件文件与上一次候选一致。将原桌面 `scan.json` 经修复候选与 DSH SDK 重放，成功生成工具正文和结果卡（1 个文件、3 条发现、1 个报告）。

修复后个人桌面复验通过。DSH Desktop `0.3.0-rc.4` 在新会话「QualLens 桌面复验」沿用上述 TRAE 模型和同一演示文件。候选 `tools.js` SHA-256 为 `22dfeeb66c500dcaf921d1725247dd2e13475ae56769aba7d05b50d9eeddadd4`。

| 步骤 | 修复后桌面证据 |
|---|---|
| 扫描与对话回写 | 会话「轨迹」中有一次 `quallens_scan`，随后显示工具成功正文和对话回复：已完成、文件 1/1、缺失 0、发现 3（中 2、低 1），包含 `scan.json` 入口，未出现 `invalid output` |
| 落盘与侧栏 | 2026-12-22 20:24:17（UTC+8）重新写入 `scan.json`，状态 `completed`、返回码 `OK`，SHA-256 `9b202e9f914b2747c99186aec09bb176c7bd5a878d1861768c47643d6b6b45ed`。侧栏显示「静态扫描 · 完成」、覆盖 1/1、3 条发现 |
| 报告预览 | 从新会话的 `scan.json` 入口打开右侧 JSON 页签，核对 `operation: scan`、`status: completed`、`checked: 1`、`findings: 3` |

仅关闭本次 DSH 扫描回写链路；未复验其他工具的审批或 PTY。模型配置未改，样例源码哈希不变，个人原插件和原启用状态已恢复。

个人 DevEco 工程报告复验：

- 使用同一候选 JAR，在唯一验证工程中通过「QualLens: 检查当前工程」生成新报告 `be9b5d49-0770-42cd-95c4-19a01a4b9179`，状态 `completed`，87 个文件、85 条发现，0 项缺失。
- 从工程报告「建议处理」第 2 页打开 `ResourceLabExamples.ets:7:9` 的 `ARKUI-IMAGE-DECODE-SIZE`，选择「预览安全修复」。完整并排视图显示 1 处差异，目标图片链式调用只新增 `.autoResize(true)`。点击「取消」退出，源码 SHA-256 与走查前相同，个人原插件按哈希校验已恢复，Entry 锁文件与备份一致。该次目标文件已在编辑器打开；未取得目标文件未打开时的预览证据，也未应用修改。
- 设备只读预检通过。无已连接设备；备用 `QualLensFoldVerify`（API20）、`MatePad Pro 13 26`（API26）均为 `stopped`，本轮未启停。已有签名 HAP 的哈希仍与原回执吻合，但旧回执的源码身份与当前候选不同，不能计为当前候选设备运行证据。

## 备用模拟器的当前候选复验

经授权依次冷启动两台备用实例。设备读取的 API 分别为 20 和 26，安装前未发现旧 Demo，可用空间分别为 4,584,560 KiB 和 3,669,332 KiB。`devecocli signature generate --product default --type debug`、`prepare-device.mjs p0-api20-fold-runtime` 均退出 0；同一签名 HAP 在两台 `hdc install` 均报告 `install bundle successfully`。两台运行时都观察到与 HAP 一致的构建 ID `ql-build-4a7b5b41-caaa-4d4c-956d-081f50b4126d`；HAP SHA-256 为 `3d5635ff103cdeefef947e53d213ee22eb4573631146626d6a58669cbda966c0`，测试时签名源码身份 `d85f325d435d3c867b1e9dc3f37209d1ad0f78c876e13fe3667362fc76df2eb4`。

| 场景 | API20 · QualLensFoldVerify | API26 · MatePad Pro 13 26 |
|---|---|---|
| 启动、调试采集、HTTP | 通过；成功、空、503、超时、过期五个场景通过，另观察到 `mock · 200` 切为 `network · 200`，并返回本机数据 | 同左 |
| 环境切换与重启 | `test → staging → test` 通过；全局 Mock 开与关分别跨进程重启保留。首次文本输入被系统输入法隐私授权拦截，下一次启动阈值待测 | `test → staging → test` 通过；阈值 3 改为 35，显示待生效，进程重启后读到 35；全局 Mock 开与关分别跨进程重启保留 |
| Web | 回环页面及真实数据请求通过；未配置 Web Mock 规则，不计 Web 拦截通过 | 同左 |
| 问题包导出 | 生成本地问题包并打开系统另存入口；未保存到用户目录 | 同左；日志另存也已出现平板原生对话框，含 `pickerFileNameTextInput`、「选择路径」和「保存」 |
| JS 崩溃与上一会话轨迹 | `device.mjs --prepare-crash` 与 `--crash-trail-only` 均退出 0，同一崩溃的上一会话轨迹可读 | 已触发崩溃并退出；轨迹脚本等待 `quallens.navigation` 超时，随后从实际平板布局打开本次 `JsError`，确认同一时间窗、上一会话和 10 条可见留存事件 |
| Native、冻屏与延迟入库 | API20 不支持 `FaultLogExtensionAbility` 延迟扩展，未执行此项 | `runtime-faults.mjs --cases json,native,freeze` 退出 0，各采到 1 份真实系统日志；无模型解析退出分别为 0/0/2，冻屏为不完整。重启后面板按发生时间核对到本轮 `JsError` 和 `NativeCrash`，未看到本轮 `AppFreeze`。JS/Native 卡片不能单独证明来自延迟扩展；延迟来源、冻屏入库和故障包导出未通过完整验收 |
| 仓库脚本整体 | `device-switch.mjs` 退出 1，`blocked`；因系统权限停止，未同意授权 | `device-switch.mjs` 退出 1，`failed`；脚本仅匹配手机 `dialog_confirm/new_document_icon`，因此漏判已打开的平板保存面板。该次完整脚本回执不可计为通过 |

同包安装和应用内身份核对 2/2，完整设备报告通过 0/2。两个实例均已恢复 `stopped`；回环映射已移除，夹具服务无残留监听。原工程构建配置已恢复，两份锁文件逐字节一致，未改动产品源码。签名测试保留实际绑定的 HAP 和回执；恢复之前的未签名配置后，工作区总指纹不同，已取得的分线证据不自动转入正式矩阵。

## 平板另存回归与冻屏延迟排查

- [系统另存识别](../../packages/QualLensDebugKit/validation/system-save-picker.mjs)保留手机的两个旧标记；平板需在同一个 `SheetPage` 中同时出现文件名输入框、保存按钮和路径标题。`device-switch.mjs` 的日志、HAR、问题包和关联崩溃包沿用同一判定。实际 API26 平板布局回放通过；`pnpm test repository.mjs` 从基线 9/9、新增平板用例预期失败（10/11）到修复后 11/11。负例覆盖应用内保存按钮、缺少关键控件和跨窗口拼接。
- API26 实例复用上述签名 HAP，运行修后的 `device-switch.mjs --live-device --hap <候选> --output <目录>`，退出 0，20 项通过、0 跳过，含日志/HAR/问题包/上一会话崩溃包四个系统另存入口。回执 SHA-256 `87cbb66055fb6338c14afe1273e5d6a20b8a72d8b485b38a10afebbb7f9b394f`。本次未重新签名绑定工作树，也未指定 `--build-receipt`，故回执为 `passed-partial`，不写入正式矩阵。API26 复验结束恢复为 `stopped`。
- 上轮冻屏日志为 `THREAD_BLOCK_6S`，3 秒与 6 秒主线程堆栈均命中 Demo 的 `blockMainThread`，资源区段显示温度和可用内存正常，确认是预期故障。触发到检查应用面板仅 **176 秒**。SDK 注明故障延迟扩展自 API21 起提供；故障延迟通知资料给出的系统拉起时间是首次故障后约 **30 分钟**，不是保证时限。原实例也在该窗口前停机，所以上轮未观察到 `AppFreeze` 不能用于判定延迟入库代码失败。
- [普通采集](../../packages/QualLensDebugKit/debugkit/src/main/ets/PlatformDiagnostics.ets#L201)收到 `APP_FREEZE` 时只进入轨迹；[延迟扩展](../../packages/QualLensDebugKit/entry/src/main/ets/faultlog/FaultLogReceiver.ets#L13)收到通知后订阅并暂存，之后[采集器启动](../../packages/QualLensDebugKit/debugkit/src/main/ets/PlatformDiagnostics.ets#L228)导入并在 `crashes.json` 写入成功后确认。本机安装信息登记了 `FaultLogReceiver`；未看到订阅或暂存告警也不能证明系统已回调。`pnpm test panel.mjs` 33/33 通过，包括暂存重试、去重和问题包回读；未因此把设备链路记为通过。设备验收需先保持运行直至观察到系统拉起、事件或暂存，再重启 Demo 核对同时间点的入库、去重和问题包。未观察到拉起时，不推断扩展或入库逻辑有缺陷。

## API26 连续运行取证

2026-12-22（北京时间），`MatePad Pro 13 26` 冷启动后复用上述签名 HAP。触发与重启后均在 Demo 页面核对到构建 ID `ql-build-4a7b5b41-caaa-4d4c-956d-081f50b4126d`，HAP SHA-256 为 `3d5635ff103cdeefef947e53d213ee22eb4573631146626d6a58669cbda966c0`。本次仅复验已安装产物，未重签或刷新正式设备矩阵。

- `runtime-faults.mjs --live-device --cases freeze --hap <签名候选> --output <空的项目内输出目录>` 退出 0，采到 1 份真实系统冻屏日志，无采集缺项。23:09:53 开始触发，系统日志文件时间为 23:10:04.129，原因为 `THREAD_BLOCK_6S`，日志 SHA-256 为 `192134a34abf26a2a91f4b18e65fe2199a0dd6966c3186b2bca9f4548bae546e`。该回执只确认系统故障发生。
- 从系统故障日志时间连续运行至 23:49:04，满 **39 分钟**。23:12:21 起每约 15 秒记录运行时间、设备时钟、系统进程和暂存目录，共 **147 次成功、0 次失败**；观测期间系统进程未变，Demo 在 23:49:18 重启前仍是触发冻屏时的进程。窗口内未调整设备时钟、强制启动扩展或写入暂存。

| 取证阶段 | 本轮实际结果 |
|---|---|
| 系统拉起扩展 | **未观察到**。安装信息登记了 `FaultLogReceiver`；对 `FaultLogExtension`、`FaultLogReceiver`、`quallens_faultlog` 等持续过滤的 HiLog 无匹配记录，无法据此判定系统未回调 |
| 扩展暂存 | **未观察到**。重启前的目录基线及连续采样均无 `quallens-fault-*.json`，没有同一冻屏的暂存数据可核对 |
| 重启入库 | **未验收**。23:49:19 同包启动成功；随后只读复查 `crashes.json`，并通过 DevEco CLI 查看「轨迹 → 系统 Crash」的 4 张故障卡片，均未找到本次 `AppFreeze` |
| 故障包导出 | **受阻**。没有可选中的同一冻屏卡片，未执行该故障的导出；原 `last-issue.zip` 的大小及修改时间与重启前一致 |

`devecocli emulator stop 'MatePad Pro 13 26'` 退出 0；随后 `emulator list` 确认为 `stopped`，`device list` 确认实例已断开。当前证据无法区分系统未通知、扩展未收到对应事件，或扩展收到事件后未暂存。

### 延迟通知与暂存的断点排查

依据华为 [《使用 FaultLogExtensionAbility 订阅事件》](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/fault-log-extension-app-events-arkts)（2026-11-11 版），主进程先登记普通观察者 A 和延迟观察者 B。B 在主进程为空回调，扩展启动后以同名 B 接管历史事件。官方调测步骤要求故障后主进程实际退出、保持设备屏幕常亮，并按约 30 分钟**非休眠累计时长**等待。

| 检查点 | 证据与判断 |
|---|---|
| 系统是否进入延迟场景 | 本轮使用 7 秒主线程阻塞。系统生成了 `THREAD_BLOCK_6S` 日志，但直到手动重启前 Demo 仍是故障进程。日志中的 `NotifyAppFault ... processExit:1` 是上报参数，不能替代进程已退出的实测。连续采样只证明设备在线，未单独取证屏幕常亮或非休眠累计时长，故本轮不具备官方调测前提 |
| 扩展是否具备历史事件交付条件 | [主进程](../../packages/QualLensDebugKit/debugkit/src/main/ets/PlatformDiagnostics.ets#L195)只登记 `quallensFaults`；[扩展](../../packages/QualLensDebugKit/entry/src/main/ets/faultlog/FaultLogReceiver.ets#L13)首次使用 `quallens_faultlog`。仓库源码没有同名 B 的主进程注册；核对签名 HAP 的 SHA-256、构建 ID、扩展声明及 ABC 观察者名，与上轮模拟器安装的候选一致。这是明确的交付前置缺口 |
| 是否收包后写盘失败 | 扩展没有在连接、回调进入、收到事件或写入成功时记日志；字段过滤也可能在写入前跳过一条记录。现有故障日志和空暂存不能证明写入代码执行过。无对应写失败告警也不能排除回调未发生或记录未到达写入分支 |
| 为什么重启后没有故障卡片 | 主进程的普通回调只将 `APP_CRASH` 加入故障库；`APP_FREEZE` 写入轨迹，故障库的冻屏入口目前依赖延迟暂存。因此，即使普通订阅后续接到冻屏，也不能单凭重启生成冻屏卡片 |

先补齐主进程与扩展同名的 B，保留不同名的 A；主进程正常接到冻屏时也应走基于同一故障 ID 去重的入库路径。复验时用实际退出的故障确认系统拉起，再分别核对 `onConnect`、`onFaultReportReady`、订阅交付、有效记录数和原子写入结果。仅记录阶段、事件类型、时间或错误码。JS 崩溃可以作为独立对照，不能代替冻屏验收。此次按已留存证据及实际 HAP 排查，未修改产品逻辑或重新运行模拟器。

### 同名预订阅修复及 API26 复验

2026-12-23（北京时间）。`faultLogExtension: true` 仅在声明配套扩展的调试 Demo 启用；主进程与扩展使用同一观察者常量，后台保留预订阅，显式停用或销毁时注销。API20 不注册，普通观察者继续独立工作。扩展调试日志记录连接、回调、订阅、收包、筛选和写入阶段，不记录故障正文。主进程普通收包仍按原行为处理轨迹。本轮未改为普通回调入库，避免把两条路径的证据混在一起。

- `pnpm test panel.mjs` 新增回归先按预期失败（33/34），修复后 34/34 通过；包含 API 门控、订阅返回空时重试、普通观察者与后台分离、停用注销及既有暂存回归。`pnpm test repository.mjs` 11/11。`prepare-device.mjs` 调试构建成功，覆盖安装成功，应用页面验证构建 ID `ql-build-dd2b1692-69e4-49cd-a5b9-0b75cad43613`；候选 HAP SHA-256 `018f16aeebc21e02312ab08e9685f78c1a8ecb7a332ad78c397a692daa6c0ee7`。安装后 HiLog 记录 `host-pre-registered`。

| 冻屏复验 | 系统证据 | 延迟场景前提 |
|---|---|---|
| 15 秒输入阻塞 | 00:07:28.737 `THREAD_BLOCK_6S`；日志 SHA-256 `de0f6d81cd9f1bab1e869de807384a3d92b37bdec0bf1aed67683f53ba38f97d` | `runtime-faults.mjs --live-device --cases freeze --freeze-exit` 退出 2；观测窗内 Demo 未退出 |
| 阻塞期间追加一次输入 | 00:09:58.385 `APP_INPUT_BLOCK`；日志 SHA-256 `bef9088f239ccc90102a16dcef1c0b06b3469dbb0e6bb0e27e6722363e1c5ab5` | 同命令退出 2，回执确认已追加输入，日志 PID 与采样后 Demo 的 PID 相同；第二轮有效电源样本均为 `AWAKE`，未记录息屏 |

两轮故障发生后应用均未退出。有限观测窗内没有扩展回调或暂存证据；未开始以故障进程退出为前提的 30 分钟等待，未执行重启入库和 ZIP 导出。设备原息屏覆盖已恢复，模拟器恢复 `stopped`。签名配置和两份锁文件与构建前一致；本轮为分线开发验证，未刷新正式设备矩阵。

### API26 冻屏后 SIGKILL 四阶段取证

2026-12-23（北京时间）。先用上轮候选复现冻屏并按包名、故障原件、预订阅日志核验 Demo PID。设备 shell 和 `hdc shell -b` 均拒绝外部 `kill -9`，即使 HDC 返回 0，Demo 仍存活。复验改用临时签名候选，在 15 秒冻屏用例结束时调用 `ProcessManager.kill(9, process.pid)` 只向自身发送同一信号。设备 `kill -l 9` 返回 `KILL`，未改变权限。

- 临时 HAP 构建、覆盖安装和构建 ID 核对通过：`ql-build-58eb8080-efe5-41b7-bf72-f010774d81fa`，SHA-256 `05694b573544304ef6fd4765df24eb754249d301854932b912ddb0dfdfc4a600`。`runtime-faults.mjs --live-device --cases freeze --freeze-exit` 退出 0，系统原件为 `APP_INPUT_BLOCK`（00:22:45.966），SHA-256 `07c0e26791b0ad55f59f283cf09fed59105e42867ca9f3b780a32c9c748c0137`。同一 PID 先于故障预订阅，00:22:53.577 记录自身 SIGKILL，00:22:58.279 确认退进程，没有重开 Demo。
- 退出后持续取得 150 次有效样本，0 失败；设备 `AWAKE`，息屏时间未变，系统进程和设备时钟连续。下述四步匹配同一冻屏，单独计为 **4/4**。

| 阶段 | 取证结果 |
|---|---|
| 系统拉起扩展 | **通过**。00:52:57.635 记录 `extension-connected`，距发送信号约 30 分 4 秒；紧随其后是 `extension-ready`、`extension-subscribed` 和收到 1 组事件 |
| 扩展暂存 | **通过**。00:52:57.654 记录已写 1 条，读回 547 字节 JSON。包名、故障时间 `1797956565966` 和 PID 均与系统原件相同；暂存 SHA-256 `fd0daed2930e598f4333137ae080dc6064eb67659d2d69d257724a20383d5644` |
| 重启入库 | **通过**。仅启动 Demo 一次，00:53:24.378 落盘 `crash-1797956565966-AppFreeze`，关联原会话及候选构建；暂存文件随后确认移除，面板只显示 1 张匹配的冻屏卡片 |
| ZIP 导出 | **通过**。在该卡片点击「导出关联会话」，确认生成新 ZIP，系统另存窗口可打开。本轮从应用沙箱取回 ZIP，未在设备目录另存。ZIP 为 `single-hap`，13,020 字节；`crashes.json` 的故障记录与入库条目一致，`session.json`、`crashes.json`、`context.json` 的 3 个清单 SHA-256 和 ZIP CRC 均通过。交付 ZIP SHA-256 `feafb356c2f6de72609ee9982aaf523083e306d07790c4875f142e3ff1fd82ef` |

临时夹具、签名配置和两份锁文件已逐字节恢复；原候选已覆盖装回，原息屏设置已恢复，模拟器为 `stopped`。这组证据覆盖 API26 模拟器上预订阅后自发 SIGKILL 的延迟链路；自然冻屏退出、真机和正式设备矩阵未由本轮替代。

### API26 自然冻屏退出复验

2026-12-23（北京时间）。在同一模拟器冷启动后安装 60 秒阻塞的临时签名候选，使用普通 `aa start` 启动。验证脚本要求启动前 Demo 未运行，流程无 `force-stop`、`kill` 或应用自身退出指令。设备 `aa appdebug -g` 未列出该应用的等待调试状态。应用内构建 ID 为 `ql-build-d0610b48-e63c-4990-a62b-1d85528e486a`，HAP SHA-256 `607c60f640ed41c7e1cb6afc2ee227de72c3c5e49afc1a13564caf1b23c73690`。

- 同一 PID 已记录 `host-pre-registered`；01:00:58.297 开始阻塞，期间追加一次输入。系统生成 `THREAD_BLOCK_6S` 原件（01:01:06.075），SHA-256 `41a50806c22998f8f023e18c3cbf982994bf9b6ff9dc9b96f74c110377f45a34`，故障栈命中主线程阻塞夹具。
- 01:01:58.297 同一 PID 记录已结束阻塞，01:02:45.921 再查仍存活。系统原件中的 `NotifyAppFault ... processExit:1` 只表明故障请求参数；没有实际退出。故障采集返回 `incomplete`（退出码 2）；16 次设备状态采样均为 `AWAKE`，息屏记录未变化。本次证据无法解释该模拟器为何未结束应用。
- **自然退出未通过**。未进入以退出为前提的 30 分钟延迟通知窗口，未执行后续重启入库或导出。自发 SIGKILL 的 4/4 证据保持独立；待在能实际观察到系统结束冻屏进程的真机上复验。

原应用候选、息屏设置、临时夹具、签名配置和两份锁文件均已恢复；观察进程已结束，模拟器确认 `stopped`。

后续按以下顺序验收与整改：

1. 完成余下设备验收。API20 在处理首次输入法隐私授权后补跑下一次启动阈值；两档补实际 Web Mock 命中/关闭及失败回退测试。API26 已有自发 SIGKILL 四阶段证据，继续补自然退出及真机对照；平板另存入口已复验，正式回执仍需与同轮签名产物绑定。完整设备报告和正式矩阵按实际结果刷新。DevEco 还可单列目标文件未打开时的预览稳定性回归。
2. 并行准备独立真值与性能、CI 证据。由非作者冻结真实工程与故障样本，签署并复算；发现率和 Top1 均须 ≥80%，同时满足项目双门限。补两条 CI 和 REL-01 的 12 类性能收据，再刷新矩阵和发行回执。
3. P0 证据齐备后进入 P1。先处理会改坏源码的 Quick Fix、跨文件参数规则、文档冷热缓存与路由缓存、请求终态/Mock 容量/旧 API 降级、故障轨迹容量；再处理隐私和上架预检，以及 DevEco/DSH 的取消、锁竞争及配置写入。
4. P2 根据实测推进：先测扫描延迟、内存及面板开销，再做并发、包体、模块职责和增量规范治理。
