# OHMateDebugKit 工程基线

## 工程与构建

- 本目录是 Stage 模型的 HAR 构建工程，产品包为 `@ohmate/debug-kit`、版本0.1.0、公开入口 `debugkit/Index.ets`。
- 工程标记为 `build-profile.json5`、`oh-package.json5`、`hvigorfile.ts`、`AppScope/app.json5`；唯一模块为 `debugkit`，srcPath 为 `./debugkit`、类型 har、目标 default。
- default 产品 target API26、compatible API20（6.0.0(20)）、HarmonyOS，debug/release 两种构建模式；模块采用 Stage。无 Entry、路由、消费 Demo、ohosTest 或签名目标。
- AppScope 的 `io.ohmate.debug.demo` 是保留的工具链工程元数据，不代表可运行的应用；该工程仅构建 HAR。
- 根 Hvigor 使用仓库生成的 `build/node/hvigor-plugin.cjs`，模块使用官方 harTasks；依赖为空，不引入 Hypium/Hamock。
- API26 工具链生成 byteCodeHar，包含 modules.abc 与 Index.d.ets，metadata.debug=true；发行物最低 API20 必须核对 metadata，设备兼容另验。
- vConsole3.15.1 是固定 MIT 原件，位于 rawfile，许可证和 SHA 清单必须保留；`scripts/vendor-vconsole.mjs` 校验原始 npm 包，不使用 CDN。

## 运行时契约

- 新 UI 使用 V2/HDS。`RuntimeTypes` 定义契约，Configuration 负责串行事务、快照和重置补偿；超时拒绝新请求，迟到操作结束后再补偿。
- EventStore 默认1000条/1MiB/60秒；Network 默认200条/2MiB、16并发、15秒超时，通过显式适配器采集，旧配置请求结果标记 stale。
- StorageRegistry 只管理注册资源、100行分页、60秒确认计划；备份超过64KiB拒绝清理。StateRegistry 显式映射 V1/V2，不反射未登记状态。
- PluginRegistry 最多32个模块、明确权限、3秒默认超时、16KiB输出；超时撤销上下文后等待钩子结束，注销释放资源，面板移除已注销选择。
- 失败扩展清理成功仍保留失败状态，只有显式 retry 恢复；清理失败继续释放其它模块并阻止重启，不承诺隔离同步死循环或进程崩溃。
- 生命周期与初始化串行；未启用采集不查询 RuntimeInfo，首次启用读取，恢复复用快照，显式刷新重新读取，销毁后的迟到结果不发布。
- PlatformStorage 提供独立 Preferences、原子文件及登记的 RDB/V1/V2 适配器；作用域单运行时拥有，清理只处理自身未提交文件，异常向调用边界传播。
- HAR 不声明网络权限，消费者负责 INTERNET 和功能所需权限。Native 能力按首次使用 lazy 加载，遵守当前 SDK API/版本边界。
- SessionJournal 保存当前/上一会话，默认2秒批量落盘；SystemFaultCollector 交叉匹配真实 APP_CRASH 的 session/build/bundle/time，缺少身份不推断关联。
- 问题包仅 schema1 字段，拒绝未知/缺失字段、版本/身份/hash错误；ZIP16MiB、单附件8MiB、解压32MiB、最多32项，导入由系统 Picker 显式选择。
- 原始 Heap 以 HAP 作用域命名，最多3份/每份32MiB，空闲不足64MiB拒绝；API24+使用双参数 dumpJsHeapData，API20–23使用单参数。超限拒绝不等于成功导出。
- Heap 另存仅接受本作用域自产有效快照，确认后通过系统 Picker 以64KiB块复制最多32MiB，取消/失败关闭文件；普通问题包限额不扩大。
- Performance 定时任务可取消，后台/销毁释放订阅；recordTiming 为明确名称和0–24小时有限耗时，最多100项，不能冒充系统冷启动耗时。
- Overlay 未启用采集不自动打开面板，后台/隐藏页/销毁隐藏入口；全局 Builder 根透明命中，入口与面板使用 BLOCK_HIERARCHY，业务返回需转发给 Overlay。
- Overlay 按 onAreaChange 的挂载区域换算窗口避让，子页开启 enableComponentSafeArea，Scroll 顶部对齐并保留各页位置；环境回调在原 UIContext 更新，销毁按 ID 注销。
- PanelSwitch 先更新 V2 draft，仅空闲时对齐外部 value/busy；程序回写和卸载后的事件不发起操作。动态 Builder 使用当前快照身份，不能冻结可变内容。
- WindowProbe 成对监听/注销 navDestinationUpdate 与 navDestinationSwitch，面板自身导航不改变业务页面身份。
- SystemArchiveCodec 与 SandboxFiles 对空文本显式创建零长度 Uint8Array，避免设备 TextEncoder 空结果；原子写入不能保留旧导出内容。
- Network.exportHar 使用 HAR1.2 的 name/value 头字段，MIME 来自真实 Content-Type；请求详情与 Crash 堆栈在独立子页显示，系统返回先退详情。

## 验证与仓库范围

- 修改前读取本文件与根 AGENTS，核对真实工程标记、模块和 SDK；修改 .ets 前加载 ArkTS 语法及相关 API 技能。
- 构建前执行 `harmonyos-deveco-cli` 的 preflight；`pnpm build:node` 在仓库根构建依赖及隔离 HAR，独立模块命令为 `devecocli build --modules debugkit --build-mode debug`。
- 受影响源码执行 ArkTS/Lint 检查，报告中的 Error 不能由 CLI 退出0掩盖。UI/运行时验证在仓库外的同源码消费工程完成。
- Entry、Demo、设备测试资源、Hypium/Hamock 与临时验证脚本不进入本仓库；输出 HAR、BuildProfile 与构建缓存全部忽略，验证完成后清理。
- 构建成功不代表设备/UI/性能通过；未取得的 API20运行、Heap/Profiler 与完整功能证据保持未验证。
- 不手工编辑锁文件、第三方原件或构建产物，不生成签名或修改用户消费工程，未经明确授权不安装/发布。
