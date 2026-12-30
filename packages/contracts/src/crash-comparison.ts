export const CRASH_COMPARE_CAPABILITY = 'crash-compare/v1';
export const CRASH_REVIEW_CAPABILITY = 'crash-compare/v2';
export const CRASH_COMPARE_SCHEMA = 'quallens.crash-comparison/1';
export const CRASH_REVIEW_REPORT_SCHEMA = 'quallens.crash-comparison/2';
export const CRASH_COMPARE_MANIFEST = 'quallens.crash-compare-manifest/1';
export const CRASH_REVIEW_SEND_SCHEMA = 'quallens.crash-review-send/1';
export const CRASH_REVIEW_EVIDENCE_SCHEMA = 'quallens.crash-review-evidence/1';
export const CRASH_REVIEW_DATA_CATEGORIES = ['故障分类与枚举', '关键帧结构摘要', '规则匹配依据'] as const;

/** 本地审批预览；只描述收件方和待发消息身份，不包含原始证据或凭据。 */
export interface CrashReviewSendPlan {
  schemaVersion: typeof CRASH_REVIEW_SEND_SCHEMA;
  payloadSchema: typeof CRASH_REVIEW_EVIDENCE_SCHEMA;
  planHash: string;
  projectId: string;
  inputHash: string;
  model: Readonly<{ configId: string; modelId: string; provider: 'local' | 'deepseek' | 'openai' | 'anthropic';
    origin: string; configHash: string; configRevision: number }>;
  samples: number;
  dataCategories: typeof CRASH_REVIEW_DATA_CATEGORIES;
  payloads: readonly Readonly<{ caseId: string; payloadHash: string; bytes: number; evidenceIds?: readonly string[];
    candidateIds?: readonly string[] }>[];
}

export interface CrashReviewDisclosure {
  status: 'not-requested' | 'not-configured' | 'config-unavailable' | 'credential-unavailable' | 'no-eligible-input' |
    'approval-required' | 'rejected' | 'stale' | 'cancelled' | 'budget-exhausted' | 'approved';
  plan: Readonly<CrashReviewSendPlan> | null;
}

export interface CrashComparisonLocation {
  file: string | null;
  line: number | null;
  column: number | null;
  evidenceId: string;
  basis: 'matched-map' | 'project-path' | 'source-reference' | 'observed-frame';
}
export interface CrashComparisonAnswer {
  patternId: string;
  mechanism: string;
  name: string;
  evidenceIds: string[];
}
export interface CrashComparisonTruth {
  expectedPattern: string;
  repairLocation?: { file: string; line: number; column?: number };
  verification?: string;
}
export interface CrashComparisonRule {
  inputHash: string;
  status: 'completed' | 'incomplete';
  location: CrashComparisonLocation | null;
  answer: CrashComparisonAnswer | null;
  elapsedMs: number;
}
export type CrashComparisonModelStatus = 'completed' | 'timeout' | 'unavailable' | 'invalid' | 'skipped' | 'cancelled' | 'not-run';
export interface CrashComparisonModel {
  /** 实际请求中的候选；空数组表示未发出。旧报告缺失时不推定为全部规则候选。 */
  sentCandidateIds?: readonly string[];
  measurement?: { firstResponseMs: number | null; inputTokens: number | null; outputTokens: number | null };
  inputHash: string | null;
  status: CrashComparisonModelStatus;
  reason: 'deadline' | 'transport' | 'invalid-output' | 'policy' | 'insufficient-evidence' | 'cancelled' | 'batch-budget' | 'input' |
    'not-requested' | 'not-configured' | 'config-unavailable' | 'credential-unavailable' | 'approval-required' | 'approval-denied' | 'approval-stale' | 'abstained' | null;
  location: CrashComparisonLocation | null;
  answer: CrashComparisonAnswer | null;
  elapsedMs: number | null;
  totalMs: number | null;
  attempts: number;
  verification?: { mechanismExplanation: string; missingEvidence: string[]; steps: string[] };
}
export interface CrashComparisonObservation {
  sourceHash: string;
  inputHash: string;
  rulesHash: string;
  knowledgeHash: string;
  candidateIds: string[];
  rule: CrashComparisonRule;
  model: CrashComparisonModel;
  evidence: { id: string; text: string }[];
}
export interface CrashComparisonCase {
  caseId: string;
  inputStatus: 'ready' | 'invalid' | 'duplicate' | 'not-run';
  sourceHash: string | null;
  inputHash: string | null;
  candidateIds: string[];
  truthHash: string | null;
  truth: CrashComparisonTruth | null;
  rule: CrashComparisonRule | null;
  model: CrashComparisonModel;
  evidence: CrashComparisonObservation['evidence'];
  evidenceDelta?: CrashReviewEvidenceDelta;
}
export interface CrashReviewEvidenceDelta {
  status: 'same' | 'changed' | 'added' | 'no-model-answer' | 'incomparable';
  retained: string[];
  added: string[];
  ruleOnly: string[];
}
export interface CrashComparisonTiming {
  samples: number;
  p50Ms: number | null;
  p95Ms: number | null;
}
export interface CrashComparisonSummary {
  samples: number;
  inputStatuses: Record<CrashComparisonCase['inputStatus'], number>;
  modelStatuses: Record<CrashComparisonModelStatus, number>;
  accuracy: { samples: number; ruleHits: number; modelHits: number; ruleRate: number | null; modelRate: number | null };
  netGain?: number | null;
  /** 按样本而非重试次数统计；labeled 沿用非重复标注样本的冻结分母。旧报告不补造覆盖。 */
  coverage?: { all: CrashComparisonCoverage; labeled: CrashComparisonCoverage; sentCandidateMisses: number };
  changes: { improved: number; regressed: number; changedWrong: number; unchanged: number; unscored: number; notCovered: number };
  timing: { rule: CrashComparisonTiming; enhanced: CrashComparisonTiming; additional: CrashComparisonTiming };
}
export interface CrashComparisonCoverage { sent: number; paired: number; answered: number }
interface CrashComparisonReportBase {
  reportId: string;
  status: 'completed' | 'incomplete' | 'cancelled';
  startedAt: string;
  finishedAt: string;
  projectId: string;
  rulesHash: string;
  knowledgeHash: string;
  coreVersion: string;
  evaluation: 'user-annotated';
  cases: CrashComparisonCase[];
  summary: CrashComparisonSummary;
}

export interface CrashComparisonModelRecord { configId: string; modelId: string; actualVersion: string | null; configHash: string;
  provider?: string; contextTokens?: number | null }
export interface CrashComparisonReportV1 extends CrashComparisonReportBase {
  schemaVersion: typeof CRASH_COMPARE_SCHEMA;
  model: CrashComparisonModelRecord;
}
export interface CrashComparisonReportV2 extends CrashComparisonReportBase {
  schemaVersion: typeof CRASH_REVIEW_REPORT_SCHEMA;
  model: CrashComparisonModelRecord | null;
  review: CrashReviewDisclosure;
}
export type CrashComparisonReport = CrashComparisonReportV1 | CrashComparisonReportV2;
