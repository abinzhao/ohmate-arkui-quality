import fs from 'node:fs/promises';
import path from 'node:path';
import type { QualityRun } from '@quallens/contracts';
import { outcome, type CliResult } from './io.js';

const MAX_BYTES = 8 * 1024 * 1024;
interface Entry { run: QualityRun; time: number }
function qualityRun(value: unknown): QualityRun | undefined {
  const report = (value as { report?: unknown } | null)?.report ?? value;
  const run = report as Partial<QualityRun> | undefined;
  return run && typeof run === 'object' && typeof run.runId === 'string' && typeof run.status === 'string' &&
    Array.isArray(run.findings) ? run as QualityRun : undefined;
}
async function load(root: string, limit: number): Promise<{ entries: Entry[]; missing: string[] }> {
  const directory = path.join(root, '.quallens/runs'), missing: string[] = [];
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
      if (!info.isFile() || info.size > MAX_BYTES) { missing.push(`${name}: 非普通文件或超出归档大小上限`); continue; }
      const value = JSON.parse(await fs.readFile(file, 'utf8')) as unknown;
      const run = qualityRun(value);
      if (!run) { missing.push(`${name}: 不是可识别的 QualityRun 归档`); continue; }
      entries.push({ run, time: info.mtimeMs });
    } catch { missing.push(`${name}: 归档无法读取或已损坏`); }
  }
  entries.sort((a, b) => a.time - b.time);
  return { entries: entries.slice(-limit), missing };
}
/** 只读聚合；相邻报告消失/重现按同文件同规则推断，不证明真实修复。 */
export async function trendCommand(root: string, limit: number): Promise<CliResult> {
  const { entries, missing } = await load(root, limit);
  if (!entries.length) return outcome({ runs: 0, rules: [], fixes: null }, 'incomplete', 'TREND_EMPTY', missing);
  const rules = new Map<string, { ruleId: string; runs: number; hits: number; high: number; files: Set<string> }>();
  const statuses: Record<string, number> = {};
  const history = new Map<string, boolean[]>();
  for (const { run } of entries) {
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
    for (const key of present.keys()) (history.get(key) ?? history.set(key, []).get(key)!).push(true);
    for (const [key, sequence] of history) if (!present.has(key)) sequence.push(false);
    for (const ruleId of new Set(present.values())) rules.get(ruleId)!.runs += 1;
  }
  let fixed = 0, open = 0, recurred = 0;
  for (const sequence of history.values()) {
    for (let index = 1; index < sequence.length; index++) {
      if (sequence[index - 1] && !sequence[index]) fixed += 1;
      if (index >= 2 && sequence[index - 1] === false && sequence[index - 2] === true && sequence[index]) recurred += 1;
    }
    if (sequence[sequence.length - 1]) open += 1;
  }
  const ordered = [...rules.values()].sort((a, b) => b.high - a.high || b.hits - a.hits)
    .slice(0, 20).map(entry => ({ ruleId: entry.ruleId, runs: entry.runs, hits: entry.hits, high: entry.high,
      files: entry.files.size }));
  return outcome({ runs: entries.length, statuses, rules: ordered,
    latest: { runId: entries[entries.length - 1].run.runId, status: entries[entries.length - 1].run.status },
    fixes: { fixed, open, recurred,
      fixRate: fixed + open ? Math.round((fixed / (fixed + open)) * 1000) / 1000 : null,
      recurrenceRate: fixed ? Math.round((recurred / fixed) * 1000) / 1000 : null },
    boundary: '仅聚合 .quallens/runs 中的终态报告；消失/重现按同文件同规则的相邻报告推断，文件删除、改名或范围变化不区分，不证明真实修复或复发。' },
  'completed', 'OK', missing);
}
