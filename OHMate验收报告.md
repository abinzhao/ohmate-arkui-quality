# OHMate验收报告

评估日期：2026-11-03 · 产品版本：0.1.0。本报告区分开发验证与正式验收，需求口径见 [产品设计](OHMate产品设计.md)。**当前未满足整体交付条件，不宣称双80%或HarmonyOS 6.0+双90%达标。**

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
| 个人IDE安装与哈希 | 先前执行`pnpm install:ide`及安装JAR比对 | 先前版本已安装且备份，个人IDE仍运行旧实例；本次跨函数边界修正后的最新ZIP尚未安装和重启验证 |
| 隔离DevEco工具走查 | `pnpm test:ide validationHostTools pluginZip`，`pnpm test:host --live-host` | 页间读取取消、三轮工具操作、真实Skill目录/正文/选择、真实工程治理、结果/技术详情、历史搜索清除通过 |
| 实际宿主布局矩阵 | `pnpm test:ide validationHostTools validationHostPresentation`，`pnpm test:host --live-host --presentation` | 18个页面/状态 × 260/460/920px × 浅色/深色/High Contrast × 100/125/150%字号，共486组合通过。覆盖首页、5个设置Tab、3个工具分组、Skill/MCP、知识、扩展、候选、文档、结果/技术详情和历史；截图复核长模型、换行字段和主按钮。使用宿主动作/组件绘制，不等同物理输入或读屏 |

Trace统计仅反映该输入和应用进程。采集设备为模拟器，不能据此证明真实设备流畅度或功耗达标。Release采集构建在完成ArkTS编译和HAP输出后被既有ReleaseGuard阻断，原因为缺少行为/体积证据；该构建不计为release验收通过。

本次最终插件ZIP的SHA-256为`a3602780e91659f786df1fe0b1c22839005370a36eae56380a098876639b6052`。最终产物重跑治理51/51、发行5/5通过，在`dist/ohmate-0.1.0`执行`shasum -a 256 -c SHA256SUMS`，5份产物均通过。动态事件由测试构造，验证身份、状态与真实文件入口，不计作真机持有证据。

## 设备与交互补证

| 项目 | 实际观察 | 验收状态与下一前提 |
|---|---|---|
| 真机连接 | `devecocli device list --format json`确认一台真机及一台模拟器；真机为HUAWEI Pura 70 Pro+，API26，OpenHarmony 7.0.0.111 | 已确认连接；不能替代API20验证 |
| 应用准备 | `bm dump -n io.ohmate.quality.validation`未查到应用，`pidof`无进程；构建提示`No signingConfig found for product default` | HAP可编译但未签名，设备安装运行未完成 |
| Rawheap | 真机`hidumper -h`提供`--mem-jsheap`及`--raw`选项；目标应用尚无PID | 未取得该应用Rawheap。签名并启动唯一验证HAP后，按相同场景采集、保留GC/等待条件，再验证转换及持有链 |
| 真机功耗 | 尚无目标应用的系统功耗事件、同条件基线或能耗测量原件 | 未验收。签名运行后采集应用限定事件/Trace和场景条件；整机USB充电量、CPU或事件次数不换算应用能耗 |
| macOS拼音输入 | 在个人DevEco旧实例的OHMate输入框逐键输入`nihao`，空格上屏“你好”；另一组合态按Enter后草稿保留，Shift+Enter产生换行。测试草稿清空后发送按钮禁用，未执行模型请求 | 已取得旧实例局部键盘输入证据；新版本激活后复测，不能视为全部IME场景通过 |
| 旁白/读屏 | 尚无VoiceOver字幕、播报或读屏焦点顺序记录；桌面工具存在窗口路由/操作延迟，AX名称读取不计读屏通过 | 未验收；需在可可靠控制的新版DevEco实例完成实际旁白操作 |

签名材料的生成与项目配置写入需显式批准或由工程所有者完成；不借用其他应用的现场代替验证HAP。最低API20设备、签名、应用运行及系统能耗测量是不同前提。

## 实现与验收缺口

| 范围 | 当前证据 | 剩余条件 |
|---|---|---|
| 深度诊断 | 五类内置分析增加系统/任务/资源关联和比较清单，37项含最终发行入口的验证通过 | 持锁注释设备格式、完整定位链、有效设备Rawheap及真机资料复核 |
| CAP-01～07、功耗后台 | 八项共享分析、跨函数候选追踪与资源事件实例关联；51项含最终发行入口的验证通过 | 回调/动态分派/跨调用对象副作用与真实持有链仍受限，八项IDE完整业务输入与授权/读屏/同条件功耗证据 |
| IDE视觉与交互 | 主路径与历史搜索通过；工具终态可持久化；最终插件486组实际宿主布局及原生组件回归通过 | 全部业务输入状态、物理输入法、焦点/读屏完整走查及量化对比度 |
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

## 尚未验证

最低API20真机、真实功耗/后台系统事件、有效设备Rawheap、新版输入法与读屏、其他操作系统安装及Qoder实际宿主仍需补证。先前隔离宿主矩阵仍为已有证据；本次最新ZIP尚待个人IDE安装、重启及激活核验。跨函数候选、资源事件导入与真实动态持有证明分开验收。完整实现与正式指标各有独立出口；任一必需出口未完成均不能标记整体完成。
