import type { Evidence, Finding, RunStatus, TaskType } from './index.js';

/**
 * 跨 IDE / CLI / HAR 的任务输入与报告投影。
 * 这些类型是轻量合同，不替代现有 QualityRun；QualityRun.report 可选携带投影。
 */
export type TaskInputRole = 'source' | 'config' | 'log' | 'report' | 'baseline' | 'archive' | 'snippet' | 'changed';
export type TaskInputOrigin = 'workspace' | 'imported' | 'produced';
export type TaskReportKind = TaskType | 'diagnosis' | 'doctor';
export type TaskCoverageStatus = 'checked' | 'partial' | 'skipped' | 'failed' | 'missing';
export type TaskVerificationStatus = 'not-run' | 'verified' | 'stale' | 'partial';
/** 各宿主共用同一结论；旧报告未提供的事实不补为已完成或零。 */
export interface TaskReading {
  scope: NonNullable<TaskScope['scanScope']> | 'unknown';
  execution: RunStatus;
  coverage: 'complete' | 'partial' | 'unknown';
  verification: TaskVerificationStatus | 'unknown';
}

export interface TaskInputRef {
  role: TaskInputRole;
  ref: string;
  revision?: string;
  contentHash?: string;
  bytes?: number;
  origin: TaskInputOrigin;
}
export interface TaskScope {
  projectId: string;
  product?: string;
  modules?: string[];
  files?: string[];
  changedFiles?: string[];
  scanScope?: 'current-file' | 'project' | 'changed';
}
export interface TaskApproval {
  required: boolean;
  requestId?: string;
  actionHash?: string;
  targets?: string[];
  expiresAt?: string;
}
export interface TaskExecution {
  modelPolicy: 'none' | 'optional' | 'required';
  timeoutMs?: number;
  maxFindings?: number;
  maxEvidence?: number;
}
export interface TaskSpec {
  schemaVersion: 'quallens.task-spec/1.0';
  taskId: string;
  kind: TaskReportKind;
  createdAt: string;
  inputs: TaskInputRef[];
  scope: TaskScope;
  source: { root: string; configurationHash?: string; sourceEpoch?: number; dependencyEpoch?: number };
  approval: TaskApproval;
  execution: TaskExecution;
  metadata?: Record<string, unknown>;
}
export interface TaskCoverage {
  id: string;
  label: string;
  status: TaskCoverageStatus;
  checkedFiles?: number;
  totalFiles?: number;
  findingIds?: string[];
  missing?: string[];
  metrics?: Record<string, unknown>;
}
export interface TaskCoverageSummary { checked: number; total: number; missing: number }
export interface TaskVerification {
  status: TaskVerificationStatus;
  method?: string;
  checkedAt?: string;
  changed?: string[];
  note?: string;
}
export interface TaskGap {
  kind: 'missing' | 'error' | 'truncated' | 'suggestion';
  text: string;
}
export interface TaskArtifact {
  id: string;
  role: 'report' | 'documentation' | 'site' | 'har' | 'trace' | 'heap' | 'sample' | 'design' | 'poster' | 'manifest' | 'other';
  path?: string;
  contentType?: string;
  contentHash?: string;
  bytes?: number;
}

/**
 * One step of a report's reading path, for hosts that show *how* a conclusion
 * was reached rather than only the conclusion. Titles stay out of the payload:
 * hosts localize by `kind`, so one projection serves zh and en surfaces.
 */
export type TimelineKind = 'scope' | 'dimensions' | 'findings' | 'evidence' | 'gaps' | 'verification';
export type TimelineStatus = 'done' | 'warn' | 'missing';
export interface TimelineRef {
  /** Evidence id in the same report; hosts can select that entry directly. */
  id: string;
  /** Source label, e.g. a project file, an SDK declaration or caller input. */
  source: string;
  kind: 'file' | 'sdk' | 'input' | 'other';
}
export interface TimelineStep {
  id: string;
  kind: TimelineKind;
  status: TimelineStatus;
  /** Primary count: files, rules, findings or references, depending on `kind`. */
  count: number;
  /** Denominator when the step reports "checked of total". */
  total?: number;
  /** Bounded evidence badges the host can render and select. */
  refs: TimelineRef[];
}
export interface ReportTimeline {
  schemaVersion: 'quallens.report-timeline/1';
  steps: TimelineStep[];
}
/** 统一阶段投影：规划、执行、验证，供 IDE、CLI 与 DSH 消费同一状态。 */
export type TaskStageId = 'plan' | 'execute' | 'verify';
export type TaskStageStatus = 'pending' | 'active' | 'done' | 'failed' | 'skipped';
export interface TaskStage {
  id: TaskStageId;
  status: TaskStageStatus;
  detail?: string;
}
export interface TaskReport {
  schemaVersion: 'quallens.task-report/1.0';
  taskId: string;
  kind: TaskReportKind;
  status: RunStatus;
  reading?: TaskReading;
  execution: { startedAt: string; finishedAt: string; cancelled: boolean; truncated: boolean };
  coverage: TaskCoverage[];
  coverageSummary: TaskCoverageSummary;
  findings: Finding[];
  evidence: Evidence[];
  verification: TaskVerification;
  gaps: TaskGap[];
  artifacts: TaskArtifact[];
  summary?: string;
  /** Reading path with evidence badges; absent on reports projected before this field existed. */
  timeline?: ReportTimeline;
  /** 规划/执行/验证阶段；旧报告缺省时可从 status 与 verification 推导。 */
  stages?: TaskStage[];
}
