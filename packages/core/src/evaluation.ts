import { stableHash } from '@ohmate/contracts';
export interface ExpectedFinding { ruleId: string; file: string; start: number; end: number }
export interface EvaluationCase {
  id: string; task: 'scan' | 'crash'; input: string; inputHash: string;
  expectedFindings?: ExpectedFinding[]; expectedPattern?: string; contextHash?: string;
}
export interface EvaluationOutcome {
  id: string; status: string; findings?: { ruleId: string; file: string; range: { start: number; end: number } }[];
  pattern?: string; modelStatus?: string; error?: string; runPath?: string; durationMs?: number;
}
/** 冻结名单决定分母；未返回结果的案例也作为失败逐例保存。 */
export function evaluateOutcomes(cases: EvaluationCase[], outcomes: EvaluationOutcome[]) {
  if (new Set(cases.map(c => c.id)).size !== cases.length || !cases.length) throw Error('EVALUATION_CASES');
  const map = new Map<string, EvaluationOutcome>();
  for (const outcome of outcomes) {
    if (!cases.some(c => c.id === outcome.id) || map.has(outcome.id)) throw Error('EVALUATION_OUTCOME_ID');
    map.set(outcome.id, outcome);
  }
  let expected = 0, detected = 0, falsePositives = 0, actualCount = 0, scanTotal = 0;
  let total = 0, correct = 0, answered = 0, refused = 0;
  const details = cases.map(c => {
    const outcome = map.get(c.id) ?? { id: c.id, status: 'failed', error: '未返回结果' };
    if (c.task === 'scan') {
      scanTotal++;
      const truth = c.expectedFindings ?? [];
      expected += truth.length;
      const findings = outcome.status === 'completed' ? [...new Map((outcome.findings ?? []).map(f =>
        [stableHash(f), f])).values()] : [];
      actualCount += findings.length;
      const consumed = new Set<number>();
      let matches = 0;
      for (const f of truth) {
        const match = findings.findIndex((found, n) => !consumed.has(n) && found.ruleId === f.ruleId && found.file === f.file &&
          found.range.start < f.end && found.range.end > f.start);
        if (match >= 0) { consumed.add(match); matches++; }
      }
      detected += matches; falsePositives += findings.length - matches;
      return { ...outcome, task: c.task, expected: truth.length, detected: matches, falsePositives: findings.length - matches };
    }
    total++;
    const answer = outcome.status === 'completed' && outcome.modelStatus === 'completed' && !!outcome.pattern;
    if (answer) answered++;
    if (outcome.modelStatus === 'refused') refused++;
    const matched = answer && outcome.pattern === c.expectedPattern;
    if (matched) correct++;
    return { ...outcome, task: c.task, expectedPattern: c.expectedPattern, correct: matched, answered: answer };
  });
  return { denominatorHash: stableHash(cases), cases: details,
    scan: { total: scanTotal, expected, detected, falsePositives, falseNegatives: expected - detected,
      discoveryRate: expected ? detected / expected : null, precision: actualCount ? detected / actualCount : null },
    crash: { total, correct, answered, refused, top1Rate: total ? correct / total : null,
      answerCoverage: total ? answered / total : null, refusalRate: total ? refused / total : null } };
}
