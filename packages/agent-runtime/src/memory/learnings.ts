import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, type QualityRun, type TextSnapshot } from '@quallens/contracts';
import { redact } from '@quallens/core';
import { atomicText, managedDirectory, readBounded } from '../storage/files.js';
import { sourcePath } from '../tools/source.js';
import { clipContext, matchContext, queryIdentity, type MemoryQuery } from './relevance.js';

const DIRECTORY = ['.quallens', 'agent', 'knowledge'];
const MAX_RECORDS = 100;
const MAX_ANALYZE_RECORDS = 40;
const MAX_RECORD_BYTES = 128 * 1024;
const MAX_FINDINGS = 200;
const MAX_SUMMARY_BYTES = 2048;
const SCHEMA_VERSION = 2;

interface LearningFinding {
  ruleId: string; category: string; severity: string; file: string; message: string;
}
interface LearningRecord {
  schemaVersion: number; runId: string; taskType: string; status: string;
  createdAt: string; inputHash: string; findings: LearningFinding[];
  scope?: string; sourceHashes?: Record<string, string>;
}
export interface RuleLearning {
  ruleId: string; count: number; lastSeen: string; category: string; severity: string; message: string;
  reports: number;
}
export interface FileLearning { file: string; count: number; lastSeen: string }
export interface LearningSource {
  runId: string; inputHash: string; contentHash: string; createdAt: string; taskType: string; status: string;
  files: string[]; ruleIds: string[]; score: number; terms: string[]; historical: boolean; stale: boolean;
}
export interface ProjectLearnings {
  schemaVersion: number; runs: number; updatedAt: string;
  rules: RuleLearning[]; files: FileLearning[]; text?: string;
  sources: LearningSource[];
  selection: { queryHash: string; selected: LearningSource[]; skipped: number; truncated: boolean };
}

function safeFile(file: string): string {
  try { return sourcePath(file); } catch { return ''; }
}

function recordName(runId: string): string {
  const safe = /^[A-Za-z0-9_.-]{1,128}$/.test(runId) ? runId : contentHash(runId).slice(0, 32);
  return `run-${safe}.json`;
}

async function directory(root: string, create = false): Promise<string> {
  return managedDirectory(root, DIRECTORY, create);
}

/** 一次分析完成后自动落盘，最多保留一份记录；失败不影响任务结果。 */
export async function recordProjectLearnings(root: string, run: QualityRun): Promise<void> {
  if (!run || !['scan', 'governance', 'crash'].includes(String(run.taskType))) return;
  if (!['completed', 'incomplete'].includes(String(run.status))) return;
  // 没有发现且结果完整的运行不提供定位经验，避免自动检查无意义地增长记录。
  if (!(run.findings?.length) && run.status !== 'incomplete') return;
  const findings = (run.findings ?? []).slice(0, MAX_FINDINGS).map(finding => ({
    ruleId: String(finding.ruleId ?? '').slice(0, 120),
    category: String(finding.category ?? '').slice(0, 60),
    severity: String(finding.severity ?? '').slice(0, 20),
    file: safeFile(String(finding.file ?? '').slice(0, 300)),
    message: redact(String(finding.message ?? '')).slice(0, 200)
  })).filter(finding => finding.ruleId);
  const sourceHashes: Record<string, string> = {};
  for (const input of run.spec?.inputs ?? []) if (input.origin === 'workspace' &&
    ['source', 'changed'].includes(input.role) && input.contentHash && /^[a-f0-9]{64}$/.test(input.contentHash)) {
    const file = safeFile(input.ref);
    if (file && Object.keys(sourceHashes).length < 64) sourceHashes[file] = input.contentHash;
  }
  const record: LearningRecord = {
    schemaVersion: SCHEMA_VERSION, runId: String(run.runId ?? ''), taskType: String(run.taskType),
    status: String(run.status), createdAt: new Date().toISOString(),
    inputHash: String(run.inputHash ?? ''), findings, scope: contentHash(await fs.realpath(root)), sourceHashes
  };
  const folder = await directory(root, true);
  await atomicText(path.join(folder, recordName(record.runId || contentHash(JSON.stringify(record)))), JSON.stringify(record) + '\n');
  await prune(folder);
}

async function prune(folder: string): Promise<void> {
  let entries: string[];
  try { entries = (await fs.readdir(folder)).filter(name => /^run-[A-Za-z0-9_.-]+\.json$/.test(name)); }
  catch { return; }
  if (entries.length <= MAX_RECORDS) return;
  const files = await Promise.all(entries.map(async name => {
    const file = path.join(folder, name);
    const stat = await fs.lstat(file).catch(() => null);
    return stat?.isFile() ? { file, time: stat.mtimeMs } : null;
  }));
  const removed = files.filter((item): item is { file: string; time: number } => item !== null)
    .sort((a, b) => a.time - b.time).slice(0, entries.length - MAX_RECORDS);
  await Promise.all(removed.map(item => fs.rm(item.file, { force: true }).catch(() => undefined)));
}

/** 聚合本机历史报告；只读、脱敏、按规则/文件计数，不推断根因或改动扫描结果。 */
export async function projectLearnings(root: string, query?: MemoryQuery, snapshots: TextSnapshot[] = []): Promise<ProjectLearnings> {
  const empty: ProjectLearnings = { schemaVersion: SCHEMA_VERSION, runs: 0, updatedAt: '', rules: [], files: [], sources: [],
    selection: { queryHash: queryIdentity(query), selected: [], skipped: 0, truncated: false } };
  let folder: string;
  try { folder = await directory(root); } catch { return empty; }
  let names: string[];
  try { names = (await fs.readdir(folder)).filter(name => /^run-[A-Za-z0-9_.-]+\.json$/.test(name)); }
  catch { return empty; }
  const recent = (await Promise.all(names.map(async name => {
    const file = path.join(folder, name);
    const stat = await fs.lstat(file).catch(() => null);
    return stat?.isFile() ? { name, time: stat.mtimeMs } : null;
  }))).filter((item): item is { name: string; time: number } => item !== null)
    .sort((a, b) => a.time - b.time).slice(-MAX_ANALYZE_RECORDS).map(item => item.name);
  const rules = new Map<string, RuleLearning>();
  const hotFiles = new Map<string, FileLearning>();
  const sources: LearningSource[] = [];
  const summaries = new Map<string, string>();
  const currentHashes = new Map<string, string | null>();
  const scope = contentHash(await fs.realpath(root));
  let runs = 0, updatedAt = '';
  for (const name of recent) {
    let record: LearningRecord;
    let hash: string;
    try {
      const bytes = await readBounded(path.join(folder, name), MAX_RECORD_BYTES);
      record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as LearningRecord;
      hash = contentHash(bytes.toString('utf8'));
    } catch { continue; }
    if (!record || ![1, SCHEMA_VERSION].includes(record.schemaVersion) || !Array.isArray(record.findings) ||
      record.findings.length > MAX_FINDINGS || typeof record.runId !== 'string' || record.runId.length > 128 ||
      typeof record.inputHash !== 'string' || record.inputHash.length > 128 ||
      !['scan', 'governance', 'crash'].includes(record.taskType) || !['completed', 'incomplete'].includes(record.status) ||
      typeof record.createdAt !== 'string' || !Number.isFinite(Date.parse(record.createdAt)) ||
      record.schemaVersion === 2 && record.scope !== scope) continue;
    const findings = record.findings.filter(f => f && typeof f.ruleId === 'string' && f.ruleId.length <= 120 &&
      ['category', 'severity', 'file', 'message'].every(key => typeof f[key as keyof LearningFinding] === 'string'))
      .map(f => ({ ...f, file: safeFile(f.file), message: redact(f.message).slice(0, 200) }));
    const files = [...new Set(findings.map(f => f.file).filter(Boolean))];
    let stale = false;
    if (record.sourceHashes && typeof record.sourceHashes === 'object' && !Array.isArray(record.sourceHashes)) {
      const entries = Object.entries(record.sourceHashes);
      if (entries.length > 64) continue;
      for (const [file, expected] of entries) {
        if (!safeFile(file) || typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected)) { stale = true; break; }
        if (!currentHashes.has(file)) {
          const snapshot = snapshots.find(s => s.file === file);
          if (snapshot) currentHashes.set(file, snapshot.contentHash);
          else try {
            const parts = file.split('/'), basename = parts.pop()!;
            const bytes = await readBounded(path.join(await managedDirectory(root, parts), basename), 512 * 1024);
            currentHashes.set(file, contentHash(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
          } catch { currentHashes.set(file, null); }
        }
        if (currentHashes.get(file) !== expected) stale = true;
      }
    }
    const match = matchContext(query, findings.map(f => `${f.ruleId} ${f.message} ${f.file}`).join('\n'), files);
    const source: LearningSource = { runId: record.runId, inputHash: record.inputHash, contentHash: hash,
      createdAt: record.createdAt, status: record.status, taskType: record.taskType, files,
      ruleIds: [...new Set(findings.map(f => f.ruleId))], ...match,
      historical: !record.sourceHashes || !Object.keys(record.sourceHashes).length, stale };
    sources.push(source);
    summaries.set(record.runId, findings.slice(0, 3).map(f => `${f.ruleId}：${f.message}`).join('；'));
    runs++;
    if (record.createdAt > updatedAt) updatedAt = record.createdAt;
    const seenRules = new Set<string>();
    for (const finding of findings) {
      if (!finding || typeof finding.ruleId !== 'string' || !finding.ruleId) continue;
      const current = rules.get(finding.ruleId);
      if (current) {
        current.count++;
        if (!seenRules.has(finding.ruleId)) current.reports++;
        if (record.createdAt > current.lastSeen) {
          current.lastSeen = record.createdAt; current.category = finding.category;
          current.severity = finding.severity; current.message = finding.message;
        }
      } else rules.set(finding.ruleId, {
        ruleId: finding.ruleId, count: 1, lastSeen: record.createdAt,
        category: finding.category, severity: finding.severity, message: finding.message, reports: 1
      });
      seenRules.add(finding.ruleId);
      if (finding.file) {
        const file = hotFiles.get(finding.file);
        if (file) { file.count++; if (record.createdAt > file.lastSeen) file.lastSeen = record.createdAt; }
        else hotFiles.set(finding.file, { file: finding.file, count: 1, lastSeen: record.createdAt });
      }
    }
  }
  const rankedRules = [...rules.values()].sort((a, b) =>
    b.count - a.count || b.lastSeen.localeCompare(a.lastSeen)).slice(0, 20);
  const rankedFiles = [...hotFiles.values()].sort((a, b) =>
    b.count - a.count || b.lastSeen.localeCompare(a.lastSeen)).slice(0, 10);
  if (!runs) return empty;
  const selected = sources.filter(s => !s.stale && s.score > 0)
    .sort((a, b) => b.score - a.score || b.createdAt.localeCompare(a.createdAt) || a.runId.localeCompare(b.runId)).slice(0, 6);
  const lines = ['工程经验（本机历史报告观察，仅作参考，不证明当前状态或修复有效）：'];
  const included: LearningSource[] = [];
  for (const source of selected) {
    const line = `- ${source.runId} · ${source.createdAt.slice(0, 10)} · ${source.status}${
      source.historical ? ' · 历史来源未绑定' : ''}：${summaries.get(source.runId)}`;
    if (Buffer.byteLength([...lines, line].join('\n')) > MAX_SUMMARY_BYTES) break;
    included.push(source); lines.push(line);
  }
  return { schemaVersion: SCHEMA_VERSION, runs, updatedAt, rules: rankedRules, files: rankedFiles,
    sources, ...(included.length ? { text: clipContext(lines.join('\n'), MAX_SUMMARY_BYTES) } : {}),
    selection: { queryHash: queryIdentity(query), selected: included, skipped: sources.length - included.length,
      truncated: included.length < selected.length } };
}
