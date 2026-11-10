import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { Finding, FixPlan } from '@quallens/contracts';
import type { Command } from './arguments.js';
import { required } from './arguments.js';
import type { CliHost } from './host.js';
import type { CliIO, CliResult } from './io.js';
import { outcome } from './io.js';
import type { TerminalControls } from './io.js';
import { approvalRequest, confirm } from './approval.js';

const MAX_FILE = 2 * 1024 * 1024;
const BACKUP_LIMIT = 20;
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

/** 只接受工程内普通文件；拒绝符号链接、目录与超大文件。 */
async function sourceFile(root: string, value: string): Promise<string> {
  const candidate = path.resolve(root, value);
  const realRoot = await fs.realpath(root);
  const real = await fs.realpath(candidate);
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) throw Error('FIX_PATH');
  const stat = await fs.lstat(real);
  if (!stat.isFile() || stat.isSymbolicLink()) throw Error('FIX_PATH');
  if (stat.size > MAX_FILE) throw Error('FIX_SIZE');
  return real;
}

interface Planned { ruleId: string; message: string; plan: FixPlan; runId?: string }

/** 重新扫描当前文件并取最新 fixPlan；不复用旧缓存，避免把过期编辑写进源码。 */
async function planFor(file: string, ruleId: string | undefined, host: CliHost, io: CliIO): Promise<Planned> {
  // scan 只接受工程相对路径；绝对路径会被源码读取边界拒绝。
  const tool = await host.call('quality.scan', { path: path.relative(host.root, file) }, io.signal);
  if (tool.status === 'failed') throw Error(tool.error?.code ?? 'FIX_SCAN');
  const run = tool.data as { runId?: string; findings?: Finding[] } | undefined;
  const findings = (run?.findings ?? []).filter(finding =>
    finding.fixCapability === 'safe-local' && finding.fixPlan && finding.fixPlan.edits.length > 0);
  const finding = ruleId ? findings.find(value => value.ruleId === ruleId) : findings[0];
  if (!finding?.fixPlan) throw Error('FIX_NOT_APPLICABLE');
  return { ruleId: finding.ruleId, message: finding.message, plan: finding.fixPlan, runId: run?.runId };
}

/** 编辑从后往前应用；逐条核对 expectedText，任一不匹配即整体拒绝。 */
function applyEdits(text: string, plan: FixPlan): string {
  if (plan.contentHash !== hash(text)) throw Error('FIX_STALE');
  let next = text;
  let boundary = text.length + 1;
  for (const edit of [...plan.edits].sort((left, right) => right.start - left.start)) {
    if (!Number.isSafeInteger(edit.start) || !Number.isSafeInteger(edit.end) ||
      edit.start < 0 || edit.end < edit.start || edit.end > text.length) throw Error('FIX_RANGE');
    if (edit.end > boundary) throw Error('FIX_OVERLAP');
    if (text.slice(edit.start, edit.end) !== edit.expectedText) throw Error('FIX_EXPECTED');
    next = next.slice(0, edit.start) + edit.newText + next.slice(edit.end);
    boundary = edit.start;
  }
  return next;
}

async function writeAtomic(file: string, text: string): Promise<void> {
  const temporary = `${file}.quallens-${process.pid}.tmp`;
  try {
    await fs.writeFile(temporary, text, { flag: 'wx' });
    await fs.rename(temporary, file);
  } finally { await fs.rm(temporary, { force: true }); }
}

async function backup(file: string, root: string, record: Record<string, unknown>): Promise<string> {
  const directory = path.join(root, '.quallens/fix-backups');
  await fs.mkdir(directory, { recursive: true });
  const name = `${Date.now()}-${String(record.appliedHash).slice(0, 8)}.json`;
  const target = path.join(directory, name);
  await fs.writeFile(target, JSON.stringify({ schemaVersion: 'quallens.fix-backup/1', ...record }, null, 2) + '\n',
    { flag: 'wx' });
  const entries = (await fs.readdir(directory)).filter(value => value.endsWith('.json')).sort().reverse();
  for (const stale of entries.slice(BACKUP_LIMIT)) await fs.rm(path.join(directory, stale), { force: true });
  return path.relative(root, target);
}

async function latestBackup(root: string, file: string): Promise<{ path: string; data: Record<string, unknown> } | null> {
  const directory = path.join(root, '.quallens/fix-backups');
  let entries: string[];
  try { entries = await fs.readdir(directory); } catch { return null; }
  for (const name of entries.filter(value => value.endsWith('.json')).sort().reverse()) {
    const target = path.join(directory, name);
    const parsed = JSON.parse(await fs.readFile(target, 'utf8')) as Record<string, unknown>;
    if (parsed.file === file && typeof parsed.original === 'string' && typeof parsed.appliedHash === 'string')
      return { path: target, data: parsed };
  }
  return null;
}

/**
 * `fix preview` 只读；`fix apply` / `fix revert` 默认只返回计划，
 * 必须显式 `--apply` 且在真实 TTY 中批准后才写源码。
 */
export async function fixCommand(command: Command, host: CliHost, terminal: TerminalControls, io: CliIO): Promise<CliResult> {
  const file = await sourceFile(host.root, required(command, 'file'));
  const rule = typeof command.options.rule === 'string' ? command.options.rule : undefined;

  if (command.name === 'fix preview') {
    const planned = await planFor(file, rule, host, io);
    return outcome({ file: path.relative(host.root, file), runId: planned.runId, ruleId: planned.ruleId,
      message: planned.message, contentHash: planned.plan.contentHash, edits: planned.plan.edits });
  }

  if (command.name === 'fix apply') {
    const planned = await planFor(file, rule, host, io);
    const current = await fs.readFile(file, 'utf8');
    if (hash(current) !== planned.plan.contentHash) throw Error('FIX_STALE');
    const next = applyEdits(current, planned.plan);
    const plan = { file: path.relative(host.root, file), ruleId: planned.ruleId, contentHash: planned.plan.contentHash,
      edits: planned.plan.edits };
    if (command.options.apply !== true)
      return outcome(plan, 'requiresApproval', 'REQUIRES_APPROVAL', ['需要 --apply 并在真实 TTY 中批准']);
    if (!terminal.interactive)
      return outcome(plan, 'requiresApproval', 'REQUIRES_APPROVAL', ['需要真实 TTY 才能执行；计划已返回，未写入源码']);
    await confirm(terminal, approvalRequest(host.root, [file], 'quality.fix.apply',
      `应用 ${planned.ruleId} 到 ${path.basename(file)}`, plan));
    await writeAtomic(file, next);
    const appliedHash = hash(next);
    const saved = await backup(file, host.root, {
      file, ruleId: planned.ruleId, contentHash: planned.plan.contentHash,
      appliedHash, appliedAt: new Date().toISOString(), original: current
    });
    return outcome({ file: path.relative(host.root, file), ruleId: planned.ruleId, appliedHash, backup: saved });
  }

  // fix revert
  const saved = await latestBackup(host.root, file);
  if (!saved) throw Error('FIX_BACKUP_MISSING');
  const current = await fs.readFile(file, 'utf8');
  if (hash(current) !== saved.data.appliedHash) throw Error('FIX_SOURCE_CHANGED');
  const plan = { file: path.relative(host.root, file), appliedHash: saved.data.appliedHash, backup: path.relative(host.root, saved.path) };
  if (command.options.apply !== true)
    return outcome(plan, 'requiresApproval', 'REQUIRES_APPROVAL', ['需要 --apply 并在真实 TTY 中批准']);
  if (!terminal.interactive)
    return outcome(plan, 'requiresApproval', 'REQUIRES_APPROVAL', ['需要真实 TTY 才能执行；计划已返回，未修改源码']);
  await confirm(terminal, approvalRequest(host.root, [file], 'quality.fix.revert',
    `撤销 ${path.basename(file)} 的最近一次 CLI 修复`, plan));
  await writeAtomic(file, String(saved.data.original));
  await fs.rm(saved.path, { force: true });
  return outcome({ file: path.relative(host.root, file), restoredHash: hash(String(saved.data.original)) });
}
