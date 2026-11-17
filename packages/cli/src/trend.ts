import { trendReport } from '@quallens/core';
import { outcome, type CliResult } from './io.js';

/** 只读聚合；相邻报告消失/重现按同文件同规则推断，不证明真实修复。 */
export async function trendCommand(root: string, limit: number): Promise<CliResult> {
  const report = await trendReport(root, limit);
  if (!report.runs) return outcome({ runs: 0, rules: [], fixes: null }, 'incomplete', 'TREND_EMPTY', report.missing);
  return outcome({ runs: report.runs, statuses: report.statuses, rules: report.rules, latest: report.latest,
    comparisons: report.comparisons, fixes: report.fixes, boundary: report.boundary },
  report.missing.length ? 'incomplete' : 'completed', report.missing.length ? 'TREND_PARTIAL' : 'OK', report.missing);
}
