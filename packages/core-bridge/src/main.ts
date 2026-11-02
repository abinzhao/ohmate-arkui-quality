import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { contentHash, validateMessage, MAX_MESSAGE_BYTES, SCHEMA_VERSION, CORE_VERSION, type BridgeMessage } from '@ohmate/contracts';
import { executeTask, KnowledgeIndex, redact, crash, crashModelSchema, type CrashInput } from '@ohmate/core';
import { runAgent, type AgentInput } from './agent.js';
import { localModel, deepseekModel, deepseekTextModel, traeModel, traeTextModel, type TraeConfig } from './agent-providers.js';
import { fileURLToPath } from 'node:url';

/** 独立 worker 隔离解析，控制通道始终可取消；不会长期阻塞 stdin。 */
if (!isMainThread) {
  const request = workerData as BridgeMessage;
  const controller = new AbortController();
  parentPort!.on('message', message => { if (message === 'cancel') controller.abort(); });
  try {
    const result = request.taskType === 'agent' ? await (async () => {
      const payload = request.payload!;
      const provider = payload.provider as { type: string; endpoint?: string; model?: string; path?: string; enabled?: boolean };
      if (!provider) throw Error('MODEL_REQUIRED: 请配置本地模型或启用TRAE CLI测试通道');
      const model = provider.type === 'trae-cli'
        ? traeModel(provider as TraeConfig, (pid, active) => parentPort!.postMessage({ internal: 'child', pid, active }))
        : provider.type === 'local' ? localModel({ endpoint: provider.endpoint!, model: provider.model! })
        : provider.type === 'deepseek' ? deepseekModel({ endpoint: provider.endpoint!, model: provider.model! })
        : (() => { throw Error('MODEL_PROVIDER'); })();
      const knowledge = await KnowledgeIndex.load(fileURLToPath(new URL('./knowledge.json.gz', import.meta.url)));
      return runAgent(payload as unknown as AgentInput, { model, knowledge, signal: controller.signal, onEvent: event =>
        parentPort!.postMessage({ schemaVersion: SCHEMA_VERSION, requestId: request.requestId,
          messageType: 'progress', progress: Math.min(0.95, event.turn / 11), payload: { agentEvent: event } }) });
    })() : request.taskType === 'crash' && request.payload?.provider !== undefined ? await (async () => {
      const payload = request.payload!;
      const provider = payload.provider as TraeConfig & { type: string; endpoint?: string };
      if (provider?.type === 'deepseek') return crash({ ...payload as unknown as CrashInput, model: undefined,
        signal: controller.signal, modelTransport: deepseekTextModel({ endpoint: provider.endpoint!, model: provider.model! }) });
      if (!provider || provider.type !== 'trae-cli') throw Error('MODEL_PROVIDER');
      const transport = traeTextModel(provider, crashModelSchema, (pid, active) =>
        parentPort!.postMessage({ internal: 'child', pid, active }));
      return crash({ ...payload as unknown as CrashInput, model: undefined, signal: controller.signal,
        modelTransport: { ...transport, identity: { endpoint: 'trae-cli', provider: 'trae-cli',
          model: provider.model || 'CLI default' } } });
    })() : await executeTask(request.taskType!, { ...request.payload!, signal: controller.signal });
    parentPort!.postMessage({ schemaVersion: SCHEMA_VERSION, requestId: request.requestId, messageType: 'result', result });
  } catch (e) {
    parentPort!.postMessage({ schemaVersion: SCHEMA_VERSION, requestId: request.requestId, messageType: 'error',
      error: { code: 'TASK_FAILED', message: redact(String(e)).slice(0, 2000) } });
  } finally {
    parentPort!.close();
  }
} else {
  const active = new Map<string, Worker>();
  const agentWorkers = new Set<Worker>();
  const children = new Map<Worker, Set<number>>();
  const killChildren = (worker: Worker) => {
    for (const pid of children.get(worker) ?? []) {
      try { process.kill(process.platform === 'win32' ? pid : -pid, 'SIGKILL'); } catch { /* already exited */ }
    }
    children.delete(worker);
  };
  const stopWorker = (worker: Worker, cooperative: boolean) => {
    killChildren(worker);
    if (!cooperative) { void worker.terminate(); return; }
    worker.postMessage('cancel');
    const timer = setTimeout(() => { killChildren(worker); void worker.terminate(); }, 2000);
    worker.once('exit', () => clearTimeout(timer));
  };
  const seen = new Set<string>();
  let pending = Buffer.alloc(0);
  const send = (message: BridgeMessage) => {
    const line = JSON.stringify(message);
    if (Buffer.byteLength(line) > MAX_MESSAGE_BYTES) {
      process.stdout.write(JSON.stringify({ schemaVersion: SCHEMA_VERSION, requestId: message.requestId, messageType: 'error',
        error: { code: 'RESULT_TOO_LARGE', message: '结果超过协议上限，请缩小范围' } }) + '\n');
    } else process.stdout.write(line + '\n');
  };
  const error = (id: string, code: string, message: string) => send({
    schemaVersion: SCHEMA_VERSION, requestId: id || 'protocol', messageType: 'error', error: { code, message }
  });
  send({ schemaVersion: SCHEMA_VERSION, requestId: 'hello', messageType: 'hello',
    payload: { coreVersion: CORE_VERSION, node: process.version, maxMessageBytes: MAX_MESSAGE_BYTES,
      schemaHash: contentHash(SCHEMA_VERSION) } });
  const handle = (line: string) => {
    let request;
    try { request = validateMessage(line); }
    catch (e) { error('protocol', 'PROTOCOL_INVALID', String(e)); return; }
    if (request.messageType === 'cancel') {
      const worker = active.get(request.requestId);
      active.delete(request.requestId);
      if (worker) stopWorker(worker, true);
      send({ schemaVersion: SCHEMA_VERSION, requestId: request.requestId, messageType: 'cancelled' });
      return;
    }
    if (request.messageType !== 'request') { error(request.requestId, 'MESSAGE_UNEXPECTED', '只接收 request/cancel'); return; }
    if (seen.has(request.requestId)) { error(request.requestId, 'REQUEST_DUPLICATE', '请求身份不可复用'); return; }
    if (active.size >= 4 || seen.size >= 10000) { error(request.requestId, 'QUEUE_LIMIT', '请求数量达到上限'); return; }
    if (request.taskType === 'agent' && agentWorkers.size > 0) {
      error(request.requestId, 'AGENT_BUSY', '已有对话正在运行，请等待或取消后重试'); return;
    }
    seen.add(request.requestId);
    const worker = new Worker(new URL(import.meta.url), { workerData: request });
    active.set(request.requestId, worker);
    if (request.taskType === 'agent') agentWorkers.add(worker);
    send({ schemaVersion: SCHEMA_VERSION, requestId: request.requestId, messageType: 'progress', progress: 0 });
    worker.on('message', (message: BridgeMessage & { internal?: string; pid?: number; active?: boolean }) => {
      if (message.internal === 'child') {
        if (!Number.isInteger(message.pid) || message.pid! <= 0) return;
        if (active.get(request.requestId) !== worker) {
          try { process.kill(process.platform === 'win32' ? message.pid! : -message.pid!, 'SIGKILL'); } catch { /* exited */ }
          return;
        }
        const owned = children.get(worker) ?? new Set<number>();
        if (message.active) owned.add(message.pid!); else owned.delete(message.pid!);
        children.set(worker, owned); return;
      }
      if (active.get(request.requestId) !== worker) return;
      if (message.messageType !== 'progress') {
        active.delete(request.requestId); agentWorkers.delete(worker); killChildren(worker);
      }
      send(message);
    });
    worker.on('error', () => {
      if (active.get(request.requestId) !== worker) return;
      active.delete(request.requestId);
      killChildren(worker);
      error(request.requestId, 'WORKER_FAILED', '分析 worker 异常退出');
    });
    worker.on('exit', code => {
      agentWorkers.delete(worker);
      killChildren(worker);
      if (active.get(request.requestId) !== worker) return;
      active.delete(request.requestId);
      error(request.requestId, 'WORKER_EXIT', `分析进程退出：${code}`);
    });
  };
  process.stdin.on('data', chunk => {
    pending = Buffer.concat([pending, chunk]);
    let newline;
    while ((newline = pending.indexOf(10)) >= 0) {
      const line = pending.subarray(0, newline);
      pending = pending.subarray(newline + 1);
      if (line.length > MAX_MESSAGE_BYTES) { error('protocol', 'MESSAGE_TOO_LARGE', '消息超过上限'); continue; }
      if (line.length) handle(line.toString('utf8'));
    }
    if (pending.length > MAX_MESSAGE_BYTES) {
      error('protocol', 'MESSAGE_TOO_LARGE', '未终止消息超过上限');
      process.stdin.destroy();
    }
  });
  const shutdown = () => { for (const worker of active.values()) stopWorker(worker, false); active.clear(); };
  process.stdin.on('end', shutdown);
  process.stdin.on('close', shutdown);
  process.on('SIGTERM', () => { shutdown(); process.exit(0); });
}
