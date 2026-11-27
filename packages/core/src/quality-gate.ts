import type { QualityRun } from '@quallens/contracts';
import { escapeHtml } from './reports.js';
export type QualityGatePolicy = 'high' | 'high+medium';
const blockedBy = (policy: QualityGatePolicy) => policy === 'high' ? new Set(['high']) : new Set(['high', 'medium']);
/** One policy for CLI/Hvigor and their report projections. Incomplete remains a required-build blocker. */
export function qualityGate(run: QualityRun, policy: QualityGatePolicy = 'high'): {
  status: 'passed' | 'failed' | 'incomplete' | 'cancelled'; exitCode: 0 | 1 | 2 | 130;
  failures: string[]; missing: string[]; policy: QualityGatePolicy } {
  if (run.status === 'cancelled') return { status: 'cancelled', exitCode: 130, failures: [], missing: run.missing, policy };
  const blocked = blockedBy(policy);
  const failures = [...run.errors, ...run.findings.filter(f => blocked.has(f.severity)).map(f => f.message)];
  if (run.status === 'failed') {
    if (!failures.length) failures.push('任务执行失败');
    return { status: 'failed', exitCode: 1, failures, missing: run.missing, policy };
  }
  // 有缺证时仍阻断构建，并保留本轮已发现的问题供排查。
  if (run.status !== 'completed' || run.missing.length) return { status: 'incomplete', exitCode: 2, failures, missing: run.missing, policy };
  if (failures.length) return { status: 'failed', exitCode: 1, failures, missing: run.missing, policy };
  return { status: 'passed', exitCode: 0, failures: [], missing: [], policy };
}
export function qualityJunit(run: QualityRun, policy: QualityGatePolicy = 'high'): string {
  const gate = qualityGate(run, policy), failed = gate.status === 'failed', skipped = ['incomplete', 'cancelled'].includes(gate.status);
  return `<?xml version="1.0" encoding="UTF-8"?><testsuite name="QualLens ${escapeHtml(run.taskType)}" tests="1" failures="${failed ? 1 : 0}" skipped="${skipped ? 1 : 0}">` +
    `<testcase name="${escapeHtml(run.taskType)}" classname="QualLens">` +
    (failed ? `<failure message="Quality gate">${escapeHtml(gate.failures.join('\n'))}</failure>` :
      skipped ? `<skipped message="${escapeHtml(gate.status)}">${escapeHtml(gate.missing.join('\n'))}</skipped>` : '') + '</testcase></testsuite>';
}
