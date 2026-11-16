---
name: "harmonyos-ui-dev-debug-tuning"
description: "提供鸿蒙 UI 调试、预览与调优指南，覆盖崩溃/无响应、显示异常、UIContext、预览、Inspector、Trace、性能和常见问题。涉及 UI 调试或性能排查时调用。"
---

# UI开发调试调优开发指南

本技能严格依据本地文档切片编写，切片内容来源于 `/Users/bytedance/Documents/my-demo/starflow/file-md-text/UI开发调试调优.md`、`/Users/bytedance/Documents/my-demo/HM/hm-skill/docs/关键场景示例.md`、历史文档快照（原文已下线，需按事实来源裁决链复核）与历史文档快照（原文已下线，需按事实来源裁决链复核）的组件预览章节，禁止补充文档未定义的能力、API、行为或参数。

## 1. 使用原则

- 仅以本技能 `text/` 目录中的文档切片为依据，禁止引入文档未描述的行为与参数。
- 收到需求后先做“功能切片路由”，只加载命中的切片文件，避免一次性注入全部上下文。
- 输出 ArkTS / NDK 示例时，每个关键实现都必须添加文档引用注释；依据 UI 调试切片时使用 `// 文档依据：UI开发调试调优.md Lx-Ly`，依据关键场景切片时使用 `// 文档依据：关键场景示例.md Lx-Ly`。
- 若用户请求超出文档边界，必须明确说明“文档未定义，当前技能不实现”。

## 状态管理问题分工

- 状态装饰器语义、监听时序、状态代理和 V1/V2 迁移转 `arkts-state-management-v2`。
- 本技能只承接状态不刷新、状态关联组件过多、渲染负载和性能问题所需的 hidumper、jsdump、ArkUI Inspector、Profiler、Trace 等证据采集与分析。
- 推荐的状态不刷新排查顺序为：依赖是否收集、赋值前后是否变化、对象是否可观察、状态装饰器和数据流是否正确、目标组件是否执行更新。
- 组件复用和冻结的 API 语义转 `harmonyos-arkui-component-reuse`；本技能只分析其对创建、回收、刷新和性能的影响。

## 2. 功能切片路由

按需加载下列切片文件：

| 切片 | 适用关键词 | 加载文件 |
|---|---|---|
| A. 索引 | UI开发调试调优、切片、目录 | [00-index.md](./text/00-index.md) |
| B. 稳定性概述 | 稳定性、崩溃、无响应、资源泄漏、FaultLogger、jscrash、cppcrash、AppFreeze | [01-stability-overview.md](./text/01-stability-overview.md) |
| C. 崩溃问题 | 应用崩溃、闪退、SIGSEGV、Use-After-Free、@Consume/@Provide、@Link | [02-crash-common-issues.md](./text/02-crash-common-issues.md) |
| D. 无响应问题 | 应用无响应、冻屏、AppFreeze、任务超时、主线程耗时、IPC互锁 | [03-freeze-common-issues.md](./text/03-freeze-common-issues.md) |
| E. 显示异常调试 | UI显示异常、布局信息、InspectorTree、getInspectorTree、getRectangleById、ComponentUtils | [04-ui-display-abnormal.md](./text/04-ui-display-abnormal.md) |
| F. UIContext 异常调试 | UIContext 无效、实例ID日志、setStyledString 异常、多窗口、进程缓存 | [05-uicontext-invalid.md](./text/05-uicontext-invalid.md) |
| G. UI 调优工具 | hidumper、jsdump、状态管理调试调优、ArkUI Inspector、Trace、限制 | [06-ui-tuning.md](./text/06-ui-tuning.md) |
| H. 高性能开发 | CPU Profiler、Trace、惰性加载、布局简化、复用、状态精控 | [07-high-performance.md](./text/07-high-performance.md) |
| I. 常见问题总览 | 常见问题、FAQ | [08-faq-overview.md](./text/08-faq-overview.md) |
| J. Navigation 动画 | Navigation、NavDestination、Dialog 蒙层、共享元素、zIndex、geometryTransition | [09-faq-navigation-animation.md](./text/09-faq-navigation-animation.md) |
| K. 自定义节点 | 自定义节点、BuilderNode、NodeContent、dispose、GC、hidumper | [10-faq-custom-node.md](./text/10-faq-custom-node.md) |
| L. 按钮与选择 | Slider、选择组件、对齐 | [11-faq-button-selection.md](./text/11-faq-button-selection.md) |
| M. 文本 | TextInput/TextArea、焦点、光标、遮挡、FocusController、CursorControl | [12-faq-text.md](./text/12-faq-text.md) |
| N. 动态属性 | AttributeModifier、动态属性、jscrash、异常跳转 | [13-faq-dynamic-attrs.md](./text/13-faq-dynamic-attrs.md) |
| O. 命令式节点 | FrameNode、NodeController、dispose、getMeasuredSize、jscrash | [14-faq-imperative-node.md](./text/14-faq-imperative-node.md) |
| P. UI 并行化 | 多线程 NDK、ARKUI_MULTI_THREAD_NATIVE_NODE、错误码、Attached、线程安全 | [15-faq-parallel.md](./text/15-faq-parallel.md) |
| Q. 关键场景总览 | 关键场景示例、性能、功耗、稳定性、边界 | [16-key-scenes-index.md](./text/16-key-scenes-index.md) |
| R. 渲染与列表性能 | 组件嵌套、LazyForEach、cachedCount、组件复用、Grid、Swiper、WaterFlow | [17-rendering-list-performance.md](./text/17-rendering-list-performance.md) |
| S. 启动与资源性能 | 冷启动、生命周期耗时、包体积、内存、图片资源加载 | [18-startup-resource-performance.md](./text/18-startup-resource-performance.md) |
| T. ArkWeb 与传输性能 | Web预处理、离线Web、JSBridge、图片白块、文件上传下载 | [19-arkweb-image-transfer-performance.md](./text/19-arkweb-image-transfer-performance.md) |
| U. 功耗场景 | Vsync、displaySync、NativeVsync、Buffer空跑、Web冻结、视频可见性 | [20-power-frame-buffer.md](./text/20-power-frame-buffer.md) |
| V. 稳定性关键案例 | CppCrash、JS Crash、资源泄漏、Freeze、OOM、JSON解析报错 | [21-stability-key-cases.md](./text/21-stability-key-cases.md) |
| W. 序列化与并行化 | TurboTransJSON、TurboTransProtobuf、TaskPool、Sendable | [22-serialization-parallel-performance.md](./text/22-serialization-parallel-performance.md) |
| X. UI预览 | 页面预览、极速预览、组件预览、Inspector双向预览、动态分辨率 | [23-ui-preview.md](./text/23-ui-preview.md) |

## 3. 文档覆盖矩阵

实现“UI开发调试调优”相关需求时，必须覆盖（且不超出）以下全部文档点：

1. UI稳定性故障调试：稳定性分类、jscrash/cppcrash/AppFreeze 与参考入口 [01-stability-overview.md](./text/01-stability-overview.md)
2. 崩溃常见问题：Native XComponent 回调/对象生命周期、状态装饰器误用等 [02-crash-common-issues.md](./text/02-crash-common-issues.md)
3. 无响应常见问题：主线程耗时/同步等待/互锁等定位思路 [03-freeze-common-issues.md](./text/03-freeze-common-issues.md)
4. UI显示异常调试：布局信息获取接口、调用时机与案例 [04-ui-display-abnormal.md](./text/04-ui-display-abnormal.md)
5. UIContext 异常调试：无效 UIContext 的异常/日志特征与修复策略 [05-uicontext-invalid.md](./text/05-uicontext-invalid.md)
6. UI调优：状态管理 hidumper/jsdump、Inspector 与 Trace 能力及限制 [06-ui-tuning.md](./text/06-ui-tuning.md)
7. UI高性能开发：Profiler/Inspector 工具驱动与核心优化思路 [07-high-performance.md](./text/07-high-performance.md)
8. 常见问题：Navigation 动画、自定义节点、按钮选择、文本、动态属性、命令式节点、并行化 [09-15](./text/00-index.md)
9. 关键性能场景：组件嵌套、懒加载、长列表、瀑布流、Grid、Swiper、启动、资源、Web、上传下载、图片白块、序列化和并行化 [16-22](./text/00-index.md)
10. 功耗与稳定性关键案例：Vsync、Buffer、资源泄漏、Freeze、CppCrash、JS Crash、OOM 和 JSON 解析错误定位 [20-21](./text/00-index.md)
11. UI预览：页面预览、极速预览、组件预览、Inspector双向预览和动态分辨率 [23-ui-preview.md](./text/23-ui-preview.md)

## 4. 关键规则（严格按文档）

### 4.1 显示异常定位的调用时机

- 使用同步接口查询布局信息时，若布局尚未完成渲染（例如组件刚隐藏/显示），可能查询到旧布局或临时布局；应选择合适时机（延迟/监听 onAreaChange 等）再查询。  

### 4.2 UIContext 失效与修复

- 当使用已失效 UIContext（对应 UI 实例已销毁）会导致 UI 操作无效或出现“param uiContext error”等异常；应重新通过自定义组件 `getUIContext` 或窗口 `getUIContext` 获取有效实例。  

### 4.3 调试工具限制

- 文档提及因隐私安全政策，已上架应用市场的应用不支持使用 ArkUI Inspector。  

### 4.4 关键场景处理边界

- `docs/关键场景示例.md` 只作为性能、功耗、稳定性场景依据；具体组件 API、参数、版本和系统能力仍路由到对应专题 skill。
- 长列表、瀑布流、Grid、Swiper、Tabs、Image、ArkWeb、上传下载、Ability 生命周期、RDB、displaySync 等若涉及具体实现，必须联动对应 skill，不在本技能中扩写未定义 API。
- TurboTransJSON 与 TurboTransProtobuf 当前只作为关键场景索引和选型事实记录；现有 skill 不承接其完整 API、插件配置和装饰器全集。
- TaskPool/Worker 并发改造、Sendable 线程规则转 `arkts-concurrency-taskpool-worker-skill`；本技能只负责卡顿、主线程耗时和 Trace/Profiler 证据定位。
- util.Aspect、Aspect 插件、AbcKitTS、UIObserver/hiAppEvent 埋点方案转 `harmonyos-application-instrumentation-skill`；本技能只负责调试调优链路和证据分析。
- `@kit.PerformanceAnalysisKit` 的 HiLog、HiAppEvent 系统事件/Watcher/Processor/EventPolicy、HiTraceMeter、HiTraceChain、HiChecker、HiDebug、FaultLogExtensionAbility、HiRetrieval 与 jsLeakWatcher 转 `harmonyos-performance-analysis-kit`；本技能只使用其产生的日志、事件或 trace 作为 UI 证据，不能替代其 API、版本、设备和数据处理约束。
- UI 运行时组件树、布局回调和媒体查询转 `harmonyos-ui-system-scenarios`；本技能只负责调试证据、预览限制和性能分析。

## 5. 关键实现模板（带文档引用注释）

### 5.1 UI显示异常：在布局稳定后再查询节点信息

```ts
// 文档依据：UI开发调试调优.md L219-L232
// 关键点：选择合适调用时机、可结合 onAreaChange 等回调，避免读取未更新的旧布局信息
```

### 5.2 UIContext 异常：重新获取有效 UIContext

```ts
// 文档依据：UI开发调试调优.md L472-L485
// 方式一：this.getUIContext()
// 方式二：window.getUIContext()
```

### 5.3 状态管理 hidumper/jsdump：参数含义与组合查询

```ts
// 文档依据：UI开发调试调优.md L490-L507
// jsdump/viewHierarchy/r/viewId/stateVariable/registeredElementIds
```

### 5.4 并行化：获取多线程 NDK 接口集合

```ts
// 文档依据：UI开发调试调优.md L2042-L2047
// 通过 OH_ArkUI_GetModuleInterface 入参传入 ARKUI_MULTI_THREAD_NATIVE_NODE 获取多线程 NDK 接口集合
```
