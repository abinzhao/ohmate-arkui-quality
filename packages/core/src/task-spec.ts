import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { stableHash, type Evidence, type Finding, type QualityRun, type RunStatus, type TaskArtifact, type TaskCoverage, type TaskCoverageSummary, type TaskGap, type TaskInputRef, type TaskReport, type TaskReportKind, type TaskSpec, type TaskStage, type TaskVerification } from '@quallens/contracts';
import type { AppGalleryData } from './appgallery/appgallery-types.js';
import type { DesignReviewData } from './design/design-types.js';
import type { AssetsData } from './assets/assets-types.js';
import type { FreezeSupplement } from './freeze-supplement.js';
import type { PreflightData } from './preflight.js';
import { buildReportTimeline } from './report-timeline.js';
import type { TaskReading } from '@quallens/contracts';

interface ScanData {
  qualitySchemaVersion?: string;
  scanScope?: string;
  qualityInputs?: { files?: { file: string }[]; missing?: string[] };
  moduleScope?: { selectedModules: { path: string }[] };
  qualityDimensions?: { id: string; title: string; status: 'checked' | 'risk' | 'partial' | 'missing';
    checkedFiles?: string[]; findingIds?: string[]; missing?: string[]; metrics?: Record<string, unknown> }[];
}
interface GovernanceData { kind?: string; summary?: string; inputs?: { path: string }[]; markdown?: string }
interface CrashData {
  facts?: { family?: string; errorName?: string; message?: string; association?: unknown };
  candidates?: unknown[];
  association?: { status?: string; missing?: string[] };
  reproduction?: Record<string, string>;
  sourceContext?: unknown[];
  diagnosisScope?: string;
  freezeSupplement?: FreezeSupplement;
  evidenceSupplement?: { kind: string; inputs: { path: string; contentHash: string; bytes: number }[] };
  importIdentity?: { contentHash: string };
}
interface DocsData {
  symbols?: unknown[]; examples?: { status?: string; symbolId?: string }[]; html?: string; markdown?: string;
  json?: string; site?: unknown; pages?: unknown[]; cards?: unknown[]; dependencies?: unknown;
}

function coverageStatus(value: string | undefined): TaskCoverage['status'] {
  return value === 'checked' ? 'checked' : value === 'partial' || value === 'risk' ? 'partial' :
    value === 'failed' ? 'failed' : value === 'skipped' ? 'skipped' : 'missing';
}
function summarizeCoverage(items: TaskCoverage[], run: QualityRun): TaskCoverageSummary {
  if (run.taskType === 'scan') {
    // scope 可能因工具输出上限被截断；报告应在截断前生成，checked 表示已分析的范围文件数。
    const total = Math.max(0, new Set(run.scope).size);
    return { checked: total, total, missing: 0 };
  }
  const applicable = run.taskType === 'appgallery' ? items.filter(item => item.status !== 'skipped') : items;
  const checked = applicable.filter(item => item.status === 'checked').length;
  return { checked, total: applicable.length, missing: applicable.length - checked };
}
function scanCoverage(run: QualityRun, data: ScanData): TaskCoverage[] {
  const total = Math.max(0, new Set(run.scope).size);
  return (data.qualityDimensions ?? []).map(dimension => ({
    id: dimension.id,
    label: dimension.title,
    status: dimension.status === 'risk' && dimension.checkedFiles?.length && !dimension.missing?.length
      ? 'checked' : coverageStatus(dimension.status),
    checkedFiles: dimension.checkedFiles?.length ?? 0,
    totalFiles: total,
    findingIds: dimension.findingIds ?? [],
    missing: dimension.missing ?? [],
    metrics: dimension.metrics
  }));
}
function crashCoverage(run: QualityRun, data: CrashData): TaskCoverage[] {
  const facts = data.facts ?? {};
  const candidates = data.candidates ?? [];
  const missing = [
    ...(data.association?.status === 'unavailable' ? (data.association.missing ?? []) : [])
  ];
  const supplement = data.freezeSupplement;
  return [
    { id: 'facts', label: '日志事实', status: Object.keys(facts).length ? 'checked' : 'missing',
      findingIds: [], missing: Object.keys(facts).length ? [] : ['未解析到日志事实'] },
    { id: 'mechanism', label: '可能机制', status: candidates.length ? 'checked' : 'partial',
      findingIds: [], missing: candidates.length ? [] : ['没有匹配的可能机制'] },
    { id: 'association', label: '会话与时间线', status: missing.length ? 'partial' : 'checked',
      findingIds: [], missing },
    ...(supplement ? [{
      id: 'freeze-samples', label: '同期采样补证',
      status: coverageStatus(supplement.after.comparison !== 'unavailable' && supplement.status !== 'rejected' ? 'checked' : 'partial'),
      findingIds: [], missing: supplement.reason === 'proof-mismatch' ? ['构建凭据未通过校验'] :
        supplement.status === 'rejected' ? ['同期采样附件未通过校验'] :
        supplement.after.comparison === 'unavailable' ? ['缺少不同时间点的同期目标线程采样'] : [],
      metrics: { before: supplement.before.sampleCount, after: supplement.after.sampleCount }
    }] : []),
    { id: 'reproduction', label: '八字段复现', status: data.reproduction ? 'checked' : 'missing',
      findingIds: [], missing: data.reproduction ? [] : ['缺少复现报告'] }
  ];
}
function docsCoverage(run: QualityRun, data: DocsData): TaskCoverage[] {
  const symbols = data.symbols ?? [];
  const examples = data.examples ?? [];
  const passed = examples.filter(item => item.status === 'passed').length;
  const failed = examples.filter(item => item.status === 'failed').length;
  const unverified = examples.filter(item => item.status === 'unverified').length;
  const unsupported = examples.filter(item => item.status === 'unsupported').length;
  return [
    { id: 'contracts', label: '公开契约', status: symbols.length ? 'checked' : 'missing',
      checkedFiles: symbols.length, totalFiles: symbols.length, missing: symbols.length ? [] : ['没有公开契约'] },
    { id: 'examples', label: '示例编译', status: examples.length === 0 ? 'missing' : failed ? 'failed' : unverified || unsupported ? 'partial' : 'checked',
      checkedFiles: passed, totalFiles: examples.length,
      missing: failed || unverified || unsupported ?
        [`${failed ? `${failed} 个编译失败，` : ''}${unverified} 个待确认，${unsupported} 个不支持`] : [] },
    { id: 'site', label: '离线站点', status: data.html ? 'checked' : 'missing',
      missing: data.html ? [] : ['没有生成 HTML'] }
  ];
}
function designCoverage(run: QualityRun, data: DesignReviewData): TaskCoverage[] {
  const pages = data.profile?.pages ?? [];
  const dimensions = data.audit?.dimensions ?? [];
  const ruleCoverage = data.audit?.coverage ?? [];
  const artifacts = data.artifacts ?? [];
  return [
    { id: 'pages', label: '页面与组件', status: pages.length ? 'checked' : 'missing', checkedFiles: pages.length,
      totalFiles: pages.length, missing: pages.length ? [] : ['没有读取到页面或入口组件'] },
    ...(ruleCoverage.length ? ruleCoverage.map(item => ({
      id: `design-review-${item.id}`, label: item.title,
      status: item.status === 'checked' ? 'checked' as const : item.status === 'not-applicable' ? 'skipped' as const : 'partial' as const,
      checkedFiles: item.checkedFiles, totalFiles: item.checkedFiles, findingIds: [],
      missing: item.missing, metrics: { groups: item.groupCount, findings: item.findingCount, h7Rules: item.h7Rules,
        detector: item.detector, sourceLevel: item.sourceLevel }
    })) : dimensions.map(dimension => ({ id: `design-review-${dimension.id}`, label: dimension.title, status: dimension.status,
      findingIds: dimension.findingIds, missing: dimension.missing, metrics: { groups: dimension.groupCount ?? 0 } }))),
    { id: 'report', label: '审阅报告', status: artifacts.length ? 'checked' : 'missing',
      checkedFiles: artifacts.length, totalFiles: artifacts.length,
      missing: artifacts.length ? [] : ['没有生成设计审阅报告'] },
    { id: 'theme', label: '配色与主题', status: data.theme ? 'checked' : 'missing', checkedFiles: data.theme?.baseColors ?? 0,
      totalFiles: data.theme?.baseColors ?? 0, missing: data.theme?.missingDark?.length ? [`${data.theme.missingDark.length} 个颜色缺少深色覆盖`] : [] }
  ];
}
function assetsCoverage(run: QualityRun, data: AssetsData): TaskCoverage[] {
  const validation = data.validation;
  const artifacts = data.artifacts ?? [];
  return [
    { id: 'poster-spec', label: '海报规格', status: data.spec ? 'checked' : 'missing', missing: data.spec ? [] : ['没有海报规格'] },
    { id: 'variants', label: '输出变体', status: data.variants?.length ? 'checked' : 'missing', checkedFiles: data.variants?.length ?? 0,
      totalFiles: data.variants?.length ?? 0, missing: data.variants?.length ? [] : ['没有输出变体'] },
    { id: 'validation', label: '素材校验', status: validation?.dimensions === 'failed' || validation?.shotFormat === 'failed' ? 'partial' : 'checked',
      missing: validation?.missing ?? [] },
    { id: 'artifacts', label: '受管产物', status: artifacts.length ? 'checked' : 'missing', checkedFiles: artifacts.length,
      totalFiles: artifacts.length, missing: artifacts.length ? [] : ['没有写入受管素材产物'] }
  ];
}
function preflightCoverage(data: PreflightData): TaskCoverage[] {
  const labels: Record<string, string> = { code: '代码检查', design: '设计审阅', appgallery: '上架审核', crash: '故障证据' };
  return Object.entries(data.sections ?? {}).map(([id, section]) => ({
    id, label: labels[id] ?? id,
    status: section.status === 'completed' ? 'checked' : section.status === 'failed' ? 'failed' :
      section.status === 'cancelled' ? 'skipped' : 'partial',
    missing: section.gaps,
    metrics: { findings: section.findings, detail: section.detail, status: section.status }
  }));
}
function generalCoverage(run: QualityRun, data: Record<string, unknown> | undefined): TaskCoverage[] {
  const status = run.status === 'completed' ? 'checked' : run.status === 'cancelled' ? 'skipped' : 'partial';
  return [{ id: 'input', label: run.taskType, status, checkedFiles: run.scope.length,
    totalFiles: run.scope.length, findingIds: run.findings.map(finding => finding.id), missing: run.missing }];
}
function artifacts(run: QualityRun, data: Record<string, unknown> | undefined): TaskArtifact[] {
  if (run.taskType === 'design-review') {
    const design = data as unknown as DesignReviewData;
    if (design?.artifacts?.length) return design.artifacts.map(artifact => ({ id: artifact.id,
      role: artifact.role === 'markdown' ? 'documentation' : artifact.role === 'html' ? 'design' : 'manifest',
      path: artifact.path, contentType: artifact.contentType, contentHash: artifact.contentHash, bytes: artifact.bytes }));
    const items: TaskArtifact[] = [];
    for (const [key, role, contentType] of [['markdown', 'design', 'text/markdown'], ['html', 'design', 'text/html'],
      ['json', 'manifest', 'application/json'], ['svg', 'design', 'image/svg+xml']] as const)
      if (typeof data?.[key] === 'string' && data[key]) items.push({ id: `design-${key}`, role, contentType, contentHash: stableHash(data[key]) });
    return items;
  }
  if (run.taskType === 'assets') {
    const assets = data as unknown as AssetsData;
    return (assets?.artifacts ?? []).map(artifact => ({ id: artifact.id, role:
      artifact.role === 'manifest' || artifact.role === 'json' ? 'manifest' :
        artifact.role === 'markdown' ? 'documentation' :
          artifact.role === 'svg' || artifact.role === 'html' ? 'poster' : 'other',
      path: artifact.path, contentType: artifact.contentType, contentHash: artifact.contentHash, bytes: artifact.bytes }));
  }
  if (run.taskType !== 'docs') return [];
  const items: TaskArtifact[] = [];
  for (const [key, role, contentType] of [
    ['html', 'documentation', 'text/html'], ['markdown', 'documentation', 'text/markdown'],
    ['json', 'documentation', 'application/json']] as const) {
    if (typeof data?.[key] === 'string' && data[key]) items.push({
      id: `docs-${key}`, role: role as TaskArtifact['role'], contentType,
      contentHash: stableHash(data[key])
    });
  }
  if (data?.site) items.push({ id: 'docs-site', role: 'site', contentType: 'application/zip' });
  return items;
}
function gapsOf(run: QualityRun): TaskGap[] {
  const gaps: TaskGap[] = [
    ...run.missing.map(text => ({ kind: 'missing' as const, text })),
    ...run.errors.map(text => ({ kind: 'error' as const, text }))
  ];
  if (run.missing.some(text => /截断|truncat/i.test(text)))
    gaps.push({ kind: 'truncated', text: '汇总输出已截断；完整内容请在单项任务或技术详情中查看' });
  return gaps;
}
function summaryOf(run: QualityRun, data: Record<string, unknown> | undefined): string {
  if (run.taskType === 'design-review') return (data as unknown as DesignReviewData)?.summary ?? `设计审阅 · ${run.status}`;
  if (run.taskType === 'assets') return (data as unknown as AssetsData)?.summary ?? `发布素材 · ${run.status}`;
  if (run.taskType === 'appgallery' && data?.summary) {
    const s = data.summary as AppGalleryData['summary'];
    return s.triggeredRules === undefined ? `上架审核 · 阻断 ${s.blockers} / 高风险 ${s.high} / 待人工 ${s.manual} / 缺口 ${s.gaps}` :
      `上架审核 · 符合 ${s.compliant} / 不符合及候选 ${s.nonCompliant} / 缺失 ${s.missing} · 已触发 ${s.triggeredRules} 条规则`;
  }
  if (typeof data?.summary === 'string' && data.summary) return data.summary;
  if (typeof data?.markdown === 'string' && data.markdown) {
    const heading = data.markdown.split('\n').find(line => line.trim().startsWith('#'));
    if (heading) return heading.replace(/^#+\s*/, '').slice(0, 200);
  }
  return `${run.taskType} · ${run.status}`;
}

function reportStages(run: QualityRun, verification: TaskVerification): TaskStage[] {
  const execute = run.status === 'failed' ? 'failed' : run.status === 'cancelled' ? 'skipped' : 'done';
  const verify = verification.status === 'verified' ? 'done' :
    verification.status === 'partial' || verification.status === 'stale' ? 'failed' : 'skipped';
  return [
    { id: 'plan', status: 'done' },
    { id: 'execute', status: execute },
    { id: 'verify', status: verify, detail: verification.status }
  ];
}
function taskReading(scope: unknown, report: TaskReport): TaskReading {
  const execution = report.execution.cancelled ? 'cancelled' : report.status;
  const rows = report.coverage;
  const incomplete = report.gaps.some(gap => gap.kind !== 'suggestion') || report.execution.truncated ||
    rows.some(row => row.status !== 'checked' || Boolean(row.missing?.length)) ||
    report.coverageSummary.missing > 0 || report.coverageSummary.checked < report.coverageSummary.total;
  return { scope: scope === 'project' || scope === 'current-file' || scope === 'changed' ? scope : 'unknown',
    execution, coverage: execution === 'incomplete' ? 'partial' : execution !== 'completed' ? 'unknown' :
      incomplete ? 'partial' : rows.length && report.coverageSummary.checked > 0 ? 'complete' : 'unknown',
    verification: report.verification.status };
}

/** 统一报告投影：只读取已存在的 run，不改变任务结论或证据边界。 */
export function projectTaskReport(run: QualityRun): TaskReport {
  const data = (run.data ?? {}) as Record<string, unknown>;
  const coverage = run.taskType === 'scan' ? scanCoverage(run, data as ScanData) :
    run.taskType === 'crash' ? crashCoverage(run, data as CrashData) :
    run.taskType === 'docs' ? docsCoverage(run, data as DocsData) :
    run.taskType === 'appgallery' ? ((data as unknown as AppGalleryData).dimensions ?? []).map(d => ({
      id: d.id, label: d.title, status: d.status, findingIds: d.findingIds, missing: d.missing, metrics: d.metrics })) :
    run.taskType === 'design-review' ? designCoverage(run, data as unknown as DesignReviewData) :
    run.taskType === 'assets' ? assetsCoverage(run, data as unknown as AssetsData) :
    run.taskType === 'preflight' ? preflightCoverage(data as unknown as PreflightData) :
    generalCoverage(run, data);
  const verification: TaskVerification = {
    status: 'not-run',
    method: '本次报告未执行同条件复验；请用新报告比较',
    note: '完成不代表复验通过'
  };
  const report: TaskReport = {
    schemaVersion: 'quallens.task-report/1.0',
    taskId: run.runId,
    kind: run.taskType,
    status: run.status,
    execution: {
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      cancelled: run.status === 'cancelled',
      truncated: run.missing.some(text => /截断|truncat/i.test(text))
    },
    coverage,
    coverageSummary: summarizeCoverage(coverage, run),
    findings: run.findings,
    evidence: run.evidence,
    verification,
    gaps: gapsOf(run),
    artifacts: artifacts(run, data),
    summary: summaryOf(run, data),
    timeline: buildReportTimeline(run),
    stages: reportStages(run, verification)
  };
  if (run.taskType === 'scan') {
    report.reading = taskReading(data.scanScope ?? run.spec?.scope.scanScope, report);
    const scan = data as ScanData;
    if (run.status === 'completed' && scan.qualitySchemaVersion === '1.0' && Array.isArray(scan.qualityInputs?.missing)) {
      // 范围覆盖只回答“请求的静态输入是否查完”。每个维度缺少的运行证据仍留在 coverage，不升级为验证通过。
      report.reading.coverage = report.gaps.length || scan.qualityInputs.missing.length ? 'partial' :
        report.coverageSummary.checked > 0 && report.coverage.some(row => (row.checkedFiles ?? 0) > 0) ? 'complete' : 'unknown';
    }
  }
  return report;
}

/** 将投影附加到 QualityRun；重复调用保持幂等。 */
export function attachTaskReport<T extends QualityRun>(run: T): T {
  run.report = projectTaskReport(run);
  return run;
}

/** 聚合诊断等非 QualityRun 结果也可复用同一投影。 */
export interface CoverageReportInput {
  taskId: string; kind: TaskReportKind; status: RunStatus; startedAt: string; finishedAt: string;
  scope: string[]; findings: Finding[]; evidence: Evidence[]; missing: string[]; errors: string[];
  coverage?: { id: string; title: string; status: string; findings?: number; evidence?: number; missing?: string[] }[];
  summary?: string; artifacts?: TaskArtifact[];
  scanScope?: TaskReading['scope'];
}
export function projectCoverageReport(input: CoverageReportInput): TaskReport {
  const coverage: TaskCoverage[] = (input.coverage ?? []).map(item => ({
    id: item.id,
    label: item.title,
    status: item.status === 'completed' ? 'checked' : item.status === 'skipped' ? 'skipped' :
      item.status === 'failed' ? 'failed' : 'partial',
    findingIds: [],
    missing: item.missing ?? [],
    metrics: { findings: item.findings ?? 0, evidence: item.evidence ?? 0 }
  }));
  const checked = coverage.filter(item => item.status === 'checked').length;
  const verification: TaskVerification = { status: 'not-run', method: '聚合诊断未执行同条件复验', note: '完成不代表复验通过' };
  const report: TaskReport = {
    schemaVersion: 'quallens.task-report/1.0',
    taskId: input.taskId,
    kind: input.kind,
    status: input.status,
    execution: { startedAt: input.startedAt, finishedAt: input.finishedAt,
      cancelled: input.status === 'cancelled', truncated: input.missing.some(text => /截断|truncat/i.test(text)) },
    coverage,
    coverageSummary: { checked, total: coverage.length, missing: coverage.length - checked },
    findings: input.findings,
    evidence: input.evidence,
    verification,
    gaps: [...input.missing.map(text => ({ kind: 'missing' as const, text })),
      ...input.errors.map(text => ({ kind: 'error' as const, text }))],
    artifacts: input.artifacts ?? [],
    summary: input.summary ?? `${input.kind} · ${input.status}`,
    stages: reportStages({ taskType: input.kind, status: input.status, missing: input.missing } as QualityRun, verification)
  };
  if (input.kind === 'diagnosis') report.reading = taskReading(input.scanScope, report);
  return report;
}

export interface TaskSpecInput {
  kind: TaskSpec['kind']; taskId?: string; createdAt?: string;
  inputs?: TaskSpec['inputs']; scope: TaskSpec['scope']; source: TaskSpec['source'];
  approval?: Partial<TaskSpec['approval']>; execution?: Partial<TaskSpec['execution']>;
  metadata?: Record<string, unknown>;
}
export function createTaskSpec(input: TaskSpecInput): TaskSpec {
  return {
    schemaVersion: 'quallens.task-spec/1.0',
    taskId: input.taskId ?? randomUUID(),
    kind: input.kind,
    createdAt: input.createdAt ?? new Date().toISOString(),
    inputs: input.inputs ?? [],
    scope: input.scope,
    source: input.source,
    approval: { required: false, ...input.approval },
    execution: { modelPolicy: 'none', ...input.execution },
    metadata: input.metadata
  };
}
/** 同一输入、范围与执行策略共享 specHash；taskId/createdAt 不参与复用判断。 */
export function taskSpecHash(spec: TaskSpec): string {
  return stableHash({ ...spec, taskId: undefined, createdAt: undefined });
}

function taskInputs(payload: Record<string, unknown>): TaskInputRef[] {
  const inputs: TaskInputRef[] = [];
  const add = (input: TaskInputRef) => {
    if (!inputs.some(item => item.role === input.role && item.ref === input.ref))
      inputs.push(input);
  };
  for (const key of ['files', 'qualityFiles'] as const) {
    const files = payload[key];
    if (!Array.isArray(files)) continue;
    for (const item of files) {
      if (!item || typeof item !== 'object') continue;
      const file = item as Record<string, unknown>;
      if (typeof file.file !== 'string') continue;
      add({ role: 'source', ref: file.file, origin: 'workspace',
        ...(typeof file.revision === 'string' ? { revision: file.revision } : {}),
        ...(typeof file.contentHash === 'string' ? { contentHash: file.contentHash } : {}),
        ...(typeof file.text === 'string' ? { bytes: Buffer.byteLength(file.text) } : {}) });
    }
  }
  const configurations = payload.configurationFiles;
  if (configurations && typeof configurations === 'object' && !Array.isArray(configurations))
    for (const [ref, text] of Object.entries(configurations as Record<string, unknown>))
      if (typeof text === 'string') add({ role: 'config', ref, origin: 'workspace', contentHash: stableHash(text),
        bytes: Buffer.byteLength(text) });
  if (typeof payload.text === 'string')
    add({ role: 'log', ref: 'inline-text', origin: 'imported', contentHash: stableHash(payload.text),
      bytes: Buffer.byteLength(payload.text) });
  for (const [key, role] of [['report', 'report'], ['baseline', 'baseline'], ['archive', 'archive']] as const) {
    const value = payload[key];
    if (typeof value === 'string') add({ role, ref: value, origin: 'workspace' });
  }
  const artifact = payload.artifact;
  if (artifact && typeof artifact === 'object' && !Array.isArray(artifact)) {
    const value = artifact as Record<string, unknown>;
    if (typeof value.input === 'string') add({ role: 'archive', ref: value.input, origin: 'imported' });
  }
  const symbols = payload.symbols;
  if (symbols && typeof symbols === 'object' && !Array.isArray(symbols))
    for (const key of ['map', 'identity', 'nameCache']) {
      const value = (symbols as Record<string, unknown>)[key];
      if (typeof value === 'string') add({ role: 'archive', ref: value, origin: 'workspace' });
    }
  if (typeof payload.importPath === 'string') add({ role: 'log', ref: basename(payload.importPath), origin: 'imported' });
  return inputs;
}

/** 将运行实际消费的输入、范围与策略登记为 TaskSpec；不复制原始日志正文。 */
export function attachTaskSpec<T extends QualityRun>(run: T, payload: Record<string, unknown>): T {
  const fault = run.taskType === 'crash' ? run.data as CrashData | undefined : undefined;
  const native = fault?.evidenceSupplement?.kind === 'native-fault-thread' ? fault.evidenceSupplement : undefined;
  const inputs = taskInputs(payload);
  const imported = typeof payload.importPath === 'string'
    ? inputs.find(item => item.role === 'log' && item.ref === basename(payload.importPath as string)) : undefined;
  if (imported && fault?.importIdentity) imported.contentHash = fault.importIdentity.contentHash;
  for (const item of [fault?.freezeSupplement?.input, fault?.freezeSupplement?.buildProof, ...(native?.inputs ?? [])]) {
    if (item) inputs.push({ role: item === fault?.freezeSupplement?.buildProof ? 'config' : 'log',
      ref: item.path, origin: 'workspace', contentHash: item.contentHash, bytes: item.bytes });
  }
  const spec = createTaskSpec({
    kind: run.taskType,
    taskId: run.runId,
    createdAt: run.startedAt,
    inputs: run.taskType === 'appgallery' ? ((run.data as AppGalleryData).inputs ?? []).map(i => ({
      ref: i.path, contentHash: i.contentHash, bytes: i.bytes,
      role: i.kind === 'directory' || /\.(png|jpe?g|svg)$/i.test(i.path) ? 'report' : /\.(ets|ts)$/i.test(i.path) ? 'source' : 'config', origin: 'workspace'
    })) : inputs,
    scope: {
      projectId: run.projectId,
      ...(typeof payload.product === 'string' ? { product: payload.product } : {}),
      ...(run.taskType === 'scan' && (run.data as ScanData | undefined)?.moduleScope
        ? { modules: (run.data as ScanData).moduleScope!.selectedModules.map(module => module.path) } : {}),
      files: run.scope.slice(0, 5000),
      ...(Array.isArray(payload.changedFiles) ? { changedFiles: payload.changedFiles.filter((value): value is string => typeof value === 'string') } : {}),
      ...(typeof payload.scanScope === 'string' && ['current-file', 'project'].includes(payload.scanScope)
        ? { scanScope: payload.scanScope as 'current-file' | 'project' } : {})
    },
    source: {
      // 不复制本机绝对路径；工程身份由 scope.projectId 与 inputHash 绑定。
      root: 'workspace',
      ...(typeof run.environment.configurationHash === 'string' ? { configurationHash: run.environment.configurationHash } : {}),
      ...(typeof run.environment.sourceEpoch === 'number' ? { sourceEpoch: run.environment.sourceEpoch } : {}),
      ...(typeof run.environment.dependencyEpoch === 'number' ? { dependencyEpoch: run.environment.dependencyEpoch } : {})
    },
    execution: { modelPolicy: run.taskType === 'crash' &&
      (payload.freezeSample !== undefined || payload.freezeProof !== undefined || payload.nativeLog !== undefined) ? 'none' :
      payload.modelPolicy === 'required' ? 'required' :
      payload.modelPolicy === 'none' || run.taskType === 'appgallery' && payload.modelPolicy === undefined ? 'none' : 'optional' },
    ...(run.taskType === 'appgallery' ? { metadata: { inputHash: run.inputHash, environment: run.environment } } : {})
  });
  run.spec = spec;
  run.specHash = taskSpecHash(spec);
  return run;
}

/** 统一任务收尾：登记 TaskSpec + 投影 TaskReport。 */
export function finalizeTask<T extends QualityRun>(run: T, payload: Record<string, unknown>): T {
  attachTaskSpec(run, payload);
  return attachTaskReport(run);
}
