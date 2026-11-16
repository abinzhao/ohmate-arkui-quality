# QualLens验收报告

> **2026-11-15 当前出口**：以[能力矩阵](docs/acceptance/STATUS.md)和[独立真实工程流程](docs/acceptance/README.md)为准。矩阵一致性已实现；三个真实工程703份源码、330项发现为先行观察，未经独立真值复核，不计独立准确率。用户未提供故障日志，非作者人工签署未取得，P0总出口保持未通过。下文日期记录保留历史含义，不自动重绑当前源码/发行。


评估日期：2026-11-04（自建冻结集、DeepSeek 逐例复核、模拟器开关中心验证）· 产品版本：0.1.0。本报告区分开发验证与正式验收，需求口径见 [产品设计](QualLens产品设计.md)。**自建冻结集已通过双80%/双90%门禁；三件套重建、当前最终包宿主 presentation EN/ZH 各 405/405、host-stream/protocol/host-tools 与严格证据门禁已通过。整体交付仍受 API20 运行证据与外部人工独立复核限制，不宣称官方整体验收通过。**

> 2026-11-07 产品收敛：移除 Anthropic 模型 Provider、Skill 配置、MCP 客户端/服务与扩展市场。本报告中标注 Skill/MCP/扩展/Anthropic 的历史条目仅记录当时验证，不代表当前发行仍包含这些能力；当前入口以 README 与产品设计为准。

## 已取得的验证

| 验证项 | 命令/证据 | 结果与边界 |
|---|---|---|
| 类型、依赖与仓库 | `pnpm check` | 通过；不代表宿主或设备功能通过 |
| 完整源码回归 | `node packages/QualLensDebugKit/validation/run.mjs <入口.mjs>`，覆盖矩阵中的30个无额外参数入口 | 全部退出0；265个Node测试通过、4个条件用例跳过，知识校验脚本通过。跳过项需额外实测条件；不包含独立评测 |
| 基础及评测回归 | `pnpm run test regression.mjs` | 16项通过；含三名单资格、分层、位置/发现分离、运行原件提取和正式命令；构造数据不计入独立指标 |
| 协议回归 | `pnpm run test contracts.mjs` | 4/4通过 |
| 原有故障与静态规则 | `pnpm run test repair.mjs` | 26/26通过；含不生成源码修复计划、规则可独立完成及模型失败不能升格为完成 |
| 规则/曝光排重回归 | `pnpm run test rules.mjs`、`pnpm run test evolution.mjs` | 12/12及9/9通过；逐规则分母与持久曝光记录保持有效 |
| 内置深度分析 | `pnpm run test deep.mjs --bundle --live-map --trace <采集文件>` | 37/37通过，无跳过；覆盖转储隔离、完整采样栈、资源时效、FFRT/队列、FD专项归属、Ark Native大小、Trace时间边界、采集比较资格与发行入口 |
| 真实编译映射 | 唯一验证工程的release编译SourceMap与生成代码 | 还原至ETS实际抛错行；未作为同构建故障日志身份验证 |
| 模拟器Trace | 6秒采集、141,058个解析事件 | 295个完整应用帧、1帧超预算；异步事件不配对及2条格式缺口，因此分析结果“不完整” |
| 共享运行时/HAR构建 | `pnpm build:node` | 通过；编译警告与设备兼容分别复核 |
| 最终发行构建 | `pnpm build:dist` | 当前三件套：IDE ZIP、Debug HAR、CLI TGZ；2026-11-08 历史记录中的接入 ZIP 和 Agent ZIP 已不再作为默认产物，保留同源校验清单 |
| 唯一工程消费构建 | 工程内`devecocli build --modules debugkit entry --build-mode debug` | 通过，65个任务；生成HAR和未签名HAP，官方依赖锁恢复原字节。仍有ArkTS异常处理、模块信息及无签名警告，不计作设备或release验收 |
| CLI/MCP真实入口（历史条目） | 同上`deep.mjs --bundle` | 最终构建通过；实际Node Worker与stdio MCP返回同输入身份，缺符号保持不完整，额外自批参数被拒绝。MCP 已下线，此结果不代表当前发行 |
| 治理分析与原件验证 | `pnpm run test governance.mjs --bundle --live-project` | 51/51通过，无跳过；含跨函数参数/返回值/别名、相对导入、重赋值与成员修改、递归上限、资源实例代际/时间/源码身份、原件导入和篡改拒绝；同时覆盖既有八项治理及CLI/MCP（已下线能力，历史验证不代表当前发行） |
| Hvigor原始报告 | 同上`--live-project` | 读取唯一工程Hvigor2.0报告的126个耗时事件；没有配对当前归档，不作为该包构建通过证明 |
| 治理CLI/MCP入口（历史条目） | 同上`governance.mjs --bundle` | 最终构建通过；目录、参数及真实工程输入身份在两个入口保持一致。MCP 已下线，此结果不代表当前发行 |
| 唯一工程八项治理 | 同上`--live-project` | 每项读取63份工程输入，包体额外读取实际HAP；输出均低于1MiB。各项保留不完整状态，不等于质量或实测验收通过 |
| 原生表单与Bridge | `pnpm test:ide validateNativeComponents validateBridgeConfig` | 通过；工具归档重开/hash损坏拒绝/审批隔离；表单类型、草稿、来源、实际深度调用及各页布局（历史条目：当时含已移除的能力中心页，不代表当前发行） |
| 原生迁移、会话与资源 | `pnpm test:ide validateModelMigration validateSessionInteraction validateBundleResources` | 通过；真实XML迁移、终态/审批边界、内嵌资源与导出包身份 |
| 清理保护 | `pnpm run test repository.mjs` | 2/2通过；先复现`.idea/workspace.xml`被误删，再修正清理范围，保留原始配置字节及未提交正式文档 |
| 发行安装与搬移 | `pnpm run test distribution.mjs` | 5/5通过；npm本地离线安装、真实CLI检索、JAR单份资源、清理构建缓存后的安装与旧版备份、含空格路径搬移及Skill/MCP配置预览（已下线能力，历史验证不代表当前发行） |
| 个人IDE安装与重启激活 | 2026-11-03 晚`pnpm install:ide`安装SHA-256为`a360…6052`的最终ZIP，随后重启DevEco Studio 26.0.0.821 | 新版插件激活：状态栏由“QualLens Core 就绪·失败”变为“就绪·已完成”，QualLens面板出现“深度诊断/质量治理/能力中心”新入口，工具选择器展开正常。旧插件已自动备份。历史条目：能力中心已移除，不代表当前发行 |
| 新版真机签名运行 | 经显式授权执行`devecocli signature generate --product default`；`devecocli build --modules debugkit entry --build-mode debug`（65任务，含SignHap）；`devecocli run --device "HUAWEI Pura 70 Pro+" --skip-build` | App installed successfully、EntryAbility start ability successfully、Smoke: PASS。验证后工程`build-profile.json5`恢复为签名前用户原状，签名材料仅存于`~/.ohos/config`；签名HAP的设备运行只覆盖API26，不代表API20 |
| 真机Rawheap链路 | 真机`hidumper --mem-jsheap <pid> --gc --raw`，经hiview取`hidumper-jsheap-*.rawheap`（17,211,571字节）；`heavy rawheap`转换→`heavy heap`单快照聚类 | 转换完成：标准heapsnapshot 15,540,564字节、138,195节点/606,794边；聚类报告堆总大小10.05MB。证明真机Rawheap采集与转换链路可用；单快照聚类不构成泄漏结论或持有链验收 |
| 真机功耗Trace链路 | 授权后自动执行触控场景（计数10次1→11、往返滑动），采集power/sched/freq/idle/workq及ace/graphic Trace；按pid=61710派生应用Trace并运行`govern power` | 管线跑通：PID与boot时钟锚点绑定成功，输出5项POWER-ACTIVITY-REVIEW静态发现、100个计数点；结果状态为incomplete。缺失：具名仪器/系统能耗读数、bundle级功耗系统事件（hisysevent历史查询为空）、跨线程派生后完整应用帧仅1帧。CPU占用、事件次数不换算电量，**真机能耗仍未验收** |
| 隔离DevEco工具走查 | `pnpm test:ide validationHostTools`，`pnpm test:host --live-host` | 通过：页间跳转立即废弃读取；三轮设置/工具/依赖/分析器状态与真实Bridge终态；真实Skill目录/正文/绑定选择（已下线能力，历史验证不代表当前发行）；真实工程治理、可读报告与技术详情；历史搜索/清除保留原任务。前两次失败均由`.quallens/agent/threads`达到100上限返回`THREAD_LIMIT`，清理本次自产线程后复验通过 |
| 实际宿主布局矩阵 | `pnpm test:ide validationHostPresentation`，`pnpm test:host --live-host --presentation` | 当前最终包 15个页面/状态 × 260/460/920px × 100/125/150%字号 × 深色/浅色/高对比3套主题，EN/ZH 各 405 组合通过并生成对应截图；2026-11-09 历史迭代曾覆盖 459 组合。宿主安装8套主题（Darcula、IntelliJ、IntelliJ Light、Light、Light with Light Header、Dark、High Contrast、macOS Light），其中3套进入矩阵。覆盖首页、6个设置Tab、3个工具分组、知识、扩展、候选、文档、结果/技术详情和历史；使用宿主动作/组件绘制，不等同物理输入或读屏 |
| 组件文档示例编译 | 2026-11-04 `node packages/QualLensDebugKit/validation/run.mjs docs.mjs --live-build` | 5/5通过；28个安全示例在唯一验证工程真实编译通过、0失败、2项unsupported，编译退出码0；为debug构建，不代表release或用户工程 |
| 故障规则库 | 2026-11-04 `node packages/QualLensDebugKit/validation/run.mjs rules.mjs` | 13/13通过；当次构建内置库为117条（74条直接机制、35条静态风险、8条人工定位）；当前源码已增至141条（54直接机制、29信号分类、35静态风险、23人工定位，见“下一迭代补齐验证”）；开发回归，不构成独立准确率 |
| 自建冻结评测 | 2026-11-04 `pnpm run test acceptance/acceptance.mjs --freeze`，`--audit-only`复算 | 三份独立名单全部`eligible`；ArkUI发现27/27、精确率90%，Crash Top1 14/14，Harmony API26发现13/13、定位13/13；`gates.double80=true`、`gates.double90=true`、`status=passed`；DeepSeek逐例复核，知识hash 5537条；真值来自源标记，冻结后未改写 |
| Crash复现报告与默认模型 | `--ai-smoke`；`crash.analyze`输出 | AI状态`completed`、Top1来自模型；报告固定输出环境/构建/会话/触发路径/预期/实际/证据/下一步八字段；存在DeepSeek凭据时默认`deepseek-flash`，无凭据回退规则首选 |
| 组件文档站点 | 2026-11-04 `node packages/QualLensDebugKit/validation/run.mjs docs.mjs --live-build` | 6/6通过；公共组件示例覆盖100%，28个安全示例真实编译0失败、2个非公共项unsupported；同时产出`components.html/md/json`与多页静态站`site/`（首页、页面、搜索索引） |
| 设备开关中心 | 2026-11-04 `device-switch.mjs --live-device --skip-crash`；`device-crash.mjs --live-device` | 17项通过：环境local/offline、Mock成功/空/错误/超时、stale、`next-launch`待生效与重启生效、日志暂停/恢复/导出、性能图、请求抓包与HAR、问题包导出与导入选择器、恢复默认；独立干净安装后触发一次崩溃并导出关联会话（1项）。共17张截图与`device-switch.json`/`device-crash.json`留档 |
| Agent宿主接入 | 2026-11-05 `pnpm run test agent-integrations.mjs`；Trae实际`init --apply`；`trae-cli plugin validate/install/validate quallens`；`trae-cli exec` | 6/6通过；声明式生成Codex、Claude Code、OpenCode、Trae、Qoder与通用导出；Trae同时生成IDE格式（`.trae/skills`、`.trae/plugin.json`、`.trae/rules`、`.trae/mcp.json`）与Trae CLI格式（`skills/`、`.codex-plugin/plugin.json`、`.mcp.json`）；Trae CLI 安装后识别8个Skill与1个MCP Server（Skill/MCP 已下线，历史验证不代表当前发行），`exec` 实际调用`toolchain.doctor`与`project.context`成功（Node v22.22.0、DevEco CLI 1.3.5、工程识别为`QualLensDebugKit`）；Trae IDE导入仍待人工确认 |
| Quick Fix预览 | `pnpm run test repair.mjs`、`scan`输出 | 对`ARKUI-STATE-SELF-ASSIGN`与`ARKUI-IMAGE-DECODE-SIZE`返回`fixPlan`/`safe-local`预览，不写源码；沿用“预览+人工处置”边界 |
| CLI TGZ 全局安装 | `npm install --global --prefix /tmp/quallens-cli ./dist/quallens-0.1.0/quallens-cli-0.1.0.tgz` | `quallens --version`返回0.1.0；`scan`真实示例返回3条发现（含`ARKUI-IMAGE-DECODE-SIZE`修复预览）；`analyze --kind crash`返回Top1 `JS-UNDEFINED-READ`与八字段复现报告，环境/构建缺失如实标注 |
| Trae 接入 | `quallens init --plugin --agent trae --project … --path … --apply`（PTY逐次批准）；`trae-cli plugin install`；`trae-cli exec -s read-only` | 生成IDE与Trae CLI双格式插件目录；Trae CLI `validate`显示8 skills、MCP server config，`install`后`validate quallens`列出8个Skill与1个MCP Server；`exec` 调用`/quallens:quallens-toolchain-doctor`实际执行`toolchain.doctor`和`project.context`，Node v22.22.0与DevEco CLI 1.3.5可用、工程路径识别成功。Trae IDE宿主导入仍待人工确认，`loaded=false`如实返回。Skill/MCP 已下线，历史验证不代表当前发行 |
| IDE 新包安装与激活 | `pnpm install:ide`安装SHA-256为`3be16af5…`的ZIP；重启DevEco并打开`QualLensDebugKit`工程 | DevEco 23:37启动日志`Loaded custom plugins: QualLens ArkUI Quality (0.1.0)`，工程打开且有QualLens Bridge Node进程；屏幕处于锁定状态，无法取得新版视觉截图，459组布局矩阵证据仍绑定旧ZIP，新版全页面走查标记未验证 |

Trace统计仅反映该输入和应用进程。采集设备为模拟器，不能据此证明真实设备流畅度或功耗达标。Release构建在补齐behavior/size证据后已通过ReleaseGuard；行为证据来自产物静态核对（`deviceRun=false`），不等于release设备运行验收。

## 2026-11-07 补齐验证

| 项目 | 命令/证据 | 结果与边界 |
|---|---|---|
| Quick Fix 闭环 | `pnpm test:ide validateQuickFix`；`pnpm run test quickfix.mjs` | 边界检查PASS；Node回归2/2：预览、应用、重跑后问题消失、恢复原文后问题重现、过期/旧revision拒绝 |
| 开发者自审评测 | `pnpm run test acceptance/acceptance.mjs --self-review`；`--self-review-audit` | `auditEligible=true`、`double80=true`、`double90=true`、`status=passed-self-review`；`independent=false`、`officialEligible=false`，不冒充官方独立复核 |
| API20矩阵 | `pnpm run test api20.mjs` | 3/3通过；组件/状态、导航、持久化、网络、图片、并发、API20崩溃事实；只验证解析/扫描/声明，不宣称设备执行 |
| ReleaseGuard | release HAP构建 + `release-evidence.mjs` | 五层全部`passed`；候选`contentHash=54d736…`、未压缩311751B；无Kit基线312143B，增量-392B；behavior为静态产物核对，`deviceRun=false` |
| 宿主工具走查 | `pnpm test:host --live-host` | PASS：三轮设置/工具/依赖/分析器、能力目录、治理、历史、组件文档连续预览 |
| 宿主 Agent UI 五项 | `pnpm test:host-stream --live-host`；`pnpm run test protocol-2.0.mjs` | PASS：真实Workbench/ConversationPanel/ApprovalPanel驱动合成任务验证流式阈值、result替换、流式期间审批、取消停止增量；真实Bridge子进程拒绝2.0。证据标记`method=synthetic-agent-task-host-ui`，模型传输由`model-stream.mjs`单独验证 |
| Live 模型证据 | `pnpm test:live` | DeepSeek真实调用成功：681ms、`usageObserved=true`、无错误码；至少一个真实提供方成功，未伪造成功 |
| 严格证据门禁 | `pnpm check:evidence:strict` | **PASS，退出0**：host verified、live verified（至少一个真实提供方成功） |
| 当前页面集布局矩阵补验 | `HostPresentationCheck`（发行包 `27acca99…`） | 英文 378/378、中文 378/378 通过；14 页面 × 27 组合；设置页 4 Tab × 27 × 2 语言；修复 260px/150% 的设置行右侧控件挤压、规则卡片标题挤压与换行文本二次布局。459 为移除前 17 页面口径，不再对应当前包。中英文矩阵各 378 张截图保存在 `<外部真机证据目录>/layout-final-en|zh/` |

2026-11-08 历史发行文件（由 `pnpm build:dist` 重建，覆盖上一版 `b96d1470…`/`fc5998d2…`；五件套哈希仅用于旧包追溯）：插件 ZIP `a8f15f4d…`、Debug HAR `539b1e32…`、接入 ZIP `80afbd43…`、CLI TGZ `042cc57a…`、Agent ZIP `f50a65e5…`（完整哈希见 `dist/quallens-0.1.0/SHA256SUMS`）。`host-acceptance.json` 已绑定当前 ZIP/HAR；`pnpm test:host --live-host --presentation`（EN 378/378）、`QUALLENS_HOST_LOCALE=zh pnpm test:host --live-host --presentation`（ZH 378/378，首次因隔离宿主未激活失败、重试通过）、`pnpm test:host-stream --live-host`（4 场景）、`node packages/QualLensDebugKit/validation/protocol-2.0.mjs`（1/1）与 `pnpm check:evidence:strict`（退出 0）均已重跑通过。上一版 `b96d1470…`/`fc5998d2…` 的宿主与布局证据自此为历史证据，不适用于当前发行。

## 2026-11-08 纵深补齐验证

| 项目 | 命令/证据 | 结果与边界 |
|---|---|---|
| CLI Quick Fix | `fix preview`、`fix apply --apply`、`fix revert --apply`（PTY 批准） | PASS：预览返回 `ARKUI-STATE-SELF-ASSIGN` fixPlan；apply 校验 contentHash/expectedText、写入并生成 `.quallens/fix-backups` 备份；revert 校验应用后哈希并恢复原字节、删除备份；无 `--apply` 返回 `requiresApproval`，非 TTY `--apply` 返回 `APPROVAL_TTY_REQUIRED` 且文件未变 |
| CLI 工程接入 | 临时工程副本上 `init`、`init --apply`、`init --action remove --apply`（PTY 批准） | PASS：预览返回 planHash 与文件变更；apply 写入 `hvigorfile.ts` 管理块、`.quallens/hvigor-plugin.cjs` 与 `integration.json`；remove 恢复 `hvigorfile.ts` 并删除管理文件 |
| 接入体积/包版本修复 | `integration-files.ts`、`integration.ts` | 单文件接入上限由 1MiB 提升至 2MiB（随附 Hvigor 插件 1,152,638B）；包清单 schemaVersion 与报告 SCHEMA_VERSION 解耦，修复 `PACKAGE_HASH` 误拒 |
| Debug Kit Mock 编辑 | `Network.upsertMock/removeMock` + 面板表单 | 编译通过；支持新增/覆盖/删除，同 interfaceId+scenario 覆盖，正文≤64KiB、延迟0–10000ms；`panel.mjs` 3/3、`configuration.mjs` 5/5 |
| Debug Kit 网络条件 | `Network.setCondition/currentCondition` | 支持 normal/slow/offline；只影响已注册适配器，不修改系统网络 |
| Debug Kit 状态时间旅行 | `StateRegistry.travel/history` + 面板回放 | 每个状态保留最多50条历史；宿主注册 `apply` 后可回放，执行前确认；未注册时保持只读并明确提示 |
| A-11 真机开关中心 | `device-switch.mjs --live-device --device <device-serial> --hap …signed.hap --skip-crash` | 16 步全部 passed：启动、Mock 成功/空/错误/超时/stale、环境切换、`next-launch` 待生效与重启生效、日志暂停/恢复/导出、性能图、请求抓包/HAR、问题包导出/导入；证据在 `<外部真机证据目录>/switch/`，HAP SHA-256 `71f0941e…` |
| A-11 restart 队列 | 真机 UI：`demo.restartLimit` 改为 9 → 显示“有效/待生效值：9” → 首页“重建调试运行时” → 显示 `demo.restartLimit = 9 · 用户覆盖` | PASS；证据 `<外部真机证据目录>/restart/`（HAP `bf5fe52b…`）。边界：应用内重建调试运行时，不是系统 UIAbility 重建；`next-launch` 由上一行独立覆盖 |
| 真机环境 | HUAWEI Pura 70 Pro+（HBN-AL80） | API 26，HarmonyOS 7.0.0.111(SP10C00E111R5P2) |
| 功耗探测 | `/system/lib64` 权限、`/sys/class/power_supply` | 零售机权限受限，无 bundle 级功耗读数；**真机功耗仍未验收** |
| FdTrack 探测 | `/system/lib64/libfdtrack.so`、`/system/lib/libfdtrack.so` | 目标文件不存在且 `/system/lib64` 不可读；`deep fd` 继续只记录计数，**申请栈未验收** |
| 验证工程质量门禁 | 临时开启 `quallens.config.json5` 的 `qualityChecks.enabled=true`，执行 `devecocli build --modules entry --build-mode debug` | 真实执行 `:quallensScan`：生成 96 条风险与 `.quallens/reports/scan.{json,sarif,junit.xml,md}`；门禁按设计以 `QUALITY: completed，96 条风险` 阻断构建。Demo 默认恢复 `false` 以保持验证构建可用；A-12 的能力已验证，配置选择已记录 |
| 外部独立复核 | `acceptance.mjs --self-review` | 仍为 `independent=false`、`officialEligible=false`；**需第三方执行，未完成** |

三队列覆盖口径：`hot` 由环境/开关即时生效验证；`restart` 由真机“重建调试运行时”验证（同进程重新初始化，不是系统 UIAbility 重建）；`next-launch` 由进程重启验证；模型层三队列语义由 `configuration.mjs` 5/5 覆盖。不得把应用内重建写成系统 Ability 重建通过。

2026-11-05 最终插件ZIP的SHA-256为`3b99f5c7a0ab363b4ba529707b9d3e9ea8c1c292e631b05cbf8de0ae81190e6c`，CLI TGZ为`e2d0829a48a54ca722e0636683d288ae1632658ba75be2d690b0e5ecc7694882`，Debug HAR为`67bd2b6e72299a5e4c34822458120706f4fbcadeb0fae7fb830610fc507e2881`。新产物已重跑`pnpm test distribution.mjs`（5/5通过），并在隔离DevEco重跑`pnpm test:host --live-host`（PASS，含两轮组件文档预览），`host-acceptance.json`已重新绑定当前ZIP/HAR哈希。动态事件由测试构造，验证身份、状态与真实文件入口，不计作真机持有证据。

## 下一迭代补齐验证

> 本节对应 `<外部评审材料目录>/NEXT-ITERATION-PROMPT.md` 的 T1–T9。所有宿主与布局证据绑定本节列出的发行包；旧包证据不在此复用。

| 任务 | 命令/证据 | 结果与边界 |
|---|---|---|
| T1 Crash AI 隐私门禁 | `pnpm run test repair.mjs`（30/30）；`QualLensProjectService.kt` 仅在 `aiAssist=true` 且 endpoint 非空时附 provider，否则写 `modelPolicy=none`；`repair.mjs` 用假 `DEEPSEEK_API_KEY` 断言 `fetch` 调用为 0、`ai.status=not-configured`、`top1Source=rule` | 通过；模型开启路径仍以显式 provider 完成复核（1 次调用） |
| T2 Crash 受控副本与构建身份 | `repair.mjs` 受控副本用例（原件删除后仍分析、副本篡改拒绝）；构建身份 manifest 用例（无清单时 `unverified`、非法清单不生成映射）；`pnpm test:ide validateNativeComponents validateBridgeConfig` | 全部通过；IDE 导入写入 `.quallens/imports/<contentHash>/` 并记录 identity.json；报告不含原件绝对路径 |
| T3 Skill/MCP 下线收敛 | `pnpm run test config.mjs`（10/10）；旧三字段迁移到 `retiredFields`；`skills.*`/`mcp.*`/`extensions.*`/`market.*`/`capabilities.list` 均拒绝；旧 `taskType=mcp` 归档只读展示“历史外部工具”；死代码与空目录已删除；`pnpm check` | 通过；设置页首次进入显示下线提示；旧版本回退可恢复原值 |
| T4 布局矩阵与双语 | `pnpm test:host --live-host --presentation`（当前最终包 EN 与 ZH 各 405/405） | 通过；修复 260px/150% 下设置行右侧控件挤压、模型服务行换行、分段控件零宽和学习摘要高度少算问题；新增换行高度、选中 Tab 完整可见、中文宿主未翻译文案断言；结果 JSON 在 `packages/QualLensDebugKit/validation/evidence/host-ui/` |
| T5 HostToolsCheck | `pnpm test:host --live-host` 连续通过（含最终包中英文两轮 presentation 前的工具走查）；失败时写 `visibility.txt` 与 `result.txt` | 通过；未用延长超时掩盖 |
| T6 完整构建与证据重绑 | `pnpm build:dist`；`pnpm test:host --live-host --presentation`（当前最终包 EN/ZH 各 405/405）；`pnpm test:host-stream --live-host`；`pnpm run test protocol-2.0.mjs`；`pnpm test distribution.mjs`（5/5）；`pnpm check:evidence:strict`（退出 0）；替换个人 DevEco 插件目录并重启 | 历史五件套 SHA-256 见旧发行目录；该轮三件套为插件 ZIP `360b3707…`、Debug HAR `f4221177…`、CLI TGZ `eb975873…`，完整值以对应 `SHA256SUMS` 为准；2026-11-10 窄窗修复包 ZIP `16723cf3…` / HAR `edbab10a…` / CLI `84748155…` 已重跑 host-stream 4/4、protocol 2.1、host-tools 完整 `--appgallery --ui-refinement` 和 presentation EN/ZH 各 405/405；`host-acceptance.json` 已按当前包哈希绑定，`check:evidence` 显示 host/live 均 verified |
| T7 API26 真机补证 | 真机 HUAWEI Pura 70 Pro+（HBN-AL80，API26，HarmonyOS 7.0.0.111）连接后执行：开关中心 17/17、问题包导出→导入“已校验：只读回放”、Heap 同场景双快照（12.18→12.35 MB）、Freeze（`THREAD_BLOCK_6S`，栈含 `blockMainThread`）、FD 同进程 93→93、签名 release HAP 启动与计数路径 | **通过（API26）**；证据在 `<外部真机证据目录>/`；Debug HAP `dabff970…`、Release HAP `4029fed5…`；历史 `<外部真机证据目录>/` 不用于本轮 |
| T8 官方验收材料 | `<外部评审材料目录>/official-baseline-mapping.md`、`release/`（PRIVACY、DATA-PROCESSING、THIRD-PARTY、sbom.json、MODEL-LICENSE、RELEASE-NOTES）、`independent-evaluation/` | 材料可审阅；`independent=false`、`officialEligible=false` 保持不变；无“官方验收通过”表述 |
| T9 P2 能力增量 | `pnpm run test cli.mjs`（含 `ci` 与 `report trend`）；`pnpm run test quickfix.mjs`（3/3）；`scripts/ci-gate.mjs`；真机测速见 `<外部真机证据目录>/speed/` | CI 质量门禁、趋势报告、Quick Fix 增量通过；真机冷启动 130/130/124ms，页面切换 37 帧 0 超预算，列表滚动 19 帧 0 超预算；服务卡片真机复现白屏；改为 V1 `@Component` 后重新添加，预览与桌面仍白屏，确认系统卡片渲染器缺陷，内容渲染未通过 |

### 本轮未验证与外部依赖

- API20 设备/模拟器运行：按范围明确不做，只保留静态矩阵。
- API26 真机：T7 已取得本轮 HAP 绑定证据；不等同 API20 或完整官方验收。
- 功耗：已取得 BatteryService 系统读数，但设备处于充电/满电状态，且无 bundle 级功耗事件；2026-11-08 追加探测确认系统有 `xpower-plugin` 但 shell 身份无法加载（`process-plugin` 同样 `unknown plugin`），XpowerManager 数据库为空，POWER/BATTERY 域无历史事件；仍未验收，禁止用 CPU/事件数换算。
- 外部独立评审：未取得非作者人工盲审与真实开发曝光核对。
- 个人 DevEco 安装/重启：2026-11-08 已把用户插件目录替换为当前发行 ZIP `27acca99…`（JAR `66729e35…`），日志确认 `Loaded custom plugins` 与工程打开；因 macOS 锁屏，工作区截图不可得，旧截图仅对应旧 ZIP `3eb0ea56…`。
- 服务卡片：重新构建/签名/安装当前 V1 源码（HAP `1ddf5a20…`）后，卡片预览与新增实例仍为空白，长按图标菜单无「卡片」入口；`FormMgr` 记录 `formStatus RENDERED`，`hilog` 报 `MessageParcel: WriteRawData: data is null or size:0`；确认根因在系统卡片渲染器，内容渲染未通过。
- 历史发行五件套：已重新执行 `pnpm build:dist`，五件套为 `27acca99…`/`1f23cc6f…`/`a71a2a70…`/`e16ad310…`/`7d2c8cc2…`；EN/ZH 布局矩阵、HostStream、protocol-2.0、distribution 与 `pnpm check:evidence:strict` 均已在对应包上重跑通过。当前最终发行结构已收敛为三件套。

## 设备与交互补证

| 项目 | 实际观察 | 验收状态与下一前提 |
|---|---|---|
| 真机连接 | `devecocli device list --format json` 确认 HUAWEI Pura 70 Pro+（HBN-AL80），API26，HarmonyOS 7.0.0.111 | 已确认；本轮 PID 12340/20641 等多次运行稳定。不能替代 API20 验证 |
| 应用准备 | 签名 Debug HAP `dabff970…` 构建、安装、启动；签名 Release HAP `4029fed5…` 构建、安装、启动，计数 0→1 | Debug/Release 均完成 API26 设备启动；ReleaseGuard behavior 仍为静态核对（`deviceRun=false`），设备启动证据单独保存在 `release/release-device-run.json` |
| Rawheap | 同场景双快照 `0f527d9b…`/`290e6f9c…`，heavy 聚类 12.18→12.35 MB，deep heap 输出最短强引用链 | 双快照、增长比较与持有链均已取得；未观察到无界增长，单快照未用于泄漏结论；分析细节见 `heap/ANALYSIS.md` |
| Freeze / FD | FaultLab 主线程阻塞 7 秒生成 `THREAD_BLOCK_6S`；FD `hidumper -p 12340 --fd` 93→93 | Freeze 日志与栈已取得（`blockMainThread`）；FD 同进程清单匹配但无 FdTrack 申请栈，保持 `incomplete`，不证明泄漏 |
| 真机功耗 | `BatteryService -i` 读数：capacity 100、chargingStatus 3、pluggedType 1；`hisysevent` power 域为空 | **仍未验收**：设备充电且无 bundle 级功耗事件；不得用 CPU/事件数换算电量 |
| macOS拼音输入 | 新版插件重启激活后，由人工在QualLens输入框物理键盘输入`nihao`+空格，确认“你好”正常上屏；草稿已清空、未发送 | 新版实例拼音提交通过（人工实测）；合成事件无法触发系统IME，不覆盖全部候选词/异常组合场景 |
| 旁白/读屏 | 新版插件下人工开启macOS旁白（Cmd+F5），依次走查首页按钮区、底部输入框、设置页：按钮名称与状态播报完整，焦点顺序与视觉一致；完成后关闭旁白 | 新版实例旁白基础走查通过（人工实测）；未做量化对比度与全页面穷举，不能代表HarmonyOS设备端无障碍 |

签名材料仅存在于本机`~/.ohos/config`，工程配置验证后恢复原状；不借用其他应用现场代替验证HAP。最低API20设备、具名能耗测量与系统功耗事件仍是独立前提。

## 2026-11-07 API26 真机补证明细

> 证据根目录 `<外部真机证据目录>/`。设备与 HAP 身份：HUAWEI Pura 70 Pro+（HBN-AL80），API26，HarmonyOS 7.0.0.111(SP10C00E111R5P2)；Debug HAP `dabff970a39bcd90bcf480a840453fc4d5707484623a3516341dac4b59175425`；Release HAP `4029fed5ffde42e7296533d2ac52893b7709932edfa51f171891afb5bd3473ac`。

| 项目 | 命令/证据 | 结果与边界 |
|---|---|---|
| 开关中心 17 项 | `node packages/QualLensDebugKit/validation/device-switch.mjs --live-device --skip-crash --output <外部真机证据目录>/switch --hap <debug HAP> --device <device-serial>` | 17/17 通过；JSON 记录设备/HAP/每步结果，14 张截图；环境、Mock、stale、next-launch 重启、日志、性能、抓包/HAR、问题包导入导出、恢复默认均实际操作 |
| 问题包往返 | 设备导出 `last-issue.zip`（7,716 B，SHA-256 `8925ec0b…`）→ 逐附件 hash 校验 `ALL_MATCH True` → 推回设备 Download → 系统 Picker 导入 | 通过；应用显示“已校验：只读回放”，证据 `issue-package/device-export.zip`、`issue-roundtrip.json`、`imported-replay.png` |
| Heap 双快照 | `hidebug.dumpJsHeapData(name, true)` 同进程两次；`heavy heap`、`heavy compare`、`deep heap --identity capture-comparison.json` | 12.18→12.35 MB；Top 增长 `ArkInternalArray[30]` +73,472 B、`PerformanceSample` +7,680 B；最短强引用链含 `Performance.ts#anonymous → PerformanceMonitor → history → PerformanceSample`；未下泄漏结论 |
| Freeze | FaultLab「阻塞主线程 7 秒」；`hidumper -s 1201 -a "-p Faultlogger -f <appfreeze> --ext"`；`deep freeze` | 取得 `THREAD_BLOCK_6S` 与故障线程栈（`blockMainThread`）；`deep freeze` 因系统压力未全部核对而保持 `incomplete`，为夹具主动阻塞，不是业务死锁 |
| FD | `hidumper -p 12340 --fd` 基线/活动后；归一化头后 `deep fd --identity fd-comparison.json` | 93→93，清单条件 `matched`；无同进程 FdTrack 申请栈，保持 `incomplete`，不证明泄漏；2026-11-08 追加探测：零售机无 `libfdtrack`、参数写权限被拒、`fd_leak` 目录为空 |
| Release 启动 | `devecocli build --modules debugkit entry --build-mode release`；安装/启动；点击“增加计数” | ReleaseGuard 五层通过（候选 contentHash `4016c132…`，未压缩 315,273 B，基线 315,665 B，增量 -392 B）；设备启动 PID 20641，计数 0→1；`device-run.json` 记录 `deviceRun=true`，ReleaseGuard behavior 仍为静态 `deviceRun=false` |
| 设备测速 | `hitrace --trace_begin ace graphic app` / `--trace_finish` + `deep trace`；应用自身「首屏构建帧」 | 冷启动 130/130/124 ms；页面切换 37 帧、0 超预算、P95 3.32 ms；列表滚动 19 帧、0 超预算、P95 2.93 ms；Trace 文本存在未闭合切片，状态 `incomplete` |
| 功耗 | `hidumper -s BatteryService -a '-i'`；`hisysevent -l -o POWER/BATTERY`；`hidumper -s XpowerManager`；`hiprofiler_cmd` | 系统读数已取得，但设备充电/满电且无 bundle 级事件；XpowerManager 数据库为空，HiProfiler `xpower-plugin` 在 shell 身份下 `unknown plugin`；**功耗仍未验收** |

本轮为真实设备快照补齐深 Heap 兼容性：`packages/core/src/deep/heap.ts` 接受 HarmonyOS 的 `native`/`native_string`/`xref` 边、重复根句柄 `id=0` 与 `SyntheticRoot` 根名；新增回归用例后 `pnpm run test deep.mjs` 为 35 通过、3 条件跳过，`pnpm check` 通过。服务卡片页面保持 V1 `@Component`；2026-11-08 重新构建/签名/安装（HAP `1ddf5a20…`）后，卡片预览与新增实例仍为空白，确认根因在系统卡片渲染器，V1 不是有效修复。

## 官方验收标准逐项状态

| 验收标准 | 目标 | 当前证据 | 状态 |
|---|---:|---|---|
| ArkUI 性能问题发现率 | ≥80% | 自建冻结集6文件、27个逐例真值全部命中，发现率100%、精确率90%；跨ArkUI/Crash/Harmony来源排重通过 | **自建集达标**；外部人工独立复核待补 |
| 文档示例完整、格式正确、示例无编译问题 | 公共组件100%示例 | 公共组件示例覆盖100%；28个安全示例真实编译0失败、2个非公共项unsupported；HTML、Markdown、JSON、多页静态站同源 | **满足**；2个非公共项不计入公共组件分母 |
| 测试开关功能正常、提供完整 Demo | 全功能逐项可操作 | 模拟器17项开关中心 + 独立崩溃导出1项通过；2026-11-07 API26 真机开关中心17/17（环境local/offline、Mock成功/空/错误/超时、stale、`next-launch`重启、日志、性能图、抓包/HAR、问题包导入导出、恢复默认），问题包导出→导入“已校验：只读回放”完整往返；真机14张截图+JSON留档 | **满足**（API26 模拟器与真机） |
| Crash 根因正确率 | ≥80% | 自建冻结集14例（8类JS、6类Native）Top1全部正确，14/14；八字段复现报告与默认DeepSeek smoke通过 | **自建集达标**；外部人工独立复核待补 |
| 故障模式知识 | ≥50条 | 141条：54条直接机制、29条信号分类、35条静态风险、23条人工定位；JSON/Markdown同源导出；复现步骤/影响范围仅收录官方原文 | **达标**；交付快照与真实样例覆盖待固化 |
| 支持 HarmonyOS 6.0.0+ | API20及以上 | 工程声明compatible API20、target API26；API26自建集发现/定位13/13；新增API20写法矩阵7个源码样本+崩溃事实，3/3回归通过 | **API26满足**；API20源码矩阵满足，API20设备运行仍标注缺失 |
| 源码、测试、设计、结构、功能与使用说明 | 可复核 | 五份正式文档、验证代码、发行说明、冻结评测与设备证据已具备 | **满足** |

外部早期基线要求的 Quick Fix 预览、执行、撤销和重跑闭环，已由受控`safe-local`路径覆盖；仅限当前文件、单条确定性编辑，不扩展到跨文件修复或自动提交。官方如要求更广修复范围，仍需单独确认。

## 实现与验收缺口

| 范围 | 当前证据 | 剩余条件 |
|---|---|---|
| 深度诊断 | 五类内置分析37项验证通过；API26 真机同场景双快照 12.18→12.35MB、增长比较与最短强引用链已取得；Freeze 真实 `THREAD_BLOCK_6S` 栈已取得 | FD 同进程申请栈、完整业务根因与持锁注释设备格式仍待补；单快照与聚类不构成泄漏结论 |
| CAP-01～07、功耗后台 | 八项共享分析51项通过；真机功耗Trace的PID/时钟锚点分析管线跑通并输出静态发现；BatteryService 系统读数已取得 | 回调/动态分派/跨调用对象副作用仍受限；设备充电/满电且无bundle级系统事件，同条件能耗未验收 |
| IDE视觉与交互 | 2026-11-08 当前页面集378组×中英文各一轮通过（发行包 `27acca99…`），包含换行高度、选中Tab可见性与中文宿主未翻译文案断言；新版插件重启激活，人工实测拼音上屏与旁白基础走查通过 | 全部业务输入状态、HarmonyOS设备端无障碍、焦点全量走查及量化对比度仍待补；260px/150% 设置页标题纵向裁切已由响应式设置行与标题修复并通过矩阵 |
| MVP修复边界 | 不写源码；扫描可返回`fixPlan`/`safe-local`预览，26项回归通过 | 旧报告字段仅供兼容读取；工程接入事务仍保留 |
| 测试开关中心 | 模拟器17项 + 独立崩溃导出1项通过；2026-11-07 API26 真机17/17 通过，问题包导出→导入“已校验：只读回放”，真机14张截图+JSON | 服务卡片 V1 复验已完成且仍未通过（系统渲染器缺陷），个人 DevEco 新 ZIP 安装已由日志确认但截图受锁屏限制；问题包完整导入已由真机 Picker 往返覆盖 |
| 文档内聚 | 产品设计、技术方案、里程碑、README与FAQ已在项目根维护；公共组件示例与多页静态站同源 | 后续正式验收取得新证据时同步分项状态 |

## 独立指标

| 评测 | 目标 | 本轮冻结集 | 结果 |
|---|---:|---|---|
| ArkUI发现率 | ≥80% | 6文件/27例，源标记真值，冻结hash `52e5…` | 100%（27/27），精确率90% |
| Crash Top1 | ≥80% | 14例，独立于ArkUI集，冻结hash `ff15…` | 100%（14/14） |
| HarmonyOS 6.0+发现率 | ≥90% | 6文件/13例，API26，冻结hash `86db…` | 100%（13/13） |
| HarmonyOS 6.0+定位率 | ≥90% | 6个阳性案例逐位置一对一 | 100%（13/13位置） |

本轮按用户授权采用“自建数据集 + 冻结 + DeepSeek 逐例复核”的口径，`audit.eligible=true`且双80/双90门禁通过；DeepSeek复核属于模型复核，不是官方要求的非实现作者人工复核。按官方独立评测口径，开发用例、已进入知识库的案例和作者自建数据仍需外部人工复核与真实开发曝光核对，API20运行样本仍缺。失败、拒答、超时和缺失结果不得从冻结名单删除。

正式入口已支持三份独立名单、覆盖协议hash、API/场景最少样本数、跨集来源排重及两个独立门禁。扫描/Crash从运行原件提取；异构Harmony报告需独立盲审提取、原件hash及JSON Pointer。本轮已提供可执行的自建冻结管线`packages/QualLensDebugKit/validation/acceptance/`：`cases.mjs`生成ArkUI/Crash/Harmony输入与源标记真值，`acceptance.mjs`执行扫描、崩溃分析、DeepSeek逐例复核、冻结与审计，产物位于`dataset/suite.json`、`outcomes.json`、`report.json`、`report.md`、`audit.json`。`--audit-only`复算显示三份名单全部`eligible`、`overlaps=[]`，双80/双90门禁通过。剩余的是官方口径所要求的非实现作者人工复核、API20运行样本和真实开发曝光核对；模型复核不能替代人工复核。

（历史记录）2026-11-03 依据用户指定来源增补作者自建候选包`<外部评测候选集>/`（6例：2扫描、2 JS Crash、2 AppFreeze分层），来源为bpta-scenario-stability-app-freeze、bpta-stability-jscrash-fault-mode和arkts-animation-usage-guide官方正文，逐字提取并附URL/时间/正文hash。经`auditDataset`对最终知识包与开发曝光账本审计，6例全部不合格（未冻结、作者自建、无独立复核人、真值缺失），且全部命中`KNOWLEDGE_OR_DEVELOPMENT_OVERLAP`——同源URL已在知识包内。结论：**从已收录官方文档自生成的案例无法通过现行来源排重门禁**；可计分数据只能来自冻结时显式知识排除的登记来源，或知识包未收录的外部业务/独立项目，并经非作者盲审。Samples站点原件需逐仓固化commit与SHA，本轮未取得。候选包不计入任何指标分母。

## 尚未验证

最低API20真机仍缺（本次真机为API26，按用户授权本轮可标注缺失）；外部非实现作者人工复核未取得，当前DeepSeek复核和开发者自审不等同人工独立复核；具名仪器/系统能耗读数已尝试 BatteryService、XpowerManager 与 HiProfiler `xpower-plugin`，但设备充电/满电、数据库为空、shell 身份无法加载插件，真机能耗未验收；Rawheap已完成同场景双快照、增长比较与最短强引用链，未下泄漏结论；Freeze已取得真实`THREAD_BLOCK_6S`日志与故障栈，FD清单匹配但缺FdTrack申请栈（零售机无 `libfdtrack`，参数写权限被拒）；输入法与旁白仅完成macOS新版实例的人工基础走查，HarmonyOS设备端无障碍与量化对比度未验；ReleaseGuard五层通过且独立`device-run.json`记录`deviceRun=true`，但ReleaseGuard自身behavior仍为静态产物核对（`deviceRun=false`）；宿主工具走查PASS，流式刷新、流式期间审批、取消停止增量、result校正、2.1拒绝旧客户端五项已由真实Workbench UI合成任务和真实Bridge子进程验证，DeepSeek live已通过真实调用并观察到用量，严格证据门禁在历史五件套上退出0；当前三件套需以新的发行身份重新绑定证据；其他操作系统安装仍需逐机补证；问题包已在设备上完成导出→hash校验→导入“已校验：只读回放”完整往返；个人DevEco已替换为当前发行 ZIP `27acca99…` 并由日志确认加载，因 macOS 锁屏未取得工作区截图。跨函数候选、资源事件导入与真实动态持有证明分开验收。完整实现与正式指标各有独立出口；任一必需出口未完成均不能标记整体完成。

### 剩余风险与下一步

| 项目 | 当前证据 | 仍未完成/下一步 | 边界 |
|---|---|---|---|
| 宿主 presentation 矩阵 | 2026-11-09 历史迭代通过 EN/ZH 各 405/405；2026-11-10 当前最终包重新通过 EN/ZH 各 405/405，`check:evidence` host/live 均 verified | 物理输入、读屏、量化对比度仍需单独验证 | 不把组件绘制矩阵写成物理输入或设备验收 |
| 可归因功耗 | 设备未连接且当前 PATH 无 `hdc`；历史 HiProfiler `xpower-plugin` 在 shell 身份下无法加载 | 连接 API26 设备，使用 DevEco/HiProfiler 采集同场景 bundle 级功耗与 Trace，或提供具名仪器读数 | 单次 CPU/事件数不能换算功耗 |
| FD 申请栈 | 历史 FD 清单可解析，但零售机无 `libfdtrack`，缺申请栈 | 使用工程版/可授权设备采集 FdTrack，或导入已有 FdTrack 日志并用 `deep fd` 分析 | FD 数量/清单不证明泄漏 |
| 服务卡片系统渲染 | `form_config.json` 已改为 `./ets/...`；模拟器卡面通过，真机系统渲染仍可能白屏 | 在 API26 真机按当前 fixture 复验；若仍白屏，保留系统 `formrendererservice` 证据 | 系统渲染缺陷不由应用侧修复 |
| 19 条官方旧链接 | `redirects.json` 已标记 `retired`，知识链接校验 unresolved=0 | 产品内暂不自动跳转；按标题检索或使用官方文档中心；如需可增加链接解析提示 | 不修改官方原文哈希，不伪造替代内容 |

服务卡片：`entry` 已声明 `type=form` 扩展并解析 `form_config.json`（默认 `2*4`、`supportDimensions` 扩展为 `2*2/2*4/4*4`、`updateEnabled=true`、`updateDuration=1`）。2026-11-04 在模拟器（OpenHarmony 7.0.0.105 / API26）复验：HAP 内含 `ets/widgets.abc`（4136B）、`ets/widget/component_collection.json` 与表单配置，安装后 `bm dump` 可见 form 扩展；添加卡片触发 `onAddForm`，三个尺寸分别收到 `dimension: 2/3/4`，预览出现 3 个尺寸档位，渲染器按 `525×525`、`1146×525`、`1146×1197` 分配布局，**尺寸适配的声明与布局分配通过**；`onAddForm` 返回真实数据后 `formJsInfo.formData.size=57`，**数据传递链路通过**；刷新定时器已注册（`AddFormTimer duration:1800000`），`onUpdateForm` 已补充实现并通过 `formProvider.updateForm` 回写，**30 分钟周期刷新本轮未观测**。但内容区在 V1/V2、动态/静态四种组合下均为纯白：渲染器输出 `FormFrontendDeclarative run page url = ets/widget/pages/WidgetCard` 后无绘制，且 formrendererservice 的 ArkCompiler 在 ArkUI 状态管理脚本初始化时报 `ReferenceError: NativeCustomSpan is not defined` 与 `ReferenceError: NativeGestureStyle is not defined`。2026-11-07 在 API26 真机复现同样白屏（`<外部真机证据目录>/form-card/card-home.jpeg`），确认不是模拟器独有；`WidgetCard.ets` 改为 V1 `@Component` 后重新添加卡片，预览与桌面仍为纯白（`cardfix-preview.jpeg`、`cardfix-home.jpeg`）；2026-11-08 重新构建/签名/安装当前 V1 源码（HAP `1ddf5a20…`）后，「更多卡片」预览与新增桌面实例仍为整块空白（`card-v1-preview-blank-20261108.jpeg`、`card-v1-new-instance-blank-20261108.jpeg`），长按图标菜单无「卡片」入口（`icon-menu-no-card-entry-20261108.jpeg`），`FormMgr` 记录 `formStatus RENDERED`，`hilog` 报 `MessageParcel: WriteRawData: data is null or size:0`。确认根因在系统卡片渲染器，V1 不是有效修复，**卡片内容渲染未通过**。元服务：`AppScope/app.json5` 未设置 `bundleType`，`installationFree=false`，`bm dump` 的 `bundleType` 为 0（普通 app），**免安装分发与上架限制本地不可验证**。

本轮（2026-11-07 采集，2026-11-08 补充）真机原始证据保存在仓库外`<外部真机证据目录>/`（开关中心截图与JSON、问题包、Heap 双快照与聚类、Freeze/FD 原件与分析、Release 设备启动、功耗与 FdTrack 接口探测、测速 Trace 与截图、服务卡片 V1 复验、EN/ZH 布局矩阵各378张）；历史证据`<外部真机证据目录>/`仅作历史参考，不绑定当前 HAP。工程签名配置在构建后恢复为签名前原状；工程内临时证据已清理。

## 2026-11-08 产品化收敛（本轮）

| 项 | 结果 | 验证 |
|---|---|---|
| 首页 | 工程上下文分两行；任务与最近报告整行可点击；最近报告最多三条、短标题与一行摘要、“查看全部” | `validateNativeComponents` 260/460/920、100/125/150% 字号与深浅色通过；`page-quallens.home` 截图 |
| 检查代码 | “检查内容”改为只读说明卡，移除重复的“只检查当前文件”；问题详情操作区等宽分组，技术详情默认收起 | 同上；`page-check-form`、`page-check-detail` 截图 |
| 设置 | 合并为单一页面：常规/模型/工具/记忆/规则；移除“常用设置 + 完整设置”双入口与假更新/反馈入口 | `compileKotlin`、`compileValidationJava`、`validateNativeComponents` |
| 工程记忆 | 自动读取 `AGENTS.md`、`CLAUDE.md`、`GEMINI.md`、`QUALLENS.md`、Copilot 指令、`.cursorrules` 与 `.trae/rules/*.md`，最多 8 份/单份 4 KiB/合计 8 KiB；工程经验最多 100 份、最近 40 份聚合；CLI `memory learnings` | `memory.mjs` 9/9、`config.mjs` 10/10、`evolution.mjs` 9/9、`bridge.mjs` 2/2、`agent-runtime.mjs` 23/23、`cli.mjs` 13/13 |
| 默认规则 | 扩充 API 兼容、State V2、性能与资源释放、安全隐私、可访问性与验证边界 | TypeScript 类型检查 |
| 文案与文档 | 移除设置占位/假状态，产品设计、技术方案、README、里程碑与 AGENTS 同步 | 代码审查与文档交叉核对 |

未验证：本轮未重新执行真实 DevEco 宿主全量走查；整行点击通过 `clickThrough` 代码路径与控件树检查，未做物理鼠标点击；工程经验对模型定位质量的实际收益未做独立评测；未重新构建发行 ZIP/HAR，也未重新绑定 `host-acceptance.json`，旧包身份证据不适用于本轮 UI。

## 2026-11-09 上架审核与默认 AI 对话增量

本节为 21:55 阶段历史证据，绑定 IDE ZIP `a6fab5fda30c32cf05aa94c2b3d6a74aa9612e9152f2fc23dfacf2c19bec6053`；当时 HAR `8d4ade361446ddd543171c87a93850e0b876cfde7d1ab46b29e7b4841138be60`、CLI `a72f693074a4cdc5bc5ca6bd158adddf4ffebda889b9b7215639d310d24bda4b`。证据保存在仓库外 `../appgallery-validation-20261109/`，每个中英文宿主输出的 `package.json` 记录 ZIP、验证 JAR 和真实 DevEco 身份；不验证后续最终包。

| 项 | 结果与边界 |
|---|---|
| 审核实现 | 六篇官方全文快照、49项目录及自动/人工子检查，七维覆盖/风险分离；默认 `none`；材料与素材身份、受限 AI、四导出、静态 Hvigor 门禁 |
| IDE 与对话 | 第五任务、`/appgallery`、材料/运行/结果/筛选/详情/源码跳转/返回；普通文本按当前活动模型发送，未选模型零请求，固定任务 AI 开关不阻断对话，ACK、背景恢复、后续草稿与完整历史通过 |
| 真实宿主 | `pnpm test:host --live-host --appgallery` 中英文均 PASS；真实控制器/Bridge/本地 HTTP 模型，首屏摘要与源码定位实走；宿主日志未见插件异常 |
| 原生与 Bridge | `validateConversation`、`validateNativeComponents`、`validateBridgeConfig`、`validateSessionInteraction`、`validateBundleResources` 通过；260/460/920、100/125/150% 和深浅色原生验证 |
| Node / 发行 | 最终 `pnpm test:all` 24个入口全部通过；审核20/20、CLI15/15、Runtime24/24、Bridge2/2；distribution5/5，含离线安装与搬移后的审核规则命令；`pnpm check`、构建、打包和最终Diff格式检查通过 |

限制：宿主操作通过 SDK 控件事件，不证明物理输入法、读屏或鼠标命中；该轮未重跑历史全部405组合，最终窄窗修复包已在后节按当前包重跑。远端实测跳过，`QUALLENS_TEST_ARCHIVES` 缺失，无 Node 的完整离线环境未验证。原验证工程的旧迁移配置/异路径曝光台账保持原件，本次测试使用临时有效配置与隔离台账；本轮真实曝光另存为开发记录，不计独立评测。截至21:55阶段，论坛再分发与实际业务/提审材料尚待确认；2026-11-10项目负责人已确认官方同意论坛公开再分发，实际提审材料仍待核验。本节不解除 API20运行、独立指标、真机功耗、服务卡片及其他既有未验项。

## 2026-11-09 最终安装与 Debug Kit 增量复验

最终三件套：IDE ZIP `5bd4aec5860d81f2b0ce81c2b5d66ef15045dc068b493281f9565480d3fdd434`、HAR `a53ffcf185f3ec20a0e03652c69ca6af362c727156f94c805dc0e4afe218c451`、CLI `dcf555fd3c7c1b40383c972a83794fece5c3132762fe6a111273d66221c9a1f9`。仓库外 `../install-debugkit-validation-20261109/` 保存最终包身份、中英文宿主结果、安装收据、设备源码/HAP 身份与分代证据索引。

| 项 | 结果与边界 |
|---|---|
| 旧状态迁移 | 对唯一工程完成一次性更名迁移；来源与 revision、scope 按已核实身份修改，原 11 条开发曝光全部保留，原件私有备份。长期自动兼容仍未实现，曝光不转为独立评测 |
| 最小修复 | 验证页开启 DOM Storage；Web 未测量耗时保持 -1；RSS 上限转换为字节后仅接受安全正整数；上架审核进度页补齐标题映射 |
| 源码/发行 | 最终串行 `pnpm test:all` 24个入口全部通过，面板8/8；`distribution.mjs`5/5；`pnpm check`、`build:dist`与Diff格式检查通过。并行时知识归档重生成造成的一次 ENOENT 已以串行重跑排除 |
| ArkTS检查 | CodeLinter实际检查三份修改文件，退出0且无缺陷。独立 `check arkts` 虽退出0，仍报生成模块 `BuildProfile` 无法解析，不能记为通过；实际 Hvigor 编译/签名构建通过，既有警告保留 |
| 最终宿主 | 原生五项检查通过；`test:host --live-host --appgallery` EN/ZH均PASS，两份 package 收据绑定最终ZIP；真实控制器/Bridge/本地模型模拟，不代表远端模型或物理输入 |
| 个人安装 | `pnpm install:ide`退出0；安装JAR与ZIP内JAR均为`0cfcf9c45d7ecc59cfba926458607266dde29bc48debb39e69b61e9711fa67bf`。旧插件已在plugins外备份；解锁后正常重启，23:50:52启动日志确认加载QualLens；五任务首页、审核命令/进度/离线结果、普通文本进入对话及无模型草稿保护通过 |
| 个人宿主补验边界 | 2026-11-10补齐 `/` 弹层、`/sc`筛选、方向键高亮、滚动到上架审核、Enter确认、Esc保留草稿及 `@`真实工程文件候选绑定；Computer Use输入/按键与桌面合成截图取证，未附加个人IDE验收Agent。原DeepSeek选择恢复，revision13→15，其它配置字段hash一致；候选补验未更改模型，测试标签/草稿已清空；当前启动日志ERROR与QualLens异常栈均为0，不代替真机日志或长时稳定性 |
| 签名真机 | 经用户授权生成本机调试签名，build/run均退出0；HAP`25dbf02cd940dd61680eed8937e22ac2aa326f114cbc2ce292921759ff5cd8c6`在HBN-AL80/API26安装启动；原工程签名配置字节恢复一致 |
| 最终HAP关键路径 | Web local/sessionStorage假值与token脱敏、16节点DOM、真实网页日志及HTTP404/连接拒绝转发、6条Web资源摘要、冷启动后扩展首个快照成功、1000ms性能采样及内存缺失显示均有截图/布局 |
| 设备身份边界 | 最终HAP消费构建的HAR为`a1ea7624f309931fed990d97869a76df231f5676514259c37bb4261eb9643070`，与最终发行HAR归档不同；设备证据绑定HAP/消费HAR/源码，不声称加载相同归档字节。早期175%字体/横屏、首次扩展失败重试属于各自旧HAP |
| 日志 | crash查询明确未找到当前bundle故障；E级有界查询仅返回准备请求，无正文，不能声明零错误。早期有重复AceStateMgmt及Chromium错误，当前完整错误日志仍需补齐 |
| 论坛再分发 | 2026-11-10项目负责人确认官方已同意公开再分发；保留六篇全文、来源/hash及版权说明，不再要求书面授权或列为阻断项。文档与补验收据记录确认来源；既有发行物未重打包，本轮未对外发布 |

候选补验另存 `personal-host-completion-20261110.json` 与10份成功路径截图；原156份证据文件hash复核一致，保留旧收据的当时状态。仅主窗口截图不含独立弹层，桌面合成截图已补齐显示证据；本轮无需修改插件源码。`pnpm check`与`git diff --check`复核通过。

剩余：完整尺寸/字体/主题与IME/读屏、API20运行、可归因功耗、FD申请栈、服务卡片真机内容渲染、rawheap/Profiler及8MiB因果预算、独立复核和真实提审材料。本节仅补齐所列开发验证，不重绑历史全量UI证据，不解除官方整体验收缺口。

## 2026-11-10 项目定向上架检测优化

判定依据改为本次实际读取的代码、配置与材料：未触发规则不生成符合或缺失结论，也不进入覆盖分母；人工子项按具体业务分支筛选。三类结果保留问题说明、整改建议、证据与来源，候选和未核验分别标记。原IDE入口、`/appgallery`、CLI与Hvigor调用保留，旧报告仍可阅读和导出。

| 验证项 | 命令/证据 | 结果与边界 |
| --- | --- | --- |
| 上架专项 | `pnpm test appgallery.mjs`，随最终`pnpm test:all`执行 | 33/33；新增13个场景，覆盖实际触发、三类分区、权限、多模块、材料、评论/语法失败、具体人工分支、元服务账号、分母与旧报告 |
| 全量回归 | `pnpm test:all` | 24入口全部退出0；深度分析/治理各3个条件用例因未提供额外实测参数跳过，不计作通过。CLI15/15，空目录旧断言适配为零业务触发并保留真实工程读取缺口 |
| 原生UI与构建 | `node scripts/gradle.mjs validateNativeComponents pluginZip validationHostTools validateBundleResources` | 通过；三类筛选、搜索/空状态/分批、整改详情、260/460/920与100/125/150%双主题布局。修复动态文本光标自动滚离摘要；保留既有宿主API废弃和原生访问警告 |
| 当前包宿主 | `pnpm test:host --live-host --appgallery`；`QUALLENS_HOST_LOCALE=zh pnpm test:host --live-host --appgallery` | EN/ZH均PASS；三类结果、必要缺失说明、筛选/搜索/展开、真实源码定位与JSON/Markdown/SARIF/清单导出；两轮idea.log ERROR均0。用原生组件动作与绘制取证，不等于物理输入/读屏 |
| 当前包身份 | 两轮`package.json`与`evidence.json` | ZIP `03f065aa4ee5e6b3bbe20225d14f4cfd5eba958b03a46eb28b3accc641c8cc4b`；验证JAR `b2ede7d13d18669a5e830655162a9948293a32011dc4c66581b7e3e4e6f9cefb`；DevEco26.0.0.821 / build261.23567.138.36.2600821 |
| 工程规范 | `pnpm check`、`git diff --check` | 通过；宿主临时Agent配置/曝光台账由验证脚本恢复；仅恢复已核对的ohpm锁文件副作用，不覆盖用户已有改动 |

工作区证据目录：`../appgallery-targeted-validation-20261110/`。唯一工程的本轮快照触发9条规则，符合2项、不符合及候选5项、缺失26项；5项均为启发式候选，不能写成确认违规。报告中的锁文件身份保留测试当时状态，锁文件恢复后归档只读，不复用为新的工程输入身份。

本轮只验证定向检测与原生报告交互，未执行真实AGC提审、现场人工合规核验、个人IDE新包安装或设备复验。既有设备、独立评测和整体交付缺口保持原结论。

## 2026-11-10 记忆、规则、模型与对话优化

工程记忆增加来源、问题/显式文件匹配与分层预算；历史报告按任务去重、区分发现和报告频次，源码变化停止采用。普通对话与 Agent 共用系统开发约定，参考记忆保持数据语义。记忆页分区重构，模型采用统一提供商下拉与滚动表单，保存及连接测试回调绑定模态状态；对话为右侧浅蓝圆角输入与无底色回答，身份/步骤/缺口折叠，词内下划线保持原文。

| 验证项 | 结果与边界 |
| --- | --- |
| 当前 ZIP | `05f2174631642e5ccc6e17a8884fa49755e09b27cd0635dec236bdf995ae344d`；DevEco26.0.0.821 / build261.23567.138.36.2600821 |
| 源码与回归 | `pnpm check`、`pnpm test:all`通过，24入口；记忆17/17、候选10/10、Runtime24/24、CLI15/15、提供商6/6；流式19项通过、1项真实DeepSeek跳过 |
| 原生与构建 | `validateConversation validateNativeComponents validateModelMigration validateBridgeConfig pluginZip`通过；260/460/920与100/125/150%双主题源码布局，配置事务和兼容保留 |
| EN/ZH宿主 | `host-tools.mjs --live-host --appgallery --ui-refinement`各一轮PASS，取消/保存/滚轮/单次modal probe及普通对话实际上下文通过，两轮ERROR/SEVERE/FATAL均0 |
| 宿主流式 | `host-stream.mjs --live-host`刷新、结果替换、审批、取消4/4；四张当前组件树截图成功保存，ERROR/SEVERE/FATAL为0。方法为合成Agent任务，不证明真实远端模型 |
| 证据 | 工作区 `../memory-refinement-validation-20261110/`，63份文件及其哈希、当前ZIP身份单独登记；旧截图不重绑此包 |

验证工程既有候选缓存返回EVOLUTION_CORRUPT，原件保留且停止采用；专项回归验证新候选流程。匹配为本地词项与文件身份，不能宣称语义召回或模型准确率提升。任意远端服务商、Anthropic、表单密钥、图片及可配置最大输出token未开放；个人安装、API20设备、真实远端模型与Previewer最终渲染未验。既有官方验收和整体交付缺口不由本次开发回归解除。

## 2026-11-10 对话与 UI 收敛复验

最终三件套：IDE ZIP `16723cf3dd506a0af82a1660daf4f504483b3ae6787da16d75954d11c5a89bbe`、Debug HAR `edbab10a83b446fe622d380baf84a6c1b7857ac4d85eb204cf743bfb337db94f`、CLI `84748155d2755cec416d5df079103547d63a811f49b93e9b9183062b4bc50ebd`。

| 验证项 | 结果与边界 |
| --- | --- |
| 对话前置校验 | 未选择模型时不创建 `QualityTask`，任务台账不增长；草稿保留，错误只出现一次，并提供“选择模型”直达设置·模型页 |
| Agent 页面结构 | 通用标题、状态摘要、“结果/阅读/证据”页签和通用操作条对 Agent 隐藏；系统错误不再作为助手回答 |
| 流式与布局 | 用户气泡按内容收缩，结果内容自然结束，流式跟随、回到最新、截断提示和过程/上下文折叠通过原生组件检查 |
| 线程与 artifacts | IDE 请求改用 `ide-turn-*` 独立临时线程，并纳入 ephemeral 回收；避免共享 `ide` 线程 artifacts 达 128 份后阻断对话 |
| 宿主功能 | 最终包 `host-tools --live-host --appgallery --ui-refinement` PASS：无模型前置校验、真实 ACK、历史、设置/工具、审核和对话上下文通过 |
| 流式与协议 | `host-stream --live-host` 4/4 PASS；Bridge 2.1 拒绝 2.0 客户端 PASS |
| 个人 DevEco | 最终 ZIP 安装后 JAR `0a66c8cd…` 与 ZIP 内一致；DevEco 26.0.0.821 日志确认 `Loaded custom plugins: QualLens ArkUI Quality (0.1.0)`；无模型错误只出现一次、选择模型直达设置·模型、返回后草稿保留、状态栏只显示 `QualLens Core 就绪` 均通过 Computer Use 实测 |
| 布局矩阵 | 当前最终包 EN/ZH 各 405/405 通过；260px/150% 设置·记忆页学习摘要裁切已修复 |
| 工程门禁 | `pnpm check`、最终 `node scripts/test-all.mjs` 24/24、Kotlin/验证 Java 编译、Debug Kit HAR 构建、`git diff --check` 通过 |

本轮不改变以下外部缺口：非实现作者独立复核、真实开发曝光、API20 运行、可归因功耗、FD 申请栈、服务卡片真机内容渲染、Windows、DevEco 262+ 和 2 小时 soak。中文 260px presentation 已在当前包通过；物理输入、读屏和量化对比度仍需补证。

## 2026-11-14 0.2.0 P7/P8 实现状态

本段只记录当前实现与开发回归，不替代官方独立验收。

| 项目 | 结果与边界 |
| --- | --- |
| 三件套 | P8 当前构建与 dist 一致：插件 ZIP `954e5e455f1f9c99f25a15f18124849bd6440fbe0a8148be2c2a48ad41241482`、Debug HAR `14a6b7772b96653421039df73a62466e2bacd1ef3b47678aca16ff26417330ff`、CLI `264a6e90825b3d5d7141e91c2355ae60179593d432278da9ead007dce734fa25`；`package:dist` 已通过 |
| 门禁 | `pnpm check` 通过；`pnpm test:all` 36/36；`pnpm test:dsh` 31/31；`pnpm test:ide compileKotlin` 通过 |
| 新增能力 | 扫描新增 `concurrency`（Worker/TaskPool/@Concurrent）与 `api-deprecation`（按已安装 SDK 的 `@deprecated` 声明匹配）维度；治理新增 `govern release-config`（ArkGuard）、`govern multidevice`（断点/避让区/方向/deviceTypes）与 `govern app-config`（app/module 配置与资源引用）；`govern lifecycle` 新增 RDB ResultSet close 配对 |
| 宿主证据 | host-tools EN/ZH、host-stream 4/4、presentation EN/ZH 各 405 组合通过；`host-acceptance.json` 六项均为 `current-package-rerun`。package 绑定 P8 插件 `954e…`、HAR `14a6…`、CLI `264a…`，与 dist 三件套一致；`check-evidence` 为 host verified、live verified |
| 未改变的外部缺口 | API20 运行、Windows 实机、DevEco 262+、2 小时 IDE soak、读屏/物理 IME/量化对比度、可归因功耗、FD 申请栈、服务卡片真机渲染、非实现作者独立复核 |


## 2026-11-15 0.2.0 P9 开发状态

本段记录 P9 源码、发行构建与宿主复验。

| 项目 | 结果与边界 |
| --- | --- |
| 新增治理 | `govern migration`（V1→V2 清单）、`govern architecture`（分层/跨层/导入环）、`govern web-security`（ArkWeb 明文/混合内容/JSBridge/调试开关） |
| 新增 CLI | `quallens test run`：固定 `hvigorw test`/`onDeviceTest`，解析 `test_result.txt` 与 `coverageReport.json`，生成 `quallens.tests/1` 报告；执行需 `--apply` 与真实 TTY |
| 门禁 | `pnpm check` 通过；`pnpm test:all` 37/37；`pnpm test:dsh` 31/31；`pnpm test:ide compileKotlin` 通过 |
| 实跑 | `govern migration` 2 项发现、`govern architecture` 1 项 `ARCH-APP-STORAGE`、`govern web-security` 0 项发现；均 completed |
| 发行状态 | P9 三件套：插件 `0a67befcd2cc1bd99376ae7a95edd37ac1915c514819516c8eefe02d7c5bdbe2`、HAR `6b2ac72f0c17fedb1b105cceeb0cdb32a9364200ae7135775cd1f0de67cd3cc9`、CLI `d95013db3aab715168e1562fa6b4d0341ff628f6d52f4ecac850e3fbc1c9b7a0`；DSH TGZ `77211cef3979c205ec0e73670fb9eb06ea4eccc5028e8cd1e1638b68b2e4f32d`。`host-acceptance.json` 六项为 `current-package-rerun`，`check-evidence` 为 host verified、live verified |
| 未覆盖 | `test run` 未在真实设备上执行 Instrument Test；V1→V2 迁移、架构分层与 Web 安全均为静态清单/候选，不证明迁移完成、运行时行为或漏洞可利用性 |

## 2026-11-15 设备侧 test run 复验

API26 真机（型号 HBN-AL80）通过官方调试签名完成 `entry` Instrument Test。命令为 `quallens test run --project packages/QualLensDebugKit --module entry --type instrument --coverage false --apply`，经过真实 TTY 审批。三个用例包括算术基线和 Debug Kit 公共 `wildcardMatch` 的正、反例；最终退出码 0、通过 3、失败 0。临时把基线断言改错后退出码 1、通过 2、失败 1，能够定位失败用例；恢复原断言后再次 3/3 通过。

本次补齐官方 `class=/test=/result=` 结果格式及总数核验，失败任务保留原因并拒绝旧报告，CLI 直接展示用例计数和报告路径。精简证据位于 `packages/QualLensDebugKit/validation/evidence/device-test-run.json`。签名配置仅用于本机验收，完成后恢复原工程配置；凭据和设备序列号不进入提交。

开启覆盖率时三个用例也曾通过，但官方 Hvigor 报 `00507008`，生成的初始化覆盖率 JSON 存在多余尾部，未产出可消费的覆盖率报告。清理与完整重建仍未解决；覆盖率保持未验收。该结果不表示 Debug Kit 所有业务、API20 或完整设备矩阵已经通过。

本次收口后的发行物身份：quallens-deveco-plugin-0.2.0.zip `02f5953ae8ee171adcadf8f54f2e0e5f12f45b83f8ccc81dcd5eff3be1b15237`、quallens-debug-kit-0.2.0.har `74fb1ab4557d963791b37d1522bd34c426bf16f13706140b6bdc1a76715a6446`、quallens-cli-0.2.0.tgz `3624284e3abb1236c463d2d68187c21a80426aa45343bab4049d92f2dc9dd7ab`。EN/ZH 宿主功能、各405组布局、流式4项与协议检查通过；全量开发回归37入口、test-run专项7项通过。

## 2026-11-15 P0 当前出口与真实工程观察

能力矩阵新增15项能力、四层状态、产品源码/产物/证据hash与显式缺口；`acceptance:check`验证当前矩阵，`acceptance:gate`在独立材料缺失时退出2。旧自建冻结原文不改写，旧v1/零例复核不升级；v2人工记录必须全案例一一匹配并通过现有冻结评测器重算。

真实工程先行观察：hmCommunityApp/Application 267份源码/223项发现/completed；JinYeYue 139份/80项/incomplete（本地Native类型依赖未纳入）；travelogueApp 297份/27项/completed。三个工程均无解析错误，源码/配置hash在结束后复核一致；没有构建、安装或改写用户工程。发现未经人工真值确认，不能换算精确率或漏检率。

实际开发回归：`pnpm check`通过；`pnpm test:all`38入口通过，TAP492项中485通过、7条件跳过、0失败。新验收逻辑的定向回归另外复跑，详见[开发回归记录](docs/acceptance/development-regression.json)。已有宿主证据只核验身份，不代表本轮重新执行宿主/真机/远端模型；协议测试的正式证据更新已恢复。

用户未提供真实故障日志，非作者人工真值与签署未取得，独立真实工程准确率和P0总出口保持未通过。先行观察不能追认成预先冻结的独立计分；后续优化清单按用户要求等待两个P0出口均通过后再列出。

## 本轮 P1 专项验收通过

六项P1完成：Web/新增规则准确性、回归与正式证据隔离、设备业务测试、DSH客户端类型检查、長时/性能分解、报告/趋势/门禁一致性。实际出口与文件hash见[P1验收报告](docs/acceptance/P1.md)和[P1.json](docs/acceptance/P1.json)。

39个开发回归入口，503项通过/7条件跳过/0失败；最终定向P1 13项、DSH31项、test-run11项及原生并发报告/Swing检查通过。API26仪器24/24、公共UI19/19；最终包EN/ZH功能与各405布局、流式4项、真实Bridge协议拒绝验证通过。当前host严格证据检查退出0；真实模型旧记录未升级为当前包通过。

同一隔离DevEco实际7,200,270ms、23轮完整负载、135资源采样，峰值RSS3387MiB、线程123–133；正常退出，9个记录子进程自然退出，remaining=0。签名配置、临时模型/曝光状态及验证引起的示例/依赖锁副作用已恢复；普通回归未覆盖旧正式证据。失败旧轮次不计入最终出口。

P0独立真实工程准确率仍缺人工真值、签署及真实故障日志，没有改为通过。API20、功耗/FD、物理IME/读屏和DSH内嵌浏览器等独立边界保留。
