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
export interface TaskReport {
  schemaVersion: 'quallens.task-report/1.0';
  taskId: string;
  kind: TaskReportKind;
  status: RunStatus;
  execution: { startedAt: string; finishedAt: string; cancelled: boolean; truncated: boolean };
  coverage: TaskCoverage[];
  coverageSummary: TaskCoverageSummary;
  findings: Finding[];
  evidence: Evidence[];
  verification: TaskVerification;
  gaps: TaskGap[];
  artifacts: TaskArtifact[];
  summary?: string;
}
