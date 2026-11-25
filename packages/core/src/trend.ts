import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, stableHash, type QualityRun } from '@quallens/contracts';
import { readArchivedReport } from './report-archive.js';

const MAX_BYTES = 8 * 1024 * 1024;
export const TREND_LIMIT_MAX = 100;
export const TREND_BOUNDARY = '仅聚合 .quallens/runs 中的终态报告；消失/重现按同文件同规则的相邻报告推断，只比较相邻completed且范围、规则、SDK/API、产品与配置身份一致的报告；缺证/取消/失败及范围变化不计作修复。不证明真实修复或复发。';

export interface TrendRule { ruleId: string; runs: number; hits: number; high: number; files: number }
export interface TrendReport {
  schemaVersion: 'quallens.trend/1';
  runs: number;
  statuses: Record<string, number>;
  rules: TrendRule[];
  latest: { runId: string; status: string } | null;
  comparisons: { comparable: number; skipped: number };
  fixes: { fixed: number; open: number; recurred: number; fixRate: number | null; recurrenceRate: number | null };
  /** 结论边界：只读聚合，不证明真实修复或复发。 */
  boundary: string;
  /** 读取缺口；存在时报告仍是只读观察，不升级为结论。 */
  missing: string[];
}

interface Entry { run: QualityRun; time: number }

function qualityRun(value: unknown): QualityRun | undefined {
  const run = value as Partial<QualityRun> | undefined;
  return run && typeof run === 'object' && typeof run.runId === 'string' && typeof run.status === 'string' &&
    ['completed', 'incomplete', 'failed', 'cancelled'].includes(run.status) && Array.isArray(run.scope) &&
    Array.isArray(run.missing) && Array.isArray(run.errors) && run.environment && Array.isArray(run.findings)
    ? run as QualityRun : undefined;
}

async function load(root: string, limit: number): Promise<{ entries: Entry[]; missing: string[] }> {
  const directory = path.join(root, '.quallens/runs'), missing: string[] = [];
  if ((await fs.lstat(path.dirname(directory)).catch(() => undefined))?.isSymbolicLink())
    return { entries: [], missing: ['归档父目录不能是符号链接'] };
  const stat = await fs.lstat(directory).catch(() => undefined);
  if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) {
    missing.push('缺少 .quallens/runs：仅聚合 IDE/CLI 已归档的终态报告，不读取其它目录');
    return { entries: [], missing };
  }
  const entries: Entry[] = [];
  for (const name of await fs.readdir(directory)) {
    if (!/^[a-zA-Z0-9-]{1,128}\.json$/.test(name)) continue;
    const file = path.join(directory, name);
    try {
      const info = await fs.lstat(file);
      if (!info.isFile() || info.size > MAX_BYTES + 1024) { missing.push(`${name}: 非普通文件或超出归档大小上限`); continue; }
      const value: unknown = JSON.parse(await fs.readFile(file, 'utf8'));
      const envelope = value as { report?: unknown; runId?: unknown } | null;
      // 旧版趋势可读裸报告；新版归档信封须先校验，不让损坏记录进入趋势。
      const validated = envelope?.report && !envelope.runId ? await readArchivedReport(root, name.slice(0, -5)) : value;
      if ((validated as { archiveKind?: string } | null)?.archiveKind === 'runtime') continue;
      const run = qualityRun(validated);
      if (!run || run.projectId !== contentHash(root)) { missing.push(`${name}: 不是可识别的 QualityRun 归档`); continue; }
      entries.push({ run, time: info.mtimeMs });
    } catch { missing.push(`${name}: 归档无法读取或已损坏`); }
  }
  entries.sort((a, b) => a.time - b.time);
  return { entries: entries.slice(-limit), missing };
}

/**
 * 只读聚合：相邻报告消失/重现按同文件同规则推断，不证明真实修复。
 * IDE 历史页与 CLI `report trend` 共用同一份投影，避免两处口径不同。
 */
export async function trendReport(root: string, limit = 20): Promise<TrendReport> {
  if (!Number.isInteger(limit) || limit < 1 || limit > TREND_LIMIT_MAX)
    throw Error('TREND_LIMIT: limit 必须是 1–100 的整数');
  const { entries, missing } = await load(path.resolve(root), limit);
  const empty: TrendReport = { schemaVersion: 'quallens.trend/1', runs: 0, statuses: {}, rules: [], latest: null,
    comparisons: { comparable: 0, skipped: 0 }, fixes: { fixed: 0, open: 0, recurred: 0, fixRate: null, recurrenceRate: null },
    boundary: TREND_BOUNDARY, missing };
  if (!entries.length) return empty;
  const rules = new Map<string, { ruleId: string; runs: number; hits: number; high: number; files: Set<string> }>();
  const statuses: Record<string, number> = {};
  let fixed = 0, recurred = 0, comparable = 0, skipped = 0;
  const absent = new Set<string>();
  let previous: { key: string; present: Set<string> } | undefined;
  const comparisonKey = (run: QualityRun): string | undefined => {
    const e = run.environment;
    if (run.status !== 'completed' || run.missing.length || run.errors.length || !e.rulesVersion || !e.targetApi) return;
    return stableHash({ project: run.projectId, task: run.taskType, producer: run.producer, scope: [...run.scope].sort(),
      rules: e.rulesVersion, core: e.coreVersion, sdk: e.sdkDeclarationsVersion ?? e.sdkVersion ?? e.parserVersion ?? null,
      sdkHash: e.sdkDeclarationsHash ?? e.sdkHash ?? null, api: e.targetApi, product: e.product ?? null, context: e.contextHash ?? null });
  };
  for (const [index, { run }] of entries.entries()) {
    statuses[run.status] = (statuses[run.status] ?? 0) + 1;
    const present = new Map<string, string>();
    for (const finding of run.findings) {
      const entry = rules.get(finding.ruleId) ?? { ruleId: finding.ruleId, runs: 0, hits: 0, high: 0, files: new Set<string>() };
      entry.hits += 1;
      if (finding.severity === 'high') entry.high += 1;
      entry.files.add(finding.file);
      rules.set(finding.ruleId, entry);
      present.set(`${finding.file}\0${finding.ruleId}`, finding.ruleId);
    }
    for (const ruleId of new Set(present.values())) rules.get(ruleId)!.runs += 1;
    const key = comparisonKey(run), current = new Set(present.keys());
    if (previous && key === previous.key) {
      comparable += 1;
      for (const item of previous.present) if (!current.has(item)) { fixed += 1; absent.add(item); }
      for (const item of current) if (!previous.present.has(item) && absent.has(item)) { recurred += 1; absent.delete(item); }
    } else { if (index > 0) skipped += 1; absent.clear(); }
    previous = key ? { key, present: current } : undefined;
  }
  const open = new Set(entries[entries.length - 1].run.findings.map(f => `${f.file}\0${f.ruleId}`)).size;
  const ordered = [...rules.values()].sort((a, b) => b.high - a.high || b.hits - a.hits)
    .slice(0, 20).map(entry => ({ ruleId: entry.ruleId, runs: entry.runs, hits: entry.hits, high: entry.high, files: entry.files.size }));
  return { ...empty, runs: entries.length, statuses, rules: ordered,
    latest: { runId: entries[entries.length - 1].run.runId, status: entries[entries.length - 1].run.status },
    comparisons: { comparable, skipped },
    fixes: { fixed, open, recurred,
      fixRate: comparable && fixed + open ? Math.round((fixed / (fixed + open)) * 1000) / 1000 : null,
      recurrenceRate: comparable && fixed ? Math.round((recurred / fixed) * 1000) / 1000 : null } };
}
