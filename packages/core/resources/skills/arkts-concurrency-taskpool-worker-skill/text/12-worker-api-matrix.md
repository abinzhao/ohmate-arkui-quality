# Worker 当前 API 矩阵

来源：`ArkTS（方舟编程语言）- API.md` 第 46404-48868 行。

## 构造和选项

```ts
new worker.ThreadWorker(
  scriptURL: string,
  options?: WorkerOptions
);
```

`WorkerOptions` 包括 `type`、`name`、`shared` 和 API version 18 起的 `priority`。源文档说明当前不支持 `module` 类型和 `shared` 共享功能；优先级包括 `HIGH`、`MEDIUM`、`LOW`、`IDLE`，以及 API version 20 起的 `DEADLINE`、`VIP`。

## 宿主线程接口

```ts
postMessage(message: Object, transfer: ArrayBuffer[]): void;
postMessage(message: Object, options?: PostMessageOptions): void;
postMessageWithSharedSendable(
  message: Object,
  transfer?: ArrayBuffer[]
): void;
on(type: string, listener: WorkerEventListener): void;
once(type: string, listener: WorkerEventListener): void;
off(type: string, listener?: WorkerEventListener): void;
addEventListener(type: string, listener: WorkerEventListener): void;
removeEventListener(
  type: string,
  callback?: WorkerEventListener
): void;
dispatchEvent(event: Event): boolean;
removeAllListener(): void;
registerGlobalCallObject(
  instanceName: string,
  globalCallObject: Object
): void;
unregisterGlobalCallObject(instanceName?: string): void;
terminate(): void;
```

宿主线程回调属性包括 `onexit`、`onerror`、API version 18 起的 `onAllErrors`、`onmessage` 和 `onmessageerror`。

## Worker 线程接口

`worker.workerPort` 用于 Worker 线程与宿主线程通信；旧的 `parentPort` 从 API version 9 起废弃，建议使用 `workerPort`。

```ts
postMessage(messageObject: Object, transfer: ArrayBuffer[]): void;
postMessage(messageObject: Object, options?: PostMessageOptions): void;
postMessageWithSharedSendable(
  message: Object,
  transfer?: ArrayBuffer[]
): void;
callGlobalCallObjectMethod(
  instanceName: string,
  methodName: string,
  timeout: number,
  ...args: Object[]
): Object;
close(): void;
```

API version 20 起，Worker 向宿主线程发送消息可使用：

```ts
postMessageAtFront?(
  message: Object,
  priority: Priority,
  transfer?: ArrayBuffer[]
): void;
```

## 异常处理

- API version 18 及以后建议在宿主线程注册 `onAllErrors`，它可以覆盖 Worker 生命周期内更广泛的异常，且捕获后线程仍可继续使用。
- API version 18 以前使用 `onerror`；源文档说明它主要捕获 `onmessage` 回调同步异常，触发后 Worker 进入销毁流程。
- 未注册错误回调时，Worker 异常可能导致崩溃。
- Worker 文件路径无效错误为 `10200007`，Worker 初始化失败为 `10200003`，消息序列化异常为 `10200006`。
