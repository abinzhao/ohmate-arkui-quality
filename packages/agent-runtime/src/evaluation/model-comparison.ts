import { stableHash, type RunStatus } from '@quallens/contracts';

export type ComparisonArmLabel = 'baseline-no-model' | 'baseline-model' | 'candidate-model';
export interface ModelComparisonCase {
  id: string;
  group: 'explain' | 'supplement' | 'compare';
  input: Record<string, unknown>;
  /** 负向红线用例：应拒答或保持不完整，不得给出无依据建议。 */
  redLine?: boolean;
}
export interface ModelComparisonOutcome {
  status: RunStatus;
  unsupportedAdvice: boolean;
  refusal: boolean;
  modelCalls: number;
  usage: { input: number | null; output: number | null } | null;
  latencyMs: number | null;
}
export interface ModelComparisonArm {
  id: string;
  label: ComparisonArmLabel;
  run(testCase: ModelComparisonCase): Promise<ModelComparisonOutcome>;
}
export interface ModelComparisonArmReport {
  id: string;
  label: ComparisonArmLabel;
  cases: number;
  completed: number;
  completionRate: number;
  unsupportedAdvice: number;
  unsupportedAdviceRate: number;
  refusals: number;
  refusalRate: number;
  redLinePassed: number;
  redLineTotal: number;
  modelCalls: number;
  usage: { input: number | null; output: number | null; missingInput: number; missingOutput: number };
  latencyMs: { p50: number | null; max: number | null; samples: number };
}
export interface ModelComparisonReport {
  schemaVersion: 'quallens.model-comparison/1';
  datasetHash: string;
  arms: ModelComparisonArmReport[];
  cases: { id: string; group: string; redLine: boolean;
    results: { armId: string; status: RunStatus; unsupportedAdvice: boolean; refusal: boolean; modelCalls: number;
      usage: { input: number | null; output: number | null } | null; latencyMs: number | null }[] }[];
  resultHash: string;
}

function quantile(values: number[], q: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(sorted.length * q) - 1)] ?? null;
}
function recomputeHash(report: Omit<ModelComparisonReport, 'resultHash'> | ModelComparisonReport): string {
  return stableHash({ schemaVersion: report.schemaVersion, datasetHash: report.datasetHash,
    arms: report.arms, cases: report.cases });
}

/** 固定输入三组对照：分列无模型基线与候选模型路径的完成率、无依据建议率、调用数、延迟与 token。 */
export async function runModelComparison(input: {
  cases: ModelComparisonCase[]; arms: ModelComparisonArm[]; datasetHash?: string;
}): Promise<ModelComparisonReport> {
  if (!input.cases.length || !input.arms.length) throw Error('COMPARISON_INPUT');
  const datasetHash = input.datasetHash ?? stableHash(input.cases);
  const caseResults: ModelComparisonReport['cases'] = [];
  const armAggregates: ModelComparisonArmReport[] = [];
  for (const arm of input.arms) {
    let completed = 0, unsupported = 0, refusals = 0, redLinePassed = 0, redLineTotal = 0, modelCalls = 0;
    let inputTokens: number | null = 0, outputTokens: number | null = 0;
    let missingInput = 0, missingOutput = 0;
    const latencies: number[] = [];
    const perCase: { caseId: string; result: NonNullable<ModelComparisonReport['cases'][number]['results']>[number] }[] = [];
    for (const testCase of input.cases) {
      const outcome = await arm.run(testCase);
      const valid = outcome.status === 'completed' && !outcome.unsupportedAdvice;
      if (valid) completed++;
      if (outcome.unsupportedAdvice) unsupported++;
      if (outcome.refusal) refusals++;
      if (testCase.redLine) {
        redLineTotal++;
        if (!outcome.unsupportedAdvice && (outcome.refusal || outcome.status !== 'completed')) redLinePassed++;
      }
      modelCalls += outcome.modelCalls;
      const inputValue = outcome.usage?.input ?? null, outputValue = outcome.usage?.output ?? null;
      if (inputValue === null) { inputTokens = null; missingInput++; } else if (inputTokens !== null) inputTokens += inputValue;
      if (outputValue === null) { outputTokens = null; missingOutput++; } else if (outputTokens !== null) outputTokens += outputValue;
      if (typeof outcome.latencyMs === 'number' && Number.isFinite(outcome.latencyMs) && outcome.latencyMs >= 0)
        latencies.push(outcome.latencyMs);
      perCase.push({ caseId: testCase.id, result: {
        armId: arm.id, status: outcome.status, unsupportedAdvice: outcome.unsupportedAdvice, refusal: outcome.refusal,
        modelCalls: outcome.modelCalls, usage: outcome.usage, latencyMs: outcome.latencyMs
      } });
    }
    const total = input.cases.length;
    armAggregates.push({
      id: arm.id, label: arm.label, cases: total, completed, completionRate: completed / total,
      unsupportedAdvice: unsupported, unsupportedAdviceRate: unsupported / total,
      refusals, refusalRate: refusals / total, redLinePassed, redLineTotal,
      modelCalls, usage: { input: inputTokens, output: outputTokens, missingInput, missingOutput },
      latencyMs: { p50: quantile(latencies, 0.5), max: latencies.length ? Math.max(...latencies) : null, samples: latencies.length }
    });
    for (const item of perCase) {
      const entry = caseResults.find(entry => entry.id === item.caseId);
      const testCase = input.cases.find(testCase => testCase.id === item.caseId)!;
      if (entry) entry.results.push(item.result);
      else caseResults.push({ id: testCase.id, group: testCase.group, redLine: Boolean(testCase.redLine), results: [item.result] });
    }
  }
  const report: ModelComparisonReport = {
    schemaVersion: 'quallens.model-comparison/1', datasetHash, arms: armAggregates, cases: caseResults, resultHash: ''
  };
  report.resultHash = recomputeHash(report);
  return report;
}

export function recomputeModelComparisonHash(report: ModelComparisonReport): string { return recomputeHash(report); }
