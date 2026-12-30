import type { Finding, QualityRun } from '@quallens/contracts';
import { projectTaskReport } from './task-spec.js';
import type { ScanQualityData } from './quality-analysis.js';
import { scanActionSummary } from './quality-actions.js';

export interface OfficialMergeSummary {
  status: 'completed' | 'incomplete' | 'unavailable';
  sources: string[];
  diagnostics: number;
  added: number;
  deduped: number;
  conflicts: number;
  missing: string[];
  truncated?: boolean;
}

export interface OfficialMergeResult { run: QualityRun; summary: OfficialMergeSummary }

const ruleKey = (value: string) => value.trim().toUpperCase();
const positionKey = (finding: Finding) => `${finding.file}|${finding.range.start}|${finding.range.end}|${ruleKey(finding.ruleId)}`;
const lineKey = (finding: Finding) => `${finding.file}|${finding.range.start}`;

/**
 * Official diagnostics carry the same file/range contract as local findings.
 * The merge is additive and never silently replaces a local finding: an exact
 * range+rule match collapses into one finding tagged `both`, any other overlap
 * keeps both and is reported as a conflict. All sources retain provenance so
 * SARIF and the report can distinguish local rules from DevEco CLI rules.
 */
export function mergeOfficialFindings(run: QualityRun, official: Finding[],
  metadata: { status?: OfficialMergeSummary['status']; missing?: string[]; sources?: string[]; truncated?: boolean } = {}): OfficialMergeResult {
  const summary: OfficialMergeSummary = {
    status: metadata.status ?? (official.length ? 'completed' : 'incomplete'),
    sources: metadata.sources ?? ['lint', 'arkts'], diagnostics: official.length,
    added: 0, deduped: 0, conflicts: 0, missing: [...(metadata.missing ?? [])],
    ...(metadata.truncated !== undefined ? { truncated: metadata.truncated } : {})
  };
  const byKey = new Map<string, Finding>(), byLine = new Map<string, Finding[]>();
  for (const finding of run.findings) {
    finding.provenance ??= 'local';
    byKey.set(positionKey(finding), finding);
    const line = lineKey(finding);
    byLine.set(line, [...(byLine.get(line) ?? []), finding]);
  }
  for (const item of official) {
    if (!item || typeof item !== 'object' || typeof item.file !== 'string' || !item.file ||
      !item.range || !Number.isFinite(item.range.start) || !Number.isFinite(item.range.end)) {
      summary.missing.push('官方检查返回了无法定位的发现；未合并');
      continue;
    }
    const finding: Finding = { ...structuredClone(item), provenance: 'official' };
    const existing = byKey.get(positionKey(finding));
    if (existing) {
      existing.provenance = 'both';
      existing.evidence = [...new Set([...existing.evidence, ...finding.evidence])];
      summary.deduped += 1;
      continue;
    }
    if ((byLine.get(lineKey(finding)) ?? []).length) summary.conflicts += 1;
    run.findings.push(finding);
    byKey.set(positionKey(finding), finding);
    summary.added += 1;
  }
  if (summary.status === 'unavailable') {
    summary.missing.push('官方 DevEco CLI 检查不可用；保留本地扫描结果，官方规则覆盖未完成');
  } else if (summary.status === 'incomplete') {
    summary.missing.push('官方 DevEco CLI 检查未完整完成；保留已返回的官方发现与本地结果');
  }
  // 同位置的不同规则已完整保留，冲突计数与真正缺失的覆盖分别呈现。
  if (summary.missing.length && run.status === 'completed') run.status = 'incomplete';
  const data = run.data as ScanQualityData | undefined;
  if (data && typeof data === 'object') {
    if (run.taskType === 'scan') data.actionSummary = scanActionSummary(run.findings);
    data.official = summary;
    (data.officialSources ??= {})[summary.sources.join('+')] = summary;
  }
  run.missing = [...new Set([...run.missing, ...summary.missing.map(text => `官方检查：${text}`)])];
  if (summary.added || summary.deduped || summary.missing.length) run.report = projectTaskReport(run);
  return { run, summary };
}
