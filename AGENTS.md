# OHMate 开发协作基线

## 工程身份

- 本仓库是 OHMate IDE 产品的 Git Monorepo，服务 HarmonyOS 开发者的扫描、组件文档、Crash 分析、工程质量检查接入。
- 根目录不是 HarmonyOS APP/HAR 工程，不创建伪工程标记。消费工程必须核对 `build-profile.json5`、`oh-package.json5`、`hvigorfile.ts`、`AppScope/app.json5` 和 `modules[].srcPath`。
- 权威范围：[IDE MVP 任务清单](./OHMate-IDE-MVP任务清单.md)、[IDE 实现方案](./OHMate-IDE插件实现方案.md)。真实 HAR 与设备侧功能属于后续跨包验收；缺包必须显示不可接入。
- 插件 ID：`io.ohmate.arkui.quality`；产品版本由根 `package.json` 与 Gradle 配置共同核对。

## 结构与依赖

- `adapters/deveco`：Kotlin 原生 IntelliJ 插件，编译依赖真实 DevEco SDK；不分发平台 JAR。
- `adapters/deveco/src/main/kotlin/io/ohmate/ui`：Factory只装配；WorkbenchController负责现有服务动作，Panel/Composer/Home/Result/Preferences/Document分别展示。选择确切QualityTask，取消与同种重试不使用全局最新任务；报告投影在后台生成，回EDT核对任务、报告与世代。主题及投影订阅绑定内容Disposable，历史归档仅供阅读。
- `packages/contracts`：schema、任务状态、文本范围和输入身份。
- `packages/core`：共用分析。不得反向依赖 adapter、Bridge、Hvigor 或运行时；不得直接修改用户源码。
- `packages/core/src/crash*`：有界数据导入、JS/Native 事实、50条独立机制（43 JS、7 Native）和28条信号分类及本地模型引用校验；分类不计入根因机制数量。GWP-ASan仅明确检测头/概述/违规访问栈匹配，运行时fatal需精确消息与调用帧；原始责任模块仍需符号及调用链。
- `packages/core-bridge`：本地 Node stdio 协议；stdout 仅协议，stderr 限量脱敏日志。
- `packages/hvigor-plugin`：共用任务、内容身份缓存/JUnit、项目/模块PreBuild门禁、临时工程示例编译及无IDE接入/恢复写入；真实assembleApp、模块assembleHap及alternate release产品已验。
- `packages/OHMateDebugKit`：真实 API26 单 Entry 消费工程；`debugkit` 为 `@ohmate/debug-kit` 源码 HAR。配置/采集/平台/会话/问题包、统一生命周期与V2 HDS十模块面板、Overlay/Canvas曲线和真实数据消费Demo已实现；`pnpm test:kit`执行同源ArkTS逻辑行为测试，`pnpm verify:kit-device`核对HAR独立原生测试真实结果。隔离副本已获签名，14项平台测试（含Core/IDE同源设备问题包、六种边界和原始Heap限量保留）通过；Heap超限拒绝不等于成功导出，完整设备验收按F1–F12继续推进，不能把局部通过当作完整Kit。
- `packages/core/src/integration.ts`：只读生成受管理相对路径计划；写入归属于原生 VFS 或 Hvigor 消费者，不放入 Core。
- 后续 CLI、HAR 包随消费者落实；不得用空命令宣称已实现。

## 宿主与工具

- 当前开发宿主核对记录：DevEco `26.0.0.821`，build `DS-261.23567.138.36.2600821`，语言 ID `ExtendTypeScript`。
- 编译目标 JVM 21；当前宿主 JBR 25。最低宿主兼容尚待真实验证，不以 API 类存在推断通过。
- Node 22+；pnpm 工作区保留锁文件。Gradle Wrapper 构建 Kotlin。宿主路径从 `DEVECO_HOME` 或本机发现取得，不在发行包中写个人路径。
- ArkTS 分析使用工具链的 ETS TypeScript 解析器，显式记录解析器版本；SDK/模型不随插件分发。缺解析器表示不完整，不回退成“扫描通过”。
- 解析器优先使用真实SDK的ets-loader，配套读取官方tsconfig的ETS选项和HMS externalconfig组件元数据；元数据hash进入sdkVersion缓存身份。旧arktsdoc解析器的Builder参数是字符串，不能套用新编译器的数组参数。HDS/Styles/LocalBuilder须由同版本解析配置识别，不跳过合法UI文件的生产检查。
- IDE 本地偏好由 `OhmatePreferences` 保存 Node、最多16组数字回环模型配置、活动模型、自动检查及分别启停的工程记忆/规则；旧单模型迁移为一组配置。表单弹窗保存通过校验后立即持久化，取消或保存失败不改变原配置；模型卡片启用/删除和启停开关即时保存。共享阈值与构建策略来自 `ohmate.config.json5`，未保存配置参与上下文身份。
- Core 资源嵌入发行 JAR，支持宿主直接安装单 JAR；`BundledCore` 校验 manifest 与文件 hash 后释放到宿主 system 缓存，修复缺失/损坏文件，拒绝符号链接。Bridge 启动与接入包导出使用同一内置资源，不依赖 JAR 旁目录。Node、SDK和可选模型仍由宿主与本机提供。
- `ToolDiscovery` 与 Bridge 复用 Node22+ 发现逻辑；安装启动后由有界后台队列识别实际路径与版本，显式路径失败不回退。设置可重新识别，结果不代表模型连接已经验证。

## 必须保持的行为

- 任务状态仅 `queued/running/completed/incomplete/failed/cancelled`，Bridge 连接状态独立。取消终态不得被迟到结果覆盖。
- 工作台保留历史与对话；800逻辑px及以下收起历史为抽屉。任务历史/新会话/组件文档/设置使用 ToolWindow 原生标题栏，OHMate组件通过 `DONT_HIDE_TOOLBAR_IN_HEADER` 保持四入口常显，不修改IDE全局悬停设置。设置、组件文档为全宽二级页，指南、报告阅读/Evidence和文档详情提供统一图标返回；返回保留草稿、任务与阅读位置。设置分模型/工具/记忆/规则/关于五个Tab，模型页顶部新增，卡片独立编辑/删除，DialogWrapper确认后即时保存，无页面底部保存或返回操作。首页欢迎组在正文视口水平居中，480逻辑px限宽下换行高度必须保留全部六个入口。结果按自然内容高度展示，单一正文滚动，底部固定输入区；字体、离线SVG图标与间距跟随宿主主题/缩放。新任务只重置草稿与引用并撤销未完成文件引用加载，不清空或隐式取消服务历史。
- 输入 `/` 自动过滤白名单命令，`@` 后台查询工程内ets/ts/json5/md文件；候选不抢输入焦点，支持上下键/Enter/Esc。选中的命令和文件在输入区使用可移除标签，移除撤销加载世代并同步原文引用。文件查询不跟随符号链接、跳过依赖/构建目录，并有数量、遍历和引用大小上限；加载回EDT核对世代，执行重核文件版本与hash。普通文字不执行Shell。模型选择与发送同一行右对齐，选择器最多160逻辑px；工程产品、配置/接入/同步/构建从工具Tab或命令进入，原生扩展菜单不添加工程操作与文件/Evidence入口；跨工程仍按宿主窗口隔离。
- 命令标签与输入正文同行；Enter优先确认候选，否则发送，Shift/Alt+Enter换行，Ctrl/Meta+Enter仍可发送。IME组合输入及同次候选提交不得误发送。尺寸测量不得改变子控件bounds；设置页签使用换行布局，避免DS-261滚动页签包装器在隐藏页面上递归验证。
- 界面由 DynamicBundle.getLocale 识别宿主中文/英文，文档请求透传 zh-CN/en，固定报告字段使用双语，源码、说明与Evidence原文不强制翻译。
- 工程扫描显式 scanScope=project，单文件/自动扫描为 current-file。九维覆盖嵌套、状态粒度、通用属性、页面静态风险、组件规范、依赖质量、ohpm静态体积、多语言、深浅色；通用属性从当前SDK声明取证。未保存配置/资源通过qualityFiles身份参与；资源、锁文件和HAR/HSP变化使报告失效，发布和定位的磁盘核验在后台，EDT再次核对文档与任务世代。真实Trace/帧率、最终HAP、翻译语义、漏洞许可证与设备对比度未采集时明确missing，不以静态检查替代。
- 规则0.2.1新增渲染求值的JSON序列化及真实导入fileIo/@ohos.file.fs同步I/O风险；事件回调不算渲染，同名本地业务对象不据名称判API，key序列化独立计数。仍不展开跨方法/跨文件调用链，也不据静态风险推断真实耗时。
- 布局状态改变必须使JLayeredPane自身失效；换行高度按当前视口宽度计算，不读取旧子组件行宽。设置BoxLayout统一左对齐，弹性内容不拉伸快捷入口；历史、风险和文档目录列表复用渲染组件，不能按每次渲染创建组件。
- WrapLayout 与自然文本宽度测量读取 WorkbenchScrollPanel.measurementInsets 的声明留白，不读取 JBViewport 包装边框；包装 getter 在缩放时会同步失效正在计算的 BoxLayout。保存原 EmptyBorder 对象以保持动态缩放，正常 revalidate 不受抑制。
- 文档提取配置components/utils根中的全部组件声明和公开函数、箭头/函数表达式、公开类方法/函数字段、工具对象方法；未导出组件保留只读契约。HTML采用离线静态站点目录/锚点/参数表/示例，动态文本转义，无脚本或外部资源；二级页提供空提示生成、目录搜索、详情和浏览器HTML预览。泛型/动态调用、对象展开和外部重导出逐项记录missing，不伪造安全示例或全量完成。
- 文档目录支持全部/组件/方法与搜索组合；function/method统一归入方法。HTML正文按组件和方法分区，签名和示例使用转义后的离线词法高亮；高亮后可逐字还原原文，不能执行代码。
- DevEco生成的`.preview`缓存不参与Core/IDE源码发现、文档提取、Agent读取/搜索、文件候选或示例编译副本，也不使业务源码报告失效；真实`src/main/ets/ohmate_examples`仍属于可编辑源码。
- 原生Preview由`ComponentPreviewPlan`从当前报告的安全示例生成，独立写入`src/main/ets/ohmate_examples`并支持原生Undo。组件使用静态`@Preview`；方法使用独立`@Entry`页面，点击示例按钮才调用真实导出并显示基本类型/Promise结果，错误可见。类数组参数使用空数组，Object/数组返回由编译器推断类型并以String展示；未知或未声明返回类型明确unsupported；不自动添加Mock或运行Ability生命周期。拒绝过期报告、未保存来源、冲突示例和符号链接。`NativePreview`仅调用已核对的宿主公开PreviewManager方法，后台运行、120秒超时并可取消；恢复的Previewer若未触发自动任务，后台短时核对实际状态后启动预览，已匹配的宿主任务不重复启动。原生FINISHED状态与实际设备验证分别记录。
- 文档生成进度、失败、取消与空结果在文档页直接可见，生成中禁用重复操作，失败保留旧目录。原生HTML通过可换行文本视图完整展示长签名，动态缩放下拉框和二级页标题/操作栏按当前比例重新取尺寸，不缓存旧高度。
- 契约详情中的示例正文为空或空白时展示示例 `reason`，保留泛型参数无安全示例值等完整原因；不能用空代码框替代不完整说明。报告与离线HTML的 `missing` / `unsupported` 状态保持一致。
- 工程记忆与规则每项最多16KiB，用户手动编辑、分别启停；作为脱敏的Crash建议和Agent上下文，输入身份含上下文hash，与事实、候选及Evidence分离，不能修改确定性规则或跳过权限/验证。使用TRAE实验通道时，启用的上下文随当前请求交给CLI，设置页明确说明。
- 按钮首选尺寸由文字、图标和显式内边距计算，避免宿主按钮UI额外最小尺寸。参考圆角是CSS半径，Java2D使用两倍直径参数；HTML阅读开启W3C长度单位，避免字体被旧HTML单位放大。
- 图标优先使用宿主AllIcons，保持深浅主题与缩放；发送箭头使用白色染色。输入框保持多行与候选键盘逻辑，圆角模型选择器右对齐；输入、模型选择或发送获取焦点时高亮输入框边缘，离开输入区恢复，布局尺寸不因焦点改变。
- Bridge 启动和 stdio 写入使用有界后台队列，调用者不等待；重试增加请求世代，旧启动异常不得清空新请求。
- 未保存 Document 原始文本也分析。范围为 UTF-16、零起点、左闭右开；hash 前后不归一化换行。
- Document/配置/文件身份变化立即失效。发布结果前再核对 revision、hash 与环境版本。
- 全局Document监听、VFS事件、源码归属与未保存配置快照使用一致的工程相对路径范围；其它工程和`.hvigor`等生成目录变化不能取消本工程任务或使当前报告失效。本工程真实配置修改仍立即失效。
- 配置检查与接入预览先在后台刷新VFS，再冻结输入世代和读取快照，避免ohpm锁文件的迟到刷新取消后续接入。仅预备刷新中的当前请求免于该刷新取消；文档编辑、预览生成后的变化及显式取消仍生效。
- VFS刷新可能通过FileDocumentManager重载缓存Document；以当前SDK的`ExternalChangeActionUtil.isExternalDocumentChangeInProgress`识别该同步重载，应用同一预备阶段边界，不把所有Document修改视为外部重载。
- 工程磁盘质量输入重核原文字节 hash；已保存 Document 的 LF 显示表示与磁盘换行表示分开核验。未保存快照保持原始 Document hash；不归一化输入身份，不把缓存正文当作磁盘未变化的证据。
- 单次分析保持快照 Document 可达，发布或取消后释放；缓存只保留文本与身份，不能依赖弱 Document 缓存跨越 GC。
- 资源 Finding 的后台准备结果持有 Document 到 EDT 核验并打开文件；仅返回文件和正文不足以跨越 IDE 弱缓存回收。
- 所有类型任务共享 100 条终态历史容量；保留 queued/running，后台队列16、Bridge请求16、debounce128、工程文件5000和快照4MiB。
- 工程发现和分析共用一个立即可见的任务；发现前、遍历和快照阶段检查取消，取消后不得创建接替任务或发布旧结果。
- UI、Inspection、读锁与写锁中不等待外部分析。Inspection 仅消费有效缓存；空缓存不是无问题。
- 修复仅 `safe-local`；预览纯文本、无文件/进程/模型副作用；执行重核原文与版本，使用原生可撤销命令。修改、Undo/Redo 后复查。
- 工程接入先预览，最小结构修改；升级/撤销保留用户冲突。质量检查与 Kit 独立。
- 随附包由 `build:node` 先生成Core/Hvigor，再按源码/工具版本/插件身份调用官方CLI构建真实HAR，最后生成manifest哈希；原生导出和`restore.mjs`校验原字节。质量与Kit接入独立，Kit通过`kitModules`选择真实模块，空数组仅移除Kit、未传保留现有Kit。受管理范围为hvigorfile.ts、.ohmate/hvigor-plugin.cjs、.ohmate/integration.json、.ohmate/ohmate-debug-kit.har、ohmate.config.json5、真实模块oh-package.json5和单Entry启动页/专属辅助源码；无IDE事务日志为.ohmate/recovery.json。仅HAR允许规范base64，单文件1MiB、日志/计划6MiB；JSON5和现有页面仅修改受管理片段，保留注释和其它属性、冲突拒绝覆盖。
- Debug Kit发行物为API26 byteCodeHar（debug=true），随JAR和导出包提供；选中模块全部消费产品的target/compatible API须>=26，不自动提高工程API。Hvigor在内存中设置runtimeOnly和BuildProfile，并在release排除。接入计划对唯一Entry/唯一字面量loadContent/单V2页面/简单根容器生成受控动态加载、窗口挂载、返回和异步销毁；导航、复杂生命周期或不明确入口显示手动接入。页面片段和`src/main/ets/ohmate/DebugKitStartup.ets`进入整体Undo/恢复，入口与pages清单作为只读原文前置条件；升级撤销保留业务正文和用户冲突。`pnpm verify:kit-startup`验证自动生成代码的Debug/Release编译及字节码排除；`pnpm verify:har-consumer`删除Kit源码模块后独立消费随附HAR。二者不替代设备验证与行为/体积证据。
- 自动启动不强制设置enabled；Overlay的可选activationEntry提供首次及停采后的显式启用入口，后台/隐藏页/销毁均隐藏。系统窗口ID使用`window-`前缀满足Kit标识契约，保留真实ID。`pnpm verify:kit-startup-device`在签名临时副本验证自动启动、停采重启、返回/退出、Release同源码无HAR基线零增量与五层门禁；不得绕过缺失设备证据。
- Hvigor缓存身份包含ETS languageVersion与完整sdkVersion；同语言版本不能复用另一个SDK快照结果。
- Hvigor独立构建策略读取qualityChecks/debugKit，OHMATE_DEBUG_KIT仅auto/on/off；release或生产映射不能强行开启Kit，生产product禁止debug。真实子节点afterNodeEvaluate内变换dependencies/runtimeOnly/生成布尔字段；HAR目标配置使用config.buildOption。当前官方ohpm会更新模块锁文件中的Kit条目，插件不手工回写锁文件或配置；其余输入不变单独验证。
- 受控加载从BuildProfile具名导入DEBUG/OHMATE_DEBUG_KIT，在同步外层分支内使用变量动态import/Promise；async隐式异常区域会残留加载指令。标准HAP/HSP打包后、签名前执行ReleaseGuard，读取有效图、ZIP资源和SDK反汇编；行为/体积证据必须绑定产物contentHash、策略identity和原始文件hash，缺少任一层返回incomplete并阻断。设备证据由独立验证产生，不能自动编造。
- Hvigor发行CJS工厂在daemon再次配置时核对自身hash，升级只重新加载自身整包，防止使用缓存旧策略。IDE工具设置保存debug/release与auto/on/off，构建与同步使用同一设置；缺少release证据显示未完成。
- 原生接入不静默保存已有hvigorfile.ts、JSON5和ETS Document；一个GlobalUndoableAction管理源码、配置、HAR整次事务，避免LocalHistory重复恢复。未保存ETS/页面清单通过sourceFiles参与启动识别；只读入口输入也在后台/VFS/EDT核对，计划hash包含这些前置条件。初次应用先持久化同格式recovery.json，中途异常保留日志；不把模拟部分写入当作断电验证。构建入口拒绝未保存工程文件，源码/配置在执行期间变化时不能宣称当前构建通过。Commit默认advisory，显式block才阻断；真实宿主异步CommitCheck、legacy回调和Commit面板检查通过，只运行Vcs.RunCommitChecks.Executor，不执行Git提交。
- 接入/恢复报告与确认弹窗对机器文件展示原始字节数和SHA-256；业务源码预览保留换行并限8KiB/80行/每行300字符，截断明确标注。报告页复用后台有界投影，不再次把恢复日志或HAR编码全文送入Swing排版；完整原文保留在JSON导出。
- 默认模型只允许 loopback，禁止远端重定向；独立TRAE CLI实验通道默认关闭，启用后可在输入区选择，CLI负责认证与模型连接。凭证不进入插件设置或日志；stdin传脱敏上下文，临时空目录、只读sandbox、禁原生工具、结构化JSONL、45秒单轮超时、进程组取消；CLI非致命提示不等于失败，必须收到完整模型结果和turn.completed。
- TRAE通道同时供Agent与Crash消费；Crash注入只读模型传输，Core仍校验候选/引用/schema，不依赖Bridge。Crash创建与重试使用当前活动模型/开关，不复用旧provider；CLI发现包括trae-cli、traecli和traex。远程可变模型名不能作为独立评测的固定权重身份。
- TRAE连接测试重试重新核对当前开关、路径和模型，关闭会取消在途进程；旧请求中的enabled不能恢复权限，重新启用后方可发送。
- Agent循环由Bridge编排，Core只提供确定性能力。每Bridge同时一个Agent、最多10轮/180秒/100000字符上下文，12条有界历史；受限工具覆盖知识、源码读取/定位、配置、单文件扫描/文档和已有日志的构建/性能/Crash分析。模型不能执行Shell、写源码、安装或变更权限；修复仍通过原生预览与可撤销路径。诊断工具拒绝模型编造的日志；源码变化、伪造引用、重复工具、超限均显式不完整。
- 知识打包由scripts/build-knowledge.mjs读取OHMATE_SKILLS_ROOT（默认工作区.trae/skills），仅相关Markdown、跳过依赖与符号链接、内容去重；每文档压缩后生成knowledge.json.gz，单包24MiB/解压100MiB上限。检索保留来源、类别、原文行号、hash和版本；Skill指导与引用原文分开标识，资料不能授权工具。精确错误码未命中时只能给相关资料并声明缺失。
- BundleExporter按原始字节校验哈希，兼容知识二进制资源；Core缓存仍需校验/修复，禁止把二进制解码成字符串计算hash。会话工具步骤可折叠，用户/助手历史在同一结果滚动区域呈现；取消终态和同输入重试沿用QualityTask身份。
- 接入磁盘核验、日志落盘、VFS刷新、完整原文读取、预读Document与新文件类型识别在后台准备，避免创建侧文件时在EDT冷加载宿主语法库；EDT按VirtualFile身份/版本/长度与Document原文重核，禁止在初次事务和Undo/Redo校验中读取VFS完整内容。每次成功写入更新事务版本，保存hvigorfile后仍允许Undo；侧文件外部变化保守拒绝。日志移除回后台。应用完成只代表文件接入；自行保存后独立依赖同步，前阶段失败/取消/输入变化不显示同步可用。
- 依赖同步使用当前Studio Node调用pm-cli.js install --all，再hvigorw.js --sync，不静默保存、不持写锁等待；构建与同步共用有界任务和进程取消。
- 本机真实模型验收使用固定Qwen2.5-1.5B-Instruct/Apache2，既有PyTorch/Transformers和临时venv的MIT LMFE0.10.6核心token筛选，仅约束JSON语法，保留模型原文；不进入产品依赖或ZIP，不等于独立质量指标。
- 导入包仅数据；校验 schema、大小、路径、解压上限与哈希，拒绝越界与符号链接。
- Crash导入同时支持旧schema1.0 Case/单日志ZIP及Debug Kit schema1问题包。先以有界中央目录选择格式，再按各自冻结限额读取；Kit为16MiB ZIP/8MiB附件/32MiB解压/32项，旧格式保持2MiB日志/8MiB ZIP/100倍压缩率。Kit附件逐项CRC/SHA与manifest校验，会话/Crash的bundle、build、session、时间及落盘身份一致后才关联；多Crash要求在Kit选择后重新导出，零Crash只读展示轨迹并明确缺失。报告证据hash绑定整包，时间线最多200条/单条2000字符，截断明确记录；附加文件不执行、不落地解压、不自动送入模型。
- 归档在工程 `.ohmate/runs`，最多 100 份有效报告，项目身份/内容 hash 核对；损坏记录排除，历史不恢复到 Inspection 或门禁缓存。原生阅读使用转义 Markdown 子集和契约表；完整HTML仅离线导出或本机浏览器预览。ArkTS组件示例只在用户触发原生DevEco Preview入口时加载，归档报告不可用作生成预览依据。
- 原型只作为交互参考；合成集、构建成功均不能替代真实宿主、独立指标或官方验收。

## 验证与交付

- 修改前读取最近 `AGENTS.md`、工作区状态与相关 diff。保留当前两份未跟踪 IDE 文档。
- 核心规则、协议、失效、修复、接入恢复采用行为测试先行；UI 文案不补镜像测试。
- 每任务按任务清单保存原始证据后才能勾选；当前宿主与真实本地模型已验，最低支持宿主与独立评测保持未完成。
- 实际命令随实现更新 README；尚未实现的任务入口必须失败。临时调试脚本与输出放仓库外，长期验收证据在 `docs/acceptance`。
- 本次已授权开发、构建、安装到本机 DevEco 并验证。未授权 Git 提交、推送、合并或对外发布。
- `pnpm verify:examples` 当前开发入口使用真实 API26 fixture，在临时副本编译全部声明支持示例；日志在 `build/example-verification`。通过不等于宿主操作或完整 IDE 验收。
- `pnpm test:integration` 检查接入/缓存；`pnpm verify:hvigor` 使用真实官方 wrapper 在临时工程验证四任务、缓存、示例、质量阻断与 assembleApp；结果在 build/hvigor-verification。
- `AGENTS.md` 只保存当前事实，不累计任务流水账；任务状态见 `OHMate-IDE-MVP任务清单.md`，长期证据见 `docs/acceptance/README.md`。
- `scripts/host-verification` 独立验收插件不进入发行ZIP，仅在显式临时目录启用。`verify-host.mjs`/`verify-host-lifecycle.mjs`调用真实Swing/PSI/Document/Undo并留证，不把协议测试服务器作为真实模型。
- `scripts/verify-host-edges.mjs` 验证真实提交回调、过期修复/接入、构建取消、Evidence、设置、Crash源码、键盘和窄面板；提交范围由测试接口提供，没有实际Git提交。
- `scripts/verify-host-ui.mjs` 验证260–1200px输入与下拉边界、800px历史断点、键入/和@候选/键盘/引用、草稿/历史、确切任务取消、同种重试、文档空生成/搜索/详情/HTML预览、二级设置/工具/多模型/记忆规则/即时保存与取消、深浅主题、缩放及单滚动。Harness使用稳定组件name、真实visibleRect、独立可见按钮与ui字段；有界富文本快照不能作为长历史后的唯一操作选择器。
- `scripts/verify-host-polish-panels.mjs` 独立检查真实 Swing 面板、原生表单弹窗、引用移除、富文本与缩放；`verify-host-polish-quality.mjs` 检查工程九维、未保存资源/清单、资源导航与过期拒绝，并支持 OHMATE_UI_ENGLISH=1 验证英文设置/HTML。面板程序操作不替代解锁后的前台鼠标、键盘和读屏验证。
- UI验收可用 `OHMATE_UI_SKIP_COMPLETIONS=1` / `OHMATE_UI_COMPLETIONS_ONLY=1` 独立记录页面或候选范围；分范围通过不能替代完整验收。候选测试要求真实前台窗口和输入焦点，宿主未激活时保留未验状态，不绕过生产焦点守卫。文档异常恢复和控件visibleRect/缩放尺寸也需核对。
- macOS隔离实例启动变量按当前 `product-info.json.envVarBaseName=DEVECOSTUDIO` 使用 `DEVECOSTUDIO_PROPERTIES` / `DEVECOSTUDIO_VM_OPTIONS`；项目路径规范化为同一真实路径。内容销毁边界测试后先关闭并重开项目，再运行后续宿主脚本；多个脚本不得并发写入同一 `command.json`。
- Harness `focus-style` 仅向独立验收面板投递焦点事件以验证绘制，不改变窗口实际焦点；其截图不得用作前台键盘/鼠标通过证据。
- `scripts/build-kit.mjs` 在独立源码副本调用官方CLI生成发行HAR，保存到`build/kit-distribution.har`；不使用开发工程的HAP/Preview/ohosTest增量产物。缓存身份包含复制输入、CLI版本、Hvigor包及构建脚本，命中时再次核对HAR原始hash。Gradle跟踪HAR源码与配置，不把开发目录的HAR作为发行输入。
- API26编译器在资源转换时改写共享moduleName，HDS导航生成读取该值。DebugPanel在组件前声明实际使用的Resource常量，固定资源与导航转换顺序；仍由ArkUI解析动态语义颜色，不缓存具体色值。移除或移动此声明须重新执行干净重建与主题设备验证，不能修改SDK或归一化字节码。
- `scripts/verify-repro.mjs` 从干净源码副本与锁定离线依赖重建ZIP并核对身份；副本来自未提交工作区。官方HAR包含归档时间/所有者和SourceMap键顺序差异，验证逐包原始manifest、完全一致的字节码/资源/声明与SourceMap数据；不修改官方产物，不宣称ZIP字节相同，其余JAR/分发条目逐字节相同。
- `pnpm verify:ide` 核对实际发行包、原始验收证据和36项状态；未完成项返回incomplete/exit1，不以打包/单测通过替代整体验收。
- 仓库维护与打包见 `docs/maintenance.md`；`pnpm clean` 仅清固定生成目录，默认保留依赖、`dist`、证据和接入恢复日志。构建/重建临时副本必须在成功与失败时回收。
- 大型验收JSON由 `pnpm archive:evidence` 无损压缩并按原始SHA去重，映射为 `docs/evidence-archives.json`；验收读取使用 `scripts/evidence.mjs` 返回原文。不能修改原哈希或把历史证据换绑新包。
- `scripts/verify-kit-overhead.mjs`通过相同业务页面、关闭面板的五阶段停采/开启对照测量采集增量，读取进程CPU计时与RSS，官方NDK探针仅查询时钟tick并在结束清理。预算先冻结，结果不代表Kit加载、全量内存归因或官方性能认证。
- `scripts/verify-host-docs-preview.mjs`使用独立Harness的公开JCEF DevTools接口捕获真实Preview PNG，并核对实际DOM complete、Canvas及示例路径；窗口式浏览器不支持普通createScreenshot。最终组件内容另作视觉核对，不把浏览器截图当作前台输入证据。
- `scripts/verify-host-realtime.mjs`在自有正反例副本验证未保存Document自动缓存、Inspection、安全修复及Undo/Redo复查，不显式发起扫描。自动任务不替换手动报告栏，验证应读取当前缓存资格与实际Inspection；结束恢复Document，不静默保存源码。Harness的Profiler捕获和导入仅验证自有CPU文件，动作成功不代表解析完成，浏览器证据须移除设备标识。
- `scripts/verify-kit-overhead.mjs panel|web`在持续采集下验证面板/控制台的成对增量；Web表单点击前等待几何位置稳定。`scripts/verify-kit-loading-overhead.mts`比较同源码debug构建的Kit排除与初始化停采，包含Demo注册资源及调试控件，不能宣称纯代码加载归因。三类预算均在运行前冻结，禁止用测量结果反向调整阈值。
- `pnpm verify:knowledge` 根据 `OHMATE_REFERENCE_ROOT` 或工作区专项Skill引用核对来源内容hash、原文错误信号、独立机制计数及逐项必要证据；文档复核不等同独立质量指标。
- 当前规范路径fixture的原生主路径、真实ohpm→Hvigor同步、异常/取消/输入变化与候选内容升级通过。旧别名路径fixture的双工程根和外部依赖同步失败保留为既有宿主问题，尚未完成同工程根因对照，不据新fixture成功宣称旧问题已修复。
- `docs/acceptance/IDE-host/performance-budget.json` 是运行前冻结的内部预算；当前宿主冷Bridge、20文件请求、原生事务、276文件真实业务源副本和自有Bridge RSS通过。数据不代表业务正确率或官方性能指标；最低支持宿主未取得。实际隔离宿主中途退出恢复通过，物理断电未验。验收路径使用toRealPath统一 `/tmp` 别名；只影响独立测试工具。
