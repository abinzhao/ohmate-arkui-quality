import { Worker, parentPort } from 'node:worker_threads';
import type { QualityRun, TaskType } from '@quallens/contracts';
import { executeTask, crash, appGallery, finalizeTask, KnowledgeIndex, type CrashInput, type AppGalleryCheckInput } from '@quallens/core';
import { resolveCrashModel, createTextModel, modelSnapshot, providerCapabilities } from '../providers/index.js';
import { SourceReader } from '../tools/source.js';
import { ProjectMemory } from '../memory/project.js';
import { recordProjectLearnings } from '../memory/learnings.js';
import { extractProjectMemory } from '../memory/extract.js';

export type AnalysisTask = Exclude<TaskType, 'agent'>;
export type AnalysisExecutor = (task: AnalysisTask, payload: Record<string, unknown>, signal: AbortSignal) => Promise<QualityRun>;
interface Work { task: AnalysisTask; payload: Record<string, unknown>; knowledgePath: string }
/** Bounded CPU workers do not own a thread, approval authority, connection, or persistent resource. */
export class AnalysisPool {
  private readonly workers = new Map<Worker, Promise<QualityRun>>();
  private closed = false;
  constructor(private readonly entry: URL, private readonly knowledgePath: string, private readonly limit = 4) {}
  readonly execute: AnalysisExecutor = (task, payload, signal) => {
    if (this.closed) return Promise.reject(Error('RUNTIME_CLOSED'));
    if (signal.aborted) return Promise.reject(signal.reason ?? Error('CANCELLED'));
    if (this.workers.size >= this.limit) return Promise.reject(Error('WORKER_LIMIT'));
    const worker = new Worker(this.entry, { workerData: { task, payload, knowledgePath: this.knowledgePath } satisfies Work });
    const promise = new Promise<QualityRun>((resolve, reject) => {
      let result: QualityRun | undefined, failure: Error | undefined, timer: NodeJS.Timeout | undefined;
      const stop = () => {
        if (timer) return;
        worker.postMessage('cancel');
        timer = setTimeout(() => { void worker.terminate(); }, 2000);
      };
      const timeout = setTimeout(() => { failure = Error('WORKER_TIMEOUT'); stop(); }, 180000);
      signal.addEventListener('abort', stop, { once: true });
      worker.on('message', message => {
        if (message.result) result = message.result;
        else if (message.error) failure = Error(String(message.error).slice(0, 2000));
      });
      worker.on('error', error => { failure = error; });
      worker.once('exit', code => {
        clearTimeout(timeout); clearTimeout(timer);
        signal.removeEventListener('abort', stop); this.workers.delete(worker);
        if (signal.aborted) reject(signal.reason ?? Error('CANCELLED'));
        else if (failure) reject(failure);
        else if (code !== 0 || !result) reject(Error('WORKER_EXIT'));
        else resolve(result);
      });
    });
    this.workers.set(worker, promise);
    return promise;
  };
  async close(): Promise<void> {
    this.closed = true;
    await Promise.allSettled([...this.workers.keys()].map(worker => worker.terminate()));
    await Promise.allSettled([...this.workers.values()]);
  }
}
/** Entrypoints delegate their worker branch here so bundled IDE and CLI use the same implementation. */
export async function runAnalysisWorker(work: Work): Promise<void> {
  const controller = new AbortController();
  parentPort!.on('message', message => { if (message === 'cancel') controller.abort(Error('CANCELLED')); });
  try {
    let result: QualityRun;
    const localCrash = work.task === 'crash' &&
      (work.payload.modelPolicy === 'none' || work.payload.freezeSample !== undefined || work.payload.freezeProof !== undefined ||
        work.payload.nativeLog !== undefined || work.payload.deviceRetest !== undefined);
    if (work.task === 'crash') {
      const { modelTransport: _untrusted, provider, model: legacy, modelPolicy: _modelPolicy, memoryProvider: _memoryProvider,
        configRevision, ...payload } = work.payload;
      const selected = localCrash ? undefined : provider ?? (legacy && typeof legacy === 'object' ? { type: 'local', ...legacy } : undefined);
      const policy = localCrash ? 'none' : undefined;
      const transport = resolveCrashModel(policy, selected, typeof configRevision === 'number' ? configRevision : undefined);
      const input = payload as unknown as CrashInput;
      const sources = new SourceReader(input.projectRoot, input.sourceContext?.map(item => item.snapshot) ?? []);
      for (const entry of input.sourceContext ?? []) await sources.read(entry.snapshot.file);
      const knowledge = await KnowledgeIndex.load(work.knowledgePath);
      const memory = selected ? await new ProjectMemory(input.projectRoot).resolve(input.sourceContext?.map(item => item.snapshot),
        undefined, { files: input.sourceContext?.map(item => item.snapshot.file) }) : undefined;
      result = await crash({ ...input, signal: controller.signal,
        ...(memory ? { userContext: { memory: memory.userContext.memory ?? '', rules: memory.userContext.rules ?? '' },
          contextIdentity: memory.identity } : {}),
        ...(transport ? { modelTransport: transport } : {}) }, knowledge);
      if (policy === 'none') result.environment.modelPolicy = 'none';
      if (memory) {
        const { userContext: _text, ...snapshot } = memory;
        Object.assign(result.data!, { memory: snapshot });
      }
      const changed = await sources.verify();
      if (changed.length) throw Error(`CRASH_SOURCE_CHANGED: ${changed.join('; ')}`);
    } else if (work.task === 'appgallery') {
      const { modelTransport: _untrusted, provider, configRevision, modelPolicy = 'none', memoryProvider: _memoryProvider, ...payload } = work.payload;
      const projectRoot = typeof payload.projectRoot === 'string' ? payload.projectRoot : process.cwd();
      const memory = await new ProjectMemory(projectRoot).resolve([], undefined, { prompt: '上架审核' });
      const { userContext, ...memorySnapshot } = memory;
      if (!['none', 'optional', 'required'].includes(String(modelPolicy))) throw Error('APPGALLERY_MODEL_POLICY');
      // none 分支不得验证/读取模型配置或凭据。传输函数只能在 Worker 内创建。
      let transport;
      if (modelPolicy !== 'none' && provider) {
        const frozen = modelSnapshot(provider, Number(configRevision ?? 0));
        const model = createTextModel(frozen.config, 'review', typeof configRevision === 'number' ? frozen.configRevision : undefined);
        transport = { ...model, identity: { ...model.identity, configuration: frozen.config, configRevision: frozen.configRevision,
          images: providerCapabilities(frozen.config).inputModalities.includes('image') } };
      }
      const input = { ...payload, modelPolicy, ...(transport ? { modelTransport: transport } : {}),
        userContext: { memory: userContext.memory ?? '', rules: userContext.rules ?? '' }, signal: controller.signal } as AppGalleryCheckInput;
      result = finalizeTask(await appGallery(input), { ...payload, modelPolicy });
      Object.assign(result.data!, { memory: memorySnapshot });
    } else {
      const { memoryProvider: _memoryProvider, ...taskPayload } = work.payload;
      result = await executeTask(work.task, { ...taskPayload, signal: controller.signal });
      if (work.task === 'design-review' || work.task === 'docs') {
        const projectRoot = typeof work.payload.projectRoot === 'string' ? work.payload.projectRoot : process.cwd();
        const memory = await new ProjectMemory(projectRoot).resolve([], undefined, { prompt: work.task });
        const { userContext: _context, ...snapshot } = memory;
        Object.assign(result.data!, { memory: snapshot });
      }
    }
    // 工程经验是本地派生缓存：失败不能把成功的分析改成失败，也不进入报告身份。
    try {
      const root = typeof work.payload.projectRoot === 'string' ? work.payload.projectRoot : process.cwd();
      await recordProjectLearnings(root, result);
      const provider = work.payload.memoryProvider ?? work.payload.provider;
      if (!localCrash && process.env.QUALLENS_MEMORY_EXTRACTION !== 'off' && provider &&
        ['crash', 'design-review', 'appgallery', 'scan', 'governance'].includes(work.task) &&
        ['completed', 'incomplete'].includes(result.status))
        await extractProjectMemory(root, result, {
          transport: createTextModel(provider, 'chat', typeof work.payload.configRevision === 'number' ? work.payload.configRevision : undefined),
          signal: AbortSignal.timeout(15000)
        });
    } catch { /* best effort */ }
    parentPort!.postMessage({ result });
  } catch (error) { parentPort!.postMessage({ error: (error instanceof Error ? error.message : String(error)).slice(0, 2000) }); }
  finally { parentPort!.close(); }
}
