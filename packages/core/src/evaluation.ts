import { stableHash } from '@ohmate/contracts';
export interface ExpectedFinding { ruleId: string; file: string; start: number; end: number }
export interface EvaluationCase {
  id: string; task: 'scan' | 'crash'; input: string; inputHash: string;
  sourceFile?: string; expectedFindings?: ExpectedFinding[]; expectedPattern?: string; contextHash?: string;
  provenance?: {
    url: string; sourceHash: string; acquiredAt: string; independent: boolean;
    contamination: string[]; reviewerId: string; reviewedAt: string; truthHash: string;
  };
}
export interface EvaluationOutcome {
  id: string; status: string; findings?: { ruleId: string; file: string; range: { start: number; end: number } }[];
  pattern?: string; modelStatus?: string; error?: string; runPath?: string; durationMs?: number;
}
const hashPattern = /^[a-f0-9]{64}$/;
const present = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const rangeValid = (start: number, end: number) =>
  Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start;
export function truthHash(c: EvaluationCase): string {
  return stableHash({ task: c.task, inputHash: c.inputHash, contextHash: c.contextHash, sourceFile: c.sourceFile,
    expectedFindings: c.expectedFindings, expectedPattern: c.expectedPattern });
}
export function validateEvaluationCases(cases: EvaluationCase[]): void {
  if (!Array.isArray(cases) || !cases.length || cases.length > 1000) throw Error('EVALUATION_CASES');
  const ids = new Set<string>(), inputs = new Set<string>();
  for (const c of cases) {
    if (!c || !present(c.id) || !present(c.input) || !hashPattern.test(c.inputHash) ||
      !['scan', 'crash'].includes(c.task) || ids.has(c.id) || inputs.has(c.inputHash) ||
      c.contextHash !== undefined && !hashPattern.test(c.contextHash) ||
      c.sourceFile !== undefined && !present(c.sourceFile)) throw Error('EVALUATION_CASE_IDENTITY');
    ids.add(c.id); inputs.add(c.inputHash);
    if (c.task === 'scan') {
      if (!Array.isArray(c.expectedFindings) || c.expectedFindings.length > 1000 || c.expectedPattern !== undefined)
        throw Error('EVALUATION_SCAN_TRUTH');
      const seen = new Set<string>();
      for (const f of c.expectedFindings) {
        if (!f || !present(f.ruleId) || !present(f.file) || !rangeValid(f.start, f.end))
          throw Error('EVALUATION_FINDING_TRUTH');
        const key = stableHash([f.ruleId, f.file, f.start, f.end]);
        if (seen.has(key)) throw Error('EVALUATION_FINDING_TRUTH');
        seen.add(key);
      }
    } else if (!present(c.expectedPattern) || c.expectedFindings !== undefined) throw Error('EVALUATION_CRASH_TRUTH');
  }
}
export interface EvaluationDataset {
  schemaVersion: '1.0'; id: string; frozenAt: string | null; denominatorHash?: string; cases: EvaluationCase[];
}
export interface EvaluationAuditContext {
  evaluatedAt: string; knowledgeHashes: string[]; knowledgeUrls: string[];
  developmentHashes: string[]; authorIds: string[];
}
/** Eligibility is a metadata/evidence audit, not a claim that a named reviewer actually performed a review. */
export function auditDataset(dataset: EvaluationDataset, context: EvaluationAuditContext) {
  const blockers: string[] = [];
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
    const missing: string[] = [], p = c?.provenance;
    if (!p) missing.push('PROVENANCE_MISSING');
    else {
      if (!/^https:\/\/[^/]+\/.+/.test(p.url) || !hashPattern.test(p.sourceHash)) missing.push('SOURCE_IDENTITY');
      if (!p.independent) missing.push('NOT_INDEPENDENT');
      if (!Array.isArray(p.contamination) || p.contamination.length ||
        knownHashes.has(c.inputHash) || !!c.contextHash && knownHashes.has(c.contextHash) ||
        knownHashes.has(p.sourceHash) || knownUrls.has(normalizedUrl(p.url)))
        missing.push('KNOWLEDGE_OR_DEVELOPMENT_OVERLAP');
      if (!present(p.reviewerId) || context.authorIds.includes(p.reviewerId)) missing.push('INDEPENDENT_REVIEWER_MISSING');
      const reviewed = Date.parse(p.reviewedAt), acquired = Date.parse(p.acquiredAt);
      if (!Number.isFinite(reviewed) || !Number.isFinite(acquired) || acquired > reviewed || reviewed > frozenAt)
        missing.push('REVIEW_NOT_BEFORE_FREEZE');
      if (p.truthHash !== truthHash(c)) missing.push('REVIEWED_TRUTH_HASH');
    }
    return { id: c?.id ?? '', eligible: !missing.length, missing };
  });
  if (cases.some(c => !c.eligible)) blockers.push('CASE_QUALIFICATION');
  return { eligible: !blockers.length, blockers, cases, denominatorHash: stableHash(dataset.cases),
    qualification: 'Declared provenance and hashes checked; reviewer identity and source independence require external verification.' };
}
/** 冻结名单决定分母；未返回结果的案例也作为失败逐例保存。 */
export function evaluateOutcomes(cases: EvaluationCase[], outcomes: EvaluationOutcome[]) {
  validateEvaluationCases(cases);
  if (!Array.isArray(outcomes) || outcomes.length > cases.length) throw Error('EVALUATION_OUTCOMES');
  const map = new Map<string, EvaluationOutcome>();
  for (const outcome of outcomes) {
    if (!outcome || !cases.some(c => c.id === outcome.id) || map.has(outcome.id)) throw Error('EVALUATION_OUTCOME_ID');
    if (!['queued', 'running', 'completed', 'incomplete', 'failed', 'cancelled'].includes(outcome.status) ||
      outcome.findings !== undefined && (!Array.isArray(outcome.findings) || outcome.findings.length > 2000 ||
        outcome.findings.some(f => !f || !present(f.ruleId) || !present(f.file) || !f.range ||
          !rangeValid(f.range.start, f.range.end)))) throw Error('EVALUATION_OUTCOME_SCHEMA');
    map.set(outcome.id, outcome);
  }
  let expected = 0, detected = 0, falsePositives = 0, actualCount = 0, scanTotal = 0;
  let total = 0, correct = 0, answered = 0, refused = 0;
  const rules = new Map<string, { task: 'scan' | 'crash'; ruleId: string; expected: number; matched: number; falsePositives: number }>();
  const rule = (task: 'scan' | 'crash', ruleId: string) => {
    const key = `${task}:${ruleId}`;
    if (!rules.has(key)) rules.set(key, { task, ruleId, expected: 0, matched: 0, falsePositives: 0 });
    return rules.get(key)!;
  };
  const details = cases.map(c => {
    const outcome = map.get(c.id) ?? { id: c.id, status: 'failed', error: '未返回结果' };
    if (c.task === 'scan') {
      scanTotal++;
      const truth = c.expectedFindings ?? [];
      expected += truth.length;
      const findings = outcome.status === 'completed' ? [...new Map((outcome.findings ?? []).map(f =>
        [stableHash([f.ruleId, f.file, f.range.start, f.range.end]), f])).values()] : [];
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
    const answer = outcome.status === 'completed' && outcome.modelStatus === 'completed' && !!outcome.pattern;
    if (answer) answered++;
    if (outcome.modelStatus === 'refused') refused++;
    const matched = answer && outcome.pattern === c.expectedPattern;
    if (matched) correct++;
    const tally = rule('crash', c.expectedPattern!); tally.expected++;
    if (matched) tally.matched++;
    else if (answer) rule('crash', outcome.pattern!).falsePositives++;
    return { ...outcome, task: c.task, expectedPattern: c.expectedPattern, correct: matched, answered: answer };
  });
  return { denominatorHash: stableHash(cases), cases: details,
    byRule: [...rules.values()].sort((a, b) => `${a.task}:${a.ruleId}`.localeCompare(`${b.task}:${b.ruleId}`))
      .map(r => ({ ...r, rate: r.expected ? r.matched / r.expected : null })),
    scan: { total: scanTotal, expected, detected, falsePositives, falseNegatives: expected - detected,
      discoveryRate: expected ? detected / expected : null, precision: actualCount ? detected / actualCount : null },
    crash: { total, correct, answered, refused, top1Rate: total ? correct / total : null,
      answerCoverage: total ? answered / total : null, refusalRate: total ? refused / total : null } };
}
