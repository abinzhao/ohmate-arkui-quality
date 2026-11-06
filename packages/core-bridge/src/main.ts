import { isMainThread, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { contentHash, stableHash, validateRuntimeMessage, MAX_MESSAGE_BYTES, RUNTIME_PROTOCOL_VERSION, CORE_VERSION,
  type RuntimeMessage, type AgentPhase, type RunStatus, type TextSnapshot } from '@ohmate/contracts';
import { KnowledgeIndex, redact } from '@ohmate/core';
import { createAgentModel, configurationRequest, modelSnapshot, probeModel, ProjectRuntime, AnalysisPool, runAnalysisWorker,
  type AgentInput, type AnalysisTask } from '@ohmate/agent-runtime';
import { ToolchainService, SkillLibrary, McpManager, loadProjectSkills, WorkbenchQueries, ProjectMemory, EvolutionService,
  MarketService, type EvolutionPlan, type MemoryReviewPlan, type ExtensionControlPlan } from '@ohmate/agent-runtime';

const version = RUNTIME_PROTOCOL_VERSION;
if (!isMainThread) await runAnalysisWorker(workerData);
else {
  interface Active { request: RuntimeMessage; controller: AbortController; sequence: number; terminal: boolean }
  const runtime = new ProjectRuntime(process.cwd());
  const knowledgePath = fileURLToPath(new URL('./knowledge.json.gz', import.meta.url));
  const analysis = new AnalysisPool(new URL(import.meta.url), knowledgePath);
  runtime.attach('analysis-workers', analysis);
  const toolchain = new ToolchainService(process.cwd(), fileURLToPath(new URL('./hvigor-plugin.cjs', import.meta.url)), {}, analysis.execute);
  runtime.attach('toolchain-processes', toolchain);
  const mcp = new McpManager(process.cwd());
  runtime.attach('mcp-clients', mcp);
  let knowledge: Promise<KnowledgeIndex> | undefined;
  const loadKnowledge = () => knowledge ??= KnowledgeIndex.load(knowledgePath);
  const workbench = new WorkbenchQueries(process.cwd(), loadKnowledge);
  const market = new MarketService(process.cwd());
  const memory = new ProjectMemory(process.cwd());
  const evolution = new EvolutionService(process.cwd(), loadKnowledge);
  let skills: Promise<SkillLibrary> | undefined;
  const loadSkills = async () => {
    skills ??= SkillLibrary.fromBundle(fileURLToPath(new URL('./skills.json', import.meta.url)));
    return loadProjectSkills(process.cwd(), await skills, os.homedir());
  };
  const active = new Map<string, Active>(), seen = new Set<string>(), transactions = new Set<Promise<void>>();
  let pending = Buffer.alloc(0), closing = false, agentReserved = false;
  const send = (message: RuntimeMessage) => {
    const line = JSON.stringify(message);
    if (process.stdout.writableLength > MAX_MESSAGE_BYTES * 2) { void shutdown(); return; }
    if (Buffer.byteLength(line) > MAX_MESSAGE_BYTES) {
      process.stdout.write(JSON.stringify({ schemaVersion: version, requestId: message.requestId, messageType: 'error',
        error: { code: 'RESULT_TOO_LARGE', message: '结果超过协议上限，请缩小范围' } }) + '\n');
    } else process.stdout.write(line + '\n');
  };
  const error = (id: string, code: string, message: string) => send({
    schemaVersion: version, requestId: id, messageType: 'error', error: { code, message }
  });
  const event = (task: Active, status: RunStatus, phase: AgentPhase, payload: Record<string, unknown>) => {
    if (task.terminal || closing) return;
    send({ schemaVersion: version, requestId: task.request.requestId, messageType: 'event', identity: task.request.identity,
      sequence: ++task.sequence, status, phase, payload });
    if (status !== 'running') task.terminal = true;
  };
  const finish = (task: Active, message: Partial<RuntimeMessage>, status?: RunStatus) => {
    if (active.get(task.request.requestId) !== task || task.terminal || closing) return;
    event(task, status ?? (message.error ? 'failed' : message.result?.status ?? 'completed'), 'idle', {});
    active.delete(task.request.requestId);
    send({ ...message, schemaVersion: version, requestId: task.request.requestId, identity: task.request.identity,
      messageType: message.error ? 'error' : 'result', taskType: task.request.taskType });
  };
  const dispatch = async (task: Active) => {
    const request = task.request, payload = request.payload!, signal = task.controller.signal;
    if (request.taskType === 'runtime') {
      if (payload.operation === 'evolution.list') {
        if (Object.keys(payload).length !== 1) throw Error('RUNTIME_ARGUMENT');
        finish(task, { payload: await evolution.catalog() });
      } else if (payload.operation === 'evolution.preview') {
        const { operation: _operation, ...input } = payload;
        finish(task, { payload: { plan: await evolution.preview(input) } });
      } else if (payload.operation === 'evolution.apply') {
        if (Object.keys(payload).some(key => !['operation', 'plan'].includes(key)) || !payload.plan || typeof payload.plan !== 'object')
          throw Error('RUNTIME_ARGUMENT');
        const toolResult = await runtime.runTool(request.identity!, 'evolution.apply', {},
          registry => evolution.register(registry, payload.plan as EvolutionPlan),
          { signal, onApproval: approval => event(task, 'running', 'approval',
            { agentEvent: { phase: 'approval-request', text: '确认候选正文、适用条件和版本变更', approval } }) });
        finish(task, { payload: { toolResult } }, toolResult.status === 'requiresApproval' ? 'incomplete' : toolResult.status);
      } else if (payload.operation === 'memory.preview') {
        if (Object.keys(payload).some(key => !['operation', 'kind', 'revision', 'files'].includes(key)) ||
          !['memory', 'rules'].includes(String(payload.kind)) ||
          payload.revision !== undefined && !Number.isSafeInteger(payload.revision) ||
          payload.files !== undefined && (!Array.isArray(payload.files) || payload.files.some(f => typeof f !== 'string')))
          throw Error('RUNTIME_ARGUMENT');
        finish(task, { payload: { plan: await memory.previewReview(payload.kind as 'memory' | 'rules',
          payload.revision as number | undefined, payload.files as string[] | undefined) } });
      } else if (payload.operation === 'memory.review') {
        if (Object.keys(payload).some(key => !['operation', 'plan'].includes(key)) || !payload.plan || typeof payload.plan !== 'object')
          throw Error('RUNTIME_ARGUMENT');
        const toolResult = await runtime.runTool(request.identity!, 'memory.review', {}, async registry => {
          await memory.registerReview(registry, payload.plan as MemoryReviewPlan);
        }, { signal, onApproval: approval => event(task, 'running', 'approval',
          { agentEvent: { phase: 'approval-request', text: '确认工程记忆来源与适用版本', approval } }) });
        finish(task, { payload: { toolResult } }, toolResult.status === 'requiresApproval' ? 'incomplete' : toolResult.status);
      } else if (payload.operation === 'skills.list' || payload.operation === 'skills.read') {
        if (Object.keys(payload).some(key => !['operation', 'key', 'path'].includes(key)) ||
          payload.operation === 'skills.read' && (typeof payload.key !== 'string' ||
          payload.path !== undefined && typeof payload.path !== 'string')) throw Error('RUNTIME_ARGUMENT');
        const library = await loadSkills();
        finish(task, { payload: payload.operation === 'skills.list' ? { skills: library.catalog() } :
          { skill: await library.read(payload.key as string, payload.path as string | undefined) } });
      } else if (payload.operation === 'extensions.apply') {
        if (Object.keys(payload).some(key => !['operation', 'plan'].includes(key)) || !payload.plan || typeof payload.plan !== 'object')
          throw Error('RUNTIME_ARGUMENT');
        const plan = payload.plan as ExtensionControlPlan;
        const toolId = plan.change ? `extensions.${plan.change.operation}` : plan.config ? 'config.update' : 'extensions.recover';
        const toolResult = await runtime.runTool(request.identity!, toolId, {}, async registry => {
          if (await workbench.extensions.register(registry, plan) !== toolId) throw Error('RUNTIME_ARGUMENT');
        }, { signal, onApproval: approval => event(task, 'running', 'approval',
          { agentEvent: { phase: 'approval-request', text: '确认扩展变更范围与版本', approval } }) });
        await mcp.reconcile();
        finish(task, { payload: { toolResult } }, toolResult.status === 'requiresApproval' ? 'incomplete' : toolResult.status);
      } else if (payload.operation === 'mcp.status' || payload.operation === 'mcp.stop') {
        const keys = payload.operation === 'mcp.stop' ? ['operation', 'serverId'] : ['operation'];
        if (Object.keys(payload).length !== keys.length || keys.some(key => !Object.hasOwn(payload, key))) throw Error('RUNTIME_ARGUMENT');
        if (payload.operation === 'mcp.stop') {
          if (typeof payload.serverId !== 'string' || !/^[a-z][a-z0-9_-]{1,47}$/.test(payload.serverId)) throw Error('RUNTIME_ARGUMENT');
          await mcp.stop(payload.serverId);
        }
        await mcp.reconcile();
        finish(task, { payload: { mcp: mcp.status() } });
      } else if (payload.operation === 'toolchain.execute' || payload.operation === 'mcp.execute') {
        if (typeof payload.toolId !== 'string' || Object.keys(payload).some(key => !['operation', 'toolId', 'arguments'].includes(key)) ||
          (payload.arguments !== undefined && (!payload.arguments || typeof payload.arguments !== 'object' || Array.isArray(payload.arguments))))
          throw Error('RUNTIME_ARGUMENT');
        const toolId = payload.toolId;
        if (payload.operation === 'mcp.execute' && !/^mcp\.([a-z][a-z0-9_-]{1,47}\.connect|refresh)$/.test(toolId))
          throw Error('RUNTIME_ARGUMENT');
        const toolResult = await runtime.runTool(request.identity!, toolId, (payload.arguments ?? {}) as Record<string, unknown>,
          (registry, signal) => payload.operation === 'mcp.execute' ? mcp.configure(registry, signal) : toolchain.register(registry, toolId, signal),
          { signal, onApproval: approval => event(task, 'running', 'approval',
            { agentEvent: { phase: 'approval-request', text: '请核对本次操作范围', approval } }) });
        finish(task, { payload: { toolResult } }, toolResult.status === 'requiresApproval' ? 'incomplete' : toolResult.status);
      } else if (payload.operation === 'market.skills' || payload.operation === 'market.mcps') {
        if (Object.keys(payload).some(key => !['operation', 'keyword', 'pageNum', 'pageSize'].includes(key)) ||
          payload.keyword !== undefined && typeof payload.keyword !== 'string' ||
          payload.pageNum !== undefined && !Number.isSafeInteger(payload.pageNum) ||
          payload.pageSize !== undefined && !Number.isSafeInteger(payload.pageSize)) throw Error('RUNTIME_ARGUMENT');
        const query = { keyword: payload.keyword as string | undefined,
          pageNum: payload.pageNum as number | undefined, pageSize: payload.pageSize as number | undefined };
        finish(task, { payload: { page: payload.operation === 'market.skills' ? await market.skills(query) : await market.mcps(query) } });
      } else if (payload.operation === 'market.detail' || payload.operation === 'market.preview') {
        if (Object.keys(payload).some(key => !['operation', 'kind', 'key'].includes(key)) ||
          !['skill', 'mcp'].includes(String(payload.kind)) || typeof payload.key !== 'string' || payload.key.length > 128)
          throw Error('RUNTIME_ARGUMENT');
        const result = payload.operation === 'market.detail' ?
          { item: payload.kind === 'skill' ? await market.skillDetail(payload.key) : await market.mcpDetail(payload.key) } :
          payload.kind === 'skill' ? await market.previewSkill(payload.key) : await market.previewMcp(payload.key);
        finish(task, { payload: { market: result } });
      } else if (payload.operation === 'market.apply') {
        if (Object.keys(payload).some(key => !['operation', 'plan', 'package'].includes(key)) || !payload.plan ||
          typeof payload.plan !== 'object' || payload.package !== undefined &&
          (!payload.package || typeof payload.package !== 'object' || typeof (payload.package as Record<string, unknown>).name !== 'string' ||
            typeof (payload.package as Record<string, unknown>).version !== 'string')) throw Error('RUNTIME_ARGUMENT');
        const plan = payload.plan as ExtensionControlPlan;
        const pkg = payload.package as { name: string; version: string } | undefined;
        const toolResult = await runtime.runTool(request.identity!, 'extensions.install', {}, async registry => {
          if (await market.register(registry, plan, pkg) !== 'extensions.install') throw Error('RUNTIME_ARGUMENT');
        }, { signal, onApproval: approval => event(task, 'running', 'approval',
          { agentEvent: { phase: 'approval-request', text: '确认市场安装来源、版本与目标目录', approval } }) });
        await mcp.reconcile();
        finish(task, { payload: { toolResult } }, toolResult.status === 'requiresApproval' ? 'incomplete' : toolResult.status);
      } else if (payload.operation === 'thread.read') {
        if (typeof payload.threadId !== 'string' || Object.keys(payload).some(key => !['operation', 'threadId'].includes(key)))
          throw Error('RUNTIME_ARGUMENT');
        finish(task, { payload: { recovery: await runtime.recover(payload.threadId) } });
      } else if (typeof payload.operation === 'string' && /^(knowledge|extensions)\./.test(payload.operation)) {
        finish(task, { payload: await workbench.read(payload) });
      } else if (payload.operation === 'model.probe') {
        if (Object.keys(payload).some(key => !['operation', 'provider'].includes(key))) throw Error('RUNTIME_ARGUMENT');
        // 连接测试只回传一次结果，不写报告、历史、证据或日志。
        finish(task, { payload: { probe: await probeModel(payload.provider, signal) } });
      } else {
        const configuration = await configurationRequest(process.cwd(), payload);
        if (payload.operation === 'config.update') await mcp.reconcile();
        finish(task, { payload: configuration });
      }
      return;
    }
    const root = await runtime.assertProject(payload.projectRoot);
    signal.throwIfAborted();
    if (request.taskType === 'agent') {
      if (!payload.provider) throw Error('MODEL_REQUIRED: 请配置本地模型或 DeepSeek');
      const snapshot = modelSnapshot(payload.provider, Number(payload.configRevision ?? 0));
      knowledge ??= KnowledgeIndex.load(knowledgePath);
      const loaded = await knowledge;
      const loadedSkills = await loadSkills();
      signal.throwIfAborted();
      const result = await runtime.run(request.identity!, { ...payload, userContext: undefined, projectRoot: root } as unknown as AgentInput, {
        model: createAgentModel(snapshot.config), modelSnapshot: snapshot, knowledge: loaded, skills: loadedSkills, signal,
        onDelta: (kind, text, turn) => event(task, 'running', kind === 'reasoning' ? 'reasoning' : 'model',
          { stream: { kind, text, turn } }),
        tools: { analysis: analysis.execute,
          configure: async (registry, signal) => {
            await toolchain.configure(registry, signal, payload.snapshots as TextSnapshot[] | undefined);
            await mcp.configure(registry, signal, payload.snapshots as TextSnapshot[] | undefined);
          },
          onApproval: approval => event(task, 'running', 'approval',
          { agentEvent: { phase: 'approval-request', text: '请核对本次操作范围', approval } }) },
        onPhase: phase => event(task, 'running', phase, {}),
        onEvent: value => event(task, 'running', value.runtimePhase,
          { progress: Math.min(0.95, value.turn / 11), agentEvent: value })
      });
      finish(task, { result });
    } else finish(task, { result: await analysis.execute(request.taskType as AnalysisTask, { ...payload, projectRoot: root }, signal) });
  };
  send({ schemaVersion: version, requestId: 'hello', messageType: 'hello',
    payload: { coreVersion: CORE_VERSION, node: process.version, maxMessageBytes: MAX_MESSAGE_BYTES, schemaHash: contentHash(version) } });
  const handle = (line: string) => {
    let request: RuntimeMessage;
    try { request = validateRuntimeMessage(line); } catch (failure) { error('protocol', 'PROTOCOL_INVALID', String(failure)); return; }
    if (request.messageType === 'cancel') {
      const task = active.get(request.requestId);
      if (task) {
        event(task, 'cancelled', 'idle', {}); active.delete(request.requestId); task.controller.abort(Error('CANCELLED'));
        if (task.request.taskType === 'agent') {
          try { runtime.cancel(task.request.identity!); } catch { /* The request may still be validating its input. */ }
        }
      }
      send({ schemaVersion: version, requestId: request.requestId, messageType: 'cancelled' }); return;
    }
    if (request.messageType === 'steer' || request.messageType === 'approve') {
      const task = active.get(request.requestId);
      if (!task || task.terminal) { error(request.requestId, 'TURN_TERMINAL', '当前任务已结束'); return; }
      const input = request.messageType === 'steer';
      try {
        if (input && task.request.taskType !== 'agent' || stableHash(task.request.identity) !== stableHash(request.identity)) throw Error('INPUT_IDENTITY');
        if (input) {
          const sequence = runtime.steer(request.identity!, request.payload!.text as string);
          event(task, 'running', 'context', { agentEvent: { phase: 'input-queued', text: `补充 ${sequence} 已入队，将在工具边界处理` } });
        } else {
          runtime.approve(request.identity!, request.payload!.ticketId as string, request.payload!.decision as 'approve' | 'reject');
          event(task, 'running', 'approval', { agentEvent: { phase: 'approval-received', text: '已接收审批，执行前将再次核对动作身份' } });
        }
      } catch (failure) {
        event(task, 'running', input ? 'context' : 'approval',
          { agentEvent: { phase: input ? 'input-rejected' : 'approval-rejected', text: failureInfo(failure).message } });
      }
      return;
    }
    if (request.messageType !== 'request') { error(request.requestId, 'MESSAGE_UNEXPECTED', '只接收 request/cancel/steer/approve'); return; }
    if (seen.has(request.requestId)) { error(request.requestId, 'REQUEST_DUPLICATE', '请求身份不可复用'); return; }
    if (active.size >= 4 || transactions.size >= 4 || seen.size >= 10000) { error(request.requestId, 'QUEUE_LIMIT', '请求数量达到上限'); return; }
    if (request.taskType === 'agent' && agentReserved) { error(request.requestId, 'AGENT_BUSY', '已有对话正在运行或清理'); return; }
    seen.add(request.requestId);
    if (request.taskType === 'agent') agentReserved = true;
    const task: Active = { request, controller: new AbortController(), sequence: 0, terminal: false };
    active.set(request.requestId, task); event(task, 'running', 'context', { progress: 0 });
    const transaction = dispatch(task).catch(failure => finish(task, { error: failureInfo(failure) })).finally(() => {
      transactions.delete(transaction);
      if (request.taskType === 'agent') agentReserved = false;
    });
    transactions.add(transaction);
  };
  process.stdin.on('data', chunk => {
    if (closing) return;
    pending = Buffer.concat([pending, chunk]);
    let newline;
    while ((newline = pending.indexOf(10)) >= 0) {
      const line = pending.subarray(0, newline); pending = pending.subarray(newline + 1);
      if (line.length > MAX_MESSAGE_BYTES) { error('protocol', 'MESSAGE_TOO_LARGE', '消息超过上限'); continue; }
      if (line.length) {
        try { handle(new TextDecoder('utf-8', { fatal: true }).decode(line)); }
        catch { error('protocol', 'ENCODING', '消息必须为 UTF-8'); }
      }
    }
    if (pending.length > MAX_MESSAGE_BYTES) { error('protocol', 'MESSAGE_TOO_LARGE', '未终止消息超过上限'); process.stdin.destroy(); }
  });
  let shutdownPromise: Promise<void> | undefined;
  const shutdown = (): Promise<void> => {
    if (shutdownPromise) return shutdownPromise;
    closing = true;
    for (const task of active.values()) task.controller.abort(Error('CANCELLED'));
    active.clear();
    shutdownPromise = (async () => {
      try { await runtime.close(); } finally { await Promise.allSettled([...transactions, market.close()]); }
    })();
    return shutdownPromise;
  };
  const exit = () => { void shutdown().then(() => process.exit(0), () => process.exit(1)); };
  process.stdin.on('end', exit); process.stdin.on('close', exit);
  process.stdout.on('error', exit);
  process.on('SIGTERM', exit); process.on('SIGINT', exit);
}
function failureInfo(failure: unknown): { code: string; message: string } {
  const message = redact(String(failure)).slice(0, 2000);
  return { code: /^Error: ([A-Z][A-Z_]+)/.exec(message)?.[1] ?? 'TASK_FAILED', message };
}
