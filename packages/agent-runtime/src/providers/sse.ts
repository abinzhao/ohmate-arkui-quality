import { modelHttpError } from './credentials.js';

export interface StreamTimeouts { firstEventMs: number; idleMs: number }
export const DEFAULT_TIMEOUTS: StreamTimeouts = { firstEventMs: 15000, idleMs: 15000 };
export class StreamError extends Error {}
/** 有界 SSE 读取：首事件、空闲与总大小分别受限；中止或超时不会留下未处理的读取。 */
export async function* jsonEvents(url: URL, init: RequestInit, outer: AbortSignal, timeouts: StreamTimeouts,
  requireDone = false, limit = 2 * 1024 * 1024): AsyncGenerator<Record<string, any>> {
  const controller = new AbortController();
  const abort = () => controller.abort(Error('CANCELLED'));
  outer.addEventListener('abort', abort, { once: true });
  let timer: NodeJS.Timeout | undefined;
  try {
    // 首响应也可能一直不返回头部；首事件超时必须同时覆盖 fetch 与第一次读取。
    const opening = fetch(url, { ...init, redirect: 'error', signal: controller.signal });
    opening.catch(() => {});
    const openingTimeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort(Error('MODEL_TIMEOUT'));
        reject(new StreamError('MODEL_TIMEOUT'));
      }, timeouts.firstEventMs);
    });
    let response: Response;
    try { response = await Promise.race([opening, openingTimeout]); } finally { clearTimeout(timer); timer = undefined; }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new StreamError(modelHttpError(response.status));
    }
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let buffer = '', bytes = 0, first = true, completed = false;
    for (;;) {
      const reading = reader.read();
      // 超时先结算时，迟到的读取拒绝必须被消费，不能变成未处理拒绝。
      reading.catch(() => {});
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort(Error('MODEL_TIMEOUT'));
          reject(new StreamError('MODEL_TIMEOUT'));
        }, first ? timeouts.firstEventMs : timeouts.idleMs);
      });
      let next: ReadableStreamReadResult<Uint8Array>;
      try { next = await Promise.race([reading, timeout]); } finally { clearTimeout(timer); timer = undefined; }
      if (next.done) break;
      first = false;
      bytes += next.value.length;
      if (bytes > limit) throw new StreamError(`MODEL_OUTPUT_LIMIT: stream=${bytes}`);
      buffer += decoder.decode(next.value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') { completed = true; await reader.cancel(); return; }
        if (!data) continue;
        yield JSON.parse(data) as Record<string, unknown>;
      }
    }
    await reader.cancel();
    if (requireDone && !completed) throw new StreamError('MODEL_INCOMPLETE: 流在完成标记前结束');
  } catch (error) {
    if (outer.aborted) throw new StreamError((outer.reason as Error | undefined)?.name === 'TimeoutError' ? 'MODEL_TIMEOUT' : 'CANCELLED');
    // 主动 abort 会让底层读取先以 AbortError 结束；以控制器原因归一化，避免把超时误报成传输错误。
    const reason = controller.signal.reason as Error | undefined;
    if (reason?.message === 'MODEL_TIMEOUT') throw new StreamError('MODEL_TIMEOUT');
    if (error instanceof StreamError) throw error;
    if (controller.signal.aborted) throw new StreamError('CANCELLED');
    throw new StreamError('MODEL_TRANSPORT: 模型流连接、重定向或响应格式错误');
  } finally {
    clearTimeout(timer); outer.removeEventListener('abort', abort);
    if (!controller.signal.aborted) controller.abort(Error('CANCELLED'));
  }
}
