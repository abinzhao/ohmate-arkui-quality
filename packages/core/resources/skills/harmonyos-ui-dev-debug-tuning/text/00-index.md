# UI开发调试调优 文档切片索引

来源：
- /Users/bytedance/Documents/my-demo/starflow/file-md-text/UI开发调试调优.md
- /Users/bytedance/Documents/my-demo/HM/hm-skill/docs/关键场景示例.md
- 历史快照「ArkUI（方舟UI框架）- 指南04」
- 历史快照「ArkUI（方舟UI框架）- API11」 的组件预览章节

| 切片 | 功能模块 | 原文行号范围（按文件整体行号） | 文件 |
|---|---|---:|---|
| 01 | UI稳定性故障分析概述（崩溃/无响应/资源泄漏分类与参考入口） | 1-36 | 01-stability-overview.md |
| 02 | UI相关应用崩溃常见问题（jscrash/cppcrash 典型误用与规避） | 37-151 | 02-crash-common-issues.md |
| 03 | UI相关应用无响应常见问题（AppFreeze/任务超时/主线程耗时与互锁） | 152-201 | 03-freeze-common-issues.md |
| 04 | UI显示异常调试（InspectorTree/RectangleById 布局信息定位与案例） | 202-411 | 04-ui-display-abnormal.md |
| 05 | UI上下文异常调试（无效 UIContext 现象/日志特征/重新获取策略） | 412-485 | 05-uicontext-invalid.md |
| 06 | UI调优（状态管理 hidumper/jsdump、Inspector/Trace 能力与限制） | 486-725 | 06-ui-tuning.md |
| 07 | UI高性能开发（工具驱动/惰性加载/布局简化/更新代替重建/状态精控） | 726-754 | 07-high-performance.md |
| 08 | UI开发常见问题（章节导入） | 755-755 | 08-faq-overview.md |
| 09 | Navigation 动画常见问题（Dialog 蒙层、共享元素、zIndex/特殊属性冲突） | 756-880 | 09-faq-navigation-animation.md |
| 10 | 自定义节点常见问题（生命周期/引用关系/BuilderNode/NodeContent/dispose/GC） | 881-1259 | 10-faq-custom-node.md |
| 11 | 按钮与选择组件常见问题（Slider 对齐等） | 1260-1361 | 11-faq-button-selection.md |
| 12 | 使用文本常见问题（焦点/光标/输入遮挡等） | 1362-1953 | 12-faq-text.md |
| 13 | 动态属性设置常见问题（AttributeModifier 抛异常/jscrash） | 1954-1998 | 13-faq-dynamic-attrs.md |
| 14 | 命令式节点常见问题（FrameNode dispose 后误用等） | 1999-2041 | 14-faq-imperative-node.md |
| 15 | UI并行化常见问题（多线程 NDK 接口/错误码/Attached/线程安全） | 2042-2064 | 15-faq-parallel.md |
| 16 | 关键场景索引（性能/功耗/稳定性场景路由） | 关键场景示例.md 1-14412 | 16-key-scenes-index.md |
| 17 | 渲染与列表性能（组件嵌套、懒加载、长列表、瀑布流、Grid、Swiper、Tabs） | 关键场景示例.md 1-4464, 6326-6446 | 17-rendering-list-performance.md |
| 18 | 启动与资源性能（冷启动、生命周期、包体积、内存、图片资源） | 关键场景示例.md 4464-7462 | 18-startup-resource-performance.md |
| 19 | ArkWeb、图片白块与上传下载性能 | 关键场景示例.md 7462-11254 | 19-arkweb-image-transfer-performance.md |
| 20 | 功耗场景（Vsync、displaySync、NativeVsync、Buffer空跑） | 关键场景示例.md 12049-12324 | 20-power-frame-buffer.md |
| 21 | 稳定性关键案例（资源泄漏、Freeze、CppCrash、JS Crash、OOM、JSON报错片段） | 关键场景示例.md 12324-14412 | 21-stability-key-cases.md |
| 22 | 序列化与并行化性能（TurboTransJSON、TurboTransProtobuf、TaskPool、Sendable） | 关键场景示例.md 11254-12049 | 22-serialization-parallel-performance.md |
| 23 | UI预览（页面预览、极速预览、组件预览、Inspector双向预览、动态分辨率） | ArkUI指南04.md 24335-24686 | 23-ui-preview.md |
