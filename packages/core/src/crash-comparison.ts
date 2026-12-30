import { AsyncLocalStorage } from 'node:async_hooks';
import { channel } from 'node:diagnostics_channel';
import { CRASH_REVIEW_EVIDENCE_SCHEMA, stableHash, type CrashComparisonAnswer, type CrashComparisonLocation, type CrashComparisonModel,
  type CrashComparisonObservation } from '@quallens/contracts';
import { prepareCrash, redact, reviewCrashCandidates, validateLocalEndpoint, type CrashData, type CrashInput,
  type CrashModelTransport } from './crash.js';
import type { CrashImport } from './crash-import.js';
import { PATTERNS } from './crash-patterns.js';
import type { KnowledgeAccess } from './knowledge.js';

export const CRASH_COMPARISON_RULES_HASH = stableHash(PATTERNS);
export const CRASH_COMPARISON_TIMEOUT_MS = 45_000;
export interface CrashComparisonOptions {
  snapshot?: CrashImport;
  sourceHash?: string;
  attachmentHashes?: readonly string[];
  verifyInputs?: () => Promise<void>;
  inputElapsedMs?: number;
  modelTimeoutMs?: number;
}

function answer(candidate?: CrashData['top1'], citations = candidate?.evidenceIds): CrashComparisonAnswer | null {
  return candidate ? { patternId: candidate.pattern.id, mechanism: candidate.pattern.mechanism,
    name: candidate.pattern.name, evidenceIds: [...new Set(citations)] } : null;
}

const requestScope = new AsyncLocalStorage<symbol>();
const requestStarts = [channel('undici:request:create'), channel('http.client.request.start')];
/** complete 内还有本地凭据、授权正文和预算校验。只数本调用发起的 HTTP 请求或已取得的响应，不推断对端签收。 */
async function observeSend(call: (mark: () => void) => Promise<string>, onSent: () => void): Promise<string> {
  const scope = Symbol();
  let sent = false;
  const mark = () => { if (!sent) { sent = true; onSent(); } };
  const started = () => { if (requestScope.getStore() === scope) mark(); };
  for (const ch of requestStarts) ch.subscribe(started);
  try {
    const text = await requestScope.run(scope, call, mark);
    mark();
    return text;
  } catch (error) {
    if (error instanceof Error && /^MODEL_(HTTP|INCOMPLETE|OUTPUT_LIMIT|RESPONSE_FORMAT)(:|$)/.test(error.message)) mark();
    throw error;
  } finally { for (const ch of requestStarts) ch.unsubscribe(started); }
}

function location({ triggerSite, sourceReference, observedFrame }: CrashData['location']): CrashComparisonLocation | null {
  const site = triggerSite ?? sourceReference ?? observedFrame;
  if (!site) return null;
  const basis = triggerSite?.basis ?? (sourceReference ? 'source-reference' : 'observed-frame');
  return { file: site.file ? redact(site.file).slice(0, 4096) : null, line: site.line ?? null,
    column: site.column ?? null, evidenceId: site.evidenceId, basis };
}

async function prepareBaseline(input: CrashInput, knowledge: KnowledgeAccess | undefined, options: CrashComparisonOptions) {
  input.signal?.throwIfAborted();
  const started = performance.now();
  const { run, knowledgeHash } = await prepareCrash({ ...input, modelTransport: undefined, userContext: undefined },
    knowledge, options.snapshot);
  if (!input.signal?.aborted) await options.verifyInputs?.();
  const ruleMs = (options.inputElapsedMs ?? 0) + performance.now() - started;
  const sourceHash = options.sourceHash ?? run.data.importIdentity.contentHash;
  const inputHash = stableHash({ evidence: run.inputHash, sourceHash, attachments: options.attachmentHashes ?? [] });
  const site = location(run.data.location);
  const rule = { inputHash, status: run.status === 'completed' ? 'completed' as const : 'incomplete' as const,
    answer: answer(run.data.top1), location: site, elapsedMs: ruleMs };
  const model: CrashComparisonModel = { inputHash, status: 'skipped', reason: 'policy', location: site, answer: null,
    elapsedMs: null, totalMs: null, attempts: 0, sentCandidateIds: [] };
  const candidates = run.data.candidates;
  const evidenced = new Map(run.evidence.filter(item => !item.missing.length).map(item => [item.id, item.result]));
  const moduleErrors = run.data.facts.nativeModuleErrors?.length ?? 0;
  if (moduleErrors) evidenced.set('fact:nativeModuleErrors', `解析到 ${moduleErrors} 条 Native 模块加载错误`);
  return { run, knowledgeHash, sourceHash, inputHash, rule, model, candidates, evidenced };
}

function allowsReview(input: CrashInput, data: CrashData): boolean {
  return !input.nativeLog && !input.freezeSample && !input.freezeProof && !input.deviceRetest &&
    !input.staticRescan && data.location.buildMatch !== 'conflict';
}

function selectedEvidence(rule: CrashComparisonObservation['rule'], model: CrashComparisonModel,
  evidenced: ReadonlyMap<string, string>): CrashComparisonObservation['evidence'] {
  const selected = new Set([...(rule.answer?.evidenceIds ?? []), ...(model.answer?.evidenceIds ?? []),
    ...(rule.location ? [rule.location.evidenceId] : [])]);
  return [...selected].flatMap(id => {
    const text = evidenced.get(id);
    return text === undefined ? [] : [{ id, text: redact(text).slice(0, 360) }];
  });
}

/** 旧宿主仅使用数字回环；不会因为升级共享层获得远端发送能力。 */
export async function compareCrash(input: CrashInput, knowledge?: KnowledgeAccess,
  options: CrashComparisonOptions = {}): Promise<CrashComparisonObservation> {
  const transport = input.modelTransport;
  if (transport) {
    try {
      if (transport.identity.provider !== 'local') throw Error('provider');
      validateLocalEndpoint(transport.identity.endpoint);
    } catch { throw Error('CRASH_COMPARE_LOCAL_MODEL: 对照只允许显式配置的本机模型'); }
  }
  const { run, knowledgeHash, sourceHash, inputHash, rule, model, candidates, evidenced } =
    await prepareBaseline(input, knowledge, options);
  const ruleMs = rule.elapsedMs;
  if (input.signal?.aborted) { model.status = 'cancelled'; model.reason = 'cancelled'; }
  else if (!candidates.length || candidates.some(candidate => candidate.evidenceIds.some(id => !evidenced.has(id)))) {
    model.reason = 'insufficient-evidence';
  } else if (transport && allowsReview(input, run.data)) {
    const deadline = AbortSignal.timeout(Math.min(options.modelTimeoutMs ?? CRASH_COMPARISON_TIMEOUT_MS, CRASH_COMPARISON_TIMEOUT_MS));
    const signal = input.signal ? AbortSignal.any([input.signal, deadline]) : deadline;
    const modelStarted = performance.now();
    let lastReply = '';
    const candidateIds = candidates.map(item => item.pattern.id);
    const observed: CrashModelTransport = { identity: transport.identity, async complete(...args) {
      const text = await observeSend(() => transport.complete(...args), () => {
        model.attempts++; model.sentCandidateIds = candidateIds;
      });
      lastReply = typeof text === 'string' && text.length <= 64000 ? text : '';
      return text;
    } };
    const reviewed = await reviewCrashCandidates({ projectRoot: input.projectRoot, modelTransport: observed, signal },
      run, knowledgeHash, true);
    if (model.attempts) {
      model.elapsedMs = performance.now() - modelStarted;
      model.totalMs = ruleMs + model.elapsedMs;
    }
    if (input.signal?.aborted) { model.status = 'cancelled'; model.reason = 'cancelled'; }
    else if (deadline.aborted || reviewed.failureKind === 'timeout') { model.status = 'timeout'; model.reason = 'deadline'; }
    else if (reviewed.status === 'completed') {
      model.status = 'completed';
      model.reason = null;
      // 旧协议的验证器返回本地解释及最小引用；只从已通过验证的同一次回复取回实际引用。
      const citations = parseResponse(lastReply)?.evidenceIds;
      if (Array.isArray(citations) && citations.every((id): id is string => typeof id === 'string' && evidenced.has(id)))
        model.answer = answer(candidates.find(item => item.pattern.id === reviewed.output?.patternId), citations);
    } else if (reviewed.status === 'invalid') { model.status = 'invalid'; model.reason = 'invalid-output'; }
    else { model.status = 'unavailable'; model.reason = 'transport'; }
  }
  return { sourceHash, inputHash, rulesHash: CRASH_COMPARISON_RULES_HASH,
    knowledgeHash, candidateIds: candidates.map(item => item.pattern.id), rule, model,
    evidence: selectedEvidence(rule, model, evidenced) };
}

const EVIDENCE_KINDS = {
  errorName: 'error-type', signal: 'signal', signalCode: 'signal-code', message: 'error-message-match',
  fatalMessage: 'fatal-message-match', detector: 'detector', detectorMessage: 'detector-message-match',
  faultAddress: 'address-check', nativeHint: 'native-hint-match', nativeModuleErrors: 'module-error-count',
  code: 'error-code-present'
} as const;
const SYSTEM = '你只复核本地规则已经匹配的直接故障机制。候选是规则假设，不能确认业务根因、改写定位或执行修复。' +
  '证据摘要不含原始日志、符号和源码；不能补造现场。仅返回 JSON：选择候选时给出 patternId 与 evidenceIds，' +
  '证据必须引用摘要内 ID 并包含该候选全部必要 ID；无法判断时仅返回 {"patternId":null}。';

type Candidate = NonNullable<CrashData['top1']>;
interface SummaryEvidence { id: string; kind: string; value?: string | number; index?: number; hasSourcePosition?: boolean }
function evidenceSummary(id: string, facts: CrashData['facts'], candidates: readonly Candidate[]): SummaryEvidence | undefined {
  const frame = /^fact:frame:(\d+)$/.exec(id);
  if (frame) {
    const index = Number(frame[1]), value = facts.frames[index];
    return value && { id, kind: 'stack-frame', index, hasSourcePosition: Boolean(value.file && value.line) };
  }
  const key = id.slice('fact:'.length) as keyof typeof EVIDENCE_KINDS;
  if (!id.startsWith('fact:') || !Object.hasOwn(EVIDENCE_KINDS, key)) return undefined;
  const value = key === 'nativeModuleErrors' ? facts.nativeModuleErrors?.length
    : key === 'signal' || key === 'signalCode' || key === 'detector' || key === 'errorName'
      ? candidates.some(({ pattern }) => pattern.trigger[key] === facts[key] ||
        (key === 'errorName' && facts.errorName !== undefined && pattern.acceptedErrorNames?.includes(facts.errorName)))
        ? facts[key] : undefined : undefined;
  // 只投影规则枚举、计数和匹配标记；任何日志字符串均不进入摘要。
  return { id, kind: EVIDENCE_KINDS[key], ...(value === undefined ? {} : { value }) };
}

interface ReviewRequest {
  payloadHash: string;
  bytes: number;
  evidenceIds: readonly string[];
  candidateIds: readonly string[];
  execute(transport: CrashModelTransport, signal: AbortSignal): Promise<Pick<CrashComparisonObservation, 'model' | 'evidence'>>;
}

function makeReviewRequest(rule: CrashComparisonObservation['rule'], facts: CrashData['facts'], candidates: readonly Candidate[],
  evidenced: ReadonlyMap<string, string>): ReviewRequest | undefined {
  const projected = new Map<string, SummaryEvidence>();
  const eligible = candidates.filter(candidate => candidate.evidenceIds.every(id => {
    const summary = evidenced.has(id) ? evidenceSummary(id, facts, candidates) : undefined;
    if (summary) projected.set(id, summary);
    return summary !== undefined;
  }));
  if (!eligible.length) return undefined;
  const answers = new Map(eligible.map(candidate => [candidate.pattern.id, { answer: answer(candidate)!,
    verification: { mechanismExplanation: candidate.pattern.cause, missingEvidence: ['直接机制不能确认业务根因'],
      steps: [candidate.pattern.verify] } }]));
  const ids = new Set(eligible.flatMap(candidate => candidate.evidenceIds));
  const messages = [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify({
    schemaVersion: CRASH_REVIEW_EVIDENCE_SCHEMA,
    facts: { family: facts.family, frameCount: facts.frames.length },
    candidates: eligible.map(({ pattern, evidenceIds }) => ({
      pattern: { id: pattern.id, name: pattern.name, classification: pattern.classification },
      evidenceIds, matchKinds: [...new Set(evidenceIds.map(id => projected.get(id)!.kind))]
    })),
    evidence: [...ids].map(id => projected.get(id)!)
  }) }];
  const bytes = Buffer.byteLength(JSON.stringify(messages)), payloadHash = stableHash(messages);
  if (bytes > 24 * 1024) return undefined;
  const localEvidence = new Map([...new Set([...ids, ...(rule.answer?.evidenceIds ?? []),
    ...(rule.location ? [rule.location.evidenceId] : [])])]
    .flatMap(id => evidenced.has(id) ? [[id, redact(evidenced.get(id)!).slice(0, 360)] as const] : []));
  return requestFor(messages, payloadHash, bytes, rule, answers, ids, localEvidence);
}

function requestFor(messages: { role: string; content: string }[], payloadHash: string, bytes: number,
  rule: CrashComparisonObservation['rule'],
  answers: ReadonlyMap<string, { answer: CrashComparisonAnswer; verification: NonNullable<CrashComparisonModel['verification']> }>,
  allowed: ReadonlySet<string>, evidenced: ReadonlyMap<string, string>): ReviewRequest {
  const candidateIds = Object.freeze([...answers.keys()]);
  return { payloadHash, bytes, candidateIds, evidenceIds: Object.freeze([...allowed]), async execute(transport, outer) {
    const started = performance.now(), deadline = AbortSignal.timeout(CRASH_COMPARISON_TIMEOUT_MS);
    const signal = AbortSignal.any([outer, deadline]);
    const model: CrashComparisonModel = { status: 'invalid', reason: 'invalid-output', inputHash: rule.inputHash,
      location: rule.location, answer: null, elapsedMs: null, totalMs: null, attempts: 0, sentCandidateIds: [] };
    try {
      signal.throwIfAborted();
      const measurement: NonNullable<CrashComparisonModel['measurement']> = { firstResponseMs: null, inputTokens: null, outputTokens: null };
      const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
      const text = await observeSend(mark => transport.complete(messages.map(message => ({ ...message })), signal, payloadHash, {
        firstByte: () => { mark(); measurement.firstResponseMs ??= performance.now() - started; },
        usage: (input, output) => { mark(); measurement.inputTokens = count(input); measurement.outputTokens = count(output); }
      }), () => { model.attempts = 1; model.sentCandidateIds = candidateIds; model.measurement = measurement; });
      signal.throwIfAborted();
      const value = typeof text === 'string' && Buffer.byteLength(text) <= 64000 ? parseResponse(text) : undefined;
      if (value && value.patternId === null && Object.keys(value).length === 1) {
        model.status = 'completed'; model.reason = 'abstained';
      } else if (value && typeof value.patternId === 'string' && Object.keys(value).length === 2 && Array.isArray(value.evidenceIds)) {
        const candidate = answers.get(value.patternId), evidenceIds: unknown[] = value.evidenceIds;
        if (candidate && evidenceIds.length <= allowed.size && new Set(evidenceIds).size === evidenceIds.length &&
          evidenceIds.every((id): id is string => typeof id === 'string' && allowed.has(id)) &&
          candidate.answer.evidenceIds.every(id => evidenceIds.includes(id))) {
          model.status = 'completed'; model.reason = null;
          model.answer = { ...candidate.answer, evidenceIds: [...evidenceIds] }; model.verification = candidate.verification;
        }
      }
    } catch (error) {
      const code = error instanceof Error ? error.message.split(':', 1)[0] : '';
      if (outer.aborted) { model.status = 'cancelled'; model.reason = 'cancelled'; }
      else if (deadline.aborted || code === 'MODEL_TIMEOUT') { model.status = 'timeout'; model.reason = 'deadline'; }
      else if (code === 'MODEL_APPROVED_PAYLOAD_CHANGED') { model.status = 'skipped'; model.reason = 'approval-stale'; }
      else if (code === 'MODEL_CONTEXT_EXCEEDED' || code === 'MODEL_INPUT_LIMIT') { model.status = 'skipped'; model.reason = 'policy'; }
      else if (code?.startsWith('MODEL_CREDENTIAL')) { model.status = 'skipped'; model.reason = 'credential-unavailable'; }
      else if (!['MODEL_INCOMPLETE', 'MODEL_OUTPUT_LIMIT', 'MODEL_RESPONSE_FORMAT'].includes(code!)) {
        model.status = 'unavailable'; model.reason = 'transport';
      }
    }
    if (model.attempts) {
      model.elapsedMs = performance.now() - started;
      model.totalMs = rule.elapsedMs + model.elapsedMs;
    }
    return { model, evidence: selectedEvidence(rule, model, evidenced) };
  } };
}

function parseResponse(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch { return undefined; }
}

/** 准备阶段只读取本地证据。待发消息在内存固定，执行时使用原快照。 */
export async function prepareCrashComparison(input: CrashInput, knowledge?: KnowledgeAccess, options: CrashComparisonOptions = {},
  prepareReview = true): Promise<{ observation: CrashComparisonObservation; request?: ReviewRequest }> {
  const { run, knowledgeHash, sourceHash, inputHash, rule, model, candidates, evidenced } =
    await prepareBaseline(input, knowledge, options);
  const policyAllows = allowsReview(input, run.data) && run.data.facts.family !== 'freeze';
  const request = prepareReview && policyAllows && !input.signal?.aborted
    ? makeReviewRequest(rule, run.data.facts, candidates, evidenced) : undefined;
  if (input.signal?.aborted) { model.status = 'cancelled'; model.reason = 'cancelled'; }
  else if (!prepareReview) model.reason = 'not-requested';
  else if (policyAllows) model.reason = request ? 'approval-required' : 'insufficient-evidence';
  return { observation: { sourceHash, inputHash, knowledgeHash, rulesHash: CRASH_COMPARISON_RULES_HASH, rule, model,
    candidateIds: candidates.map(candidate => candidate.pattern.id), evidence: selectedEvidence(rule, model, evidenced) }, request };
}
