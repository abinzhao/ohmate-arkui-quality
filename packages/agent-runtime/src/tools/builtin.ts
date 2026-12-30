import path from 'node:path';
import { contentHash, CORE_VERSION, type QualityRun, type ToolDescriptor } from '@quallens/contracts';
import { executeTask, finalizeTask, projectTaskReport, KnowledgeIndex, type KnowledgeAccess, SKILL_CATALOG, SKILL_PROVENANCE, analyzeDiagnostics, crash,
  queryFaultRules, queryAppGalleryRules, uiDesign,
  trendReport, type AppGalleryData, type UiDesignDocumentSpec, type UiDesignSpec } from '@quallens/core';
import { redactValue } from '../providers/decision.js';
import type { PreparedInput } from '../session/input.js';
import { EvidenceLedger } from '../context/evidence.js';
import { readSpill } from '../context/spill.js';
import { boundedString } from '../context/bounds.js';
import { SourceReader, sourcePath } from './source.js';
import { ToolRegistry, type ToolHandler, type ToolOutput, type ToolRegistryOptions } from './registry.js';
import { resolveCrashModel } from '../providers/index.js';
import { runDiagnosis } from '../diagnosis.js';
import { runProjectScan } from './project-scan.js';
import { inspectBuildLog } from '@quallens/toolchain';

const stringSchema = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
const uiPageIdSchema = { type: 'string', minLength: 1, maxLength: 80, pattern: '^[A-Za-z0-9_-]+$' };
const uiFieldSchema = { type: 'object', additionalProperties: false, required: ['label'], properties: {
  label: stringSchema(80), placeholder: { type: 'string', maxLength: 160 }, value: { type: 'string', maxLength: 160 },
  type: { enum: ['text', 'tel', 'email', 'password', 'number'] }, required: { type: 'boolean' },
  minLength: { type: 'integer', minimum: 1, maximum: 64 }, errorMessage: { type: 'string', maxLength: 160 }
} };
const uiActionSchema = { type: 'object', additionalProperties: false, required: ['label'], properties: {
  label: { type: 'string', minLength: 1, maxLength: 80 },
  kind: { enum: ['primary', 'secondary', 'quiet'] },
  icon: { enum: ['plus', 'filter', 'search', 'more', 'arrow', 'bell', 'check'] },
  intent: { enum: ['navigate', 'back', 'submit', 'open-modal', 'feedback'] },
  targetPageId: uiPageIdSchema, feedback: { type: 'string', maxLength: 160 }
} };
const uiItemSchema = { type: 'object', additionalProperties: false, required: ['title'], properties: {
  title: { type: 'string', minLength: 1, maxLength: 160 }, description: { type: 'string', maxLength: 500 },
  value: { type: 'string', maxLength: 80 }, status: { type: 'string', maxLength: 80 },
  meta: { type: 'string', maxLength: 160 }, badge: { type: 'string', maxLength: 80 },
  targetPageId: uiPageIdSchema, toggle: { type: 'boolean' }
} };
const uiSectionSchema = { type: 'object', additionalProperties: false, required: ['type'], properties: {
  type: { enum: ['metrics', 'cards', 'list', 'timeline', 'form', 'notice', 'empty'] },
  title: { type: 'string', maxLength: 120 }, description: { type: 'string', maxLength: 500 },
  items: { type: 'array', maxItems: 6, items: uiItemSchema },
  fields: { type: 'array', maxItems: 8, items: uiFieldSchema },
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
  navigation: { type: 'object', additionalProperties: false, properties: {
    title: { type: 'string', maxLength: 120 }, back: { type: 'boolean' },
    actions: { type: 'array', maxItems: 3, items: uiActionSchema },
    tabs: { type: 'array', minItems: 2, maxItems: 4, items: uiActionSchema }
  } },
  assumptions: { type: 'array', maxItems: 4, items: { type: 'string', maxLength: 300 } },
  modal: { type: 'object', additionalProperties: false, required: ['title'], properties: {
    title: { type: 'string', minLength: 1, maxLength: 120 }, description: { type: 'string', maxLength: 500 },
    fields: { type: 'array', maxItems: 8, items: uiFieldSchema },
    actions: { type: 'array', maxItems: 4, items: uiActionSchema }
  } }
} };
const uiPageSchema = { ...uiSpecSchema, required: ['title', 'sections'], properties: {
  ...uiSpecSchema.properties,
  id: uiPageIdSchema,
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

/** 原始报告仍可由确定性 CLI 导出。工具观察只传一份行数据，保留截断前的分母和各维度结论。 */
function scanObservation(run: QualityRun, fileHash?: string): ToolOutput {
  const source = run.data as Record<string, unknown> | undefined;
  const actions = source?.actionSummary as { rawFindingCount: number; actionCount: number } | undefined;
  const original = run.report ?? projectTaskReport(run);
  const { findings: _findings, evidence: _evidence, ...report } = original;
  const observation = { schemaVersion: 'quallens.scan-observation/1', findings: run.findings.length,
    evidence: run.evidence.length, scope: run.scope.length };
  let findings = run.findings.slice(0, fileHash ? run.findings.length : 50);
  let evidence = run.evidence.slice(0, fileHash ? run.evidence.length : 20);
  let scope = run.scope.slice(0, 500);
  const build = () => {
    const omitted: string[] = [];
    if (findings.length < observation.findings) omitted.push(`发现仅展示 ${findings.length}/${observation.findings} 条`);
    if (evidence.length < observation.evidence) omitted.push(`证据仅展示 ${evidence.length}/${observation.evidence} 条`);
    if (scope.length < observation.scope) omitted.push(`范围仅展示 ${scope.length}/${observation.scope} 个路径`);
    const truncated = omitted.length > 0;
    const status = truncated && run.status === 'completed' ? 'incomplete' : run.status;
    const gap = truncated ? `工具观察已截断：${omitted.join('；')}。全部位置请用确定性 CLI 导出。` : undefined;
    const ids = new Set(findings.map(f => f.id));
    const compact = { schemaVersion: run.schemaVersion, runId: run.runId, taskType: run.taskType, producer: run.producer,
      projectId: run.projectId, scope, inputHash: run.inputHash, environment: run.environment, status,
      startedAt: run.startedAt, finishedAt: run.finishedAt, ...(fileHash ? { contentHash: fileHash } : {}),
      findings, evidence, errors: run.errors, missing: [...(gap ? [gap] : []), ...run.missing],
      ...(run.specHash ? { specHash: run.specHash } : {}),
      data: { observation, scanScope: source?.scanScope, moduleScope: source?.moduleScope,
        ...(source?.excluded ? { excluded: source.excluded } : {}),
        ...(source?.incremental ? { incremental: source.incremental } : {}),
        ...(source?.batches ? { batches: source.batches } : {}),
        ...(actions ? { actionSummary: { rawFindingCount: actions.rawFindingCount, actionCount: actions.actionCount } } : {}) },
      report: { ...report, status,
        coverage: report.coverage.map(row => ({ ...row, findingIds: row.findingIds?.filter(id => ids.has(id)) })),
        ...(gap ? { gaps: [{ kind: 'truncated' as const, text: gap }, ...report.gaps],
          execution: { ...report.execution, truncated: true },
          ...(report.reading ? { reading: { ...report.reading, execution: status,
            coverage: status === 'incomplete' ? 'partial' : 'unknown' } } : {}) } : {}) } };
    return { data: compact, status: status === 'completed' || status === 'cancelled' || status === 'failed' ? status : 'incomplete' as const,
      missing: [...compact.missing, ...run.errors], truncated: truncated || original.execution.truncated };
  };
  let result = build();
  // 位置和修复建议的长度取决于源码，不能用行数代替注册表的字节上限。
  while (Buffer.byteLength(JSON.stringify(result.data)) > 900 * 1024 && (findings.length || evidence.length || scope.length)) {
    findings = findings.slice(0, Math.floor(findings.length / 2));
    evidence = evidence.slice(0, Math.floor(evidence.length / 2));
    scope = scope.slice(0, Math.floor(scope.length / 2));
    result = build();
  }
  return result;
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
    timeoutMs = 180000) => {
    const descriptor: ToolDescriptor = { id, version: CORE_VERSION, description,
      inputSchema: { type: 'object', additionalProperties: false, properties, required }, outputSchema: {},
      effect: 'read', requiredCapabilities: [], timeoutMs, outputLimit: 1024 * 1024, resourceLocks: [] };
    // 页面目标和扩展诊断参数由当前调用决定，沿用注册表内的独立校验。
    if (input.design || options.allowLargeCrashInputs) tools.register(descriptor, handler);
    else tools.registerBuiltin(descriptor, handler);
  };
  if (input.design) {
    // 设计模式只暴露一个结构化工具，避免模型读取工程上下文或把 HTML/CSS 塞进工具参数。
    const target = input.design.targetPageId;
    let revised = false;
    const schema = target ? { spec: { ...uiPageSchema, required: [...uiPageSchema.required, 'id'],
      properties: { ...uiPageSchema.properties, id: { enum: [target] } } } } : {
      spec: uiPageSchema,
      document: uiDocumentSchema,
      parentDesignId: { type: 'string', minLength: 8, maxLength: 128, pattern: '^[A-Za-z0-9-]+$' }
    };
    add('ui-design.generate', target ? '只修改用户选中的页面；提交该页面的完整 spec。' :
      '生成 HarmonyOS 可交互设计。每页给稳定唯一 id；表单用 sections.fields 声明字段类型、必填、错误提示；跨页动作配 intent=navigate 与 targetPageId，列表项同样可指向真实页面。设置用 toggle 表达开关初始值。无真实连接的账号或服务动作标为 feedback 演示。只提交结构化字段，禁止 HTML/CSS/JS/SVG 或外部 skill 文件。',
    schema, target ? ['spec'] : [], async (args, signal) => {
      if (!input.design) throw Error('DESIGN_MODE');
      if (Boolean(args.spec) === Boolean(args.document)) throw Error('TOOL_ARGUMENTS: spec 和 document 只能提交一种');
      if (revised) throw Error('UI_DESIGN_ALREADY_GENERATED');
      if (target && (args.document || args.parentDesignId !== undefined)) throw Error('UI_DESIGN_PAGE_TARGET');
      if (input.design.parentDesignId && args.parentDesignId && input.design.parentDesignId !== args.parentDesignId)
        throw Error('UI_DESIGN_PARENT');
      const result = await uiDesign({ projectRoot: input.projectRoot, spec: args.spec as unknown as UiDesignSpec,
        document: args.document as unknown as UiDesignDocumentSpec, options: input.design.options,
        parentDesignId: target ? input.design.parentDesignId :
          typeof args.parentDesignId === 'string' ? args.parentDesignId : input.design.parentDesignId, targetPageId: target, signal });
      revised = true;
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
          primaryTask: page.primaryTask ?? '', states: page.states ?? [], componentHints: page.componentHints ?? [] })),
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
    const callId = args.callId as string;
    let reference = ledger.artifact(callId, Number(args.index ?? 0)), text: string;
    try { text = await options.artifacts.read(reference); }
    catch (error) {
      // 大结果 spill 是受管产物的补充：只有显式登记过 spill 的本轮结果才可读。
      if (!options.spill) throw error;
      text = await readSpill(options.spill, callId);
      reference = { id: `spill-${callId}`, path: `.quallens/agent/spill/${options.spill.runId}/${callId}.txt`,
        contentHash: '', bytes: Buffer.byteLength(text), mediaType: 'text/plain' };
    }
    const offset = Number(args.offset ?? 0), length = Number(args.length ?? 12000);
    if (offset > text.length) throw Error('ARTIFACT_RANGE');
    return { data: { reference, offset, text: text.slice(offset, offset + length), totalCharacters: text.length },
      citationIds: [callId] };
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
    return { data: { mode: state.mode, revision: state.revision, ...SKILL_PROVENANCE, skills: SKILL_CATALOG.map(skill => ({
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
    appanalyzer: stringSchema(1024), includeDevelopmentModules: { type: 'boolean' }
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
    includeTests: { type: 'boolean' },
    product: stringSchema(200), pages: { type: 'array', maxItems: 64, items: stringSchema(1024) },
    devices: { type: 'array', maxItems: 6, items: { enum: ['phone', 'foldable', 'tablet', 'pc', 'wearable', 'tv'] } }
  }, [], async (args, signal) => {
    const pages = (args.pages as string[] | undefined)?.flatMap(value => value.split(/[,，\n]/).map(page => page.trim()).filter(Boolean));
    const run = await analyze('design-review', { ...args, ...(pages ? { pages: [...new Set(pages)] } : {}),
      projectRoot: input.projectRoot, product: input.product ?? args.product }, signal);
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
      debugKitSupport: data.debugKitSupport, missing: result.missing, errors: result.errors });
  });
  for (const name of ['scan', 'docs'] as const) add(`quality.${name}`, name === 'scan' ? '扫描源码' : '提取组件和方法',
    { path: stringSchema(1024), ...(name === 'scan' ? { fullReport: { type: 'boolean' as const } } : {}) }, ['path'], async (args, signal) => {
      const snapshot = await sources.read(sourcePath(args.path));
      const result = await analyze(name, { projectRoot: input.projectRoot, product: input.product,
        files: [snapshot], scanScope: 'current-file' }, signal);
      if (name === 'scan' && args.fullReport === true) return completeness(result, result);
      const data = result.data as Record<string, unknown> | undefined;
      if (name === 'scan') return scanObservation(result, snapshot.contentHash);
      return completeness(result, { status: result.status, runId: result.runId, contentHash: snapshot.contentHash,
        findings: result.findings, symbols: data?.symbols,
        missing: result.missing, errors: result.errors });
    });
  add('quality.projectScan', '扫描已配置工程源码；保留范围上限、资源检查与缺失上下文。cache=true 复用未变文件，batch=N 分批补扫大工程并合并计数与缺口', {
    cache: { type: 'boolean' },
    batch: { type: 'integer', minimum: 1, maximum: 5000 }
  }, [], async (args, signal) => {
    const { run: result, missing } = await runProjectScan(input.projectRoot, { product: input.product,
      cache: args.cache === true, batch: typeof args.batch === 'number' ? args.batch : undefined }, signal, analyze, sources);
    if (!result) return { data: { findings: [] }, status: 'incomplete', missing };
    return scanObservation(result);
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
    text: stringSchema(crashInputLimit), modelPolicy: { enum: ['none'] },
    ...(options.allowLargeCrashInputs ? { freezeSample: stringSchema(4096), freezeProof: stringSchema(4096) } : {})
  }, ['text'], async (args, signal) => {
    const freezeSample = options.allowLargeCrashInputs && typeof args.freezeSample === 'string' ? args.freezeSample : undefined;
    const freezeProof = options.allowLargeCrashInputs && typeof args.freezeProof === 'string' ? args.freezeProof : undefined;
    const supplementary = { ...(freezeSample ? { freezeSample } : {}), ...(freezeProof ? { freezeProof } : {}) };
    const policy = options.modelPolicy === 'none' || args.modelPolicy === 'none' || freezeSample || freezeProof ? 'none' : undefined;
    const transport = resolveCrashModel(policy);
    const result = finalizeTask(await crash({ projectRoot: input.projectRoot, text: ledger.diagnosticText(args.text, crashInputLimit), signal,
      ...(transport ? { modelTransport: transport } : {}), ...supplementary }, await loadKnowledge()),
      { projectRoot: input.projectRoot, text: args.text, modelPolicy: policy ?? 'default', ...supplementary });
    const data = result.data;
    // 保留 facts/candidates 兼容字段，同时返回完整 QualityRun 与统一 report。
    return completeness(result, { ...result, triage: data.triage, facts: data.facts, candidates: data.candidates,
      reproduction: data.reproduction, modelPolicy: policy ?? 'default',
      problemReferences: data.problemReferences, articleReferences: data.articleReferences,
      missing: result.missing, errors: result.errors });
  });
  add('diagnosis.run', '无模型统一诊断：工程静态扫描、资源生命周期、依赖质量与显式崩溃日志；返回覆盖、结论与缺口', {
    product: stringSchema(200),
    changedFiles: { type: 'array', maxItems: 5000, items: stringSchema(1024) },
    crashText: { type: 'string', minLength: 1, maxLength: 2097152 },
    ...(options.allowLargeCrashInputs ? { freezeSample: stringSchema(4096), freezeProof: stringSchema(4096) } : {}),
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
      ...(options.allowLargeCrashInputs && typeof args.freezeSample === 'string' ? { freezeSample: args.freezeSample } : {}),
      ...(options.allowLargeCrashInputs && typeof args.freezeProof === 'string' ? { freezeProof: args.freezeProof } : {}),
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
    { text: stringSchema(32000) }, ['text'], async args => {
      const text = ledger.diagnosticText(args.text);
      const diagnostics = analyzeDiagnostics(text, await loadKnowledge());
      return { data: name === 'build.analyze' ? { ...diagnostics, build: await inspectBuildLog(text) } : diagnostics };
    });
}
