# 07 边界与相邻 skill

## 与 ArkTS 规范的边界

- `const`、number 初始化、ESObject、TypedArray、HashMap、稀疏数组、闭包、导入导出、lazy-import 等通用高性能写法归 `arkts-development-specifications`。
- 本技能只承接并发模型、TaskPool / Worker 方案和线程规则。

## 与状态管理的边界

- V2 状态装饰器语义归 `arkts-state-management-v2`。
- StateStore 事件分发和 SendableAction 归 `arkts-statestore-skill`。
- TaskPool / Worker 线程不支持直接或间接引入 UI 状态装饰器对象。

## 与业务 Kit 的边界

- RDB、sendableRelationalStore、getSendableRow 归 `harmonyos-arkdata`。
- fileIo、文件句柄、Picker、URI、文件错误码归 `harmonyos-core-file-kit`。
- Emitter、公共事件、上传下载、压缩解压、剪贴板归 `harmonyos-basic-services-kit`。
- RCP、HTTP 场景化请求归 `harmonyos-remote-communication-kit`。

## 与 Native 的边界

- Node-API、C++ 线程、napi_threadsafe_function、Native 单例共享、Native 跨 HAR/HSP 调用归 `harmonyos-native-module-integration-skill`。
- 本技能只说明 ArkTS 与 C++ 线程通信的选型边界。

## 与性能调试的边界

- 主线程卡顿、任务耗时、Trace、CPU Profiler、Inspector 等证据采集归 `harmonyos-ui-dev-debug-tuning`。
- 本技能不替代性能诊断，只记录文档中的并发设计原则。

## 文档未定义

- TaskPool/Worker 完整错误码表未定义。
- TaskPool 调度算法内部实现未定义。
- Sendable 支持类型全集未在本切片展开。
- 未定义内容当前 skill 不实现。
