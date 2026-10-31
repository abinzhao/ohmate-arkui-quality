# Debug Kit 功能与验收对账

面向 HAR 接入方和验收人员。基线为[技术方案第10节](../OHMate-技术方案.md#103-完整功能目录)的57项要求。表内“同源测试”指执行产品的 ArkTS 逻辑，不是设备测试；“编译”指API26真实HAR及消费Entry构建。隔离副本已完成官方调试签名，14项原生平台测试和多组Demo交互已通过，逐项交互验证正在推进，不能据此声明完整产品或官方验收通过。

源文件均相对于 `packages/OHMateDebugKit/debugkit/src/main/ets/`；公开入口为该模块的 `Index.ets`，消费场景在 `entry/src/main/ets/`。默认单HAP、当前进程主线程；API20和最低DevEco宿主尚未验证。

| 要求 | 实现与可观察行为 | 已有证据 | 尚需设备验证 |
| --- | --- | --- | --- |
| F1.1 开关入口 | `DebugRuntime.setEnabled`、`DebugOverlay`；Demo显式开关 | 设备停用/启用、详情页可达；生命周期同源测试 | 更多窗口组合 |
| F1.2 浮动按钮 | `DebugOverlay`、`WindowProbe`、`PanelLogic.constrainEntry`；44vp、拖动吸附、长按收起、页面隐藏 | 设备拖动吸附/长按收起/点击展开、安全区、隐藏页恢复及业务触摸通过；强制横竖屏恢复通过 | 键盘避让、传感器旋转 |
| F1.3 面板容器 | `DebugPanel`、`DebugPanelModel`；HDS导航、半屏/全屏、保留Scroller | 设备面板返回/滚动、1.75×字体与横屏大字体导航、窗口边界和恢复通过 | 更多窗口/设备 |
| F1.4 入口状态恢复 | `Configuration`保存enabled/panel，未知模块恢复overview | 设备进程重启恢复enabled；恢复与注册项校验同源测试 | 模块状态恢复组合 |
| F2.1 环境注册切换 | `Configuration.registerEnvironment/switchEnvironment` | 原子切换同源测试；设备local/offline两环境实际地址与HTTP/故障结果通过 | 更多注册组合 |
| F2.2 统一配置读取 | `getCurrentConfig/get/freeze`；返回副本 | 快照不可改写测试；设备业务组件按当前地址请求并显示结果通过 | 更多消费者 |
| F2.3 原子切换广播 | 串行队列、唯一版本、持久化与订阅 | 失败补偿、超时、回调隔离测试；设备重启从Preferences恢复offline通过 | 异常落盘设备反馈 |
| F2.4 资源重置钩子 | `onReset`的prepare/commit/rollback | 部分失败与逆序补偿测试；设备切环境清旧业务缓存及主题语言重置通过 | 异常补偿设备组合 |
| F2.5 启动恢复校验 | 构建策略、schema、注册表与类型校验 | 损坏/移除项/类型测试；设备重启恢复环境、真实访问故障端口通过 | 升级校验 |
| F2.6 主题语言 | `setPresentation`、Demo `PresentationReset`；Overlay环境配置刷新 | 设备即时更新、缓存重置与语言重启恢复、深浅像素、1.75×字体即时刷新与恢复通过 | 系统跟随组合 |
| F3.1 请求采集 | `Network`、`HttpNetworkAdapter`；域名/路径/状态/关键字 | 采集、限量、stale测试；设备HTTP 200与超时记录 | 详情过滤、重放 |
| F3.2 Mock | 注册接口与场景，配置中心控制总开关 | success/empty/error策略测试；Demo实际成功/空/503/超时与导出来源通过 | 面板组合操作 |
| F3.3 失败回退 | 仅声明故障可回退，记录原始失败 | 原生18766连接失败，开关两态与HAR原始NETWORK_OFFLINE均通过；同源业务/鉴权拒绝测试 | 物理网络切换 |
| F3.4 构造重放 | 编辑新请求、显式确认、关联原记录 | 设备详情/编辑/取消/确认重放HTTP 200，HAR关联且取消未多发；脱敏凭证拒绝、注销同源测试 | 修改表单字段后发送 |
| F3.5 抓包导出 | `Network.exportHar`、`IssueExport` | 设备自产HAR独立读取，标准name/value头和原始Content-Type、Mock/异常来源通过 | 系统Picker另存 |
| F4.1 数据库 | `DatabaseTableResource`；授权表、schema、分页、主键等值查询 | 原生平台分页/清表测试与Demo读取schema通过 | UI主键查询、权限 |
| F4.2 Preferences | `PreferencesResource`；读、写、删除、刷新 | 原生平台写入/读回、UI读取通过 | UI表单输入被模拟器输入法首次同意页阻塞 |
| F4.3 AppStorage/V2 | `MappedStorageResource`；宿主声明类型映射 | 设备V2映射删除重置，面板与业务共享计数实时一致；授权/分页测试 | V1消费 |
| F4.4 状态变量 | `StateRegistry`；组件、装饰器类型、依赖和更新数 | 副本、更新/布局/绘制分离测试；设备V2状态变更同步、布局/绘制真实回调各+1通过 | 更多组件组合 |
| F4.5 组件树 | `ComponentInspector`；注册根、尺寸/位置/可见/透明/裁剪、高亮 | 设备组件树与注册根高亮实际像素对齐通过 | 旋转/缩放子节点变换 |
| F4.6 刷新定位 | 最多16个组件layout/draw监听，状态数独立 | 设备实际Text更新得到layout/draw各1次；停止后业务updates继续增加而两项计数不变 | 更多窗口销毁组合 |
| F5.1 日志接入 | `ConsoleHook.js`保留原出口，显式业务log | 原参数、递归、半安装回滚测试；设备console真实采集及导出通过 | 更多业务日志场景 |
| F5.2 实时日志 | 面板订阅、暂停阅读、独立采集开关 | 设备暂停期间继续采集、恢复实时、取消/确认清空通过 | 长列表新日志滚动 |
| F5.3 日志过滤 | `EventStore`级别/模块/TraceID/关键字组合 | 过滤与事件流同源测试；设备级别空结果通过 | 表单组合 |
| F5.4 日志导出 | `IssueExport.writeText`及统一问题包 | 脱敏、关联schema测试 | Picker保存与文件内容 |
| F5.5 缓冲策略 | 条数/字节/60秒窗口、阈值、丢弃/覆盖计数 | 超限、降预算、长文本压力测试 | 持续运行内存 |
| F6.1 性能曲线 | `PerformanceMonitor/PerformanceChart`；CPU/PSS/VM/FPS与窗口缩放 | 原生曲线截图，设备ZIP独立解析得到PSS/VM有效样本 | FPS/卡顿的系统对照 |
| F6.2 卡顿标记 | 帧回调间隔标线与关联事件；不等同系统掉帧结论 | 间隔同源测试 | 真实卡顿与系统日志对照 |
| F6.3 其它耗时 | `recordTiming`；Demo首帧/详情起止点，网络汇总 | 设备实际首帧/详情页耗时与问题包字段通过；定义/限量/停采测试 | 与系统耗时对照 |
| F6.4 内存采集 | 手动确认完整Heap；阈值仅轻量概要；60秒冷却；API24+释放快照缓存；超预算后连续3次健康采样才恢复快照，保留降频 | 阈值/冷却/迟到隔离及恢复中断测试；原生四次采集耗时381–572ms均超8MiB；当前源码再采集1201ms，明确返回HEAP_FILE_LIMIT_8MIB | 8MiB内成功采集未取得，不以拒绝测试替代 |
| F6.5 快照导出 | 原始heapsnapshot单独确认，限自产路径/8MiB | 归档格式与大小/hash测试 | Profiler导入原始格式 |
| F6.6 泄漏线索 | `heapGrowthHint`标观察窗口和VM增长；无对象证据时明确missing | 样本/增长逻辑与编译 | 对象存活信息未取得，不声称定位泄漏类型 |
| F7.1 vConsole | 固定3.15.1本地资源；system/network/element，storage关闭 | 实际ArkWeb注入、Log/System/Network/Element四页签内容与本机请求通过；Storage未暴露，停用/离页卸载通过 | SPA导航及后台恢复组合 |
| F7.2 作用域开关 | 精确授权顶层URL、导航世代、关闭端口 | 设备停用实际移除面板、离开Web页注销；非授权/frame/导航同源测试 | SPA导航及后台恢复 |
| F7.3 日志桥接 | Web来源和TraceID，40条/秒限频 | 设备本机Web请求日志经原生消息端口关联来源与Trace并导出；端口/限频同源测试 | 设备限频压力 |
| F8.1 崩溃前轨迹 | `SessionJournal`批量落盘，60秒环，lastFlushedAt | 真实未捕获异常终止进程前标记已落盘；合并写入、失败/轮转测试 | 未主动flush的尾部丢失范围 |
| F8.2 Crash采集 | `SystemFaultCollector`的APP_CRASH事件和身份匹配 | 真实JsError及Demo内确认abort触发的NativeCrash重启交付，session/build/time/最后落盘准确关联；Native frames与SI_TKILL保留，通过设备及Core/IDE回归 | 系统事件其它类型；受控崩溃不计入独立评测 |
| F8.3 轨迹包导出 | `IssueExport`关联同身份会话，历史Crash不混当前 | 真Crash包保留上一会话且不混当前数据；同包经真实Bridge/原生IDE导入、身份/源码/轨迹阅读与三格式导出通过 | 物理设备与其它系统版本 |
| F8.4 导入回放 | `IssueArchive`只读校验，时间轴筛选、详情 | 设备Picker另存/读回、CRC/SHA校验、本次标记回放、取消及返回当前会话通过；恶意ZIP测试 | 其它文件格式的设备拒绝反馈 |
| F8.5 手动标记 | `EventStore.mark`、轨迹页记录入口 | 事件与脱敏测试、编译 | 实际点击标记与导出 |
| F9.1 设备信息 | `RuntimeInfo`公开API；网络权限未给时标missing | 设备真实屏幕/电量/内存/系统版本导出通过，网络未授权明确missing | 授权网络类型与物理设备 |
| F9.2 应用信息 | BundleInfo、宿主构建身份、HAP、会话启动 | 设备导出与包名、版本、真实安装HAP模块核对通过 | 其它消费工程 |
| F9.3 运行时环境 | `environmentAllowlist`最多16项，默认空；`EnvironmentInfo`校验再读取，脱敏和限长 | 设备语言地区与LANG未提供的明确缺失通过；同源边界测试 | LANG有值场景 |
| F9.4 提单信息 | `RuntimeInfo.template/copy`、问题包附件 | 编译、统一导出逻辑测试 | 剪贴板与另存文件 |
| F10.1 分类清除 | `StorageRegistry`授权资源、类别、操作计划 | 权限/计划/分页测试 | 四类实际资源清理 |
| F10.2 单条单库 | 适配器单行删除/清表/删除Preferences | 设备RDB单条删除/整表清空、Preferences单键/文件删除及重启重建通过；取消保留与备份读回通过 | 更多授权资源组合 |
| F10.3 调试态重置 | `restoreDefaults`协调宿主reset钩子，不删除未注册业务数据 | 设备默认环境恢复、采集与入口关闭、业务数据库不被重置钩子重新写入通过 | 异常补偿设备组合 |
| F10.4 确认备份 | 60秒一次性计划、二次确认、先落盘备份 | 设备缓存取消保留、确认清空与原内容备份通过；同源失败/超限拒绝 | 真实落盘失败与界面反馈 |
| F11.1 扩展注册 | `PluginRegistry`版本/唯一ID/排序/最多32项 | 注册/重复/版本测试 | 面板排序与展示入口 |
| F11.2 生命周期 | 初始化/开关/销毁、注销世代、前后台协调 | 同进程前后台入口与扩展新上下文恢复通过；在途停用/逆序释放测试 | 更多窗口销毁组合 |
| F11.3 上下文权限 | config/logs/network/record白名单；只读副本 | 拒绝未授权、抓包副本测试；设备健康扩展读取配置与网络通过 | 生命周期组合 |
| F11.4 异常隔离 | 异步超时、撤销上下文、失败重试 | 设备故障扩展失败/重试且主面板可用，关闭后原错误保留；超时/注销同源测试 | 设备超时场景 |
| F12.1 安全发布 | 三重debug工厂门控，Hvigor排除和ReleaseGuard | 同内容签名基线的真实设备启动/前后台/重启/计数通过，无调试入口、Kit存储及采集文件无变更；标准Guard五层通过，体积增量0 | 物理设备及其它SDK |
| F12.2 HAP作用域 | `RuntimeOwners`单HAP主线程唯一实例，逐窗口注册 | 生命周期同源测试、编译 | 多窗口；不提供跨进程共享 |
| F12.3 持久化恢复 | 单独命名空间，schema/构建/白名单先校验 | 设备Preferences恢复enabled与进程重启通过；损坏/失败补偿同源测试 | 异常持久化/升级组合 |
| F12.4 统一包 | schema1，ZIP32/deflate，CRC/SHA256/关联身份 | 14项原生测试含同设备fixture、六种归档边界及真实Heap限量保留通过；真实Picker回放、Core/IDE同包导入通过 | 物理设备与其它系统版本 |
| F12.5 开销预算 | 可配置采样/记录预算、降频/缩缓冲/停重采、原因统计 | 最终同源HAP采集CPU增量2.999/3.247个百分点、RSS-4835328/+1021952bytes；面板CPU0.061/0.017、RSS+315392/-360448；Web CPU0.040/-0.561、RSS+5562368/+940032。初始化RSS12.86/13.46MiB、CPU0.001/0.093个百分点；全部符合原冻结预算，当前发行及自动入口回归通过，见[候选报告](./acceptance/IDE-expansion-20261030/final-verification/candidate-report.md) | 物理设备与持续压力；内部预算不等于官方认证 |

验证入口：`pnpm test:kit`、`pnpm verify:kit-build`、`pnpm verify:har-consumer`；平台测试为 `RuntimePlatformTest`。原始证据分布在[基础运行时](./acceptance/IDE-expansion-20261030/runtime-foundation/result.json)、[平台阶段](./acceptance/IDE-expansion-20261030/runtime-platform/README.md)及[HAR分发](./acceptance/IDE-expansion-20261030/har-distribution/README.md)。

设备签名阻塞已在隔离副本中解除。[原生设备证据](./acceptance/IDE-expansion-20261030/runtime-device/README.md)记录平台测试、实际启动发现和修复；表内未完成交互项仍须逐项验证。官方两项80%指标仍依赖独立冻结评测集，不以本表或内部测试替代。
