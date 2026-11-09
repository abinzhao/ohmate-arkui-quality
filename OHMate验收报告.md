# OHMate验收报告

评估日期：2026-11-04（自建冻结集、DeepSeek 逐例复核、模拟器开关中心验证）· 产品版本：0.1.0。本报告区分开发验证与正式验收，需求口径见 [产品设计](OHMate产品设计.md)。**自建冻结集已通过双80%/双90%门禁；整体交付仍受 API20 运行证据、外部人工独立复核与 release 门禁限制，不宣称官方整体验收通过。**

> 2026-11-07 产品收敛：移除 Anthropic 模型 Provider、Skill 配置、MCP 客户端/服务与扩展市场。本报告中标注 Skill/MCP/扩展/Anthropic 的历史条目仅记录当时验证，不代表当前发行仍包含这些能力；当前入口以 README 与产品设计为准。

## 已取得的验证

| 验证项 | 命令/证据 | 结果与边界 |
|---|---|---|
| 类型、依赖与仓库 | `pnpm check` | 通过；不代表宿主或设备功能通过 |
| 完整源码回归 | `node packages/OHMateDebugKit/validation/run.mjs <入口.mjs>`，覆盖矩阵中的30个无额外参数入口 | 全部退出0；265个Node测试通过、4个条件用例跳过，知识校验脚本通过。跳过项需额外实测条件；不包含独立评测 |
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
| 个人IDE安装与重启激活 | 2026-11-03 晚`pnpm install:ide`安装SHA-256为`a360…6052`的最终ZIP，随后重启DevEco Studio 26.0.0.821 | 新版插件激活：状态栏由“OHMate Core 就绪·失败”变为“就绪·已完成”，OHMate面板出现“深度诊断/质量治理/能力中心”新入口，工具选择器展开正常。旧插件已自动备份。历史条目：能力中心已移除，不代表当前发行 |
| 新版真机签名运行 | 经显式授权执行`devecocli signature generate --product default`；`devecocli build --modules debugkit entry --build-mode debug`（65任务，含SignHap）；`devecocli run --device "HUAWEI Pura 70 Pro+" --skip-build` | App installed successfully、EntryAbility start ability successfully、Smoke: PASS。验证后工程`build-profile.json5`恢复为签名前用户原状，签名材料仅存于`~/.ohos/config`；签名HAP的设备运行只覆盖API26，不代表API20 |
| 真机Rawheap链路 | 真机`hidumper --mem-jsheap <pid> --gc --raw`，经hiview取`hidumper-jsheap-*.rawheap`（17,211,571字节）；`heavy rawheap`转换→`heavy heap`单快照聚类 | 转换完成：标准heapsnapshot 15,540,564字节、138,195节点/606,794边；聚类报告堆总大小10.05MB。证明真机Rawheap采集与转换链路可用；单快照聚类不构成泄漏结论或持有链验收 |
| 真机功耗Trace链路 | 授权后自动执行触控场景（计数10次1→11、往返滑动），采集power/sched/freq/idle/workq及ace/graphic Trace；按pid=61710派生应用Trace并运行`govern power` | 管线跑通：PID与boot时钟锚点绑定成功，输出5项POWER-ACTIVITY-REVIEW静态发现、100个计数点；结果状态为incomplete。缺失：具名仪器/系统能耗读数、bundle级功耗系统事件（hisysevent历史查询为空）、跨线程派生后完整应用帧仅1帧。CPU占用、事件次数不换算电量，**真机能耗仍未验收** |
| 隔离DevEco工具走查 | `pnpm test:ide validationHostTools`，`pnpm test:host --live-host` | 通过：页间跳转立即废弃读取；三轮设置/工具/依赖/分析器状态与真实Bridge终态；真实Skill目录/正文/绑定选择（已下线能力，历史验证不代表当前发行）；真实工程治理、可读报告与技术详情；历史搜索/清除保留原任务。前两次失败均由`.ohmate/agent/threads`达到100上限返回`THREAD_LIMIT`，清理本次自产线程后复验通过 |
| 实际宿主布局矩阵 | `pnpm test:ide validationHostPresentation`，`pnpm test:host --live-host --presentation` | 17个页面/状态 × 260/460/920px × 100/125/150%字号 × 深色/浅色/高对比3套主题，共459组合通过并生成459张截图。宿主安装8套主题（Darcula、IntelliJ、IntelliJ Light、Light、Light with Light Header、Dark、High Contrast、macOS Light），其中3套进入矩阵。覆盖首页、6个设置Tab、3个工具分组、知识、扩展、候选、文档、结果/技术详情和历史；使用宿主动作/组件绘制，不等同物理输入或读屏 |
| 组件文档示例编译 | 2026-11-04 `node packages/OHMateDebugKit/validation/run.mjs docs.mjs --live-build` | 5/5通过；28个安全示例在唯一验证工程真实编译通过、0失败、2项unsupported，编译退出码0；为debug构建，不代表release或用户工程 |
| 故障规则库 | 2026-11-04 `node packages/OHMateDebugKit/validation/run.mjs rules.mjs` | 13/13通过；当次构建内置库为117条（74条直接机制、35条静态风险、8条人工定位）；当前源码已增至126条（54直接机制、29信号分类、35静态风险、8人工定位，见“下一迭代补齐验证”）；开发回归，不构成独立准确率 |
| 自建冻结评测 | 2026-11-04 `pnpm run test acceptance/acceptance.mjs --freeze`，`--audit-only`复算 | 三份独立名单全部`eligible`；ArkUI发现27/27、精确率90%，Crash Top1 14/14，Harmony API26发现13/13、定位13/13；`gates.double80=true`、`gates.double90=true`、`status=passed`；DeepSeek逐例复核，知识hash 5537条；真值来自源标记，冻结后未改写 |
| Crash复现报告与默认模型 | `--ai-smoke`；`crash.analyze`输出 | AI状态`completed`、Top1来自模型；报告固定输出环境/构建/会话/触发路径/预期/实际/证据/下一步八字段；存在DeepSeek凭据时默认`deepseek-flash`，无凭据回退规则首选 |
| 组件文档站点 | 2026-11-04 `node packages/OHMateDebugKit/validation/run.mjs docs.mjs --live-build` | 6/6通过；公共组件示例覆盖100%，28个安全示例真实编译0失败、2个非公共项unsupported；同时产出`components.html/md/json`与多页静态站`site/`（首页、页面、搜索索引） |
| 设备开关中心 | 2026-11-04 `device-switch.mjs --live-device --skip-crash`；`device-crash.mjs --live-device` | 17项通过：环境local/offline、Mock成功/空/错误/超时、stale、`next-launch`待生效与重启生效、日志暂停/恢复/导出、性能图、请求抓包与HAR、问题包导出与导入选择器、恢复默认；独立干净安装后触发一次崩溃并导出关联会话（1项）。共17张截图与`device-switch.json`/`device-crash.json`留档 |
| Agent宿主接入 | 2026-11-05 `pnpm run test agent-integrations.mjs`；Trae实际`init --apply`；`trae-cli plugin validate/install/validate ohmate`；`trae-cli exec` | 6/6通过；声明式生成Codex、Claude Code、OpenCode、Trae、Qoder与通用导出；Trae同时生成IDE格式（`.trae/skills`、`.trae/plugin.json`、`.trae/rules`、`.trae/mcp.json`）与Trae CLI格式（`skills/`、`.codex-plugin/plugin.json`、`.mcp.json`）；Trae CLI 安装后识别8个Skill与1个MCP Server（Skill/MCP 已下线，历史验证不代表当前发行），`exec` 实际调用`toolchain.doctor`与`project.context`成功（Node v22.22.0、DevEco CLI 1.3.5、工程识别为`OHMateDebugKit`）；Trae IDE导入仍待人工确认 |
| Quick Fix预览 | `pnpm run test repair.mjs`、`scan`输出 | 对`ARKUI-STATE-SELF-ASSIGN`与`ARKUI-IMAGE-DECODE-SIZE`返回`fixPlan`/`safe-local`预览，不写源码；沿用“预览+人工处置”边界 |
| CLI TGZ 全局安装 | `npm install --global --prefix /tmp/ohmate-cli ./dist/ohmate-0.1.0/ohmate-cli-0.1.0.tgz` | `ohmate --version`返回0.1.0；`scan`真实示例返回3条发现（含`ARKUI-IMAGE-DECODE-SIZE`修复预览）；`analyze --kind crash`返回Top1 `JS-UNDEFINED-READ`与八字段复现报告，环境/构建缺失如实标注 |
| Trae 接入 | `ohmate init --plugin --agent trae --project … --path … --apply`（PTY逐次批准）；`trae-cli plugin install`；`trae-cli exec -s read-only` | 生成IDE与Trae CLI双格式插件目录；Trae CLI `validate`显示8 skills、MCP server config，`install`后`validate ohmate`列出8个Skill与1个MCP Server；`exec` 调用`/ohmate:ohmate-toolchain-doctor`实际执行`toolchain.doctor`和`project.context`，Node v22.22.0与DevEco CLI 1.3.5可用、工程路径识别成功。Trae IDE宿主导入仍待人工确认，`loaded=false`如实返回。Skill/MCP 已下线，历史验证不代表当前发行 |
| IDE 新包安装与激活 | `pnpm install:ide`安装SHA-256为`3be16af5…`的ZIP；重启DevEco并打开`OHMateDebugKit`工程 | DevEco 23:37启动日志`Loaded custom plugins: OHMate ArkUI Quality (0.1.0)`，工程打开且有OHMate Bridge Node进程；屏幕处于锁定状态，无法取得新版视觉截图，459组布局矩阵证据仍绑定旧ZIP，新版全页面走查标记未验证 |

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
| 当前页面集布局矩阵补验 | `HostPresentationCheck`（发行包 `27acca99…`） | 英文 378/378、中文 378/378 通过；14 页面 × 27 组合；设置页 4 Tab × 27 × 2 语言；修复 260px/150% 的设置行右侧控件挤压、规则卡片标题挤压与换行文本二次布局。459 为移除前 17 页面口径，不再对应当前包。中英文矩阵各 378 张截图保存在 `../OHMate-真机补证-20261107/layout-final-en|zh/` |

2026-11-08 历史发行文件（由 `pnpm build:dist` 重建，覆盖上一版 `b96d1470…`/`fc5998d2…`；五件套哈希仅用于旧包追溯）：插件 ZIP `a8f15f4d…`、Debug HAR `539b1e32…`、接入 ZIP `80afbd43…`、CLI TGZ `042cc57a…`、Agent ZIP `f50a65e5…`（完整哈希见 `dist/ohmate-0.1.0/SHA256SUMS`）。`host-acceptance.json` 已绑定当前 ZIP/HAR；`pnpm test:host --live-host --presentation`（EN 378/378）、`OHMATE_HOST_LOCALE=zh pnpm test:host --live-host --presentation`（ZH 378/378，首次因隔离宿主未激活失败、重试通过）、`pnpm test:host-stream --live-host`（4 场景）、`node packages/OHMateDebugKit/validation/protocol-2.0.mjs`（1/1）与 `pnpm check:evidence:strict`（退出 0）均已重跑通过。上一版 `b96d1470…`/`fc5998d2…` 的宿主与布局证据自此为历史证据，不适用于当前发行。

## 2026-11-08 纵深补齐验证

| 项目 | 命令/证据 | 结果与边界 |
|---|---|---|
| CLI Quick Fix | `fix preview`、`fix apply --apply`、`fix revert --apply`（PTY 批准） | PASS：预览返回 `ARKUI-STATE-SELF-ASSIGN` fixPlan；apply 校验 contentHash/expectedText、写入并生成 `.ohmate/fix-backups` 备份；revert 校验应用后哈希并恢复原字节、删除备份；无 `--apply` 返回 `requiresApproval`，非 TTY `--apply` 返回 `APPROVAL_TTY_REQUIRED` 且文件未变 |
| CLI 工程接入 | 临时工程副本上 `init`、`init --apply`、`init --action remove --apply`（PTY 批准） | PASS：预览返回 planHash 与文件变更；apply 写入 `hvigorfile.ts` 管理块、`.ohmate/hvigor-plugin.cjs` 与 `integration.json`；remove 恢复 `hvigorfile.ts` 并删除管理文件 |
| 接入体积/包版本修复 | `integration-files.ts`、`integration.ts` | 单文件接入上限由 1MiB 提升至 2MiB（随附 Hvigor 插件 1,152,638B）；包清单 schemaVersion 与报告 SCHEMA_VERSION 解耦，修复 `PACKAGE_HASH` 误拒 |
| Debug Kit Mock 编辑 | `Network.upsertMock/removeMock` + 面板表单 | 编译通过；支持新增/覆盖/删除，同 interfaceId+scenario 覆盖，正文≤64KiB、延迟0–10000ms；`panel.mjs` 3/3、`configuration.mjs` 5/5 |
| Debug Kit 网络条件 | `Network.setCondition/currentCondition` | 支持 normal/slow/offline；只影响已注册适配器，不修改系统网络 |
| Debug Kit 状态时间旅行 | `StateRegistry.travel/history` + 面板回放 | 每个状态保留最多50条历史；宿主注册 `apply` 后可回放，执行前确认；未注册时保持只读并明确提示 |
| A-11 真机开关中心 | `device-switch.mjs --live-device --device 33Z0224613063159 --hap …signed.hap --skip-crash` | 16 步全部 passed：启动、Mock 成功/空/错误/超时/stale、环境切换、`next-launch` 待生效与重启生效、日志暂停/恢复/导出、性能图、请求抓包/HAR、问题包导出/导入；证据在 `../OHMate-真机补证-20261108/switch/`，HAP SHA-256 `71f0941e…` |
| A-11 restart 队列 | 真机 UI：`demo.restartLimit` 改为 9 → 显示“有效/待生效值：9” → 首页“重建调试运行时” → 显示 `demo.restartLimit = 9 · 用户覆盖` | PASS；证据 `../OHMate-真机补证-20261108/restart/`（HAP `bf5fe52b…`）。边界：应用内重建调试运行时，不是系统 UIAbility 重建；`next-launch` 由上一行独立覆盖 |
| 真机环境 | HUAWEI Pura 70 Pro+（HBN-AL80） | API 26，HarmonyOS 7.0.0.111(SP10C00E111R5P2) |
| 功耗探测 | `/system/lib64` 权限、`/sys/class/power_supply` | 零售机权限受限，无 bundle 级功耗读数；**真机功耗仍未验收** |
| FdTrack 探测 | `/system/lib64/libfdtrack.so`、`/system/lib/libfdtrack.so` | 目标文件不存在且 `/system/lib64` 不可读；`deep fd` 继续只记录计数，**申请栈未验收** |
| 验证工程质量门禁 | 临时开启 `ohmate.config.json5` 的 `qualityChecks.enabled=true`，执行 `devecocli build --modules entry --build-mode debug` | 真实执行 `:ohmateScan`：生成 96 条风险与 `.ohmate/reports/scan.{json,sarif,junit.xml,md}`；门禁按设计以 `QUALITY: completed，96 条风险` 阻断构建。Demo 默认恢复 `false` 以保持验证构建可用；A-12 的能力已验证，配置选择已记录 |
| 外部独立复核 | `acceptance.mjs --self-review` | 仍为 `independent=false`、`officialEligible=false`；**需第三方执行，未完成** |

三队列覆盖口径：`hot` 由环境/开关即时生效验证；`restart` 由真机“重建调试运行时”验证（同进程重新初始化，不是系统 UIAbility 重建）；`next-launch` 由进程重启验证；模型层三队列语义由 `configuration.mjs` 5/5 覆盖。不得把应用内重建写成系统 Ability 重建通过。

2026-11-05 最终插件ZIP的SHA-256为`3b99f5c7a0ab363b4ba529707b9d3e9ea8c1c292e631b05cbf8de0ae81190e6c`，CLI TGZ为`e2d0829a48a54ca722e0636683d288ae1632658ba75be2d690b0e5ecc7694882`，Debug HAR为`67bd2b6e72299a5e4c34822458120706f4fbcadeb0fae7fb830610fc507e2881`。新产物已重跑`pnpm test distribution.mjs`（5/5通过），并在隔离DevEco重跑`pnpm test:host --live-host`（PASS，含两轮组件文档预览），`host-acceptance.json`已重新绑定当前ZIP/HAR哈希。动态事件由测试构造，验证身份、状态与真实文件入口，不计作真机持有证据。

## 下一迭代补齐验证

> 本节对应 `../OHMate-五项评审-20261107/NEXT-ITERATION-PROMPT.md` 的 T1–T9。所有宿主与布局证据绑定本节列出的发行包；旧包证据不在此复用。

| 任务 | 命令/证据 | 结果与边界 |
|---|---|---|
| T1 Crash AI 隐私门禁 | `pnpm run test repair.mjs`（30/30）；`OhmateProjectService.kt` 仅在 `aiAssist=true` 且 endpoint 非空时附 provider，否则写 `modelPolicy=none`；`repair.mjs` 用假 `DEEPSEEK_API_KEY` 断言 `fetch` 调用为 0、`ai.status=not-configured`、`top1Source=rule` | 通过；模型开启路径仍以显式 provider 完成复核（1 次调用） |
| T2 Crash 受控副本与构建身份 | `repair.mjs` 受控副本用例（原件删除后仍分析、副本篡改拒绝）；构建身份 manifest 用例（无清单时 `unverified`、非法清单不生成映射）；`pnpm test:ide validateNativeComponents validateBridgeConfig` | 全部通过；IDE 导入写入 `.ohmate/imports/<contentHash>/` 并记录 identity.json；报告不含原件绝对路径 |
| T3 Skill/MCP 下线收敛 | `pnpm run test config.mjs`（10/10）；旧三字段迁移到 `retiredFields`；`skills.*`/`mcp.*`/`extensions.*`/`market.*`/`capabilities.list` 均拒绝；旧 `taskType=mcp` 归档只读展示“历史外部工具”；死代码与空目录已删除；`pnpm check` | 通过；设置页首次进入显示下线提示；旧版本回退可恢复原值 |
| T4 布局矩阵与双语 | `pnpm test:host --live-host --presentation`（EN 与 ZH 各 378/378） | 通过；修复 260px/150% 下设置行右侧控件挤压、规则卡片标题挤压、换行文本二次布局；新增换行高度、选中 Tab 完整可见、中文宿主未翻译文案断言；截图在 `../OHMate-真机补证-20261107/layout-final-en|zh/` |
| T5 HostToolsCheck | `pnpm test:host --live-host` 连续通过（含最终包中英文两轮 presentation 前的工具走查）；失败时写 `visibility.txt` 与 `result.txt` | 通过；未用延长超时掩盖 |
| T6 完整构建与证据重绑 | `pnpm build:dist`；`pnpm test:host --live-host --presentation`（EN/ZH 各 378/378）；`pnpm test:host-stream --live-host`；`pnpm run test protocol-2.0.mjs`；`pnpm test distribution.mjs`（5/5）；`pnpm check:evidence:strict`（退出 0）；替换个人 DevEco 插件目录并重启 | 历史五件套 SHA-256 见旧发行目录；当前三件套为插件 ZIP `78f9ba06…`、Debug HAR `f9ddf9a6…`、CLI TGZ `e0f45ff1…`，完整值以新的 `SHA256SUMS` 为准；`host-acceptance.json` 已重绑到当前三件套并扩展 CLI 哈希校验；2026-11-09 重跑 `host-stream` 4/4、`protocol-2.0` 通过、`host-tools` 功能步骤通过，但 `presentation` 在 `dark-1.0-260/settings-0` 失败（`ohmate.settings-general-scope-file` bounds=-2x-4），`presentation-matrix` 保持 `unverified`，严格门禁退出 2；历史 `host-acceptance.json` 曾绑定 `27acca99…`/`1f23cc6f…` 与 presentation-en/zh；2026-11-08 00:42 个人 DevEco 加载新 JAR `66729e35…`（日志 `Loaded custom plugins`），但 macOS 锁屏导致工作区截图不可得；旧截图仅对应旧 ZIP |
| T7 API26 真机补证 | 真机 HUAWEI Pura 70 Pro+（HBN-AL80，API26，HarmonyOS 7.0.0.111）连接后执行：开关中心 17/17、问题包导出→导入“已校验：只读回放”、Heap 同场景双快照（12.18→12.35 MB）、Freeze（`THREAD_BLOCK_6S`，栈含 `blockMainThread`）、FD 同进程 93→93、签名 release HAP 启动与计数路径 | **通过（API26）**；证据在 `../OHMate-真机补证-20261107/`；Debug HAP `dabff970…`、Release HAP `4029fed5…`；历史 `../OHMate-真机补证-20261103/` 不用于本轮 |
| T8 官方验收材料 | `../OHMate-五项评审-20261107/official-baseline-mapping.md`、`release/`（PRIVACY、DATA-PROCESSING、THIRD-PARTY、sbom.json、MODEL-LICENSE、RELEASE-NOTES）、`independent-evaluation/` | 材料可审阅；`independent=false`、`officialEligible=false` 保持不变；无“官方验收通过”表述 |
| T9 P2 能力增量 | `pnpm run test cli.mjs`（含 `ci` 与 `report trend`）；`pnpm run test quickfix.mjs`（3/3）；`scripts/ci-gate.mjs`；真机测速见 `../OHMate-真机补证-20261107/speed/` | CI 质量门禁、趋势报告、Quick Fix 增量通过；真机冷启动 130/130/124ms，页面切换 37 帧 0 超预算，列表滚动 19 帧 0 超预算；服务卡片真机复现白屏；改为 V1 `@Component` 后重新添加，预览与桌面仍白屏，确认系统卡片渲染器缺陷，内容渲染未通过 |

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
| macOS拼音输入 | 新版插件重启激活后，由人工在OHMate输入框物理键盘输入`nihao`+空格，确认“你好”正常上屏；草稿已清空、未发送 | 新版实例拼音提交通过（人工实测）；合成事件无法触发系统IME，不覆盖全部候选词/异常组合场景 |
| 旁白/读屏 | 新版插件下人工开启macOS旁白（Cmd+F5），依次走查首页按钮区、底部输入框、设置页：按钮名称与状态播报完整，焦点顺序与视觉一致；完成后关闭旁白 | 新版实例旁白基础走查通过（人工实测）；未做量化对比度与全页面穷举，不能代表HarmonyOS设备端无障碍 |

签名材料仅存在于本机`~/.ohos/config`，工程配置验证后恢复原状；不借用其他应用现场代替验证HAP。最低API20设备、具名能耗测量与系统功耗事件仍是独立前提。

## 2026-11-07 API26 真机补证明细

> 证据根目录 `../OHMate-真机补证-20261107/`。设备与 HAP 身份：HUAWEI Pura 70 Pro+（HBN-AL80），API26，HarmonyOS 7.0.0.111(SP10C00E111R5P2)；Debug HAP `dabff970a39bcd90bcf480a840453fc4d5707484623a3516341dac4b59175425`；Release HAP `4029fed5ffde42e7296533d2ac52893b7709932edfa51f171891afb5bd3473ac`。

| 项目 | 命令/证据 | 结果与边界 |
|---|---|---|
| 开关中心 17 项 | `node packages/OHMateDebugKit/validation/device-switch.mjs --live-device --skip-crash --output ../OHMate-真机补证-20261107/switch --hap <debug HAP> --device 33Z0224613063159` | 17/17 通过；JSON 记录设备/HAP/每步结果，14 张截图；环境、Mock、stale、next-launch 重启、日志、性能、抓包/HAR、问题包导入导出、恢复默认均实际操作 |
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

正式入口已支持三份独立名单、覆盖协议hash、API/场景最少样本数、跨集来源排重及两个独立门禁。扫描/Crash从运行原件提取；异构Harmony报告需独立盲审提取、原件hash及JSON Pointer。本轮已提供可执行的自建冻结管线`packages/OHMateDebugKit/validation/acceptance/`：`cases.mjs`生成ArkUI/Crash/Harmony输入与源标记真值，`acceptance.mjs`执行扫描、崩溃分析、DeepSeek逐例复核、冻结与审计，产物位于`dataset/suite.json`、`outcomes.json`、`report.json`、`report.md`、`audit.json`。`--audit-only`复算显示三份名单全部`eligible`、`overlaps=[]`，双80/双90门禁通过。剩余的是官方口径所要求的非实现作者人工复核、API20运行样本和真实开发曝光核对；模型复核不能替代人工复核。

（历史记录）2026-11-03 依据用户指定来源增补作者自建候选包`../OHMate-独立评测候选集-20261103/`（6例：2扫描、2 JS Crash、2 AppFreeze分层），来源为bpta-scenario-stability-app-freeze、bpta-stability-jscrash-fault-mode和arkts-animation-usage-guide官方正文，逐字提取并附URL/时间/正文hash。经`auditDataset`对最终知识包与开发曝光账本审计，6例全部不合格（未冻结、作者自建、无独立复核人、真值缺失），且全部命中`KNOWLEDGE_OR_DEVELOPMENT_OVERLAP`——同源URL已在知识包内。结论：**从已收录官方文档自生成的案例无法通过现行来源排重门禁**；可计分数据只能来自冻结时显式知识排除的登记来源，或知识包未收录的外部业务/独立项目，并经非作者盲审。Samples站点原件需逐仓固化commit与SHA，本轮未取得。候选包不计入任何指标分母。

## 尚未验证

最低API20真机仍缺（本次真机为API26，按用户授权本轮可标注缺失）；外部非实现作者人工复核未取得，当前DeepSeek复核和开发者自审不等同人工独立复核；具名仪器/系统能耗读数已尝试 BatteryService、XpowerManager 与 HiProfiler `xpower-plugin`，但设备充电/满电、数据库为空、shell 身份无法加载插件，真机能耗未验收；Rawheap已完成同场景双快照、增长比较与最短强引用链，未下泄漏结论；Freeze已取得真实`THREAD_BLOCK_6S`日志与故障栈，FD清单匹配但缺FdTrack申请栈（零售机无 `libfdtrack`，参数写权限被拒）；输入法与旁白仅完成macOS新版实例的人工基础走查，HarmonyOS设备端无障碍与量化对比度未验；ReleaseGuard五层通过且独立`device-run.json`记录`deviceRun=true`，但ReleaseGuard自身behavior仍为静态产物核对（`deviceRun=false`）；宿主工具走查PASS，流式刷新、流式期间审批、取消停止增量、result校正、2.1拒绝旧客户端五项已由真实Workbench UI合成任务和真实Bridge子进程验证，DeepSeek live已通过真实调用并观察到用量，严格证据门禁在历史五件套上退出0；当前三件套需以新的发行身份重新绑定证据；其他操作系统安装仍需逐机补证；问题包已在设备上完成导出→hash校验→导入“已校验：只读回放”完整往返；个人DevEco已替换为当前发行 ZIP `27acca99…` 并由日志确认加载，因 macOS 锁屏未取得工作区截图。跨函数候选、资源事件导入与真实动态持有证明分开验收。完整实现与正式指标各有独立出口；任一必需出口未完成均不能标记整体完成。

### 剩余风险与下一步

| 项目 | 当前证据 | 仍未完成/下一步 | 边界 |
|---|---|---|---|
| 宿主 presentation 矩阵 | 2026-11-09 重跑 `host-stream` 4/4、`protocol-2.0` 通过、`host-tools` 功能步骤通过；presentation 在 `dark-1.0-260/settings-0` 失败：`ohmate.settings-general-scope-file` bounds=-2x-4 | 修复 260px 设置常规页布局/可见性后重跑 EN/ZH 矩阵；`presentation-matrix` 保持 `unverified`，`check:evidence:strict` 退出 2 | 不把旧 378/378 证据写成当前 UI 通过 |
| 可归因功耗 | 设备未连接且当前 PATH 无 `hdc`；历史 HiProfiler `xpower-plugin` 在 shell 身份下无法加载 | 连接 API26 设备，使用 DevEco/HiProfiler 采集同场景 bundle 级功耗与 Trace，或提供具名仪器读数 | 单次 CPU/事件数不能换算功耗 |
| FD 申请栈 | 历史 FD 清单可解析，但零售机无 `libfdtrack`，缺申请栈 | 使用工程版/可授权设备采集 FdTrack，或导入已有 FdTrack 日志并用 `deep fd` 分析 | FD 数量/清单不证明泄漏 |
| 服务卡片系统渲染 | `form_config.json` 已改为 `./ets/...`；模拟器卡面通过，真机系统渲染仍可能白屏 | 在 API26 真机按当前 fixture 复验；若仍白屏，保留系统 `formrendererservice` 证据 | 系统渲染缺陷不由应用侧修复 |
| 19 条官方旧链接 | `redirects.json` 已标记 `retired`，知识链接校验 unresolved=0 | 产品内暂不自动跳转；按标题检索或使用官方文档中心；如需可增加链接解析提示 | 不修改官方原文哈希，不伪造替代内容 |

服务卡片：`entry` 已声明 `type=form` 扩展并解析 `form_config.json`（默认 `2*4`、`supportDimensions` 扩展为 `2*2/2*4/4*4`、`updateEnabled=true`、`updateDuration=1`）。2026-11-04 在模拟器（OpenHarmony 7.0.0.105 / API26）复验：HAP 内含 `ets/widgets.abc`（4136B）、`ets/widget/component_collection.json` 与表单配置，安装后 `bm dump` 可见 form 扩展；添加卡片触发 `onAddForm`，三个尺寸分别收到 `dimension: 2/3/4`，预览出现 3 个尺寸档位，渲染器按 `525×525`、`1146×525`、`1146×1197` 分配布局，**尺寸适配的声明与布局分配通过**；`onAddForm` 返回真实数据后 `formJsInfo.formData.size=57`，**数据传递链路通过**；刷新定时器已注册（`AddFormTimer duration:1800000`），`onUpdateForm` 已补充实现并通过 `formProvider.updateForm` 回写，**30 分钟周期刷新本轮未观测**。但内容区在 V1/V2、动态/静态四种组合下均为纯白：渲染器输出 `FormFrontendDeclarative run page url = ets/widget/pages/WidgetCard` 后无绘制，且 formrendererservice 的 ArkCompiler 在 ArkUI 状态管理脚本初始化时报 `ReferenceError: NativeCustomSpan is not defined` 与 `ReferenceError: NativeGestureStyle is not defined`。2026-11-07 在 API26 真机复现同样白屏（`../OHMate-真机补证-20261107/form-card/card-home.jpeg`），确认不是模拟器独有；`WidgetCard.ets` 改为 V1 `@Component` 后重新添加卡片，预览与桌面仍为纯白（`cardfix-preview.jpeg`、`cardfix-home.jpeg`）；2026-11-08 重新构建/签名/安装当前 V1 源码（HAP `1ddf5a20…`）后，「更多卡片」预览与新增桌面实例仍为整块空白（`card-v1-preview-blank-20261108.jpeg`、`card-v1-new-instance-blank-20261108.jpeg`），长按图标菜单无「卡片」入口（`icon-menu-no-card-entry-20261108.jpeg`），`FormMgr` 记录 `formStatus RENDERED`，`hilog` 报 `MessageParcel: WriteRawData: data is null or size:0`。确认根因在系统卡片渲染器，V1 不是有效修复，**卡片内容渲染未通过**。元服务：`AppScope/app.json5` 未设置 `bundleType`，`installationFree=false`，`bm dump` 的 `bundleType` 为 0（普通 app），**免安装分发与上架限制本地不可验证**。

本轮（2026-11-07 采集，2026-11-08 补充）真机原始证据保存在仓库外`../OHMate-真机补证-20261107/`（开关中心截图与JSON、问题包、Heap 双快照与聚类、Freeze/FD 原件与分析、Release 设备启动、功耗与 FdTrack 接口探测、测速 Trace 与截图、服务卡片 V1 复验、EN/ZH 布局矩阵各378张）；历史证据`../OHMate-真机补证-20261103/`仅作历史参考，不绑定当前 HAP。工程签名配置在构建后恢复为签名前原状；工程内临时证据已清理。

## 2026-11-08 产品化收敛（本轮）

| 项 | 结果 | 验证 |
|---|---|---|
| 首页 | 工程上下文分两行；任务与最近报告整行可点击；最近报告最多三条、短标题与一行摘要、“查看全部” | `validateNativeComponents` 260/460/920、100/125/150% 字号与深浅色通过；`page-ohmate.home` 截图 |
| 检查代码 | “检查内容”改为只读说明卡，移除重复的“只检查当前文件”；问题详情操作区等宽分组，技术详情默认收起 | 同上；`page-check-form`、`page-check-detail` 截图 |
| 设置 | 合并为单一页面：常规/模型/工具/记忆/规则；移除“常用设置 + 完整设置”双入口与假更新/反馈入口 | `compileKotlin`、`compileValidationJava`、`validateNativeComponents` |
| 工程记忆 | 自动读取 `AGENTS.md`、`CLAUDE.md`、`GEMINI.md`、`OHMATE.md`、Copilot 指令、`.cursorrules` 与 `.trae/rules/*.md`，最多 8 份/单份 4 KiB/合计 8 KiB；工程经验最多 100 份、最近 40 份聚合；CLI `memory learnings` | `memory.mjs` 9/9、`config.mjs` 10/10、`evolution.mjs` 9/9、`bridge.mjs` 2/2、`agent-runtime.mjs` 23/23、`cli.mjs` 13/13 |
| 默认规则 | 扩充 API 兼容、State V2、性能与资源释放、安全隐私、可访问性与验证边界 | TypeScript 类型检查 |
| 文案与文档 | 移除设置占位/假状态，产品设计、技术方案、README、里程碑与 AGENTS 同步 | 代码审查与文档交叉核对 |

未验证：本轮未重新执行真实 DevEco 宿主全量走查；整行点击通过 `clickThrough` 代码路径与控件树检查，未做物理鼠标点击；工程经验对模型定位质量的实际收益未做独立评测；未重新构建发行 ZIP/HAR，也未重新绑定 `host-acceptance.json`，旧包身份证据不适用于本轮 UI。
