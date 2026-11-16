# 05 资源泄漏、应用终止与页面轨迹

## 资源泄漏

资源泄漏检测用于发现应用资源使用超过系统基线的场景，并可通过 `hiAppEvent.event.RESOURCE_OVERLIMIT` 订阅相关系统事件。原文的故障日志可能包含资源类别、调用栈、内存或句柄相关现场；具体字段只以对应事件和日志为准。

API 24 起 `EventPolicy.resourceOverlimitPolicy` 可配置页面切换日志；API 26.0.0 增加 ArkTS OOM 堆快照传递规格与精细化事件日志文件名开关。`event_rawheap` 不能保证成功生成堆快照，因为生成过程可能因性能问题提前冻屏退出。

## 应用终止

`APP_KILLED` 表示应用进程被系统终止导致的非预期退出。它不同于 JS Crash、Cpp Crash 和 AppFreeze；不得仅依据“退出”症状混用故障类型。应用终止系统事件从 API 20 起定义。

## 页面切换日志

页面切换日志可为崩溃、冻屏、资源泄漏和地址越界等事件提供页面轨迹。它不是通用业务埋点，也不是无条件采集能力：

- 事件策略中显式开启时才按原文产生。
- 崩溃、冻屏、资源泄漏、地址越界的策略起始版本和生命周期行为各不相同，见 `09-hiapp-event-system-events.md`。
- 页面导航实现仍由 HDS/ArkUI 导航专项 Skill 承接。

## 协同边界

ArkTS 对象泄漏的开发/测试阶段检测转 `16-js-leak-watcher.md`；ArkTS Runtime GC 模型转 `arkts-runtime-memory-skill`；Native 资源生命周期转对应 Native/Kit 专项能力。
