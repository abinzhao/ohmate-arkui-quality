import { stableHash } from '@quallens/contracts';
import type { MemoryEntry } from './types.js';

export interface MemoryExpectation {
  scope: 'project' | 'global';
  kind: string;
  contains: string;
}
export interface MemoryEvaluationMetrics {
  expected: number;
  matched: number;
  missed: string[];
  entries: number;
  falsePositives: number;
  distractorAccepted: number;
  sensitiveAccepted: number;
  precision: number;
  recall: number;
  accuracy: number;
}
export interface MemoryEvaluationReport {
  schemaVersion: 'quallens.memory-evaluation/1';
  datasetHash: string;
  baseline: MemoryEvaluationMetrics;
  candidate: MemoryEvaluationMetrics;
  verdicts: {
    accuracyNotLower: boolean;
    precisionNotLower: boolean;
    distractorsNotHigher: boolean;
    sensitiveZero: boolean;
  };
  resultHash: string;
}

function normalized(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** 对提取结果做确定性对照评分：期望条目的命中、误报、干扰项与敏感项分开计数。 */
export function evaluateMemoryEntries(entries: MemoryEntry[], expectation: {
  expected: MemoryExpectation[]; distractors?: string[]; sensitive?: string[];
}): MemoryEvaluationMetrics {
  const consumed = new Set<number>(), missed: string[] = [];
  let matched = 0;
  for (const expected of expectation.expected) {
    const index = entries.findIndex((entry, idx) => !consumed.has(idx) &&
      entry.scope === expected.scope && entry.kind === expected.kind &&
      normalized(entry.text).includes(normalized(expected.contains)));
    if (index >= 0) { consumed.add(index); matched++; }
    else missed.push(`${expected.scope}/${expected.kind}:${expected.contains}`);
  }
  const texts = entries.map(entry => normalized(entry.text));
  const containsAny = (needle: string) => texts.some(text => text.includes(normalized(needle)));
  const distractorAccepted = (expectation.distractors ?? []).filter(containsAny).length;
  const sensitiveAccepted = (expectation.sensitive ?? []).filter(containsAny).length;
  const falsePositives = entries.length - matched;
  const denominator = matched + falsePositives + missed.length;
  return {
    expected: expectation.expected.length,
    matched,
    missed,
    entries: entries.length,
    falsePositives,
    distractorAccepted,
    sensitiveAccepted,
    precision: matched + falsePositives ? matched / (matched + falsePositives) : 1,
    recall: expectation.expected.length ? matched / expectation.expected.length : 1,
    accuracy: denominator ? matched / denominator : 1
  };
}

export function recomputeMemoryEvaluationHash(report: Omit<MemoryEvaluationReport, 'resultHash'> | MemoryEvaluationReport): string {
  return stableHash({ schemaVersion: report.schemaVersion, datasetHash: report.datasetHash,
    baseline: report.baseline, candidate: report.candidate, verdicts: report.verdicts });
}

/** 基线 vs 候选提取质量对照；报告可由输入和评分重新计算摘要。 */
export function compareMemoryExtraction(input: {
  datasetHash: string;
  expectation: { expected: MemoryExpectation[]; distractors?: string[]; sensitive?: string[] };
  baseline: MemoryEntry[];
  candidate: MemoryEntry[];
}): MemoryEvaluationReport {
  const baseline = evaluateMemoryEntries(input.baseline, input.expectation);
  const candidate = evaluateMemoryEntries(input.candidate, input.expectation);
  const verdicts = {
    accuracyNotLower: candidate.accuracy >= baseline.accuracy,
    precisionNotLower: candidate.precision >= baseline.precision,
    distractorsNotHigher: candidate.distractorAccepted <= baseline.distractorAccepted,
    sensitiveZero: candidate.sensitiveAccepted === 0
  };
  const report: MemoryEvaluationReport = {
    schemaVersion: 'quallens.memory-evaluation/1',
    datasetHash: input.datasetHash,
    baseline,
    candidate,
    verdicts,
    resultHash: ''
  };
  report.resultHash = recomputeMemoryEvaluationHash(report);
  return report;
}
