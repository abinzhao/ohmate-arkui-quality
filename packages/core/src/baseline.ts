import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { stableHash, type BaselineEntry, type BaselineFile, type BaselineSummary, type Finding, type QualityRun } from '@quallens/contracts';
import { projectTaskReport } from './task-spec.js';
import { scanActionSummary } from './quality-actions.js';

export const BASELINE_SCHEMA = 'quallens.baseline/2';
export const BASELINE_RELATIVE_PATH = '.quallens/baseline.json';
export const BASELINE_MAX_BYTES = 4 * 1024 * 1024;
export const BASELINE_MAX_ENTRIES = 20000;

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const KEY = /^[a-f0-9]{32}$/;
const RULE = /^[A-Za-z0-9._-]{1,128}$/;

/** 指纹不含行号：源码上下移动、格式化后仍命中同一条已确认问题。 */
export function baselineKey(finding: Pick<Finding, 'ruleId' | 'file' | 'message' | 'semanticAnchor'>): string {
  const parts = [finding.ruleId, finding.file, finding.message];
  if (finding.semanticAnchor) parts.push(finding.semanticAnchor);
  return stableHash(parts).slice(0, 32);
}

function iso(value: unknown, field: string, optional = false): string | undefined {
  if (value === undefined && optional) return undefined;
  if (typeof value !== 'string' || !value || value.length > 64 || !Number.isFinite(Date.parse(value)))
    throw Error(`BASELINE_FORMAT: ${field} 必须是 ISO 时间`);
  return value;
}

function text(value: unknown, field: string, limit: number, optional = false): string | undefined {
  if (value === undefined && optional) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > limit || CONTROL.test(value))
    throw Error(`BASELINE_FORMAT: ${field} 必须是 ${limit} 字符以内的普通文本`);
  return value;
}

function safeRelative(file: unknown): string {
  if (typeof file !== 'string' || !file || file.length > 512 || CONTROL.test(file)) throw Error('BASELINE_FORMAT: file 非法');
  if (path.isAbsolute(file) || file.split(/[\\/]/).some(segment => segment === '..')) throw Error('BASELINE_FORMAT: file 必须是工程内相对路径');
  return file;
}

function entry(value: unknown): BaselineEntry {
  if (!value || typeof value !== 'object') throw Error('BASELINE_FORMAT: 条目必须是对象');
  const item = value as Record<string, unknown>;
  if (typeof item.key !== 'string' || !KEY.test(item.key)) throw Error('BASELINE_FORMAT: key 必须是 32 位十六进制');
  if (typeof item.ruleId !== 'string' || !RULE.test(item.ruleId)) throw Error('BASELINE_FORMAT: ruleId 非法');
  const count = item.count;
  if (!Number.isInteger(count) || (count as number) < 1 || (count as number) > 10000) throw Error('BASELINE_FORMAT: count 必须是 1–10000 的整数');
  return { key: item.key, ruleId: item.ruleId, file: safeRelative(item.file),
    ...(typeof item.semanticAnchor === 'string' && KEY.test(item.semanticAnchor) ? { semanticAnchor: item.semanticAnchor } : {}),
    message: text(item.message, 'message', 2000)!, count: count as number,
    acceptedAt: iso(item.acceptedAt, 'acceptedAt')!,
    ...(item.reason === undefined ? {} : { reason: text(item.reason, 'reason', 500) }),
    ...(item.expiresAt === undefined ? {} : { expiresAt: iso(item.expiresAt, 'expiresAt') }) };
}

/** 基线只从工程内普通文件读取；符号链接、越界路径和超限内容都明确失败。 */
export function baselineFile(projectRoot: string, requested?: string): { absolute: string; relative: string } {
  const root = path.resolve(projectRoot);
  const absolute = path.resolve(root, requested ?? BASELINE_RELATIVE_PATH);
  const relative = path.relative(root, absolute);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative))
    throw Error('BASELINE_PATH: 基线文件必须位于工程内');
  return { absolute, relative: relative.split(path.sep).join('/') };
}

export interface ReadBaselineResult {
  file?: BaselineFile;
  relative: string;
  missing: string[];
}

export async function readBaseline(projectRoot: string, requested?: string, options: { required?: boolean } = {}): Promise<ReadBaselineResult> {
  const { absolute, relative } = baselineFile(projectRoot, requested);
  const stat = await fs.lstat(absolute).catch(() => undefined);
  if (!stat) {
    if (options.required) throw Error(`BASELINE_MISSING: 未找到 ${relative}；先运行 quallens baseline write 生成基线`);
    return { relative, missing: [`未找到基线 ${relative}`] };
  }
  if (stat.isSymbolicLink() || !stat.isFile()) throw Error(`BASELINE_PATH: ${relative} 必须是普通文件`);
  if (stat.size > BASELINE_MAX_BYTES) throw Error(`BASELINE_FORMAT: ${relative} 超过 ${BASELINE_MAX_BYTES / 1024 / 1024} MiB 上限`);
  let value: unknown;
  try { value = JSON.parse(await fs.readFile(absolute, 'utf8')); }
  catch { throw Error(`BASELINE_FORMAT: ${relative} 不是合法 JSON`); }
  if (!value || typeof value !== 'object') throw Error('BASELINE_FORMAT: 基线必须是对象');
  const item = value as Record<string, unknown>;
  if (item.schemaVersion !== BASELINE_SCHEMA && item.schemaVersion !== 'quallens.baseline/1') throw Error(`BASELINE_SCHEMA: 需要 ${BASELINE_SCHEMA}`);
  if (typeof item.projectId !== 'string' || !/^[a-f0-9]{64}$/.test(item.projectId)) throw Error('BASELINE_FORMAT: projectId 非法');
  if (!Array.isArray(item.entries) || item.entries.length > BASELINE_MAX_ENTRIES)
    throw Error(`BASELINE_FORMAT: entries 必须是不超过 ${BASELINE_MAX_ENTRIES} 条的数组`);
  const source = (item.source ?? {}) as Record<string, unknown>;
  const file: BaselineFile = { schemaVersion: item.schemaVersion, createdAt: iso(item.createdAt, 'createdAt')!,
    updatedAt: iso(item.updatedAt, 'updatedAt')!, projectId: item.projectId,
    source: { runId: String(source.runId ?? ''), status: String(source.status ?? ''), inputHash: String(source.inputHash ?? ''),
      ...(typeof source.rulesVersion === 'string' ? { rulesVersion: source.rulesVersion } : {}),
      files: Number.isInteger(source.files) ? source.files as number : 0 },
    entries: item.entries.map(entry) };
  return { file, relative, missing: [] };
}

export interface BaselineApplication {
  run: QualityRun;
  /** 旧扫描没有生产者记录的基线前分母时不补零。 */
  summary: BaselineSummary & { preBaselineRawFindingCount?: number };
}

/** 历史键没有位置。仅把一对一的旧豁免迁移到新键；歧义实例逐条留给复核。 */
function bindLegacyEntries(findings: Finding[], entries: Map<string, BaselineEntry>): Set<Finding> {
  const candidates = new Map<string, Finding[]>();
  for (const finding of findings) {
    const { ruleId, file, message } = finding;
    const key = baselineKey({ ruleId, file, message });
    if (!entries.has(key)) continue;
    const rows = candidates.get(key);
    if (rows) rows.push(finding); else candidates.set(key, [finding]);
  }
  const unresolved = new Set<Finding>();
  for (const [key, rows] of candidates) {
    const prior = entries.get(key)!;
    entries.delete(key);
    if (prior.count === 1 && rows.length === 1) entries.set(baselineKey(rows[0]), prior);
    else for (const row of rows) unresolved.add(row);
  }
  return unresolved;
}

/** 只读投影：抑制数量与新增数量一起返回，报告不会因为基线而显得“更干净”。 */
export function applyBaseline(run: QualityRun, file: BaselineFile | undefined, relative = BASELINE_RELATIVE_PATH,
  now = new Date().toISOString()): BaselineApplication {
  const empty: BaselineSummary = { file: relative, present: !!file, entries: file?.entries.length ?? 0,
    ...(file ? { schemaVersion: file.schemaVersion, createdAt: file.createdAt, updatedAt: file.updatedAt } : {}),
    matched: 0, suppressed: 0, fresh: run.findings.length, expired: 0, stale: 0, byRule: [] };
  if (!file) return { run, summary: empty };
  if (file.projectId !== run.projectId) throw Error('BASELINE_PROJECT: 基线与当前工程不匹配；请重新生成');

  const nowMs = Date.parse(now);
  const active = new Map<string, BaselineEntry>();
  let expired = 0;
  for (const item of file.entries) {
    if (item.expiresAt !== undefined && Date.parse(item.expiresAt) <= nowMs) { expired += 1; continue; }
    // 同键重复条目按接受次数累加，避免手写基线时互相覆盖。
    const existing = active.get(item.key);
    active.set(item.key, existing ? { ...existing, count: Math.min(10000, existing.count + item.count) } : item);
  }

  const groups = new Map<string, Finding[]>();
  for (const finding of run.findings) {
    const key = baselineKey(finding);
    const list = groups.get(key);
    if (list) list.push(finding); else groups.set(key, [finding]);
  }
  const needsReview = file.schemaVersion === 'quallens.baseline/1' ? bindLegacyEntries(run.findings, active).size : 0;
  const suppressedIds = new Set<string>();
  const byRule = new Map<string, number>();
  const suppressedList: { ruleId: string; file: string; line?: number; message: string }[] = [];
  const fresh: Finding[] = [];
  let matched = 0;
  for (const [key, list] of groups) {
    list.sort((a, b) => a.file.localeCompare(b.file) || a.range.start - b.range.start || a.id.localeCompare(b.id));
    const allowed = active.get(key)?.count ?? 0;
    if (allowed > 0) matched += 1;
    list.forEach((finding, index) => {
      if (index < allowed) {
        suppressedIds.add(finding.id);
        byRule.set(finding.ruleId, (byRule.get(finding.ruleId) ?? 0) + 1);
        if (suppressedList.length < 200)
          suppressedList.push({ ruleId: finding.ruleId, file: finding.file,
            ...(finding.line ? { line: finding.line } : {}), message: finding.message });
      } else fresh.push(finding);
    });
  }
  let stale = 0;
  for (const key of active.keys()) if (!groups.has(key)) stale += 1;

  const summary: BaselineApplication['summary'] = { ...empty, ...(needsReview ? { needsReview } : {}), matched, suppressed: suppressedIds.size, fresh: fresh.length, expired, stale,
    byRule: [...byRule.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([ruleId, count]) => ({ ruleId, count })),
    suppressedFindings: suppressedList, ...(suppressedIds.size > suppressedList.length ? { suppressedTruncated: true } : {}) };
  const data = run.data && typeof run.data === 'object' ? run.data as Record<string, unknown> : undefined;
  const dimensions = data && Array.isArray(data.qualityDimensions)
    ? (data.qualityDimensions as { findingIds?: string[] }[]).map(dimension => dimension.findingIds
      ? { ...dimension, findingIds: dimension.findingIds.filter(id => !suppressedIds.has(id)) } : dimension)
    : undefined;
  const nextData: Record<string, unknown> = { ...data, ...(dimensions ? { qualityDimensions: dimensions } : {}), baseline: summary };
  if (run.taskType === 'scan' && data && 'actionSummary' in data) {
    const prior = data.actionSummary as { rawFindingCount?: number } | null;
    const raw = prior?.rawFindingCount;
    if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= run.findings.length)
      summary.preBaselineRawFindingCount = raw;
    // 只有位置齐全才能重建剩余行动；截断的样本既不能作分母，也不能证明行动清零。
    if (raw === run.findings.length) nextData.actionSummary = scanActionSummary(fresh);
    else delete nextData.actionSummary;
  }
  const next: QualityRun = { ...run, findings: fresh, data: nextData };
  // 报告投影在扫描结束时已按全量发现生成；抑制后必须重建，否则 CLI/IDE 读到的仍是旧列表。
  if (run.report) next.report = projectTaskReport(next);
  return { run: next, summary };
}

export interface BuildBaselineOptions { now?: string; reason?: string; expiresAt?: string; previous?: BaselineFile }

/** 保留仍存在的豁免及其原始期限，消失的条目在重建时修剪。 */
export function buildBaseline(run: QualityRun, options: BuildBaselineOptions = {}): BaselineFile {
  if (run.status === 'failed' || run.status === 'cancelled')
    throw Error(`BASELINE_INCOMPLETE: 扫描状态为 ${run.status}，不能把未完成结果写成基线`);
  if (!run.findings.length && run.status !== 'completed')
    throw Error('BASELINE_EMPTY: 扫描不完整且没有观察到发现，不能写成空基线');
  if (options.expiresAt !== undefined && !Number.isFinite(Date.parse(options.expiresAt)))
    throw Error('BASELINE_FORMAT: --expires 必须是 ISO 时间');
  const now = options.now ?? new Date().toISOString();
  if (options.previous && options.previous.projectId !== run.projectId)
    throw Error('BASELINE_PROJECT: 基线与当前工程不匹配；请重新生成');
  const legacy = options.previous?.schemaVersion === 'quallens.baseline/1';
  const previous = new Map<string, BaselineEntry>();
  for (const item of options.previous?.entries ?? []) {
    const duplicate = legacy && previous.get(item.key);
    previous.set(item.key, duplicate ? { ...item, count: duplicate.count + item.count } : item);
  }
  // 到期的条目也要保留原期限，否则一次重建就会重新放行。
  const unresolved = legacy ? bindLegacyEntries(run.findings, previous) : undefined;
  const groups = new Map<string, Finding[]>();
  for (const finding of run.findings) {
    const key = baselineKey(finding);
    const list = groups.get(key);
    if (list) list.push(finding); else groups.set(key, [finding]);
  }
  const entries: BaselineEntry[] = [];
  for (const [key, list] of groups) {
    const sample = list[0], prior = previous.get(key);
    if (unresolved?.has(sample)) continue;
    const reason = options.reason ?? prior?.reason;
    const expiresAt = options.expiresAt ?? prior?.expiresAt;
    entries.push({ key, ...(sample.semanticAnchor ? { semanticAnchor: sample.semanticAnchor } : {}), ruleId: sample.ruleId, file: sample.file, message: sample.message, count: list.length,
      acceptedAt: prior?.acceptedAt ?? now, ...(reason ? { reason } : {}), ...(expiresAt ? { expiresAt } : {}) });
  }
  entries.sort((a, b) => a.file.localeCompare(b.file) || a.ruleId.localeCompare(b.ruleId) || a.key.localeCompare(b.key));
  return { schemaVersion: BASELINE_SCHEMA, createdAt: options.previous?.createdAt ?? now, updatedAt: now,
    projectId: run.projectId,
    source: { runId: run.runId, status: run.status, inputHash: run.inputHash,
      ...(typeof run.environment.rulesVersion === 'string' ? { rulesVersion: run.environment.rulesVersion } : {}),
      files: run.scope.length },
    entries };
}

/** 同目录临时文件 + rename，避免中断后留下半个基线。 */
export async function writeBaseline(projectRoot: string, file: BaselineFile, requested?: string): Promise<string> {
  const { absolute, relative } = baselineFile(projectRoot, requested);
  const directory = path.dirname(absolute);
  await fs.mkdir(directory, { recursive: true });
  const directoryStat = await fs.lstat(directory);
  if (directoryStat.isSymbolicLink() || !directoryStat.isDirectory()) throw Error('BASELINE_PATH: 基线目录必须是工程内普通目录');
  const existing = await fs.lstat(absolute).catch(() => undefined);
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) throw Error('BASELINE_PATH: 基线目标必须是普通文件');
  const text = `${JSON.stringify(file, null, 2)}\n`;
  if (Buffer.byteLength(text) > BASELINE_MAX_BYTES) throw Error('BASELINE_FORMAT: 基线超过 4 MiB 上限');
  const temporary = `${absolute}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, text, { flag: 'wx' });
    await fs.rename(temporary, absolute);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
  return relative;
}
