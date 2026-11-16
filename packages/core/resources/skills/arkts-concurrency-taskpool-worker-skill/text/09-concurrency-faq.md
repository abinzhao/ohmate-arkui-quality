# 并发诊断与版本边界

- `@arkts.collections` 只负责容器 API；TaskPool/Worker 的线程选择、生命周期和通信仍由本技能负责，容器的具体方法转 `arkts-collections-skill`。
- `ArkTSUtils.locks` 的异步锁不能当作同步阻塞锁使用；锁查询、超时和死锁边界按源文档错误码核对。
- Worker 文件必须位于模块 `src/main/ets` 层级内；Worker 文件禁止 `export`，并应及时 `terminate()` 或 `close()`。
- TaskPool/Worker 单次序列化传输上限为 16MB；UI 状态装饰器对象、Proxy 和 Promise 等不属于可传递对象。
- TaskPool 任务未执行时，结合 `Task Allocation`、`Task Perform`、`Task PerformTask End` 日志判断是否未提交、线程堆积或任务阻塞。
- `sendData()` 不可在已返回任务后的异步回调继续调用；监听型场景使用 Emitter 加 LongTask 并主动结束任务。
- API 26 `postMessageAtFront` 支持 Worker 向宿主线程发送插队消息；版本与优先级按原文核对。
- Sendable 与 UI 结合时，返回主线程后使用 `UIUtils.makeObserved()` 才能获得可观察 UI 数据；项目新增组件仍使用状态管理 V2。
