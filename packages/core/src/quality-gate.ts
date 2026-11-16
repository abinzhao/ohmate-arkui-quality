import type { QualityRun } from '@quallens/contracts';
import { escapeHtml } from './reports.js';
/** One policy for CLI/Hvigor and their report projections. Incomplete remains a required-build blocker. */
export function qualityGate(run: QualityRun): { status: 'passed' | 'failed' | 'incomplete' | 'cancelled'; exitCode: 0 | 1 | 2 | 130; failures: string[]; missing: string[] } {
  if (run.status === 'cancelled') return { status: 'cancelled', exitCode: 130, failures: [], missing: run.missing };
  const failures = [...run.errors, ...run.findings.filter(f => f.severity === 'high').map(f => f.message)];
  if (run.status === 'failed' && !failures.length) failures.push('任务执行失败');
  if (failures.length) return { status: 'failed', exitCode: 1, failures, missing: run.missing };
  if (run.status !== 'completed' || run.missing.length) return { status: 'incomplete', exitCode: 2, failures: [], missing: run.missing };
  return { status: 'passed', exitCode: 0, failures: [], missing: [] };
}
export function qualityJunit(run: QualityRun): string {
  const gate = qualityGate(run), failed = gate.status === 'failed', skipped = ['incomplete', 'cancelled'].includes(gate.status);
  return `<?xml version="1.0" encoding="UTF-8"?><testsuite name="QualLens ${escapeHtml(run.taskType)}" tests="1" failures="${failed ? 1 : 0}" skipped="${skipped ? 1 : 0}">` +
    `<testcase name="${escapeHtml(run.taskType)}" classname="QualLens">` +
    (failed ? `<failure message="Quality gate">${escapeHtml(gate.failures.join('\n'))}</failure>` :
      skipped ? `<skipped message="${escapeHtml(gate.status)}">${escapeHtml(gate.missing.join('\n'))}</skipped>` : '') + '</testcase></testsuite>';
}
