# IDE 任务验收对账

候选 `0.1.0`；实际宿主 DevEco `26.0.0.821 / DS-261.23567.138.36.2600821`，API26 fixture。状态以每项自身验收范围为准；前置任务存在未验项时，不据此宣称依赖它的完整链路通过。已交付代码与整体验收分开记录。

扩展能力的当前证据见[集成验证](./IDE-expansion-20261030/final-verification/README.md)与[57项Kit对账](../runtime-kit-accounting.md)。下段UI重构统计保留历史批次范围，不能作为当前发行包的全量验证；本次新增Agent、知识、Preview、Hvigor策略和随附HAR不改变独立评测、最低宿主与设备验收的未完成状态。

本轮UI重构：Kotlin25、Core19、类型与依赖边界通过；UI6、主路径7、边界7、接入同步7、性能4、生命周期7共38组真实宿主回归通过。冻结内部预算通过：276文件源副本p95 1.03s、自有Bridge峰值RSS285736960字节、事务p95 16.8ms；最初328ms失败和定位记录保留。Contracts4、Crash10、Bridge4、Integration4、知识来源及50条独立机制、压力4、调度4、指示器2、Commit面板3、提交异常4、中断恢复2、真实模型完整路径6、Hvigor与无IDE导出包证据按既有范围保留，本轮未全部重跑。当前候选干净重建、用户/隔离七文件身份、正常宿主重启加载与扫描通过；verify:ide的20项包/证据检查通过。开发集退出1，不代表独立通过。当前33/36自身范围完成。

| 任务 | 交付与实际验证 | 状态 / 未满足条件 |
| --- | --- | --- |
| IDE-001 | 工作区、锁文件、类型/边界、构建入口；[基础材料](./IDE-001/README.md) | 已完成 |
| IDE-002 | 真实宿主/JVM/语言/parser/工具版本与[矩阵及测量输入](./IDE-host/matrix.md)；扩展编译通过 | 已完成；最低宿主明确未验，正式性能预算仍由IDE-006/035完成 |
| IDE-003 | Contracts schema、UTF-16/hash/终态、TS/Kotlin协议和fixture；Contracts4/Kotlin协议测试通过 | 已完成 |
| IDE-004 | 原生ZIP、Tool Window、项目服务；真实加载/关闭及[空插件目录重开](./IDE-package/README.md) | 已完成；宿主UI卸载按钮未自动化验证 |
| IDE-005 | 真实Node进程往返、取消、退出/重试、双项目及关闭释放；[生命周期JSON](../evidence/91d29b1f3649248e5ff33781783f654da5d9b1f7c0da10f07c96784a16f34625.json.gz) | 已完成 |
| IDE-006 | 真实正反例、预览/写入/Undo/Redo、过期拒绝；[主路径](../evidence/5ae8d100e86e4a383bae6e871c79b8f9d36f8549fb3a4e1b4188366919cf08f5.json.gz)、[边界](../evidence/6317550ad69680944701a3890cd97313bff68c04cd416cb6734f76c9a3b5e5f2.json.gz)与[冻结预算实测](../evidence/2360b34956f3aae510555df3d73230482cbef1cc95b4bac6a9f43589ae2615b7.json.gz) | 已完成；VFS完整原文读取在后台，EDT版本重核及冷事务通过；最低支持宿主由035继续验收 |
| IDE-007 | [支持矩阵](../support-matrix.md)、[冻结评测协议](../evaluation-protocol.md)、执行器与分母回归 | 已完成；缺独立真值阻塞指标声明，不阻塞协议交付 |
| IDE-008 | 四标记/modules.srcPath/多产品/API/共享配置；标准/分层/越界/非工程回归、真实context | 已完成 |
| IDE-009 | 有界stdio/握手/发现/进度/版本/取消/退出；Bridge4与Kotlin真实进程测试、宿主退出重试 | 已完成 |
| IDE-010 | 状态机、后台队列16、合并最新输入、所有类型历史100、取消/订阅释放；[调度四项](../evidence/ae432fc8ac519fd43df1d207df936b0bf1e9f8f4aee8b26c1db6465c69ba3456.json.gz) | 已完成；发现前取消/满队列拒绝/释放重试/终态保持；真实worker占用稳定覆盖排队阶段 |
| IDE-011 | 原始Document、revision/hash/epoch、定向失效；源码编辑/配置/历史不回灌、多文件GC回归 | 已完成；[压力失败及修复](../evidence/074310c1fd9bb28ce9282b2c1fe11d021284db3c3e129b8a5cbf7ef32b0770ac.json.gz)与[通过报告](../evidence/0b4ac611bd140efb329d74acc44398f71b08c364e867927b04afeffbb8ae5ace.json.gz) |
| IDE-012 | 官方ETS parser及有界发现、结构/符号适配；Core正反例与507文件真实扫描 | 已完成；仅覆盖冻结支持范围 |
| IDE-013 | 组件树嵌套与build复杂度；深层/条件/注释/自定义组件正反例 | 已完成；不证明实际掉帧 |
| IDE-014 | 装饰状态自赋值/消费字段浅复制与作用域排除；Core正反例 | 已完成；未知跨组件依赖保留支持边界 |
| IDE-015 | 通用属性及API20/26材质边界、用户同名排除；SDK来源与Core回归 | 已完成；不支持项有明确边界 |
| IDE-016 | JSON/SARIF/Markdown、去重/部分失败/空范围/身份；Core聚合与实际IDE/Hvigor消费者 | 已完成 |
| IDE-017 | 缓存Inspection、范围、Finding解释/严重度、源码定位及Enter操作；真实PSI/Document | 已完成；最低宿主仍未验 |
| IDE-018 | safe-local纯预览与原生写命令、过期/重叠/原文冲突拒绝；真实Undo/Redo复查 | 已完成；不接受跨文件自动源码修复 |
| IDE-019 | 任务主页/指南、确切任务与报告、进度/错误/重试/取消、深浅/窄面板/缩放/键盘、内容订阅销毁 | 已完成；[UI六组](../evidence/951a13fcb3a99b625dbaef449adeaaf99fff7f71f510edaf8ac2d172a5755fd6.json.gz)及[边界七组](../evidence/6317550ad69680944701a3890cd97313bff68c04cd416cb6734f76c9a3b5e5f2.json.gz)，真实模型部分另归IDE-028/029；读屏器未验 |
| IDE-020 | 转义Markdown、白名单多行命令、固定输入区、类型化文件/Evidence/移除/失效引用 | 已完成；[边界JSON](../evidence/6317550ad69680944701a3890cd97313bff68c04cd416cb6734f76c9a3b5e5f2.json.gz)及[阅读位置/草稿保留](../evidence/951a13fcb3a99b625dbaef449adeaaf99fff7f71f510edaf8ac2d172a5755fd6.json.gz) |
| IDE-021 | 版本/hash/项目归档、100容量、历史不满足当前检查；损坏回归、53份历史重开及压力容量 | 已完成 |
| IDE-022 | 偏好/共享策略、状态栏、真实文件/模块标记失效复查、工程树截图和原生产品对话框；[指示器证据](../evidence/dc376f9e27bb8ae40afe92abd3d186669c5b02af1c0505554dcdd4524e071e55.json.gz) | 已完成；alternate/default切换清缓存和新报告身份；最低宿主未验 |
| IDE-023 | components/utils公开组件/参数/事件/插槽/函数/公开方法；Core支持矩阵与真实4项 | 已完成；未支持泛型/重导出等显式列出 |
| IDE-024 | 离线HTML/JSON/真实相对导入示例；4项实际编译、宿主预览/导出内容一致 | 已完成 |
| IDE-025 | 四任务/报告/4项真实示例/九主路径，[缓存身份与失败编译取消](./IDE-025-033/hvigor-edges/result.json)，SDK缓存失败回归后修复 | 已完成；API20仅独立缓存验证，版本常量注入不代表历史发行包 |
| IDE-026 | JS/Native事实/帧/missing、日志/Case/受限ZIP/hash/脱敏、真实缺模型导入与定位 | 已完成；不执行SourceMap/BuildId反解 |
| IDE-027 | 50条独立机制（43 JS、7 Native）及28条不计数的信号分类；[逐项复核](./IDE-019-029/knowledge-review.json) | 已完成；来源原文/hash、必要证据/正反例通过；文档复核不等于第三方评测或原始业务责任 |
| IDE-028 | 数字回环/地址/超时/取消/上限/schema/必要引用与拒答；公开固定Qwen1.5B实际生成，许可/hash/36GiB/MPS记录 | 已完成；真实生成及缺证据两项，早期格式/依赖失败保留；JSON语法约束不固定答案 |
| IDE-029 | 实际HiviewDFX日志/真实Qwen1.5B/缺上下文/源码/三格式身份/归档/缺帧/取消/缺模型六项 | 已完成；[原始IDE证据](../evidence/020aaccdf381d982c275189c8b5fe174a7de525ebbf5ac8c76b2ccec8452235d.json.gz)，受控故障不代表独立真值 |
| IDE-030 | 结构解析相对计划、受管理片段、Diff、manifest导出/hash、Kit模块独立选择 | 已完成；真实导出包、无IDE消费者及随附API26 HAR独立消费编译通过，设备行为另验 |
| IDE-031 | [后台接入/真实同步七组](../evidence/d01788603a733604c30fedf8dbca980c2881a8fe6eeae533021a2c4b929bdb4e.json.gz)及实际中断恢复/构建 | 已完成；实际0.1候选间内容升级、取消/失败/输入变化/同长度侧文件冲突和冻结事务性能通过；未冒充已发行跨版本或物理断电 |
| IDE-032 | Build及真实Commit面板、[不完整/Bridge失败/取消/重试四组](../evidence/1f8f125195a2875ee2ce5c7540630c3fdf8940b5e754e6e9356d7f60c4f33b00.json.gz) | 已完成；显式Node不再静默回退；只执行检查，无Git提交 |
| IDE-033 | 实际IDE ZIP/Core/知识/HAR的manifest与许可证；干净源码和锁定离线依赖重建 | 已完成；原始manifest逐包校验、编译内容一致，官方HAR时间/SourceMap键顺序变化不承诺ZIP字节一致；无SDK/模型/平台JAR |
| IDE-034 | 可执行冻结评测和逐例/分母/拒答复算 | 阻塞；真实模型已验，未取得合格独立扫描/Crash真值集，未达到官方指标声明条件 |
| IDE-035 | 507文件压力、100编辑合并、110配置历史、关闭/双项目/主题/队列、276文件真实源副本、冷Bridge与冻结内部预算 | 进行中；另一最低支持宿主、卸载按钮/动态卸载及旧别名工程同步根因对照未验；不以当前宿主性能代表所有组合 |
| IDE-036 | 实际verify:ide、安装/卸载/使用/恢复文档、全任务对账和证据索引 | 进行中；门禁返回incomplete/exit1，完整IDE验收未通过 |

真实API26 HAR现已随附，CROSS-001跨语言契约及当前发行包复验完成；设备多项交互、组件订阅和生产五层行为已通过。CROSS-002/003/004仍需完整升级链路与HAR剩余范围对账，不能由已有设备证据推断完整产品通过。当前候选没有官方通过结论。
