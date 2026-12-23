import { stableHash, type QualityRun } from '@quallens/contracts';
import { matchPatterns } from './crash-patterns.js';
import type { CrashData } from './crash.js';
export interface ExpectedFinding {
  ruleId: string; file: string; start: number; end: number;
  /** Exact expression or property span annotated separately from the discovery interval. */
  actionable?: { start: number; end: number };
}
/** Source offsets are UTF-16 [start,end); frame/resource identities are exact, reviewer-defined keys. */
export interface EvaluationLocation { kind: 'source' | 'frame' | 'resource'; identity: string; start?: number; end?: number }
export interface ExpectedIssue { mechanism: string; location: EvaluationLocation }
interface BusinessRootCause { responsibility: string; trigger: string; evidenceIds: string[] }
interface CrashBusinessTruth {
  incidentHash: string;
  source?: EvaluationLocation;
  /** null means the frozen input lacks decisive evidence. */
  rootCause: BusinessRootCause | null;
  repairRequired: boolean;
}
interface CrashBusinessObservation {
  incidentHash?: string;
  source?: EvaluationLocation;
  rootCause?: BusinessRootCause;
  suggestion?: 'specific' | 'request-evidence' | 'none';
  repair?: { triggerHash: string; receiptHash: string; originalPassed: boolean; normalPassed: boolean;
    negativePassed: boolean; observationPassed: boolean };
}
export interface EvaluationCase {
  id: string; task: 'scan' | 'crash' | 'harmony'; input: string; inputHash: string;
  sourceFile?: string; expectedFindings?: ExpectedFinding[]; expectedPattern?: string; contextHash?: string;
  system?: { api: number; scenario: string }; expectedIssues?: ExpectedIssue[];
  businessTruth?: CrashBusinessTruth;
  provenance?: {
    url: string; sourceHash: string; acquiredAt: string; independent: boolean;
    contamination: string[]; reviewerId: string; reviewedAt: string; truthHash: string;
    reviewMode?: 'independent' | 'developer-self-review';
  };
}
export interface EvaluationOutcome {
  id: string; status: string; findings?: { ruleId: string; file: string; range: { start: number; end: number } }[];
  pattern?: string; modelStatus?: string; error?: string; runPath?: string; durationMs?: number;
  top1Source?: 'rule' | 'model'; evidenceIds?: string[];
  issues?: { mechanism: string; api: number; location?: EvaluationLocation; evidenceIds: string[] }[];
  business?: CrashBusinessObservation;
}
const hashPattern = /^[a-f0-9]{64}$/;
const outcomeStatuses = ['queued', 'running', 'completed', 'incomplete', 'failed', 'cancelled'] as const;
type OutcomeStatus = typeof outcomeStatuses[number];
const present = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const rangeValid = (start: number, end: number) =>
  Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start;
const apiValid = (api: number) => Number.isSafeInteger(api) && api >= 20 && api <= 1000;
const locationValid = (v: EvaluationLocation) => !!v && present(v.identity) && v.identity.length <= 2000 &&
  (v.kind === 'source' ? rangeValid(v.start!, v.end!) :
    ['frame', 'resource'].includes(v.kind) && v.start === undefined && v.end === undefined);
const evidenceValid = (ids: string[] | undefined) => Array.isArray(ids) && ids.length > 0 && ids.length <= 1000 &&
  ids.every(id => present(id) && id.length <= 2000) && new Set(ids).size === ids.length;
export function evidencedCrashPattern(pattern: string | undefined, evidenceIds: string[] | undefined): string | undefined {
  return pattern && evidenceValid(evidenceIds) ? pattern : undefined;
}
const businessCauseValid = (v: BusinessRootCause) => !!v && present(v.responsibility) && v.responsibility.length <= 2000 &&
  present(v.trigger) && v.trigger.length <= 2000 && evidenceValid(v.evidenceIds);
const businessObservationValid = (v: CrashBusinessObservation) => !!v && typeof v === 'object' && !Array.isArray(v) &&
  (v.incidentHash === undefined || hashPattern.test(v.incidentHash)) &&
  (v.source === undefined || locationValid(v.source)) &&
  (v.rootCause === undefined || businessCauseValid(v.rootCause)) &&
  (v.suggestion === undefined || ['specific', 'request-evidence', 'none'].includes(v.suggestion)) &&
  (v.repair === undefined || !!v.repair && hashPattern.test(v.repair.triggerHash) && hashPattern.test(v.repair.receiptHash) &&
    [v.repair.originalPassed, v.repair.normalPassed, v.repair.negativePassed, v.repair.observationPassed]
      .every(value => typeof value === 'boolean'));
const locationMatches = (a: EvaluationLocation, b?: EvaluationLocation) => !!b &&
  a.kind === b.kind && a.identity === b.identity &&
  (a.kind !== 'source' || a.start! < b.end! && a.end! > b.start!);
export function truthHash(c: EvaluationCase): string {
  return stableHash({ task: c.task, inputHash: c.inputHash, contextHash: c.contextHash, sourceFile: c.sourceFile,
    expectedFindings: c.expectedFindings, expectedPattern: c.expectedPattern,
    ...(c.businessTruth === undefined ? {} : { businessTruth: c.businessTruth }),
    ...(c.task === 'harmony' ? { system: c.system, expectedIssues: c.expectedIssues } : {}) });
}
export function validateEvaluationCases(cases: EvaluationCase[]): void {
  if (!Array.isArray(cases) || !cases.length || cases.length > 1000) throw Error('EVALUATION_CASES');
  const ids = new Set<string>(), inputs = new Set<string>();
  for (const c of cases) {
    if (!c || !present(c.id) || !present(c.input) || !hashPattern.test(c.inputHash) ||
      !['scan', 'crash', 'harmony'].includes(c.task) || ids.has(c.id) || inputs.has(c.inputHash) ||
      c.contextHash !== undefined && !hashPattern.test(c.contextHash) ||
      c.sourceFile !== undefined && !present(c.sourceFile)) throw Error('EVALUATION_CASE_IDENTITY');
    ids.add(c.id); inputs.add(c.inputHash);
    if (c.businessTruth !== undefined) {
      const v = c.businessTruth;
      if (c.task !== 'crash' || !v || !hashPattern.test(v.incidentHash) ||
        v.source !== undefined && !locationValid(v.source) ||
        v.rootCause !== null && !businessCauseValid(v.rootCause) ||
        typeof v.repairRequired !== 'boolean' || v.repairRequired && v.rootCause === null)
        throw Error('EVALUATION_BUSINESS_TRUTH');
    }
    if (c.task !== 'harmony' && (c.system !== undefined || c.expectedIssues !== undefined))
      throw Error('EVALUATION_UNEXPECTED_TRUTH');
    if (c.task === 'scan') {
      if (!Array.isArray(c.expectedFindings) || c.expectedFindings.length > 1000 || c.expectedPattern !== undefined)
        throw Error('EVALUATION_SCAN_TRUTH');
      const seen = new Set<string>(), anchors = new Set<string>();
      for (const f of c.expectedFindings) {
        if (!f || !present(f.ruleId) || !present(f.file) || !rangeValid(f.start, f.end))
          throw Error('EVALUATION_FINDING_TRUTH');
        const key = stableHash([f.ruleId, f.file, f.start, f.end]);
        if (seen.has(key)) throw Error('EVALUATION_FINDING_TRUTH');
        seen.add(key);
        if (f.actionable !== undefined) {
          const a = f.actionable;
          if (!a || !rangeValid(a.start, a.end) || a.start < f.start || a.end > f.end)
            throw Error('EVALUATION_FINDING_TRUTH');
          const anchor = stableHash([f.ruleId, f.file, a.start, a.end]);
          if (anchors.has(anchor)) throw Error('EVALUATION_FINDING_TRUTH');
          anchors.add(anchor);
        }
      }
    } else if (c.task === 'crash') {
      if (!present(c.expectedPattern) || c.expectedFindings !== undefined) throw Error('EVALUATION_CRASH_TRUTH');
    } else if (!c.system || !apiValid(c.system.api) || !present(c.system.scenario) || c.system.scenario.length > 100 ||
      c.expectedPattern !== undefined || c.expectedFindings !== undefined || !Array.isArray(c.expectedIssues) ||
      c.expectedIssues.length > 1000 || c.expectedIssues.some(i => !i || !present(i.mechanism) || !locationValid(i.location)) ||
      new Set(c.expectedIssues.map(i => stableHash(i))).size !== c.expectedIssues.length) throw Error('EVALUATION_HARMONY_TRUTH');
  }
}
export interface EvaluationDataset {
  schemaVersion: '1.0'; id: string; frozenAt: string | null; denominatorHash?: string; cases: EvaluationCase[];
  /** developer-self-review 只能用于内部闭环，不能被表述为官方独立复核。 */
  reviewMode?: 'independent' | 'developer-self-review';
}
export interface EvaluationAuditContext {
  evaluatedAt: string; knowledgeHashes: string[]; knowledgeUrls: string[];
  developmentHashes: string[]; authorIds: string[];
}
/** Eligibility is a metadata/evidence audit, not a claim that a named reviewer actually performed a review. */
export function auditDataset(dataset: EvaluationDataset, context: EvaluationAuditContext) {
  const blockers: string[] = [];
  const selfReview = dataset.reviewMode === 'developer-self-review';
  const evaluatedAt = Date.parse(context.evaluatedAt), frozenAt = Date.parse(dataset.frozenAt ?? '');
  if (dataset.schemaVersion !== '1.0' || !present(dataset.id)) blockers.push('DATASET_SCHEMA');
  if (!Number.isFinite(evaluatedAt) || !Number.isFinite(frozenAt) || frozenAt > evaluatedAt) blockers.push('NOT_FROZEN_BEFORE_RUN');
  try { validateEvaluationCases(dataset.cases); } catch (error) { blockers.push(String(error)); }
  if (dataset.denominatorHash !== stableHash(dataset.cases)) blockers.push('FROZEN_DENOMINATOR_HASH');
  const normalizedUrl = (url: string) => url.replace(/^http:/, 'https:').replace(/[?#].*$/, '').replace(/\.md$/, '');
  const knownUrls = new Set(context.knowledgeUrls.map(normalizedUrl));
  const knownHashes = new Set([...context.knowledgeHashes, ...context.developmentHashes]);
  if (!context.authorIds.length) blockers.push('RULE_AUTHORS_MISSING');
  const cases = (Array.isArray(dataset.cases) ? dataset.cases.slice(0, 1000) : []).map(c => {
    const missing: string[] = [], limitations: string[] = [], p = c?.provenance;
    if (!p) missing.push('PROVENANCE_MISSING');
    else {
      if (!/^https:\/\/[^/]+\/.+/.test(p.url) || !hashPattern.test(p.sourceHash)) missing.push('SOURCE_IDENTITY');
      if (!p.independent) {
        if (selfReview) limitations.push('SOURCE_NOT_INDEPENDENT');
        else missing.push('NOT_INDEPENDENT');
      }
      if (!Array.isArray(p.contamination) || p.contamination.length ||
        knownHashes.has(c.inputHash) || !!c.contextHash && knownHashes.has(c.contextHash) ||
        knownHashes.has(p.sourceHash) || knownUrls.has(normalizedUrl(p.url)))
        missing.push('KNOWLEDGE_OR_DEVELOPMENT_OVERLAP');
      if (!present(p.reviewerId)) missing.push('REVIEWER_MISSING');
      else if (selfReview) limitations.push('DEVELOPER_SELF_REVIEW_NOT_INDEPENDENT');
      else if (context.authorIds.includes(p.reviewerId)) missing.push('INDEPENDENT_REVIEWER_MISSING');
      const reviewed = Date.parse(p.reviewedAt), acquired = Date.parse(p.acquiredAt);
      if (!Number.isFinite(reviewed) || !Number.isFinite(acquired) || acquired > reviewed || reviewed > frozenAt)
        missing.push('REVIEW_NOT_BEFORE_FREEZE');
      if (p.truthHash !== truthHash(c)) missing.push('REVIEWED_TRUTH_HASH');
    }
    return { id: c?.id ?? '', eligible: !missing.length, missing, limitations };
  });
  if (cases.some(c => !c.eligible)) blockers.push('CASE_QUALIFICATION');
  return { eligible: !blockers.length, blockers, cases, denominatorHash: stableHash(dataset.cases),
    reviewMode: selfReview ? 'developer-self-review' : 'independent', independent: !selfReview,
    limitations: selfReview ? ['DEVELOPER_SELF_REVIEW_NOT_INDEPENDENT'] : [],
    qualification: selfReview
      ? 'Developer self-review: truth and source hashes are checked, but the reviewer is an implementer and this is not official independent acceptance.'
      : 'Declared provenance and hashes checked; reviewer identity and source independence require external verification.' };
}
/** 冻结名单决定分母；未返回结果的案例也作为失败逐例保存。 */
export function evaluateOutcomes(cases: EvaluationCase[], outcomes: EvaluationOutcome[]) {
  validateEvaluationCases(cases);
  if (!Array.isArray(outcomes) || outcomes.length > cases.length) throw Error('EVALUATION_OUTCOMES');
  const map = new Map<string, EvaluationOutcome>();
  for (const outcome of outcomes) {
    const c = cases.find(c => c.id === outcome?.id);
    if (!outcome || !c || map.has(outcome.id)) throw Error('EVALUATION_OUTCOME_ID');
    if (!outcomeStatuses.includes(outcome.status as OutcomeStatus) ||
      outcome.business !== undefined && (c.task !== 'crash' || !businessObservationValid(outcome.business)) ||
      outcome.findings !== undefined && (!Array.isArray(outcome.findings) || outcome.findings.length > 2000 ||
        outcome.findings.some(f => !f || !present(f.ruleId) || !present(f.file) || !f.range ||
          !rangeValid(f.range.start, f.range.end))) ||
      outcome.issues !== undefined && (c.task !== 'harmony' || !Array.isArray(outcome.issues) || outcome.issues.length > 2000 ||
        outcome.issues.some(i => !i || !present(i.mechanism) || !apiValid(i.api) || !Array.isArray(i.evidenceIds) ||
          i.evidenceIds.length > 1000 || i.evidenceIds.some(id => !present(id)) ||
          i.location !== undefined && !locationValid(i.location)))) throw Error('EVALUATION_OUTCOME_SCHEMA');
    map.set(outcome.id, outcome);
  }
  let expected = 0, detected = 0, falsePositives = 0, actualCount = 0, scanTotal = 0;
  let actionable = 0, annotated = 0, duplicateFindings = 0;
  let total = 0, correct = 0, answered = 0, refused = 0;
  const acquisition = { total: 0, correct: 0, wrong: 0 };
  const sourceLocation = { total: 0, correct: 0 }, rootCause = { total: 0, correct: 0 };
  const repair = { total: 0, correct: 0 }, insufficientEvidence = { total: 0, wrongSuggestion: 0 };
  const emptyHarmony = () => ({ total: 0, expected: 0, detected: 0, localized: 0, localizationCases: 0, correctCases: 0,
    falsePositives: 0 });
  const harmony = emptyHarmony(), strata = new Map<string, ReturnType<typeof emptyHarmony> & { api: number; scenario: string }>();
  const unsupportedClaims = new Map<string, number>();
  const emptyCoverage = (c: EvaluationCase) => ({ task: c.task, ...c.system, total: 0,
    completed: 0, incomplete: 0, failed: 0, cancelled: 0, queued: 0, running: 0, missing: 0 });
  const coverage = new Map<string, ReturnType<typeof emptyCoverage>>();
  const rates = (h: ReturnType<typeof emptyHarmony>) => ({ ...h,
    discoveryRate: h.expected ? h.detected / h.expected : null,
    localizationRate: h.localizationCases ? h.correctCases / h.localizationCases : null,
    falseNegatives: h.expected - h.detected });
  const rules = new Map<string, { task: EvaluationCase['task']; ruleId: string; expected: number; matched: number; falsePositives: number }>();
  const rule = (task: EvaluationCase['task'], ruleId: string) => {
    const key = `${task}:${ruleId}`;
    if (!rules.has(key)) rules.set(key, { task, ruleId, expected: 0, matched: 0, falsePositives: 0 });
    return rules.get(key)!;
  };
  const details = cases.map(c => {
    const original = map.get(c.id);
    const outcome = original ?? { id: c.id, status: 'failed', error: '未返回结果' };
    const key = c.system && c.task === 'harmony' ? `${c.system.api}:${c.system.scenario}` : c.task;
    if (!coverage.has(key)) coverage.set(key, emptyCoverage(c));
    const count = coverage.get(key)!;
    count.total++;
    count[original ? original.status as OutcomeStatus : 'missing']++;
    if (c.task === 'harmony') {
      const truth = c.expectedIssues!, system = c.system!;
      // Harmony mechanisms are credited when the analysis produced evidenced issues even if the run
      // is `incomplete`: a single freeze log identifies the blocking mechanism but cannot confirm
      // root cause, so root-cause certainty is a separate, stricter bar than mechanism detection.
      // `failed`/`cancelled`/`queued`/`running` runs still contribute nothing to the numerator.
      const reported = ['completed', 'incomplete'].includes(outcome.status) ? outcome.issues ?? [] : [];
      const evidenced = reported.filter(i => evidenceValid(i.evidenceIds));
      unsupportedClaims.set(key, (unsupportedClaims.get(key) ?? 0) + reported.length - evidenced.length);
      const issues = [...new Map(evidenced.map(i => [stableHash([i.mechanism, i.api, i.location]), i])).values()];
      const locate = (requireLocation: boolean) => {
        const owners = new Map<number, number>();
        const match = (index: number, visited: Set<number>): boolean => {
          for (const [n, issue] of issues.entries()) {
            if (visited.has(n) || issue.mechanism !== truth[index].mechanism || issue.api !== system.api ||
              requireLocation && !locationMatches(truth[index].location, issue.location)) continue;
            visited.add(n);
            const owner = owners.get(n);
            if (owner === undefined || match(owner, visited)) { owners.set(n, index); return true; }
          }
          return false;
        };
        for (let i = 0; i < truth.length; i++) match(i, new Set());
        return owners;
      };
      const matched = locate(false), locations = locate(true);
      if (!strata.has(key)) strata.set(key, { ...emptyHarmony(), ...system });
      for (const tally of [harmony, strata.get(key)!]) {
        tally.total++; tally.expected += truth.length; tally.detected += matched.size; tally.localized += locations.size;
        tally.falsePositives += issues.length - matched.size;
        if (truth.length) { tally.localizationCases++; if (locations.size === truth.length) tally.correctCases++; }
      }
      for (const t of truth) rule('harmony', t.mechanism).expected++;
      for (const [n, issue] of issues.entries()) {
        const tally = rule('harmony', issue.mechanism);
        if (matched.has(n)) tally.matched++; else tally.falsePositives++;
      }
      return { ...outcome, task: c.task, system, expected: truth.length, detected: matched.size, localized: locations.size,
        falsePositives: issues.length - matched.size };
    }
    if (c.task === 'scan') {
      scanTotal++;
      const truth = c.expectedFindings ?? [];
      expected += truth.length;
      const reported = outcome.status === 'completed' ? outcome.findings ?? [] : [];
      const findings = [...new Map(reported.map(f => [stableHash([f.ruleId, f.file, f.range.start, f.range.end]), f])).values()];
      duplicateFindings += reported.length - findings.length;
      // Count exact, deduplicated anchors separately. A whole component can overlap multiple
      // truth spans for discovery, but only a finding at the annotated span is actionable.
      const anchors = new Set(truth.flatMap(f => f.actionable ?
        [stableHash([f.ruleId, f.file, f.actionable.start, f.actionable.end])] : []));
      annotated += anchors.size;
      actionable += findings.filter(f => anchors.has(stableHash([f.ruleId, f.file, f.range.start, f.range.end]))).length;
      actualCount += findings.length;
      // Augmenting paths avoid greedy undercounting when truth ranges overlap.
      const owners = new Map<number, number>();
      const match = (truthIndex: number, visited: Set<number>): boolean => {
        const f = truth[truthIndex];
        for (let n = 0; n < findings.length; n++) {
          const found = findings[n];
          if (visited.has(n) || found.ruleId !== f.ruleId || found.file !== f.file ||
            found.range.start >= f.end || found.range.end <= f.start) continue;
          visited.add(n);
          const owner = owners.get(n);
          if (owner === undefined || match(owner, visited)) { owners.set(n, truthIndex); return true; }
        }
        return false;
      };
      let matches = 0;
      for (let i = 0; i < truth.length; i++) if (match(i, new Set())) matches++;
      detected += matches; falsePositives += findings.length - matches;
      for (const f of truth) rule('scan', f.ruleId).expected++;
      for (const [index, f] of findings.entries()) {
        const tally = rule('scan', f.ruleId);
        if (owners.has(index)) tally.matched++; else tally.falsePositives++;
      }
      return { ...outcome, task: c.task, expected: truth.length, detected: matches, falsePositives: findings.length - matches };
    }
    total++;
    const prediction = evidencedCrashPattern(outcome.pattern, outcome.evidenceIds);
    const answer = outcome.status === 'completed' && prediction !== undefined &&
      (outcome.top1Source === 'rule' && outcome.modelStatus === 'not-configured' ||
        outcome.top1Source === 'model' && outcome.modelStatus === 'completed');
    if (answer) answered++;
    if (outcome.modelStatus === 'refused') refused++;
    const matched = answer && prediction === c.expectedPattern;
    if (matched) correct++;
    const tally = rule('crash', c.expectedPattern!); tally.expected++;
    if (matched) tally.matched++;
    else if (answer) rule('crash', outcome.pattern!).falsePositives++;
    let businessResult;
    const truth = c.businessTruth;
    if (truth) {
      const observation = ['completed', 'incomplete'].includes(outcome.status) ? outcome.business : undefined;
      const sameIncident = observation?.incidentHash === truth.incidentHash;
      acquisition.total++;
      if (sameIncident) acquisition.correct++;
      else if (observation?.incidentHash) acquisition.wrong++;
      const source = observation?.source, decisive = observation?.rootCause, receipt = observation?.repair;
      const sourceCorrect = truth.source && sameIncident && locationMatches(truth.source, source) &&
        truth.source.start === source?.start && truth.source.end === source?.end;
      const causeCorrect = truth.rootCause && sameIncident && decisive &&
        decisive.responsibility === truth.rootCause.responsibility && decisive.trigger === truth.rootCause.trigger &&
        truth.rootCause.evidenceIds.every(id => decisive.evidenceIds.includes(id));
      const repairPassed = sameIncident && !!receipt && receipt.triggerHash === c.inputHash &&
        receipt.originalPassed && receipt.normalPassed && receipt.negativePassed && receipt.observationPassed;
      const wrongSuggestion = !!decisive || observation?.suggestion === 'specific';
      if (truth.source) { sourceLocation.total++; if (sourceCorrect) sourceLocation.correct++; }
      if (truth.rootCause) { rootCause.total++; if (causeCorrect) rootCause.correct++; }
      if (truth.repairRequired) { repair.total++; if (repairPassed) repair.correct++; }
      if (!truth.rootCause) { insufficientEvidence.total++; if (wrongSuggestion) insufficientEvidence.wrongSuggestion++; }
      businessResult = { acquisition: sameIncident ? 'correct' : observation?.incidentHash ? 'wrong' : 'missing',
        sourceCorrect: truth.source ? !!sourceCorrect : null, rootCauseCorrect: truth.rootCause ? !!causeCorrect : null,
        repairPassed: truth.repairRequired ? repairPassed : null, wrongSuggestion: truth.rootCause ? null : wrongSuggestion };
    }
    return { ...outcome, task: c.task, expectedPattern: c.expectedPattern, correct: matched, answered: answer,
      ...(businessResult ? { businessResult } : {}) };
  });
  const precision = (h: ReturnType<typeof emptyHarmony>, claimsWithoutEvidence: number) => {
    const scoredClaims = h.detected + h.falsePositives;
    return { detected: h.detected, scoredClaims, precision: scoredClaims ? h.detected / scoredClaims : null,
      claimsWithoutEvidence };
  };
  const byApi = [...strata.values()].sort((a, b) => a.api - b.api || a.scenario.localeCompare(b.scenario));
  const ratio = (n: number, d: number) => d ? n / d : null;
  const rate = (v: { total: number; correct: number }) => ({ ...v, rate: ratio(v.correct, v.total) });
  return { denominatorHash: stableHash(cases), cases: details,
    harmony: rates(harmony), byStratum: byApi.map(s => ({ ...rates(s), api: s.api, scenario: s.scenario })),
    product: {
      arkui: { actionable, annotated, detected, expected,
        locationRate: annotated === expected && detected ? actionable / detected : null,
        discoveryAndLocationRate: annotated === expected && expected ? actionable / expected : null, duplicateFindings },
      harmony: precision(harmony, [...unsupportedClaims.values()].reduce((sum, value) => sum + value, 0)),
      harmonyByStratum: byApi.map(s => ({ api: s.api, scenario: s.scenario,
        ...precision(s, unsupportedClaims.get(`${s.api}:${s.scenario}`) ?? 0) })),
      coverage: [...coverage.values()]
        .sort((a, b) => a.task.localeCompare(b.task) || (a.api ?? 0) - (b.api ?? 0) ||
          (a.scenario ?? '').localeCompare(b.scenario ?? ''))
        .map(c => ({ ...c, completionRate: c.completed / c.total }))
    },
    byRule: [...rules.values()].sort((a, b) => `${a.task}:${a.ruleId}`.localeCompare(`${b.task}:${b.ruleId}`))
      .map(r => ({ ...r, rate: r.expected ? r.matched / r.expected : null })),
    scan: { total: scanTotal, expected, detected, falsePositives, falseNegatives: expected - detected,
      discoveryRate: expected ? detected / expected : null, precision: actualCount ? detected / actualCount : null },
    crash: { total, correct, answered, refused, top1Rate: total ? correct / total : null,
      answerCoverage: total ? answered / total : null, refusalRate: total ? refused / total : null,
      business: {
        acquisition: { ...acquisition, correctRate: ratio(acquisition.correct, acquisition.total),
          wrongRate: ratio(acquisition.wrong, acquisition.total) },
        sourceLocation: rate(sourceLocation), rootCause: rate(rootCause), repair: rate(repair),
        insufficientEvidence: { ...insufficientEvidence,
          wrongSuggestionRate: ratio(insufficientEvidence.wrongSuggestion, insufficientEvidence.total) }
      } } };
}

export interface AcceptanceSuite {
  schemaVersion: 'quallens.acceptance/1.0'; id: string; frozenAt: string | null;
  reviewerId: string; reviewedAt: string; protocolHash?: string;
  reviewMode?: 'independent' | 'developer-self-review';
  datasets: Record<'arkui' | 'crash' | 'harmony', EvaluationDataset>;
  strata: { api: number; scenario: string; minCases: number }[];
}
export type AcceptanceOutcomes = Record<'arkui' | 'crash' | 'harmony', EvaluationOutcome[]>;
const roles = ['arkui', 'crash', 'harmony'] as const;
/** The independent reviewer seals the denominators and required coverage, before results are known. */
export function acceptanceProtocolHash(suite: AcceptanceSuite): string {
  return stableHash({ id: suite?.id, datasets: roles.map(role => ({ role, id: suite?.datasets?.[role]?.id,
    denominatorHash: suite?.datasets?.[role]?.denominatorHash })), strata: suite?.strata });
}
export function evaluateAcceptance(suite: AcceptanceSuite, outcomes: AcceptanceOutcomes | undefined, context: EvaluationAuditContext) {
  const blockers: string[] = [], overlaps: { left: string; right: string; kind: string }[] = [];
  const audits: Partial<Record<typeof roles[number], ReturnType<typeof auditDataset>>> = {};
  const selfReview = suite?.reviewMode === 'developer-self-review';
  const frozen = Date.parse(suite?.frozenAt ?? ''), reviewed = Date.parse(suite?.reviewedAt ?? '');
  if (!suite || suite.schemaVersion !== 'quallens.acceptance/1.0' || !present(suite.id)) blockers.push('SUITE_SCHEMA');
  if (!Number.isFinite(frozen) || !Number.isFinite(Date.parse(context.evaluatedAt)) ||
    frozen > Date.parse(context.evaluatedAt)) blockers.push('SUITE_NOT_FROZEN_BEFORE_RUN');
  if (!present(suite?.reviewerId) || (!selfReview && context.authorIds.includes(suite.reviewerId)) ||
    !Number.isFinite(reviewed) || reviewed > frozen) blockers.push('PROTOCOL_REVIEW');
  if (suite?.protocolHash !== acceptanceProtocolHash(suite)) blockers.push('PROTOCOL_HASH');
  const ids = new Set<string>(), sources = new Map<string, { role: string; caseId: string }>();
  for (const role of roles) {
    const dataset = suite?.datasets?.[role];
    if (!dataset) { blockers.push(`DATASET_MISSING:${role}`); continue; }
    audits[role] = auditDataset(dataset, context);
    if (!audits[role]!.eligible) blockers.push(`DATASET_QUALIFICATION:${role}`);
    if (ids.has(dataset.id)) blockers.push('DATASET_ID_REUSED');
    ids.add(dataset.id);
    if (Date.parse(dataset.frozenAt ?? '') > reviewed) blockers.push(`PROTOCOL_REVIEW_BEFORE_DATASET_FREEZE:${role}`);
    for (const c of (Array.isArray(dataset.cases) ? dataset.cases.slice(0, 1000) : [])) {
      if (!c || c.task !== (role === 'arkui' ? 'scan' : role)) blockers.push(`DATASET_TASK:${role}`);
      for (const [kind, values] of [
        ['hash', [c?.inputHash, c?.contextHash, c?.provenance?.sourceHash]],
        ['url', [c?.provenance?.url?.replace(/^http:/, 'https:').replace(/[?#].*$/, '').replace(/\.md$/, '')]]
      ] as [string, (string | undefined)[]][]) for (const value of values.filter(present)) {
        const key = `${kind}:${value}`, previous = sources.get(key);
        if (previous && (previous.role !== role || kind === 'hash' && c.inputHash === value && previous.caseId !== c.id))
          overlaps.push({ left: `${previous.role}:${previous.caseId}`, right: `${role}:${c.id}`, kind });
        else sources.set(key, { role, caseId: c.id });
      }
    }
  }
  if (overlaps.length) blockers.push('DATASET_SOURCE_OVERLAP');
  const strata = suite?.strata, stratumKeys = new Set<string>();
  if (!Array.isArray(strata) || !strata.length || strata.length > 1000) blockers.push('REQUIRED_STRATA');
  else for (const s of strata) {
    if (!s || !apiValid(s.api) || !present(s.scenario) || !Number.isSafeInteger(s.minCases) || s.minCases < 1 || s.minCases > 1000) {
      blockers.push('STRATUM_SCHEMA'); continue;
    }
    const key = `${s.api}:${s.scenario}`;
    if (stratumKeys.has(key)) blockers.push('DUPLICATE_STRATUM');
    stratumKeys.add(key);
    const members = suite.datasets?.harmony?.cases?.filter(c => c?.system?.api === s.api && c.system.scenario === s.scenario) ?? [];
    if (members.length < s.minCases || !members.some(c => c.expectedIssues?.length)) blockers.push(`STRATUM_COVERAGE:${key}`);
  }
  if (suite?.datasets?.harmony?.cases?.some(c => !stratumKeys.has(`${c?.system?.api}:${c?.system?.scenario}`)))
    blockers.push('UNDECLARED_STRATUM');
  const audit = { eligible: !blockers.length, blockers: [...new Set(blockers)], datasets: audits, overlaps,
    reviewMode: selfReview ? 'developer-self-review' : 'independent', independent: !selfReview,
    officialEligible: !selfReview && !blockers.length,
    limitations: selfReview ? ['DEVELOPER_SELF_REVIEW_NOT_INDEPENDENT'] : [] };
  if (!audit.eligible || !outcomes) return { audit, metrics: null,
    gates: { double80: null, double90: null }, status: audit.eligible ? 'awaiting-outcomes' : 'blocked-qualification' };
  if (Object.keys(outcomes).some(key => !roles.includes(key as typeof roles[number]))) throw Error('ACCEPTANCE_OUTCOMES');
  const metrics = {
    arkui: evaluateOutcomes(suite.datasets.arkui.cases, outcomes.arkui ?? []),
    crash: evaluateOutcomes(suite.datasets.crash.cases, outcomes.crash ?? []),
    harmony: evaluateOutcomes(suite.datasets.harmony.cases, outcomes.harmony ?? [])
  };
  const passes = (rate: number | null, target: number) => rate !== null && rate >= target;
  const gates = { double80: passes(metrics.arkui.scan.discoveryRate, .8) && passes(metrics.crash.crash.top1Rate, .8),
    double90: passes(metrics.harmony.harmony.discoveryRate, .9) && passes(metrics.harmony.harmony.localizationRate, .9) };
  const passed = gates.double80 && gates.double90;
  return { audit, metrics, gates, status: passed ? (selfReview ? 'passed-self-review' : 'passed') :
    (selfReview ? 'failed-threshold-self-review' : 'failed-threshold') };
}

export interface ReviewedExtraction {
  issues: NonNullable<EvaluationOutcome['issues']>;
  /** One JSON pointer per extracted claim, plus a reviewer who checks its interpretation and API applicability. */
  pointers: string[]; reviewerId: string; reviewedAt: string; runHash: string;
}
/** Reading an existing output only: never uses expected mechanisms/locations to generate predictions. */
export function outcomeFromRun(c: EvaluationCase, run: QualityRun, extraction?: ReviewedExtraction,
  context?: EvaluationAuditContext): EvaluationOutcome {
  if (!run || !hashPattern.test(run.inputHash) || !Array.isArray(run.evidence) ||
    !run.evidence.some(e => e.contentHash === c.inputHash && e.inputHash === run.inputHash) ||
    c.contextHash && !run.evidence.some(e => e.contentHash === c.contextHash && e.inputHash === run.inputHash))
    throw Error('EVALUATION_RUN_INPUT');
  const outcome: EvaluationOutcome = { id: c.id, status: run.status };
  const checkedEvidence = (ids: string[]) => evidenceValid(ids) && ids.every(id =>
    run.evidence.some(e => e.id === id && e.inputHash === run.inputHash && hashPattern.test(e.contentHash) && !e.missing?.length));
  if (c.task === 'scan') {
    if (run.taskType !== 'scan' || !Array.isArray(run.findings) ||
      !run.evidence.some(e => e.source === (c.sourceFile ?? c.input) && e.contentHash === c.inputHash))
      throw Error('EVALUATION_RUN_SCAN');
    outcome.findings = run.findings.map(f => ({ ruleId: f.ruleId, file: f.file, range: f.range }));
  } else if (c.task === 'crash') {
    const data = run.data as CrashData;
    if (run.taskType !== 'crash' || data?.importIdentity?.contentHash !== c.inputHash || !data.ai || !data.facts)
      throw Error('EVALUATION_RUN_CRASH');
    if (data.top1 && (!checkedEvidence(data.top1.evidenceIds) || !matchPatterns(data.facts).some(candidate =>
      stableHash(candidate) === stableHash(data.top1)) ||
      data.top1Source === 'model' && (data.ai.output?.patternId !== data.top1.pattern.id ||
        !checkedEvidence(data.ai.output.evidenceIds)))) throw Error('EVALUATION_RUN_TOP1');
    Object.assign(outcome, { pattern: data.top1?.pattern.id, top1Source: data.top1Source,
      modelStatus: data.ai.status, evidenceIds: data.top1?.evidenceIds });
  } else {
    // Heterogeneous deep reports need independent, blind extraction. Hash/pointer checks do not
    // authenticate that person or establish semantic correctness; retain that external review.
    const reviewed = Date.parse(extraction?.reviewedAt ?? ''), finished = Date.parse(run.finishedAt);
    if (!['scan', 'crash', 'deep', 'governance'].includes(run.taskType) || !extraction || !context ||
      !present(extraction.reviewerId) || context.authorIds.includes(extraction.reviewerId) ||
      !Number.isFinite(reviewed) || !Number.isFinite(finished) || reviewed < finished ||
      reviewed > Date.parse(context.evaluatedAt) || extraction.runHash !== stableHash(run) ||
      !Array.isArray(extraction.issues) || !Array.isArray(extraction.pointers) ||
      extraction.issues.length !== extraction.pointers.length || extraction.issues.length > 2000 ||
      extraction.issues.some(i => !checkedEvidence(i.evidenceIds))) throw Error('EVALUATION_RUN_EXTRACTION');
    for (const pointer of extraction.pointers) {
      if (!present(pointer) || pointer.length > 2000 || !pointer.startsWith('/') || /~(?![01])/u.test(pointer))
        throw Error('EVALUATION_RUN_POINTER');
      let value: unknown = run;
      for (const part of pointer.slice(1).split('/').map(p => p.replace(/~1/g, '/').replace(/~0/g, '~'))) {
        if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) throw Error('EVALUATION_RUN_POINTER');
        value = (value as Record<string, unknown>)[part];
      }
      if (value === null || value === undefined || value === '') throw Error('EVALUATION_RUN_POINTER');
    }
    outcome.issues = extraction.issues;
  }
  // Includes bounds and status validation; missing/incomplete runs remain failures in the fixed denominator.
  evaluateOutcomes([c], [outcome]);
  return outcome;
}
