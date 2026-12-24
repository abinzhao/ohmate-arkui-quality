import { isMainThread, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { contentHash, stableHash, validateRuntimeMessage, MAX_MESSAGE_BYTES, RUNTIME_PROTOCOL_VERSION, CORE_VERSION,
  SCAN_RESULT_MAX_BYTES, SCAN_RESULT_PART_BYTES,
  type RuntimeMessage, type AgentPhase, type RunStatus, type TextSnapshot, type QualityRun,
  type CrashReviewSendPlan } from '@quallens/contracts';
import { KnowledgeIndex, LazyKnowledgeIndex, SKILL_CATALOG, redact, appGalleryMarkdown, appGalleryChecklist, appGalleryNotes, queryAppGalleryRules, sarif, verifyAppGalleryInputs,
  compareArchivedScan, resolveQualityScope, trendReport, previewNativeComponent, stageNativeComponent, readManagedArtifact,
  discoverFiles, executeTask, type DocsData, type AppGalleryCheckInput, type ManagedArtifact, type NativeComponentTemplate } from '@quallens/core';
import { createAgentModel, configurationRequest, modelSnapshot, probeModel, listProviderModels, validateProvider,
  modelVault, ModelSecretChannel, providerVaultId, providerCapabilities, ConversationContext, ProjectRuntime, AnalysisPool, runAnalysisWorker,
  type AgentInput, type AnalysisTask } from '@quallens/agent-runtime';
import { ToolchainService, WorkbenchQueries, ProjectMemory, EvolutionService, projectLearnings, ConfigStore,
  DEFAULT_GLOBAL_MEMORY, readGlobalStyle, writeGlobalStyle, projectStore, globalExtendedStore, readAudit, appendAudit,
  migrateProjectMemory, migrateGlobalRules, previewGlobalSync, applyGlobalSync, isGlobalSyncTarget,
  parseMemoryMarkdown, privateContext, homeDirectory,
  type EvolutionPlan, type MemoryReviewPlan, type GlobalSyncPlan, SkillStore,
  ApprovalPolicy, runCrashComparison, renderCrashComparisonMarkdown } from '@quallens/agent-runtime';

const version = RUNTIME_PROTOCOL_VERSION;
if (!isMainThread) await runAnalysisWorker(workerData);
else {
  interface Active { request: RuntimeMessage; controller: AbortController; sequence: number; terminal: boolean;
    crashApproval?: ApprovalPolicy }
  const runtime = new ProjectRuntime(process.cwd());
  const modelSecrets = new ModelSecretChannel();
  const knowledgePath = fileURLToPath(new URL('./knowledge.json.gz', import.meta.url));
  const analysis = new AnalysisPool(new URL(import.meta.url), knowledgePath);
  runtime.attach('analysis-workers', analysis);
  const toolchain = new ToolchainService(process.cwd(), fileURLToPath(new URL('./hvigor-plugin.cjs', import.meta.url)), {}, analysis.execute);
  runtime.attach('toolchain-processes', toolchain);
  let knowledge: Promise<KnowledgeIndex> | undefined;
  const loadKnowledge = () => knowledge ??= KnowledgeIndex.load(knowledgePath);
  const workbench = new WorkbenchQueries(process.cwd(), loadKnowledge);
  const memory = new ProjectMemory(process.cwd());
  const evolution = new EvolutionService(process.cwd(), loadKnowledge);
  const active = new Map<string, Active>(), seen = new Set<string>(), transactions = new Set<Promise<void>>();
  let pending: Buffer = Buffer.alloc(0);
  let inputEnded = false, closing = false, agentReserved = false;
  const output: { frame: Buffer; after?: () => void }[] = [];
  let outputBytes = 0, writes = 0, blocked = false, outputFailed = false;
  let outputTimeout: ReturnType<typeof setTimeout> | undefined;
  let drained: (() => void) | undefined;
  const outputFailure = () => {
    if (outputFailed) return;
    outputFailed = true;
    // 同步生产者无法等待异步 drain；超界时让宿主明确收到连接失败，避免丢帧后继续使用会话。
    process.stderr.write('BRIDGE_OUTPUT_STALLED\n');
    exit(false);
  };
  const flush = () => {
    while (!blocked && output.length) {
      const { frame, after } = output.shift()!;
      writes++;
      blocked = !process.stdout.write(frame, failure => {
        writes--; outputBytes -= frame.length;
        if (failure) outputFailure();
        else if (!writes && !output.length) drained?.();
        after?.();
      });
      if (blocked) {
        process.stdin.pause();
        outputTimeout = setTimeout(outputFailure, 5000);
      }
    }
  };
  const send = (message: RuntimeMessage, line = JSON.stringify(message), after?: () => void) => {
    if (outputFailed) { after?.(); return; }
    if (Buffer.byteLength(line) > MAX_MESSAGE_BYTES) {
      line = JSON.stringify({ schemaVersion: version, requestId: message.requestId, messageType: 'error',
        error: { code: 'RESULT_TOO_LARGE', message: '结果超过协议上限，请缩小范围' } });
    }
    const bytes = Buffer.byteLength(line) + 1;
    if (outputBytes + bytes > 2 * (MAX_MESSAGE_BYTES + 1) || output.length + writes >= 1024) {
      outputFailure(); after?.(); return;
    }
    output.push({ frame: Buffer.from(line + '\n'), after }); outputBytes += bytes;
    flush();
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
  const finishScan = async (task: Active, body: string, status: RunStatus) => {
    const request = task.request, id = request.requestId, signal = task.controller.signal;
    const live = () => active.get(id) === task && !task.terminal && !closing;
    if (!live()) return;
    const header = { schemaVersion: version, requestId: id, identity: request.identity, taskType: 'scan' } as const;
    const result = { ...header, messageType: 'result' } as const;
    const prefix = JSON.stringify(result).slice(0, -1) + ',"result":';
    const bytes = Buffer.byteLength(body);
    if (bytes + Buffer.byteLength(prefix) + 1 <= MAX_MESSAGE_BYTES) {
      event(task, status, 'idle', {}); active.delete(id);
      send(result, prefix + body + '}');
      return;
    }
    if (!request.resultParts || bytes > SCAN_RESULT_MAX_BYTES) {
      finish(task, { error: { code: 'RESULT_TOO_LARGE', message: '结果超过协议上限，请缩小范围' } });
      return;
    }
    const data = Buffer.from(body, 'utf8');
    body = '';
    const sha256 = createHash('sha256').update(data).digest('hex');
    for (let offset = 0, index = 0; offset < bytes; offset += SCAN_RESULT_PART_BYTES, index++) {
      if (!live() || signal.aborted) return;
      const part: RuntimeMessage = { ...header, messageType: 'result-part',
        payload: { index, bytes, data: data.subarray(offset, offset + SCAN_RESULT_PART_BYTES).toString('base64') } };
      // 逐帧等待管道写入，给 drain 和取消让出事件循环；不把整份报告塞进 stdout 队列。
      await new Promise<void>(resolve => send(part, undefined, () => setImmediate(resolve)));
    }
    if (live()) finish(task, { payload: { bytes, sha256 } }, status);
  };
  const dispatch = async (task: Active) => {
    const request = task.request, payload = request.payload!, signal = task.controller.signal;
    if (request.taskType === 'runtime') {
      if (payload.operation === 'crash.review') {
        if (Object.keys(payload).some(key => !['operation', 'projectRoot', 'input', 'sourceHash', 'modelId', 'configRevision'].includes(key)) ||
          typeof payload.input !== 'string' || payload.input.length > 255 ||
          typeof payload.sourceHash !== 'string' || !/^[a-f0-9]{64}$/.test(payload.sourceHash) ||
          (payload.modelId !== undefined && (typeof payload.modelId !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(payload.modelId))) ||
          typeof payload.configRevision !== 'number' || !Number.isSafeInteger(payload.configRevision) || payload.configRevision < 0)
          throw Error('CRASH_COMPARE_IMPORT: 无效的故障复核请求');
        const projectRoot = await runtime.assertProject(payload.projectRoot), policy = new ApprovalPolicy();
        task.crashApproval = policy;
        try {
          const report = await runCrashComparison({ projectRoot, signal, knowledge: await loadKnowledge(),
            imported: { path: payload.input, sourceHash: payload.sourceHash, configRevision: payload.configRevision },
            ...(payload.modelId === undefined ? {} : { review: { modelId: payload.modelId as string,
              authorize: async (plan: Readonly<CrashReviewSendPlan>, waitSignal: AbortSignal) => {
              const action = {
                toolId: 'crash.review.send', toolVersion: CORE_VERSION, argumentsHash: plan.planHash,
                projectRoot, targets: [], executableHash: contentHash('quallens-crash-review/1'),
                capabilities: ['model-send'], configRevision: plan.model.configRevision
              };
              const approval = policy.request(action, { description: '确认向选中的模型服务发送限定的故障证据摘要',
                parameters: { origin: plan.model.origin, modelId: plan.model.modelId, configId: plan.model.configId,
                  samples: plan.samples, dataCategories: plan.dataCategories } });
              const ticket = await policy.wait(approval, waitSignal, item => event(task, 'running', 'approval',
                { agentEvent: { phase: 'approval-request', text: '等待确认发送故障证据摘要', approval: item } }));
              return policy.verify(ticket, action) ? plan.planHash : null;
            } } }) });
          signal.throwIfAborted();
          finish(task, { payload: { report, markdown: renderCrashComparisonMarkdown(report) } }, report.status);
        } finally { policy.close(); }
      } else if (payload.operation === 'crash.compare') {
        if (Object.keys(payload).some(key => !['operation', 'projectRoot', 'input', 'sourceHash', 'modelId', 'configRevision'].includes(key)) ||
          typeof payload.input !== 'string' || payload.input.length > 255 ||
          typeof payload.sourceHash !== 'string' || !/^[a-f0-9]{64}$/.test(payload.sourceHash) ||
          typeof payload.modelId !== 'string' || !payload.modelId || payload.modelId.length > 128 ||
          typeof payload.configRevision !== 'number' || !Number.isSafeInteger(payload.configRevision) || payload.configRevision < 0)
          throw Error('CRASH_COMPARE_IMPORT: 无效的故障对照请求');
        const projectRoot = await runtime.assertProject(payload.projectRoot);
        const report = await runCrashComparison({ projectRoot, modelId: payload.modelId, signal, knowledge: await loadKnowledge(),
          imported: { path: payload.input, sourceHash: payload.sourceHash, configRevision: payload.configRevision } });
        signal.throwIfAborted();
        finish(task, { payload: { report, markdown: renderCrashComparisonMarkdown(report) } }, report.status);
      } else if (payload.operation === 'docs.compileExample') {
        if (Object.keys(payload).some(key => !['operation', 'projectRoot', 'symbolId', 'exampleHash', 'product', 'parserVersion', 'contextHash', 'inputHash', 'locale'].includes(key)) ||
          typeof payload.inputHash !== 'string' || !/^[a-f0-9]{64}$/.test(payload.inputHash) ||
          (payload.locale !== undefined && payload.locale !== 'zh-CN' && payload.locale !== 'en') ||
          typeof payload.symbolId !== 'string' || !/^[a-f0-9]{24}$/.test(payload.symbolId) ||
          typeof payload.exampleHash !== 'string' || !/^[a-f0-9]{64}$/.test(payload.exampleHash) ||
          typeof payload.contextHash !== 'string' || !/^[a-f0-9]{64}$/.test(payload.contextHash) ||
          typeof payload.parserVersion !== 'string' || !payload.parserVersion.trim() || payload.parserVersion.length > 128 ||
          typeof payload.product !== 'string' || !payload.product.trim()) throw Error('EXAMPLE_SYMBOL: 无效的示例编译输入');
        const root = await runtime.assertProject(payload.projectRoot);
        const snapshots = await discoverFiles(root);
        signal.throwIfAborted();
        const run = await executeTask('docs', { projectRoot: root, files: snapshots.files, product: payload.product, locale: payload.locale, signal });
        if (run.inputHash !== payload.inputHash || run.environment.contextHash !== payload.contextHash ||
          run.environment.parserVersion !== payload.parserVersion)
          throw Error('STALE: 文档输入或 ArkTS 解析器已变化，请重新生成组件文档');
        const sample = (run.data as DocsData).examples.find(example => example.symbolId === payload.symbolId);
        if (!sample?.text || sample.status === 'unsupported' || sample.inputHash !== run.inputHash || contentHash(sample.text) !== payload.exampleHash)
          throw Error('STALE: 示例或源码已变化，请重新生成组件文档');
        // Both hosts use the same verifier; the bundled sibling is resolved
        // from the trusted runtime directory, never from the project.
        const bundledVerifier = fileURLToPath(new URL('./hvigor-plugin.cjs', import.meta.url));
        const { verifyExamples } = createRequire(import.meta.url)(bundledVerifier) as {
          verifyExamples(root: string, run: QualityRun, options: {
            product: string; symbolIds: string[]; signal: AbortSignal;
          }): Promise<{ exitCode: number; environment: Record<string, unknown> }>;
        };
        const receipt = await verifyExamples(root, run, { product: payload.product, symbolIds: [payload.symbolId], signal });
        const examples = receipt.environment.examples;
        if (receipt.environment.inputHash !== payload.inputHash || !Array.isArray(examples) || examples.length !== 1 ||
          examples[0]?.symbolId !== payload.symbolId || examples[0]?.inputHash !== payload.inputHash)
          throw Error('STALE: 编译回执不属于选中的文档示例');
        finish(task, { payload: { compilation: receipt.environment } }, receipt.exitCode === 0 ? 'completed' : 'failed');
      } else if (payload.operation === 'evolution.list') {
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
      } else if (payload.operation === 'memory.status') {
        if (Object.keys(payload).length !== 1) throw Error('RUNTIME_ARGUMENT');
        const { userContext: _text, ...snapshot } = await memory.resolve();
        finish(task, { payload: { memory: snapshot } });
      } else if (payload.operation === 'memory.global.read') {
        if (Object.keys(payload).length !== 1) throw Error('RUNTIME_ARGUMENT');
        finish(task, { payload: await readGlobalStyle(homeDirectory(), DEFAULT_GLOBAL_MEMORY) });
      } else if (payload.operation === 'memory.global.write') {
        if (Object.keys(payload).some(key => !['operation', 'text', 'expectedHash'].includes(key)) ||
          typeof payload.text !== 'string' || (payload.expectedHash !== undefined && typeof payload.expectedHash !== 'string'))
          throw Error('RUNTIME_ARGUMENT');
        if (privateContext(payload.text)) throw Error('CONTEXT_PRIVATE');
        finish(task, { payload: await writeGlobalStyle(homeDirectory(), payload.text, payload.expectedHash, signal) });
      } else if (payload.operation === 'settings.save') {
        const reply = await saveSettings(payload, signal);
        finish(task, { payload: reply }, reply.saveError ? 'failed' : 'completed');
      } else if (payload.operation === 'memory.project.read') {
        if (Object.keys(payload).length !== 1) throw Error('RUNTIME_ARGUMENT');
        finish(task, { payload: { document: await projectStore(process.cwd()).read() } });
      } else if (payload.operation === 'memory.project.write') {
        if (Object.keys(payload).some(key => !['operation', 'text', 'expectedHash'].includes(key)) ||
          typeof payload.text !== 'string' || (payload.expectedHash !== undefined && typeof payload.expectedHash !== 'string'))
          throw Error('RUNTIME_ARGUMENT');
        const store = projectStore(process.cwd()), current = await store.read();
        if (payload.expectedHash !== undefined && payload.expectedHash !== contentHash(current.text)) throw Error('MEMORY_STALE');
        if (privateContext(payload.text)) throw Error('CONTEXT_PRIVATE');
        const entries = parseMemoryMarkdown(payload.text, 'project');
        finish(task, { payload: { document: await store.write(entries, current.meta?.revision ?? 0) } });
      } else if (payload.operation === 'memory.audit') {
        if (Object.keys(payload).length !== 1) throw Error('RUNTIME_ARGUMENT');
        finish(task, { payload: { events: await readAudit(process.cwd()) } });
      } else if (payload.operation === 'memory.undo') {
        if (Object.keys(payload).some(key => !['operation', 'id', 'scope'].includes(key)) ||
          typeof payload.id !== 'string' || !['global', 'project'].includes(String(payload.scope)))
          throw Error('RUNTIME_ARGUMENT');
        const store = payload.scope === 'global' ? globalExtendedStore(homeDirectory()) : projectStore(process.cwd());
        const before = await store.read();
        const document = await store.remove(payload.id);
        const removed = document.entries.length < before.entries.length;
        if (removed) await appendAudit(process.cwd(), { event: 'undo', entryId: payload.id, scope: payload.scope });
        finish(task, { payload: { document, removed } });
      } else if (payload.operation === 'memory.migrate') {
        if (Object.keys(payload).length !== 1) throw Error('RUNTIME_ARGUMENT');
        const config = await new ConfigStore(process.cwd()).read();
        const project = await migrateProjectMemory(process.cwd(), config);
        const global = await migrateGlobalRules(config, homeDirectory());
        finish(task, { payload: { project, global } });
      } else if (payload.operation === 'memory.sync.preview') {
        if (Object.keys(payload).some(key => !['operation', 'target'].includes(key)) || !isGlobalSyncTarget(payload.target))
          throw Error('RUNTIME_ARGUMENT');
        finish(task, { payload: { plan: await previewGlobalSync(payload.target, homeDirectory()) } });
      } else if (payload.operation === 'memory.sync.apply') {
        if (Object.keys(payload).some(key => !['operation', 'plan'].includes(key)) || !payload.plan || typeof payload.plan !== 'object')
          throw Error('RUNTIME_ARGUMENT');
        const plan = payload.plan as GlobalSyncPlan;
        if (!isGlobalSyncTarget(plan.target)) throw Error('RUNTIME_ARGUMENT');
        finish(task, { payload: { plan: await applyGlobalSync(plan, plan.identity) } });
      } else if (payload.operation === 'memory.learnings') {
        if (Object.keys(payload).length !== 1) throw Error('RUNTIME_ARGUMENT');
        finish(task, { payload: { learnings: await projectLearnings(process.cwd()) } });
      } else if (payload.operation === 'skills.list') {
        if (Object.keys(payload).length !== 1) throw Error('RUNTIME_ARGUMENT');
        const state = await new SkillStore(process.cwd()).read();
        const allow = state.mode === 'manual' ? new Set(state.enabled) : null, deny = new Set(state.disabled);
        finish(task, { payload: { state, skills: SKILL_CATALOG.map(skill => ({ id: skill.id, name: skill.name,
          category: skill.category, description: skill.description,
          enabled: state.mode !== 'off' && !deny.has(skill.id) && (state.mode !== 'manual' || allow!.has(skill.id)) })) } });
      } else if (payload.operation === 'skills.apply') {
        if (Object.keys(payload).some(key => !['operation', 'revision', 'mode', 'enabled', 'disabled'].includes(key)))
          throw Error('RUNTIME_ARGUMENT');
        const store = new SkillStore(process.cwd()), current = await store.read();
        finish(task, { payload: { state: await store.update(Number(payload.revision ?? current.revision), {
          ...current, mode: payload.mode ?? current.mode,
          enabled: payload.enabled ?? current.enabled, disabled: payload.disabled ?? current.disabled }) } });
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
      } else if (payload.operation === 'toolchain.execute') {
        if (typeof payload.toolId !== 'string' || Object.keys(payload).some(key => !['operation', 'toolId', 'arguments'].includes(key)) ||
          (payload.arguments !== undefined && (!payload.arguments || typeof payload.arguments !== 'object' || Array.isArray(payload.arguments))))
          throw Error('RUNTIME_ARGUMENT');
        const toolId = payload.toolId, input = (payload.arguments ?? {}) as Record<string, unknown>;
        // 抓图是用户在 IDE 内主动触发的一次性本机操作：只对该工具签发免弹窗票据，其余工具保持审批。
        const toolResult = await runtime.runTool(request.identity!, toolId, input,
          (registry, signal) => {
            event(task, 'running', 'context', { progress: 0 });
            return toolchain.register(registry, toolId, signal, input);
          },
          { signal, autoApprove: descriptor => descriptor.id === 'device.capture',
            onApproval: approval => event(task, 'running', 'approval',
            { agentEvent: { phase: 'approval-request', text: '请核对本次操作范围', approval } }) });
        finish(task, { payload: { toolResult } }, toolResult.status === 'requiresApproval' ? 'incomplete' : toolResult.status);
      } else if (payload.operation === 'appgallery.rules') {
        if (Object.keys(payload).some(key => !['operation', 'offset', 'limit'].includes(key))) throw Error('RUNTIME_ARGUMENT');
        finish(task, { payload: queryAppGalleryRules({ offset: payload.offset as number | undefined,
          limit: payload.limit as number | undefined }) });
      } else if (payload.operation === 'thread.read') {
        if (typeof payload.threadId !== 'string' || Object.keys(payload).some(key => !['operation', 'threadId'].includes(key)))
          throw Error('RUNTIME_ARGUMENT');
        finish(task, { payload: { recovery: await runtime.recover(payload.threadId) } });
      } else if (payload.operation === 'skill.read') {
        if (Object.keys(payload).some(key => !['operation', 'skillId', 'path', 'startLine', 'endLine'].includes(key)))
          throw Error('RUNTIME_ARGUMENT');
        finish(task, { payload: await workbench.skillRead(payload) });
      } else if (typeof payload.operation === 'string' && /^knowledge\./.test(payload.operation)) {
        finish(task, { payload: await workbench.read(payload) });
      } else if (payload.operation === 'quality.compare') {
        const run = payload.run as QualityRun;
        if (Object.keys(payload).some(key => !['operation', 'mode', 'run'].includes(key)) ||
          (payload.mode !== 'previous' && payload.mode !== 'baseline') || run?.taskType !== 'scan' ||
          !Array.isArray(run.findings) || !Array.isArray(run.scope) || !Array.isArray(run.errors) ||
          !Array.isArray(run.missing) || !run.environment) throw Error('RUNTIME_ARGUMENT');
        finish(task, { payload: await compareArchivedScan(process.cwd(), run, payload.mode) });
      } else if (payload.operation === 'quality.trend') {
        // 只读聚合已归档终态报告；不创建任务记录，也不改动 .quallens/runs。
        if (Object.keys(payload).some(key => !['operation', 'limit'].includes(key)) ||
          (payload.limit !== undefined && (!Number.isInteger(payload.limit) || (payload.limit as number) < 1 || (payload.limit as number) > 100)))
          throw Error('RUNTIME_ARGUMENT');
        const report = await trendReport(process.cwd(), payload.limit as number | undefined);
        finish(task, { payload: { toolResult: { status: report.runs ? 'completed' : 'incomplete', data: report, missing: report.missing } } },
          report.runs ? 'completed' : 'incomplete');
      } else if (payload.operation === 'conversation.compact' || payload.operation === 'conversation.context') {
        if (typeof payload.conversationId !== 'string' ||
          Object.keys(payload).some(key => !['operation', 'conversationId', 'provider'].includes(key))) throw Error('RUNTIME_ARGUMENT');
        const conversation = new ConversationContext(process.cwd(), payload.conversationId);
        const capabilities = payload.provider ? providerCapabilities(validateProvider(payload.provider)) : { contextTokens: null };
        const usage = payload.operation === 'conversation.compact' ? await conversation.compact(capabilities, signal)
          : conversation.usage(await conversation.read(), capabilities.contextTokens);
        finish(task, { payload: { context: usage } });
      } else if (typeof payload.operation === 'string' && /^model\./.test(payload.operation)) {
        const operation = payload.operation;
        const only = (...keys: string[]) => {
          if (Object.keys(payload).some(key => key !== 'operation' && !keys.includes(key))) throw Error('RUNTIME_ARGUMENT');
        };
        if (operation === 'model.secret.challenge') {
          only('action', 'provider');
          const action = payload.action;
          if (action !== 'unlock' && action !== 'save' && action !== 'probe') throw Error('RUNTIME_ARGUMENT');
          if (action === 'unlock' && payload.provider !== undefined) throw Error('RUNTIME_ARGUMENT');
          const id = action === 'unlock' ? '' : providerVaultId(validateProvider(payload.provider));
          finish(task, { payload: modelSecrets.issue(action, id) });
        } else if (operation === 'model.vault.unlock' || operation === 'model.vault.save') {
          const action = operation === 'model.vault.unlock' ? 'unlock' : 'save';
          only('envelope', ...(action === 'save' ? ['provider'] : []));
          const id = action === 'unlock' ? '' : providerVaultId(validateProvider(payload.provider));
          const secret = modelSecrets.open(action, id, payload.envelope);
          try {
            signal.throwIfAborted();
            if (action === 'unlock') await modelVault.unlock(secret);
            else await modelVault.update(id, secret);
            finish(task, { payload: await modelVault.status(id || undefined) });
          } finally { secret.fill(0); }
        } else if (operation === 'model.vault.clear' || operation === 'model.vault.status') {
          only('provider');
          const id = payload.provider === undefined ? undefined : providerVaultId(validateProvider(payload.provider));
          if (operation === 'model.vault.clear') {
            if (!id) throw Error('RUNTIME_ARGUMENT');
            await modelVault.update(id);
          }
          finish(task, { payload: await modelVault.status(id) });
        } else if (operation === 'model.vault.lock') {
          only(); modelVault.lock(); finish(task, { payload: await modelVault.status() });
        } else if (operation === 'model.probe') {
          only('provider', 'envelope');
          const provider = validateProvider(payload.provider);
          const secret = payload.envelope === undefined ? undefined : modelSecrets.open('probe', providerVaultId(provider), payload.envelope);
          try { finish(task, { payload: { probe: await probeModel(provider, signal, secret) } }); }
          finally { secret?.fill(0); }
        } else if (operation === 'model.list' || operation === 'model.capabilities') {
          only('provider');
          const provider = validateProvider(payload.provider);
          finish(task, { payload: operation === 'model.list' ? await listProviderModels(provider, signal)
            : { capabilities: providerCapabilities(provider) } });
        } else throw Error('RUNTIME_ARGUMENT');
      } else if (payload.operation === 'native-component.preview' || payload.operation === 'native-component.stage') {
        const stage = payload.operation === 'native-component.stage';
        if (Object.keys(payload).some(key => !['operation', 'projectRoot', 'product', 'template', 'name',
          'contractArtifact', 'page', 'component', ...(stage ? ['previewHash'] : [])].includes(key)) ||
          typeof payload.name !== 'string' || typeof payload.template !== 'string' ||
          [payload.product, payload.page, payload.component].some(value => value !== undefined && typeof value !== 'string') ||
          (stage && (typeof payload.previewHash !== 'string' || !/^[a-f0-9]{64}$/.test(payload.previewHash))))
          throw Error('COMPONENT_ARGUMENT');
        const projectRoot = await runtime.assertProject(payload.projectRoot);
        const artifact = payload.contractArtifact as ManagedArtifact | undefined;
        if (artifact !== undefined) {
          if (typeof artifact?.path !== 'string' ||
            !/^\.quallens\/artifacts\/ui-design\/[A-Za-z0-9-]{8,128}\/design-contract\.json$/.test(artifact.path))
            throw Error('COMPONENT_ARGUMENT');
          await readManagedArtifact(projectRoot, artifact, 512 * 1024, signal);
        }
        const input = { projectRoot, template: payload.template as NativeComponentTemplate, name: payload.name,
          product: payload.product as string | undefined, contract: artifact?.path,
          page: payload.page as string | undefined, component: payload.component as string | undefined, signal };
        finish(task, { payload: stage ? await stageNativeComponent(input, payload.previewHash as string) : await previewNativeComponent(input) });
      } else if (payload.operation === 'appgallery.render') {
        if (Object.keys(payload).some(key => !['operation', 'projectRoot', 'run', 'input', 'format'].includes(key)) ||
          !['json', 'md', 'sarif', 'checklist', 'notes'].includes(String(payload.format))) throw Error('APPGALLERY_RENDER_ARGUMENT');
        const root = await runtime.assertProject(payload.projectRoot), run = payload.run as QualityRun;
        if (run?.taskType !== 'appgallery' || !Array.isArray(run.findings) || !Array.isArray(run.missing) ||
          (run.data as Record<string, unknown>)?.schemaVersion !== 'quallens.appgallery/1.0') throw Error('APPGALLERY_REPORT');
        const input = { ...(payload.input as AppGalleryCheckInput), projectRoot: root, signal,
          modelPolicy: 'none' as const, modelTransport: undefined };
        await verifyAppGalleryInputs(run, input);
        signal.throwIfAborted();
        const text = payload.format === 'json' ? JSON.stringify(run, null, 2) : payload.format === 'md' ? appGalleryMarkdown(run) :
          payload.format === 'sarif' ? JSON.stringify(sarif(run, []), null, 2) : payload.format === 'notes' ? appGalleryNotes(run) : appGalleryChecklist(run);
        finish(task, { payload: { text } });
      } else if (payload.operation === 'quality.scope') {
        if (Object.keys(payload).some(key => !['operation', 'projectRoot', 'product', 'mode', 'configurationFiles'].includes(key)) ||
          typeof payload.projectRoot !== 'string' ||
          payload.product !== undefined && typeof payload.product !== 'string' ||
          payload.mode !== undefined && !['product', 'project'].includes(String(payload.mode)) ||
          payload.configurationFiles !== undefined && (!payload.configurationFiles || typeof payload.configurationFiles !== 'object' ||
            Array.isArray(payload.configurationFiles) || Object.values(payload.configurationFiles as Record<string, unknown>).some(value => typeof value !== 'string')))
          throw Error('RUNTIME_ARGUMENT');
        const root = await runtime.assertProject(payload.projectRoot);
        const scope = await resolveQualityScope(root, { product: payload.product as string | undefined,
          mode: payload.mode === 'project' ? 'project' : 'product',
          configurationFiles: payload.configurationFiles as Record<string, string> | undefined, signal });
        finish(task, { payload: { scope } });
      } else {
        const configuration = await configurationRequest(process.cwd(), payload);
        finish(task, { payload: configuration });
      }
      return;
    }
    const root = await runtime.assertProject(payload.projectRoot);
    signal.throwIfAborted();
    if (request.taskType === 'agent') {
      if (!payload.provider) throw Error('MODEL_REQUIRED: 请配置本地模型或 DeepSeek');
      const snapshot = modelSnapshot(payload.provider, Number(payload.configRevision ?? 0));
      signal.throwIfAborted();
      const result = await runtime.run(request.identity!, { ...payload, userContext: undefined, projectRoot: root } as unknown as AgentInput, {
        model: createAgentModel(snapshot.config), modelSnapshot: snapshot, knowledge: new LazyKnowledgeIndex(knowledgePath), signal,
        onAccepted: identity => event(task, 'running', 'context',
          { agentEvent: { phase: 'turn-accepted', text: '输入已确认接收', identity } }),
        onDelta: (kind, text, turn) => event(task, 'running', kind === 'reasoning' ? 'reasoning' : 'model',
          { stream: { kind, text, turn } }),
        tools: { analysis: analysis.execute,
          configure: async (registry, signal) => {
            await toolchain.configure(registry, signal, payload.snapshots as TextSnapshot[] | undefined);
          },
          onApproval: approval => event(task, 'running', 'approval',
          { agentEvent: { phase: 'approval-request', text: '请核对本次操作范围', approval } }) },
        onPhase: phase => event(task, 'running', phase, {}),
        onEvent: value => event(task, 'running', value.runtimePhase,
          { progress: Math.min(0.95, value.turn / 11), agentEvent: value })
      });
      finish(task, { result });
    } else if (request.taskType === 'appgallery') {
      // IDE 只授权文本。重试载荷不能携带图片授权，本地模式也不能借记忆提取联系已保存的模型。
      const { imageConsent: _images, memoryProvider: _memory, provider, ...input } = payload;
      const useModel = input.modelPolicy === 'optional' || input.modelPolicy === 'required';
      finish(task, { result: await analysis.execute('appgallery',
        { ...input, projectRoot: root, ...(useModel ? { provider } : {}) }, signal) });
    } else {
      const config = await new ConfigStore(root).read();
      const active = config.models.find(model => model.id === config.activeModelId) ?? config.models[0];
      const memoryProvider = active?.provider;
      const result = await analysis.execute(request.taskType as AnalysisTask,
        { ...payload, projectRoot: root, ...(memoryProvider ? { memoryProvider } : {}) }, signal);
      if (request.taskType === 'scan') await finishScan(task, JSON.stringify(result), result.status);
      else finish(task, { result });
    }
  };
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
          const id = request.payload!.ticketId as string, decision = request.payload!.decision as 'approve' | 'reject';
          if (task.request.payload?.operation === 'crash.review') {
            if (!task.crashApproval) throw Error('APPROVAL_UNKNOWN');
            task.crashApproval.respond(id, decision);
          } else runtime.approve(request.identity!, id, decision);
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
    active.set(request.requestId, task);
    // A tool request is still queued until it owns its journal. Queued is the cursor's initial state.
    if (request.taskType !== 'runtime' || request.payload?.operation !== 'toolchain.execute')
      event(task, 'running', 'context', { progress: 0 });
    const transaction = dispatch(task).catch(failure => finish(task, { error: failureInfo(failure) })).finally(() => {
      transactions.delete(transaction);
      if (request.taskType === 'agent') agentReserved = false;
    });
    transactions.add(transaction);
  };
  const consume = () => {
    let newline;
    while (!closing && !blocked && (newline = pending.indexOf(10)) >= 0) {
      const line = pending.subarray(0, newline); pending = pending.subarray(newline + 1);
      if (line.length > MAX_MESSAGE_BYTES) { error('protocol', 'MESSAGE_TOO_LARGE', '消息超过上限'); continue; }
      if (line.length) {
        let decoded: string;
        try { decoded = new TextDecoder('utf-8', { fatal: true }).decode(line); }
        catch { error('protocol', 'ENCODING', '消息必须为 UTF-8'); continue; }
        handle(decoded);
      }
    }
    if (!closing && !blocked && pending.length > MAX_MESSAGE_BYTES) {
      error('protocol', 'MESSAGE_TOO_LARGE', '未终止消息超过上限'); process.stdin.destroy();
    }
  };
  process.stdin.on('data', chunk => {
    if (closing) return;
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    consume();
  });
  process.stdout.on('drain', () => {
    if (outputFailed) return;
    clearTimeout(outputTimeout);
    blocked = false; flush();
    consume();
    if (!closing && !blocked) {
      if (inputEnded) exit(true);
      else process.stdin.resume();
    }
  });
  let shutdownPromise: Promise<void> | undefined;
  const shutdown = (): Promise<void> => {
    if (shutdownPromise) return shutdownPromise;
    closing = true;
    for (const task of active.values()) task.controller.abort(Error('CANCELLED'));
    active.clear();
    shutdownPromise = (async () => {
      try { await runtime.close(); } finally { await Promise.allSettled([...transactions]); }
    })();
    return shutdownPromise;
  };
  const exit = (graceful: boolean) => {
    if (!graceful) {
      process.exitCode = 1;
      process.stdin.pause(); for (const item of output.splice(0)) item.after?.(); drained = undefined;
      setTimeout(() => process.exit(1), 1000).unref();
      void shutdown().then(() => process.exit(1), () => process.exit(1));
    } else if (!closing) {
      const timeout = setTimeout(() => process.exit(1), 5000);
      const flushed = new Promise<void>(resolve => {
        if (!writes && !output.length) resolve(); else drained = resolve;
      });
      void Promise.all([shutdown(), flushed]).then(() => { clearTimeout(timeout); process.exit(0); }, () => process.exit(1));
    }
  };
  const endInput = () => {
    inputEnded = true;
    // EOF 可能早于 drain，此时已读进来的完整行仍需交付。
    if (!blocked) exit(true);
  };
  process.stdin.on('end', endInput); process.stdin.on('close', endInput);
  process.stdout.on('error', outputFailure);
  process.on('SIGTERM', () => exit(true)); process.on('SIGINT', () => exit(true));
  send({ schemaVersion: version, requestId: 'hello', messageType: 'hello',
    payload: { coreVersion: CORE_VERSION, node: process.version, maxMessageBytes: MAX_MESSAGE_BYTES, schemaHash: contentHash(version), scanResultParts: true } });
}
function failureInfo(failure: unknown): { code: string; message: string } {
  const message = redact(String(failure)).slice(0, 2000);
  return { code: /^Error: ([A-Z][A-Z_]+)/.exec(message)?.[1] ?? 'TASK_FAILED', message };
}

function settingsObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function projectEdit(value: unknown): value is { expectedRevision: number; changes: Record<string, unknown> } {
  const fields = ['activeModelId', 'models', 'rulesLength', 'globalRules.entries', 'rules.entries',
    'tools.nodePath', 'tools.cliPath', 'selection.product', 'selection.automatic', 'selection.buildMode',
    'selection.debugKitRequest', 'memory.enabled', 'memory.text', 'memoryConfig.autoExtract',
    'memoryConfig.budget', 'memoryConfig.globalMemory', 'memoryConfig.migrationNotice'];
  return settingsObject(value) && Object.keys(value).length === 2 &&
    Number.isSafeInteger(value.expectedRevision) && settingsObject(value.changes) &&
    Object.keys(value.changes).length > 0 && Object.keys(value.changes).every(key => fields.includes(key));
}
function globalEdit(value: unknown): value is { text: string; expectedHash: string } {
  return settingsObject(value) && Object.keys(value).length === 2 && typeof value.text === 'string' &&
    typeof value.expectedHash === 'string' && /^[a-f0-9]{64}$/.test(value.expectedHash);
}

/** Separate destinations, separate acknowledgements. Never replay a committed scope to repair the other. */
async function saveSettings(payload: Record<string, unknown>, signal: AbortSignal) {
  const { project, global } = payload;
  if (Object.keys(payload).some(key => !['operation', 'project', 'global'].includes(key)) ||
    project !== undefined && !projectEdit(project) || global !== undefined && !globalEdit(global))
    throw Error('RUNTIME_ARGUMENT');

  const root = process.cwd();
  const receipt: { project: string; global: string; projectRevision?: number; globalHash?: string } = {
    project: project ? 'notAttempted' : 'unchanged', global: global ? 'notAttempted' : 'unchanged'
  };
  let snapshot: Record<string, unknown> | undefined, saveError: ReturnType<typeof failureInfo> | undefined;
  if (project) {
    try {
      const config = await new ConfigStore(root).read();
      if (config.revision !== project.expectedRevision) throw Error('CONFIG_CONFLICT');
      const candidate: Record<string, unknown> = { ...config };
      for (const [field, value] of Object.entries(project.changes)) {
        const [group, key] = field.split('.');
        if (key) (candidate[group] as Record<string, unknown>)[key] = value;
        else candidate[group] = value;
      }
      signal.throwIfAborted();
      snapshot = await configurationRequest(root, { operation: 'config.update', expectedRevision: config.revision, config: candidate });
      receipt.project = 'saved';
      receipt.projectRevision = (snapshot.config as typeof config).revision;
    } catch (error) {
      saveError = failureInfo(error);
      receipt.project = saveError.code === 'CONFIG_CONFLICT' ? 'conflict' : 'unconfirmed';
    }
  }
  if (global && !saveError) {
    try {
      if (privateContext(global.text)) throw Error('CONTEXT_PRIVATE');
      const written = await writeGlobalStyle(homeDirectory(), global.text, global.expectedHash, signal);
      receipt.global = 'saved';
      receipt.globalHash = written.hash;
    } catch (error) {
      saveError = failureInfo(error);
      receipt.global = saveError.code === 'MEMORY_STALE' ? 'conflict' : 'unconfirmed';
    }
    snapshot = undefined; // Refresh the projection after a global commit or conflict.
  }
  if (!snapshot) {
    try { snapshot = await configurationRequest(root, { operation: 'config.read' }); }
    catch (error) { saveError ??= failureInfo(error); }
  }
  return { ...snapshot, receipt, saveError };
}
