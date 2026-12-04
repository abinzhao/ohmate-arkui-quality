import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { contentHash, stableHash, type QualityRun } from '@quallens/contracts';
import { baselineKey, readBaseline, applyBaseline } from './baseline.js';

const MAX = 8 * 1024 * 1024;
const ID = /^[a-zA-Z0-9-]{1,128}$/;
const TERMINAL = new Set(['completed', 'failed', 'incomplete', 'cancelled']);
const gsonJson = (value: unknown) => JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
type ArchivedRow = { schemaVersion: string; runId: string; taskType: string; status: string; finishedAt?: string;
  archiveKind?: string; findings?: unknown[] };

async function archiveDirectory(root: string, create = false): Promise<string | undefined> {
  for (const relative of ['.quallens', '.quallens/runs']) {
    const directory = path.join(root, relative);
    if (create) await fs.mkdir(directory).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
    const info = await fs.lstat(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!info) return;
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('REPORT_ARCHIVE_PATH: 归档路径不可用');
  }
  return path.join(root, '.quallens/runs');
}

export async function readArchivedReport(root: string, id: string): Promise<ArchivedRow> {
  if (!ID.test(id)) throw Error('REPORT_ARCHIVE_ID: 需要有效的归档 ID');
  const directory = await archiveDirectory(root);
  if (!directory) throw Error('REPORT_ARCHIVE_MISSING: 没有归档报告');
  const file = path.join(directory, `${id}.json`);
  const info = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!info) throw Error('REPORT_ARCHIVE_MISSING: 未找到归档报告');
  if (!info.isFile() || info.size > MAX + 1024) throw Error('REPORT_ARCHIVE_INVALID: 归档类型或大小无效');
  const text = await fs.readFile(file, 'utf8');
  try {
    const raw = JSON.parse(text) as { schemaVersion: string; projectId: string; contentHash: string; report: ArchivedRow };
    const report = raw.report, rootHash = contentHash(path.resolve(root));
    // 两个写入端都把 report 作为最后一个字段；使用原始字节保留 JVM 数值拼写和对象键顺序。
    const prefix = JSON.stringify({ schemaVersion: '1.0', projectId: rootHash, contentHash: raw.contentHash }).slice(0, -1) + ',"report":';
    const compact = text.trimEnd();
    const serialized = compact.startsWith(prefix) && typeof raw.contentHash === 'string' && /^[a-f0-9]{64}$/.test(raw.contentHash)
      ? compact.slice(prefix.length, -1) : gsonJson(report);
    if (raw.schemaVersion !== '1.0' || raw.projectId !== rootHash || contentHash(serialized) !== raw.contentHash ||
      report.runId !== id || !/^1\.\d+$/.test(report.schemaVersion) || !TERMINAL.has(report.status) ||
      typeof report.taskType !== 'string' || (report.archiveKind === undefined ?
        (report as Partial<QualityRun>).projectId !== rootHash || !Array.isArray(report.findings) ||
        (report.taskType === 'scan' && (!Array.isArray((report as Partial<QualityRun>).scope) ||
          !Array.isArray((report as Partial<QualityRun>).missing) || !Array.isArray((report as Partial<QualityRun>).errors) ||
          !(report as Partial<QualityRun>).environment)) :
        report.archiveKind !== 'runtime' || !['runtime', 'mcp'].includes(report.taskType))) throw Error();
    return report;
  } catch { throw Error('REPORT_ARCHIVE_INVALID: 归档损坏或工程身份不匹配'); }
}

async function archiveEntries(root: string) {
  const directory = await archiveDirectory(root);
  if (!directory) return [];
  const entries = [];
  for (const name of await fs.readdir(directory)) {
    if (!name.endsWith('.json') || !ID.test(name.slice(0, -5))) continue;
    const info = await fs.lstat(path.join(directory, name)).catch(() => undefined);
    if (info) entries.push({ id: name.slice(0, -5), time: info.mtimeMs });
  }
  return entries.sort((a, b) => b.time - a.time || a.id.localeCompare(b.id)).slice(0, 200);
}

export async function listArchivedReports(root: string, limit = 100) {
  const items: { runId: string; taskType: string; status: string; finishedAt: string | null; findings: number | null }[] = [];
  const missing: string[] = [];
  for (const { id } of await archiveEntries(root)) {
    try {
      const report = await readArchivedReport(root, id);
      items.push({ runId: report.runId, taskType: report.taskType, status: report.status,
        finishedAt: report.finishedAt ?? null, findings: report.findings?.length ?? null });
    }
    catch { missing.push(`${id}: 归档不可用`); }
    if (items.length === limit) break;
  }
  return { items, missing };
}

const ARCHIVABLE = new Set(['scan', 'design-review', 'appgallery', 'preflight', 'governance', 'crash']);

/** 归档终态质量报告；只有已登记的任务类型可写入，工具归档仍走独立 archiveKind。 */
export async function archiveReport(root: string, run: QualityRun): Promise<void> {
  if (!ID.test(run.runId) || !ARCHIVABLE.has(run.taskType) || !TERMINAL.has(run.status) ||
    run.projectId !== contentHash(path.resolve(root)))
    throw Error('REPORT_ARCHIVE_INVALID: 报告身份无效');
  const serialized = gsonJson(run);
  if (Buffer.byteLength(serialized) > MAX) throw Error('REPORT_ARCHIVE_LIMIT: 归档超出 8 MiB');
  const directory = (await archiveDirectory(root, true))!;
  const file = path.join(directory, `${run.runId}.json`);
  const prefix = JSON.stringify({ schemaVersion: '1.0', projectId: run.projectId, contentHash: contentHash(serialized) });
  const temp = path.join(directory, `.report-${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temp, `${prefix.slice(0, -1)},"report":${serialized}}`, { mode: 0o600, flag: 'wx' });
    try { await fs.link(temp, file); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; else await readArchivedReport(root, run.runId); }
  } finally { await fs.unlink(temp).catch(() => undefined); }
  const uiFile = path.join(root, '.quallens/agent/ui.json');
  let days = 30;
  try {
    const [parent, info] = await Promise.all([fs.lstat(path.dirname(uiFile)), fs.lstat(uiFile)]);
    if (parent.isDirectory() && info.isFile() && info.size <= 16 * 1024) {
      const configured = JSON.parse(await fs.readFile(uiFile, 'utf8')).reportRetentionDays as number;
      if ([7, 30, 90].includes(configured)) days = configured;
    }
  } catch { /* 没有可用偏好时使用默认保留期。 */ }
  const cutoff = Date.now() - days * 86400000;
  for (const [index, row] of (await archiveEntries(root)).entries()) {
    if (row.id === run.runId || (index < 100 && row.time >= cutoff)) continue;
    const candidate = await readArchivedReport(root, row.id).catch(() => undefined);
    if (candidate) {
      await fs.unlink(path.join(directory, `${row.id}.json`)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
  }
}

export async function archiveScan(root: string, run: QualityRun): Promise<void> {
  if (run.taskType !== 'scan') throw Error('REPORT_ARCHIVE_INVALID: 扫描身份无效');
  const cache = run.environment.scanCache as { hits?: unknown } | undefined;
  if (cache && typeof cache.hits === 'number' && cache.hits > 0)
    throw Error('REPORT_ARCHIVE_CACHE: 报告包含缓存复用的发现；请先执行不带 --cache 的冷扫描');
  return archiveReport(root, run);
}

export function scanComparisonKey(run: QualityRun): string | undefined {
  const env = run.environment, data = run.data as { scanScope?: string; baseline?: unknown; excluded?: unknown } | undefined;
  if (run.taskType !== 'scan' || run.status !== 'completed' || run.missing.length || run.errors.length ||
    !env.rulesVersion || !env.targetApi || (!env.sdkDeclarationsHash && !env.sdkHash) ||
    !env.contextHash || !data?.scanScope || data.baseline) return;
  return stableHash({ project: run.projectId, producer: run.producer, scope: [...run.scope].sort(), mode: data.scanScope,
    rules: env.rulesVersion, core: env.coreVersion, sdk: env.sdkDeclarationsHash ?? env.sdkHash,
    api: env.targetApi, product: env.product ?? null, config: env.contextHash, moduleScope: env.moduleScopeHash ?? null,
    excluded: data.excluded ?? null });
}

export async function compareArchivedScan(root: string, run: QualityRun, mode: 'previous' | 'baseline') {
  const unavailable = (reason: string) => ({ available: false, reason });
  if (run.projectId !== contentHash(path.resolve(root)) || run.taskType !== 'scan')
    return unavailable('扫描不属于当前工程');
  if (mode === 'baseline') {
    if (run.status !== 'completed' || run.missing.length || run.errors.length)
      return unavailable('本次检查不完整，无法使用项目基线筛选');
    try {
      const loaded = await readBaseline(root);
      if (!loaded.file) return unavailable('未找到项目问题基线');
      if (loaded.file.projectId !== run.projectId) return unavailable('问题基线属于其它工程');
      const next = applyBaseline(run, loaded.file, loaded.relative);
      return { available: true, ids: next.run.findings.map(f => f.id), fresh: next.summary.fresh,
        suppressed: next.summary.suppressed, expired: next.summary.expired };
    } catch { return unavailable('问题基线无法读取或格式不合法'); }
  }
  const key = scanComparisonKey(run);
  if (!key) return unavailable('本次检查不完整或缺少可比身份');
  let previous: QualityRun | undefined, newest = Number.NEGATIVE_INFINITY;
  const finishedAt = Date.parse(run.finishedAt);
  for (const { id } of await archiveEntries(root)) {
    if (id === run.runId) continue;
    const row = await readArchivedReport(root, id).catch(() => undefined);
    if (row?.taskType !== 'scan') continue;
    const old = row as QualityRun, time = Date.parse(old.finishedAt);
    if (time < finishedAt && time > newest && scanComparisonKey(old) === key) {
      previous = old;
      newest = time;
    }
  }
  if (!previous) return unavailable('没有相同范围、规则、SDK 与配置的完整历史检查');
  const remaining = new Map<string, number>(), ids: string[] = [];
  for (const finding of previous.findings) {
    const fp = baselineKey(finding);
    remaining.set(fp, (remaining.get(fp) ?? 0) + 1);
  }
  for (const finding of run.findings) {
    const fp = baselineKey(finding), count = remaining.get(fp) ?? 0;
    if (count === 0) ids.push(finding.id);
    else remaining.set(fp, count - 1);
  }
  return { available: true, ids, fresh: ids.length, open: run.findings.length - ids.length,
    absent: [...remaining.values()].reduce((a, b) => a + b, 0), previous: previous.runId };
}

/** 同身份报告的可比键：只比较同一任务、范围、规则与配置身份。 */
export function reportComparisonKey(run: QualityRun): string | undefined {
  if (run.taskType === 'scan') return scanComparisonKey(run);
  if (!['design-review', 'appgallery', 'preflight'].includes(run.taskType) || run.status !== 'completed' ||
    run.missing.length || run.errors.length || !run.scope.length) return;
  const env = run.environment;
  return stableHash({ project: run.projectId, task: run.taskType, producer: run.producer,
    scope: [...run.scope].sort(), rules: env.rulesVersion ?? null, core: env.coreVersion ?? null,
    sdk: env.sdkDeclarationsHash ?? env.sdkHash ?? null, api: env.targetApi ?? null,
    product: env.product ?? null, config: env.contextHash ?? null });
}

/** 设计审阅、上架与发布前体检使用规则/位置/消息指纹比较；不推断修复原因。 */
export async function compareArchivedReport(root: string, run: QualityRun) {
  const unavailable = (reason: string) => ({ available: false, reason });
  if (run.projectId !== contentHash(path.resolve(root)) || !['design-review', 'appgallery', 'preflight'].includes(run.taskType))
    return unavailable('报告类型不属于当前可比较范围');
  const key = reportComparisonKey(run);
  if (!key) return unavailable('本次报告不完整或缺少可比身份');
  let previous: QualityRun | undefined, newest = Number.NEGATIVE_INFINITY;
  const finishedAt = Date.parse(run.finishedAt);
  for (const { id } of await archiveEntries(root)) {
    if (id === run.runId) continue;
    const row = await readArchivedReport(root, id).catch(() => undefined);
    if (row?.taskType !== run.taskType) continue;
    const old = row as QualityRun, time = Date.parse(old.finishedAt);
    if (time < finishedAt && time > newest && reportComparisonKey(old) === key) { previous = old; newest = time; }
  }
  if (!previous) return unavailable('没有相同任务、范围、规则与配置的完整历史报告');
  const fingerprint = (finding: QualityRun['findings'][number]) =>
    run.taskType === 'scan' ? baselineKey(finding) : stableHash([finding.ruleId, finding.file, finding.range.start, finding.range.end, finding.message]);
  const remaining = new Map<string, number>(), ids: string[] = [];
  for (const finding of previous.findings) {
    const fp = fingerprint(finding);
    remaining.set(fp, (remaining.get(fp) ?? 0) + 1);
  }
  for (const finding of run.findings) {
    const fp = fingerprint(finding), count = remaining.get(fp) ?? 0;
    if (count === 0) ids.push(finding.id);
    else remaining.set(fp, count - 1);
  }
  return { available: true, ids, fresh: ids.length, open: run.findings.length - ids.length,
    absent: [...remaining.values()].reduce((a, b) => a + b, 0), previous: previous.runId, taskType: run.taskType };
}
