# `@arkts.lang` 与 `@arkts.utils` API

来源：`ArkTS（方舟编程语言）- API.md` 第 14273-19538 行。

## `@arkts.lang`

导入：

```ts
import { lang, Retention, RetentionPolicy } from '@kit.ArkTS';
```

### ISendable

`lang.ISendable` 是所有 Sendable 对象类型（不含 `null` 和 `undefined`）的父类型。自定义类实现该接口后，实例可按源文档规则跨线程传递。标准 Sendable 容器会隐式实现该接口。

```ts
class CustomData implements lang.ISendable {
  id: number;
  name: string;
}
```

该能力首批从 API version 12 支持，仅支持 `.ets`，元服务从 API version 12 起支持。

### 注解保留

```ts
enum RetentionPolicy {
  SOURCE = 'source',
  BYTECODE = 'bytecode'
}

@Retention({ policy: RetentionPolicy.SOURCE })
@interface SourceAnnotation {}
```

`RetentionPolicy` 和 `Retention` 从 API version 24 起标记支持，且仅可在 Stage 模型使用。`SOURCE` 表示编译期移除，`BYTECODE` 表示保留到编译产物。

## `ArkTSUtils.isSendable`

```ts
ArkTSUtils.isSendable(value: Object | null | undefined): boolean;
```

用于判断值是否为 Sendable 数据类型。该判断不替代 UI 状态管理 V2，也不代表普通对象可以无条件跨线程传递。

## 异步锁

导入：

```ts
import { ArkTSUtils } from '@kit.ArkTS';
```

```ts
type AsyncLockCallback<T> = () => T | Promise<T>;

new ArkTSUtils.locks.AsyncLock();
ArkTSUtils.locks.AsyncLock.request(name: string): AsyncLock;
ArkTSUtils.locks.AsyncLock.query(name: string): AsyncLockState;
ArkTSUtils.locks.AsyncLock.queryAll(): AsyncLockState[];
```

```ts
lockAsync<T>(callback: AsyncLockCallback<T>): Promise<T>;
lockAsync<T>(
  callback: AsyncLockCallback<T>,
  mode: AsyncLockMode
): Promise<T>;
lockAsync<T, U>(
  callback: AsyncLockCallback<T>,
  mode: AsyncLockMode,
  options: AsyncLockOptions<U>
): Promise<T | U>;
```

`AsyncLockMode` 包括 `SHARED`（共享锁）和 `EXCLUSIVE`（独占锁）。`AsyncLockOptions` 的源文档属性包括 `isAvailable`、`signal` 和 `timeout`。`lockAsync` 的回调可返回 `T` 或 `Promise<T>`；使用异步锁的外层方法需要按源文档使用 `async`/`await`。阻塞锁不属于本文档能力。

### ConditionVariable

```ts
new ArkTSUtils.locks.ConditionVariable();
ArkTSUtils.locks.ConditionVariable.request(name: string): ConditionVariable;
wait(): Promise<void>;
waitFor(timeout: number): Promise<void>;
notifyAll(): void;
notifyOne(): void;
```

`ConditionVariable` 的源文档接口从 API version 18 起支持。异步锁查询不存在时对应 `10200030`，锁等待超时对应 `10200031`。

具体 `AsyncLockOptions`、`AsyncLockState` 和 `AsyncLockInfo` 字段以源文档 API 条目为准。

## ASON

```ts
ArkTSUtils.ASON.parse(
  text: string,
  reviver?: Transformer,
  options?: ParseOptions
): ISendable | null;

ArkTSUtils.ASON.stringify(
  value: Object | null | undefined
): string;
```

`ASON` 面向 Sendable 数据解析和生成；源文档对 `reviver` 的支持有限，不能按普通 JSON reviver 行为扩展。

## SendableLruCache

```ts
new ArkTSUtils.SendableLruCache<K, V>(capacity?: number);
updateCapacity(newCapacity: number): void;
toString(): string;
getCapacity(): number;
clear(): void;
getCreateCount(): number;
getMissCount(): number;
getRemoveCount(): number;
getMatchCount(): number;
getPutCount(): number;
isEmpty(): boolean;
get(key: K): V | undefined;
put(key: K, value: V): V;
values(): V[];
keys(): K[];
remove(key: K): V | undefined;
contains(key: K): boolean;
entries(): IterableIterator<[K, V]>;
```

SendableLruCache 首批接口从 API version 18 起，默认容量为 64，容量必须为正数且不超过 `2^31 - 1`。
