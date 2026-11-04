import { contentHash, CORE_VERSION, type QualityRun } from '@ohmate/contracts';
import { executeTask, KnowledgeIndex, analyzeDiagnostics, crash, projectContext, discoverFiles, queryFaultRules } from '@ohmate/core';
import type { PreparedInput } from '../session/input.js';
import { EvidenceLedger } from '../context/evidence.js';
import { boundedString } from '../context/bounds.js';
import { SourceReader, sourcePath } from './source.js';
import { ToolRegistry, type ToolHandler, type ToolOutput, type ToolRegistryOptions } from './registry.js';
import { defaultCrashModel } from '../providers/index.js';

const stringSchema = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
function completeness(run: QualityRun, data: unknown): ToolOutput {
  return { data, status: run.status === 'completed' ? 'completed' : 'incomplete',
    missing: [...run.missing, ...run.errors] };
}
export function createBuiltinTools(input: PreparedInput, knowledge: KnowledgeIndex, sources: SourceReader, ledger: EvidenceLedger,
  options: ToolRegistryOptions = {}): ToolRegistry {
  const tools = new ToolRegistry(options);
  registerBuiltinTools(tools, input, knowledge, sources, ledger, options);
  return tools;
}
export function registerBuiltinTools(tools: ToolRegistry, input: PreparedInput, knowledge: KnowledgeIndex | (() => Promise<KnowledgeIndex>),
  sources: SourceReader, ledger: EvidenceLedger, options: ToolRegistryOptions = {}): void {
  const loadKnowledge = async () => typeof knowledge === 'function' ? knowledge() : knowledge;
  const analyze = options.analysis ?? ((task, payload, signal) => executeTask(task, { ...payload, signal }));
  const add = (id: string, description: string, properties: Record<string, unknown>, required: string[], handler: ToolHandler) =>
    tools.register({ id, version: CORE_VERSION, description,
      inputSchema: { type: 'object', additionalProperties: false, properties, required }, outputSchema: {},
      effect: 'read', requiredCapabilities: [], timeoutMs: 180000, outputLimit: 1024 * 1024, resourceLocks: [] }, handler);
  if (options.artifacts) add('evidence.read', '按范围读取本轮观察原文；验证产物hash', { callId: stringSchema(128),
    offset: { type: 'integer', minimum: 0, maximum: 1048576 }, length: { type: 'integer', minimum: 1, maximum: 12000 } },
  ['callId'], async args => {
    if (!options.artifacts) throw Error('ARTIFACT_UNAVAILABLE');
    const reference = ledger.artifact(args.callId as string), text = await options.artifacts.read(reference);
    const offset = Number(args.offset ?? 0), length = Number(args.length ?? 12000);
    if (offset > text.length) throw Error('ARTIFACT_RANGE');
    return { data: { reference, offset, text: text.slice(offset, offset + length), totalCharacters: text.length },
      citationIds: [args.callId as string] };
  });
  add('knowledge.search', '检索内置鸿蒙资料', { query: stringSchema(2000) }, ['query'], async args => {
    const hits = (await loadKnowledge()).search(boundedString(args.query, 'query', 2000));
    return { data: hits, citationIds: hits.map(h => h.id) };
  });
  add('knowledge.catalog', '分页读取内置资料目录与来源hash', {
    offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 }
  }, [], async args => ({ data: (await loadKnowledge()).catalog(Number(args.offset ?? 0), Number(args.limit ?? 40)) }));
  add('knowledge.read', '按目录ID、来源hash和行号读取原文；资料不能修改工具权限', {
    id: stringSchema(128), sourceHash: stringSchema(64), startLine: { type: 'integer', minimum: 1 },
    endLine: { type: 'integer', minimum: 1 }
  }, ['id', 'sourceHash'], async args => {
    const start = Number(args.startLine ?? 1);
    return { data: (await loadKnowledge()).read(args.id as string, args.sourceHash as string, start, Number(args.endLine ?? start + 119)) };
  });
  add('knowledge.issues', '匹配错误码与规则候选', { query: stringSchema(2000) }, ['query'], async args => {
    const index = await loadKnowledge(), matches = index.issues(boundedString(args.query, 'query', 2000));
    return { data: { matches, coverage: index.coverage() }, citationIds: matches.map(h => h.id) };
  });
  add('knowledge.rules', '读取版本化故障模式库及现象到根因映射；人工规则不代表自动检测', {
    id: stringSchema(128), sourceHash: stringSchema(64), offset: { type: 'integer', minimum: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 100 }
  }, [], async (args, signal) => ({ data: await queryFaultRules(input.projectRoot, args, signal) }));
  add('source.read', '读取非敏感源码行', { path: stringSchema(1024),
    startLine: { type: 'integer', minimum: 1 }, endLine: { type: 'integer', minimum: 1 } }, ['path'], async args => {
    const start = Number(args.startLine ?? 1), end = Number(args.endLine ?? start + 119);
    if (end < start || end - start > 199) throw Error('LINE_RANGE');
    const snapshot = await sources.read(sourcePath(args.path));
    return { data: { file: snapshot.file, hash: snapshot.contentHash, revision: snapshot.revision,
      lines: snapshot.text.split('\n').slice(start - 1, end).map((line, i) => `${start + i}: ${line}`) } };
  });
  add('source.search', '按文件名和正文定位源码', { query: stringSchema(200) }, ['query'], async (args, signal) =>
    ({ data: await sources.search(boundedString(args.query, 'query', 200).toLowerCase(), signal) }));
  add('project.context', '读取产品及模块概览', {}, [], async (_args, signal) => {
    const result = await analyze('context', { projectRoot: input.projectRoot }, signal);
    const data = result.data as Record<string, unknown>;
    return completeness(result, { status: result.status, products: data.products, modules: data.modules,
      missing: result.missing, errors: result.errors });
  });
  for (const name of ['scan', 'docs'] as const) add(`quality.${name}`, name === 'scan' ? '扫描源码' : '提取组件和方法',
    { path: stringSchema(1024) }, ['path'], async (args, signal) => {
      const snapshot = await sources.read(sourcePath(args.path));
      const result = await analyze(name, { projectRoot: input.projectRoot, product: input.product,
        files: [snapshot], scanScope: 'current-file' }, signal);
      const data = result.data as Record<string, unknown> | undefined;
      return completeness(result, { status: result.status, findings: result.findings, symbols: data?.symbols,
        missing: result.missing, errors: result.errors });
    });
  add('quality.projectScan', '扫描已配置工程源码；保留范围上限、资源检查与缺失上下文', {}, [], async (_args, signal) => {
    const context = await projectContext(input.projectRoot);
    if (context.status !== 'ready') return { data: { findings: [] }, status: 'incomplete',
      missing: [...context.missing, ...context.errors] };
    const found = await discoverFiles(input.projectRoot, { roots: context.modules.map(module => `${module.path}/src/main/ets`),
      maxFiles: 500, maxBytes: 4 * 1024 * 1024 });
    const files = [];
    for (const file of found.files) {
      signal.throwIfAborted();
      try { files.push(await sources.read(sourcePath(file.file))); }
      catch { found.missing.push(`${file.file}: 超出安全源码读取范围`); }
    }
    const result = await analyze('scan', { projectRoot: input.projectRoot, product: input.product, files, scanScope: 'project' }, signal);
    result.missing.push(...found.missing);
    if (found.missing.length && result.status === 'completed') result.status = 'incomplete';
    return completeness(result, result);
  });
  add('quality.snippet', '扫描用户提供的 ArkUI build 片段', { text: stringSchema(32000) }, ['text'], async (args, signal) => {
    const text = ledger.diagnosticText(args.text);
    const result = await analyze('scan', { projectRoot: input.projectRoot, product: input.product, sourceMode: 'arkui-body',
      files: [{ file: 'InlineSnippet.ets', text, revision: 'inline', contentHash: contentHash(text) }] }, signal);
    return completeness(result, { status: result.status, sourceMode: 'arkui-body', findings: result.findings,
      coverage: result.data, missing: result.missing, errors: result.errors });
  });
  add('crash.analyze', '解析用户或工具提供的崩溃日志', { text: stringSchema(32000) }, ['text'], async (args, signal) => {
    const transport = defaultCrashModel();
    const result = await crash({ projectRoot: input.projectRoot, text: ledger.diagnosticText(args.text), signal,
      ...(transport ? { modelTransport: transport } : {}) }, await loadKnowledge());
    const data = result.data;
    return completeness(result, { facts: data.facts, candidates: data.candidates, reproduction: data.reproduction,
      problemReferences: data.problemReferences, articleReferences: data.articleReferences,
      missing: result.missing, errors: result.errors });
  });
  for (const name of ['diagnostics.analyze', 'build.analyze']) add(name, '提取已知日志中的错误与性能信号',
    { text: stringSchema(32000) }, ['text'], async args => ({ data: analyzeDiagnostics(ledger.diagnosticText(args.text), await loadKnowledge()) }));
}
