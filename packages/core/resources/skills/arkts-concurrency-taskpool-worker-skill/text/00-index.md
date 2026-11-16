# 00 ArkTS 并发方案索引

来源：`应用框架最佳实践.md`

## 快速路由

| 用户意图 | 读取切片 |
| --- | --- |
| 判断 TaskPool、Worker、长时任务、常驻任务如何选型 | `01-overview-selection.md` |
| TaskPool 基础使用、`@Concurrent`、执行时间、导入限制、异常捕获 | `02-taskpool-rules.md` |
| Worker 生命周期、线程数量、常驻任务 | `03-worker-rules.md` |
| 任务依赖、任务组、优先级、延时、串行队列 | `04-task-management.md` |
| 线程通信、Emitter、Sendable、不可变对象、共享模块 | `05-communication-sendable.md` |
| 密集型文件读写、关系型数据库读写、Sendable RDB | `06-file-rdb-intensive-io.md` |
| 与状态管理、ArkData、Core File、Native、调试工具的边界 | `07-boundaries.md` |

## 核心结论

- 相对独立、周期短、输入输出有限的耗时任务，优先 TaskPool。
- 常驻且长期占据线程的任务，使用 Worker，并主动管理生命周期。
- 长时间运行但不独占线程的监听类任务，可使用 TaskPool 长时任务。
- 多任务统一等待结果用 TaskGroup；严格顺序执行用 SequenceRunner；树状依赖用 `addDependency()` / `removeDependency()`。
- 跨线程大数据或带方法对象传递时优先评估 Sendable，但必须遵守 Sendable 约束。

## 全局边界

- 本技能只做并发方案和线程规则，不承接具体业务 API。
- 子线程不支持 UI 相关模块和 UI 状态装饰器对象。
- 文档未定义的错误码、完整调度算法和完整类型矩阵，当前 skill 不实现。
