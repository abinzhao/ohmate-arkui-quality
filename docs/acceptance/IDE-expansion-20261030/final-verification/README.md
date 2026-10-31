# 扩展集成验证

当前完成57项[实现对账](../../../runtime-kit-accounting.md)。隔离副本已取得官方调试签名，原生平台14项与多组Demo实际交互已通过；完整F1–F12及IDE验收仍未全部通过。

当前候选ZIP为`0b4a8457b5d80131b60de222ed071b3407037230d0beeae17cce079afe2c48a5`，HAR为`4eac27fed27a56b93bf275163bce3105cf92d82535dcd71a508376a1a115d9ba`。当前结论见[候选验收报告](./candidate-report.md)：234项自动测试、14项原生平台、8项设备生命周期通过；[干净重建](./budget-repro.json)、[双安装](./budget-install.json)、[原生接入](./budget-host-integration.json)、[独立HAR消费](./budget-consumer.json)、[无IDE导出包](./budget-bundle.json)、[自动入口设备](./budget-startup.json)、[Release五层](./budget-release.json)通过。[七组页面](../../../evidence/c25bbebabaa1af3c9ee2ad821af39a7eb914c08abcd25918ae6504b019ac278a.json.gz)与[Preview实际像素](./budget-preview-review.md)在软件渲染隔离宿主通过，不能代替锁屏阻塞的前台输入。

当前修复超预算后永久暂停快照的问题，[48项Kit行为测试](./budget-kit.log)通过；连续3次健康采样才恢复，保持降频，异常/停采/再次超限中断计数。此前Demo的[采集](./budget-collection-overhead.json)、[原生面板](./budget-panel-overhead.json)、[Web](./budget-web-overhead.json)五阶段成对测量通过其原冻结预算。

最新消费Demo的测试区延迟到首次启用后构建，停采保留控件；[初始化复验](./controls-sticky-loading-result.json)通过，RSS增量9734144/7452672bytes。[采集复验](./controls-sticky-collection-result.json)仍失败：首次RSS增量17108992bytes，超过冻结16MiB上限331776bytes。两版显示调整未消除首次启用增量，停止继续试改；[状态合同及全部失败](./controls-review.md)保留。HAR产品与发行包未变，旧Demo设备证据不自动换绑。此前Release候选与同源码无HAR基线均124104bytes，增量0。

最新Demo的[生命周期9项](./controls-sticky-lifecycle-result.json)、[入口7项](./controls-sticky-entry-result.json)、[网络与HAR8项](./controls-sticky-network-result.json)、[大字体横屏及恢复5项](./controls-sticky-display-result.json)通过，共29项。显示脚本使用实际Scroll边界，并在核对标题前恢复其可见位置；原高度、字体、唯一点击与恢复断言未放宽，所有失败保留在状态合同中。

最新Demo的[Release设备7项](./controls-sticky-release-result.json)与[标准五层Guard](./controls-sticky-release-guard.json)通过；候选与同源码无HAR基线均165861bytes、解压164421bytes，[增量0](./controls-sticky-release-size.json)。[Debug已恢复](./controls-sticky-demo-cleanup.json)为local、竖屏、停采，[测试服务与转发已清理](./controls-sticky-service-cleanup.json)，正常宿主未重启。

[最新新进程Heap采集](./controls-sticky-heap-result.json)611ms后仍返回`HEAP_FILE_LIMIT_8MIB`，format/path为空；此前[1201ms结果](./budget-heap-result.json)保留。未取得可供Profiler导入的合规快照。[当前门禁](./controls-sticky-ide-gate.json)19/20、33/36；完整UI证据仍绑定上一ZIP，最新Demo采集预算另有失败。最低宿主、独立双80%及完整设备矩阵缺口未勾选。上一候选的测试、初始化及页面范围见[历史报告](./loading-final-candidate-report.md)，未自动换绑为当前包。

## 历史阶段证据

以下记录保留各轮源码、包身份、失败与修复结果；其中的“当前”和“待完成”仅描述该轮状态。最新结论以候选验收报告和验证索引为准，不将旧包证据自动换绑为当前包。

[延迟初始化生命周期45项](./lazy-lifecycle-tests.log)与类型/依赖边界检查通过。停采启动不读取设备信息，首次启用在串行生命周期中取得信息；面板首次打开才创建并保留后续导航/滚动状态，系统模块按需加载。[首次信息与显式刷新](./lazy-info-result.json)、[HTTP与Mock](./lazy-network-result.json)、[Web页签及卸载](./lazy-web-result.json)设备回归通过。官方Lint未报告缺陷，但其Files checked=0不作为覆盖证明；官方实际HAR/Entry编译另有记录。

[五阶段延迟初始化测量](./loading-lazy-before.json)仍失败：RSS增量22136832/16662528bytes，第一组超过冻结16MiB。进一步推迟面板模块与Picker的[下一轮](./loading-panel-lazy-interrupted.json)在第五次启动未取得前台窗口，结果不完整，前四阶段不可当作通过。当前修改尚未打入发行ZIP。

[环境恢复8项](./environment-recovery-result.json)通过：实际HTTP成功、环境事务清缓存、Preferences跨进程恢复以及故障地址真实请求均有设备证据；[恢复页面](./environment-recovery.png)保留。测试结束恢复local环境与停采，范围为API26模拟器。

[Web反向回调日志](./web-reenabled-before.log)确认关闭成功后，旧Toggle的isOn回写会在busy解除后重新触发onChange并挂载。V2 `PanelSwitch`在用户操作时同步draft，外部同步不再发出重复操作。去除插桩后，[五阶段Web测量](./web-overhead-fixed.json)通过：两组CPU增量−0.274/−0.115个百分点、RSS增量−1867776/−342016bytes；保留负差值，不推断优化收益。连续布局确认stopped、页面vConsole移除，见[修复截图](./web-switch-fixed.png)。此组绑定新源码及HAP，发行ZIP尚待重建。

当前ZIP新增[原生Preview四项检查](../../../evidence/c926abc1b89ac3701132a4945964df7c5528263c0e5f714369ccc18a8740955c.json.gz)及[实际渲染画面](./preview-pixels.png)，组件文本“质量状态”与默认参数相符；取证API、DOM/Canvas及范围见[画面核对](./preview-pixels-review.md)。[原生面板成对开销](./panel-overhead-result.json)两组CPU增量0.253/0.553个百分点、RSS增量126976/2437120bytes，均满足预先冻结的内部预算。Web开关复测未关闭的[失败记录](./web-overhead-before.json)保留，继续定位；未将局部测量替代完整开销。

[初始化开销实测](./loading-overhead-before.json)失败：同源码debug构建的Kit排除与初始化停采对照，CPU增量0.029/0.065个百分点，RSS增量48832512/46790656bytes，超过冻结16MiB内部预算；包含Demo资源注册及调试控件，尚未归因。[Web第二轮](./web-overhead-stable-before.json)在等待几何稳定后仍未关闭，[原始节点](./web-toggle-before.json)为enabled/checked=true；开关问题待定位。未通过项不计入性能达标。

当前ZIP为`003b1712d0e991c107d7e6d9070fadd7333fa181d196d9afe24ab64e6800dee2`，HAR为`c4179c7f…`。[干净重建](./resource-heap-repro.json)、[双安装九文件](./resource-heap-install.json)、[原生接入三项](./resource-heap-host.json)、[无IDE包五项](./resource-heap-bundle.json)、[HAR消费三项](./resource-heap-consumer.json)、[工作台页面七组](../../../evidence/d9c26f91b60d53555aadfc91e0885414e73200daec75e1b065884158e0f3d5db.json.gz)与[Preview状态三组](../../../evidence/e22fece6a2c61a03e496e3ca3a44700f95f1888742e7b41bf7368faee3ee45f7.json.gz)通过。[150项JS/Kit](./resource-heap-regression.log)、[65项Kotlin](./resource-heap-kotlin.log)、[15项接入/策略](./resource-heap-integration.log)、[14项原生平台](../runtime-device/heap-native-result.json)通过。新增真实Heap保留/拒绝测试和成对采集开销实测，边界见[设备记录](../runtime-device/README.md)。[总门禁](./resource-heap-ide-gate.json)仍19/20、33/36：完整前台输入证据未更新，页面七组不能替代；原始Heap成功/Profiler、Preview实际画面、最低宿主和独立指标仍未验。

候选ZIP `f06be87ae6a1a1999a8ace12457b1a5540c6d898d330f2c3493ba81c7cdae63c`的[干净重建](./panel-resource-repro.json)通过，包含49项HAR内容、完整字节码和其它JAR/分发条目的逐字节核对。DebugPanel在组件之前声明实际使用的主文字Resource，固定API26资源转换与HDS导航生成顺序；三次独立源码副本的对照构建亦一致。官方daemon/parallel/performance选项对照仍有差异，因此未改构建配置。SDK、字节码及验收阈值均未修改；[44项Kit行为测试](./panel-resource-tests.log)与[类型/边界检查](./panel-resource-check.log)通过。设备主题与当前候选安装验证另记，不沿用旧包结论。

此前候选ZIP为`9d929ed0f5a17849e4567e99e52519305cf0b351d304127a06cb0088f85fbd17`，HAR为`dfb037d8…`。[自动启动设备五组](../runtime-device/startup-activation/result.json)、[Release五层](../runtime-device/startup-activation/release-report.json)、[原生整体接入三项](./activation-host.json)、[工作台页面七组](../../../evidence/86e2aae4ce0f3d6412d2cfead75ab0aa4f87923e93b225975a43e3f5ceb2ead2.json.gz)、[独立HAR消费](./activation-consumer.json)及[两套安装九文件](./activation-install.json)通过。停采启动不再覆盖enabled，使用显式激活入口；真实数字窗口ID增加`window-`前缀。接入/策略15项、Kit44项与类型检查通过。

[Preview三组](../../../evidence/cb1afc9288bc3709512c82873d915465f0fba12a4ff7b5d94cf4f9b5631495c5.json.gz)包含组件/方法过滤、真实PreviewManager FINISHED及260–800px同行输入布局。Swing截图不覆盖嵌入渲染表面，不能将FINISHED表述为最终像素验收；桌面只读状态仍为锁屏，完整前台键盘/输入法未验。

此前[干净重建失败](./activation-repro-before.json)：仅`modules.abc`不同，612728与612712bytes。[生成代码差异](./activation-repro-before.diff)仅两处HDS导航moduleName在占位符与`debugkit`之间变化；SourceMap数据及其它HAR内容一致。当前SDK `addBundleAndModuleParam`修改共享moduleName，`ModuleSourceFile.processJsResourceRequest`再读取该值替换占位符；独立干净目录仍可复现。后续Resource声明顺序修复及重建证据见上文；检查继续拒绝不相同字节码，未修改SDK、编译产物或比较阈值。

当前包的[历史HAR升级四项](./activation-upgrade.json)和[无IDE导出五项](./activation-bundle.json)通过；首次新工程自动同步期间取消保留在[失败记录](./activation-upgrade-before.json)，稳定后同工程复验。CROSS-002/003已满足当前API26范围，最终整体验收仍受重建差异、前台输入、Heap/开销与独立评测等剩余项约束。

此前候选ZIP为`37b9c1de…`，HAR为`621f7d86…`。单Entry自动启动已加入接入计划：[真实Debug/Release三项](./startup-build.json)、[原生整体Undo/Redo三项](./startup-host.json)、[历史HAR升级四项](./startup-upgrade.json)、[接入/策略15项](./startup-regression.log)、[当轮干净重建](./startup-repro.json)和[无源码HAR消费](./startup-consumer.json)通过；Kotlin65及类型检查通过，[两套安装九文件](./startup-install.json)一致。

启动识别只支持唯一Entry、唯一字面量loadContent、单V2页面和简单根容器；保留已有同步生命周期正文，复杂导航/控制流提示手动接入。未保存ETS参与预览，入口与pages清单变化使计划失效。Release三层检查通过不代表完整生产验收，缺失的behavior/size仍阻断。首次新工程[信任提示](./startup-host-before.json)未进入接入测试；旧包升级新工程的[首次同步取消](./startup-upgrade-before.json)保留，宿主自动同步完成后同工程四项通过。

此前`b8a55c36…`候选的[独立发行构建](./kit-isolated-package.log)、[干净重建](./kit-isolated-repro.json)、[无源码HAR消费三项](./kit-isolated-consumer.json)及`2726fcf2…`候选的[Kotlin64项](./recovery-bounded-build.log)、[真实旧HAR升级四项](./current-kit-upgrade.json)和[同步恢复八项](../../../evidence/d01788603a733604c30fedf8dbca980c2881a8fe6eeae533021a2c4b929bdb4e.json.gz)均按实际包身份保留。

[跨工程失败](./project-isolation-before.json)确认全局Document事件误清空另一工程上下文；[缓存失败](./cache-scope-before.json)确认`.hvigor`刷新误使报告失效。统一工程范围过滤后，[双向隔离与缓存回归三项](../../../evidence/0228f89df4102c2c549e6db122328808656b87af9aebcad8507c7c438235cb26.json.gz)通过。升级的另一取消原因由[原始调用栈](./kit-upgrade-cancel-trace.log)定位为ohpm锁文件迟到刷新；配置检查/接入预览现在先刷新VFS，再冻结输入，预览后真实变化仍被拒绝。

缓存锁文件还会触发[Document重载](./configuration-reload-cancel-trace.log)，现在按SDK外部变更接口识别并沿用同一预备边界。[恢复界面冻结](./recovery-ui-freeze-thread.txt)由大日志正文排版造成；604282bytes机器文件改为236字符的字节数/校验值摘要，源码预览有界且明确标注截断，完整原文保留在JSON导出。当前同步、依赖故障、取消、冲突和大日志恢复八项均通过。

[干净重建差异](./repro-bytecode-before.diff)中，`modules.abc`为610908与610892bytes，SourceMap数据一致。生成的`DebugPanel.ts`仅两处HDS导航参数不同：`__harDefaultModuleName__`与`debugkit`；两份构建的模式、API、byteCodeHar及编译优化配置相同。当前SDK的`addBundleAndModuleParam`会在compileHar时改变共享moduleName，`processJsResourceRequest`又根据该值替换占位符。发行流程原来沿用开发目录的增量产物，现改用独立干净源码构建，开发HAR保持原样；没有修改SDK或编译产物。两轮独立构建均得到编译内容身份`efa9768c…`，字节码一致性检查通过，未放宽比较规则。更细的官方增量任务转换顺序未单独证实。

此前候选的源码回归、HAR接入、无IDE消费及设备到IDE证据分别见[回归日志](./current-code-regression.log)、[HAR接入](./current-kit-integration.json)、[无IDE消费](./current-bundle.json)和[设备到IDE](../../../evidence/4a884ec499a23da9e6fe8c10d62186c111a9be29088ed908515e07658026d58d.json.gz)。各结果保留实际运行时包身份，不自动视作最新ZIP全量验收。

[生产设备七项](../runtime-device/release-behavior/result.json)与[标准五层Guard](../runtime-device/release-behavior/release-report.json)已通过：同内容签名基线实际运行，Kit存储及采集文件未变化、无调试入口，业务计数/前后台/重启可用，体积增量0。[组件回调](../runtime-device/component-observation-result.json)也已验证实际布局/绘制和停止订阅。CROSS-001本项完成，其余跨包依赖仍在推进。[当前总门禁](./current-ide-gate.json)仍为19/20证据检查、33/36任务，未用专项通过替换完整工作台记录。

全新`project-ui-current`的[工作台页面七组](../../../evidence/bd40e7593052463ccae86e7c7ffd2c84c949f86ed0274d240073bcb54b5bd732.json.gz)已通过，绑定该轮历史ZIP：260–1200px、草稿/历史/取消、文档生成/阅读/失败恢复、设置保存/取消、深浅与100%–200%缩放。该次使用`OHMATE_UI_SKIP_COMPLETIONS=1`，不包含真实前台键盘/输入法；系统只读API再次确认`CGSSessionScreenIsLocked=true`，不将页面通过合并成完整工作台通过。

下表保留此前发行包的阶段证据，不代表后续修改后的最终包。最新[设备验收](../runtime-device/README.md)已增加13项原生平台测试、真实Crash包的Core/IDE/ArkTS同源验证、日志暂停/清空、设备信息/页面耗时及组件根高亮。旧“缺少调试签名”的阻塞已解除；前台输入、最终Preview、最低宿主、生产行为与独立评测仍分别追踪。最终索引与总门禁将在当前修改全部复验后刷新。

| 检查 | 结果与证据 |
| --- | --- |
| 原生平台与网络交互 | [设备验收](../runtime-device/README.md)：原生平台5项通过；HTTP/Mock/超时和HAR设备导出通过。真实运行发现并修复zlib计数读取、浮层命中、V2 Builder刷新、安全区及HAR请求头格式。41项同源测试与API26消费构建通过。 |
| 关闭TRAE通道、在途取消、旧连接重试、重新启用 | [三项宿主结果](./agent-revocation-1793385459516-result.json)通过。此前真实复现关闭后旧重试仍启动CLI；每次请求现在重核当前设置，不沿用旧enabled。 |
| HTML桌面、窄屏与方法锚点 | Chromium实际打开Hvigor产出的components.html；260/360/1440px的文档scrollWidth均等于视口；代码块不越界，四类语法色；方法锚点定位completionRatio，网络资源请求0。见[桌面](./docs-browser-1440.png)、[窄屏](./docs-browser-360.png)、[方法](./docs-browser-method.png)。 |
| 环境变量允许列表 | [39项同源测试](./runtime-environment-after.log)通过；[真实HAR与Entry编译](./runtime-environment-build.log)成功。默认空、最多16项，敏感名称读取前拒绝；路径/超限/系统缺失明示。 |
| 真实Hvigor回归 | [常规与缓存边界](./expansion-hvigor-final.log)通过；[10组Kit构建](./expansion-kit-final.log)通过，生产缺证据仍阻断。 |
| Kotlin回归 | [Gradle结果](./expansion-host-final-build.log)通过。 |
| 干净源码重建 | [结果](./result.json)通过编译内容一致性。官方HAR归档时间/所有者与SourceMap对象键顺序变化，所以原始ZIP哈希不同；字节码、资源、声明和其余JAR/分发条目一致，SourceMap全部字段/数组一致，各包manifest分别校验原始HAR。没有重写编译产物。 |
| Release体积基线 | [结果](./release-size/result.json)与[原始测量](./release-size/size-measurement.json)通过；同源码/依赖/API26/default/release条件下，两个HAP均156305bytes，内容均154865bytes，内容身份相同，增量0。[Guard报告](./release-size/release-report.json)四层通过，behavior仍missing，继续阻断签名。 |
| HAR接入冷启动与Undo/Redo | [23次采样](./kit-performance-after.json)通过，p95=35.52ms、峰值40.39ms，冻结预算未改。JFR定位创建新侧文件触发TextMate冷加载；新文件类型识别移到后台准备。 |
| 构建模式与Kit请求设置 | [六组设置组合](./build-options-result.json)通过即时保存/离开后重载；真实策略另由Kit构建验收。 |
| 最终多轮Agent与TRAE连接 | [五组宿主结果](../../../evidence/3f80812e4f8e0e713196b73b5ddad8248dcc16971f3fba29b01a0364b5c15d87.json.gz)通过。多轮工具循环使用协议fixture，TRAE连接使用真实CLI，均不等于独立模型质量指标。 |
| 独立HAR消费与无IDE导出包 | [独立消费](./har-consumer-final.json)与[导出包](./bundle-final.json)通过。HAR源模块移除后仍能由随附字节码HAR编译消费。 |
| Preview文件边界 | [三项原生检查](./preview-file-edges.json)通过：生成文件全局Undo/Redo、冲突原文保留、取消终态。`rendered=false`明确该组未验证渲染。 |
| 源码与协议回归 | [最终回归](./final-code-regression.log)包含类型、Core、Agent、Bridge与Kotlin；[缓存失败证据](./preview-source-before.log)与[Preview恢复测试](./preview-fallback-build.log)保留。 |
| 最终原生面板 | [五组专项](../../../evidence/02ed4c715a984a2f8543d946a886ffbcbc35e5a445c5d66969470d327b0d33c6.json.gz)通过，绑定当前ZIP：260–1200px布局、引用移除/迟到拒绝、五页设置/弹窗保存取消、文档单滚动、深浅/100%–200%缩放。[整组脚本](../../../evidence/ffe9e6c62e4dabcf1c1f51531a9d3c1f5fc43351052dac4c03df1bb3d0c1589c.json.gz)仅前四组通过，模型校验提示的延迟显示曾导致断言失败；[实际提示](./ui-model-validation.json)存在，脚本已改为等待，整组没有补记通过。 |
| 最终安装与总门禁 | ZIP `4c5d82499f3bbf4cc41efd03819f524eea00b8f1bd8d73089f39e80fa748ae68`；用户与隔离9文件核对通过。`pnpm verify:ide`为19/20项证据检查通过、退出1：完整工作台UI记录仍绑定旧ZIP，未用新面板专项替换。IDE-034/035/036仍未完成。见[总门禁](./ide-gate-final.json)。 |

尚未完成：锁屏状态下的前台输入法/候选、原生Preview恢复后的最终渲染、最低宿主、HAR剩余交互/开销/原始Heap与独立80%评测。生产设备行为已见本次新证据，旧阶段记录不代替当前未验范围。

体积比较第一次相差308bytes，全部来自`pkgContextInfo.json`内hypium/hamock条目：候选接入会触发官方ohpm安装，而未接入基线没有执行安装。脚本现对两份临时工程先执行同一`pm-cli.js install --all`，保持同一依赖准备；零增量阈值未改变，也未修改产品排除逻辑。

[修复前23次采样](./kit-performance-before.json)的p95=30.47ms、峰值283.93ms，峰值超过冻结250ms预算。修复后结果独立保留，不覆盖该失败证据。

[Preview旧测试结果](./preview-edges-before.json)因编辑器打开时在磁盘移走文件，触发延迟VFS删除及`psi file is null`；按钮又从验收Harness的any模态调用，引出write-unsafe告警。测试改为VFS清理与非模态调用。干净工程随后完成原生编译和FINISHED；Undo后Redo需要全局文件上下文，不能使用已切换到其他文件的编辑器上下文。

[重启恢复失败](./preview-startup-before.json)显示可见Previewer不一定触发自动任务；现等待宿主实际任务，缺失时再显式启动。新增三项行为测试与64项Kotlin通过。[后续真实宿主结果](./preview-render-pending.json)编译成功但停在LOADING_FRONTEND，120秒取消，尚未验证最终渲染；当前桌面确认锁屏，不能据此确定渲染失败根因。

文档再次生成时发现`.preview`编译缓存混入组件列表；失败用例明确多出编译后的Card.ts。Core/IDE/Agent/文件候选与示例副本现在一致排除该缓存，真实源码示例仍保留。

[源码对账](./source-accounting.json)按任务开始快照覆盖的源码目录比较，忽略tar中的AppleDouble元数据，没有源码删除。当前机器可执行的构建与程序化验证结果已归档；[验证索引](./verification-index.json)逐项列出仍需外部条件的工作。正常用户DevEco未重启，隔离验收实例已停止。
