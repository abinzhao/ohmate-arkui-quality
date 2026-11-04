# OHMate验收报告

评估日期：2026-11-03（22:50–23:40 真机与人工补证）· 产品版本：0.1.0。本报告区分开发验证与正式验收，需求口径见 [产品设计](OHMate产品设计.md)。**当前未满足整体交付条件，不宣称双80%或HarmonyOS 6.0+双90%达标。**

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
| 最终发行构建 | `pnpm build:dist` | 通过；IDE ZIP、Debug HAR、接入ZIP、CLI TGZ和Agent ZIP均生成，保留同源校验清单 |
| 唯一工程消费构建 | 工程内`devecocli build --modules debugkit entry --build-mode debug` | 通过，65个任务；生成HAR和未签名HAP，官方依赖锁恢复原字节。仍有ArkTS异常处理、模块信息及无签名警告，不计作设备或release验收 |
| CLI/MCP真实入口 | 同上`deep.mjs --bundle` | 最终构建通过；实际Node Worker与stdio MCP返回同输入身份，缺符号保持不完整，额外自批参数被拒绝 |
| 治理分析与原件验证 | `pnpm run test governance.mjs --bundle --live-project` | 51/51通过，无跳过；含跨函数参数/返回值/别名、相对导入、重赋值与成员修改、递归上限、资源实例代际/时间/源码身份、原件导入和篡改拒绝；同时覆盖既有八项治理及CLI/MCP |
| Hvigor原始报告 | 同上`--live-project` | 读取唯一工程Hvigor2.0报告的126个耗时事件；没有配对当前归档，不作为该包构建通过证明 |
| 治理CLI/MCP入口 | 同上`governance.mjs --bundle` | 最终构建通过；目录、参数及真实工程输入身份在两个入口保持一致 |
| 唯一工程八项治理 | 同上`--live-project` | 每项读取63份工程输入，包体额外读取实际HAP；输出均低于1MiB。各项保留不完整状态，不等于质量或实测验收通过 |
| 原生表单与Bridge | `pnpm test:ide validateNativeComponents validateBridgeConfig` | 通过；工具归档重开/hash损坏拒绝/审批隔离；表单类型、草稿、来源、实际深度调用及各页布局（含能力中心） |
| 原生迁移、会话与资源 | `pnpm test:ide validateModelMigration validateSessionInteraction validateBundleResources` | 通过；真实XML迁移、终态/审批边界、内嵌资源与导出包身份 |
| 清理保护 | `pnpm run test repository.mjs` | 2/2通过；先复现`.idea/workspace.xml`被误删，再修正清理范围，保留原始配置字节及未提交正式文档 |
| 发行安装与搬移 | `pnpm run test distribution.mjs` | 5/5通过；npm本地离线安装、真实CLI检索、JAR单份资源、清理构建缓存后的安装与旧版备份、含空格路径搬移及Skill/MCP配置预览 |
| 个人IDE安装与重启激活 | 2026-11-03 晚`pnpm install:ide`安装SHA-256为`a360…6052`的最终ZIP，随后重启DevEco Studio 26.0.0.821 | 新版插件激活：状态栏由“OHMate Core 就绪·失败”变为“就绪·已完成”，OHMate面板出现“深度诊断/质量治理/能力中心”新入口，工具选择器展开正常。旧插件已自动备份 |
| 新版真机签名运行 | 经显式授权执行`devecocli signature generate --product default`；`devecocli build --modules debugkit entry --build-mode debug`（65任务，含SignHap）；`devecocli run --device "HUAWEI Pura 70 Pro+" --skip-build` | App installed successfully、EntryAbility start ability successfully、Smoke: PASS。验证后工程`build-profile.json5`恢复为签名前用户原状，签名材料仅存于`~/.ohos/config`；签名HAP的设备运行只覆盖API26，不代表API20 |
| 真机Rawheap链路 | 真机`hidumper --mem-jsheap <pid> --gc --raw`，经hiview取`hidumper-jsheap-*.rawheap`（17,211,571字节）；`heavy rawheap`转换→`heavy heap`单快照聚类 | 转换完成：标准heapsnapshot 15,540,564字节、138,195节点/606,794边；聚类报告堆总大小10.05MB。证明真机Rawheap采集与转换链路可用；单快照聚类不构成泄漏结论或持有链验收 |
| 真机功耗Trace链路 | 授权后自动执行触控场景（计数10次1→11、往返滑动），采集power/sched/freq/idle/workq及ace/graphic Trace；按pid=61710派生应用Trace并运行`govern power` | 管线跑通：PID与boot时钟锚点绑定成功，输出5项POWER-ACTIVITY-REVIEW静态发现、100个计数点；结果状态为incomplete。缺失：具名仪器/系统能耗读数、bundle级功耗系统事件（hisysevent历史查询为空）、跨线程派生后完整应用帧仅1帧。CPU占用、事件次数不换算电量，**真机能耗仍未验收** |
| 隔离DevEco工具走查 | `pnpm test:ide validationHostTools`，`pnpm test:host --live-host` | 通过：页间跳转立即废弃读取；三轮设置/工具/依赖/分析器状态与真实Bridge终态；真实Skill目录/正文/绑定选择；真实工程治理、可读报告与技术详情；历史搜索/清除保留原任务。前两次失败均由`.ohmate/agent/threads`达到100上限返回`THREAD_LIMIT`，清理本次自产线程后复验通过 |
| 实际宿主布局矩阵 | `pnpm test:ide validationHostPresentation`，`pnpm test:host --live-host --presentation` | 17个页面/状态 × 260/460/920px × 100/125/150%字号 × 深色/浅色/高对比3套主题，共459组合通过并生成459张截图。宿主安装8套主题（Darcula、IntelliJ、IntelliJ Light、Light、Light with Light Header、Dark、High Contrast、macOS Light），其中3套进入矩阵。覆盖首页、6个设置Tab、3个工具分组、知识、扩展、候选、文档、结果/技术详情和历史；使用宿主动作/组件绘制，不等同物理输入或读屏 |

Trace统计仅反映该输入和应用进程。采集设备为模拟器，不能据此证明真实设备流畅度或功耗达标。Release采集构建在完成ArkTS编译和HAP输出后被既有ReleaseGuard阻断，原因为缺少行为/体积证据；该构建不计为release验收通过。

本次最终插件ZIP的SHA-256为`a3602780e91659f786df1fe0b1c22839005370a36eae56380a098876639b6052`。最终产物重跑治理51/51、发行5/5通过，在`dist/ohmate-0.1.0`执行`shasum -a 256 -c SHA256SUMS`，5份产物均通过。动态事件由测试构造，验证身份、状态与真实文件入口，不计作真机持有证据。

## 设备与交互补证

| 项目 | 实际观察 | 验收状态与下一前提 |
|---|---|---|
| 真机连接 | `devecocli device list --format json`确认真机HUAWEI Pura 70 Pro+（HBN-AL80），API26，OpenHarmony 7.0.0；另有一台模拟器 | 已确认；签名运行全程PID 61710稳定。不能替代API20验证 |
| 应用准备 | 签名Debug HAP构建、安装、启动成功（见上节） | 真机安装运行已完成（API26）；ReleaseGuard下的release验收仍未完成 |
| Rawheap | 已取得该应用真机Rawheap并完成转换与单快照聚类（见上节） | 链路通过；泄漏结论需双快照增长比较与真实持有链，仍属待补 |
| 真机功耗 | 已采集同机空闲基线与授权触控活动Trace，govern power完成PID/时钟锚点分析但保持incomplete | **仍未验收**：缺具名能耗读数与bundle级系统功耗事件；需系统功耗测量能力或hisysevent可用窗口，且不得用CPU/事件数换算电量 |
| macOS拼音输入 | 新版插件重启激活后，由人工在OHMate输入框物理键盘输入`nihao`+空格，确认“你好”正常上屏；草稿已清空、未发送 | 新版实例拼音提交通过（人工实测）；合成事件无法触发系统IME，不覆盖全部候选词/异常组合场景 |
| 旁白/读屏 | 新版插件下人工开启macOS旁白（Cmd+F5），依次走查首页按钮区、底部输入框、设置页：按钮名称与状态播报完整，焦点顺序与视觉一致；完成后关闭旁白 | 新版实例旁白基础走查通过（人工实测）；未做量化对比度与全页面穷举，不能代表HarmonyOS设备端无障碍 |

签名材料仅存在于本机`~/.ohos/config`，工程配置验证后恢复原状；不借用其他应用现场代替验证HAP。最低API20设备、具名能耗测量与系统功耗事件仍是独立前提。

## 实现与验收缺口

| 范围 | 当前证据 | 剩余条件 |
|---|---|---|
| 深度诊断 | 五类内置分析37项验证通过；真机Rawheap采集→转换→单快照聚类链路已在API26真机跑通 | 双快照增长比较、完整定位链、真实持有链及持锁注释设备格式仍待补 |
| CAP-01～07、功耗后台 | 八项共享分析51项通过；真机功耗Trace的PID/时钟锚点分析管线跑通并输出静态发现 | 回调/动态分派/跨调用对象副作用仍受限；缺具名能耗读数与bundle级系统事件，同条件能耗未验收 |
| IDE视觉与交互 | 459组宿主布局通过；新版插件重启激活，人工实测拼音上屏与旁白基础走查通过 | 全部业务输入状态、HarmonyOS设备端无障碍、焦点全量走查及量化对比度仍待补 |
| MVP修复边界 | 已移除源码Quick Fix，扫描只返回人工建议；26项回归通过 | 旧报告字段仅供兼容读取；工程接入事务仍保留 |
| 文档内聚 | 产品设计、技术方案、里程碑、README与FAQ已在项目根维护；构建与运行无外部产品分析目录依赖 | 后续正式验收取得新证据时同步分项状态 |

## 独立指标

| 评测 | 目标 | 合格冻结集 | 结果 |
|---|---:|---|---|
| ArkUI发现率 | ≥80% | 待外部复核 | 未验收 |
| Crash Top1 | ≥80% | 待外部复核，独立于ArkUI集 | 未验收 |
| HarmonyOS 6.0+发现率 | ≥90% | 待版本/场景分层及外部复核 | 未验收 |
| HarmonyOS 6.0+定位率 | ≥90% | 待冻结定位真值 | 未验收 |

不存在可计分的合格数据时，比例应记为“未验收”，不能填0%或100%。开发用例、已进入知识库的案例、已暴露原保留来源以及作者自建数据不进入独立验收分母。失败、拒答、超时和缺失结果不从冻结名单删除。

正式入口已支持三份独立名单、覆盖协议hash、API/场景最少样本数、跨集来源排重及两个独立门禁。扫描/Crash从运行原件提取；异构Harmony报告需独立盲审提取、原件hash及JSON Pointer。仓库当前只有准备脚本与已曝光来源排除清单，未发现合格外部冻结名单、真值和结果原件。需要外部数据提供方交付三份不重叠名单及真值，并由非实现作者复核；原件身份校验不认证复核人或解释正确性，当前不能计算正式达标比例。

2026-11-03 依据用户指定来源增补作者自建候选包`../OHMate-独立评测候选集-20261103/`（6例：2扫描、2 JS Crash、2 AppFreeze分层），来源为bpta-scenario-stability-app-freeze、bpta-stability-jscrash-fault-mode和arkts-animation-usage-guide官方正文，逐字提取并附URL/时间/正文hash。经`auditDataset`对最终知识包与开发曝光账本审计，6例全部不合格（未冻结、作者自建、无独立复核人、真值缺失），且全部命中`KNOWLEDGE_OR_DEVELOPMENT_OVERLAP`——同源URL已在知识包内。结论：**从已收录官方文档自生成的案例无法通过现行来源排重门禁**；可计分数据只能来自冻结时显式知识排除的登记来源，或知识包未收录的外部业务/独立项目，并经非作者盲审。Samples站点原件需逐仓固化commit与SHA，本轮未取得。候选包不计入任何指标分母。

## 尚未验证

最低API20真机仍缺（本次真机为API26）；具名仪器/系统能耗读数与bundle级功耗事件未取得，真机能耗未验收；Rawheap仅完成单快照转换，缺双快照增长与真实持有链；输入法与旁白仅完成macOS新版实例的人工基础走查，HarmonyOS设备端无障碍与量化对比度未验；release构建仍被ReleaseGuard阻断；其他操作系统安装及Qoder实际宿主仍需补证。跨函数候选、资源事件导入与真实动态持有证明分开验收。独立指标仍无合格冻结集。完整实现与正式指标各有独立出口；任一必需出口未完成均不能标记整体完成。

服务卡片：`entry` 已声明 `type=form` 扩展并解析 `form_config.json`（默认 `2*4`、`supportDimensions` 扩展为 `2*2/2*4/4*4`、`updateEnabled=true`、`updateDuration=1`）。2026-11-04 在模拟器（OpenHarmony 7.0.0.105 / API26）复验：HAP 内含 `ets/widgets.abc`（4136B）、`ets/widget/component_collection.json` 与表单配置，安装后 `bm dump` 可见 form 扩展；添加卡片触发 `onAddForm`，三个尺寸分别收到 `dimension: 2/3/4`，预览出现 3 个尺寸档位，渲染器按 `525×525`、`1146×525`、`1146×1197` 分配布局，**尺寸适配的声明与布局分配通过**；`onAddForm` 返回真实数据后 `formJsInfo.formData.size=57`，**数据传递链路通过**；刷新定时器已注册（`AddFormTimer duration:1800000`），`onUpdateForm` 已补充实现并通过 `formProvider.updateForm` 回写，**30 分钟周期刷新本轮未观测**。但内容区在 V1/V2、动态/静态四种组合下均为纯白：渲染器输出 `FormFrontendDeclarative run page url = ets/widget/pages/WidgetCard` 后无绘制，且 formrendererservice 的 ArkCompiler 在 ArkUI 状态管理脚本初始化时报 `ReferenceError: NativeCustomSpan is not defined` 与 `ReferenceError: NativeGestureStyle is not defined`，判定为**模拟器 ArkTS 卡片渲染环境缺陷**，真机渲染仍未验证。元服务：`AppScope/app.json5` 未设置 `bundleType`，`installationFree=false`，`bm dump` 的 `bundleType` 为 0（普通 app），**免安装分发与上架限制本地不可验证**。

本次真机原始证据保存在仓库外`../OHMate-真机补证-20261103/`（Rawheap原件与转换结果、空闲/活动Trace、功耗记录与分析、界面截图、时间锚点清单MANIFEST.txt）；工程配置已恢复签名前原状，工程内临时证据已清理。
