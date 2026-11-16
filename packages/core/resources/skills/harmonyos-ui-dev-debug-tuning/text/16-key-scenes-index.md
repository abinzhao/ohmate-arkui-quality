# 16 关键场景索引

来源：`/Users/bytedance/Documents/my-demo/HM/hm-skill/docs/关键场景示例.md`

## 文档定位

`关键场景示例.md` 是性能、功耗、稳定性案例集，不是单一 Kit API 手册。它用于识别场景、选取优化方向、触发专题 skill 联动，不能替代对应组件或 Kit 的 API 文档。

## 主题路由

| 场景 | 主要内容 | 本技能切片 | 相邻 skill |
| --- | --- | --- | --- |
| UI 渲染与列表性能 | 组件嵌套、`@Builder`、`AttributeModifier`、LazyForEach、cachedCount、组件复用、Grid、WaterFlow、Swiper、Tabs 动画 | `17-rendering-list-performance.md` | `harmonyos-arkui-layout-containers`、`harmonyos-ui-rendering-control`、`harmonyos-arkui-component-reuse`、`harmonyos-arkui-scrollable-components` |
| 启动与资源性能 | 冷启动阶段、生命周期耗时、HAR/HSP 取舍、包体积、内存、图片资源加载 | `18-startup-resource-performance.md` | `harmonyos-ability-kit-stage`、`harmonyos-app-config`、`harmonyos-image-skill` |
| Web / 图片 / 上传下载 | ArkWeb 预处理、离线 Web、JSBridge、图片白块、`request.agent`、断点续传 | `19-arkweb-image-transfer-performance.md` | `harmonyos-arkweb`、`harmonyos-image-skill`、`harmonyos-basic-services-kit` |
| 功耗 | Vsync、displaySync、NativeVsync、Buffer 空跑、离线 Web 冻结、视频可见性 | `20-power-frame-buffer.md` | `harmonyos-arkgraphics-2d`、`harmonyos-arkweb`、`harmonyos-ui-system-scenarios`、`harmonyos-video-skill` |
| 稳定性 | 资源泄漏、Freeze、CppCrash、JS Crash、OOM、JSON 解析错误定位 | `21-stability-key-cases.md` | `TRAE-debugger`、`harmonyos-core-file-kit`、`harmonyos-camera-kit`、`harmonyos-arkdata` |
| 序列化与并行化 | TurboTransJSON、TurboTransProtobuf、TaskPool、Sendable 改造 | `22-serialization-parallel-performance.md` | `arkts-development-specifications`、`arkts-state-management-v2`、`harmonyos-arkdata` |

## 使用原则

- 先用本索引判断场景，再读取对应切片。
- 具体 API、参数、版本、错误码必须回到对应专题 skill 核对。
- 文档给出的性能数值仅属于示例程序和特定设备/场景，不可推广为通用指标。
- 文档未定义的框架、库、插件参数、设备矩阵或错误码，当前 skill 不实现。

## 不实现内容

- 不把 TurboTransJSON / TurboTransProtobuf 扩写为完整序列化 skill。
- 不新增文档未定义的第三方图片加载库、Web 缓存策略、数据库性能阈值或 Vsync 诊断命令。
- 不用本技能替代实际运行时证据采集；难复现、崩溃、Freeze、功耗空跑等问题应联动 `TRAE-debugger` 或运行时工具链。
