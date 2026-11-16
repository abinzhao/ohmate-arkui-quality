# TaskPool 当前 API 矩阵

来源：`ArkTS（方舟编程语言）- API.md` 第 26152-29349 行。本切片补充当前 API 参考中的具体签名，选型和线程边界仍以本技能其他切片为准。

## 执行入口

```ts
taskpool.execute(func: Function, ...args: Object[]): Promise<Object>;
taskpool.execute<A extends Array<Object>, R>(
  func: (...args: A) => R | Promise<R>,
  ...args: A
): Promise<R>;
taskpool.execute(task: Task, priority?: Priority): Promise<Object>;
taskpool.execute(task: Task, configs: Configs): Promise<Object>;
taskpool.execute<A extends Array<Object>, R>(
  task: GenericsTask<A, R>,
  priority?: Priority
): Promise<R>;
taskpool.executeDelayed(
  delayTime: number,
  task: Task,
  priority?: Priority
): Promise<Object>;
taskpool.executePeriodically(
  period: number,
  task: Task,
  priority?: Priority
): void;
```

`Configs` 版本支持超时和优先级配置，但源文档明确限制：不支持任务组、串行队列、异步队列、周期任务、延时任务、有依赖任务和重复执行。超时任务抛出 `10200058`，任务仍可能在线程中继续执行但不再返回结果。

## 任务管理

```ts
taskpool.cancel(task: Task): void;
taskpool.cancel(group: TaskGroup): void;
taskpool.cancel(taskId: number): void;
taskpool.terminateTask(longTask: LongTask): void;
taskpool.isConcurrent(func: Function): boolean;
taskpool.getTaskPoolInfo(): TaskPoolInfo;
taskpool.getTask(taskId: number, taskName?: string): Task | undefined;
```

## Task / GenericsTask

```ts
new taskpool.Task(func: Function, ...args: Object[]);
new taskpool.Task(name: string, func: Function, ...args: Object[]);
new taskpool.GenericsTask<A extends Array<Object>, R>(
  func: (...args: A) => R | Promise<R>,
  ...args: A
);
new taskpool.GenericsTask<A extends Array<Object>, R>(
  name: string,
  func: (...args: A) => R | Promise<R>,
  ...args: A
);
```

Task 方法包括：

```ts
isCanceled(): boolean;
setTransferList(transfer?: ArrayBuffer[]): void;
setCloneList(cloneList: Object[] | ArrayBuffer[]): void;
sendData(...args: Object[]): void;
onReceiveData(callback?: Function): void;
addDependency(...tasks: Task[]): void;
removeDependency(...tasks: Task[]): void;
onEnqueued(callback: CallbackFunction): void;
onStartExecution(callback: CallbackFunction): void;
onExecutionFailed(callback: CallbackFunctionWithError): void;
onExecutionSucceeded(callback: CallbackFunction): void;
isDone(): boolean;
```

同一 `ArrayBuffer` 不能同时加入 transferList 和 cloneList。监听回调必须在执行前注册。

## 任务组和队列

```ts
new taskpool.TaskGroup();
new taskpool.TaskGroup(name: string);
taskGroup.addTask(func: Function, ...args: Object[]): void;
taskGroup.addTask(task: Task): void;
taskpool.execute(group: TaskGroup, priority?: Priority): Promise<Object[]>;
taskpool.execute(group: TaskGroup, configs: Configs): Promise<Object[]>;

new taskpool.SequenceRunner(priority?: Priority);
new taskpool.SequenceRunner(name: string, priority?: Priority);
sequenceRunner.execute(task: Task): Promise<Object>;

new taskpool.AsyncRunner(
  runningCapacity: number,
  waitingCapacity?: number
);
new taskpool.AsyncRunner(
  name: string,
  runningCapacity: number,
  waitingCapacity?: number
);
asyncRunner.execute(task: Task, priority?: Priority): Promise<Object>;
```

SequenceRunner 不支持带依赖任务；AsyncRunner 不支持任务组、串行队列、其他异步队列、周期、延时、依赖或已执行任务。

## 相关错误码

`10200014`（函数未标记 `@Concurrent`）、`10200015`/`10200016`（取消任务状态错误）、`10200018`（取消不存在的任务组）、`10200025`/`10200026`/`10200027`（依赖关系）、`10200028`（延时小于零）、`10200034`（执行后注册监听器）、`10200050`-`10200059`（周期/异步/超时/重复执行）均按源文档处理。
