import { redact } from '@quallens/core';

export const AGENT_BUDGET = Object.freeze({ steps: 10, timeMs: 180000, contextChars: 100000, history: 12 });
export function limited(text: string, max = 12000): string {
  const safe = redact(text);
  return safe.length <= max ? safe : `${safe.slice(0, max)}\n[内容截断；请缩小范围]`;
}
export function boundedString(value: unknown, name: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) throw Error(`ARGUMENT: ${name}`);
  return value;
}
/** 取消只结束本次等待；迟到结果不发布，实际工具同时接收相同取消信号。 */
export function cancellable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    // 调用方可能在创建 Promise 时同步取消；仍接住迟到拒绝，任务结果保持取消。
    void promise.catch(() => {});
    return Promise.reject(signal.reason ?? Error('CANCELLED'));
  }
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? Error('CANCELLED'));
    signal.addEventListener('abort', abort, { once: true });
    promise.then(value => { signal.removeEventListener('abort', abort); resolve(value); },
      error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}
