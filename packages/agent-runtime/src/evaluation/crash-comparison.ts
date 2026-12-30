import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { CORE_VERSION, CRASH_COMPARE_MANIFEST, CRASH_COMPARE_SCHEMA, CRASH_REVIEW_DATA_CATEGORIES,
  CRASH_REVIEW_EVIDENCE_SCHEMA, CRASH_REVIEW_REPORT_SCHEMA, CRASH_REVIEW_SEND_SCHEMA, contentHash, stableHash,
  type CrashComparisonCase, type CrashComparisonModel, type CrashComparisonModelRecord, type CrashComparisonReport,
  type CrashComparisonReportV1, type CrashComparisonReportV2, type CrashComparisonSummary, type CrashComparisonTiming,
  type CrashComparisonTruth, type CrashReviewDisclosure, type CrashReviewSendPlan } from '@quallens/contracts';
import { AnalysisInputs, analysisInputName, compareCrash, CRASH_COMPARISON_RULES_HASH, decodeCrashBytes, evidencedCrashPattern, MAX_CRASH_ARCHIVE_BYTES,
  MAX_LOG_BYTES, PATTERNS, prepareCrashComparison, redact, type CrashInput, type KnowledgeAccess } from '@quallens/core';
import { createTextModel, localCrashComparisonModel, providerCapabilities } from '../providers/index.js';
import type { ProviderConfig } from '@quallens/contracts';
import { ModelSettingsStore } from '../storage/model-settings.js';
import { providerCredential } from '../providers/credentials.js';

export const CRASH_COMPARE_MAX_CASES = 100;
export const CRASH_COMPARE_MAX_MANIFEST_BYTES = 256 * 1024;
export const CRASH_COMPARE_MAX_TOTAL_BYTES = 128 * 1024 * 1024;
const CRASH_COMPARE_BATCH_MS = 15 * 60_000;
const attachmentLimits = {
  sourceMap: 64 * 1024 * 1024, symbolIdentity: 64 * 1024, nameCache: 8 * 1024 * 1024, hstackOutput: 8 * 1024 * 1024,
  freezeSample: MAX_LOG_BYTES, freezeProof: 8 * 1024, nativeLog: MAX_LOG_BYTES, deviceRetest: 16 * 1024, staticRescan: 16 * 1024
};
type AttachmentKey = keyof typeof attachmentLimits;
interface CaseSpec {
  caseId: string;
  input: string;
  attachments: Partial<Record<AttachmentKey, string>>;
  truth: CrashComparisonTruth | null;
  truthHash: string | null;
}

function inputError(message: string): never { throw Error(`CRASH_COMPARE_INPUT: ${message}`); }
function record(value: unknown, keys: string[], hint: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) inputError(hint);
  return value as Record<string, unknown>;
}
function relative(value: unknown): string {
  try {
    const name = analysisInputName(value);
    if (path.win32.isAbsolute(name) || /^[a-z]:/i.test(name)) inputError('路径必须在工程内');
    return name;
  } catch { return inputError('路径必须是合法的工程相对路径'); }
}
function truthOf(value: unknown): CrashComparisonTruth | null {
  if (value === undefined) return null;
  const { expectedPattern, repairLocation, verification } = record(value,
    ['expectedPattern', 'repairLocation', 'verification'], '人工标注字段无效');
  if (typeof expectedPattern !== 'string' || !/^[A-Z][A-Z0-9-]{0,119}$/.test(expectedPattern))
    inputError('expectedPattern 必须是故障规则 ID');
  let location: CrashComparisonTruth['repairLocation'];
  if (repairLocation !== undefined) {
    const { file, line, column } = record(repairLocation, ['file', 'line', 'column'], '修复位置字段无效');
    const validPosition = (number: unknown): number is number =>
      typeof number === 'number' && Number.isSafeInteger(number) && number > 0;
    if (!validPosition(line) || column !== undefined && !validPosition(column))
      inputError('修复位置必须使用从 1 开始的整数行列');
    location = { file: relative(file), line, ...(column !== undefined ? { column } : {}) };
  }
  if (verification !== undefined && (typeof verification !== 'string' || !verification.trim() || verification.length > 1000))
    inputError('复测依据必须是 1000 字以内的文本');
  return { expectedPattern, ...(location ? { repairLocation: location } : {}),
    ...(typeof verification === 'string' ? { verification: redact(verification).replace(/[\x00-\x1f]/g, ' ') } : {}) };
}

function parseManifest(value: unknown, limit: number): CaseSpec[] {
  const { schemaVersion, cases } = record(value, ['schemaVersion', 'cases'], '清单对象字段无效');
  if (schemaVersion !== CRASH_COMPARE_MANIFEST || !Array.isArray(cases) || !cases.length || cases.length > limit)
    inputError(`清单版本错误或样本数量不在 1–${limit} 之间`);
  const ids = new Set<string>(), paths = new Set<string>(), attachmentKeys = Object.keys(attachmentLimits) as AttachmentKey[];
  return cases.map(item => {
    const { caseId, input, attachments, truth } = record(item, ['caseId', 'input', 'attachments', 'truth'], '样本字段无效');
    if (typeof caseId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(caseId) || ids.has(caseId))
      inputError('样本 ID 无效或重复');
    const name = relative(input);
    if (paths.has(name)) inputError('样本输入路径重复');
    ids.add(caseId); paths.add(name);
    const files: CaseSpec['attachments'] = {};
    if (attachments !== undefined) {
      const selected = record(attachments, attachmentKeys, '附件字段无效');
      for (const key of attachmentKeys) if (selected[key] !== undefined) files[key] = relative(selected[key]);
      if (Object.keys(files).length > 7 || !files.sourceMap && (files.symbolIdentity || files.nameCache || files.hstackOutput) ||
        files.hstackOutput && (files.nameCache || !files.symbolIdentity))
        inputError('符号附件需要匹配的映射或构建凭据，单例最多 7 份附件');
    }
    const annotation = truthOf(truth);
    return { caseId, input: name, attachments: files, truth: annotation, truthHash: annotation ? stableHash(truth) : null };
  });
}

function timings(values: (number | null | undefined)[]): CrashComparisonTiming {
  const sorted = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0)
    .sort((left, right) => left - right);
  const at = (q: number) => sorted[Math.ceil(q * sorted.length) - 1] ?? null;
  return { samples: sorted.length, p50Ms: at(0.5), p95Ms: at(0.95) };
}

function sentSample(row: CrashComparisonCase): boolean {
  return Number.isSafeInteger(row.model.attempts) && row.model.attempts > 0 && !!row.model.sentCandidateIds?.length;
}

function citedPattern(row: CrashComparisonCase, side: 'rule' | 'model'): string | undefined {
  const answer = row[side]?.answer;
  const candidates = side === 'rule' ? row.candidateIds : row.model.sentCandidateIds;
  return answer && candidates?.includes(answer.patternId) && answer.evidenceIds?.every(id => row.evidence.some(e => e.id === id))
    ? evidencedCrashPattern(answer.patternId, answer.evidenceIds) : undefined;
}

function comparableInput(row: CrashComparisonCase): boolean {
  return row.inputStatus === 'ready' && !!row.inputHash && row.rule?.inputHash === row.inputHash &&
    row.model.inputHash === row.inputHash && row.model.reason !== 'approval-stale' &&
    row.model.status !== 'not-run' && row.model.status !== 'skipped' && (!row.rule.answer || !!citedPattern(row, 'rule'));
}

export function summarizeCrashComparison(rows: readonly CrashComparisonCase[], modelRequested = true,
  legacyScoring: boolean | 'historical-net' = false): CrashComparisonSummary {
  const inputStatuses = { ready: 0, invalid: 0, duplicate: 0, 'not-run': 0 };
  const modelStatuses = { completed: 0, timeout: 0, unavailable: 0, invalid: 0, skipped: 0, cancelled: 0, 'not-run': 0 };
  const changes = { improved: 0, regressed: 0, changedWrong: 0, unchanged: 0, unscored: 0, notCovered: 0 };
  const pairedScoring = legacyScoring === false;
  const coverage = { all: { sent: 0, paired: 0, answered: 0 }, labeled: { sent: 0, paired: 0, answered: 0 },
    sentCandidateMisses: 0 };
  let samples = 0, ruleHits = 0, modelHits = 0, pairedGain = 0;
  for (const row of rows) {
    inputStatuses[row.inputStatus]++;
    modelStatuses[row.model.status]++;
    const expected = row.inputStatus === 'duplicate' ? undefined : row.truth?.expectedPattern;
    let baseline: string | undefined, reviewed: string | undefined;
    if (pairedScoring) {
      baseline = row.inputStatus === 'ready' && row.inputHash && row.rule?.inputHash === row.inputHash
        ? citedPattern(row, 'rule') : undefined;
      const sent = modelRequested && sentSample(row), paired = sent && comparableInput(row);
      reviewed = paired && row.model.status === 'completed' ? citedPattern(row, 'model') : undefined;
      for (const counters of expected ? [coverage.all, coverage.labeled] : [coverage.all]) {
        if (sent) counters.sent++;
        if (paired) counters.paired++;
        if (reviewed) counters.answered++;
      }
      if (expected && paired) {
        pairedGain += Number(reviewed === expected) - Number(baseline === expected);
        if (!row.model.sentCandidateIds!.includes(expected)) coverage.sentCandidateMisses++;
      }
    } else {
      // 仅供归档读回。老包没有实际候选集，必须用原口径验证其既存摘要。
      baseline = evidencedCrashPattern(row.rule?.answer?.patternId, row.rule?.answer?.evidenceIds);
      reviewed = row.model.status === 'completed'
        ? evidencedCrashPattern(row.model.answer?.patternId, row.model.answer?.evidenceIds) : undefined;
    }
    if (expected) {
      samples++;
      if (baseline === expected) ruleHits++;
      if (reviewed === expected) modelHits++;
      if (row.inputStatus === 'ready' && !row.candidateIds.includes(expected)) changes.notCovered++;
    }
    if (!expected || !reviewed || legacyScoring === true && !baseline) changes.unscored++;
    else if (baseline === reviewed) changes.unchanged++;
    else if (reviewed === expected) changes.improved++;
    else if (baseline === expected) changes.regressed++;
    else changes.changedWrong++;
  }
  return { samples: rows.length, inputStatuses, modelStatuses, changes,
    ...(pairedScoring ? { coverage, netGain: coverage.labeled.paired ? pairedGain : null }
      : legacyScoring === 'historical-net' ? { netGain: modelRequested && samples ? modelHits - ruleHits : null } : {}),
    accuracy: { samples, ruleHits, modelHits, ruleRate: samples ? ruleHits / samples : null,
      modelRate: (pairedScoring ? coverage.labeled.paired : modelRequested && samples) ? modelHits / samples : null },
    timing: { rule: timings(rows.map(row => row.rule?.elapsedMs)), enhanced: timings(rows.map(row => row.model.totalMs)),
      additional: timings(rows.map(row => row.model.elapsedMs)) } };
}

function evidenceDelta(row: CrashComparisonCase): NonNullable<CrashComparisonCase['evidenceDelta']> {
  const known = new Set(row.evidence.map(item => item.id));
  const ruleOnly = [...new Set(row.rule?.answer?.evidenceIds.filter(id => known.has(id)) ?? [])];
  if (row.model.status !== 'completed' || !row.model.answer) {
    return { status: 'no-model-answer', retained: [], added: [], ruleOnly };
  }
  const reviewed = [...new Set(row.model.answer.evidenceIds)];
  if (!sentSample(row) || !comparableInput(row) || !citedPattern(row, 'model')) {
    return { status: 'incomparable', retained: [], added: [], ruleOnly };
  }
  return {
    status: !row.rule?.answer ? 'added' : row.rule.answer.patternId === row.model.answer.patternId ? 'same' : 'changed',
    retained: ruleOnly.filter(id => reviewed.includes(id)),
    added: reviewed.filter(id => !ruleOnly.includes(id)),
    ruleOnly: ruleOnly.filter(id => !reviewed.includes(id))
  };
}

function unobserved({ caseId, truth, truthHash }: CaseSpec): CrashComparisonCase {
  return { caseId, inputStatus: 'not-run', sourceHash: null, inputHash: null, candidateIds: [],
    truth, truthHash, rule: null, evidence: [],
    model: { status: 'not-run', reason: 'batch-budget', inputHash: null, location: null, answer: null, elapsedMs: null, totalMs: null,
      attempts: 0, sentCandidateIds: [] } };
}

interface ComparisonApproval {
  projectRoot: string;
  modelId: string;
  configHash: string;
  configRevision: number;
  inputHash: string;
  samples: number;
}

export interface CrashReviewSelection {
  modelId: string;
  /** 受信宿主批准当次计划：返回所批准的精确计划哈希，拒绝返回 null。 */
  authorize?: (plan: Readonly<CrashReviewSendPlan>, signal: AbortSignal) => Promise<string | null>;
}
interface CrashComparisonInput {
  projectRoot: string; input?: string; manifest?: string; knowledge?: KnowledgeAccess; signal?: AbortSignal;
  imported?: { path: string; sourceHash: string; configRevision: number };
}
type LegacyComparison = CrashComparisonInput & {
  modelId: string; approve?: (snapshot: ComparisonApproval) => Promise<void>; review?: never;
};
type PlannedComparison = CrashComparisonInput & { modelId?: never; approve?: never; review?: CrashReviewSelection; host?: 'dsh' };
interface PendingReview {
  row: CrashComparisonCase;
  request: NonNullable<Awaited<ReturnType<typeof prepareCrashComparison>>['request']>;
  verify(): Promise<void>;
}

function modelRecord(id: string, configHash: string, provider: ProviderConfig): CrashComparisonModelRecord {
  return { configId: id, modelId: redact(provider.model), actualVersion: null, configHash,
    provider: provider.type, contextTokens: providerCapabilities(provider).contextTokens };
}

async function verifySelection(store: ModelSettingsStore, revision: number, entry: { id: string }): Promise<void> {
  const live = await store.read(), current = live.models.find(item => item.id === entry.id);
  if (!current || live.revision !== revision || stableHash(current) !== stableHash(entry))
    throw Error('CRASH_COMPARE_STALE: 模型配置已变化');
}

async function askAuthorization(authorize: NonNullable<CrashReviewSelection['authorize']>, plan: Readonly<CrashReviewSendPlan>,
  signal: AbortSignal): Promise<string | null> {
  signal.throwIfAborted();
  let abort: () => void = () => {};
  try {
    return await Promise.race([new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
    }), Promise.resolve().then(() => { signal.throwIfAborted(); return authorize(plan, signal); })]);
  } finally { signal.removeEventListener('abort', abort); }
}

async function runPlannedReview(projectRoot: string, selection: CrashReviewSelection | undefined, rows: CrashComparisonCase[],
  pending: PendingReview[], guarded: AnalysisInputs[], knowledgeHash: string, signal: AbortSignal, externalSignal?: AbortSignal,
  requiredRevision?: number): Promise<Pick<CrashComparisonReportV2, 'model' | 'review'>> {
  let plan: Readonly<CrashReviewSendPlan> | null = null, model: CrashComparisonModelRecord | null = null;
  const finish = (status: CrashReviewDisclosure['status'], reason?: CrashComparisonModel['reason']) => {
    for (const { row } of pending) if (row.model.reason === 'approval-required' && reason) {
      row.model.status = reason === 'cancelled' ? 'cancelled' : reason === 'batch-budget' ? 'not-run' : 'skipped';
      row.model.reason = reason;
    }
    return { model, review: { status, plan } };
  };
  const interrupted = () => finish(externalSignal?.aborted ? 'cancelled' : 'budget-exhausted',
    externalSignal?.aborted ? 'cancelled' : 'batch-budget');
  if (!selection) return finish('not-requested');
  const { modelId, authorize } = selection;
  if (signal.aborted) return interrupted();
  if (!pending.length) return finish('no-eligible-input');
  const store = new ModelSettingsStore();
  const config = await store.read().catch(() => null);
  if (signal.aborted) return interrupted();
  if (!config) return finish('config-unavailable', 'config-unavailable');
  if (requiredRevision !== undefined && requiredRevision !== config.revision) return finish('stale', 'approval-stale');
  const entry = config.models.find(item => item.id === modelId);
  if (!entry) return finish('not-configured', 'not-configured');
  const provider = entry.provider;
  const configHash = stableHash({ id: entry.id, revision: config.revision, provider });
  model = modelRecord(entry.id, configHash, provider);
  // 发起宿主审批前核对凭据。不可读时保留已完成的规则分析。
  if (authorize) {
    try { await providerCredential(provider, signal, config.revision); }
    catch { return signal.aborted ? interrupted() : finish('credential-unavailable', 'credential-unavailable'); }
  }
  const scope = {
    schemaVersion: CRASH_REVIEW_SEND_SCHEMA, payloadSchema: CRASH_REVIEW_EVIDENCE_SCHEMA,
    projectId: contentHash(projectRoot),
    inputHash: stableHash({ manifest: guarded.flatMap(files => files.identities), rules: CRASH_COMPARISON_RULES_HASH,
      knowledge: knowledgeHash, coreVersion: CORE_VERSION,
      cases: rows.map(({ caseId, inputHash, sourceHash, truthHash }) => [caseId, inputHash, sourceHash, truthHash]) }),
    model: Object.freeze({ configId: entry.id, modelId: model.modelId, provider: provider.type,
      origin: new URL(provider.endpoint).origin, configHash, configRevision: config.revision }),
    samples: pending.length, dataCategories: Object.freeze(CRASH_REVIEW_DATA_CATEGORIES),
    payloads: Object.freeze(pending.map(({ row, request }) => Object.freeze({
      caseId: row.caseId, payloadHash: request.payloadHash, bytes: request.bytes, evidenceIds: request.evidenceIds,
      candidateIds: request.candidateIds
    })))
  } as const;
  plan = Object.freeze({ ...scope, planHash: stableHash(scope) });
  if (!authorize) return finish('approval-required');
  const accepted = await askAuthorization(authorize, plan, signal).catch(() => null);
  if (signal.aborted) return interrupted();
  if (accepted === null) return finish('rejected', 'approval-denied');
  if (accepted !== plan.planHash) return finish('stale', 'approval-stale');
  const verifyCommon = async () => {
    signal.throwIfAborted();
    for (const files of guarded) await files.verify();
    await verifySelection(store, config.revision, entry);
    signal.throwIfAborted();
  };
  // 整批先复验，避免批准期间任一附件变化时部分样本已发出。发送只使用准备好的消息。
  try { await verifyCommon(); for (const item of pending) await item.verify(); }
  catch { return signal.aborted ? interrupted() : finish('stale', 'approval-stale'); }
  const transport = provider.type === 'local' ? localCrashComparisonModel(provider, config.revision)
    : createTextModel(provider, 'chat', config.revision);
  for (const { row, request, verify } of pending) {
    try { await verify(); await verifyCommon(); }
    catch { return signal.aborted ? interrupted() : finish('stale', 'approval-stale'); }
    const result = await request.execute(transport, signal);
    if (result.model.reason === 'approval-stale') return finish('stale', 'approval-stale');
    // 响应到达后再次确认身份；已过期的结果绝不写入报告。
    try { await verify(); await verifyCommon(); }
    catch {
      const cancelled = externalSignal?.aborted, expired = signal.aborted && !cancelled;
      row.model = { ...result.model, answer: null, verification: undefined,
        status: cancelled ? 'cancelled' : expired ? 'timeout' : 'skipped',
        reason: cancelled ? 'cancelled' : expired ? 'batch-budget' : 'approval-stale' };
      return signal.aborted ? interrupted() : finish('stale', 'approval-stale');
    }
    Object.assign(row, result);
  }
  return finish('approved');
}

export function runCrashComparison(options: LegacyComparison): Promise<CrashComparisonReportV1>;
export function runCrashComparison(options: PlannedComparison): Promise<CrashComparisonReportV2>;
export async function runCrashComparison(options: LegacyComparison | PlannedComparison): Promise<CrashComparisonReport> {
  const projectRoot = await fs.realpath(options.projectRoot);
  if ([options.input, options.manifest, options.imported].filter(value => value !== undefined).length !== 1 ||
    options.imported && options.approve || options.modelId !== undefined && options.review !== undefined ||
    options.approve !== undefined && options.modelId === undefined) inputError('请选择唯一输入和模型授权方式');
  const guarded: AnalysisInputs[] = [];
  let value: unknown = { schemaVersion: CRASH_COMPARE_MANIFEST, cases: [{ caseId: 'sample-1', input: options.input }] };
  if (options.manifest !== undefined) {
    const name = relative(options.manifest);
    const files = new AnalysisInputs(projectRoot, options.signal);
    try { value = JSON.parse(await files.text(name, CRASH_COMPARE_MAX_MANIFEST_BYTES)); }
    catch { options.signal?.throwIfAborted(); inputError('清单不存在、不可读、超限或不是有效 JSON'); }
    guarded.push(files);
  }
  const logLimit = (name: string) => /\.zip$/i.test(name) ? MAX_CRASH_ARCHIVE_BYTES : MAX_LOG_BYTES;
  const imported = options.imported;
  const importFiles = imported && AnalysisInputs.forCrashImport(projectRoot, imported.path, imported.sourceHash, options.signal);
  let importBytes: Buffer | undefined;
  if (imported && importFiles) {
    try {
      importBytes = await importFiles.read(imported.path, logLimit(imported.path));
      const name = imported.path.split('/').at(-1);
      const metadata = JSON.parse(await importFiles.text(`.quallens/imports/${imported.sourceHash}/identity.json`, 4096));
      if (metadata.schema !== 'quallens.crash-import/1' || metadata.name !== name ||
        metadata.size !== importBytes.length || metadata.contentHash !== imported.sourceHash ||
        importFiles.identities[0]?.contentHash !== imported.sourceHash) throw Error('identity');
    } catch { options.signal?.throwIfAborted(); throw Error('CRASH_COMPARE_IMPORT: 导入副本不存在或已变化'); }
  }
  const cases = imported ? [{ caseId: 'sample-1', input: imported.path, attachments: {}, truth: null, truthHash: null } as CaseSpec]
    : parseManifest(value, options.approve || 'host' in options && options.host === 'dsh' ? 5 : CRASH_COMPARE_MAX_CASES);
  const legacy = await legacyReview(projectRoot, options.modelId, imported?.configRevision);
  const sealed = new Map<string, string>();
  if (options.approve && legacy) {
    // 只在内存中保留批准身份；普通文件仍通过受限读取和真实内容校验。
    let remaining = CRASH_COMPARE_MAX_TOTAL_BYTES;
    for (const item of cases) {
      const files = new AnalysisInputs(projectRoot, options.signal);
      try {
        remaining -= (await files.read(item.input, Math.min(logLimit(item.input), remaining))).length;
        for (const key of Object.keys(item.attachments) as AttachmentKey[])
          remaining -= (await files.read(item.attachments[key]!, Math.min(attachmentLimits[key], remaining))).length;
      } catch { options.signal?.throwIfAborted(); inputError('批准所需输入不可读、越界或超出预算'); }
      guarded.push(files);
    }
    for (const { identities } of guarded) for (const identity of identities) {
      const previous = sealed.get(identity.path);
      if (previous && previous !== identity.contentHash) throw Error('CRASH_COMPARE_STALE: 输入已变化');
      sealed.set(identity.path, identity.contentHash);
    }
    await options.approve({ projectRoot, modelId: legacy.model.configId, configHash: legacy.model.configHash,
      configRevision: legacy.revision, samples: cases.length,
      inputHash: stableHash([...sealed.entries()]) });
    options.signal?.throwIfAborted();
  }
  const deadline = AbortSignal.timeout(options.approve || 'host' in options && options.host === 'dsh'
    ? 5 * 60_000 : CRASH_COMPARE_BATCH_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  if (options.approve) {
    try {
      for (const files of guarded) {
        signal.throwIfAborted();
        await files.verify();
      }
      await legacy?.verify();
    } catch { signal.throwIfAborted(); throw Error('CRASH_COMPARE_STALE: 批准的输入或模型配置已变化'); }
  }
  const ensureSealed = (name: string, hash: string) => {
    if (options.approve && sealed.get(name) !== hash) throw Error('CRASH_COMPARE_STALE: 批准的输入已变化');
  };
  const startedAt = new Date().toISOString(), rows: CrashComparisonCase[] = [];
  const pending: PendingReview[] = [];
  const seen = new Set<string>();
  let usedBytes = 0;
  for (const item of cases) {
    const row = unobserved(item);
    rows.push(row);
    if (signal.aborted || usedBytes >= CRASH_COMPARE_MAX_TOTAL_BYTES) {
      if (options.signal?.aborted) row.model.reason = 'cancelled';
      continue;
    }
    const files = new AnalysisInputs(projectRoot, signal), attachments = item.attachments;
    const read = async (relative: string, limit: number) => {
      const bytes = await files.read(relative, Math.min(limit, CRASH_COMPARE_MAX_TOTAL_BYTES - usedBytes));
      usedBytes += bytes.length;
      return bytes;
    };
    try {
      const inputStarted = performance.now();
      const bytes = importBytes ?? await read(item.input, logLimit(item.input));
      row.sourceHash = imported?.sourceHash ?? files.identities[0]!.contentHash;
      ensureSealed(item.input, row.sourceHash);
      const snapshot = decodeCrashBytes(bytes, item.input);
      const duplicateHash = contentHash(snapshot.text);
      if (seen.has(duplicateHash)) {
        row.inputStatus = 'duplicate'; row.model.reason = 'input';
        continue;
      }
      seen.add(duplicateHash);
      let hstackOutput: string | undefined;
      const attachmentHashes: string[] = [];
      const annex = new AnalysisInputs(projectRoot, signal);
      for (const key of Object.keys(attachments) as AttachmentKey[]) {
        const attached = await annex.read(attachments[key]!, Math.min(attachmentLimits[key], CRASH_COMPARE_MAX_TOTAL_BYTES - usedBytes));
        usedBytes += attached.length;
        const attachedHash = annex.identities.at(-1)!.contentHash;
        ensureSealed(attachments[key]!, attachedHash);
        attachmentHashes.push(stableHash([key, attachedHash]));
        if (key === 'hstackOutput') hstackOutput = new TextDecoder('utf-8', { fatal: true }).decode(attached);
      }
      const input: CrashInput = { projectRoot, signal, modelTransport: legacy?.transport,
        nativeLog: attachments.nativeLog, freezeSample: attachments.freezeSample, freezeProof: attachments.freezeProof,
        deviceRetest: attachments.deviceRetest, staticRescan: attachments.staticRescan,
        ...(attachments.sourceMap ? { symbols: { map: attachments.sourceMap, identity: attachments.symbolIdentity,
          nameCache: attachments.nameCache, ...(hstackOutput !== undefined ? { hstackOutput, mode: 'hstack' as const } : {}) } } : {}) };
      const verify = async () => { await (importFiles ?? files).verify(); await annex.verify(); };
      const comparison = { snapshot, sourceHash: row.sourceHash, attachmentHashes,
        inputElapsedMs: performance.now() - inputStarted,
        verifyInputs: async () => {
          if (legacy && (importFiles || options.approve)) {
            await (importFiles ?? files).verify().catch(() => { throw Error('CRASH_COMPARE_STALE: 样本已变化'); });
            await legacy.verify();
          }
          if (attachmentHashes.length) await annex.verify();
        } };
      const { observation: result, request } = legacy
        ? { observation: await compareCrash(input, options.knowledge, comparison), request: undefined }
        : await prepareCrashComparison(input, options.knowledge, comparison, options.review !== undefined);
      if (legacy && importFiles && !signal.aborted) {
        await importFiles.verify().catch(() => { throw Error('CRASH_COMPARE_STALE: 导入副本已变化'); });
        await legacy.verify();
      }
      const { rule, model, evidence, inputHash, candidateIds } = result;
      Object.assign(row, { inputStatus: 'ready', rule, model, evidence, inputHash, candidateIds });
      if (request) pending.push({ row, request, verify });
      if (deadline.aborted && !options.signal?.aborted && row.model.status === 'cancelled') {
        row.model.status = row.model.elapsedMs === null ? 'not-run' : 'timeout';
        row.model.reason = 'batch-budget';
      }
    } catch (error) {
      if (!signal.aborted && (importFiles || error instanceof Error && error.message.startsWith('CRASH_COMPARE_STALE'))) throw error;
      row.inputStatus = signal.aborted ? 'not-run' : 'invalid';
      row.model.reason = options.signal?.aborted ? 'cancelled' : deadline.aborted ? 'batch-budget' : 'input';
    }
  }
  const knowledgeHash = stableHash({ patterns: PATTERNS, corpus: options.knowledge?.identity });
  const reviewed = legacy ? null : await runPlannedReview(projectRoot, options.review, rows, pending, guarded, knowledgeHash, signal, options.signal,
    options.review ? imported?.configRevision : undefined);
  for (const row of rows) {
    if (row.inputStatus === 'ready') row.evidenceDelta = evidenceDelta(row);
  }
  const status = options.signal?.aborted ? 'cancelled' as const : rows.every(row => row.rule?.status === 'completed' &&
    (!legacy && !options.review || row.model.status === 'completed' && row.model.answer !== null)) ? 'completed' as const : 'incomplete' as const;
  const common = { reportId: randomUUID(), status, startedAt, finishedAt: new Date().toISOString(),
    projectId: contentHash(projectRoot), rulesHash: CRASH_COMPARISON_RULES_HASH,
    knowledgeHash, coreVersion: CORE_VERSION,
    evaluation: 'user-annotated' as const, cases: rows, summary: summarizeCrashComparison(rows, Boolean(legacy || options.review)) };
  return reviewed ? { ...common, schemaVersion: CRASH_REVIEW_REPORT_SCHEMA, ...reviewed }
    : { ...common, schemaVersion: CRASH_COMPARE_SCHEMA, model: legacy!.model };
}

async function legacyReview(_projectRoot: string, modelId: string | undefined, requiredRevision?: number) {
  if (modelId === undefined) return undefined;
  const store = new ModelSettingsStore(), config = await store.read();
  const entry = config.models.find(item => item.id === modelId);
  if (requiredRevision !== undefined && config.revision !== requiredRevision) throw Error('CRASH_COMPARE_STALE: 模型配置已变化');
  if (entry?.provider.type !== 'local') throw Error('CRASH_COMPARE_LOCAL_MODEL: 请通过 --model 选择已配置的本机模型');
  const { credential: _reference, ...provider } = entry.provider;
  const configHash = stableHash({ id: entry.id, revision: config.revision, provider });
  return { transport: localCrashComparisonModel(entry.provider, config.revision), model: modelRecord(entry.id, configHash, provider),
    revision: config.revision, verify: () => verifySelection(store, config.revision, entry) };
}
