/**
 * Pure projections from QualLens CLI JSON to the bounded DSH result contract.
 * This module intentionally has no DSH imports so it can be tested without a host.
 */
import { bindScanActions, bindScanScope, reportExecution, reportFacts, reportStatus, reportVerification,
  settledStatus, taskReportOf } from './report-evidence.js';
import type { ReportFacts, VerificationStatus } from './report-facts.js';
import { POSTER_CHECKS, posterValidation } from './poster-validation.js';
export type { VerificationStatus } from './report-facts.js';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type QuallensStatus = 'completed' | 'incomplete' | 'failed' | 'cancelled' | 'requiresApproval';

export interface CliEnvelope {
  schemaVersion: '1.0';
  status: string;
  code: string;
  data: unknown;
  missing?: string[];
  report?: Record<string, unknown>;
  task?: string;
}

export interface FindingView {
  id?: string;
  semanticAnchor?: string;
  ruleId: string;
  severity: 'high' | 'medium' | 'low';
  confidence?: number;
  file: string;
  rangeStart?: number;
  line?: number;
  column?: number;
  message: string;
  suggestion?: string;
  /** `safe-local` means QualLens produced a deterministic previewable edit; `manual` needs a human. */
  fixCapability?: 'safe-local' | 'manual';
  /** Compact fix preview; raw edit offsets stay in the CLI and are re-derived on apply. */
  fixPlan?: { file: string; edits: number; preview?: string; diffFragment?: string };
}

export interface CoverageView {
  id: string;
  label: string;
  status: string;
  checked?: number;
  total?: number;
  missing?: number;
}

/** One step of the report's reading path, already bounded for display. */
export interface TimelineRefView { id: string; source: string; kind: 'file' | 'sdk' | 'input' | 'other' }
export interface TimelineStepView {
  id: string;
  kind: string;
  status: 'done' | 'warn' | 'missing';
  count: number;
  total?: number;
  refs: TimelineRefView[];
}

export interface ArtifactView {
  role: 'report' | 'other';
  path: string;
  contentHash?: string;
  bytes?: number;
}

/** 共享的规划/执行/验证阶段投影，来自 CLI JSON 的 TaskReport.stages。 */
export interface TaskStageView {
  id: string;
  status: string;
  detail?: string;
}

export interface ProjectView {
  root: string;
  status?: string;
  bundleType?: string;
  product?: string;
  targetApi?: number;
  products?: { name: string; targetApi?: number; compatibleApi?: number }[];
  modules?: { name: string; path: string; type: string }[];
}

export interface DshResult {
  schemaVersion: 'quallens.dsh-result/1.0';
  operation: 'status' | 'scan' | 'query' | 'diagnose' | 'govern' | 'deep' | 'design_review' | 'appgallery' | 'assets' | 'device' | 'heavy' | 'check' | 'ui_design' |
    'preflight' | 'design_evidence' | 'skill_preflight' | 'fault_preflight' | 'task' | 'crash_compare';
  status: QuallensStatus;
  code: string;
  summary: string;
  project?: ProjectView;
  facts?: ReportFacts;
  counts: Record<string, number>;
  findings: FindingView[];
  coverage: CoverageView[];
  /** Reading path with evidence badges; present on reports that project one. */
  timeline?: TimelineStepView[];
  /** 规划/执行/验证阶段投影；与 IDE/CLI 共享。 */
  stages?: TaskStageView[];
  gaps: string[];
  items: { id: string; title: string; source?: string; score?: number; snippet?: string }[];
  text?: string;
  artifacts: ArtifactView[];
  details: Record<string, unknown>;
  verification: VerificationStatus;
  truncated: boolean;
  nextActions: string[];
}

const STATUSES: readonly QuallensStatus[] = ['completed', 'incomplete', 'failed', 'cancelled', 'requiresApproval'];

export const CRASH_COMPARE_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const crashCompareMessages = {
  QUALLENS_COMPARE_UNSUPPORTED: '当前 CLI 不支持故障对照；请使用支持该能力的本机 QualLens CLI。',
  QUALLENS_COMPARE_HOST: '当前宿主无法在原有权限下批准并执行模型复核；可运行纯规则或在 DevEco 中复核。',
  QUALLENS_APPROVAL_REJECTED: '本次对照未获得单次批准。',
  APPROVAL_REJECTED: '本次对照未获得单次批准。',
  CRASH_COMPARE_STALE: '批准的输入或模型配置已变化；请重新运行并批准。',
  CRASH_COMPARE_INPUT: '样本或清单不可用；请检查工程内文件，DSH 每批最多 5 例。',
  CRASH_COMPARE_LOCAL_MODEL: '请选择已配置的本机回环模型。',
  CRASH_COMPARE_REPORT: '当前工程没有可校验的这份报告。',
  QUALLENS_TIMEOUT: '本机对照已超时；可在本机 CLI 检查服务。',
  QUALLENS_SANDBOX: '宿主沙箱未能执行本次对照，未扩大权限。',
  TASK_CANCELLED: '本次对照已取消。',
  QUALLENS_COMPARE_FAILED: '未返回有效对照摘要；请在本机 CLI 查看或重试。',
} as const;

/** 未知字段和终端输出都是不可信数据，只复制固定字段内的数字与报告 ID。 */
export function normalizeCrashCompare(envelope: CliEnvelope): DshResult {
  const codes = crashCompareMessages;
  const known = Object.hasOwn(codes, envelope.code) ? envelope.code as keyof typeof codes : undefined;
  let status: QuallensStatus = envelope.status === 'cancelled' || known === 'TASK_CANCELLED' ? 'cancelled'
    : known === 'QUALLENS_APPROVAL_REJECTED' || known === 'APPROVAL_REJECTED' ? 'requiresApproval'
      : known === 'QUALLENS_COMPARE_UNSUPPORTED' || known === 'QUALLENS_COMPARE_HOST' || known === 'QUALLENS_TIMEOUT'
        ? 'incomplete' : 'failed';
  let code: string = status === 'cancelled' ? 'TASK_CANCELLED' : known ?? 'QUALLENS_COMPARE_FAILED';
  let summary: string = codes[code as keyof typeof codes];
  const counts: Record<string, number> = {}, details: Record<string, unknown> = {};
  const data = isRecord(envelope.data) ? envelope.data : undefined;
  const stats = data && isRecord(data.summary) ? data.summary : undefined;
  const v2 = data?.schemaVersion === 'quallens.crash-comparison/2';
  const reportId = typeof data?.reportId === 'string' && CRASH_COMPARE_ID.test(data.reportId) ? data.reportId : undefined;
  const rejected = v2 && envelope.status === 'requiresApproval' && envelope.code === 'APPROVAL_REJECTED' && data.reviewStatus === 'rejected';
  if (stats && (v2 && (reportId || data.reportId === undefined) || data?.schemaVersion === 'quallens.crash-comparison/1' && reportId) &&
    (data.status === 'completed' || data.status === 'incomplete' || data.status === 'cancelled') &&
    (rejected || ['completed', 'incomplete'].includes(envelope.status) && ['OK', 'INCOMPLETE'].includes(envelope.code))) {
    const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 100;
    for (const [section, keys] of [
      ['inputStatuses', ['ready', 'invalid', 'duplicate', 'not-run']],
      ['modelStatuses', ['completed', 'timeout', 'unavailable', 'invalid', 'skipped', 'cancelled', 'not-run']],
      ['changes', ['improved', 'regressed', 'changedWrong', 'unchanged', 'unscored', 'notCovered']],
      ['accuracy', ['samples', 'ruleHits', 'modelHits']],
    ] as const) {
      const group = stats[section];
      if (isRecord(group)) for (const key of keys) if (count(group[key])) counts[`${section}.${key}`] = group[key] as number;
    }
    if (count(stats.samples)) counts.samples = stats.samples as number;
    if (reportId) details.reportId = reportId;
    const timing: Record<string, number> = {};
    for (const key of ['rule', 'enhanced', 'additional']) {
      const group = isRecord(stats.timing) ? stats.timing[key] : undefined;
      if (!isRecord(group)) continue;
      if (count(group.samples)) timing[`${key}.samples`] = group.samples as number;
      for (const quantile of ['p50Ms', 'p95Ms']) {
        const ms = asNumber(group[quantile]);
        if (ms !== undefined && ms >= 0 && ms <= 15 * 60_000) timing[`${key}.${quantile}`] = Math.round(ms);
      }
    }
    details.timing = timing;
    status = rejected ? 'requiresApproval' : data.status;
    code = rejected ? 'APPROVAL_REJECTED' : status === 'completed' ? 'OK' : status === 'cancelled' ? 'TASK_CANCELLED' : 'INCOMPLETE';
    const reviewStates = { 'not-requested': '仅运行本地规则', 'not-configured': '所选模型未配置',
      'config-unavailable': '模型配置不可读', 'credential-unavailable': '模型加密库未解锁或缺少 Key；已保留规则结果',
      'no-eligible-input': '没有可发送的样本', stale: '输入或配置已变化',
      rejected: '本次未批准发送，保留规则摘要', 'budget-exhausted': '批次已达到时间上限' } as const;
    const state = typeof data.reviewStatus === 'string' && Object.hasOwn(reviewStates, data.reviewStatus)
      ? reviewStates[data.reviewStatus as keyof typeof reviewStates] : undefined;
    summary = `故障对照：${counts.samples ?? 0} 例` + (reportId ? `；报告 ID：${reportId}` : '') +
      (state ? `；${state}` : '') + (counts['modelStatuses.unavailable'] ? '。部分模型复核不可用。' : '');
  }
  return { schemaVersion: 'quallens.dsh-result/1.0', operation: 'crash_compare', status, code, summary,
    counts, details, findings: [], coverage: [], gaps: [], items: [], artifacts: [],
    verification: 'not-run', truncated: false, nextActions: [] };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

/** Defensive redaction for display/artifact text; QualLens already redacts its own output. */
export function redactText(value: string): string {
  return value.replace(/\b(api[_-]?key|token|password|secret|authorization)\b\s*[:=]\s*[^\s,;]+/gi,
    (_match, name: string) => `${name}=[redacted]`);
}

export function parseEnvelope(stdout: string): CliEnvelope {
  const text = stdout.trim();
  if (!text) throw new Error('QualLens returned empty output');
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('QualLens returned invalid JSON'); }
  if (!isRecord(value) || value.schemaVersion !== '1.0' || typeof value.status !== 'string' ||
    typeof value.code !== 'string' || !('data' in value)) throw new Error('QualLens returned an unsupported JSON envelope');
  return {
    schemaVersion: '1.0',
    status: value.status,
    code: value.code,
    data: value.data,
    ...(isRecord(value.report) ? { report: value.report } : {}),
    ...(typeof value.task === 'string' ? { task: value.task } : {}),
    ...(Array.isArray(value.missing) ? { missing: value.missing.filter((item): item is string => typeof item === 'string') } : {}),
  };
}

/** Synthetic failure envelope for transport/timeout/sandbox failures that have no CLI JSON. */
export function failureEnvelope(code: string, message: string): CliEnvelope {
  return { schemaVersion: '1.0', status: 'failed', code, data: null, missing: [truncate(redactText(message), 2000)] };
}

function cancelledTask(envelope: CliEnvelope, operation: DshResult['operation'], root: string): DshResult {
  const taskId = isRecord(envelope.data) ? asString(envelope.data.taskId) : undefined;
  return { schemaVersion: 'quallens.dsh-result/1.0', operation, status: 'cancelled', code: envelope.code,
    summary: '本次任务已取消', project: { root }, counts: {}, findings: [], coverage: [], gaps: [], items: [],
    artifacts: [], details: taskId ? { taskId } : {}, verification: 'not-run', truncated: false, nextActions: [] };
}

/** Unwrap `ToolResult.data` while preserving command-specific payloads. */
/** Terminal control sequences are presentation-only; strip them before matching text. */
const ANSI_SEQUENCE = /\u001b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[()][A-Za-z0-9]|[=>])/g;

export function stripAnsi(value: string): string {
  return value.replace(ANSI_SEQUENCE, '');
}

/**
 * Recover the last JSON envelope printed on a PTY. A `--apply` run prints the
 * approval prompt and the echoed decision before the single JSON line, so the
 * scan starts at the end and skips anything that is not a valid envelope.
 */
export function envelopeFromTerminal(output: string): CliEnvelope | undefined {
  const lines = stripAnsi(output).replace(/\r/g, '').split('\n');
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index].trim();
    if (!line.startsWith('{')) continue;
    try { return parseEnvelope(line); } catch { /* prompts and echoes are not envelopes */ }
  }
  return undefined;
}

export function payloadOf(envelope: CliEnvelope): unknown {
  const data = envelope.data;
  if (isRecord(data) && Object.hasOwn(data, 'data')) return data.data;
  return data;
}

function statusOf(envelope: CliEnvelope, payload: unknown): QuallensStatus {
  const candidate = isRecord(payload) && typeof payload.status === 'string' ? payload.status : envelope.status;
  return STATUSES.includes(candidate as QuallensStatus) ? candidate as QuallensStatus : 'failed';
}

function gapsOf(values: unknown[], max = 10): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values.flat(Infinity)) {
    const text = asString(value);
    if (!text) continue;
    const normalized = truncate(redactText(text.replace(/\s+/g, ' ').trim()), 500);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
    if (result.length >= max) break;
  }
  return result;
}

/** CLI tool failures carry `{ data: null, error: { code, message } }`; payloadOf drops that wrapper. */
function toolErrorOf(envelope: CliEnvelope): string | undefined {
  const wrapper = isRecord(envelope.data) ? envelope.data : undefined;
  const error = wrapper && isRecord(wrapper.error) ? wrapper.error : undefined;
  const code = error ? asString(error.code) : undefined;
  const message = error ? asString(error.message) : undefined;
  if (!code && !message) return undefined;
  return `${code ?? 'TOOL_ERROR'}${message ? `: ${truncate(redactText(message), 300)}` : ''}`;
}

function normalizeFindings(values: unknown[], max: number): FindingView[] {
  const result: FindingView[] = [];
  for (const value of values) {
    if (!isRecord(value)) continue;
    const ruleId = asString(value.ruleId) ?? 'UNKNOWN';
    const severity = value.severity === 'high' || value.severity === 'medium' || value.severity === 'low'
      ? value.severity : 'low';
    const file = asString(value.file) ?? '(unknown)';
    const message = asString(value.message) ?? asString(value.messageEn) ?? ruleId;
    const capability = value.fixCapability === 'safe-local' ? 'safe-local' as const
      : value.fixCapability === 'manual' ? 'manual' as const : undefined;
    const plan = capability === 'safe-local' ? fixPlanOf(value.fixPlan, file) : undefined;
    result.push({
      ...(asString(value.id) ? { id: asString(value.id) } : {}),
      ...(typeof value.semanticAnchor === 'string' && /^[a-f0-9]{32}$/.test(value.semanticAnchor) ? { semanticAnchor: value.semanticAnchor } : {}),
      ...(Number.isSafeInteger(value.line) && Number(value.line) > 0 ? { line: Number(value.line) } : {}),
      ...(Number.isSafeInteger(value.column) && Number(value.column) > 0 ? { column: Number(value.column) } : {}),
      ruleId,
      severity,
      ...(asNumber(value.confidence) !== undefined ? { confidence: asNumber(value.confidence) } : {}),
      file,
      ...(asNumber(isRecord(value.range) ? value.range.start : undefined) !== undefined
        ? { rangeStart: asNumber(isRecord(value.range) ? value.range.start : undefined) } : {}),
      message: truncate(redactText(message), 1000),
      ...(asString(value.suggestion) ? { suggestion: truncate(redactText(asString(value.suggestion)!), 1000) } : {}),
      ...(capability ? { fixCapability: capability } : {}),
      ...(plan ? { fixPlan: plan } : {}),
    } as FindingView);
    if (result.length >= max) break;
  }
  return result;
}

function fixPlanOf(value: unknown, file: string): FindingView['fixPlan'] | undefined {
  if (!isRecord(value) || !Array.isArray(value.edits) || !value.edits.length) return undefined;
  const first = isRecord(value.edits[0]) ? value.edits[0] : undefined;
  const newText = first ? asString(first.newText) : undefined;
  const expected = first ? asString(first.expectedText) : undefined;
  const preview = newText !== undefined ? (newText ? `插入 ${truncate(redactText(newText), 80)}` : '删除该片段')
    : expected !== undefined ? `删除 ${Math.min(expected.length, 999)} 字符` : undefined;
  const fragments: string[] = [];
  if (value.edits.length <= 4) for (const [index, item] of value.edits.entries()) {
    const before = isRecord(item) && typeof item.expectedText === 'string' ? item.expectedText : undefined;
    const after = isRecord(item) && typeof item.newText === 'string' ? item.newText : undefined;
    // Only show small, complete, redacted excerpts. No source offsets or apply payload are exposed.
    if (before === undefined || after === undefined || before === after ||
        before.length + after.length > 320) { fragments.length = 0; break; }
    const lines = (text: string, prefix: string) =>
      text.length ? redactText(text).split(/\r?\n/).map(line => `${prefix}${line}`) : [];
    fragments.push([`@@ ${index + 1} @@`, ...lines(before, '-'), ...lines(after, '+')].join('\n'));
  }
  return {
    file: asString(value.file) ?? file,
    edits: value.edits.length,
    ...(preview ? { preview } : {}),
    ...(fragments.length ? { diffFragment: fragments.join('\n') } : {}),
  };
}

function normalizeCoverage(report: Record<string, unknown> | undefined, scope: unknown, limit = 20): CoverageView[] {
  const items = Array.isArray(report?.coverage) ? report.coverage : [];
  const coverage: CoverageView[] = [];
  for (const value of items) {
    if (!isRecord(value)) continue;
    const id = asString(value.id) ?? asString(value.label) ?? `coverage-${coverage.length + 1}`;
    coverage.push({
      id,
      label: asString(value.label) ?? asString(value.title) ?? id,
      status: asString(value.status) ?? 'unknown',
      ...(asNumber(value.checkedFiles) !== undefined ? { checked: asNumber(value.checkedFiles) } : {}),
      ...(asNumber(value.totalFiles) !== undefined ? { total: asNumber(value.totalFiles) } : {}),
      ...(Array.isArray(value.missing) ? { missing: value.missing.length } : {}),
    });
    if (coverage.length >= limit) break;
  }
  if (!coverage.length && isRecord(report?.coverageSummary)) {
    const summary = report.coverageSummary;
    coverage.push({
      id: 'coverage',
      label: '工程覆盖',
      status: 'checked',
      ...(asNumber(summary.checked) !== undefined ? { checked: asNumber(summary.checked) } : {}),
      ...(asNumber(summary.total) !== undefined ? { total: asNumber(summary.total) } : {}),
      ...(asNumber(summary.missing) !== undefined ? { missing: asNumber(summary.missing) } : {}),
    });
  }
  if (!coverage.length && Array.isArray(scope) && scope.length) {
    coverage.push({ id: 'scope', label: '扫描范围', status: 'checked', checked: scope.length, total: scope.length, missing: 0 });
  }
  return coverage;
}

const TIMELINE_KINDS = new Set(['scope', 'dimensions', 'findings', 'evidence', 'gaps', 'verification']);
const TIMELINE_STATUS = new Set(['done', 'warn', 'missing']);
const REF_KINDS = new Set(['file', 'sdk', 'input', 'other']);

/**
 * Read the report's reading path without trusting it: unknown steps, statuses
 * and reference kinds are dropped rather than rendered as invented facts.
 */
function normalizeTimeline(report: Record<string, unknown> | undefined): TimelineStepView[] {
  const timeline = isRecord(report?.timeline) ? report!.timeline : undefined;
  const steps = Array.isArray(timeline?.steps) ? timeline!.steps : [];
  const result: TimelineStepView[] = [];
  for (const value of steps) {
    if (!isRecord(value)) continue;
    const kind = asString(value.kind);
    if (!kind || !TIMELINE_KINDS.has(kind)) continue;
    const status = asString(value.status);
    const count = asNumber(value.count);
    if (!status || !TIMELINE_STATUS.has(status) || count === undefined) continue;
    const refs: TimelineRefView[] = [];
    for (const ref of Array.isArray(value.refs) ? value.refs : []) {
      if (!isRecord(ref)) continue;
      const id = asString(ref.id);
      const source = asString(ref.source);
      const refKind = asString(ref.kind);
      if (!id || !source || !refKind || !REF_KINDS.has(refKind)) continue;
      refs.push({ id: truncate(redactText(id), 120), source: truncate(redactText(source), 120),
        kind: refKind as TimelineRefView['kind'] });
      if (refs.length >= 6) break;
    }
    result.push({ id: truncate(asString(value.id) ?? kind, 40), kind, status: status as TimelineStepView['status'],
      count, ...(asNumber(value.total) !== undefined ? { total: asNumber(value.total)! } : {}), refs });
    if (result.length >= 8) break;
  }
  return result;
}

function coverageCounts(coverage: CoverageView[], report: Record<string, unknown> | undefined): { checked: number; total: number; missing: number } {
  const summary = isRecord(report?.coverageSummary) ? report.coverageSummary : undefined;
  const checked = asNumber(summary?.checked) ?? coverage.reduce((sum, item) => sum + (item.checked ?? 0), 0);
  const total = asNumber(summary?.total) ?? coverage.reduce((sum, item) => sum + (item.total ?? 0), 0);
  const missing = asNumber(summary?.missing) ?? coverage.reduce((sum, item) => sum + (item.missing ?? 0), 0);
  return { checked, total, missing };
}

function normalizeStages(report: Record<string, unknown> | undefined): TaskStageView[] {
  const list = Array.isArray(report?.stages) ? report.stages : [];
  return list.slice(0, 6).flatMap(item => {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.status !== 'string') return [];
    return [{ id: item.id.slice(0, 32), status: item.status.slice(0, 24),
      ...(typeof item.detail === 'string' ? { detail: truncate(redactText(item.detail), 160) } : {}) }];
  });
}

function projectOf(root: string, run: Record<string, unknown>): ProjectView {
  const environment = isRecord(run.environment) ? run.environment : {};
  const product = asString(environment.product) ?? undefined;
  const targetApi = asNumber(environment.targetApi);
  return { root, ...(product ? { product } : {}), ...(targetApi !== undefined ? { targetApi } : {}) };
}

function boundedJson(value: unknown, depth = 0): unknown {
  if (depth > 3) return '[truncated]';
  if (typeof value === 'string') return truncate(redactText(value), 500);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  if (Array.isArray(value)) return value.slice(0, 10).map(item => boundedJson(item, depth + 1));
  if (!isRecord(value)) return null;
  return Object.fromEntries(Object.entries(value).slice(0, 20).map(([key, item]) => [key, boundedJson(item, depth + 1)]));
}

function normalizeQualityRun(envelope: CliEnvelope, options: {
  root: string;
  operation: 'scan' | 'govern' | 'deep' | 'device' | 'preflight';
  maxFindings: number;
  scope?: 'file' | 'project';
  fallbackSummary: string;
  details?: Record<string, unknown>;
}): DshResult {
  const payload = payloadOf(envelope);
  const run = isRecord(payload) ? payload : {};
  const report = options.operation === 'scan' ? taskReportOf(envelope, run, 'scan') : isRecord(run.report) ? run.report : undefined;
  const execution = reportExecution(envelope, run, report);
  if (execution === 'cancelled') {
    const result = cancelledTask(envelope, options.operation, options.root);
    if (options.operation === 'scan') {
      result.facts = reportFacts('cancelled', undefined, undefined, [], [], report);
      result.verification = result.facts.verification ?? 'unknown';
    }
    return result;
  }
  const data = isRecord(run.data) ? run.data : undefined;
  const rawFindings = Array.isArray(run.findings) ? run.findings : [];
  const status = settledStatus(execution);
  const coverage = normalizeCoverage(report, options.operation === 'scan' ? undefined : run.scope,
    options.operation === 'scan' ? Infinity : 20);
  if (options.operation === 'scan' && Array.isArray(data?.qualityDimensions)) {
    // Core maps both risk and missing evidence to TaskCoverage.partial. Only the original
    // dimension can distinguish "checked, has findings" from an incomplete check.
    for (const row of coverage) {
      const source = data.qualityDimensions.find(item => isRecord(item) && item.id === row.id);
      if (isRecord(source) && row.status === 'partial' && !row.missing && source.status === 'risk' &&
        Array.isArray(source.checkedFiles) && source.checkedFiles.length &&
        Array.isArray(source.missing) && !source.missing.length) row.status = 'checked';
    }
  }
  if (!coverage.length && options.operation !== 'scan' && Array.isArray(run.scope) && run.scope.length) {
    coverage.push({ id: options.operation, label: options.operation === 'govern' ? '治理范围' : options.operation === 'device' ? '设备任务' : '分析范围',
      status: 'checked', checked: run.scope.length, total: run.scope.length, missing: 0 });
  }
  const coverageSummary = coverageCounts(coverage, report);
  const gaps = gapsOf([envelope.missing, isRecord(envelope.data) ? envelope.data.missing : [], run.missing, run.errors,
    options.operation === 'scan' && isRecord(data?.qualityInputs) ? data.qualityInputs.missing : [],
    Array.isArray(report?.gaps) ? report.gaps.map(gap => isRecord(gap) ? gap.text : gap) : [], toolErrorOf(envelope)]);
  const totalFindings = rawFindings.length;
  const sourceTruncated = (isRecord(envelope.data) && envelope.data.truncated === true) ||
    (isRecord(report?.execution) && report.execution.truncated === true);
  const facts = options.operation === 'scan' ? reportFacts(status, run.findings, sourceTruncated ? undefined : 0,
    coverage, gaps, report, sourceTruncated, execution) : undefined;
  const verification = facts ? facts.verification ?? 'unknown' :
    reportVerification(report, sourceTruncated || status !== 'completed') ?? 'not-run';
  if (facts) {
    const perDimension = Array.isArray(report?.coverage)
      ? report.coverage.flatMap(row => isRecord(row) && Array.isArray(row.missing) ? [row.missing] : []) : [];
    // 先给各维度一个位置，避免单个维度的长清单挤掉真机或最终产物边界。
    const boundaries = gapsOf([perDimension.map(notes => notes[0]), ...perDimension], 8);
    if (boundaries.length) facts.evidenceGaps = boundaries;
    bindScanActions(facts, data?.actionSummary, run.findings, sourceTruncated);
    bindScanScope(facts, run, options.scope);
  }
  const summary = asString(report?.summary) ?? asString(data?.summary) ??
    (facts?.total !== undefined ? `原始发现：${facts.total}` : options.fallbackSummary);
  const findings = normalizeFindings(rawFindings, options.maxFindings);
  const levels = facts ? riskCounts(facts) : {
    findings: totalFindings, ...Object.fromEntries(['high', 'medium', 'low'].map(level =>
      [level, rawFindings.filter(item => isRecord(item) && item.severity === level).length])),
  };
  const stages = normalizeStages(report);
  const excluded = isRecord(data?.excluded) ? boundedJson(data.excluded) : undefined;
  return {
    schemaVersion: 'quallens.dsh-result/1.0', operation: options.operation, status, code: envelope.code,
    summary: truncate(redactText(summary), 2000), project: projectOf(options.root, run),
    ...(facts ? { facts } : {}),
    counts: { ...levels, returned: findings.length, ...(coverage.length ? coverageSummary : {}),
      ...(facts?.total !== undefined ? { rawFindingCount: facts.total } : {}),
      ...(facts?.actionCount !== undefined ? { actionCount: facts.actionCount } : {}),
      ...(isRecord(excluded) && asNumber(excluded.test) !== undefined ? { excludedTest: asNumber(excluded.test)! } : {}),
      ...(isRecord(excluded) && asNumber(excluded.configured) !== undefined ? { excludedConfigured: asNumber(excluded.configured)! } : {}) },
    findings, coverage: coverage.slice(0, 20), timeline: normalizeTimeline(report), ...(stages.length ? { stages } : {}), gaps, items: [], artifacts: [],
    details: {
      runId: asString(run.runId) ?? null,
      taskType: asString(run.taskType) ?? null,
      inputHash: asString(run.inputHash) ?? null,
      scopeCount: Array.isArray(run.scope) ? run.scope.length : 0,
      ...(excluded ? { excluded } : {}),
      ...(options.operation === 'deep' && data ? { data: boundedJson(data) } : {}),
      ...options.details,
    },
    verification, truncated: sourceTruncated || totalFindings > findings.length || coverage.length > 20,
    nextActions: gaps.length ? ['补齐 gaps 后重试'] :
      findings.length ? ['打开 artifact 查看完整结果，或缩小范围后重试'] :
        ['未发现问题不等于通过；确认覆盖范围和缺口'],
  };
}

function riskCounts(facts: ReportFacts): Record<string, number> {
  const counts: Record<string, number> = {};
  if (facts.total !== undefined) counts.findings = facts.total;
  for (const key of ['high', 'medium', 'low', 'safeLocal', 'manual', 'plannedCrossFile', 'none'] as const)
    if (facts[key] !== undefined) counts[key] = facts[key];
  return counts;
}

export function normalizeScan(envelope: CliEnvelope, options: { root: string; maxFindings: number; scope?: 'file' | 'project' }): DshResult {
  return normalizeQualityRun(envelope, {
    root: options.root, operation: 'scan', maxFindings: options.maxFindings, ...(options.scope ? { scope: options.scope } : {}),
    fallbackSummary: '扫描未返回可核实的发现总数',
  });
}

export function normalizeGovern(envelope: CliEnvelope, options: { root: string; operation: string; maxFindings: number }): DshResult {
  return normalizeQualityRun(envelope, {
    root: options.root, operation: 'govern', maxFindings: options.maxFindings,
    fallbackSummary: `治理 · ${options.operation}`, details: { operation: options.operation },
  });
}

export function normalizeDeep(envelope: CliEnvelope, options: { root: string; operation: string; maxFindings: number }): DshResult {
  return normalizeQualityRun(envelope, {
    root: options.root, operation: 'deep', maxFindings: options.maxFindings,
    fallbackSummary: `深度分析 · ${options.operation}`, details: { operation: options.operation },
  });
}

/** Read-only preflight: code/design/AppGallery/fault evidence summary; never an official audit result. */
export function normalizePreflight(envelope: CliEnvelope, options: { root: string; maxFindings: number; product?: string }): DshResult {
  const payload = payloadOf(envelope);
  const wrapper = isRecord(payload) && isRecord(payload.run) ? payload.run : payload;
  const inner: CliEnvelope = isRecord(wrapper) && isRecord(wrapper.report)
    ? { ...envelope, data: { data: wrapper } } : envelope;
  const result = normalizeQualityRun(inner, {
    root: options.root, operation: 'preflight', maxFindings: options.maxFindings,
    fallbackSummary: '发布前体检汇总（不伪造官方体检或审核结论）',
  });
  return { ...result, details: { ...result.details, ...(options.product ? { product: options.product } : {}), boundary: 'not-official-audit' } };
}

/** Design device evidence merge: validates evidence identity through the shared design preview core. */
export function normalizeDesignEvidence(envelope: CliEnvelope, options: {
  root: string; maxFindings: number; evidence: string; contract?: string; pages?: string[];
}): DshResult {
  if (envelope.status === 'cancelled') return cancelledTask(envelope, 'design_evidence', options.root);
  const base = normalizeDesignReview(envelope, options);
  return {
    ...base, operation: 'design_evidence',
    details: { ...base.details, evidence: options.evidence, ...(options.contract ? { contract: options.contract } : {}),
      boundary: 'evidence-merge-does-not-replace-screen-reader-focus-contrast' },
    nextActions: base.gaps.length ? ['补齐设备证据或合同缺口后重试；证据不匹配时不升级为已覆盖']
      : ['设备证据已读取；仍不替代读屏、焦点、对比度与真机人工验证'],
  };
}

/** Skill/Agent material preflight: static checklist only; never executes the skill or claims audit pass. */
export function normalizeSkillPreflight(envelope: CliEnvelope, options: { root: string; path: string; maxFindings: number }): DshResult {
  const payload = payloadOf(envelope);
  const record = isRecord(payload) ? payload : {};
  const rawFindings = Array.isArray(record.findings) ? record.findings : [];
  const findings = normalizeFindings(rawFindings, options.maxFindings);
  const missing = gapsOf([envelope.missing, record.missing, record.errors]);
  const status = statusOf(envelope, record);
  const skillReview = isRecord(record.details) && isRecord(record.details.skillReview) ? record.details.skillReview : {};
  const scope = Array.isArray(record.scope) ? record.scope.slice(0, 20).map(item => String(item)) : [];
  const summary = asString(record.summary) ?? (status === 'completed' ? 'Skill 静态预检完成' : 'Skill 静态预检不完整');
  return {
    schemaVersion: 'quallens.dsh-result/1.0', operation: 'skill_preflight', status, code: envelope.code,
    summary: truncate(redactText(summary), 2000), project: { root: options.root },
    counts: { findings: rawFindings.length, returned: findings.length, missing: missing.length,
      skills: asNumber(skillReview.skills) ?? 0, agentCards: asNumber(skillReview.agentCards) ?? 0, scope: scope.length },
    findings, coverage: [], gaps: missing, items: [], artifacts: [],
    details: { path: options.path, skillReview: boundedJson(skillReview), scope: boundedJson(scope),
      conclusion: 'not-reviewed', boundary: 'preflight-only-no-skill-execution' },
    verification: 'not-run', truncated: rawFindings.length > findings.length,
    nextActions: missing.length ? ['补齐 Skill/Agent 材料后重跑预检']
      : findings.length ? ['修复预检发现后重跑；预检不构成审核结论']
        : ['预检通过不构成审核结论；仍需人工核对上架要求与权限边界'],
  };
}

/** Fault rule preflight: catalog matching only; never diagnoses or selects a root cause. */
export function normalizeFaultPreflight(envelope: CliEnvelope, options: {
  root: string; query?: string; classification?: string; maxFindings: number;
}): DshResult {
  const payload = payloadOf(envelope);
  const record = isRecord(payload) ? payload : {};
  const rawItems = Array.isArray(record.items) ? record.items : [];
  const query = (options.query ?? '').trim().toLowerCase();
  const matched = rawItems.filter(item => {
    if (!isRecord(item)) return false;
    if (options.classification && item.classification !== options.classification) return false;
    if (!query) return true;
    return `${String(item.id ?? '')} ${String(item.heading ?? '')} ${String(item.classification ?? '')}`.toLowerCase().includes(query);
  });
  const items = matched.slice(0, 20).flatMap(item => isRecord(item) && asString(item.id)
    ? [{ id: String(item.id), title: asString(item.heading) ?? String(item.id),
      ...(asString(item.source) ? { source: asString(item.source) } : {}) }] : []);
  const total = asNumber(record.total) ?? rawItems.length;
  const status = statusOf(envelope, record);
  const gaps = gapsOf([envelope.missing, record.missing,
    query && !items.length ? [`规则目录未匹配查询：${options.query}`] : [],
    total > rawItems.length ? [`规则目录仅返回前 ${rawItems.length}/${total} 条，未证明全量适用`] : []]);
  return {
    schemaVersion: 'quallens.dsh-result/1.0', operation: 'fault_preflight', status, code: envelope.code,
    summary: `故障规则预检 · ${items.length}/${total} 条候选（只列目录依据，不构成诊断或根因）`,
    project: { root: options.root },
    counts: { total, returned: items.length, matched: items.length, missing: gaps.length },
    findings: [], coverage: [], gaps, items, artifacts: [],
    details: { query: options.query ?? null, classification: options.classification ?? null,
      version: asString(record.version) ?? null, sourceHash: asString(record.sourceHash) ?? null,
      catalogCounts: boundedJson(record.counts), conclusion: 'not-diagnosis' },
    verification: 'not-run', truncated: total > rawItems.length || matched.length > items.length,
    nextActions: ['在既有故障诊断中结合日志与版本核验规则适用性；本预检不选择根因'],
  };
}

export interface TaskProgressView {
  taskId: string; operation: string; projectRoot: string; startedAt: string; elapsedMs: number; status: 'running' | 'cancelling';
}

/** Task progress/cancel for the current project's active read-only CLI calls. */
export function normalizeTask(input: {
  action: 'progress' | 'cancel'; root: string; tasks: TaskProgressView[];
  taskId?: string; cancelRequested?: boolean; reason?: string;
}): DshResult {
  const active = input.tasks.slice(0, 20);
  const lines = active.map(task => `${task.taskId} · ${task.operation} · ${task.status} · ${task.elapsedMs}ms`);
  if (input.action === 'cancel') {
    const ok = input.cancelRequested === true;
    return {
      schemaVersion: 'quallens.dsh-result/1.0', operation: 'task', status: ok ? 'completed' : 'failed',
      code: ok ? 'CANCEL_REQUESTED' : input.reason ?? 'TASK_NOT_FOUND',
      summary: ok ? `已请求取消当前工程只读任务 ${input.taskId}，正在等待执行结束` : `未找到当前工程的可取消只读任务 ${input.taskId ?? ''}`.trim(),
      project: { root: input.root }, counts: { active: active.length }, findings: [], coverage: [],
      gaps: ok ? [] : [input.reason ?? 'TASK_NOT_FOUND'], items: [], artifacts: [],
      details: { action: 'cancel', taskId: input.taskId ?? null, cancelRequested: ok, ...(ok ? { taskStatus: 'cancelling' } : {}),
        ...(input.reason ? { reason: input.reason } : {}) },
      verification: 'not-run', truncated: false,
      nextActions: ok ? ['等待原任务返回取消结果'] : ['先用 progress 查看当前工程活动任务'],
    };
  }
  return {
    schemaVersion: 'quallens.dsh-result/1.0', operation: 'task', status: 'completed', code: 'OK',
    summary: active.length ? `当前工程有 ${active.length} 个活动只读任务` : '当前工程没有活动只读任务',
    project: { root: input.root }, counts: { active: active.length }, findings: [], coverage: [], gaps: [],
    items: active.map(task => ({ id: task.taskId, title: `${task.operation} · ${task.elapsedMs}ms`, source: task.status })),
    ...(lines.length ? { text: lines.join('\n') } : {}), artifacts: [],
    details: { action: 'progress', boundary: 'read-only-active-calls-only' },
    verification: 'not-run', truncated: input.tasks.length > active.length,
    nextActions: active.length ? ['取消时传入当前工程内的 taskId；取消不保证回滚已发生的外部副作用'] : [],
  };
}

export function normalizeDiagnose(envelope: CliEnvelope, options: { root: string; maxFindings: number }): DshResult {
  const payload = payloadOf(envelope);
  const report = isRecord(payload) ? payload : {};
  const taskReport = taskReportOf(envelope, report, 'diagnosis');
  const execution = reportExecution(envelope, report, taskReport);
  if (execution === 'cancelled') {
    const result = cancelledTask(envelope, 'diagnose', options.root);
    result.facts = reportFacts('cancelled', undefined, undefined, [], [], taskReport);
    result.verification = result.facts.verification ?? 'unknown';
    return result;
  }
  const rawFindings = Array.isArray(report.findings) ? report.findings : [];
  const findings = normalizeFindings(rawFindings, options.maxFindings);
  const coverage = normalizeCoverage(report, report.scope, Infinity);
  const status = settledStatus(execution);
  const gaps = gapsOf([envelope.missing, isRecord(envelope.data) ? envelope.data.missing : [], report.missing, report.errors, toolErrorOf(envelope),
    Array.isArray(taskReport?.gaps) ? taskReport.gaps.map(gap => isRecord(gap) ? gap.text : gap) : []]);
  const totalFindings = rawFindings.length;
  const truncation = isRecord(report.truncation) ? report.truncation : {};
  const transportTruncated = isRecord(envelope.data) && envelope.data.truncated === true;
  const truncated = Object.values(truncation).some(value => asNumber(value) !== undefined && asNumber(value)! > 0) || transportTruncated ||
    (isRecord(taskReport?.execution) && taskReport.execution.truncated === true);
  const summary = asString(taskReport?.summary) ?? `聚合诊断 · ${status}`;
  const facts = reportFacts(status, report.findings, transportTruncated ? undefined : truncation.findings,
    coverage, gaps, taskReport, truncated, execution);
  const verification = facts.verification ?? 'unknown';
  const product = asString(report.product);
  const crashCoverage = Array.isArray(report.coverage)
    ? report.coverage.find(item => isRecord(item) && item.id === 'crash') : undefined;
  const fault = isRecord(crashCoverage) && isRecord(crashCoverage.summary) ? crashCoverage.summary : undefined;
  return {
    schemaVersion: 'quallens.dsh-result/1.0', operation: 'diagnose', status, code: envelope.code,
    summary: truncate(redactText(summary), 2000),
    project: { root: options.root, ...(product ? { product } : {}) },
    facts,
    counts: { ...riskCounts(facts), returned: findings.length,
      checks: coverage.length, checked: coverage.filter(item => item.status === 'completed').length,
      incomplete: coverage.filter(item => item.status === 'incomplete').length,
      skipped: coverage.filter(item => item.status === 'skipped').length, missing: gaps.length },
    findings, coverage: coverage.slice(0, 20), timeline: normalizeTimeline(taskReport), gaps, items: [], artifacts: [],
    details: {
      policy: asString(report.policy) ?? null,
      modelPolicy: asString(report.modelPolicy) ?? null,
      truncation: boundedJson(truncation),
      coverage: coverage.slice(0, 20).map(item => ({ id: item.id, status: item.status, missing: item.missing ?? 0 })),
      ...(fault ? { fault: { assurance: asString(fault.assurance) ?? null,
        location: boundedJson(fault.location), repairPlan: boundedJson(fault.repairPlan),
        ...(isRecord(fault.staticRescan) ? { staticRescan: boundedJson(fault.staticRescan) } : {}),
        ...(isRecord(fault.evidenceSupplement) ? { evidenceSupplement: boundedJson(fault.evidenceSupplement) } : {}),
        ...(isRecord(fault.freezeSupplement) ? { freezeSupplement: boundedJson(fault.freezeSupplement) } : {}) } } : {}),
    },
    verification, truncated: truncated || totalFindings > findings.length || coverage.length > 20,
    nextActions: gaps.length ? ['补齐 gaps 后重试，或改用单项工具查看详情'] :
      ['可继续使用 quallens_scan、quallens_govern 或 quallens_deep 查看单项详情'],
  };
}

function artifactViews(values: unknown, exported: unknown): ArtifactView[] {
  const result: ArtifactView[] = [];
  const seen = new Set<string>();
  const add = (path: string | undefined, role: ArtifactView['role'], contentHash?: string, bytes?: number) => {
    if (!path || seen.has(path) || result.length >= 40) return;
    seen.add(path);
    result.push({ role, path, ...(contentHash ? { contentHash } : {}), ...(bytes !== undefined ? { bytes } : {}) });
  };
  if (Array.isArray(values)) {
    for (const value of values) {
      if (!isRecord(value)) continue;
      const path = asString(value.path);
      const role = ['manifest', 'markdown', 'html', 'json'].includes(String(value.role)) ? 'report' : 'other';
      add(path, role, asString(value.contentHash), asNumber(value.bytes));
    }
  }
  if (Array.isArray(exported)) for (const value of exported) add(asString(value), 'other');
  return result;
}

function qualityRunOf(value: unknown): Record<string, unknown> | undefined {
  if (isRecord(value) && typeof value.runId === 'string' && Array.isArray(value.findings)) return value;
  if (isRecord(value) && isRecord(value.data) && typeof value.data.runId === 'string') return value.data;
  return undefined;
}

export function normalizeDesignReview(envelope: CliEnvelope, options: { root: string; maxFindings: number; pages?: string[] }): DshResult {
  if (envelope.status === 'cancelled') return cancelledTask(envelope, 'design_review', options.root);
  const payload = payloadOf(envelope);
  const data = isRecord(payload) ? payload : {};
  const audit = isRecord(data.audit) ? data.audit : {};
  const profile = isRecord(data.profile) ? data.profile : {};
  const auditSummary = isRecord(audit.summary) ? audit.summary : {};
  const report = isRecord(data.report) ? data.report : undefined;
  const rawFindings = Array.isArray(data.findings) ? data.findings : [];
  const findings = normalizeFindings(rawFindings, options.maxFindings);
  const coverage = normalizeCoverage({ coverage: audit.coverage }, []);
  const groups = Array.isArray(audit.groups) ? audit.groups : [];
  const recommendations = Array.isArray(audit.recommendations) ? audit.recommendations : [];
  const pages = Array.isArray(profile.pages) ? profile.pages : [];
  const components = Array.isArray(profile.components) ? profile.components : [];
  const selection = isRecord(profile.pageSelection) ? profile.pageSelection : {};
  const unmatched = Array.isArray(selection.unmatched) ? selection.unmatched.filter((page): page is string => typeof page === 'string') : [];
  const requested = options.pages, echoed = selection.requested, matched = selection.matched;
  const confirmed = requested && Array.isArray(echoed) && echoed.length === requested.length &&
    requested.every(page => echoed.includes(page)) && Array.isArray(matched) &&
    matched.every(file => typeof file === 'string' && file.trim()) && Array.isArray(selection.unmatched) &&
    selection.unmatched.every(page => typeof page === 'string' && requested.includes(page));
  const scopeGap = requested === undefined ? undefined : !requested.length ? '页面筛选为空，未确认审阅范围' :
    !confirmed ? `报告未确认请求页面：${requested.join(', ')}` :
    !matched.length ? `没有命中请求页面：${requested.join(', ')}` : undefined;
  const execution = reportStatus(envelope, data, report);
  const gaps = gapsOf([data.missing, envelope.missing, audit.missing, unmatched.map(page => `未匹配请求页面：${page}`), scopeGap,
    Array.isArray(report?.gaps) ? report.gaps.map(gap => isRecord(gap) ? gap.text : gap) : []]);
  const status = execution === 'completed' && (scopeGap || unmatched.length) ? 'incomplete' : execution;
  const summary = asString(data.summary) ?? `设计审阅 · ${status}`;
  const product = asString(profile.product);
  return {
    schemaVersion: 'quallens.dsh-result/1.0', operation: 'design_review', status,
    code: status === 'incomplete' && envelope.code === 'OK' ? 'INCOMPLETE' : envelope.code,
    summary: truncate(redactText(summary), 2000),
    project: { root: options.root, ...(product ? { product } : {}) },
    counts: { findings: asNumber(auditSummary.rawFindingCount) ?? asNumber(audit.findings) ?? rawFindings.length, returned: findings.length,
      groups: groups.length, recommendations: recommendations.length,
      pages: asNumber(profile.pages) ?? pages.length, components: asNumber(profile.components) ?? components.length,
      checkedFiles: asNumber(audit.checkedFiles) ?? 0, missing: gaps.length },
    findings, coverage, gaps, items: [], artifacts: artifactViews(data.artifacts, data.exported),
    details: {
      profile: boundedJson(profile),
      audit: {
        checkedFiles: asNumber(audit.checkedFiles) ?? 0,
        dimensions: boundedJson(audit.dimensions),
        summary: boundedJson(audit.summary),
        groups: groups.slice(0, 10).map(group => boundedJson(group)),
        recommendations: boundedJson(recommendations.slice(0, 10)),
        verification: boundedJson(audit.verification),
      },
      theme: boundedJson(data.theme),
      artifactsRoot: asString(data.artifactsRoot) ?? null,
    },
    verification: 'not-run', truncated: rawFindings.length > findings.length || groups.length > 10,
    nextActions: gaps.length ? ['补齐设计审阅缺口后重试'] :
      groups.length ? ['按 P0/P1 优先整改，并在真机、读屏、对比度与字体缩放下复检'] :
        ['未发现设计问题不等于通过；确认覆盖页面、设备和运行验证'],
  };
}

export function normalizeAppGallery(envelope: CliEnvelope, options: {
  root: string; action: 'check' | 'rules' | 'rule'; maxFindings: number;
}): DshResult {
  const payload = payloadOf(envelope);
  const outer = isRecord(payload) ? payload : {};
  // `appgallery check` wraps the run as `{ ...toolResult, data: run, exported }`;
  // payloadOf already unwrapped one level, so the wrapper still owns exported paths.
  const wrapper = isRecord(envelope.data) ? envelope.data : {};
  if (options.action !== 'check') {
    const rawItems = Array.isArray(payload) ? payload :
      Array.isArray(outer.rules) ? outer.rules : Array.isArray(outer.items) ? outer.items : [];
    const items = rawItems.slice(0, 20).flatMap(value => {
      if (!isRecord(value)) return [];
      const id = asString(value.id);
      if (!id) return [];
      return [{ id, title: asString(value.title) ?? asString(value.heading) ?? id,
        ...(asString(value.dimension) ? { source: asString(value.dimension) } : {}),
        ...(asString(value.snippet) ? { snippet: truncate(redactText(asString(value.snippet)!), 300) } : {}) }];
    });
    const status = statusOf(envelope, outer);
    const gaps = gapsOf([envelope.missing, outer.missing]);
    return {
      schemaVersion: 'quallens.dsh-result/1.0', operation: 'appgallery', status, code: envelope.code,
      summary: `上架审核规则 · ${items.length} 条`, project: { root: options.root },
      counts: { total: asNumber(outer.total) ?? rawItems.length, returned: items.length }, findings: [], coverage: [], gaps, items,
      artifacts: [], details: { action: options.action }, verification: 'not-run', truncated: rawItems.length > items.length,
      nextActions: items.length ? [] : ['尝试其他规则查询'],
    };
  }
  const run = qualityRunOf(outer) ?? qualityRunOf(outer.data);
  const app = run && isRecord(run.data) ? run.data : {};
  const report = run && isRecord(run.report) ? run.report : undefined;
  const rawFindings = run && Array.isArray(run.findings) ? run.findings : [];
  const findings = normalizeFindings(rawFindings, options.maxFindings);
  const summaryCounts = isRecord(app.summary) ? app.summary : {};
  const review = isRecord(app.review) ? app.review : {};
  const groups = isRecord(review.groups) ? review.groups : {};
  const groupCounts = Object.fromEntries(Object.entries(groups).map(([key, value]) => [key, Array.isArray(value) ? value.length : 0]));
  const coverage = run ? normalizeCoverage(report, run.scope) : [];
  if (!coverage.length && Array.isArray(app.dimensions)) {
    for (const value of app.dimensions.slice(0, 20)) {
      if (!isRecord(value)) continue;
      coverage.push({ id: asString(value.id) ?? `dimension-${coverage.length + 1}`,
        label: asString(value.title) ?? asString(value.id) ?? 'dimension',
        status: asString(value.status) ?? 'unknown',
        ...(Array.isArray(value.findingIds) ? { checked: value.findingIds.length } : {}),
        ...(Array.isArray(value.missing) ? { missing: value.missing.length } : {}) });
    }
  }
  const status = run ? statusOf(envelope, run) : statusOf(envelope, outer);
  const gaps = gapsOf([run?.missing, app.missing, app.scanGaps,
    Array.isArray(report?.gaps) ? report.gaps.map(gap => isRecord(gap) ? gap.text : gap) : [], envelope.missing]);
  const summary = asString(report?.summary) ?? `上架预检 · ${status}`;
  const reportArtifact = run && isRecord(run.data) && isRecord(run.data.reportArtifact) ? run.data.reportArtifact : undefined;
  const exported = Array.isArray(wrapper.exported) ? wrapper.exported : Array.isArray(outer.exported) ? outer.exported : [];
  return {
    schemaVersion: 'quallens.dsh-result/1.0', operation: 'appgallery', status, code: envelope.code,
    summary: truncate(redactText(summary), 2000), project: { root: options.root },
    counts: { findings: rawFindings.length, returned: findings.length,
      high: asNumber(summaryCounts.high) ?? 0, medium: asNumber(summaryCounts.medium) ?? 0,
      low: asNumber(summaryCounts.low) ?? 0, manual: asNumber(summaryCounts.manual) ?? 0,
      blockers: asNumber(summaryCounts.blockers) ?? 0, gaps: asNumber(summaryCounts.gaps) ?? gaps.length,
      compliant: asNumber(summaryCounts.compliant) ?? 0, nonCompliant: asNumber(summaryCounts.nonCompliant) ?? 0,
      missing: asNumber(summaryCounts.missing) ?? 0, triggeredRules: asNumber(summaryCounts.triggeredRules) ?? 0 },
    findings, coverage, gaps, items: [],
    artifacts: artifactViews([...(Array.isArray(wrapper.artifacts) ? wrapper.artifacts : []),
      ...(reportArtifact ? [reportArtifact] : [])], exported),
    details: { action: 'check', review: asString(review.state) ?? null, groups: groupCounts,
      scanScope: boundedJson(app.scanScope), ai: isRecord(app.ai) ? asString(app.ai.status) ?? null : null,
      truncated: wrapper.truncated === true, exported: exported.length },
    verification: 'not-run', truncated: wrapper.truncated === true || rawFindings.length > findings.length,
    nextActions: (asNumber(summaryCounts.materialGaps) ?? groupCounts.materialGap ?? 0) > 0 ? ['补齐材料缺口后重试'] :
      (asNumber(summaryCounts.manual) ?? groupCounts.manual ?? 0) > 0 ? ['完成人工核对项'] :
        (asNumber(summaryCounts.nonCompliant) ?? 0) > 0 ? ['按证据和建议整改后重试'] :
          ['上架预检完成不等于华为审核通过；仍需人工提审'],
  };
}

export function normalizeAssets(envelope: CliEnvelope, options: { root: string; action: 'poster' | 'validate'; maxFindings: number }): DshResult {
  if (envelope.status === 'cancelled') return cancelledTask(envelope, 'assets', options.root);
  const payload = payloadOf(envelope);
  const data = isRecord(payload) ? payload : {};
  const validation = isRecord(data.validation) ? data.validation : {};
  const variants = Array.isArray(data.variants) ? data.variants : [];
  const rawFindings = Array.isArray(data.findings) ? data.findings : [];
  const findings = normalizeFindings(rawFindings, options.maxFindings);
  const missing = Array.isArray(validation.missing) ? validation.missing : [];
  const status = reportStatus(envelope, data);
  const gaps = gapsOf([envelope.missing, isRecord(envelope.data) ? envelope.data.missing : [], data.missing, missing, toolErrorOf(envelope)]);
  const receipt = posterValidation({ ...validation, missing: gaps }, status);
  const checked = Object.values(receipt.checks).filter(check => check === 'passed' || check === 'failed').length;
  const summary = asString(data.summary) ?? `发布素材 · ${status}`;
  return {
    schemaVersion: 'quallens.dsh-result/1.0', operation: 'assets', status, code: envelope.code,
    summary: truncate(redactText(summary), 2000), project: { root: options.root },
    counts: { findings: rawFindings.length, returned: findings.length, variants: variants.length,
      artifacts: Array.isArray(data.artifacts) ? data.artifacts.length : 0,
      exported: Array.isArray(data.exported) ? data.exported.length : 0, missing: gaps.length,
      checked, total: POSTER_CHECKS.length },
    findings, coverage: [{ id: 'assets', label: '素材校验', status: receipt.status === 'passed' ? 'checked' : receipt.status,
      checked, total: POSTER_CHECKS.length, missing: gaps.length }],
    gaps, items: [], artifacts: artifactViews(data.artifacts, data.exported),
    details: { action: options.action, validation: { ...boundedJson(validation) as Record<string, unknown>, missing: gaps }, spec: boundedJson(data.spec),
      artifactsRoot: asString(data.artifactsRoot) ?? null, variants: boundedJson(variants.slice(0, 10)) },
    verification: 'not-run', truncated: rawFindings.length > findings.length || variants.length > 10,
    nextActions: gaps.length || receipt.status === 'failed' ? ['修复素材规格或补齐截图后重试'] :
      Array.isArray(data.exported) && data.exported.length ? ['打开导出目录检查 SVG/PNG 与上传清单'] :
        ['使用 poster 并指定 output 以导出海报与上传清单'],
  };
}

export function normalizeDevice(envelope: CliEnvelope, options: {
  action: 'list' | 'emulator_list' | 'capture' | 'logs' | 'crash_collect' | 'crash_analyze' | 'emulator_start' | 'emulator_stop';
  root: string; maxFindings: number;
}): DshResult {
  const payload = payloadOf(envelope);
  const record = isRecord(payload) ? payload : {};
  // A denied or unavailable DSH approval never reaches the CLI; say so instead of
  // projecting an empty device payload as if an action had run.
  if (envelope.status === 'requiresApproval') {
    const gaps = gapsOf([envelope.missing]);
    return {
      schemaVersion: 'quallens.dsh-result/1.0', operation: 'device', status: 'requiresApproval', code: envelope.code,
      summary: '设备操作未执行 · 待批准', project: { root: options.root },
      counts: { missing: gaps.length }, findings: [], coverage: [], gaps, items: [], artifacts: [],
      details: { action: options.action, executed: false }, verification: 'not-run', truncated: false,
      nextActions: ['在 DSH 中批准后重试；拒绝或缺少审批能力时不会执行设备命令'],
    };
  }
  if (options.action === 'capture') {
    const files = Array.isArray(record.files) ? record.files : [];
    const items = files.slice(0, 20).flatMap((value, index) => {
      if (!isRecord(value) || typeof value.file !== 'string') return [];
      const kind = asString(value.kind);
      const name = value.file.split(/[\\/]/).pop() ?? `capture-${index + 1}`;
      return [{ id: value.file, title: truncate(redactText(name), 120),
        ...(kind ? { source: kind } : {}),
        ...(asNumber(value.bytes) !== undefined ? { snippet: `${asNumber(value.bytes)} bytes` } : {}) }];
    });
    const images = items.filter(item => /\.(png|jpe?g)$/i.test(item.id));
    const gaps = gapsOf([envelope.missing, record.missing,
      images.length ? undefined : '没有抓到截图；确认模拟器已启动或真机已连接',
      images.length && images.length < 3 ? `只抓到 ${images.length} 张；AppGallery 每设备需要 3–10 页，请用 labels 指定页面入口` : undefined]);
    const directory = asString(record.directory);
    return {
      schemaVersion: 'quallens.dsh-result/1.0', operation: 'device', status: statusOf(envelope, record), code: envelope.code,
      summary: `设备抓图 · ${images.length} 张${directory ? ` · ${directory}` : ''}`, project: { root: options.root },
      counts: { files: items.length, images: images.length, missing: gaps.length },
      findings: [], coverage: [], gaps, items,
      artifacts: artifactViews(files.map(value => isRecord(value) && typeof value.file === 'string'
        ? { path: value.file, role: 'other', bytes: asNumber(value.bytes) } : value), []),
      details: { action: 'capture', directory: directory ?? null, device: boundedJson(record.device),
        files: boundedJson(files.slice(0, 20)) },
      verification: 'not-run', truncated: files.length > 20,
      nextActions: images.length >= 3
        ? ['把返回的图片路径作为 quallens_assets 的 shots 生成海报']
        : ['用 labels 指定至少 2 个页面入口，补足每设备 3–10 页'],
    };
  }
  if (options.action === 'list' || options.action === 'emulator_list') {
    const rawItems = Array.isArray(payload) ? payload :
      Array.isArray(record.devices) ? record.devices : Array.isArray(record.instances) ? record.instances : [];
    const items = rawItems.slice(0, 20).flatMap(value => {
      if (!isRecord(value)) return [];
      const id = asString(value.serial) ?? asString(value.id) ?? asString(value.name);
      if (!id) return [];
      const kind = asString(value.kind) ?? asString(value.status);
      const type = asString(value.deviceType);
      return [{ id, title: asString(value.name) ?? asString(value.model) ?? id,
        source: [kind, type].filter(Boolean).join(' · ') || undefined,
        ...(asString(value.apiVersion) ?? asString(value.softwareVersion)
          ? { snippet: [asString(value.model), asString(value.apiVersion), asString(value.softwareVersion)].filter(Boolean).join(' · ') }
          : {}) }];
    });
    // The listing carries identity only; say so instead of letting a reader
    // assume the device matrix was verified.
    const versioned = rawItems.some(value => isRecord(value) && (value.apiVersion ?? value.softwareVersion));
    const listGaps = gapsOf([envelope.missing,
      versioned ? undefined : '设备型号/API 版本未回传；判断 API 兼容性请在工程侧核对 target/compatible API']);
    return {
      schemaVersion: 'quallens.dsh-result/1.0', operation: 'device', status: statusOf(envelope, record), code: envelope.code,
      summary: `${options.action === 'list' ? '设备列表' : '模拟器列表'} · ${items.length}`,
      project: { root: options.root },
      counts: { total: rawItems.length, returned: items.length, missing: listGaps.length },
      findings: [], coverage: [], gaps: listGaps, items,
      artifacts: [], details: { action: options.action }, verification: 'not-run', truncated: rawItems.length > items.length,
      nextActions: items.length ? [] : ['连接设备或启动模拟器后重试'],
    };
  }
  if (options.action === 'logs') {
    const evidence = isRecord(record.evidence) ? record.evidence : {};
    const text = truncate(redactText(asString(evidence.result) ?? asString(record.text) ?? ''), 12000);
    const gaps = gapsOf([evidence.missing, record.missing, envelope.missing]);
    return {
      schemaVersion: 'quallens.dsh-result/1.0', operation: 'device', status: statusOf(envelope, record), code: envelope.code,
      summary: `设备日志 · ${statusOf(envelope, record)}`, project: { root: options.root },
      counts: { bytes: text.length, lines: text ? text.split('\n').length : 0, missing: gaps.length },
      findings: [], coverage: [], gaps, items: [],
      ...(text ? { text } : {}), artifacts: [],
      details: { action: 'logs', source: asString(evidence.source) ?? null,
        contentHash: asString(evidence.contentHash) ?? null,
        durationMs: asNumber(record.durationMs) ?? null },
      verification: 'not-run', truncated: text.endsWith('…'),
      nextActions: gaps.length ? ['补齐设备/日志采集条件后重试'] : ['空日志不证明应用无故障；结合现场复现'],
    };
  }
  if (options.action === 'crash_analyze') {
    const report = isRecord(record.report) ? record.report : undefined;
    const error = asString(record.error);
    const gaps = gapsOf([envelope.missing, record.missing, error ? [error] : []]);
    const top = report && isRecord(report.topProjectFrame) ? report.topProjectFrame : undefined;
    const findings: FindingView[] = [];
    const topFile = top ? asString(top.file) : undefined;
    if (top && topFile) {
      findings.push({
        ruleId: 'CRASH-TOP-PROJECT-FRAME', severity: 'high', file: topFile,
        ...(asNumber(top.line) !== undefined ? { line: asNumber(top.line) } : {}),
        ...(asNumber(top.column) !== undefined ? { column: asNumber(top.column) } : {}),
        message: truncate(redactText(asString(top.raw) ?? '崩溃栈定位到工程代码'), 1000),
      });
    }
    const threads = report && Array.isArray(report.threads) ? report.threads : [];
    const hotspots = report && Array.isArray(report.hotspots) ? report.hotspots : [];
    const items = hotspots.slice(0, 10).flatMap((value, index) => {
      if (!isRecord(value)) return [];
      const title = asString(value.title) ?? asString(value.frame) ?? asString(value.name) ?? asString(value.message);
      if (!title) return [];
      const snippet = asString(value.summary) ?? asString(value.reason) ?? asString(value.raw);
      return [{ id: asString(value.id) ?? `hotspot-${index + 1}`, title: truncate(redactText(title), 200),
        ...(snippet ? { snippet: truncate(redactText(snippet), 300) } : {}) }];
    });
    const frames = threads.slice(0, 1).flatMap(value => {
      if (!isRecord(value) || !Array.isArray(value.frames)) return [];
      return value.frames.slice(0, 40).flatMap(frame => isRecord(frame) && asString(frame.raw) ? [asString(frame.raw)!] : []);
    });
    const stack = frames.length ? truncate(redactText(frames.join('\n')), 6000) : undefined;
    const logType = report ? asString(report.logType) ?? 'unknown' : 'unknown';
    const subtype = report ? asString(report.subtype) : undefined;
    // Zero frames is a missing evidence, not a clean result: the reader must not
    // read "0 帧" as "没有栈问题".
    const frameGap = frames.length ? undefined : '未解析出栈帧（0 帧）；该日志可能不是崩溃线程，或格式不受支持';
    const crashGaps = frameGap ? gapsOf([...gaps, frameGap]) : gaps;
    return {
      schemaVersion: 'quallens.dsh-result/1.0', operation: 'device', status: statusOf(envelope, record), code: envelope.code,
      summary: report ? `崩溃分析 · ${logType}${subtype ? `/${subtype}` : ''} · ${threads.length} 线程`
        : `崩溃分析 · ${statusOf(envelope, record)}`,
      project: { root: options.root },
      counts: { threads: threads.length, hotspots: hotspots.length, frames: frames.length, missing: crashGaps.length },
      findings, coverage: [], gaps: crashGaps, items,
      ...(stack ? { text: stack } : {}), artifacts: [],
      details: { action: 'crash_analyze', source: asString(record.source) ?? null, path: asString(record.path) ?? null,
        mode: asString(record.mode) ?? null, logType: report ? logType : null, subtype: subtype ?? null,
        identify: boundedJson(report?.identify), summary: boundedJson(report?.summary),
        topProjectFrame: top ? boundedJson({ raw: asString(top.raw) ?? null, file: topFile ?? null,
          line: asNumber(top.line) ?? null, column: asNumber(top.column) ?? null }) : null,
        exitCode: asNumber(record.exitCode) ?? null, toolchainIdentity: asString(record.toolchainIdentity) ?? null },
      verification: 'not-run', truncated: stack !== undefined && stack.endsWith('…'),
      nextActions: report ? ['核对 topProjectFrame 与线程栈；官方解析不证明根因已修复'] : ['检查 faultlog 路径与模式后重试'],
    };
  }
  if (options.action === 'emulator_start' || options.action === 'emulator_stop') {
    const statusAfter = asString(record.statusAfter) ?? 'unknown';
    const gaps = gapsOf([record.missing, envelope.missing]);
    return {
      schemaVersion: 'quallens.dsh-result/1.0', operation: 'device', status: statusOf(envelope, record), code: envelope.code,
      summary: `模拟器 ${options.action === 'emulator_start' ? '启动' : '停止'} · ${statusAfter}`,
      project: { root: options.root }, counts: { missing: gaps.length }, findings: [], coverage: [], gaps, items: [],
      artifacts: [], details: { action: options.action, name: asString(record.name) ?? null,
        statusAfter, stdout: truncate(redactText(asString(record.stdout) ?? ''), 2000),
        stderr: truncate(redactText(asString(record.stderr) ?? ''), 2000) },
      verification: 'not-run', truncated: false,
      nextActions: statusAfter === 'running' || statusAfter === 'stopped' ? [] : ['重新列举模拟器确认终态，不能盲重试'],
    };
  }
  if (options.action === 'crash_collect') {
    // The capture document already names every file it wrote; projecting only
    // "findings" left the reader with zeros while 280KB sat on disk.
    const capture = isRecord(record.capture) ? record.capture : record;
    const faultlogs = Array.isArray(capture.faultlogs) ? capture.faultlogs.filter(isRecord) : [];
    const files = [capture.hilog, capture.bundleDump].filter(isRecord);
    const deviceFields = isRecord(capture.deviceFields) ? capture.deviceFields : {};
    const bytes = files.reduce((sum, file) => sum + (asNumber(file.bytes) ?? 0), 0);
    const items = [
      ...faultlogs.slice(0, 10).map((file, index) => ({
        id: asString(file.name) ?? `faultlog-${index + 1}`,
        title: `${asNumber(file.bytes) ?? 0} B`,
        source: 'faultlog',
      })),
      ...files.slice(0, 4).map(file => ({
        id: asString(file.name) ?? 'capture',
        title: `${asNumber(file.bytes) ?? 0} B${file.truncated === true ? ' · 已截断' : ''}`,
        source: 'capture',
      })),
    ];
    const hilog = isRecord(capture.hilog) ? capture.hilog : undefined;
    const hilogLines = asNumber(hilog?.lines);
    const hilogBundleLines = asNumber(hilog?.bundleLines);
    const hilogWindowSeconds = asNumber(hilog?.windowSeconds);
    const hilogTruncated = hilog?.truncated === true;
    const gaps = gapsOf([envelope.missing, capture.missing,
      hilog && hilogLines === undefined ? 'hilog 未回传行数' : undefined,
      hilog && hilogBundleLines === undefined ? 'hilog 未回传本应用命中行数' : undefined,
      hilog && hilogWindowSeconds === undefined ? 'hilog 未回传时间窗' : undefined,
      hilog && hilogTruncated ? 'hilog 已截断；时间窗内日志可能不完整' : undefined]);
    const status = faultlogs.length ? statusOf(envelope, capture) : 'incomplete';
    const hilogBytes = asNumber((capture.hilog as any)?.bytes) ?? 0;
    const bundleBytes = asNumber((capture.bundleDump as any)?.bytes) ?? 0;
    const window = hilogWindowSeconds === undefined ? '' :
      hilogWindowSeconds % 60 === 0 ? ` · 最近 ${hilogWindowSeconds / 60} 分钟` : ` · 最近 ${hilogWindowSeconds} 秒`;
    const hilogSummary = hilog ? `hilog ${hilogBytes} B · ${hilogLines ?? '?'} 行` +
      `${hilogBundleLines === undefined ? '' : ` / 本应用 ${hilogBundleLines} 行`}${window}` : 'hilog 未采集';
    return {
      schemaVersion: 'quallens.dsh-result/1.0', operation: 'device', status, code: envelope.code,
      summary: `设备崩溃采集 · ${faultlogs.length} 个 faultlog · ${hilogSummary} · bundle ${bundleBytes} B`,
      project: { root: options.root },
      counts: { faultlogs: faultlogs.length, files: files.length, bytes, missing: gaps.length,
        ...(hilogLines !== undefined ? { hilogLines } : {}),
        ...(hilogBundleLines !== undefined ? { hilogBundleLines } : {}),
        ...(hilogWindowSeconds !== undefined ? { hilogWindowSeconds } : {}) },
      findings: [], coverage: [], gaps, items, artifacts: [],
      details: {
        action: 'crash_collect',
        device: asString(capture.device) ?? null,
        bundleName: asString(capture.bundleName) ?? null,
        outputDir: asString(capture.outputDir) ?? null,
        capturedAt: asString(capture.capturedAt) ?? null,
        deviceFields: boundedJson(deviceFields),
        hilogTruncated,
        hilog: hilog ? {
          bytes: hilogBytes, lines: hilogLines ?? null, bundleLines: hilogBundleLines ?? null,
          windowSeconds: hilogWindowSeconds ?? null, truncated: hilogTruncated,
          pids: Array.isArray(hilog.pids) ? hilog.pids.filter(pid => typeof pid === 'number').slice(0, 5) : [],
        } : null,
      },
      verification: 'not-run', truncated: false,
      nextActions: faultlogs.length
        ? ['用 crash_analyze 解析其中一份 faultlog；采集成功不等于崩溃已定位']
        : ['没有匹配的 faultlog：确认应用确实崩溃过、bundle 名正确，或改用 logs 观察复现窗口'],
    };
  }
  return normalizeQualityRun(envelope, {
    root: options.root, operation: 'device', maxFindings: options.maxFindings,
    fallbackSummary: '设备崩溃采集', details: { action: 'crash_collect' },
  });
}

export type HeavyAction = 'status' | 'heap' | 'compare' | 'native' | 'hilog' | 'rawheap'
  | 'native_stacks' | 'symbolize' | 'match_so';

/**
 * Local heavy analysis (heap clustering, native crash extraction, rawheap conversion,
 * symbolization). Outputs are copies under the managed heavy workspace; the model only
 * sees a bounded preview plus artifact hashes.
 */
export function normalizeHeavy(envelope: CliEnvelope, options: { root: string; action: HeavyAction }): DshResult {
  if (envelope.status === 'cancelled') return cancelledTask(envelope, 'heavy', options.root);
  const payload = payloadOf(envelope);
  const data = isRecord(payload) ? payload : {};
  const status = statusOf(envelope, data);
  const gaps = gapsOf([envelope.missing, data.missing, toolErrorOf(envelope)]);
  if (options.action === 'status') {
    const operations = Array.isArray(data.operations)
      ? data.operations.filter((value): value is string => typeof value === 'string') : [];
    const unavailable = Array.isArray(data.unavailable)
      ? data.unavailable.filter((value): value is string => typeof value === 'string') : [];
    return {
      schemaVersion: 'quallens.dsh-result/1.0', operation: 'heavy', status, code: envelope.code,
      summary: `重型分析工具 · ${operations.length} 项可用${unavailable.length ? ` · ${unavailable.length} 项受限` : ''}`,
      project: { root: options.root },
      counts: { operations: operations.length, unavailable: unavailable.length,
        sourceFiles: asNumber(data.sourceFiles) ?? 0 },
      findings: [], coverage: [], gaps, items: operations.slice(0, 20).map(id => ({ id, title: id })),
      artifacts: [],
      details: { action: 'status', identity: asString(data.identity) ?? null, node: asString(data.node) ?? null,
        python: asString(data.python) ?? null, rawheap: asString(data.rawheap) ?? null,
        network: data.network === true, limits: boundedJson(data.limits), unavailable },
      verification: 'not-run', truncated: false,
      nextActions: operations.length ? ['选择具体操作并传入工程内输入文件'] : ['当前运行时未提供重型分析脚本；先检查 environment'],
    };
  }
  const inputs = Array.isArray(data.inputs) ? data.inputs : [];
  const outputs = Array.isArray(data.outputs) ? data.outputs : [];
  const preview = asString(data.preview) ?? '';
  const outputDirectory = asString(data.outputDirectory);
  const outputViews = outputs.flatMap(value => {
    if (!isRecord(value) || !asString(value.path)) return [];
    const path = asString(value.path)!;
    const display = outputDirectory && !path.startsWith('/') ? `${outputDirectory.replace(/\/$/, '')}/${path}` : path;
    return [{ path: display, ...(asString(value.sha256) ? { contentHash: asString(value.sha256) } : {}),
      ...(asNumber(value.bytes) !== undefined ? { bytes: asNumber(value.bytes) } : {}) }];
  });
  return {
    schemaVersion: 'quallens.dsh-result/1.0', operation: 'heavy', status, code: envelope.code,
    summary: `重型分析 · ${options.action} · ${status}${outputViews.length ? ` · ${outputViews.length} 份产物` : ''}`,
    project: { root: options.root },
    counts: { inputs: inputs.length, outputs: outputViews.length, previewChars: preview.length },
    findings: [], coverage: [], gaps, items: [], artifacts: artifactViews(outputViews, []),
    ...(preview ? { text: truncate(redactText(preview), 8000) } : {}),
    details: { action: options.action, toolIdentity: asString(data.toolIdentity) ?? null,
      transformedInput: data.transformedInput === true, limitation: asString(data.limitation) ?? null,
      outputDirectory: outputDirectory ?? null, inputs: boundedJson(inputs.slice(0, 10)) },
    verification: 'not-run', truncated: preview.length > 8000,
    nextActions: outputViews.length ? ['打开输出目录检查产物；预览不替代人工结论']
      : ['核对输入文件与重型分析运行时后重试'],
  };
}

/** Official DevEco Code Linter / ArkTS check and API compatibility locations. */
export function normalizeCheck(envelope: CliEnvelope, options: {
  root: string; action: 'official' | 'compat'; maxFindings: number;
}): DshResult {
  if (envelope.status === 'cancelled') return { ...cancelledTask(envelope, 'check', options.root), verification: 'unknown' };
  const payload = payloadOf(envelope);
  const data = isRecord(payload) ? payload : {};
  const rawFindings = Array.isArray(data.findings) ? data.findings : [];
  const findings = normalizeFindings(rawFindings, options.maxFindings);
  const excluded = isRecord(data.excluded) ? boundedJson(data.excluded) : undefined;
  const status = reportStatus(envelope, data);
  const gaps = gapsOf([envelope.missing, isRecord(envelope.data) ? envelope.data.missing : [], data.missing, toolErrorOf(envelope)]);
  const lint = isRecord(data.lint) ? data.lint : undefined;
  const arkts = isRecord(data.arkts) ? data.arkts : undefined;
  const coverage: CoverageView[] = [];
  if (lint) coverage.push({ id: 'lint', label: 'DevEco Code Linter', status: asString(lint.status) ?? 'unknown' });
  if (arkts) coverage.push({ id: 'arkts', label: 'ArkTS 检查', status: asString(arkts.status) ?? 'unknown' });
  if (!coverage.length && options.action === 'compat' && Array.isArray(data.findings)) coverage.push({ id: 'compat', label: 'API 兼容性', status });
  const sourceTruncated = data.truncated === true || data.recordLimit === true || lint?.truncated === true ||
    arkts?.truncated === true || (isRecord(envelope.data) && envelope.data.truncated === true);
  const facts = reportFacts(status, data.findings, sourceTruncated ? undefined : 0, coverage, gaps, undefined, sourceTruncated);
  const total = rawFindings.length;
  const returned = findings.length;
  // One name per number, and every number labelled where it is shown: the model
  // used to see 916 / 20 / 10 with no statement of which was the whole.
  const counts = { ...riskCounts(facts), ...(facts.total === undefined ? {} : { total: facts.total }), findings: returned,
    ...(isRecord(excluded) && asNumber(excluded.test) !== undefined ? { excludedTest: asNumber(excluded.test)! } : {}),
    ...(isRecord(excluded) && asNumber(excluded.configured) !== undefined ? { excludedConfigured: asNumber(excluded.configured)! } : {}) };
  // A linter's own exit code is the aggregate when the payload carries none.
  const exitCode = asNumber(data.exitCode)
    ?? [asNumber(lint?.exitCode), asNumber(arkts?.exitCode)].filter((value): value is number => value !== undefined)
      .reduce<number | undefined>((worst, value) => (worst === undefined || value > worst ? value : worst), undefined)
    ?? null;
  const label = options.action === 'compat' ? 'API 兼容性' : '官方静态检查';
  // The sample is the normalized findings, so it carries the same ruleId,
  // severity and location the reader sees elsewhere; the raw CLI diagnostics
  // use different field names and only ever added confusion.
  const sample = boundedJson(findings.slice(0, 10));
  return {
    schemaVersion: 'quallens.dsh-result/1.0', operation: 'check', status, code: envelope.code,
    summary: facts.total === undefined ? `${label} · 总数未知，回传 ${returned} 条` :
      `${label} · ${facts.total} 条诊断${returned < total ? `，回传 ${returned} 条` : ''}`,
    project: { root: options.root }, facts, counts, findings, coverage,
    gaps,
    items: [], artifacts: [],
    details: { action: options.action, lint: boundedJson(lint), arkts: boundedJson(arkts),
      ...(excluded ? { excluded } : {}),
      exitCode, toolchainIdentity: asString(data.toolchainIdentity) ?? null,
      diagnosticsTotal: facts.total ?? null, diagnosticsSampleSize: Array.isArray(sample) ? sample.length : 0,
      diagnosticsSample: sample },
    verification: facts.verification ?? 'unknown', truncated: sourceTruncated || returned < total,
    nextActions: findings.length ? ['按官方诊断修复后重跑；静态检查不替代运行验证']
      : ['未发现官方诊断不等于工程通过；继续 diagnose 与真机验证'],
  };
}

/** Labels for the fields a UI design requirement is still missing. */
const UI_MISSING_LABELS: Record<string, string> = {
  product: '产品/场景', target: '目标用户', devices: '支持设备', pageType: '页面类型',
  task: '核心任务或操作', content: '关键内容或数据', pages: '页面清单或流程', style: '风格/主题',
  constraints: '约束',
};

/**
 * UI design: either the rendered design document or the list of what a
 * requirement still lacks. The renderer is deterministic, so every number here
 * is what the project's own design system produced.
 */
export function normalizeUiDesign(envelope: CliEnvelope, options: { root: string; action: 'generate' | 'brief' }): DshResult {
  if (envelope.status === 'cancelled') return cancelledTask(envelope, 'ui_design', options.root);
  const payload = payloadOf(envelope);
  const data = isRecord(payload) ? payload : {};
  const status = statusOf(envelope, data);
  if (options.action === 'brief') {
    const missing = Array.isArray(data.missing)
      ? data.missing.filter((value): value is string => typeof value === 'string') : [];
    const complete = data.complete === true;
    const gaps = gapsOf([envelope.missing, missing.map(item => `缺少${UI_MISSING_LABELS[item] ?? item}`)]);
    return {
      schemaVersion: 'quallens.dsh-result/1.0', operation: 'ui_design',
      status: complete ? status : 'incomplete', code: envelope.code,
      summary: complete ? 'UI 需求已足够，可以直接生成设计稿' : `UI 需求还不完整 · 缺 ${missing.length} 项`,
      project: { root: options.root }, counts: { missing: missing.length },
      findings: [], coverage: [], gaps, items: [], artifacts: [],
      details: { action: 'brief', complete, missing, guidance: asString(data.guidance) ?? null,
        template: asString(data.template) ?? null, inferredScope: asString(data.inferredScope) ?? null,
        options: boundedJson(data.options) },
      verification: 'not-run', truncated: false,
      nextActions: complete
        ? ['直接给出页面结构并再次调用（不带 spec 时仍会回到评估）']
        : ['把缺失项补进需求后重试；用户已描述应用时，可自行规划页面结构'],
    };
  }
  const pages = Array.isArray(data.pages) ? data.pages.filter(isRecord) : [];
  const compliance = Array.isArray(data.compliance) ? data.compliance.filter(isRecord) : [];
  const assumptions = Array.isArray(data.assumptions)
    ? data.assumptions.filter((value): value is string => typeof value === 'string') : [];
  const designOptions = isRecord(data.options) ? data.options : {};
  const devices = Array.isArray(designOptions.devices)
    ? designOptions.devices.filter((value): value is string => typeof value === 'string') : [];
  const artifacts = Array.isArray(data.artifacts) ? data.artifacts.filter(isRecord) : [];
  const pathOf = (suffix: string): string | undefined =>
    artifacts.flatMap(item => (asString(item.path)?.endsWith(suffix) ? [asString(item.path)!] : []))[0];
  const gapsInDesign = compliance.filter(item => asString(item.status) === 'gap').length;
  const version = asNumber(data.version) ?? 1;
  const title = asString(data.title) ?? 'UI 设计';
  const pageViews = pages.slice(0, 8).map(page => ({
    id: asString(page.id) ?? 'page',
    title: asString(page.title) ?? '页面',
    pageType: asString(page.pageType) ?? 'home',
    ...(asString(page.primaryTask) ? { primaryTask: asString(page.primaryTask)! } : {}),
    ...(Array.isArray(page.states) ? { states: page.states.filter((v): v is string => typeof v === 'string').slice(0, 4) } : {}),
  }));
  return {
    schemaVersion: 'quallens.dsh-result/1.0', operation: 'ui_design', status, code: envelope.code,
    summary: `${title} · 第 ${version} 版 · ${devices.join('+') || 'phone'} · ${pageViews.length} 页`,
    project: { root: options.root },
    counts: { pages: pageViews.length, devices: devices.length, complianceGaps: gapsInDesign },
    findings: [], coverage: [], gaps: gapsOf([envelope.missing, data.missing]), items: [], artifacts: [],
    details: {
      action: 'generate',
      designId: asString(data.designId) ?? null,
      version,
      parentDesignId: asString(data.parentDesignId) ?? null,
      devices, scope: asString(designOptions.scope) ?? 'auto', theme: asString(designOptions.theme) ?? 'system',
      style: asString(designOptions.style) ?? 'native', palette: asString(designOptions.palette) ?? 'harmony',
      locale: asString(designOptions.locale) ?? 'zh-CN',
      pages: pageViews,
      assumptions: assumptions.slice(0, 6),
      compliance: { total: compliance.length, gaps: gapsInDesign,
        pendingDevice: compliance.filter(item => asString(item.status) === 'needs-device-verification').length },
      artifactsRoot: asString(data.artifactsRoot) ?? null,
      html: pathOf('/ui-design.html') ?? null,
      doc: pathOf('/ui-design-doc.html') ?? null,
      markdown: pathOf('/ui-design.md') ?? null,
      spec: pathOf('/ui-design-spec.json') ?? null,
      contract: pathOf('/design-contract.json') ?? null,
      previousPreview: pathOf('/ui-design-before.html') ?? null,
    },
    verification: 'not-run', truncated: false,
    nextActions: ['打开 ui-design.html 离线体验原型；用设计说明核对结构检查与待设备验证项'],
  };
}

export function normalizeQuery(envelope: CliEnvelope, options: { kind: 'docs' | 'rules'; action: 'search' | 'catalog' | 'read' }): DshResult {
  const payload = payloadOf(envelope);
  const record = isRecord(payload) ? payload : {};
  const rawItems = Array.isArray(payload) ? payload :
    Array.isArray(record.items) ? record.items : Array.isArray(record.rules) ? record.rules : [];
  const items = rawItems.slice(0, 20).flatMap(value => {
    if (!isRecord(value)) return [];
    const id = asString(value.id) ?? asString(value.documentId) ?? asString(value.name);
    if (!id) return [];
    return [{
      id,
      title: asString(value.title) ?? asString(value.heading) ?? asString(value.name) ?? id,
      ...(asString(value.source) ? { source: asString(value.source) } : {}),
      ...(asNumber(value.score) !== undefined ? { score: asNumber(value.score) } : {}),
      ...(asString(value.snippet) ?? asString(value.summary) ?? asString(value.text)
        ? { snippet: truncate(redactText((asString(value.snippet) ?? asString(value.summary) ?? asString(value.text))!), 300) } : {}),
    }];
  });
  let text: string | undefined;
  if (options.action === 'read') {
    const candidate = asString(record.text) ?? asString(record.content) ?? asString(record.body);
    text = candidate ? truncate(redactText(candidate), 12000) :
      rawItems.length === 1 ? truncate(redactText(JSON.stringify(rawItems[0], null, 2)), 12000) :
        isRecord(payload) ? truncate(redactText(JSON.stringify(payload, null, 2)), 12000) : undefined;
  }
  const total = asNumber(record.total) ?? rawItems.length;
  const sourceHash = asString(record.sourceHash) ?? asString(record.hash);
  const status = statusOf(envelope, record);
  const gaps = gapsOf([envelope.missing, record.missing]);
  const summary = options.action === 'read'
    ? `读取 ${asString(record.title) ?? asString(record.id) ?? options.kind}`
    : `找到 ${total} 条${options.kind === 'docs' ? '文档' : '规则'}`;
  return {
    schemaVersion: 'quallens.dsh-result/1.0', operation: 'query', status, code: envelope.code,
    summary, counts: { total, returned: items.length }, findings: [], coverage: [], gaps, items,
    ...(text ? { text } : {}), artifacts: [], details: {
      kind: options.kind, action: options.action,
      ...(sourceHash ? { sourceHash } : {}),
      ...(asNumber(record.startLine) !== undefined ? { startLine: asNumber(record.startLine) } : {}),
      ...(asNumber(record.endLine) !== undefined ? { endLine: asNumber(record.endLine) } : {}),
    },
    verification: 'not-run', truncated: text !== undefined && text.endsWith('…'),
    nextActions: text?.endsWith('…') ? ['使用 startLine/endLine 继续读取'] :
      items.length ? [] : ['尝试 catalog 或更短的查询'],
  };
}

export function normalizeStatus(input: {
  version: CliEnvelope;
  project?: CliEnvelope;
  environment?: CliEnvelope;
  root?: string;
  gap?: string;
}): DshResult {
  const versionData = isRecord(payloadOf(input.version)) ? payloadOf(input.version) as Record<string, unknown> : {};
  const version = asString(versionData.version) ?? 'unknown';
  const projectData = input.project && isRecord(payloadOf(input.project)) ? payloadOf(input.project) as Record<string, unknown> : undefined;
  const environmentData = input.environment && isRecord(payloadOf(input.environment))
    ? payloadOf(input.environment) as Record<string, unknown> : undefined;
  const products = Array.isArray(projectData?.products) ? projectData.products.slice(0, 10).flatMap(value => {
    if (!isRecord(value) || !asString(value.name)) return [];
    return [{ name: asString(value.name)!, ...(asNumber(value.targetApi) !== undefined ? { targetApi: asNumber(value.targetApi) } : {}),
      ...(asNumber(value.compatibleApi) !== undefined ? { compatibleApi: asNumber(value.compatibleApi) } : {}) }];
  }) : [];
  const modules = Array.isArray(projectData?.modules) ? projectData.modules.slice(0, 20).flatMap(value => {
    if (!isRecord(value) || !asString(value.name) || !asString(value.path)) return [];
    return [{ name: asString(value.name)!, path: asString(value.path)!, type: asString(value.type) ?? 'unknown' }];
  }) : [];
  const projectStatus = asString(projectData?.status) ?? 'not-project';
  const status: QuallensStatus = input.version.status === 'failed' || input.project?.status === 'failed'
    ? 'failed' : projectStatus === 'ready' ? 'completed' : 'incomplete';
  const tools = isRecord(environmentData?.tools) ? Object.fromEntries(Object.entries(environmentData.tools)
    .slice(0, 12).flatMap(([name, value]) => isRecord(value)
      ? [[name, { available: Boolean(value.version ?? value.path), version: asString(value.version) ?? null }]] : [])) : {};
  const gaps = gapsOf([input.gap, input.version.missing, input.project?.missing,
    Array.isArray(projectData?.missing) ? projectData.missing : [],
    Array.isArray(projectData?.errors) ? projectData.errors : [], input.environment?.missing]);
  const project = input.root ? {
    root: input.root, status: projectStatus,
    ...(asString(projectData?.bundleType) ? { bundleType: asString(projectData?.bundleType) } : {}),
    ...(products.length ? { products } : {}), ...(modules.length ? { modules } : {}),
  } : undefined;
  return {
    schemaVersion: 'quallens.dsh-result/1.0', operation: 'status', status,
    code: input.version.status === 'failed' ? input.version.code : input.project?.code ?? 'OK',
    summary: `QualLens ${version} · project ${projectStatus} · ${products.length} products / ${modules.length} modules`,
    ...(project ? { project } : {}), counts: { products: products.length, modules: modules.length },
    findings: [], coverage: [], gaps, items: [], artifacts: [],
    details: { cli: { version }, debugKitSupport: Array.isArray(projectData?.debugKitSupport) ? projectData.debugKitSupport.slice(0, 8) : [], environment: { tools,
      ...(typeof environmentData?.ready === 'boolean' ? { ready: environmentData.ready } : {}),
      ...(isRecord(environmentData?.cli) && asString(environmentData.cli.version)
        ? { cliVersion: asString(environmentData.cli.version) } : {}) } },
    verification: 'not-run', truncated: false,
    nextActions: status === 'completed' ? ['可运行 quallens_scan 或 quallens_query'] :
      ['确认当前目录是 HarmonyOS 工程，或配置 projectRoot'],
  };
}

function statusLabel(status: QuallensStatus): string {
  return status === 'completed' ? '完成（不等于通过）' : status === 'incomplete' ? '不完整' :
    status === 'failed' ? '失败' : status === 'cancelled' ? '已取消' : '待批准';
}

function verificationLabel(value: VerificationStatus): string {
  if (value === 'unknown') return '未知';
  return value === 'verified' ? '已复验' : value === 'stale' ? '已过期' : value === 'partial' ? '部分复验' : '未复验';
}

function stageStatusLabel(value: string): string {
  return value === 'done' ? '完成' : value === 'active' ? '进行中' : value === 'failed' ? '失败' :
    value === 'skipped' ? '跳过' : value === 'pending' ? '待执行' : value;
}

/** Human/model-facing bounded rendering. */
export function renderResult(result: DshResult): string {
  const lines = [`**QualLens ${result.operation}** · ${statusLabel(result.status)}`];
  if (result.operation === 'crash_compare') {
    lines.push(result.summary);
    const counts = Object.entries(result.counts).map(([key, value]) => `${key}: ${value}`);
    if (counts.length) lines.push(counts.join(' · '));
    if (isRecord(result.details.timing)) lines.push(Object.entries(result.details.timing)
      .map(([key, value]) => `${key}: ${value}`).join(' · '));
    return lines.filter(Boolean).join('\n');
  }
  if (result.project) lines.push(`工程：${result.project.root}${result.project.product ? ` · ${result.project.product}` : ''}`);
  if (result.operation === 'status') {
    lines.push(result.summary);
    if (result.project?.products?.length) lines.push(`产品：${result.project.products.map(item => item.name).join('、')}`);
    if (result.project?.modules?.length) lines.push(`模块：${result.project.modules.map(item => item.path).join('、')}`);
    const tools = isRecord(result.details.environment) && isRecord(result.details.environment.tools)
      ? result.details.environment.tools : undefined;
    if (tools && Object.keys(tools).length) lines.push(`工具：${Object.entries(tools).map(([name, value]) =>
      `${name} ${isRecord(value) && asString(value.version) ? asString(value.version) : '未知'}`).join(' · ')}`);
  } else if (result.operation === 'query') {
    lines.push(result.summary);
    if (result.items.length) {
      lines.push('结果：');
      for (const item of result.items.slice(0, 8)) lines.push(`- ${item.title}${item.source ? ` · ${item.source}` : ''} · \`${item.id}\``);
      if (result.items.length > 8) lines.push(`… 其余 ${result.items.length - 8} 条见 artifact`);
    }
    if (result.text) lines.push('', result.text);
  } else {
    lines.push(result.summary);
    if (result.stages?.length) lines.push(`阶段：${result.stages.map(stage => `${stage.id} ${stageStatusLabel(stage.status)}`).join(' → ')}`);
    const risk = ['scan', 'diagnose', 'check'].includes(result.operation);
    if (risk) {
      const facts = result.facts;
      if (result.operation === 'scan') {
        lines.push(`静态范围覆盖：${facts?.coverage === 'complete' ? '完整' : facts?.coverage === 'partial' ? '部分' : '未知'}`);
        if (facts?.evidenceGaps?.length) lines.push(`能力证据边界：${facts.evidenceGaps.join('；')}`);
      }
      const totals = result.operation === 'scan' ? `原始发现：${facts?.total ?? '未知'} · 整改行动：${facts?.actionCount ?? '未知'}` :
        `发现总数：${facts?.total ?? '未知'}`;
      lines.push(`${totals} · 本结果样本 ${result.findings.length}（high ${facts?.high ?? '未知'} / medium ${facts?.medium ?? '未知'} / low ${facts?.low ?? '未知'} 为全量分级）`);
      lines.push(`安全预览：${facts?.safeLocal ?? '未知'} · 人工整改：${facts?.manual ?? '未知'}`);
    }
    if (result.operation === 'assets') {
      const receipt = posterValidation(result.details.validation, result.status, result.gaps);
      lines.push(`素材校验：${receipt.status}（${POSTER_CHECKS.map(key => `${key}: ${receipt.checks[key]}`).join(' · ')}）`);
    } else if (result.operation === 'diagnose') {
      lines.push(`检查：${result.counts.checked ?? 0}/${result.counts.checks ?? 0} · 不完整 ${result.counts.incomplete ?? 0} · 跳过 ${result.counts.skipped ?? 0} · 缺口 ${result.counts.missing ?? 0}`);
      const fault = result.details.fault;
      if (isRecord(fault) && isRecord(fault.repairPlan)) {
        const location = isRecord(fault.location) ? fault.location : {};
        const formatSite = (value: unknown) => {
          const site = isRecord(value) ? value : {};
          const file = asString(site.file), line = asNumber(site.line), column = asNumber(site.column);
          return file && line ? `${file}:${line}${column ? `:${column}` : ''}` : undefined;
        };
        const sourceReference = formatSite(location.sourceReference), callerContext = formatSite(location.callerContext);
        lines.push(`结论：${fault.assurance === 'trigger-located' ? '调用位置有符号证据' :
          fault.assurance === 'classified' ? '已识别故障模式' : '故障模式待确认'} · 根因待复现`);
        if (sourceReference) lines.push(`故障线程源码参考（仅来自日志）：${sourceReference}`);
        if (callerContext) lines.push(`调用上下文（更早应用帧待还原）：${callerContext}`);
        lines.push(`业务调用线索：${formatSite(location.triggerSite) ?? '待补证'}`);
        const supplementStatus = (status: unknown) => status === 'accepted' ? '已采用' :
          status === 'rejected' ? '未采用' : status === 'insufficient' ? '仍缺证据' :
            status === 'already-available' ? '原件已可比较' : '待补证';
        const supplement = fault.evidenceSupplement;
        if (isRecord(supplement)) {
          const title = supplement.kind === 'native-fault-thread' ? 'Native 故障线程补证' : '源码映射补证';
          lines.push(`${title}：${supplementStatus(supplement.status)}`);
          if (supplement.status === 'accepted') {
            const inputs = Array.isArray(supplement.inputs) ? supplement.inputs.slice(0, 3)
              .flatMap(input => isRecord(input) && typeof input.path === 'string' ? [input.path] : []) : [];
            if (inputs.length) lines.push(`采用附件：${inputs.join('、')}`);
            const after = formatSite(supplement.afterSite);
            if (after) lines.push(`${supplement.kind === 'native-fault-thread' ? '故障线程参考' : '业务调用线索'}：` +
              `${formatSite(supplement.beforeSite) ?? '待补证'} → ${after}`);
          }
        }
        const freeze = fault.freezeSupplement;
        if (isRecord(freeze) && isRecord(freeze.before) && isRecord(freeze.after)) {
          const comparison = freeze.after.comparison === 'stable' ? '栈一致' :
            freeze.after.comparison === 'changed' ? '栈变化' : '不可比较';
          lines.push(`Freeze 同期采样补证：${supplementStatus(freeze.status)} · ` +
            `${asNumber(freeze.before.sampleCount) ?? '—'} → ${asNumber(freeze.after.sampleCount) ?? '—'} · ${comparison}`);
          if (freeze.status === 'rejected') {
            if (freeze.reason === 'original-identity-conflict')
              lines.push('原日志包含冲突的事故身份。请重新导入单次事故的原始日志。');
            if (freeze.reason === 'original-sample-limit')
              lines.push('原日志采样解析达到上限。请重新导入含完整目标线程栈且未超限的单次事故日志。');
            if (freeze.reason === 'original-sample-conflict')
              lines.push('原日志在相同采样时刻记录了不同的目标线程栈。请重新导入没有采样冲突的原始日志。');
            if (freeze.reason === 'sample-limit')
              lines.push('附件采样解析达到上限。请另选同次事故内可完整读取的采样附件。');
            if (freeze.reason === 'sample-conflict')
              lines.push('附件中或附件与原日志之间的同期栈冲突。请另选同次事故的采样附件。');
          }
          if (freeze.status === 'accepted' && isRecord(freeze.input) && typeof freeze.input.path === 'string')
            lines.push(`采用附件：${freeze.input.path}`);
          if (typeof freeze.buildId === 'string') {
            const label = freeze.buildOrigin === 'original-log' ? '原日志记录的构建标识' :
              freeze.buildOrigin === 'issue-package' ? '问题包记录的构建标识' : '采集方构建标识';
            const proof = (!freeze.buildOrigin || freeze.buildOrigin === 'capture-proof') &&
              isRecord(freeze.buildProof) && typeof freeze.buildProof.path === 'string' ? `；凭据：${freeze.buildProof.path}` : '';
            lines.push(`${label}：${freeze.buildId}${proof}`);
          }
          for (const [label, samples] of [['原件采样', freeze.originalSamples],
            ['附件采样', freeze.status === 'accepted' ? freeze.samples : undefined]] as const) {
            if (!Array.isArray(samples)) continue;
            const refs = samples.slice(0, 2).flatMap(sample =>
              isRecord(sample) && typeof sample.at === 'string' && typeof sample.line === 'number'
                ? [`${asString(sample.sourceAt) ?? sample.at} · L${sample.line}`] : []);
            if (refs.length) lines.push(`${label}：${refs.join('；')}${samples.length > 2 ? '；更多见完整报告' : ''}`);
          }
        }
        if (isRecord(fault.repairPlan.verificationStages)) {
          const rescan = fault.repairPlan.verificationStages.staticRescan;
          const staticReceipt = isRecord(fault.staticRescan) ? fault.staticRescan : undefined;
          lines.push(rescan === 'attached' && staticReceipt ?
            `静态规则复扫：已关联回执（规则 ${asString(staticReceipt.ruleId) ?? '未知'}；修复前 ${String(staticReceipt.beforeRuleCount ?? '—')} → 修复后 ${String(staticReceipt.afterRuleCount ?? '—')}，未独立验证）。` :
            rescan === 'rejected' ? '静态规则复扫：回执未采用。' :
              '静态规则复扫：未执行。记录目标文件、规则、修复前后发现数和当前源码哈希。');
          const retest = fault.repairPlan.verificationStages.deviceRetest;
          lines.push(retest === 'attached' ? '设备复测：已关联回执，未独立验证。' :
            retest === 'rejected' ? '设备复测：回执未采用。' :
              '设备复测：未执行。记录原触发输入、正常与错误边界、观察窗口及新增故障日志。');
        }
        lines.push(fault.repairPlan.status === 'conditional' ? '修复方案（需核对条件，未复验）：' : '暂不能给出修复方案。');
        if (Array.isArray(fault.repairPlan.options)) for (const option of fault.repairPlan.options) {
          if (isRecord(option)) lines.push(`- 条件：${asString(option.when) ?? '待确认'}；改法：${asString(option.action) ?? '待确认'}；复验：${asString(option.verify) ?? '待确认'}`);
        }
        if (Array.isArray(fault.repairPlan.missing)) for (const gap of fault.repairPlan.missing) {
          if (typeof gap === 'string') lines.push(`- 待补：${gap}`);
        }
      }
    } else if (result.operation === 'check') {
      // Official checks report one total and carry a capped sample, so the line
      // names both numbers and says what the severity split covers.
      const returned = result.counts.findings ?? 0;
      const total = result.facts?.total ?? '未知';
      const exit = isRecord(result.details) ? asNumber(result.details.exitCode) : undefined;
      lines.push(`诊断：回传 ${returned} / 共 ${total} 条 · 退出码 ${exit === undefined ? '未回传' : exit}`);
    } else {
      if (result.coverage.length) lines.push(`覆盖：${result.counts.checked ?? '未知'}/${result.counts.total ?? '未知'} · 缺失 ${result.counts.missing ?? '未知'}`);
      if (!risk && result.counts.findings !== undefined) lines.push(`发现：${result.counts.findings}`);
    }
    if (result.findings.length) {
      lines.push('Top findings：');
      for (const finding of result.findings.slice(0, 8)) {
        const location = finding.line ? `${finding.file}:${finding.line}${finding.column ? `:${finding.column}` : ''}` : finding.file;
        lines.push(`- [${finding.severity}] ${location} · ${finding.ruleId} — ${finding.message}`);
      }
      if (result.findings.length > 8) lines.push(`… 其余 ${result.findings.length - 8} 项样本见返回结果`);
    }
    // Inventories (devices, emulators, rule catalogs, heavy tools) live in
    // `items`; without them the model can see a count but not a name it can act on.
    if (result.items.length) {
      lines.push('条目：');
      for (const item of result.items.slice(0, 10)) {
        lines.push(`- ${item.id}${item.title && item.title !== item.id ? ` · ${item.title}` : ''}${item.source ? ` · ${item.source}` : ''}`);
      }
      if (result.items.length > 10) lines.push(`… 其余 ${result.items.length - 10} 条见 artifact`);
    }
    lines.push(`复验：${risk && !result.facts?.verification ? '未知' : verificationLabel(result.verification)}`);
  }
  if (result.gaps.length) {
    lines.push('缺口：');
    for (const gap of result.gaps.slice(0, 8)) lines.push(`- ${gap}`);
  }
  if (result.artifacts.length) lines.push(`完整结果：\`${result.artifacts[0].path}\``);
  return truncate(lines.join('\n'), 12000);
}
