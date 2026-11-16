---
name: "arkts-concurrency-taskpool-worker-skill"
description: "提供 ArkTS TaskPool/Worker 并发方案指南。涉及 @Concurrent、Task、LongTask、TaskGroup、SequenceRunner、Sendable、Worker 或线程通信时调用。"
---

# ArkTS TaskPool / Worker 并发方案技能

本技能依据 `/Users/bytedance/Documents/my-demo/HM/hm-skill/应用框架最佳实践.md` 中 `应用并发设计`、`TaskPool和Worker对比`、`TaskPool使用规范` 与 `多线程操作密集型关系型数据库和文件读写` 章节维护。它是 ArkTS 并发方案入口，不替代具体业务 Kit API 文档。

## 技能定位

- 承接 ArkTS 并发能力选型：TaskPool、Worker、Sendable、SharedArrayBuffer、线程通信、任务依赖、任务组、串行队列和任务优先级。
- 承接 `@arkts.lang` 的 `ISendable`、`@arkts.utils` 的异步锁、ASON 和 SendableLruCache 的并发边界。
- 负责说明 `@Concurrent`、`taskpool.Task`、`taskpool.LongTask`、`taskpool.TaskGroup`、`taskpool.SequenceRunner`、`taskpool.execute()`、`taskpool.executeDelayed()`、`taskpool.terminateTask()`、`worker.ThreadWorker` 的文档边界。
- 负责说明 TaskPool 子线程中禁止直接或间接引入 UI 状态装饰器、UI 模块、线程不安全模块或只支持主线程的模块。
- 不负责具体图片编辑、数据库、文件、网络、相机等业务 API 的完整实现。

## 触发规则

- 用户提到 `TaskPool`、`Worker`、`@Concurrent`、`taskpool.Task`、`LongTask`、`TaskGroup`、`SequenceRunner`、`executeDelayed`、`addDependency`、`removeDependency`、`sendData`、`Sendable`、`SharedArrayBuffer`、线程通信、并发任务管理时调用。
- 用户需要将耗时任务、密集型文件读写、RDB 读写、图片处理、模型计算、JSON 解析、压缩解压等移出主线程时调用。
- 用户需要比较 TaskPool 和 Worker，或判断常驻任务、长时任务、短耗时任务、生产者消费者模式应该选哪种并发能力时调用。
- 用户提到 `ISendable`、`AsyncLock`、`ConditionVariable`、`ASON`、`SendableLruCache` 或共享容器保护时调用。

## 覆盖范围

- 索引与路由：[00-index.md](./text/00-index.md)
- 并发模型与能力选型：[01-overview-selection.md](./text/01-overview-selection.md)
- TaskPool 基础与规范：[02-taskpool-rules.md](./text/02-taskpool-rules.md)
- Worker 常驻任务：[03-worker-rules.md](./text/03-worker-rules.md)
- 任务管理能力：[04-task-management.md](./text/04-task-management.md)
- 线程通信与 Sendable：[05-communication-sendable.md](./text/05-communication-sendable.md)
- 密集型文件与 RDB 场景：[06-file-rdb-intensive-io.md](./text/06-file-rdb-intensive-io.md)
- 边界与相邻 skill：[07-boundaries.md](./text/07-boundaries.md)
- Sendable 高级规则、异步锁、ASON、共享容器与冻结：[08-sendable-advanced.md](./text/08-sendable-advanced.md)
- 并发 FAQ、日志定位与 API 26 消息插队：[09-concurrency-faq.md](./text/09-concurrency-faq.md)
- `@arkts.lang`、`@arkts.utils`、AsyncLock、ConditionVariable、ASON、SendableLruCache：[10-arkts-lang-and-utils-api.md](./text/10-arkts-lang-and-utils-api.md)
- TaskPool 当前 API、Configs、AsyncRunner 和错误码：[11-taskpool-api-matrix.md](./text/11-taskpool-api-matrix.md)
- Worker 当前消息、异常、事件和优先级 API：[12-worker-api-matrix.md](./text/12-worker-api-matrix.md)

## 不适用范围

- ArkTS 类型系统、模块导入导出、高性能编码通用规则 → `arkts-development-specifications`。
- 状态管理 V2 装饰器语义 → `arkts-state-management-v2`。
- StateStore 的 SendableAction 事件分发 → `arkts-statestore-skill`。
- 关系型数据库 API、`sendableRelationalStore`、`getSendableRow()` → `harmonyos-arkdata`。
- 文件读写、fileIo、Picker、URI、备份恢复 → `harmonyos-core-file-kit`。
- 公共事件、Emitter、上传下载、压缩解压、剪贴板 → `harmonyos-basic-services-kit`。
- Native 线程与 Node-API 通信、Native 单例共享 → `harmonyos-native-module-integration-skill`。
- `@arkts.collections` 的 Array、Map、Set、TypedArray、BitVector 等具体容器 API → `arkts-collections-skill`；本技能只负责其跨线程传递、Sendable 和锁边界。
- Decimal 计算放入并发任务时，本技能负责线程方案，Decimal API 仍由 `arkts-decimal-skill` 负责。

## 关键限制

- TaskPool 适合相对独立、周期短、输入输出有限的耗时任务；不建议用于常驻独占线程任务。
- Worker 适合长时间占据线程、需要开发者主动管理生命周期的常驻任务；同时运行 Worker 数量有限。
- TaskPool 非异步任务执行时间不应过长；文档给出的限制为非异步任务不应超过 3 分钟。
- TaskPool 传输对象存在序列化/反序列化开销；典型 200KB 传输耗时约 1ms，应控制对象大小和交互频率。
- TaskPool 工作线程不能使用 UI 相关非线程安全模块、只支持主线程的模块、或直接/间接引入 UI 状态装饰器对象。
- `sendData()` 依赖 Task 生命周期，异步回调晚于任务返回时不应继续调用；此类场景按文档使用 Emitter + LongTask。
- 文档未定义的任务调度算法细节、错误码全集、Worker 内存模型细节或 Sendable 完整支持类型，当前 skill 不实现。
- `@arkts.collections` 具体方法、参数和类型差异不在本技能展开。

## 推荐执行顺序

1. 判断任务类型：短耗时独立任务、常驻任务、长时监听任务、串行任务、依赖任务、任务组或线程通信。
2. 读取 `00-index.md` 和 `01-overview-selection.md` 做选型。
3. 使用 TaskPool 时读取 `02-taskpool-rules.md` 与 `04-task-management.md`。
4. 使用 Worker 时读取 `03-worker-rules.md`。
5. 涉及跨线程数据、共享模块或不可变对象时读取 `05-communication-sendable.md`。
6. 涉及密集型文件/RDB 时读取 `06-file-rdb-intensive-io.md`，并联动对应业务 skill。
7. Sendable 高级模型、共享容器或锁等待读取 `08-sendable-advanced.md`。
8. 最后用 `07-boundaries.md` 和 `09-concurrency-faq.md` 校验边界与故障证据。

## 与相邻 skill 的路由关系

- `harmonyos-app-dev-orchestrator`：负责将并发问题路由到本技能。
- `arkts-development-specifications`：负责通用 ArkTS 高性能编码和类型约束。
- `arkts-state-management-v2`：负责 V2 状态语义；本技能说明状态对象不能直接跨线程。
- `harmonyos-ui-dev-debug-tuning`：负责卡顿、丢帧、主线程耗时、Trace 证据定位。
- `harmonyos-arkdata`、`harmonyos-core-file-kit`、`harmonyos-basic-services-kit`：负责具体数据、文件和基础服务 API。

## 超出文档边界时的处理

- 不编造 TaskPool/Worker 未定义的 API、参数、返回结构、错误码或性能数据。
- 如果需求属于具体业务 Kit，应转交对应 skill，本技能只保留并发选型和线程规则。
- 如果用户希望引入未文档化并发库或自行实现线程池，应说明“文档未定义，当前 skill 不实现”。
