---
name: arkts-state-management-v2
description: 提供鸿蒙 ArkTS 状态管理 V2、监听、辅助接口、持久化与 V1/V2 迁移边界。涉及 @Local、@Monitor、AppStorageV2、PersistenceV2、$$、!! 或状态不刷新排查时调用；新增代码强制使用 V2。
---

# 鸿蒙ArkTS状态管理V2完整开发指南

本文档提供鸿蒙 ArkTS 状态管理 V2 的路由与实现依据，涵盖装饰器、监听、辅助接口、语法糖、应用级 UI 状态、V1/V2 迁移和常见问题。

## Form Kit 与系统能力示例边界

- 历史文档快照（原文已下线，需按事实来源裁决链复核）中 Function 组件的 Agent 可用性结果、对话框打开/关闭事件，以及 A2A 的任务状态、产物和错误都是外部系统状态源；组件和控制器 API 转 `harmonyos-agent-framework-kit`，A2A Server 与任务模型转 `harmonyos-end-side-a2a-kit`。新增页面只将 `isAgentSupport`、加载、对话框状态、任务进度和脱敏错误等必要展示值映射为 V2 状态；`FunctionController`、`Server`、`RequestContext`、`Message`、`Task`、`Artifact` 和回调对象不得放入 `AppStorageV2` / `PersistenceV2`，也不得用状态生命周期替代 `off` 或 `Server.stop`。原文 `@State` 示例只用于 API 事实，不能作为新增实现模板。
- Push Kit 的 Token、AAID、JWT、服务账号密钥、回执密钥、完整消息载荷、`PushPayload`、Extension Context 与回调对象均为外部敏感状态源，具体 API 转 `harmonyos-push-kit`。新增页面只能映射脱敏的加载、成功、用户取消、能力不支持和错误状态到 V2；不得写入 `AppStorageV2` / `PersistenceV2`，也不得用状态生命周期替代 `off()`、Extension 销毁、服务端验签或回执处理。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）中 ArkGraphics 3D 的 `Scene`、资源对象和 `ImageStream`，以及 Graphics Accelerate Kit 的下载任务、Extension、游戏状态回调、截图 fd 和 Native 上下文，都是外部系统资源；具体 API、版本、生命周期和释放语义分别路由到 `harmonyos-arkgraphics-3d` 与 `harmonyos-graphics-accelerate-kit`。新增页面只能把加载、下载、启动、伴随状态和错误等可展示值映射为 V2 状态，不得将 Scene、任务句柄、ExtensionContext、Native 指针或文件描述符放入 `AppStorageV2` / `PersistenceV2`，也不得用状态生命周期替代 `off`、`destroy` 或 Native `DestroyContext`。
- `图形1.md` 秒级启动 FAQ 中的 `AppStorage`、`globalThis`、静态变量和单例只用于说明深度冻结时进程可能不销毁的事实；文档没有定义 `AppStorageV2` 在该场景的存活语义，不得机械迁移或推断。AR Engine 的外部资源状态边界仍由 `harmonyos-ar-engine` 与本技能既有规则共同处理，但当前 `图形1.md` 不再是 AR Engine 原文。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）中 AVPlayer、AVRecorder、AVScreenCaptureRecorder、AVTranscoder、AVDownloaderManager、SoundPool 与 VideoProcessor 的状态、进度、错误、缓冲、轨道、下载和 AI-HDR 回调均是外部状态源，具体 API、权限、状态机、事件注销、实例释放与 FD 生命周期路由到 `harmonyos-media-kit`。新增页面只可将这些结果映射到 V2 状态；不得以 `AppStorageV2`、`PersistenceV2` 或 V2 装饰器替代 `off`、`reset`、`release`、文件关闭、转码 Worker 终止或相邻相机/窗口/后台任务释放。原文 `@State`、`@Watch`、`@Prop`、`AppStorage` 与 `LocalStorage` 示例仅用于媒体 API 事实和迁移边界。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）中 `PhotoViewPicker`、Photo/Album/Recent Picker 组件、`PhotoAccessHelper`、`MediaAssetManager`、`MovingPhotoView`、资产/相册变更与媒体库可用性回调均是外部状态源，具体 API、受控权限、URI 授权、请求取消、`FetchResult.close`、监听取消、`PhotoAccessHelper.release`、文件关闭和动态照片播放限制路由到 `harmonyos-media-library-kit`。新增页面只可将选择结果、加载结果、错误、可用性和展示状态映射为 V2 状态；不得以 `AppStorageV2`、`PersistenceV2` 或组件销毁替代实际的 `cancelRequest`、`unRegisterChange`、`off`、`close`、`release` 或文件释放。原文的 V1 状态示例只用于媒体库 API 事实与迁移边界。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）中 Ringtone Kit 的铃声类型查询与 `startRingtoneSetting` Promise/Callback 结果，以及 Scan Kit 的扫码结果、扫码能力查询、相机流、`lightingFlash` 监听、图片识码和码图生成结果，都是外部状态源；具体 API、文件/URI、权限、`init`/`start`/`stop`/`release`、`off`、图像资源和错误码分别路由到 `harmonyos-ringtone-kit`、`harmonyos-scan-kit` 及相邻专项 skill。新增页面只可使用 V2 映射展示状态，不得用 V2 装饰器替代系统弹窗结果处理、相机流释放、监听注销、文件检查或图像资源处理。原文中的 V1 示例只用于 API 事实和迁移边界。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）中的 `@LocalStorageProp`、`@StorageLink`、`@Watch`、`@State` 和 `LocalStorage` 示例，首先由 `harmonyos-service-widget-skill` 解释其卡片数据绑定和进程边界。
- 本技能只负责判断这些示例中的状态管理语义、V1/V2 迁移风险和新增代码约束，不把卡片数据绑定 API 自动改写成文档未定义的 V2 API。
- 如果卡片框架能力与 V2 状态模型之间的替代关系未被当前文档定义，必须明确标记“文档未定义”，不得仅做装饰器名称替换。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）、历史文档快照（原文已下线，需按事实来源裁决链复核）和历史文档快照（原文已下线，需按事实来源裁决链复核）中的 Native、系统服务回调和模型对象不是 UI 状态管理 API；只有将其结果映射到 ArkUI 时才进入本技能。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）中的 `@State`、`@StorageLink`、`@Watch`、`AppStorage` 与 `LocalStorage` 示例只用于 IME Kit 的输入法 Panel、子类型和键盘界面 API 事实，不得直接作为新增实现模板；输入法专属 Extension、面板、输入会话和客户端/服务端协议路由到 `harmonyos-ime-kit`，新增 Panel 或设置页面状态仍必须使用 V2。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）中 Input Kit 的设备热插拔、系统功能键、快捷键和输入注入回调，以及 MDM Kit 的 Admin/策略事件回调，均只是外部状态源；具体 API 路由到 `harmonyos-input-kit` 或 `harmonyos-mdm-kit`。原文中的 `@State` 示例只用于 API 事实，映射到新增 ArkUI 页面时必须使用 V2，并在组件退出时按专项文档解除监听。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）的网络重连、网络切换和前后台切换示例中出现的 `AppStorage`、`@StorageProp`、`@Watch` 只用于说明 Network Kit 回调与旧状态示例的关系；Network Kit API、权限、网络监听和资源释放转 `harmonyos-network-kit`，新增页面状态必须按本技能的 V2 模型设计，不得直接替换装饰器名称或沿用 V1 存储 API。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）与历史文档快照（原文已下线，需按事实来源裁决链复核）中 Car Kit、Driver Development Kit、Multimodal Awareness Kit、Pen Kit、Sensor Service Kit 和 Mechanic Kit 的监听、服务回调、设备状态与错误结果均是外部状态源；专项 API、权限、设备、Native 资源和注销语义分别路由到对应硬件 skill。本技能只负责将其映射为 V2 页面状态，并要求在组件退出或业务结束时按专项切片解除监听、停止硬件操作或释放对象。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）中 Wear Engine 的 P2P 接收器、`MonitorClient`、`SensorClient`、`serviceDie`、WearEngineLite 回调，以及 AOD Navigation Kit 的熄屏导航、累计爬升和语音事件均是外部状态源；Wear Engine 的服务申请、设备/权限、Stable 回调引用、接收器/订阅注销、文件关闭和 `destroy` 路由到 `harmonyos-wear-engine-kit`，AOD 的策略选择、数据同步、事件注销和 `HIBERNATE`/`KEEP_ALIVE` 调用边界路由到 `harmonyos-aod-navigation-kit`。本技能只将回调结果映射为 V2 UI 状态；不得用 AppStorageV2、PersistenceV2 或组件状态代替系统 API 的订阅释放、服务销毁、AOD 数据合并或策略切换。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）中 HiAppEvent、HiTrace、HiChecker、HiDebug、HiRetrieval、jsLeakWatcher 与 FaultLogExtensionAbility 回调均是外部观测数据源，API、订阅、处理器、文件和生命周期释放转 `harmonyos-performance-analysis-kit`。其错误管理和应用恢复示例中的 `LocalStorage`、`onSaveState`、`restoreWindowStage` 是 Ability Kit 框架事实，转 `harmonyos-ability-kit-stage`；不得机械替换为 V2 API。新增页面状态仍必须使用 V2，且不能以 V2 状态替代系统事件注销、故障日志处理或恢复框架的状态保存。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）的 Health Service Kit 授权结果、数据源/采样/锻炼/健康记录异步结果、实时三环、运动联动、订阅回调、动态库结果和错误码均是外部状态源，专项 API、端模型、版本、授权、生命周期和注销语义由 `harmonyos-health-service-kit` 承接。新增页面只可将最小必要的加载、成功、授权不足、取消、能力不支持和错误展示映射为 V2 状态；不得将健康数据、位置、生理周期、设备标识、回调对象、动态库结果或授权状态写入 `AppStorageV2` / `PersistenceV2`，也不得用组件销毁替代 `off`、`stop`、`unload` 或 `healthStore.off('serviceDie')`。原文 V1 示例只用于 API 事实；Lite Wearable FA API 不得被机械改写为 Stage 或 V2 API。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）中 Screen Time Guard Kit 的授权状态、应用 Token、守护策略、策略运行数据、即时限制结果、拦截页 Want 参数和 Extension 回调，以及 Share Kit 的 `SharedData`、分享结果、联系人信息、文件 URI、`SharableTarget` / `ReceivableTarget`、沙箱接收和轻碰坐标，均是外部系统状态或敏感数据。具体 API、版本、设备、权限、系统页面、回调和资源边界分别路由到 `harmonyos-screen-time-guard-kit`、`harmonyos-share-kit` 与相邻专项 skill。新增页面只可把最小必要的加载、用户取消、能力不支持、成功提示和脱敏错误映射为 V2 状态；不得把 Token、策略对象、授权/Extension 回调对象、分享内容、文件 URI、联系人、设备/账号标识、坐标或接收对象写入 `AppStorageV2` / `PersistenceV2`，也不得以 V2 状态替代策略停止、监听注销、Extension 生命周期、文件授权撤销或系统分享结果处理。原文 `@State` 等 V1 示例只用于 API 事实和旧代码识别。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）中 Cloud Foundation 的云函数返回、数据库/存储操作结果、上传下载任务进度、预加载结果和调试失败都是外部状态源，具体 `cloudCommon`、`cloudFunction`、`cloudDatabase`、`cloudStorage`、`cloudResPrefetch`、认证、文件、任务、预加载一次性读取与周期限制路由到 `harmonyos-cloud-development` 和相邻专项 skill。新增页面只能将无敏感信息的结果、进度和错误映射为 V2；不得把 `AuthProvider`、调试凭据、Client Secret、Token、文件任务句柄、数据库对象或预加载 token 放入 V2 持久化状态，也不能用组件销毁替代任务、文件或系统 API 的真实生命周期。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）中 Enterprise Space 的空间事件/配置、File Manager Service 的回收站/图标/快捷方式结果，以及 Game Service 的登录、合规、设备状态和近场传输回调均是外部状态源，具体 API 分别路由到 `harmonyos-enterprise-space-kit`、`harmonyos-file-manager-service-kit` 和 `harmonyos-game-service-kit`。Game Controller 的 `GameDevice_*`、`GamePad_*` 是 Native 指针和回调，具体所有权转 `harmonyos-game-controller-kit`。新增页面只能把复制后的普通展示数据、进度和错误映射为 V2 状态；不得把工作空间凭证/Token、文件临时 URI、玩家标识/签名/密钥、Native 指针或回调对象放入 `AppStorageV2` / `PersistenceV2`，也不得用组件状态替代 `unsubscribeEvent`、`off`、`destroy`、`free` 或 `Destroy*`。原文 `@State`、`AppStorage` 等 V1 示例只用于 API 事实。

- 历史文档快照（原文已下线，需按事实来源裁决链复核）中 Reader Kit 的 `BookParserHandler`、`ReaderComponentController`、`ReadPageComponent` 回调、书籍路径、书封/字体/背景的 `ArrayBuffer` 与完整书籍内容均为外部资源或内容数据，具体 API、版本、设备、事件注销和 `releaseBook` 路由到 `harmonyos-reader-kit`。新增页面只可将加载、展示进度、用户操作和脱敏错误映射为 V2；不得把上述对象写入 `AppStorageV2` / `PersistenceV2`，也不得用状态生命周期替代 `off('pageShow')`、`off('resourceRequest')` 或 `releaseBook`。原文 `AppStorage`、`@StorageLink`、`@Watch` 示例只用于 API 事实和迁移边界。
- 历史文档快照（原文已下线，需按事实来源裁决链复核）中 Scenario Fusion Kit 的 `FunctionalButton` / `FunctionalInput` 回调、授权码、手机号、风险等级、地址、发票、实名/人脸结果、文件 URI、智能填充值和 `autoFillManager` 结果均为外部系统或敏感数据，组件与 `ContentType` 事实路由到 `harmonyos-scenario-fusion-kit`，自动填充运行时 API 路由到 `harmonyos-ability-kit-stage`。新增页面只可将加载、取消、能力不支持、成功提示和脱敏错误映射为 V2；不得把上述值写入 `AppStorageV2` / `PersistenceV2`，也不得用状态装饰器替代组件回调、权限、审批或 `requestAutoSave` 流程。原文 `@State`、`$$` 等示例只用于 API 事实。

## 文档依据与使用边界

- 本技能的新增状态管理事实以历史文档快照（原文已下线，需按事实来源裁决链复核）中“学习UI范式状态管理”章节为主，并结合历史文档快照（原文已下线，需按事实来源裁决链复核）中 `@ohos.arkui.StateManagement` 的 `AppStorageV2`、`PersistenceV2`、`UIUtils`、监听与同步刷新 API、历史文档快照（原文已下线，需按事实来源裁决链复核）中的 AppStorage/LocalStorage/PersistentStorage、V1/V2 装饰器、公共状态类型和状态错误码，以及历史文档快照（原文已下线，需按事实来源裁决链复核）中动画、BuilderNode、冻结、环境更新和 UI 调试章节的状态边界，按主题拆分到 `text/`。历史文档快照（原文已下线，需按事实来源裁决链复核）只补充文档明确声明支持 `!!` 的标准组件参数事实；历史文档快照（原文已下线，需按事实来源裁决链复核）补充 `MenuItem.selected` 的 `$$` / `!!` 起始版本事实；历史文档快照（原文已下线，需按事实来源裁决链复核）补充系统预置 V2 组件、`@ComponentV2`、`@ReusableV2`、`@Require` 与组件参数绑定事实。历史文档快照（原文已下线，需按事实来源裁决链复核）的弹窗、粒子和主题示例中出现的 V1 装饰器只作为官方 API 示例事实和迁移线索，不新增 V1 实现规则。
- 指南02中的 `@Env`、`@CustomEnv`、`WithEnv` 和环境变量 key 由 `harmonyos-arkui-environment-variables` 承接；本技能只负责这些 API 与 V2 状态装饰器、监听和绑定语义的交叉边界。
- `text/` 切片是详细 API、版本和限制的优先检索入口；本文件负责路由、项目约束和跨 skill 边界。
- 原文中的 V1 装饰器、V1 示例和混用规则只用于旧代码识别、迁移和兼容排查，不得作为项目新增代码方案。
- 原文未定义的 API、参数、设备行为、错误码和性能结论不在本技能实现；版本差异必须以切片中的明确结论为准。
- ArkWeb API02 文档中的 `@State`、`@Watch`、`@StorageProp`、`@Observed`、`@ObjectLink` 仅是 Web 宿主示例或跨版本事实。新增 Web 宿主状态、JSBridge 消息状态、WebMessagePort 状态、同层组件状态、离线 Web 节点状态、`AISessionEvent` 回调状态和 `executeAIPageCommand` 结果状态必须映射到 V2；H5 页面内部状态和 Native 回调本身不属于本技能的状态装饰器对象。
- 指南04中的 V1 状态示例只用于识别 BuilderNode 冻结、复用、环境更新和调试行为；新增实现不得直接使用这些 V1 装饰器。

## 文档切片索引

| 切片 | 主题 | 适用关键词 |
| --- | --- | --- |
| [00-index.md](./text/00-index.md) | 状态管理 V2 总览与路由 | 状态管理、V1/V2、切片 |
| [01-v2-decorators.md](./text/01-v2-decorators.md) | V2 组件与数据对象装饰器 | @Local、@Param、@Once、@Event、@Provider、@Consumer、@ObservedV2、@Trace、@Computed、@Type |
| [02-observation-and-monitor.md](./text/02-observation-and-monitor.md) | @Monitor、@SyncMonitor 与监听差异 | @Monitor、@SyncMonitor、IMonitor、通配符 |
| [03-app-state-and-persistence.md](./text/03-app-state-and-persistence.md) | AppStorageV2 与 PersistenceV2 | AppStorageV2、PersistenceV2、@Type、UI 状态持久化 |
| [04-helper-apis.md](./text/04-helper-apis.md) | UIUtils 辅助接口与同步刷新 | getTarget、makeObserved、canBeObserved、addMonitor、applySync |
| [05-binding-syntax.md](./text/05-binding-syntax.md) | 系统组件与自定义组件双向绑定 | $$、!!、双向同步 |
| [06-v1-v2-migration.md](./text/06-v1-v2-migration.md) | V1/V2 迁移与混用边界 | 迁移、API version 19、enableV2Compatibility、makeV1Observed |
| [07-troubleshooting.md](./text/07-troubleshooting.md) | 状态不刷新与常见问题 | build 修改状态、UI 不刷新、依赖收集、状态代理 |
| [08-api12-state-and-legacy-boundaries.md](./text/08-api12-state-and-legacy-boundaries.md) | API12 状态存储、V1/V2 增量与错误码 | AppStorage、LocalStorage、PersistentStorage、@Type、API12 |

## 触发与协同路由

- 命中 V2 装饰器、状态同步、状态监听或 UI 状态持久化时，本技能作为主路由。
- 命中 ArkWeb 宿主中的 `@Local`、`@Param`、`@Event`、`@Provider` / `@Consumer`、`@ObservedV2` / `@Trace`、`AppStorageV2`、`PersistenceV2`、`AISessionEvent` 回调状态或 `$$` / `!!` 时，本技能负责状态语义，ArkWeb API、Web 生命周期、JSBridge、WebMessagePort、同层回调、离线节点契约、AI 命令协议和 AI 会话生命周期由 `harmonyos-arkweb` 承接。
- 命中 `@Env`、`@CustomEnv`、`WithEnv`、`SystemProperties`、`CustomEnvKey` 时，环境变量来源、查找、类型匹配、窗口切换和版本事实优先路由到 `harmonyos-arkui-environment-variables`；本技能只解释 `@Monitor`、`@Watch`、`@ObservedV2`、`@Trace` 等通用状态语义。
- 命中 `@Reusable`、`reusePool`、`freezeWhenInactive` 或 `@ReusableV2` 时，主路由转 `harmonyos-arkui-component-reuse`，本技能只提供状态语义和 V2 迁移边界。
- 命中 `ForEach`、`LazyForEach`、`Repeat` 的循环渲染或迁移时，联动 `harmonyos-ui-rendering-control`。
- 命中 `UIUtils.getTarget`、`canBeObserved`、状态 hidumper、Inspector 或 Trace 证据时，联动 `harmonyos-ui-dev-debug-tuning`；本技能不替代调试工具使用说明。
- 命中 `@Builder`、`@LocalBuilder`、`@BuilderParam`、`@Styles`、`@Extend` 或 `@Require` 时，主路由转 `harmonyos-arkui-component-encapsulation`。
- 命中 `NodeContainer`、`BuilderNode`、`FrameNode` 或 `inheritFreezeOptions` 时，主路由转 `harmonyos-custom-ability`。
- 命中指南04中的动画状态更新、BuilderNode `update` / `updateConfiguration`、冻结继承或 UI 调试状态依赖时，联动本技能确认 V2 状态模型，再由 `harmonyos-custom-ability` 或 `harmonyos-ui-dev-debug-tuning` 承接具体机制。
- 命中 `SmartGestureController`、智慧手势选中态或 `requestSelected` / `clearSelected` 时，智慧手势 API 事实由 `harmonyos-arkui-smart-gesture` 承接；本技能只负责页面业务状态和 V2 状态语义。
- 命中输入法应用键盘页面、自绘编辑框、`InputMethodController`、`inputMethodEngine`、输入法 Panel、子类型或安全模式时，主路由转 `harmonyos-ime-kit`；本技能只在这些需求需要将系统回调映射为 UI 状态时提供 V2 状态模型。
- 命中 `inputDevice`、`inputConsumer`、`inputEventClient` 或 MDM `EnterpriseAdminExtensionAbility` 回调时，系统能力事实分别转 `harmonyos-input-kit`、`harmonyos-mdm-kit`；本技能只负责回调结果驱动 UI 时的 V2 状态范围、更新与释放语义。

## 系统预置 V2 组件路由

当用户询问 `@kit.ArkUI` 系统预置 UI 组件中的 V2 版本时，需同步路由到 `harmonyos-system-preset-components` 核对组件参数、版本和设备限制。当前系统预置组件文档明确涉及的 V2 组件包括 `DialogV2` 系列、`ProgressButtonV2`、`SegmentButtonV2`、`SubHeaderV2`、`ToolBarV2`；API11 进一步补充 `ChipV2`、`ChipGroupV2`、`ComposeListItemV2`、`ComposeTitleBarV2`、`EditableTitleBarV2`、`ExceptionPromptV2`、`PopupV2`、`SwipeRefresherV2`、`TreeViewV2` 和 `CounterV2`。组件参数、版本和设备行为仍以 `harmonyos-system-preset-components` 对应切片为准，本技能只解释 V2 状态语义。

注意：系统预置组件文档中出现的 `@Observed`、`@ObjectLink`、`@Link` 等旧装饰器只代表系统组件接口事实，不代表项目自定义组件允许使用 V1 状态管理。自定义 ArkTS 代码仍必须使用状态管理 V2。

## 标准按钮与选择控件路由

当用户询问标准 ArkUI `Button`、`Toggle`、`Checkbox`、`CheckboxGroup`、`Radio`、`Rating`、`Select`、`Slider`、`DatePicker`、`TextPicker`、`TimePicker` 的组件参数、事件、`contentModifier` 或设备差异时，需同步路由到 `harmonyos-arkui-buttons-selection`。本技能只负责 `$$`、`!!`、V2 状态装饰器和状态同步语义。

文档明确多个按钮与选择组件从 API version 10 起支持 `$$`，部分组件从 API version 18 起支持 `!!`；具体组件级支持事实以 `harmonyos-arkui-buttons-selection` 切片为准。

当用户询问 `MenuItem.selected` 的双向绑定时，组件参数和菜单边界路由到 `harmonyos-arkui-common-events-attributes`；API09 明确其从 API version 10 支持 `$$`、从 API version 18 支持 `!!`，本技能只负责 `$$`、`!!` 语义。

## 自定义组件复用生命周期路由

当用户询问 `@Reusable`、`reuseId`、`@ComponentReuse`、`@ComponentRecycle`、`ReusableOptions`、`reusePool`、`poolAccepts` 或复用池内存优化策略时，组件复用方案路由到 `harmonyos-arkui-component-reuse`；本技能只负责 V2 状态装饰器与状态同步语义。

最新自定义组件文档明确：
- `@ComponentReuse` 在状态管理 V2 组件中没有入参；V1 组件允许无参或一个 `params` 入参只是官方接口事实，不代表项目自定义代码允许使用 V1。
- `ComponentOptions.freezeWhenInactive` 从 API version 12 开始支持 `@ComponentV2` 组件冻结。
- `ReusableOptions.memoryOptimizationStrategy`、`ComponentOptions.reusePool`、`poolAccepts` 和 `ReusePoolOwnership` 从 API 26.0.0 起支持，具体复用行为以 `harmonyos-arkui-component-reuse` 为准。

## 元服务组件装饰器事实边界

`AtomicServiceNavigation`、`AtomicServiceSearch`、`AtomicServiceTabs`、`AtomicServiceWeb` 等文档中出现的 `@State`、`@Prop`、`@ObjectLink`、`@BuilderParam` 是系统组件接口事实，不代表项目自定义组件允许使用 V1 状态管理。涉及元服务组件参数和事件时路由到 `harmonyos-atomic-service-components`；本技能只负责 V2 状态语义。

## 自动填充与密码保险箱状态边界

`autoFillManager` 的表单保存和自动填充运行时 API 路由到 `harmonyos-ability-kit-stage`。该 API 要求传入 `UIContext`，但不提供项目 UI 状态模型或业务数据持久化方案。

密码保险箱的 ArkUI/网页表单适配、`enableAutoFill`、`InputType.USER_NAME`、`InputType.NEW_PASSWORD`、`passwordRules` 和成功/失败跳转条件路由到 `harmonyos-password-autofill-skill`；该服务与 `autoFillManager` 不能互相替代。

- API 文档示例中的 `AppStorage`、`PersistentStorage`、`@State` 仅表示官方示例的调用上下文，不代表项目新增代码允许使用 V1 状态管理。
- 项目新增表单和页面状态必须使用 V2 装饰器；按状态范围选择 `@Local`、`@Param`、`@Event`、`@Provider` / `@Consumer`、`AppStorageV2` 或 `PersistenceV2`。
- UIContext 的获取时机、多实例与作用域规则转 `harmonyos-ui-system-scenarios`，不将 UIContext 作为状态管理方案的替代。
- 自动填充启用状态、授权后页面状态和错误提示仅表示当前页面 UI；不得用 `PersistenceV2` 缓存密码、系统密码保险箱内容或权限授权状态。

## Accessibility Kit 状态边界

`harmonyos-accessibility-kit` 提供屏幕朗读、触摸浏览、减弱动效、闪烁提醒、单声道音频及关怀模式等系统状态查询与监听。上述回调只提供外部状态源，不定义项目 UI 状态模型。

- 页面将系统状态映射到 UI 时必须使用 V2 装饰器，组件内部状态优先使用 `@Local`。
- 跨层级共享关怀模式等 UI 状态时，按范围使用 `@Provider` / `@Consumer` 或 `AppStorageV2`。
- 原始 Accessibility Kit 文档示例中的 `@State` 只代表旧示例事实，不得直接用于项目新增代码。
- 注册监听时保存稳定回调引用，并在组件退出时调用对应 `off`；状态管理能力不能替代系统监听释放。

## 标准组件绑定路由

当用户询问 `Refresh.refreshing`、`Swiper.index`、`GridItem.selected`、`ListItem.selected`、`List.enableEditMode`、`Grid.enableEditMode`、标准输入/选择控件、信息展示组件或系统组件的 `$$` / `!!` 语义时，本技能负责解释绑定语法；具体组件参数和版本事实以对应组件 skill 为准。

- `TextInput.text`、`TextArea.text`、`Search.value` 从 API version 10 起支持 `$$`，从 API version 18 起支持 `!!`；组件事实路由到 `harmonyos-text-input-skill`。
- `AlphabetIndexer.selected` 支持 `$$`，组件事实路由到 `harmonyos-arkui-information-display`。
- `ArcAlphabetIndexer.selected` 支持 `!!`，组件事实路由到 `harmonyos-arkui-information-display`。
- `List.enableEditMode`、`Grid.enableEditMode` 从 API version 26.0.0 起支持 `!!` 双向绑定变量；编辑模式、`onEditModeChange`、`EditModeOptions` 和设备/Stage 限制路由到 `harmonyos-arkui-scrollable-components`。
- `Image`、`Video` 文档中的组件属性与事件事实分别路由到 `harmonyos-image-skill` 和 `harmonyos-video-skill`。

## 性能与并行化边界

- 状态字段越多，刷新链路越复杂；列表、瀑布流、Swiper 等高频刷新场景应控制状态更新范围，必要时联动 `harmonyos-ui-dev-debug-tuning` 做 Trace / Inspector 排查。
- `@Computed` 只适合复杂计算复用；简单计算不建议滥用，且不得在 getter 中修改状态变量。
- `@ObservedV2` / `@Trace` 负责 UI 变化观测，不代表对象满足 Sendable 跨线程传递约束。
- TaskPool / Worker 并行化需要独立 Sendable 数据模型；不要把 UI 状态对象或状态管理装饰器对象直接传入子线程。
- TaskPool / Worker 子线程不应直接或间接导入包含 UI 状态装饰器、AppStorage 或状态变量的文件；并发选型和线程规则路由到 `arkts-concurrency-taskpool-worker-skill`。
- 子线程返回 Sendable 数据后，如需在 UI 中观察其变化，按文档使用 `UIUtils.makeObserved()` 转换为可观察对象；该转换不替代 V2 装饰器，组件仍按范围使用 `@Local`、`@Param`、`@Event` 等。

## 声明式状态最佳实践

- 未关联任何 UI 组件、仅初始化不修改、或只在方法内部临时计算的数据，不应定义为状态变量。
- 多次拼接或计算后再更新 UI 时，优先使用局部临时变量汇总结果，最后一次性写回状态变量，减少冗余刷新。
- 状态共享范围应最小化：组件内用 `@Local`，父子输入用 `@Param` / `@Event`，跨层级按需用 `@Provider` / `@Consumer`，应用级 UI 状态再考虑 `AppStorageV2`。
- 应避免把大量无关字段塞入同一个应用级状态对象；可按业务变化频率拆分状态，或用 `@ObservedV2` + `@Trace` 精细标记可观测字段。
- 多个组件依赖同一数据源但只需局部刷新时，组件应关联派生结果而非直接关联大对象；可用 `@Computed`、`@Monitor` 或事件分发配合业务逻辑实现精准刷新。
- 文档中的 `@State/@Prop/@Link/@Provide/@Consume/AppStorage/LocalStorage/@Watch` 示例只作为旧语法语义背景；项目新增实现需映射到 V2 装饰器和本技能约束。

## StateStore 方案库边界

- 当用户询问 `StateStore`、`Store`、`Action`、`Reducer`、`dispatch`、`createStore`、`createSendableAction`、`receiveSendableAction` 或中间件时，路由到 `arkts-statestore-skill`。
- StateStore 基于 `@ObservedV2` / `@Trace` 等观测能力驱动 UI 刷新，但不替代 V2 装饰器语义。
- 当前项目新增代码仍禁止 V1 状态管理；StateStore 文档中出现的 V1 装饰器示例只作为历史示例事实。

## 目录

- [前言：ArkTS开发核心原则](#前言arkts开发核心原则)
- [一、管理组件拥有的状态](#一管理组件拥有的状态)
  - [@Local装饰器：组件内部状态](#local装饰器组件内部状态)
  - [@Param装饰器：组件外部输入](#param装饰器组件外部输入)
  - [@Once装饰器：初始化同步一次](#once装饰器初始化同步一次)
  - [@Event装饰器：规范组件输出](#event装饰器规范组件输出)
- [二、管理数据对象的状态](#二管理数据对象的状态)
  - [@ObservedV2装饰器和@Trace装饰器：类属性变化观测](#observedv2装饰器和trace装饰器类属性变化观测)
  - [@Monitor装饰器：状态变量修改监听](#monitor装饰器状态变量修改监听)
  - [@Computed装饰器：计算属性](#computed装饰器计算属性)
  - [@Type装饰器：标记类属性的类型](#type装饰器标记类属性的类型)
- [三、管理应用拥有的状态](#三管理应用拥有的状态)
  - [@Provider装饰器和@Consumer装饰器：跨组件层级双向同步](#provider装饰器和consumer装饰器跨组件层级双向同步)
- [四、AppStorageV2：应用全局UI状态存储](#四appstoragev2应用全局ui状态存储)
  - [PersistenceV2：持久化存储UI状态](text/03-app-state-and-persistence.md#persistencev2)
- [五、语法糖](#五语法糖)
  - [$$语法：系统组件双向同步](#语法系统组件双向同步)
  - [!!语法：双向绑定](#语法双向绑定)
- [最佳实践和常见问题](#最佳实践和常见问题)

---

## 前言：ArkTS开发核心原则

### 1.1 华为官方开发理念

#### 建议使用的方案

- **类型安全优先**：充分利用ArkTS的静态类型检查，避免运行时错误
- **性能优化导向**：基于AOT编译特性，编写高性能代码
- **状态驱动UI**：遵循"状态驱动UI更新"的现代前端开发范式
- **组件化开发**：采用组件化架构，提高代码复用性和可维护性

#### 禁止使用的方案

- 忽略类型检查，依赖运行时错误处理
- 编写性能敏感的热路径代码
- 使用命令式UI更新模式
- 大而全的单体组件设计

### 1.2 社区最佳实践总结

#### 建议使用的方案

- **分布式架构思维**：为多设备协同设计应用架构
- **渐进式错误处理**：分层处理不同类型的错误
- **内存友好设计**：避免内存泄漏和过度内存占用
- **用户体验优先**：确保应用流畅性和响应性

#### 可以使用方案

- 使用华为云分布式日志追踪系统
- 采用模块化错误处理策略
- 实现智能内存管理机制
- 优化首屏加载和交互响应

---

## 一、管理组件拥有的状态

### @Local装饰器：组件内部状态

#### 概述

@Local表示组件内部的状态，使得自定义组件内部的变量具有观察变化的能力：

- 被@Local装饰的变量无法从外部初始化，因此必须在组件内部进行初始化
- 当被@Local装饰的变量变化时，会刷新使用该变量的组件
- @Local支持观测number、boolean、string、Object、class等基本类型以及Array、Set、Map、Date等内嵌类型
- @Local的观测能力仅限于被装饰的变量本身

#### 状态管理V1版本@State装饰器的局限性

状态管理V1使用@State装饰器定义组件中的基础状态变量，该状态变量常用来作为组件内部状态，在组件内使用。但由于@State装饰器又能够从外部初始化，因此无法确保@State装饰变量的初始值一定为组件内部定义的值。

#### 装饰器说明

| 装饰器参数 | 无 |
| 可装饰的变量类型 | Object、class、string、number、boolean、enum等基本类型以及Array、Date、Map、Set等内嵌类型。支持null、undefined以及联合类型 |
| 装饰变量的初始值 | 必须本地初始化，不允许外部传入初始化 |
| 变量传递 | 从父组件初始化：@Local装饰的变量仅允许本地初始化，无法从外部传入初始化 |
| 初始化子组件 | @Local装饰的变量可以初始化子组件中@Param装饰的变量 |
| 观察变化 | 使用@Local装饰的变量具有观察变化的能力。当装饰的变量发生变化时，会触发该变量绑定的UI组件刷新 |

#### 观察变化规则

- 当装饰的变量类型为boolean、string、number时，可以观察到对变量赋值的变化
- 当装饰的变量类型为类对象时，仅可以观察到对类对象整体赋值的变化，无法直接观察到对类成员属性赋值的变化
- 当装饰的变量类型为Array时，能观测到数组整体以及数组元素项的变化
- 当装饰Array、Set、Map、Date等内嵌类型时，可以观测到通过API调用带来的变化

#### 使用限制

- @Local装饰器只能在@ComponentV2装饰的自定义组件中使用
- @Local装饰的变量表示组件内部状态，不允许从外部传入初始化

---

### @Param装饰器：组件外部输入

#### 概述

@Param表示组件从外部传入的状态，使得父子组件之间的数据能够进行同步：

- @Param不仅可以接受组件外部输入，还可以接受@Local的同步变化
- 被@Param装饰的变量支持本地初始化，但不允许在组件内部直接修改
- 被@Param装饰的变量能够在初始化自定义组件时从外部传入，当数据源也是状态变量时，数据源的修改会同步给@Param
- @Param可以接受任意类型的数据源，包括普通变量、状态变量、常量、函数返回值等
- @Param装饰的变量变化时，会刷新该变量关联的组件
- @Param支持对基本类型（如number、boolean、string、Object、class）、内嵌类型（如Array、Set、Map、Date），以及null、undefined和联合类型进行观测
- 对于复杂类型如类对象，@Param会接受数据源的引用。在组件内可以修改类对象中的属性，该修改会同步到数据源
- @Param的观测能力仅限于被装饰的变量本身

#### 状态管理V1版本接受外部传入的装饰器的局限性

状态管理V1存在多种可接受外部传入的装饰器，常用的有@State、@Prop、@Link、@ObjectLink。这些装饰器使用有限制且不易区分，不当使用会导致性能问题。

#### 装饰器说明

| 装饰器参数 | 无 |
| 能否本地修改 | 否。若需要修改值，可使用@Param搭配@Once修改子组件的本地值。或通过@Event装饰器，修改@Param数据源的值 |
| 同步类型 | 由父到子单向同步 |
| 允许装饰的变量类型 | Object、class、string、number、boolean、enum等基本类型以及Array、Date、Map、Set等内嵌类型。支持null、undefined以及联合类型 |
| 被装饰变量的初始值 | 允许本地初始化，若不在本地初始化，则需要和@Require装饰器一起使用，要求必须从外部传入初始化 |
| 变量传递 | 从父组件初始化：@Param装饰的变量允许本地初始化，若无本地初始化则必须从外部传入初始化。当同时存在本地初始值与外部传入值时，优先使用外部传入值进行初始化 |
| 初始化子组件 | @Param装饰的变量可以初始化子组件中@Param装饰的变量 |
| 同步 | @Param可以和父组件传入的状态变量数据源（即@Local或@Param装饰的变量）进行同步，当数据源发生变化时，会将修改同步给子组件的@Param |
| 观察变化 | 使用@Param装饰的变量具有被观测变化的能力。当装饰的变量发生变化时，会触发该变量绑定的UI组件刷新 |

#### 观察变化规则

- 当装饰的变量类型为boolean、string、number类型时，可观察数据源同步变化
- 当装饰的变量类型为类对象时，仅可以观察到对类对象整体赋值的变化，无法直接观察到对类成员属性赋值的变化，对类成员属性的观察依赖@ObservedV2和@Trace装饰器

#### 使用限制

- @Param装饰器只能在@ComponentV2装饰的自定义组件中使用
- @Param装饰的变量表示组件外部输入，需要初始化。支持使用本地初始值或外部传入值进行初始化。当存在外部传入值时，优先使用外部传入值。不允许既不使用本地初始值，也不使用外部传入值
- 使用@Param装饰的变量在子组件中无法被直接修改。但是，如果装饰的变量是对象类型，在子组件中可以修改对象的属性。该修改会同步到数据源

#### 使用场景

##### 从父组件到子组件变量传递与同步

@Param能够接受父组件@Local或@Param传递的数据并与之变化同步。

##### 装饰Array类型变量

当装饰的对象是Array时，可以观察到Array整体的赋值，同时可以通过调用Array的接口push, pop, shift, unshift, splice, copyWithin, fill, reverse, sort更新Array中的数据。

##### 装饰Date类型变量

当装饰的对象是Date时，可以观察到Date整体的赋值，同时可通过调用Date的接口setFullYear, setMonth, setDate, setHours, setMinutes, setSeconds, setMilliseconds, setTime, setUTCFullYear, setUTCMonth, setUTCDate, setUTCHours, setUTCMinutes, setUTCSeconds, setUTCMilliseconds更新Date的属性。

##### 装饰Map类型变量

当装饰的对象是Map时，可以观察到对Map整体的赋值，同时可以通过调用Map的接口set, clear, delete更新Map中的数据。

##### 装饰Set类型变量

当装饰的对象是Set时，可以观察到对Set整体的赋值，同时可以通过调用Set的接口add, clear, delete更新Set中的数据。

##### 联合类型

@Param支持null、undefined以及联合类型。

---

### @Once装饰器：初始化同步一次

#### 概述

@Once装饰器在变量初始化时接受外部传入值进行初始化，后续数据源更改不会同步给子组件：

- @Once必须搭配@Param使用，单独使用或搭配其他装饰器使用都是不允许的
- @Once不影响@Param的观测能力，仅针对数据源的变化做拦截
- @Once与@Param装饰变量的先后顺序不影响使用功能
- @Once与@Param搭配使用时，可以在本地修改@Param变量的值

#### 装饰器说明

| 装饰器参数 | 无 |
| 使用条件 | 无法单独使用，必须配合@Param装饰器使用 |
| 限制条件 | @Once仅在@ComponentV2装饰的自定义组件中与@Param搭配使用 |

#### 使用场景

##### 变量仅初始化同步一次

@Once用于期望变量仅初始化同步数据源一次，之后不再继续同步变化的场景。

##### 本地修改@Param变量

当@Once与@Param结合使用时，可以解除@Param无法在本地修改的限制，并能够触发UI刷新。此时，使用@Param和@Once的效果类似于@Local，但@Param和@Once还能接收外部传入的初始值。

---

### @Event装饰器：规范组件输出

#### 概述

由于@Param装饰的变量在本地无法更改，使用@Event装饰器装饰回调方法并调用，可以实现更新数据源的变量，再通过@Local的同步机制，将修改同步回@Param装饰的变量，以此达到主动更新@Param装饰变量的效果。

- @Event用于装饰组件对外输出的方法
- @Event装饰的回调方法中参数以及返回值由开发者决定
- @Event装饰非回调类型的变量不会生效。当@Event未被外部初始化，但本地有默认值时，会使用本地默认的函数进行处理
- @Param标志着组件的输入，表明该变量受父组件影响，而@Event标志着组件的输出，可以通过该方法影响父组件。使用@Event装饰回调方法是一种规范，表明该回调作为自定义组件的输出。父组件需要判断是否提供对应方法用于子组件更改@Param变量的数据源

#### 装饰器说明

| 装饰器参数 | 无 |
| 允许装饰的变量类型 | 回调方法，例如()=>void、(x:number)=>boolean等。回调方法是否含有参数以及返回值由开发者决定 |
| 允许传入的函数类型 | 箭头函数 |
| 限制条件 | @Event只能用在@ComponentV2装饰的自定义组件中。当装饰非方法类型的变量时，不会有任何作用 |

#### 使用场景

##### 更改父组件中变量

使用@Event可以更改父组件中变量，当该变量作为子组件@Param变量的数据源时，该变化会同步回子组件的@Param变量。

##### 值得注意的是

使用@Event修改父组件的值是立刻生效的，但从父组件将变化同步回子组件的过程是异步的，即在调用完@Event的方法后，子组件内的值不会立刻变化。这是因为@Event将子组件值实际的变化能力交由父组件处理，在父组件实际决定如何处理后，将最终值在渲染之前同步回子组件。

---

## 二、管理数据对象的状态

### @ObservedV2装饰器和@Trace装饰器：类属性变化观测

#### 概述

@ObservedV2与@Trace装饰器用于装饰类以及类中的属性，使得被装饰的类和属性具有深度观测的能力：

- @ObservedV2与@Trace装饰器需要配合使用，单独使用@ObservedV2装饰器或@Trace装饰器没有任何作用
- 被@Trace装饰器装饰的属性property变化时，仅会通知property关联的组件进行刷新
- 在嵌套类中，嵌套类中的属性property被@Trace装饰且嵌套类被@ObservedV2装饰时，才具有触发UI刷新的能力
- 在继承类中，父类或子类中的属性property被@Trace装饰且该property所在类被@ObservedV2装饰时，才具有触发UI刷新的能力
- 未被@Trace装饰的属性用在UI中无法感知到变化，也无法触发UI刷新
- 使用@ObservedV2与@Trace装饰器的类，需通过new操作符实例化后，才具备被观测变化的能力

#### 状态管理V1版本对嵌套类对象属性变化直接观测的局限性

现有状态管理V1版本无法实现对嵌套类对象属性变化的直接观测。

#### 装饰器说明

##### @ObservedV2类装饰器

| 装饰器参数 | 无 |
| 类装饰器 | 装饰class。需要放在class的定义前，使用new创建类对象 |
| 观察能力 | 使用@ObservedV2装饰的类中被@Trace装饰的属性具有被观测变化的能力，当该属性值变化时，会触发该属性绑定的UI组件刷新 |

##### @Trace成员变量装饰器

| 装饰器参数 | 无 |
| 可装饰的变量 | class中成员属性。属性的类型可以为number、string、boolean、class、Array、Date、Map、Set等类型 |
| 观察能力 | 属性被@Trace装饰时，能够观测到属性值的变化，并触发关联的UI组件刷新 |

#### 使用限制

- @ObservedV2只能装饰class，无法装饰自定义组件
- @Trace不能用在没有被@ObservedV2装饰的class上
- @Trace是class中属性的装饰器，不能用在struct中
- @ObservedV2、@Trace不能与@Observed、@Track混合使用
- @ObservedV2、@Trace装饰的类不能和@State等V1的装饰器混合使用，编译时报错

#### 观察能力

##### @Trace装饰内置类型时

可以观测各自API导致的变化：

| 类型 | 可观测变化的API |
| Array | push, pop, shift, unshift, splice, copyWithin, fill, reverse, sort |
| Date | setFullYear, setMonth, setDate, setHours, setMinutes, setSeconds, setMilliseconds, setTime, setUTCFullYear, setUTCMonth, setUTCDate, setUTCHours, setUTCMinutes, setUTCSeconds, setUTCMilliseconds |
| Map | set, clear, delete |
| Set | add, clear, delete |

#### 使用限制

- 非@Trace装饰的成员属性用在UI上无法触发UI刷新
- @Trace装饰内置类型时，可以观测各自API导致的变化
- @Trace装饰对象数组时，可以观测到数组项的变化

---

### @Monitor装饰器：状态变量修改监听

#### 概述

@Monitor装饰器用于监听状态变量修改，使得状态变量具有深度监听的能力：

- @Monitor装饰器支持在@ComponentV2装饰的自定义组件中使用，未被状态变量装饰器@Local、@Param、@Provider、@Consumer、@Computed装饰的变量无法被@Monitor监听到变化
- @Monitor装饰器支持在类中与@ObservedV2、@Trace配合使用，不允许在未被@ObservedV2装饰的类中使用@Monitor装饰器
- 未被@Trace装饰的属性无法被@Monitor监听到变化
- 当观测的属性变化时，@Monitor装饰器定义的回调方法将被调用
- 判断属性是否变化使用的是严格相等（===），当严格相等判断的结果是false（即不相等）的情况下，就会触发@Monitor的回调
- 当在一次事件中多次改变同一个属性时，将会使用初始值和最终值进行比较以判断是否变化
- 单个@Monitor装饰器能够同时监听多个属性的变化，当这些属性在一次事件中共同变化时，只会触发一次@Monitor的回调方法
- @Monitor装饰器具有深度监听的能力，能够监听嵌套类、多维数组、对象数组中指定项的变化。对于嵌套类、对象数组中成员属性变化的监听要求该类被@ObservedV2装饰且该属性被@Trace装饰
- 当@Monitor监听整个数组时，更改数组的某一项不会被监听到
- 无法监听内置类型（Array、Map、Date、Set）的API调用引起的变化

#### 装饰器说明

| 装饰器参数 | 字符串类型的对象属性名。可同时监听多个对象属性，每个属性以逗号隔开，例如@Monitor('prop1', 'prop2') |
| 可装饰的变量 | 自定义组件中成员变量。属性的类型可以为number、string、boolean、class、Array、Date、Map、Set等类型。支持装饰箭头函数 |
| 监听变化 | 当监听的属性发生变化时，会触发该回调方法。该回调方法以IMonitor类型的变量作为参数，开发者可以从该参数中获取变化前后的相关信息 |

#### 使用限制

- @Monitor装饰器存在以下使用限制：
  - @Monitor装饰器只能在@ComponentV2装饰的自定义组件中使用
  - @Monitor装饰的变量需要被@Local、@Param、@Provider、@Consumer、@Computed装饰，未被状态变量装饰器装饰的变量在变化时无法被监听
  - @Monitor装饰器支持在类中与@ObservedV2、@Trace配合使用，不允许在未被@ObservedV2装饰的类中使用@Monitor装饰器

#### 使用场景

##### 在一次事件中多次改变同一个属性

当在一次事件中多次改变同一个属性时，将会使用初始值和最终值进行比较以判断是否变化。

##### 对象整体改变，但监听的属性不变时，不触发@Monitor回调

下面的例子中，点击Button('change info name')更改info中的name属性或点击Button('change info age')更改age的值时，均会触发info注册的@Monitor回调。在这两个回调中，由于无法获取数据更改前的值，在业务逻辑更加复杂的场景下，无法准确知道是哪一个属性或元素发生了改变从而触发了@Watch事件，这不便于开发者对变量的更改进行准确监听。

---

### @SyncMonitor装饰器：状态变量修改同步监听

`@SyncMonitor` 从 API version 23 起支持，用于在 `@ComponentV2` 自定义组件或 `@ObservedV2` 类中同步监听 V2 状态变量或 `@Trace` 属性。

- 监听目标必须是 V2 状态变量，或 `@ObservedV2` 类中被 `@Trace` 标记的属性。
- 支持多个路径、嵌套类、多维数组和对象数组的深层路径监听。
- 回调同步执行；同一事件内多次修改同一属性时，回调可按每次修改触发。
- 支持 Array、Map、Set、Date 的文档定义 API 变化。
- 从 API version 23 起支持路径末尾通配符 `*`；通配符不能位于路径开头或中间。
- `@Monitor` 与 `@SyncMonitor` 的详细对比、`IMonitor` 取值和通配符限制见 [02-observation-and-monitor.md](./text/02-observation-and-monitor.md)。

---

### @Computed装饰器：计算属性

#### 概述

@Computed为方法装饰器，装饰getter方法。@Computed会检测被计算的属性变化，当被计算的属性变化时，@Computed只会被求解一次。

- 不建议在@Computed中修改变量，错误的使用会导致数据无法被追踪或appfreeze等问题
- 对于简单的计算，不建议使用计算属性，因为计算属性本身也有开销
- 对于复杂的计算，@Computed能带来性能收益

#### 装饰器说明

| 装饰器参数 | 无 |
| 支持类型 | getter访问器 |
| 从父组件初始化 | 禁止 |
| 可初始化子组件 | @Param。@Computed装饰的属性是只读的，不允许赋值 |
| 被执行的时机 | @ComponentV2中的@Computed会在自定义组件创建的时候初始化，触发@Computed计算 |
| @ObservedV2装饰的类中的@Computed，会在@ObservedV2装饰的类实例创建后，异步初始化，触发@Computed计算 |
| 在@Computed中计算的状态变量被改变时，计算属性会重新计算 |
| 是否允许赋值 | @Computed装饰的属性是只读的，不允许赋值，详情见使用限制 |

#### 使用限制

- @Computed为方法装饰器，仅能装饰getter方法
- @Computed装饰的方法只有在初始化，或者其被计算的状态变量改变时，才会发生重新计算
- 不建议开发者在@Computed装饰的getter方法中做除获取数据外其余的逻辑操作
- @Computed不能和双向绑定连用，@Computed装饰的属性是只读的，开发者自己实现的计算属性的setter不生效，且产生编译时报错

#### 使用场景

##### 当被计算的属性变化时，@Computed装饰的getter访问器只会被求解一次

点击第一个Button改变lastName，触发@Computed fullName重新计算。this.fullName被绑定在两个Text组件上，观察fullName日志，可以发现，计算只发生了一次。对于前两个Text组件，this.lastName + ' '+ this.firstName这段逻辑被求解了两次。

##### 对于前两个Text组件，this.lastName + ' '+ this.firstName这段逻辑被求解了两次

如果UI中有多处需要使用this.lastName + ' '+ this.firstName这段计算逻辑，可以使用计算属性，减少计算次数。

点击第二个Button，age自增，UI无变化。因为age非状态变量，只有被观察到的变化才会触发@Computed fullName重新计算。

##### @Computed为状态管理V2提供的能力

@Computed为状态管理V2提供的能力，只能在@ComponentV2和@ObservedV2中使用。

##### 多个@Computed一起使用时，警惕循环求解

以防止计算过程中的死循环。

---

### @Type装饰器：标记类属性的类型

#### 概述

@Type标记类属性，配合PersistenceV2使用，防止序列化时类丢失属性的复杂类型信息。

- @Type标记类属性，使得类属性序列化时不丢失类型信息，便于类的反序列化
- 对于与PersistenceV2关联的@ObservedV2对象，该对象的@Trace属性的变化，会触发整个关联对象的自动持久化；非@Trace属性的变化则不会，如有必要，可调用PersistenceV2 API手动持久化
- 请注意：被PersistenceV2持久化的类属性必须要有初值，否则不支持持久化

#### 装饰器说明

| 装饰器参数 | type：类型 |
| 可装饰的类型 | Object class以及Array、Date、Map、Set等内嵌类型 |
| 使用限制 | 只能用在@ObservedV2装饰的类中，不能用在自定义组件中 |

#### 使用限制

- 不支持collections.Set、collections.Map等类型
- 不支持非built-in类型，如PixelMap、NativePointer、ArrayList等Native类型
- 不支持简单类型，如string、number、boolean等
- 不支持构造函数含参的类

#### 使用场景

##### 持久化数据

import { PersistenceV2, Type } from '@kit.ArkUI';

@ObservedV2
class Sample {
  @Trace public sample: Sample = new Sample();
}

对于复杂对象需要@Type修饰，确保序列化成功，去掉@Type会反序列化值失败。

---

## 三、管理应用拥有的状态

### @Provider装饰器和@Consumer装饰器：跨组件层级双向同步

#### 概述

@Provider和@Consumer用于跨组件层级数据双向同步，可以使得开发者不用拘泥于组件层级：

- @Provider，即数据提供方，其所有的子组件都可以通过@Consumer绑定相同的key来获取@Provider提供的数据
- @Consumer，即数据消费方，可以通过绑定同样的key获取其最近父节点的@Provider的数据，当查找不到@Provider的数据时，使用本地默认值
- @Provider和@Consumer装饰的数据类型需要一致
- @Provider和@Consumer提供了跨组件层级数据双向同步的能力

#### @Provider和@Consumer vs @Provide和@Consume能力对比

在状态管理V1版本中，提供跨组件层级双向的装饰器为@Provide和@Consume，当前文档介绍的是状态管理V2装饰器@Provider和@Consumer。虽然两者名字和功能类似，但在特性上还存在一些差异。

#### 装饰器说明

##### @Provider语法

@Provider(aliasName?: string) varName : varType = initValue

##### @Provider属性装饰器

| 装饰器参数 | aliasName?: string，别名，缺省时默认为属性名 |
| 支持类型 | 自定义组件中成员变量。属性的类型可以为number、string、boolean、class、Array、Date、Map、Set等类型。支持装饰箭头函数 |
| 从父组件初始化 | 禁止 |
| 本地初始化 | 必须本地初始化 |
| 观察能力 | 能力等同于@Trace。变化会同步给对应的@Consumer |

##### @Consumer语法

@Consumer(aliasName?: string) varName : varType = initValue

##### @Consumer属性装饰器

| 装饰器参数 | aliasName?: string，别名，缺省时默认为属性名，向上查找最近的@Provider。可同时监听多个对象属性，这些属性之间用","隔开 |
| 可装饰的变量 | 自定义组件中成员变量。属性的类型可以为number、string、boolean、class、Array、Date、Map、Set等类型。支持装饰箭头函数 |
| 从父组件初始化 | 禁止 |
| 本地初始化 | 必须本地初始化。API version 20以前，@Consume禁止本地初始化，当找不到对应@Provide的时候，会抛出异常；从API version 20开始，@Consume支持设置默认值，如果没有设置默认值，且找不到对应@Provide时，会抛出异常 |
| 观察能力 | 能力等同于@Trace。变化会同步给对应的@Provider |

##### aliasName和属性名

@Provider和@Consumer接受可选参数aliasName，没有配置参数时，使用属性名作为默认的aliasName。

#### 变量传递

| 传递规则 | 说明 |
| 从父组件初始化 | @Provider和@Consumer装饰的变量仅允许本地初始化，不允许从外部传入初始化 |
| 初始化子组件 | @Provider和@Consumer装饰的变量可以初始化子组件中@Param装饰的变量 |
| 同步 | @Provider和@Consumer装饰的变量可以和父组件传入的状态变量数据源（即@Local或@Param装饰的变量）进行同步，当数据源发生变化时，会将修改同步给子组件的@Param |

#### 使用限制

- @Provider和@Consumer为自定义组件的属性装饰器，只能装饰自定义组件内的属性，不能装饰class的属性
- @Provider和@Consumer为状态管理V2装饰器，只能在@ComponentV2中使用，不能在@Component中使用
- @Provider和@Consumer只支持本地初始化，不支持外部传入初始化

#### 使用场景

##### @Provider和@Consumer双向同步

建立双向绑定关系。Child中@Consumer() str: string = 'world'向上查找，查找到Parent中声明的@Provider() str: string = 'hello'。@Consumer() str: string = 'world'初始化为其查找到的@Provider的值，即'hello'。两者建立双向同步关系。

点击Parent中的按钮，改变@Provider装饰的str，通知其对应的@Consumer，对应UI刷新。

点击Child中的按钮，改变@Consumer装饰的str，通知其对应的@Provider，对应UI刷新。

##### @Provider重名时，@Consumer向上查找其最近的@Provider

@Provider可以在组件树上重名，@Consumer会向上查找其最近父节点的@Provider的数据。

##### @Provider和@Consumer初始化@Param

@Provider和@Consumer装饰的变量可以初始化子组件中@Param装饰的变量。

##### @Provider和@Consumer装饰回调事件用于组件之间完成行为抽象

当需要在父组件中向子组件注册回调函数时，可以使用@Provider和@Consumer装饰回调方法来实现。

---

## 四、AppStorageV2：应用全局UI状态存储

#### 概述

AppStorageV2是提供状态变量在应用级全局共享的能力，开发者可以通过connect绑定同一个key，进行跨ability的数据共享：

- AppStorageV2是在应用UI启动时会被创建的单例。它的目的是为了提供应用状态数据的中心存储，这些状态数据在应用级别都是可访问的
- 数据通过唯一的键字符串值访问
- 需要注意的是，AppStorage与AppStorageV2之间的数据互不共享
- AppStorageV2可以修改connect的返回值，实现与UI组件的同步
- AppStorageV2支持应用的主线程内多个UIAbility实例间的状态共享

#### 与 ArkData 持久化的边界

- `AppStorageV2` 与 `PersistenceV2` 面向 UI 状态共享和 UI 状态持久化，不替代业务数据持久化。
- 轻量用户设置、首次启动标记、开关状态等 Key-Value 数据应路由到 `harmonyos-preferences-persistence`。
- 结构化业务数据、关系型查询、事务、ResultSet、分布式 KV、DataShare、UDMF、ArkData Intelligence 与 ArkData cloudData 策略应路由到 `harmonyos-arkdata`。
- 当状态对象来自 ArkData 查询结果时，应先在 service/model 层转换为具名 class 或 interface，再进入 V2 状态对象；不要在 UI 状态中直接散落数据库行对象或未类型化对象字面量。

#### 使用说明

##### connect

创建或获取存储的数据。

| 参数 | 说明 |
| key | 存储的键名，类型为string |
| defaultValue | 可选参数，未指定key时，使用第二个参数作为默认构造器；否则使用第三个参数作为默认构造器（第二个参数非法也使用第三个参数作为默认构造器） |
| 返回值 | 返回值类型为T，与存储的数据类型一致 |

##### remove

删除指定key的存储数据。删除AppStorageV2中不存在的key会报警告。

##### keys

返回所有AppStorageV2中的key。包括module级别存储路径和应用级别存储路径中的所有key。

##### save

手动持久化数据。将数据存入磁盘时，需要对数据进行序列化；当某个key序列化失败时，错误是不可预知的；可调用该接口捕获异常。

#### 使用限制

- 需要配合UI使用（UI线程），不能在其他线程使用，如不支持@Sendable
- 不支持collections.Set、collections.Map等类型
- 不支持非built-in类型，如PixelMap、NativePointer、ArrayList等Native类型
- 单个key支持数据大小约8k，过大会导致持久化失败
- 持久化的数据必须是class对象，不支持容器类型（如Array、Set、Map），不支持built-in的构造对象（如Date、Number），不支持持久化基本类型（如string、number、boolean）
- 不支持循环引用的对象
- 只有@Trace的数据改变会触发自动持久化，如V1状态变量、@Observed对象、普通数据的改变不会触发持久化
- 不宜大量持久化数据，可能会导致页面卡顿
- @Provider和@Consumer不建议混用，如果混用，key不能一样，否则应用crash

#### 使用场景

##### 在两个页面之间存储数据

数据在页面之间传递和共享。

##### 使用@ObservedV2和@Trace装饰的类

对于复杂对象需要@Type修饰，确保序列化成功，去掉@Type会反序列化值失败。

---

## 五、语法糖

### $$语法：系统组件双向同步

#### 概述

$$运算符为系统组件提供TS变量的引用，使得TS变量和系统组件的内部状态保持同步。

#### 使用规则

- 当前$$支持基础类型变量，当该变量使用@State、@Link、@Prop、@Provide等状态管理V1装饰器装饰，或者@Local等状态管理V2装饰器装饰时，变量值的变化会触发UI刷新
- 内部状态的具体含义取决于组件。例如，TextInput组件的text参数

#### 当前$$支持的组件

| 组件 | 支持的参数/属性 | 起始API版本 |
| Checkbox | select | 10 |
| CheckboxGroup | selectAll | 10 |
| DatePicker | selected | 10 |
| MenuItem | selected | 10 |
| Panel | mode | 10 |
| Radio | checked | 10 |
| Rating | rating | 10 |
| Search | value | 10 |
| SideBarContainer | showSideBar | 10 |
| Slider | value | 10 |
| Stepper | index | 10 |
| Swiper | index | 10 |
| Tabs | index | 10 |
| TextArea | text | 10 |
| TextInput | text | 10 |
| TextPicker | selected、value | 10 |
| Toggle | isOn | 10 |
| AlphabetIndexer | selected | 10 |
| Select | selected、value | 10 |
| BindSheet | isShow | 10 |
| BindContentCover | isShow | 10 |
| Refresh | refreshing | 8 |
| GridItem | selected | 10 |
| ListItem | selected | 10 |

#### 使用示例

以TextInput方法的text参数为例：

```typescript
@Entry
@ComponentV2
struct TextInputExample {
  @Local text: string = '';
  controller: TextInputController = new TextInputController();

  build() {
    Column({ space: 20 }) {
      Text(this.text)
      TextInput({ text: $$this.text, placeholder: 'input your word...', controller: this.controller })
        .placeholderColor(Color.Grey)
        .placeholderFont({ size: 14, weight: 400 })
        .caretColor(Color.Blue)
        .width(300)
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
  }
}
```

---

### !!语法：双向绑定

#### 概述

!!双向绑定语法，是一个语法糖方便开发者实现数据双向绑定，用于初始化子组件的@Param和@Event。其中@Event方法名需要声明为"$" + @Param属性名，详见使用场景。

#### 说明

- !!语法从API version 12开始支持
- 如果使用了!!双向绑定语法，表明父组件的变化会同步给子组件，子组件的变化也会同步给父组件
- 父组件未使用!!时，变化是单向的
- !!双向绑定语法不支持多层父子组件传递
- 不支持与@Event混用。从API version 18开始，当使用!!双向绑定语法给子组件传递参数时，给对应的@Event方法传参会编译报错
- 当使用3个或更多感叹号（!!!、!!!!、!!!!!等）时，不支持双向绑定功能
- 系统组件参数双向绑定。$$运算符为系统组件提供TS变量的引用，使得TS变量和系统组件的内部状态保持同步。添加方式是在变量名后添加，例如isShow!!

#### 使用场景

##### 自定义组件间双向绑定

在Index中构造Star子组件，双向绑定父子组件中的value属性，并初始化子组件的@Param value和@Event $value。

##### @Param与@Event装饰器配合使用的双向绑定语法糖

Child({ value: this.value, $value: (val: number) => { this.value = val; } })

上述语法可以简化为!!双向绑定语法糖。

##### 使用限制

- !!双向绑定语法不支持多层父子组件传递
- 不支持与@Event混用
- 当使用3个或更多感叹号（!!!、!!!!、!!!!!等）时，不支持双向绑定功能
- 系统组件参数双向绑定。$$运算符为系统组件提供TS变量的引用，使得TS变量和系统组件的内部状态保持同步。添加方式是在变量名后添加，例如isShow!!
- 内部状态的含义由组件决定。例如，bindMenu组件的isShow参数

---

## 最佳实践和常见问题

### 开发原则策略

#### 建议使用的方案

- 类型安全优先：始终使用明确的类型声明
- 单一职责原则：每个函数/类只负责一个明确功能
- 错误处理完备：对所有可能出错的情况进行处理
- 性能意识：在开发过程中始终考虑性能影响
- API兼容性：关注API版本变化，及时迁移已弃用API

#### 禁止使用的方案

- 类型模糊：避免使用any和unknown类型
- 职责混淆：禁止函数/类承担过多职责
- 忽略错误：避免忽略潜在的错误情况
- 性能忽视：禁止忽视性能影响
- API滞后：避免使用已弃用的API

#### 可以使用方案

- 渐进式类型：逐步引入更严格的类型检查
- 职责分解：将复杂职责分解为多个小职责
- 错误分类：对不同类型的错误进行分类处理
- 性能优化：在必要时进行性能优化
- 版本适配：为不同API版本提供适配方案

#### 替代方案

- 使用函数式编程范式
- 采用领域驱动设计（DDD）
- 实施测试驱动开发（TDD）
- 使用性能分析工具

### 代码风格策略

#### 建议使用的方案

- 一致性：保持团队内的代码风格一致
- 可读性：编写易于理解和维护的代码
- 模块化：将功能拆分为独立的模块
- 测试驱动：优先编写测试用例

#### 禁止使用的方案

- 风格混乱：避免代码风格不一致
- 复杂难懂：禁止编写难以理解的代码
- 巨型模块：避免创建过于庞大的模块
- 测试滞后：禁止在功能完成后才编写测试

#### 可以使用方案

- 代码格式化：使用自动化代码格式化工具
- 代码审查：通过代码审查确保代码质量
- 模块拆分：将大模块拆分为更小的功能单元
- 测试覆盖：确保测试覆盖关键业务逻辑

#### 替代方案

- 使用代码质量度量工具
- 采用结对编程实践
- 实施持续集成流程
- 使用行为驱动开发（BDD）

### 持续改进策略

#### 建议使用的方案

- 代码审查：定期进行代码审查和改进
- 性能监控：持续监控应用性能指标
- 技术债务：及时处理技术债务
- 知识分享：促进团队技术成长和知识传承
- API更新跟踪：持续关注HarmonyOS API变化

#### 禁止使用的方案

- 审查缺失：避免缺少代码审查环节
- 性能忽视：禁止忽视性能监控
- 债务积累：避免技术债务的持续积累
- 知识封闭：禁止知识分享的封闭态度
- API滞后：避免对API更新的忽视

#### 可以使用方案

- 自动化审查：使用自动化代码审查工具
- 性能基准：建立性能基准和监控体系
- 债务管理：建立技术债务管理机制
- 技术分享：定期组织技术分享会议
- 更新计划：制定API更新迁移计划

#### 替代方案

- 使用DevOps实践
- 采用敏捷开发方法
- 实施持续交付流程
- 使用学习型组织模式
- 采用云原生架构

---

## 总结

本文档为ArkTS状态管理V2提供了全面的策略指导，开发团队应严格遵守这些策略，确保代码质量和项目可维护性。基于RayTV项目的实际经验，特别强调了API兼容性和已弃用API迁移的重要性。
