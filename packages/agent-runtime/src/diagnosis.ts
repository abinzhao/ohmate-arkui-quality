import { contentHash, stableHash, type Evidence, type Finding, type QualityRun, type RunStatus, type TextSnapshot } from '@quallens/contracts';
import fs from 'node:fs/promises';
import path from 'node:path';
import { discoverFiles, projectContext, projectCoverageReport, redact, type ProjectContext } from '@quallens/core';
import type { AnalysisExecutor } from './session/analysis.js';
import type { TaskReport } from '@quallens/contracts';
import type { CrashData } from '@quallens/core';

export const DIAGNOSIS_SCHEMA_VERSION = 'quallens.diagnosis/1';
export const DIAGNOSIS_POLICY = 'deterministic-only/1';
export type DiagnosisArtifactOperation = 'heap' | 'trace' | 'freeze' | 'fd';
export interface DiagnosisLimits { maxFindings: number; maxEvidence: number; maxEvidenceChars: number }
export interface DiagnosisInput {
  projectRoot: string;
  question?: string;
  product?: string;
  changedFiles?: string[];
  /** 用户显式提供的崩溃日志。诊断入口不读取任何模型凭据。 */
  crashText?: string;
  freezeSample?: string;
  freezeProof?: string;
  /** 显式现场文件，路径必须是工程内相对路径。 */
  artifact?: { operation: DiagnosisArtifactOperation; input: string; baseline?: string };
  signal?: AbortSignal;
  limits?: Partial<DiagnosisLimits>;
}
export interface DiagnosisCoverage {
  id: string; title: string;
  status: 'completed' | 'incomplete' | 'failed' | 'skipped';
  runId: string | null; inputHash: string | null;
  findings: number; evidence: number;
  missing: string[]; summary: Record<string, unknown> | null; reason?: string;
}
export interface DiagnosisReport {
  schemaVersion: typeof DIAGNOSIS_SCHEMA_VERSION;
  modelPolicy: 'none';
  policy: typeof DIAGNOSIS_POLICY;
  projectId: string; inputHash: string;
  status: RunStatus; startedAt: string; finishedAt: string;
  product: string | null; scope: string[];
  findings: Finding[]; evidence: Evidence[];
  missing: string[]; errors: string[];
  coverage: DiagnosisCoverage[];
  truncation: { findings: number; evidence: number; evidenceChars: number };
  /** 与 IDE/CLI 共用的报告投影；coverage/findings 已做同样截断。 */
  report: TaskReport;
}
const DEFAULT_LIMITS: DiagnosisLimits = { maxFindings: 400, maxEvidence: 300, maxEvidenceChars: 2000 };
const MAX_SOURCE_FILES = 1000;
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
const artifacts: DiagnosisArtifactOperation[] = ['heap', 'trace', 'freeze', 'fd'];

function limitsOf(value: Partial<DiagnosisLimits> | undefined): DiagnosisLimits {
  const limits = { ...DEFAULT_LIMITS, ...value };
  for (const [key, max] of Object.entries({ maxFindings: 5000, maxEvidence: 5000, maxEvidenceChars: 16000 }))
    if (!Number.isInteger(limits[key as keyof DiagnosisLimits]) || limits[key as keyof DiagnosisLimits] < 1 ||
      limits[key as keyof DiagnosisLimits] > max) throw Error(`DIAGNOSIS_LIMIT: ${key}`);
  return limits;
}
function runStatus(run: QualityRun): DiagnosisCoverage['status'] {
  if (run.status === 'completed') return 'completed';
  if (run.status === 'failed') return 'failed';
  return 'incomplete';
}
function scanSummary(run: QualityRun): Record<string, unknown> {
  const data = run.data as { scanScope?: string; qualityDimensions?: { id: string; status: string; findingIds: string[] }[] } | undefined;
  return { scanScope: data?.scanScope ?? null,
    dimensions: (data?.qualityDimensions ?? []).map(dimension => ({ id: dimension.id, status: dimension.status,
      findings: dimension.findingIds.length })) };
}
function crashSummary(run: QualityRun): Record<string, unknown> {
  const data = run.data as CrashData | undefined;
  return { family: data?.facts?.family ?? null, errorName: data?.facts?.errorName ?? null,
    message: data?.facts?.message ?? null, signal: data?.facts?.signal ?? null,
    top1: data?.top1 ? { id: data.top1.pattern.id, name: data.top1.pattern.name,
      confidence: data.top1.confidence } : null,
    ai: data?.ai ?? null, association: data?.association ?? null,
    assurance: data?.assurance ?? null, location: data?.location ?? null, repairPlan: data?.repairPlan ?? null,
    ...(data?.evidenceSupplement ? { evidenceSupplement: data.evidenceSupplement } : {}),
    ...(data?.freezeSupplement ? { freezeSupplement: data.freezeSupplement } : {}),
    diagnosisScope: data?.diagnosisScope ?? null, reproduction: data?.reproduction ?? null };
}
/** 汇总只投影可读结论，保留子任务身份与缺口；不复制原始日志、堆或 Trace 正文。 */
export async function runDiagnosis(analyze: AnalysisExecutor, input: DiagnosisInput): Promise<DiagnosisReport> {
  if (typeof input.projectRoot !== 'string' || !input.projectRoot.trim()) throw Error('DIAGNOSIS_PROJECT');
  if ((input.freezeSample !== undefined || input.freezeProof !== undefined) && !input.crashText?.trim())
    throw Error('DIAGNOSIS_INPUT: Freeze 补证需要故障原件');
  if (input.changedFiles !== undefined && (!Array.isArray(input.changedFiles) || input.changedFiles.length > 5000 ||
    input.changedFiles.some(file => typeof file !== 'string' || !file.trim()))) throw Error('DIAGNOSIS_CHANGED_FILES');
  if (input.artifact !== undefined && (!input.artifact || !artifacts.includes(input.artifact.operation) ||
    typeof input.artifact.input !== 'string' || !input.artifact.input.trim())) throw Error('DIAGNOSIS_ARTIFACT');
  const limits = limitsOf(input.limits), signal = input.signal ?? new AbortController().signal;
  signal.throwIfAborted();
  const startedAt = new Date().toISOString();
  const coverage: DiagnosisCoverage[] = [], findings: Finding[] = [], evidence: Evidence[] = [], missing: string[] = [], errors: string[] = [];
  let context: ProjectContext | undefined;
  const collect = (id: string, title: string, run: QualityRun, summary: Record<string, unknown> | null) => {
    coverage.push({ id, title, status: runStatus(run), runId: run.runId, inputHash: run.inputHash,
      findings: run.findings.length, evidence: run.evidence.length,
      missing: [...new Set(run.missing.map(message => redact(message).slice(0, 500)))].slice(0, 40),
      summary, ...(run.status === 'cancelled' ? { reason: '任务已取消' } : {}) });
    findings.push(...run.findings);
    evidence.push(...run.evidence);
    missing.push(...run.missing);
    errors.push(...run.errors);
  };
  const skip = (id: string, title: string, reason: string) => {
    coverage.push({ id, title, status: 'skipped', runId: null, inputHash: null,
      findings: 0, evidence: 0, missing: [], summary: null, reason });
  };
  const fail = (id: string, title: string, error: unknown) => {
    const message = redact(String(error)).slice(0, 500);
    coverage.push({ id, title, status: 'failed', runId: null, inputHash: null,
      findings: 0, evidence: 0, missing: [], summary: null, reason: message });
    errors.push(`${id}: ${message}`);
    missing.push(`${title}未完成：${message}`);
  };
  const run = async (id: string, title: string, task: Parameters<AnalysisExecutor>[0], payload: Record<string, unknown>,
    summary: (value: QualityRun) => Record<string, unknown> | null = () => null) => {
    signal.throwIfAborted();
    try {
      const result = await analyze(task, { ...payload, projectRoot: input.projectRoot }, signal);
      collect(id, title, result, summary(result));
      return result;
    } catch (error) {
      if (signal.aborted) throw error;
      fail(id, title, error);
      return undefined;
    }
  };
  try {
    context = await projectContext(input.projectRoot);
    coverage.push({ id: 'context', title: '工程上下文', status: context.status === 'ready' ? 'completed' : 'incomplete',
      runId: null, inputHash: context.inputHash, findings: 0, evidence: 0,
      missing: context.missing.slice(0, 40), summary: { status: context.status, bundleType: context.bundleType ?? null,
        products: context.products.map(product => ({ name: product.name, targetApi: product.targetApi ?? null })),
        modules: context.modules.map(module => module.path) },
      ...(context.status === 'ready' ? {} : { reason: '工程标记不完整；仅运行显式提供的现场分析' }) });
    missing.push(...context.missing);
    errors.push(...context.errors);
  } catch (error) {
    if (signal.aborted) throw error;
    fail('context', '工程上下文', error);
  }
  if (context?.status === 'ready') {
    let sources: TextSnapshot[] = [];
    try {
      const roots: string[] = [];
      for (const module of context.modules) {
        const relative = `${module.path}/src/main/ets`;
        try { if ((await fs.stat(path.join(input.projectRoot, relative))).isDirectory()) roots.push(relative); }
        catch { /* 模块没有 ets 源目录不是错误。 */ }
      }
      if (roots.length) {
        const discovered = await discoverFiles(input.projectRoot, { roots, maxFiles: MAX_SOURCE_FILES, maxBytes: MAX_SOURCE_BYTES });
        sources = discovered.files;
        missing.push(...discovered.missing);
      }
    } catch (error) {
      if (signal.aborted) throw error;
      errors.push(`source.discovery: ${redact(String(error)).slice(0, 500)}`);
      missing.push('源文件发现未完成；静态扫描仅覆盖工程配置与资源');
    }
    await run('scan', '静态质量扫描', 'scan', { product: input.product, files: sources, scanScope: 'project' }, scanSummary);
    await run('lifecycle', '资源与生命周期', 'governance', { operation: 'lifecycle', product: input.product },
      result => ({ operation: 'lifecycle', summary: (result.data as { summary?: string } | undefined)?.summary ?? null }));
    await run('dependencies', '依赖质量', 'governance', { operation: 'dependencies', product: input.product },
      result => ({ operation: 'dependencies', summary: (result.data as { summary?: string } | undefined)?.summary ?? null }));
    if (input.changedFiles?.length)
      await run('impact', '变更影响范围', 'governance', { operation: 'impact', product: input.product, changedFiles: input.changedFiles },
        result => ({ operation: 'impact', summary: (result.data as { summary?: string } | undefined)?.summary ?? null }));
    else skip('impact', '变更影响范围', '未提供 --changed');
  } else {
    for (const [id, title] of [['scan', '静态质量扫描'], ['lifecycle', '资源与生命周期'], ['dependencies', '依赖质量'], ['impact', '变更影响范围']] as const)
      skip(id, title, context ? '工程标记不完整' : '工程上下文不可读');
  }
  if (input.crashText) await run('crash', '崩溃日志分析', 'crash', { text: input.crashText, modelPolicy: 'none',
    ...(input.freezeSample !== undefined ? { freezeSample: input.freezeSample } : {}),
    ...(input.freezeProof !== undefined ? { freezeProof: input.freezeProof } : {}) }, crashSummary);
  else skip('crash', '崩溃日志分析', '未提供崩溃日志');
  if (input.artifact) await run(`deep.${input.artifact.operation}`, `深度分析 · ${input.artifact.operation}`, 'deep',
    { operation: input.artifact.operation, input: input.artifact.input,
      ...(input.artifact.baseline ? { baseline: input.artifact.baseline } : {}) },
    () => ({ operation: input.artifact!.operation }));
  else skip('deep', '深度分析', '未提供 Heap/Trace/Freeze/FD 现场文件');
  const uniqueFindings = [...new Map(findings.map(finding => [finding.id, finding])).values()];
  const uniqueEvidence = [...new Map(evidence.map(item => [item.id, item])).values()];
  const truncation = { findings: Math.max(0, uniqueFindings.length - limits.maxFindings),
    evidence: Math.max(0, uniqueEvidence.length - limits.maxEvidence),
    evidenceChars: uniqueEvidence.filter(item => item.result.length > limits.maxEvidenceChars).length };
  if (truncation.findings || truncation.evidence || truncation.evidenceChars)
    missing.push(`汇总输出已截断（发现 ${truncation.findings} 项、证据 ${truncation.evidence} 项）；完整内容请使用单项任务`);
  const executed = coverage.filter(item => item.status !== 'skipped');
  let status: RunStatus = 'completed';
  if (signal.aborted) status = 'cancelled';
  else if (!executed.length) status = 'failed';
  else if (executed.some(item => item.status !== 'completed') || missing.length || errors.length) status = 'incomplete';
  const finishedAt = new Date().toISOString();
  const boundedFindings = uniqueFindings.slice(0, limits.maxFindings);
  const boundedEvidence = uniqueEvidence.slice(0, limits.maxEvidence).map(item => ({ ...item,
    result: item.result.length > limits.maxEvidenceChars ? `${item.result.slice(0, limits.maxEvidenceChars)}…[截断]` : item.result }));
  const report = projectCoverageReport({
    taskId: stableHash({ policy: DIAGNOSIS_POLICY, projectId: context?.projectId ?? contentHash(input.projectRoot) }).slice(0, 16),
    kind: 'diagnosis', status, startedAt, finishedAt, scanScope: context ? 'project' : 'unknown',
    scope: [...new Set([...(context?.modules.map(module => module.path) ?? []),
      ...uniqueFindings.map(finding => finding.file)])].slice(0, 5000),
    findings: boundedFindings, evidence: boundedEvidence, missing: bounded(missing), errors: bounded(errors),
    coverage: coverage.map(item => ({ id: item.id, title: item.title, status: item.status,
      findings: item.findings, evidence: item.evidence, missing: item.missing })),
    summary: `聚合诊断 · ${status}`
  });
  return {
    schemaVersion: DIAGNOSIS_SCHEMA_VERSION, modelPolicy: 'none', policy: DIAGNOSIS_POLICY,
    projectId: context?.projectId ?? contentHash(input.projectRoot),
    inputHash: stableHash({ policy: DIAGNOSIS_POLICY, question: input.question ?? null, product: input.product ?? null,
      changedFiles: input.changedFiles ?? null, modelPolicy: 'none',
      runs: coverage.map(item => [item.id, item.status, item.inputHash]) }),
    status, startedAt, finishedAt, product: input.product ?? null,
    scope: [...new Set([...(context?.modules.map(module => module.path) ?? []),
      ...uniqueFindings.map(finding => finding.file)])].slice(0, 5000),
    findings: boundedFindings,
    evidence: boundedEvidence,
    missing: bounded(missing), errors: bounded(errors), coverage, truncation, report
  };
}
function bounded(values: string[]): string[] {
  return [...new Set(values.map(value => redact(value).slice(0, 500)))].slice(0, 400);
}
