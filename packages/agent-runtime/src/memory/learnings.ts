import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, type QualityRun } from '@quallens/contracts';
import { redact } from '@quallens/core';
import { atomicText, managedDirectory, readBounded } from '../storage/files.js';

const DIRECTORY = ['.quallens', 'agent', 'knowledge'];
const MAX_RECORDS = 100;
const MAX_ANALYZE_RECORDS = 40;
const MAX_RECORD_BYTES = 128 * 1024;
const MAX_FINDINGS = 200;
const MAX_SUMMARY_BYTES = 2048;
const SCHEMA_VERSION = 1;

interface LearningFinding {
  ruleId: string; category: string; severity: string; file: string; message: string;
}
interface LearningRecord {
  schemaVersion: number; runId: string; taskType: string; status: string;
  createdAt: string; inputHash: string; findings: LearningFinding[];
}
export interface RuleLearning {
  ruleId: string; count: number; lastSeen: string; category: string; severity: string; message: string;
}
export interface FileLearning { file: string; count: number; lastSeen: string }
export interface ProjectLearnings {
  schemaVersion: number; runs: number; updatedAt: string;
  rules: RuleLearning[]; files: FileLearning[]; text?: string;
}

function clipBytes(value: string, limit: number): string {
  if (limit <= 0) return '';
  if (Buffer.byteLength(value) <= limit) return value;
  let end = Math.min(value.length, limit);
  while (end > 0 && Buffer.byteLength(value.slice(0, end)) > limit) end = Math.floor(end * 0.9);
  return value.slice(0, end).trimEnd();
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
    file: String(finding.file ?? '').slice(0, 300),
    message: redact(String(finding.message ?? '')).slice(0, 200)
  })).filter(finding => finding.ruleId);
  const record: LearningRecord = {
    schemaVersion: SCHEMA_VERSION, runId: String(run.runId ?? ''), taskType: String(run.taskType),
    status: String(run.status), createdAt: new Date().toISOString(),
    inputHash: String(run.inputHash ?? ''), findings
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
export async function projectLearnings(root: string): Promise<ProjectLearnings> {
  const empty: ProjectLearnings = { schemaVersion: SCHEMA_VERSION, runs: 0, updatedAt: '', rules: [], files: [] };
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
  let runs = 0, updatedAt = '';
  for (const name of recent) {
    let record: LearningRecord;
    try {
      const bytes = await readBounded(path.join(folder, name), MAX_RECORD_BYTES);
      record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as LearningRecord;
    } catch { continue; }
    if (!record || record.schemaVersion !== SCHEMA_VERSION || !Array.isArray(record.findings)) continue;
    runs++;
    if (record.createdAt > updatedAt) updatedAt = record.createdAt;
    for (const finding of record.findings) {
      if (!finding || typeof finding.ruleId !== 'string' || !finding.ruleId) continue;
      const current = rules.get(finding.ruleId);
      if (current) {
        current.count++;
        if (record.createdAt > current.lastSeen) {
          current.lastSeen = record.createdAt; current.category = finding.category;
          current.severity = finding.severity; current.message = finding.message;
        }
      } else rules.set(finding.ruleId, {
        ruleId: finding.ruleId, count: 1, lastSeen: record.createdAt,
        category: finding.category, severity: finding.severity, message: finding.message
      });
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
  const lines = ['工程经验（本机历史报告自动汇总，仅作参考，不是事实）：'];
  rankedRules.slice(0, 8).forEach(rule => lines.push(
    `- 规则 ${rule.ruleId}：${rule.count} 次（最近 ${rule.lastSeen.slice(0, 10)}）`));
  if (rankedFiles.length) lines.push(`- 高频文件：${rankedFiles.slice(0, 5).map(file => file.file).join('、')}`);
  return { schemaVersion: SCHEMA_VERSION, runs, updatedAt, rules: rankedRules, files: rankedFiles,
    text: clipBytes(lines.join('\n'), MAX_SUMMARY_BYTES) };
}
