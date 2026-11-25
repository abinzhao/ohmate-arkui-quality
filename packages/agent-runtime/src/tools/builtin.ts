import path from 'node:path';
import { contentHash, CORE_VERSION, type QualityRun } from '@quallens/contracts';
import { executeTask, finalizeTask, projectTaskReport, KnowledgeIndex, type KnowledgeAccess, SKILL_CATALOG, analyzeDiagnostics, crash, projectContext, discoverFiles,
  resolveQualityScope, queryFaultRules, queryAppGalleryRules, uiDesign, mergeScanRuns,
  trendReport, type AppGalleryData, type UiDesignDocumentSpec, type UiDesignSpec } from '@quallens/core';
import { redactValue } from '../providers/decision.js';
import type { PreparedInput } from '../session/input.js';
import { EvidenceLedger } from '../context/evidence.js';
import { boundedString } from '../context/bounds.js';
import { SourceReader, sourcePath } from './source.js';
import { ToolRegistry, type ToolHandler, type ToolOutput, type ToolRegistryOptions } from './registry.js';
import { resolveCrashModel } from '../providers/index.js';
import { runDiagnosis } from '../diagnosis.js';

const stringSchema = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
const uiActionSchema = { type: 'object', additionalProperties: false, required: ['label'], properties: {
  label: { type: 'string', minLength: 1, maxLength: 80 },
  kind: { enum: ['primary', 'secondary', 'quiet'] },
  icon: { enum: ['plus', 'filter', 'search', 'more', 'arrow', 'bell', 'check'] }
} };
const uiItemSchema = { type: 'object', additionalProperties: false, required: ['title'], properties: {
  title: { type: 'string', minLength: 1, maxLength: 160 }, description: { type: 'string', maxLength: 500 },
  value: { type: 'string', maxLength: 80 }, status: { type: 'string', maxLength: 80 },
  meta: { type: 'string', maxLength: 160 }, badge: { type: 'string', maxLength: 80 }
} };
const uiSectionSchema = { type: 'object', additionalProperties: false, required: ['type'], properties: {
  type: { enum: ['metrics', 'cards', 'list', 'timeline', 'form', 'notice', 'empty'] },
  title: { type: 'string', maxLength: 120 }, description: { type: 'string', maxLength: 500 },
  items: { type: 'array', maxItems: 6, items: uiItemSchema },
  actions: { type: 'array', maxItems: 4, items: uiActionSchema }
} };
const uiSpecSchema = { type: 'object', additionalProperties: false, required: ['title', 'pageType', 'sections'], properties: {
  title: { type: 'string', minLength: 1, maxLength: 120 }, subtitle: { type: 'string', maxLength: 500 },
  eyebrow: { type: 'string', maxLength: 80 },
  pageType: { enum: ['home', 'list', 'detail', 'form', 'dashboard', 'settings', 'onboarding'] },
  hero: { type: 'object', additionalProperties: false, required: ['title'], properties: {
    title: { type: 'string', minLength: 1, maxLength: 120 }, description: { type: 'string', maxLength: 500 },
    eyebrow: { type: 'string', maxLength: 80 }, badge: { type: 'string', maxLength: 80 },
    actions: { type: 'array', maxItems: 3, items: uiActionSchema }
  } },
  sections: { type: 'array', minItems: 1, maxItems: 4, items: uiSectionSchema },
  primaryAction: uiActionSchema, secondaryAction: uiActionSchema,
  assumptions: { type: 'array', maxItems: 4, items: { type: 'string', maxLength: 300 } },
  modal: { type: 'object', additionalProperties: false, required: ['title'], properties: {
    title: { type: 'string', minLength: 1, maxLength: 120 }, description: { type: 'string', maxLength: 500 },
    fields: { type: 'array', maxItems: 8, items: { type: 'object', additionalProperties: false, required: ['label'], properties: {
      label: { type: 'string', minLength: 1, maxLength: 80 }, placeholder: { type: 'string', maxLength: 160 },
      value: { type: 'string', maxLength: 160 }
    } } },
    actions: { type: 'array', maxItems: 4, items: uiActionSchema }
  } }
} };
const uiPageSchema = { ...uiSpecSchema, required: ['title', 'sections'], properties: {
  ...uiSpecSchema.properties,
  id: { type: 'string', minLength: 1, maxLength: 80, pattern: '^[A-Za-z0-9_-]+$' },
  primaryTask: { type: 'string', maxLength: 300 },
  states: { type: 'array', maxItems: 12, items: { type: 'string', maxLength: 80 } },
  componentHints: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 80 } }
} };
const uiDocumentSchema = { type: 'object', additionalProperties: false, required: ['title', 'pages'], properties: {
  title: { type: 'string', minLength: 1, maxLength: 120 }, summary: { type: 'string', maxLength: 500 },
  targetUsers: { type: 'string', maxLength: 300 },
  coreTasks: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 160 } },
  constraints: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 300 } },
  assumptions: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 300 } },
  pages: { type: 'array', minItems: 1, maxItems: 6, items: uiPageSchema },
  flow: { type: 'array', maxItems: 12, items: { type: 'object', additionalProperties: false, required: ['from', 'to', 'trigger'], properties: {
    from: { type: 'string', minLength: 1, maxLength: 80 }, to: { type: 'string', minLength: 1, maxLength: 80 },
    trigger: { type: 'string', minLength: 1, maxLength: 160 }
  } } }
} };
function completeness(run: QualityRun, data: unknown): ToolOutput {
  return { data, status: run.status === 'completed' ? 'completed' : 'incomplete',
    missing: [...run.missing, ...run.errors] };
}
export function createBuiltinTools(input: PreparedInput, knowledge: KnowledgeAccess, sources: SourceReader, ledger: EvidenceLedger,
  options: ToolRegistryOptions = {}): ToolRegistry {
  const tools = new ToolRegistry(options);
  registerBuiltinTools(tools, input, knowledge, sources, ledger, options);
  return tools;
}
export function registerBuiltinTools(tools: ToolRegistry, input: PreparedInput, knowledge: KnowledgeAccess | (() => Promise<KnowledgeIndex>),
  sources: SourceReader, ledger: EvidenceLedger, options: ToolRegistryOptions = {}): void {
  const loadKnowledge = async () => typeof knowledge === 'function' ? knowledge() : knowledge;
  const analyze = options.analysis ?? ((task, payload, signal) => executeTask(task, { ...payload, signal }));
  const add = (id: string, description: string, properties: Record<string, unknown>, required: string[], handler: ToolHandler,
    timeoutMs = 180000) =>
    tools.register({ id, version: CORE_VERSION, description,
      inputSchema: { type: 'object', additionalProperties: false, properties, required }, outputSchema: {},
      effect: 'read', requiredCapabilities: [], timeoutMs, outputLimit: 1024 * 1024, resourceLocks: [] }, handler);
  if (input.design) {
    // 设计模式只暴露一个结构化工具，避免模型读取工程上下文或把 HTML/CSS 塞进工具参数。
    let designParent = input.design.parentDesignId;
    add('ui-design.generate', '使用项目内置的 HarmonyOS 设计系统生成结构化 UI 文档：支持多设备、单页或整套页面、每页状态与组件映射；只返回结构化字段，禁止返回 HTML/CSS/JS/SVG，禁止引用外部 skill 文件。信息不足时先提问；用户已描述应用时自行规划页面。', {
      spec: uiSpecSchema,
      document: uiDocumentSchema,
      parentDesignId: { type: 'string', minLength: 8, maxLength: 128, pattern: '^[A-Za-z0-9-]+$' }
    }, [], async (args, signal) => {
      if (!input.design) throw Error('DESIGN_MODE');
      if (!args.spec && !args.document) throw Error('UI_DESIGN_SPEC');
      const result = await uiDesign({ projectRoot: input.projectRoot, spec: args.spec as unknown as UiDesignSpec,
        document: args.document as unknown as UiDesignDocumentSpec, options: input.design.options,
        parentDesignId: typeof args.parentDesignId === 'string' ? args.parentDesignId : designParent, signal });
      designParent = result.designId;
      const artifact = (suffix: string) => result.artifacts.find(item => item.path.endsWith(suffix));
      const reference = (item: typeof result.artifacts[number] | undefined) => item ? { id: item.id, path: item.path,
        contentHash: item.contentHash, bytes: item.bytes, mediaType: item.contentType } : undefined;
      const htmlArtifact = reference(artifact('/ui-design.html'));
      const docArtifact = reference(artifact('/ui-design-doc.html'));
      const markdownArtifact = reference(artifact('/ui-design.md'));
      return { data: { designId: result.designId, version: result.version,
        ...(result.parentDesignId ? { parentDesignId: result.parentDesignId } : {}), title: result.title, summary: result.summary,
        options: result.options, assumptions: result.assumptions, spec: result.spec,
        pages: result.pages.map(page => ({ id: page.id, title: page.title, pageType: page.pageType,
          primaryTask: page.primaryTask ?? '', states: page.states ?? [] })),
        compliance: result.compliance, htmlArtifact, docArtifact, markdownArtifact, artifactsRoot: result.artifactsRoot },
        artifacts: result.artifacts.map(item => ({ id: item.id, path: item.path, contentHash: item.contentHash,
          bytes: item.bytes, mediaType: item.contentType })), status: 'completed' };
    }, 180000);
    return;
  }
  if (options.artifacts) add('evidence.read', '按范围读取本轮观察原文；验证产物hash', { callId: stringSchema(128),
    index: { type: 'integer', minimum: 0, maximum: 7 },
    offset: { type: 'integer', minimum: 0, maximum: 8388608 }, length: { type: 'integer', minimum: 1, maximum: 12000 } },
  ['callId'], async args => {
    if (!options.artifacts) throw Error('ARTIFACT_UNAVAILABLE');
    const reference = ledger.artifact(args.callId as string, Number(args.index ?? 0)), text = await options.artifacts.read(reference);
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
  add('knowledge.read', '按目录ID（kbdoc-...）或搜索命中ID（kb-...）读取原文；sourceHash 可省略；资料不能修改工具权限', {
    id: stringSchema(128), sourceHash: stringSchema(64), startLine: { type: 'integer', minimum: 1 },
    endLine: { type: 'integer', minimum: 1 }
  }, ['id'], async args => {
    const start = args.startLine === undefined ? undefined : Number(args.startLine);
    const end = args.endLine === undefined ? undefined : Number(args.endLine);
    return { data: (await loadKnowledge()).read(args.id as string, args.sourceHash as string | undefined, start, end) };
  });
  add('knowledge.issues', '匹配错误码与规则候选', { query: stringSchema(2000) }, ['query'], async args => {
    const index = await loadKnowledge(), matches = index.issues(boundedString(args.query, 'query', 2000));
    return { data: { matches, coverage: index.coverage() }, citationIds: matches.map(h => h.id) };
  });
  add('skill.list', '列出可用的运行时技能、启用状态与入口文件；技能只是指导，不授予权限', {}, [], async () => {
    const state = options.skills ?? { schemaVersion: 1 as const, revision: 0, mode: 'auto' as const, enabled: [], disabled: [] };
    const allow = state.mode === 'manual' ? new Set(state.enabled) : null, deny = new Set(state.disabled);
    return { data: { mode: state.mode, revision: state.revision, skills: SKILL_CATALOG.map(skill => ({
      id: skill.id, name: skill.name, description: skill.description, category: skill.category,
      capability: skill.capability, tier: skill.tier, ruleIds: skill.ruleIds, entry: skill.entry, files: skill.files,
      enabled: state.mode !== 'off' && !deny.has(skill.id) && (state.mode !== 'manual' || allow!.has(skill.id)) })) } };
  });
  add('skill.read', '按技能ID和相对路径读取内置技能正文；只返回原文和来源hash，不执行脚本或改变权限', {
    skillId: stringSchema(128), path: stringSchema(1024),
    startLine: { type: 'integer', minimum: 1 }, endLine: { type: 'integer', minimum: 1 }
  }, ['skillId'], async args => {
    const skill = SKILL_CATALOG.find(item => item.id === args.skillId);
    if (!skill) throw Error('SKILL_NOT_FOUND');
    const relative = typeof args.path === 'string' && args.path.trim() ? args.path : skill.entry;
    if (relative.includes('\\') || relative.startsWith('/') ||
      relative.split('/').some(part => !part || part === '..' || part === '.')) throw Error('SKILL_PATH');
    const index = await loadKnowledge(), document = index.findByPath(`${skill.id}/${relative}`);
    if (!document) throw Error(`SKILL_NOT_FOUND: 内置知识库缺少该文件；可用：${skill.files.join(', ')}`);
    const start = Number(args.startLine ?? 1), end = Number(args.endLine ?? start + 119);
    const data = index.read(document.id, document.sourceHash, start, end);
    const citationId = `skill-${skill.id}-${document.sourceHash.slice(0, 8)}`;
    return { data: { skillId: skill.id, path: relative, citationId, ...data }, citationIds: [citationId] };
  });
  add('knowledge.rules', '读取版本化故障模式库及现象到根因映射；人工规则不代表自动检测', {
    id: stringSchema(128), sourceHash: stringSchema(64), offset: { type: 'integer', minimum: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 100 }
  }, [], async (args, signal) => ({ data: await queryFaultRules(input.projectRoot, args, signal) }));
  add('appgallery.rules', '读取上架审核规则、子检查和官方来源；人工项不代表自动检测', {
    id: stringSchema(64), offset: { type: 'integer', minimum: 0, maximum: 10000 },
    limit: { type: 'integer', minimum: 1, maximum: 100 }
  }, [], args => ({ data: queryAppGalleryRules(args) }));
  add('appgallery.check', '检查上架高频驳回风险与待人工清单；默认仅本地分析，completed不代表审核通过', {
    metadata: stringSchema(1024), privacyPolicy: stringSchema(1024), portfolio: stringSchema(1024),
    screenshots: { type: 'array', maxItems: 20, items: stringSchema(1024) }, artifact: stringSchema(1024),
    includeDevelopmentModules: { type: 'boolean' }
  }, [], async (args, signal) => {
    const trusted = options.appgallery ?? { modelPolicy: 'none' as const };
    const run = await analyze('appgallery', { ...args, projectRoot: input.projectRoot, product: input.product, ...trusted }, signal);
    const data = run.data as AppGalleryData;
    if (!options.artifacts) throw Error('ARTIFACT_REQUIRED: 完整审核报告需要受管产物存储');
    const reference = await options.artifacts.put(JSON.stringify(redactValue(run)), 8 * 1024 * 1024);
    const artifacts = [reference];
    if (Buffer.byteLength(JSON.stringify(run)) < 768 * 1024) {
      return { ...completeness(run, { ...run, data: { ...data, reportArtifact: reference } }), artifacts };
    }
    // 保留完整产物，摘要自身明确为 incomplete；不冒充全量 TaskSpec 或全量报告。
    const originalTotals = { findings: run.findings.length, evidence: run.evidence.length, scope: run.scope.length,
      missing: run.missing.length };
    const findings = run.findings.slice(0, 20);
    const refs = new Set(findings.flatMap(f => f.evidence));
    const compact: QualityRun = { ...run, status: 'incomplete', spec: undefined, specHash: undefined, report: undefined,
      scope: run.scope.slice(0, 40), findings,
      evidence: run.evidence.filter(e => refs.has(e.id)), missing: [
        '审核工具观察已截断；完整报告由 reportArtifact 保存，导出与门禁必须读取完整产物', ...run.missing.slice(0, 10)],
      data: { schemaVersion: 'quallens.appgallery/1.0', reportArtifact: reference, originalTotals,
        summary: data.summary, dimensions: data.dimensions.map(d => ({
          id: d.id, title: d.title, status: d.status, risk: d.risk, metrics: d.metrics,
          findingIds: findings.filter(f => (d.findingIds as string[]).includes(f.id)).map(f => f.id),
          missing: d.missing.slice(0, 3), checkedInputs: [] })), ai: { status: data.ai.status } } };
    compact.report = projectTaskReport(compact);
    return { ...completeness(compact, compact), artifacts, truncated: true };
  });
  add('design.review', '按 H7 设计基线审阅当前工程的主题、对比度、排版、热区、无障碍、本地化、响应式、安全区、弹窗、列表和状态风险；同类问题聚合，给出整改与复检建议；不生成设计稿', {
    product: stringSchema(200), pages: { type: 'array', maxItems: 64, items: stringSchema(1024) },
    devices: { type: 'array', maxItems: 6, items: { enum: ['phone', 'foldable', 'tablet', 'pc', 'wearable', 'tv'] } }
  }, [], async (args, signal) => {
    const run = await analyze('design-review', { ...args, projectRoot: input.projectRoot, product: input.product ?? args.product }, signal);
    return completeness(run, run);
  });
  add('assets.generate', '按设备生成宣传海报（SVG/HTML/PNG 与 manifest）；每设备 3–10 页。没有截图时先调用 device.capture，把返回的工程内图片路径作为 shots；不把预览当作商店审核通过', {
    shots: { type: 'array', maxItems: 20, items: stringSchema(1024) },
    darkShots: { type: 'array', maxItems: 20, items: stringSchema(1024) },
    title: { type: 'string', maxLength: 400 }, subtitle: { type: 'string', maxLength: 1200 }, cta: { type: 'string', maxLength: 200 },
    annotations: { type: 'array', maxItems: 10, items: stringSchema(160) },
    theme: { enum: ['light', 'dark', 'both'] }, devices: { type: 'array', maxItems: 3, items: { enum: ['phone', 'tablet', 'pc'] } },
    locale: { enum: ['zh-CN', 'en'] }, fontScale: { type: 'number', minimum: 0.8, maximum: 2 },
    brand: { type: 'object', additionalProperties: false,
      properties: { accent: stringSchema(9), surface: stringSchema(9), text: stringSchema(9), fontFamily: stringSchema(200),
        logo: stringSchema(1024), logoLight: stringSchema(1024), logoDark: stringSchema(1024) } }
  }, [], async (args, signal) => {
    const run = await analyze('assets', { ...args, projectRoot: input.projectRoot }, signal);
    return completeness(run, run);
  }, 240000);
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
    { path: stringSchema(1024), ...(name === 'scan' ? { fullReport: { type: 'boolean' as const } } : {}) }, ['path'], async (args, signal) => {
      const snapshot = await sources.read(sourcePath(args.path));
      const result = await analyze(name, { projectRoot: input.projectRoot, product: input.product,
        files: [snapshot], scanScope: 'current-file' }, signal);
      if (name === 'scan' && args.fullReport === true) return completeness(result, result);
      const data = result.data as Record<string, unknown> | undefined;
      return completeness(result, { status: result.status, runId: result.runId, contentHash: snapshot.contentHash,
        findings: result.findings, symbols: data?.symbols,
        missing: result.missing, errors: result.errors });
    });
  add('quality.projectScan', '扫描已配置工程源码；保留范围上限、资源检查与缺失上下文。cache=true 复用未变文件，batch=N 分批补扫大工程并合并计数与缺口', {
    cache: { type: 'boolean' },
    batch: { type: 'integer', minimum: 1, maximum: 5000 }
  }, [], async (args, signal) => {
    const context = await projectContext(input.projectRoot);
    if (context.status !== 'ready') return { data: { findings: [] }, status: 'incomplete',
      missing: [...context.missing, ...context.errors] };
    const scope = await resolveQualityScope(input.projectRoot, { context, product: input.product, mode: 'product', signal });
    const cacheDirectory = args.cache === true ? path.join(input.projectRoot, '.quallens', 'scan-cache') : undefined;
    const batchSize = typeof args.batch === 'number' ? args.batch : undefined;
    const scanBatch = async (files: Awaited<ReturnType<typeof sources.read>>[], missing: string[]) => {
      const run = await analyze('scan', { projectRoot: input.projectRoot, product: input.product, files, scanScope: 'project',
        moduleScope: scope, selectedModules: scope.selectedModules.map(module => module.path),
        ...(cacheDirectory ? { cacheDirectory } : {}) }, signal);
      run.missing.push(...missing.filter(message => !message.includes('扫描范围达到')));
      return run;
    };
    const readBatch = async (maxFiles: number, startAfter?: string | null) => {
      const found = await discoverFiles(input.projectRoot, { roots: scope.sourceRoots,
        maxFiles, maxBytes: 32 * 1024 * 1024, ...(startAfter ? { startAfter } : {}) });
      const files: Awaited<ReturnType<typeof sources.read>>[] = [];
      for (const file of found.files) {
        signal.throwIfAborted();
        try { files.push(await sources.read(sourcePath(file.file))); }
        catch { found.missing.push(`${file.file}: 超出安全源码读取范围`); }
      }
      return { found, files };
    };
    let result: QualityRun;
    if (batchSize) {
      // Supplementary scan: resume from a stable path cursor until the project is
      // exhausted, then merge counts, findings and any remaining gap.
      const runs: QualityRun[] = [], gaps: string[] = [];
      const maxBatches = 50;
      let cursor: string | null = null, filesSeen = 0, bytesSeen = 0, pending = false;
      for (let index = 0; index < maxBatches; index += 1) {
        const { found, files } = await readBatch(batchSize, cursor);
        if (!files.length) {
          gaps.push(`补扫在第 ${index + 1} 批停止：没有可读取的源码${found.missing.length ? `（${found.missing[0]}）` : ''}`);
          pending = found.truncated; break;
        }
        runs.push(await scanBatch(files, found.missing));
        filesSeen += files.length; bytesSeen += found.bytes;
        if (!found.truncated) { pending = false; break; }
        if (!found.next || found.next === cursor) {
          gaps.push('补扫无法推进：文件游标没有前进'); pending = true; break;
        }
        cursor = found.next; pending = true;
        if (index === maxBatches - 1) gaps.push(`补扫达到 ${maxBatches} 批上限，未覆盖全部文件；从 ${cursor} 之后继续`);
      }
      if (!runs.length) return { data: { findings: [], batches: [] }, status: 'incomplete',
        missing: ['SCOPE: 没有可读取的源码文件', ...gaps] };
      result = runs.length > 1 ? mergeScanRuns(runs, { batchCount: runs.length, files: filesSeen, bytes: bytesSeen,
        truncated: pending, next: cursor, gaps }) : runs[0];
      if (runs.length === 1) {
        const data = result.data as { batches?: unknown[] } | undefined;
        if (data) data.batches = [{ index: 0, files: result.scope.length, findings: result.findings.length,
          evidence: result.evidence.length, status: result.status, inputHash: result.inputHash, timings: {}, incremental: null }];
      }
    } else {
      const { found, files } = await readBatch(5000);
      result = await scanBatch(files, found.missing);
      if (found.missing.length && result.status === 'completed') result.status = 'incomplete';
    }
    if (scope.productRequired) result.missing.push('SCOPE: 多产品工程未选择 product，未证明当前产品范围');
    if (!scope.selectedModules.length) result.missing.push('SCOPE: 没有可扫描的 entry/HAR 模块');
    for (const item of scope.unresolvedDependencies)
      result.missing.push(`SCOPE: ${item.from} 的 ${item.name}=${item.spec} 无法解析（${item.reason}）`);
    if ((scope.productRequired || !scope.selectedModules.length || scope.unresolvedDependencies.length) && result.status === 'completed')
      result.status = 'incomplete';
    // 大型工程可能产生数千条发现；工具输出必须保持有界，不能因 TOOL_OUTPUT_LIMIT 整体失败。
    // 截断后保留总数与前 50 条，剩余项可通过 CI 报告或按文件扫描获取。
    const maxFindings = 50, maxScope = 500;
    if (result.findings.length > maxFindings) {
      const total = result.findings.length;
      result.findings = result.findings.slice(0, maxFindings);
      if (result.report) result.report.findings = result.report.findings.slice(0, maxFindings);
      result.missing.push(`发现 ${total} 项，超过工具输出上限；已保留前 ${maxFindings} 项，其余请使用按文件扫描或 CI 报告`);
      result.status = 'incomplete';
    }
    if (result.scope.length > maxScope) {
      const total = result.scope.length;
      result.scope = result.scope.slice(0, maxScope);
      result.missing.push(`扫描范围 ${total} 个文件，超过单次输出上限；已保留前 ${maxScope} 个路径`);
      result.status = 'incomplete';
    }
    // 工具输出只保留一次 QualityRun 投影，避免 data 与顶层重复导致大型工程超过 1MiB。
    // report 先于 scope 截断生成，coverageSummary 才能保留真实总数；其余字段保持有界。
    const report = result.report ?? projectTaskReport(result);
    const scanData = result.data as Record<string, unknown> | undefined;
    const compact = {
      schemaVersion: result.schemaVersion, runId: result.runId, taskType: result.taskType, producer: result.producer,
      projectId: result.projectId, scope: result.scope, inputHash: result.inputHash, environment: result.environment,
      status: result.status, startedAt: result.startedAt, finishedAt: result.finishedAt,
      findings: result.findings, evidence: result.evidence.slice(0, 20),
      missing: result.missing.slice(0, 20), errors: result.errors,
      data: { moduleScope: scope, scanScope: scanData?.scanScope ?? 'project', ...(scanData?.excluded ? { excluded: scanData.excluded } : {}),
        ...(scanData?.incremental ? { incremental: scanData.incremental } : {}),
        ...(scanData?.batches ? { batches: scanData.batches } : {}) },
      ...(result.specHash ? { specHash: result.specHash } : {}),
      report: { ...report, findings: result.findings,
        coverage: report.coverage.map(item => ({ ...item, checkedFiles: [] })),
        evidence: report.evidence.slice(0, 20), gaps: report.gaps.slice(0, 20) },
    };
    return completeness(result, compact);
  });
  add('quality.trend', '聚合 .quallens/runs 中已归档的终态报告，输出跨次规则趋势、新增/消失与复发计数；只读，不证明真实修复', {
    limit: { type: 'integer', minimum: 1, maximum: 100 }
  }, [], async args => {
    const report = await trendReport(input.projectRoot, typeof args.limit === 'number' ? args.limit : 20);
    return { data: report, status: report.runs ? 'completed' : 'incomplete', missing: report.missing };
  });
  add('quality.snippet', '扫描用户提供的 ArkUI build 片段', { text: stringSchema(32000) }, ['text'], async (args, signal) => {
    const text = ledger.diagnosticText(args.text);
    const result = await analyze('scan', { projectRoot: input.projectRoot, product: input.product, sourceMode: 'arkui-body',
      files: [{ file: 'InlineSnippet.ets', text, revision: 'inline', contentHash: contentHash(text) }] }, signal);
    return completeness(result, { status: result.status, sourceMode: 'arkui-body', findings: result.findings,
      coverage: result.data, missing: result.missing, errors: result.errors });
  });
  const crashInputLimit = options.allowLargeCrashInputs ? 2 * 1024 * 1024 : 32000;
  add('crash.analyze', '解析用户或工具提供的崩溃日志；modelPolicy=none 时不读取任何模型凭据', {
    text: stringSchema(crashInputLimit), modelPolicy: { enum: ['none'] }
  }, ['text'], async (args, signal) => {
    const policy = options.modelPolicy === 'none' || args.modelPolicy === 'none' ? 'none' : undefined;
    const transport = resolveCrashModel(policy);
    const result = finalizeTask(await crash({ projectRoot: input.projectRoot, text: ledger.diagnosticText(args.text, crashInputLimit), signal,
      ...(transport ? { modelTransport: transport } : {}) }, await loadKnowledge()),
      { projectRoot: input.projectRoot, text: args.text, modelPolicy: policy ?? 'default' });
    const data = result.data;
    // 保留 facts/candidates 兼容字段，同时返回完整 QualityRun 与统一 report。
    return completeness(result, { ...result, facts: data.facts, candidates: data.candidates,
      reproduction: data.reproduction, modelPolicy: policy ?? 'default',
      problemReferences: data.problemReferences, articleReferences: data.articleReferences,
      missing: result.missing, errors: result.errors });
  });
  add('diagnosis.run', '无模型统一诊断：工程静态扫描、资源生命周期、依赖质量与显式崩溃日志；返回覆盖、结论与缺口', {
    product: stringSchema(200),
    changedFiles: { type: 'array', maxItems: 5000, items: stringSchema(1024) },
    crashText: { type: 'string', minLength: 1, maxLength: 2097152 },
    artifact: { type: 'object', additionalProperties: false, required: ['operation', 'input'],
      properties: { operation: { enum: ['heap', 'trace', 'freeze', 'fd'] }, input: stringSchema(4096), baseline: stringSchema(4096) } },
    limits: { type: 'object', additionalProperties: false,
      properties: { maxFindings: { type: 'integer', minimum: 1, maximum: 5000 },
        maxEvidence: { type: 'integer', minimum: 1, maximum: 5000 },
        maxEvidenceChars: { type: 'integer', minimum: 1, maximum: 16000 } } }
  }, [], async (args, signal) => {
    const report = await runDiagnosis(analyze, {
      projectRoot: input.projectRoot,
      product: typeof args.product === 'string' ? args.product : input.product,
      ...(Array.isArray(args.changedFiles) ? { changedFiles: args.changedFiles as string[] } : {}),
      ...(typeof args.crashText === 'string' ? { crashText: args.crashText } : {}),
      ...(args.artifact && typeof args.artifact === 'object' ?
        { artifact: args.artifact as { operation: 'heap' | 'trace' | 'freeze' | 'fd'; input: string; baseline?: string } } : {}),
      ...(args.limits && typeof args.limits === 'object' ? { limits: args.limits as { maxFindings?: number; maxEvidence?: number; maxEvidenceChars?: number } } : {}),
      signal
    });
    return { data: report, status: report.status === 'completed' ? 'completed' :
      report.status === 'cancelled' ? 'cancelled' : report.status === 'failed' ? 'failed' : 'incomplete',
      missing: report.missing };
  }, 600000);
  for (const name of ['diagnostics.analyze', 'build.analyze']) add(name, '提取已知日志中的错误与性能信号',
    { text: stringSchema(32000) }, ['text'], async args => ({ data: analyzeDiagnostics(ledger.diagnosticText(args.text), await loadKnowledge()) }));
}
