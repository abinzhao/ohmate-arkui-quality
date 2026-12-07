# 变更记录

## 0.6.0（2026-12-07）

- 可信收口：DSH 插件版本兼容改为区间判定（`>=0.2.0 <0.7.0`），修复 0.5.0 CLI 被全部 13 个工具拒绝的问题；兼容窗口由独立模块与回归用例固定。
- 门禁口径：被排除的测试文件不再写入 `missing`，只在 `quality.data.excluded` 计数；存在测试目录的工程不再被默认门禁误判为 `incomplete`。
- 置信度分级：扫描发现的 `confidence` 不再固定为 1，按规则给出可复核的估计值（启发式规则 0.8–0.9，确定性规则保持 1）。
- API26 编译期规则：`ARKUI-API26-CONTAINER`、`ARKUI-API26-DECORATOR`、`ARKUI-API-VERSION` 登记为高严重度，避免旧 SDK 编译阻断被当作中级告警淹没。
- 发布态崩溃：hstack 符号在日志、mapping 与构建声明哈希一致时认证为 `caller-manifest`；SourceMap 还原率改用「符号帧与事实帧的较大值」作分母，无法还原帧显式计数。
- 上架合规：官方 AppAnalyzer 报告 `fail` 而本地规则判定 `compliant` 时新增 `:conflict` 候选项，不再静默吞掉官方失败事实。
- 设计审阅：`.fontSize(14)` 等无单位写法按 `fp` 处理，只有显式 `vp`/`px` 才判定为固定字号；`DESIGN-V1-STATE` 降为中级并改名为「存量需评估」。
- 工作台体验：首页任务网格由 2 列放宽到 4 列；最近报告包含失败/取消任务；列表单击不再立即跳转（双击或 Enter 打开）；检查状态按真实状态着色；设置反馈移入常驻页脚；删除规则前确认；快捷键提示与插件注册一致；深色主题选中态与强调色前景统一为 `onAccent`；开关行无障碍名称随状态更新。
- 报告失效边界：`entry/.cxx` 等 C++ 预览构建生成目录不再被视为工程输入，预览/构建产生的目录事件不再使文档报告失效；`pnpm clean` 同步清理 `.cxx`。
- 版本一致性：IDE 插件回退版本与接入计划版本校验不再硬编码 `0.3.0`；四件套与文档统一为 0.6.0。
- 宿主验收：隔离 DevEco 26.0.0 走查 13 项通过（导航、三轮设置/工具/依赖/分析器、治理、历史、两轮文档预览、知识库、文档页、统一菜单）；英文与中文各通过 405 个展示矩阵组合；走查中发现并修复 `.cxx` 生成目录误使文档报告失效的问题。
- 设备回归：API20 与 API26 模拟器各完成 20 项冒烟导航与交互，均通过；不替代真机、读屏与独立评测。
- 发行：npm `@quallens/cli@0.6.0`、`@quallens/dsh-plugin@0.6.0` 已发布，ohpm HAR 已提交审核，IDE 插件 0.6.0 已上传；本地保留四件套、校验和与发行/发布回执。独立评测与真机回归仍未执行，见 [0.6.0 验收记录](docs/acceptance/0.6.0.md)。

## 0.5.0（2026-12-03）

- 生态基线：新增语义化 API 版本解析（`20` / `6.0.0` / `7.0.0` / `26.0.0`），工程 `targetSdkVersion` / `compatibleSdkVersion` 与 SDK `@since` 统一按 API Level 比较；新增 API26 懒加载容器、`@ComponentActive/@ComponentInactive` 与 `systemMaterial` 属性冲突规则。
- 发布态崩溃：CLI `analyze --hstack --hstack-mapping` 接收官方 hstack 6.x 结果；报告区分「还原位置/原始栈/无法还原」并分别计数；解析 `NativeModuleErrorInfo`（最早 20 条 SO 加载失败）与 `LIFECYCLE_TIMEOUT`（含生命周期阶段/Ability）。
- 上架合规：新增 AppAnalyzer JSON 报告导入（`appgallery check --appanalyzer`），24 项质量体验/隐私/生态检查目录，与本地 `AG-*` 规则按 provenance 合并去重；官方报告只作事实，不升级为审核通过。
- HarmonyOS 7 设计审阅：新增系统材质范围、设备能力探测、HDS 材质等级、HDS `systemMaterialEffect` 四条规则；输出 5 个宽度档 + 3 个高度档的 8 档断点覆盖矩阵。
- 发布前体检：新增 `preflight` 统一任务与 CLI `quallens preflight`，单入口汇总代码、设计、上架与故障证据，输出「官方体检 / QualLens / 待补证据」三段式；IDE 首页新增入口。
- 故障库：版本 1.5.0，新增 Native 模块加载失败与生命周期超时两个独立机制（构建态机制数 ≥62）。
- 启动性能画像：新增 `ARKUI-STARTUP-HEAVY-IMPORT` 与 `ARKUI-STARTUP-WEB-PRELOAD`，复用 `ARKUI-STARTUP-SYNC-WORK`；只对 `@Entry` 首页判定，静态机会明确标注“未测量延迟”，不写成实测耗时。
- Skill 审核预检：新增 `quallens skill inspect <目录>` 与 Core `analyzeSkillReview`，核对清单、AgentCard、intents、AIGC 显式/隐式标识与安全材料缺口；不运行 Skill，也不判定审核结论。
- 报告归档与对比：`report archive` 支持 scan、design-review、appgallery、preflight、governance、crash；`report compare` 对同任务/范围/规则/配置身份报告比较，不可比退出 `2`；历史页新增任务类型筛选。
- 知识库：新增 `official/policy` 5 份带 URL、版本与正文 hash 的快照（API26、AppAnalyzer、Skill 审核、HarmonyOS 7 设计、社区 FAQ），进入发行知识索引并可回读。
- 离线与隐私：新增新导入路径离线探针，确认零网络请求、报告不回显未知字段中的凭据。
- 导入体验：上架审核表单新增 AppAnalyzer 报告选择；CLI 为 AppAnalyzer/hstack 错误码补充恢复路径；真实宿主验证了非法 AppAnalyzer 路径的 `ENOENT` 失败提示与表单恢复。
- 宿主验收：真实点击首页“发布前体检”完成 preflight 任务并显示四段结果；Quick Fix 预览、取消、应用、撤销与 260/320/460/920 布局矩阵通过。
- 真实工程：官方 CodeScanner 在唯一验证工程的 C++ 模块命中 `MEM.LEAK`；PC/2in1 模拟器完成三窗口截图、质量画像与 8 档断点覆盖。
- 发行：IDE 插件、CLI、DSH 插件与 Debug Kit HAR 统一为 0.5.0；Debug Kit HAR 发布到 ohpm，CLI/DSH 发布到 npm，IDE 插件发布到插件市场。
- 门禁与回归：新增 `api26`、`design-material`、`appanalyzer`、`release-crash`、`gates`、`preflight`、`startup`、`skill-review`、`report-compare`、`knowledge-community`、`offline-privacy` 专项；默认门禁仍只阻断高严重度，中级告警不升级为发布失败。
- 官方快照：新增 `docs/evidence/official-snapshots-0.5.0.json`（AppAnalyzer、Code Scanner、HDS 材质、断点枚举）与[官方变化台账](docs/internals/official-change-ledger.md)。

## 0.4.1

- 发布修正：Debug Kit HAR 补齐 author/repository、LICENSE、readme.md 与 changelog.md，满足 OHPM 中心仓校验；CLI、IDE 插件、DSH 插件与 HAR 同版重构建，避免再次内嵌旧 HAR。
- 验证：`pnpm check`、四件套重建与发行回执；本版不改变扫描、诊断与工作台行为。

## 0.4.0

- 故障分诊：新增 `triageCrash`，按日志结构区分 JS/Native/Freeze/采样栈/症状/范围外，记录置信度、完整度、候选冲突与排除原因；崩溃报告新增「故障分诊」区块，结果进入输入身份。
- 官方检查：新增 `quality.devecoScanner` 与 CLI `check scanner` / `scan --codescanner`，支持 DevEco 26.0.0 内置 CodeScanner 代理或独立 `codescanner` CLI；解析 SARIF 并转为带文件、行、列的 Finding，测试/排除清单过滤与退出码语义沿用现有检查。
- 静态检查：新增 `leak-lifecycle` 维度（监听未注销、setTimeout 未清理、AppStorage 未删除）；扩充对象型 `@Prop`/`@Param`、启动同步解析/IO、BuilderNode 未销毁、cachedCount 审查阈值等性能线索。
- 深度分析：新增 `deep native-mem` 与 `deep memory-compare`，解析原始 smaps、`hidumper --mem-smaps` 表、轻量化 smaps、NMD 与 sample 的 PSS/RSS/分配分布及同名映射增长；Freeze 增加 EventHandler 历史/待调度任务表。
- 质量治理：新增 `govern napi`（构造函数、模块注册、全局初始化、引用配对）与架构治理的 lazy import 候选/静态导入副作用、模块级扇入/扇出依赖表。
- 设计审阅：新增 `DESIGN-A11Y-REDUNDANT-NAME`，避免标准文本组件重复设置相同无障碍名称；上架审核提高名称/图标/主体一致性与素材个人信息规则的风险级别。
- 验证：`pnpm check`、完整基础回归、诊断/深度/治理/API20/契约/CLI 专项及设计回归通过；真实 DevEco 26.0.0 CodeScanner 在唯一验证工程返回可定位发现。

## 0.3.0

- 官方能力：新增 `serve mcp` 符号导航（定义/引用/调用链/工作区符号）、官方 lint/arkts 合并去重、`check compat versions` 与 `scan --compat-target` API 兼容维度。
- 设计审阅：新增 7 条几何规则与关系覆盖矩阵；几何规则带置信度和角色例外表，支持基线抑制；UI 设计预览采用嵌套圆角、发丝线、elevation、`light-dark()`、可见焦点和减弱动效。
- Agent 运行时：能力注册表与工具守卫、大结果 spill、token 感知压缩、技能目录注入、追加式事件回放、审批审计；DSH 卡片意图 v2，审批卡与 CLI 批准窗口共享截止时间。
- 工作台：新增 `WorkbenchMetrics` / `WorkbenchTypography` token 层，八个页面不再直接调用 `JBUI.scale`；视觉合同扩展到 260/320/460/920 × 100/125/150% × 深浅色。
- 故障与性能：Crash binder 链解析、内存分析适配骨架；`benchmark:large` / `soak:large` 输出预算与违规项，新增 `performance:gate`。
- 验证：API20/API26 模拟器各 20/20；DevEco 26.0.0 工作台与 405 个展示组合通过；真实工程 20 页设计复核；真实工程独立复核包 266/2/140 用例结构审计通过；5000 文件与 30 轮 soak 在历史基线 +10% 内；DSH 审批拒绝/Esc/Enter 与超时路径在实机走查。
- Windows 宿主、DevEco 262+、物理读屏与部分几何规则触发范围仍未验证，详见 `docs/acceptance/0.3.0.md`。

## 0.2.8

- 故障补证与复验：报告区分静态规则复扫和设备复测；设备复测关联原触发输入、正常/错误边界、观察窗口及新增故障；静态复扫可关联 `fix verify` 回执并绑定候选文件与当前源码。
- API20 崩溃展示：修复真实 faultlog 中 `Error code` 与 `BusinessError` 的识别，错误码进入首屏和 DevEco 顶部错误行；补充不可调用值与真实 `BusinessError` 设备复跑。
- Freeze：构建标识区分原日志、问题包和采集凭据；同事故多份采样按全量栈比较，识别中间变化、冲突和解析超限。
- API26：覆盖安装被系统以 `9568332` 拒绝时停止后续抓图/布局采集，提示使用同签名 HAP，避免把旧应用画面当成本次证据。
- 文档、Debug Kit 与 DSH：修复可选构造参数误判、示例编译回执过期提示，以及静态/设备复验状态的一致展示。

## 0.2.7

- DevEco 工作台改进对话、报告归档、组件文档预览、上架审核和发布素材导出。截图不足时，素材预览明确提示尚不可提交。
- CLI 补齐任务输出、设计复检与原生组件候选流程，区分候选生成和正式工程验证。
- Debug Kit 优化大字号下的调试面板、Mock 和扩展交互，完善跨面板证据关联。
- DSH 修复首次提示打开侧栏的问题，改进工程状态与任务派发反馈。

## 0.2.6

- 项目扫描识别工程内声明的本地 Native 类型包，把包清单与声明入口纳入扫描和缓存身份；真实缺证继续返回不完整。
- 增加三类鸿蒙开发工作流的模拟走查，覆盖 CLI 离线安装、局部修复与撤销、声明恢复、报告比较及 CI 输出。模拟记录不计真实用户试用或独立评测。
- 补齐 DevEco 261 真实问题包桌面导入、API20 与 API26 各 17 步模拟器走查，以及 Windows 的 62 项逻辑验证。验证范围与仍缺证的项目见 [0.2.6 回归记录](docs/acceptance/0.2.6.md)。

## 0.2.5

- 首次使用：补齐无需模型的环境检查、扫描复验和最小 HAR 接入路径。
- 报告：IDE 与 CLI 共读本机扫描归档。支持扫描导出 JSON/SARIF、CI 导出 JSON/SARIF/JUnit；`report compare` 比较同身份的完整扫描，不可比时说明原因。
- Debug Kit：在请求与日志之间按精确 TraceID 互查；崩溃前轨迹显示实际留存和最后落盘时间。问题包可交回 IDE 查看事实、候选与缺口。
- 版本证据和未验证范围见 [0.2.5 回归记录](docs/acceptance/0.2.5.md)。
