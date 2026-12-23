# QualLens 核心修复与本地验收（2026-12-23）

**工程阶段部分完成，课题 4 与正式发行均未通过。** 本轮 10 个在列 P1 编号、P2-11 和经实包确认触发的 P2-09 均已实现，按编号是 **12/12**。这一分母只衡量代码与披露；签名、实际宿主和设备业务另计。本记录描述未提交工作树的本地工程证据，RC 标签、分发证明和附件沿用已发布内容。

最新复验：**压力报告的 250 个分号补丁均已严格核对通过**。独立的耗时门仍未通过：新批次冷扫 P50 为 1,000.76 ms，限值 1,000 ms。下文分别保留两次采样，不以其中较好的数值替代另一次结果。

## 输入和修复前证据

原仓库 `master@82ed81da7ad286e97a4aa836791de9cc439b03de` 与 `v0.8.2-rc.1` 同点；开工 `git status --short --branch` 只有分支行，无暂存、未暂存或未跟踪差异。Node 22.22.0、pnpm 8.15.9、DevEco CLI 1.3.12、Studio 26.0.0.821 / build 261.23567.138.36.2600821、SDK 26.0.0.105、macOS 26.6.2 arm64。仅使用现有依赖；控制流测试使用本地夹具。核对了[官方变化台账](official-change-ledger.md)和本机 SDK 声明，本轮没有升级 SDK。真实消费工程在本轮没有可确认授权的具体路径，历史结果未重复计入。

| 开工命令 | 退出码 | 实际结果 |
|---|---:|---|
| `pnpm test <入口>.mjs`：quickfix、p2-scan、docs、mock-rules、panel、appgallery、rules、acceptance-status | 各 0 | 11、21、26、6、34、44、31、18 项通过；这八个入口均无跳过 |
| 在 RC 分发目录执行 `shasum -a 256 -c SHA256SUMS` | 0 | IDE ZIP、CLI TGZ、Debug Kit HAR、DSH TGZ 四件均匹配 |
| `pnpm acceptance:gate` | 1 | `PRODUCT_SOURCE_CHANGED`、`SAVED_MATRIX_STALE_OR_MISSING`；独立样本未验收 |
| `pnpm release:readiness` | 1 | 8 项中 ready 1、pending 6、failed 1；CI 证明失效是 failed，性能、宿主、设备、矩阵等缺证分别保留 |
| `pnpm release:check` | 1 | 首因 `REL01_INCOMPLETE`（当前版本没有性能清单），另有 P4、矩阵、CLI 产物身份及探针缺口 |

开工产品身份为 `335fbea2adede2f56b940e578f2a3291846dc5f21366761a435ae037f5ce4152`，与 RC 的 DISTRIBUTION 一致；保留的 P4 与能力矩阵绑定的是历史身份 `d33569262ed1338540a1daeb5ec7dede9cea136db259d1a6cc8306739c8eeb0f`。这解释了干净检出也会报源码失配，与之后的本轮改动分开。

## 实现与专项回归

所有通过数都是工程用例，不是独立发现率、业务根因正确率或设备通过率。从仓库根用 `pnpm test <入口>.mjs` 可复跑。除特别说明外，源码位于 `packages/core/src`，ETS 位于唯一工程 Debug Kit 的 `debugkit/src/main/ets`。

| 编号 | 用户入口、修复位置和影响 | 修复前失败证据 → 修复后专项 |
|---|---|---|
| P1-01 | IDE / CLI Quick Fix；`scan-arkui-rules.ts`、`scan.ts`、`scan-cache.ts`。删除编辑只覆盖可独立移除的整条自赋值语句；其余上下文保留诊断及人工建议。 | 旧版留下分号，8 个不安全位置误给补丁 → quickfix 14/14，含应用后 ETS 复解析、复扫、取消、过期及撤销。 |
| P1-02 | 单文件／工程／分批扫描；`cross-file.ts`、`scan-batch.ts`、Agent 的 `project-scan.ts`。识别导入绑定、调用、对象属性与遮蔽；未知展开或计算键不报缺失。 | 普通对象漏报，注释、字符串误报 → p2-scan 26/26。单批/跨批、冷/热诊断一致；5,001 文件分 21 批仍命中，拒读与超预算均保留缺口。 |
| P1-03 | 文档生成、站点及覆盖；`docs.ts`、`docs-project.ts`。逐文件恢复诊断、符号、示例与覆盖；淘汰旧缓存。 | 未解析重导出的冷热状态不一致 → docs 38/38（包含下一项）。 |
| P1-04 | Hvigor 文档任务／示例编译；`packages/hvigor-plugin/src/{index,examples}.ts`。页面表、重导出、公共类型影响 Core 输入及产物/回执。 | 路由变化错误复用旧产物等红测先后 7、3 项 → 专项同上；编译结果另列。 |
| P1-05 | HTTP / Web Mock、失败回退；`Network.ets`、`WebDebug.ets`。请求结束后迟到适配器失败不再改归档或扣次数；正常回退计一次。 | 初次网络专项 10 项失败，补充并发对照再复现 4 项 → mock-rules 26/26（含下一项）。 |
| P1-06 | 规则编辑、导入、重启；`MockRules.ets`、`Network.ets`。按完整 UTF-8 JSON 约束 256 KiB，处理替换失败和后续重试。 | 262,144 B 可保存并恢复；262,145 B 拒绝，旧配置仍可读。专项目录同上。 |
| P1-07 | 面板、上一会话和问题包；`EventStore.ets`、`SessionJournal.ets`、`DebugPanel{,Model}.ets`、`IssueExport.ets`。4 MiB 内存与每快照 2 MiB 各自计量；保留最新事件，显示裁剪/落盘失败。 | panel 初次 6 项失败 → 51/51（含 P1-12）。2/4 MiB 精确边界及 ±1 B；压力输入 300 条，重启读到末序号 300，最后成功快照 2,094,901 B。 |
| P1-08 | 内置 HTTP 适配器；`PlatformNetwork.ets`。本机 SDK 标明 `maxRedirects` 从 API23 才可用；20–22 在发出真实请求前返回明确降级错误。 | API20/21/22 原均尝试传输 → api20 9/9。仅证明版本分支与受控传输；不把旧 API 的同源请求记为成功。 |
| P1-09 | CLI、DevEco 预检和 Bridge；`appgallery/`、CLI 参数及 `AppGalleryPanels.kt`。远端默认关闭；启用默认仅文本，IDE 仅文本。CLI 原图另行在终端确认用途、接收端及所选文件。 | 旧版仅文本授权实收 3 张 → appgallery 54/54；回环接收端仅文本/拒绝/取消/批准实收 **0/0/0/2**，最后两张与点名文件逐字节一致。 |
| P1-12 | 延迟故障入库、HAR 消费者披露；`FaultInbox.ets`、`PlatformDiagnostics.ets`、`FaultLogReceiver.ets`、[隐私政策](../../PRIVACY.md)、[数据处理说明](../legal/DATA-PROCESSING.md)。保留暂存前脱敏、入库后确认；正式与临时文件合计最多 16 个、1 MiB；过期在下次访问时清理。 | panel 覆盖重复消费、坏件/过期件、暂时写失败及问题包回读；不把访问时清理写成定时删除。 |
| P2-11 | 故障库证明生成、刷新及正式矩阵；`scripts/acceptance-{proof,refresh,status}.mjs`。复算分页目录，要求唯一 ID、机制数和分类计数吻合，并绑定 CLI 产物。 | 旧版只凭总数就通过 → acceptance-status 19/19；本地 CLI 复算 160 条、160 个唯一 ID：机制 62、信号 30、故障分类 2、静态风险 35、人工定位 31；目录哈希 `1f4f927cd2bdef18d0e8cc0058cbd4c6e9f7f3d30f804086937dce9755e610cf`。课题 ≥50 与项目直接机制 ≥60 分开满足；不签发当前正式矩阵。 |
| P2-09（条件触发） | 唯一 Demo 的消费 Release；`entry/build-profile.json5` 将 CMake 限于 Debug，`release-guard.ts` 在验证包从 ELF 内容识别夹具。 | 原 Release 真实 ELF 含 `saveJSObject` / `napi_create_reference`，旧 guard 只报告行为、体积缺证。修后 Release 包无 Native 库；更名负例和无关消费包对照均通过，regression 26/26。 |

上表中首次通过的专项保留作对照。集成复查另外复现九个触发，均先跑红再修复：

| 最终直接消费路径 | 增补的验收对照 |
|---|---|
| 扫描、工程报告缓存 | 本地 `export { Child as Alias }` 后调用仍定位到声明，改绑普通函数后对应告警消失；p2-scan **27/27**。Core 与 Hvigor 同用 AST 语义版本 5，旧 completed 整份报告不再带回危险删除补丁；Hvigor CLI 定向 **1/1**。 |
| IDE 文档预览／Bridge／编译收据 | 页面表单独改变、示例正文不变时，仍须携带并核对选中文档的 `inputHash` 和符号；不一致不接收回执。涉及 `QualityInputFiles.kt`、`DocsCompilation.kt`、`DocumentPreviewController.kt` 和 Bridge 的选中编译入口；docs 普通专项 **40/40**。 |
| HTTP Mock／旧版 Demo | 慢网络下配置换代，已选 Mock 不再转为真实请求；14 个竞态用例真实适配器发送次数由 1 归 0，mock-rules **41/41**。HAR 内置策略不变；仅 Demo 在 API20–22 且具备 RCP 时用 `DemoHttpAdapter.ets` 直连已登记回环源，只允许无正文 GET、禁用代理及重定向。用 RCP 契约替身驱动两个本机 HTTP 服务，跨源/同源 302 均停在首跳；api20 **15/15**。不是设备运行。 |
| 停采、异常槽与重启 | 停采后时钟推进 60,001 ms 再销毁，仍保留停止时轨迹；2,097,153 B 的旧槽触发读取限额时，另一槽照常恢复，暂时 I/O 错误则保留原件。panel **53/53**。 |
| 上架预检／DevEco 重试 | 零文本候选仍处理单独授权的原图，未授权仍为零；上架专项 **55/55**。DevEco 通用重试不沿用上一轮文本授权，切换模型亦如此；适配器隔离 JUnit **2/2**。 |
| 故障库门禁 | 分页前后复算实际运行的 CLI 字节，刷新与读取矩阵均比对 `runtimeSha256`；用 A 的回执和 B 的字节做负例，旧逻辑误记 verified，修后拒绝。acceptance-status **20/20**。 |

## 同轮构建与运行

最终开发分线的产品指纹为 `c133e92ac5687a85343b1f42eaecb7852e632249aa663ee695a2c8c2e25fb5dd`（2,628 文件）。`build/local-verification-20261223-p1/components/source.json` 分列运行源码、Demo、构建输入和包装身份。以下同版本组件仅用于本地评审，不是 RC 的替代附件。集成补修前的 `17cb5a80…` 已单列到 `round1/`。

| 组件 | 本轮 SHA-256 | 已验证边界 |
|---|---|---|
| IDE ZIP | `1709f578b7b43becdcadf15cdda19b05e531661c4c148ea37fba6155456a871f` | Gradle 离线构建成功；从 ZIP → JAR 取出的 CLI / HAR 与本轮组件字节一致 |
| CLI TGZ | `84a43f61f9f48da18709072fc305b560150742954036696364ff2b8b270b1d9b` | 独立前缀离线安装，13/13 文件与归档一致。用安装后的命令扫描 `LargeFixture0041.ets` 已得到包含结尾分号的整句删除计划，扫描前后文件哈希相同；目录回执绑定的 CLI 为 `6d441bfdabfc9dc8d994eaa7488725c9172a95ce068e6b39b59d6f73f419bf06` |
| Debug Kit HAR | `74cc996168681aac8fc1954992e4cd4d5c9df1143a43ab11c4fcac9011507d95` | API20 字节码 HAR；临时移除同名源码模块，让唯一 Entry 的依赖直接引用该归档：实编退出 0、锁文件确认绑定 HAR。消费者 HAP `73c490716ac84d4afba8a9af9d554f8b45106807e59f2fe55df4ae9e0cd628f3`。工程配置、锁文件及源码接入均已恢复并重编 |
| DSH TGZ | `3ba85f80b595953c56520110c3d9518e10635bb0f749a7d0fbe8f164eb52d350` | 原组件脚本独立输出；CLI 与上述包一致。专用本地 profile 从 TGZ 安装退出 0、17/17 文件与归档相同，配置包含 client/service/skill/tools。不计 TUI 或 Desktop 走查通过 |

- `pnpm run test docs.mjs --live-build --production-compiler`：最终退出 0，**42/42**。唯一工程 28 个示例实编通过，10/10 公共组件有示例。`TeardownRisk`、`SubscriptionRisk` 未导出，各列「仅提供源码契约」。标准 `main_pages` 与自定义 `quallens_p0_routes` 的正例均由编译器实际观察；两次注入错误都在对应示例的 **7:11** 拒绝，编译子命令均退出 1，四个正负对照 4/4。
- `pnpm run test bridge.mjs --live-doc-sdk`：退出 0，5/5。编译实际选中的单一示例，报告与回执的输入、产品、解析器身份一致；过期输入不能获得本次回执。
- `node validation/prepare-device.mjs local-unsigned-demo-20261223-p1-final`：退出 0，产物明确是**未签名** Debug HAP。SHA-256 `f88c3c4e235a4aa988e0ca6fde9799d6b011ce4f861b476ba0f2131365645123`、包内构建 ID `ql-build-72cb8725-737d-448a-9aff-6ac17536ab1f`。没有从设备观察到此 ID。
- `devecocli build --modules entry --product default --build-mode release`：HAP 打包完成，ReleaseGuard 退出 1。消费包 SHA-256 `a996ee9d770e25c0c4fd0a1d6b4d260b2d9fefbaad2faa42bd5bd8c34cfd6290`，`debug=false`，1 份 ABC、0 个 Native 库。静态 3/3（依赖、源码/资源、产物含反汇编），设备行为和同条件体积收据 0/2。对照 Debug 包仍含原 ELF 夹具。未跳过 Guard 签名或安装 Release。

### 模拟器业务验收

API20 折叠屏与 API26 平板分别冷启动，HDC 查询实际系统 API 为 20、26，类型均为 emulator；结束均确认为 stopped。CLI 的 `signature generate --product default --type debug` 在仅允许本机回环的条件下退出 1，提示需 `auth login`；只读状态同样提示未登录。没有登录、注册设备或安装旧包，签名配置未变化。以下是**本轮新包的执行状态**：

| 分项 | API20 | API26 |
|---|---|---|
| 同一签名 HAP 安装、启动、设备内构建 ID | 未验证 | 未验证 |
| 开关中心／环境切换 | 未验证 | 未验证 |
| HTTP Mock 命中／关后访问真实本地服务 | 未验证；已实编 Demo 专用回环 GET，不能将 SDK 替身验证或通用适配器降级记为设备成功 | 未验证 |
| Web Mock 命中／关后真实回环 | 未验证 | 未验证 |
| 失败回退／迟到计数 | 未验证 | 未验证 |
| 热配置／重启配置（含 API20 输入法及阈值） | 未验证 | 未验证 |
| 日志／HAR／问题包：弹窗打开／沙箱包取回／系统实际保存／CLI 回读 | 0/3、0/3、0/3、0/3 | 0/3、0/3、0/3、0/3 |
| JS 崩溃后读取上一会话／即时故障系统原件 | 未验证 | 未验证 |
| JS、Native、Freeze 延迟扩展及会话关联、重启入库、导出 | API21+ 扩展不适用；即时路径仍须测 | 未验证；系统自然结束与受控退出分别缺本轮链路，不推断本轮发生过冻屏 |

业务通过率按上述前八组在两档分别计数，加 API26 延迟组：**0/17**；API20 延迟扩展是唯一不适用格。细分动作列于各格，不把启动系统、SDK 逻辑用例、脚本运行或模拟器历史记录计入业务分子。

### 宿主

DevEco Studio 26.0.0.821（261，macOS arm64）实际启动了隔离进程，使用最终 ZIP。预检已移除自动信任所有项目、跳过同意的两个 JVM 选项。`host-tools.mjs --live-host --quickfix --plugin-zip=<最终 ZIP>` 退出 **1**，工程信任弹窗阻断，线程栈为 `TrustedProjectStartupDialog.showAndGet`，首错为 `timeout: project`。未代为确认。独立自赋值及重复 width 的预览/取消/应用/撤销/过期、未预开文件定位与预览、文档和报告导航均未进入业务断言。Java 验证 JAR 已编译，不能代替走查。启动与 5 MiB 面板性能均 **0 个样本**。隔离工程 120/120 个输入复核不变、锁文件一致、测试进程和租约已回收；Windows、DevEco 262+ 未运行。

DSH Desktop 0.3.0-rc.4 使用本轮空配置、独立用户目录，仅允许本机回环。桌面渲染进程启动即报 `sandbox initialization failed: Operation not permitted` 并退出，插件尚未加载。结果回写、侧栏和报告预览 **0/3**；没有关闭系统保护，也没有切换到个人宿主或真实模型。宿主的关闭自动下载选项不关闭独立启动更新检查，代理配置也不覆盖所有 Node 子进程。恢复条件是可保证外网隔离且支持渲染的专用环境。自产实例已关闭。`pnpm test:dsh` 为 **52/52**，仅覆盖协议、工具和客户端逻辑。

## 性能、CI 与正式门禁

从仓库根使用 Node 22.22.0、pnpm 8.15.9，串行运行 `node scripts/ci-verify.mjs --portable` 和带本机 `DEVECO_SDK_HOME` 的 `--require-sdk`。两线的冻结锁安装（已有依赖、无下载）、`pnpm build:ci-node`、`pnpm check`、`pnpm test` 或相应 portable 入口及全量回归均退出 0。两条 CI **最终均退出 1**，首因同为 `CI_DISTRIBUTION_SOURCE_IDENTITY`：保留的正式分发回执仍绑定 `335fbea2…`，最终工作树是 `c133e92a…`。没有写新分发回执或把开发验证登记为正式 CI。

| 验证分线 | 已通过 / 定义入口 | TAP 子项（分母含跳过） | 范围 |
|---|---:|---|---|
| API26 SDK：`pnpm test:all` | **59/59** | **1,005/1,012** 通过，0 失败，7 跳过 | SDK 可用；7 项为未显式启用的真实模型、编译映射、模拟器 trace、两条打包 CLI 与两条真实工程治理用例 |
| portable：`pnpm run test:all --portable` | **39/59**；已执行 39/39 | **587/593** 通过，0 失败，6 跳过 | 20 个 SDK 集成入口未执行。6 个子项为真实模型、2 项 ETS/SDK、编译映射、模拟器 trace、打包 CLI；不能与 SDK 结果相加 |
| 补跑：`deep.mjs --live-map --bundle`、`governance.mjs --bundle --live-project` | 2/2 入口退出 0 | 42/43（只跳过设备 trace）、67/67 | 真实编译映射、打包 CLI 和治理的五个可选场景得到单列证据；仍不把 SDK 全量原始的 7 个跳过改成通过 |
| `devecocli check arkts <14 个变更 ETS>` | 标准本机运行退出 0 | 0 个错误、155 个警告 | 警告含依赖源及系统 API 的异常处理提示；不写成零告警。外层系统沙箱实跑先打印同样诊断，随后工具尾部 spawn 报 EPERM，退出 1 |

两个环境误差已有可复现实验：额外的 macOS 进程沙箱妨碍无头 Chromium 初始化，首次两线仅素材栅格化失败；保留 Chrome 自身沙箱，使用禁后台网络和更新的参数后，合成 SVG 实测 **11/11**。随后附加的 Node 实验代理在 CLI stderr 中写入 `UNDICI-EHPA`，导致要求 stderr 为空的用例失败；恢复 Node 默认 HTTP 行为后，同用例及整个 SDK 分线通过。没有删除、跳过或放宽断言。分线使用临时用户目录/本机夹具；DSH 安装日志的 pnpm 11.28.5 属于桌面宿主自带安装器，不是项目依赖升级。

REL-01 首轮结果（保留原始读数）：共 12 类，本地开发对照 **10/12 实测，9/12 通过，1/12 严格比较失败，2/12 未测**。分号差异的后续复验单独登记；正式发行清单缺失，**正式收据 0/12**。

| 类别 | 同机基线 → 本轮，按现行合同 | 开发对照 |
|---|---|---|
| startup | 隔离宿主未获工程信任，0 个启动样本 | 缺证 |
| knowledge | 冷加载最大 40.03 → 38.51 ms、混合查询 P95 5.62 → 5.56 ms、空闲 RSS 增量 46.38 → 46.80 MiB；分别低于 800 ms、120 ms、60 MiB | 通过 |
| scan-pressure | 冷扫 P50 979.94 → 951.04 ms，P95 1,119.89 → 1,070.07 ms，峰值 RSS 288.59 → 282.31 MB；三项绝对预算 1,000/1,500 ms/320 MB 及相对 110% 均满足 | **严格门失败**：完整报告语义哈希不等 |
| singleCold | 单文件 P95 49.79 → 53.30 ms，限 300 ms | 通过 |
| singleWarm | 单文件热扫 P95 606.97 → 54.55 ms，限 100 ms | 通过 |
| incremental | 5,000 文件、只改 1 份，P50 163.75 → 97.51 ms，限 400 ms；4,999 命中、1 未命中 | 通过 |
| fullCoverage | 5,000 文件完整覆盖夹具：无缺口、错误及意外截断；此夹具与触发输出上限的压力夹具分开 | 通过 |
| snapshot | 2 MiB 快照最大 115.67 → 76.29 ms，限 1,500 ms | 通过 |
| sourceLimits | 1 MiB 源码发现、512 KiB Agent 源码读取：上限通过，多 1 B 按合同拒绝或报告缺口 | 通过 |
| hostReport | 5 MiB 报告的真实宿主渲染、EDT 和取消，因工程信任前置条件未满足，0 样本 | 缺证 |
| agent | 本地最大 18.45 → 16.59 ms，调度 P95 1.40 → 1.30 ms，限 300/50 ms | 通过 |
| hvigor | 热任务最大 29.43 → 6.73 ms，限 100 ms；复用报告且候选没有解析调用 | 通过 |

首轮对照用了同机同 SDK、固定 5,000 文件、两侧各预热 1 次与计分 30 次。两个原始语义哈希确实不同：已输出 2,000 条的文件、规则、位置 **0 丢失、0 新增**，其中 250 条 `ARKUI-STATE-SELF-ASSIGN` 的 `fixPlan` 从表达式延伸到语句分号；维度、排除项、缺口和范围相同。旧对照没有包含能重算这次变更的语义原件，保留退出 1。达到报告上限不证明上限以外没有漏报。

复算入口：`node scripts/benchmark-large.mjs --pressure --source <基线 Git 根> --output <基线 JSON>`，再在本轮源码以 `--pressure --baseline <基线 JSON> --output <对照 JSON>` 运行；`node scripts/performance-gate.mjs --scan-pressure <对照 JSON>` 退出 1。知识专项分别运行 `benchmark-knowledge.mjs`、`performance-gate.mjs --knowledge`，门禁退出 0。八项 Node 指标来自 `node scripts/benchmark-release-node.mjs <源码目录> <SDK> <新临时 JSON>` 和 `evaluateReleasePair`。原始样本、差异和各自哈希在本轮 `metrics/` 和 `verification.json`。设备端主线程、RSS 与帧预算未实测。

| 最终只读门禁 | 退出码 | 未通过原因 |
|---|---:|---|
| `pnpm acceptance:gate` | **1** | 正式矩阵绑定旧源码、保存的矩阵已过期；独立复核待补。正式课题矩阵 5 个子要求均未获当前有效证明（0/5） |
| `pnpm release:readiness` | **1** | 8 个必需检查中 ready **1/8**（版本源一致），pending **6/8**（分发一致性、性能、验收矩阵、宿主设备、宿主模型、独立复核），failed **1/8**（双 CI 回执无效/过期） |
| `pnpm release:check` | **1** | 缺本版本 REL-01 清单；`RECEIPT_SOURCE` 是改动后新增的分发源码失配。另有 `P4_SOURCE_STALE`、`MATRIX_SOURCE_STALE`、`MATRIX_ARTIFACT_STALE:cli-runtime`、`CLI_PROBE_MISSING`。RC 附件哈希 4/4 仍匹配 |

三个正式门禁 **0/3**。可复核原件在 `build/local-verification-20261223-p1/`：`verification.json`（逐入口/跳过与产物摘要）、`metrics/`（原始抽样）、`components/`（本地开发包与消费回执）、`hosts.json`（宿主阻断）、`change-inventory.json`（改动清单）。最终未签名 HAP 单独位于 `build/local-unsigned-demo-20261223-p1-final/`。未修改版本源、RC 标签、正式分发清单/附件、市场索引或生成的 STATUS；未提交、推送或发布。

收尾复查：本机最终 `pnpm check`、`git diff --check` 均退出 0；RC 四件再次逐字节核验 4/4 通过。最终两线的原始 CI 日志及散列由 `checks/ci-originals.json` 索引，三门禁脱敏输出在同目录。已清理本轮临时基线源码、一次性脚本、解包/安装前缀、隔离宿主、重复开发包与失败中间 CI；首轮仅保留供差异复核的样本和回执。保留的最终分组件包用于维护者复核及后续宿主走查，无任何本轮签名材料。

## 250 个分号补丁的复验

旧版和当前版都报告同一条自赋值。旧版修改表达式，新版修改完整独立语句，示例编辑区间由 `[218,241)` 变为 `[218,242)`。采集器保留两侧原始结果哈希；在结果不同时，新对照另外保存计时结束后的候选语义原件。门禁在独立进程中先验候选摘要，再依据固定 5,000 文件夹具的源码，核对规则、诊断位置、目标文件、修订、文件哈希、唯一删除及其完整原文。仅在内存副本中倒推末尾一个分号，**整份**语义报告必须再命中基线原始摘要。它不会把任意分号、任意修复计划或其它报告字段排除在比较之外。

- 历史报告仍保持原 SHA-256 `359decc9…`。复核两次的源码、扫描包、请求、SDK 声明、候选原始报告及两侧语义摘要后，使用同内容原件对历史摘要回放：**250/250 通过**；已输出的 2,000 条诊断均保留，其它比较字段一致。新旧报告都保留既有输出上限缺口。
- 真实 RC 与当前工作树用同版采集器各跑 1 次预热、30 次计分，最终复算命令：`node scripts/performance-gate.mjs --scan-pressure build/local-verification-20261223-p1/strict-statement-comparison/pressure-pair.json`。门禁确认 `已验证整句分号变更 250 条`。基线 → 候选：P50 **984.60 → 1,000.76 ms**，P95 **1,061.62 → 1,048.14 ms**，峰值 RSS **343.02 → 290.46 MB**。相对 110% 均满足，P95、RSS 绝对预算通过；仅候选 P50 超出绝对预算，完整命令退出 **1**。未取整判通过，未修改阈值，未因边界差值重复采样挑选结果。
- 首次对照没有复用此前的回环隔离启动环境，且采样进程提前加载了 TS，候选 RSS 456.31 MB 超限。独立启动探针观察到默认与回环隔离下 Node 初始 RSS 分别约 156/42 MB；提前加载 TS 又约增加 23 MB。已将 TS 加载移到门禁复算进程，最终计分在与旧轮相同的回环隔离条件下完成。首次结果留在 `initial-process-control/`，不与最终样本合并。
- `pnpm test gates.mjs` **23/23**，`pnpm test quickfix.mjs` **14/14**，均无跳过；`pnpm check`、`git diff --check` 退出 0。覆盖额外删除、修改替换文本、部分回退、反向迁移、不同夹具、陈旧文件哈希、丢诊断、覆盖漂移、缺失/损坏原件、不同 SDK 及超预算。取证目录 `build/local-verification-20261223-p1/strict-statement-comparison/` 保留严格报告、`gate.log` 与 `semantic-replay.json`。

本次只修改压力采集、比较、测试及说明，未改扫描器、用户 Quick Fix、RC 或正式发行回执。REL-01 开发对照仍为 **9/12 通过、1/12 性能失败、2/12 缺证**；scan-pressure 的失败原因已经从报告差异变为冷扫 P50。正式收据仍是 **0/12**。

## 后续任务和外部决策

非作者独立盲评本轮暂缓：独立发现率、真实业务根因 Top1 **未测／未验收**。物理真机本轮暂缓。API20 的 API21+ 延迟扩展不适用，其它缺证项目不能以此剔除。已有模拟器受控退出、历史签署和开发者回放均不代替自然退出或独立真值。

后续按以下顺序推进：

1. **冷扫耗时**：按同一机器、SDK、夹具及启动条件，用诊断模式区分解析、跨文件摘要、报告生成与 GC 耗时；有依据再优化。以无探针的 30 轮重新验 P50/P95/RSS、相对预算和报告一致性。
2. **签名和模拟器**：由维护者准备有效的 Demo 调试签名；用同一源码生成签名 HAP、构建 ID 和回执。分别安装到指定 API20、API26 实例，补 HTTP/Web、回退、热配置、重启、实际系统保存与 CLI 回读；API26 单列即时、延迟和自然冻屏链路。
3. **宿主和余下两类性能**：本人在该次隔离 DevEco 处理工程信任后，实测未预开文件的定位/预览、Quick Fix 的取消/应用/撤销、文档和报告导航，采启动及 5 MiB 报告样本。用能隔离外网又可正常渲染的 DSH Desktop 验结果回写、侧栏和预览。Windows、DevEco 262+ 按实际宿主补测。
4. **消费、发行准备和外部验证**：在已获授权的真实消费工程实编；为 ReleaseGuard 补同一产物的设备行为、体积收据。独立盲评、物理真机不以模拟器代替。维护者决定 `faultLogExtension` 的公开契约和下一候选版本、冻结提交后，再准备相应分发件、双 CI、REL-01 正式收据并复算三个门禁。
5. **后续代码队列**（先对当前实现复现）：P1-10/11/13 为视觉审核计数与取消、HAP 选择、审核规则来源；P1-14/15 为设置并发写和宿主启动锁竞争；P1-16/17 为 Agent 失败传播与 DSH 取消终态。其余 P2 依次评估恢复顺序、流式输出、宿主等待、Debug Kit 性能与多窗口归属、采集兼容、增量 Lint 和模块拆分；不重新打开已处理的 P2-09/11。

保留 RC 的可选 `faultLogExtension` 行为及默认采集边界。维护者在正式冻结前决定该公开选项是否适合补丁版本、指定下一候选版本和渠道材料；确认后才制作新版本正式附件。P1-10/11/13–17 与其它 P2 留在后续队列，2 小时宿主长测仍可选。没有可核验联系人的材料保留「待确认」。
