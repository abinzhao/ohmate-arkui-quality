import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { Finding, FixPlan } from '@quallens/contracts';
import { verifyFix, fixPlanHash, type FixVerificationReceipt, type FindingRef } from '@quallens/core';
import type { Command } from './arguments.js';
import { required } from './arguments.js';
import type { CliHost } from './host.js';
import type { CliIO, CliResult } from './io.js';
import { outcome } from './io.js';
import type { TerminalControls } from './io.js';
import { approvalRequest, confirm } from './approval.js';
import { fixDiffView, FIX_DIFF_REDACTED, inverseEdits, MAX_FIX_REVIEW_BYTES, renderFixDiff, terminalText } from './fix-diff.js';

const MAX_FILE = 2 * 1024 * 1024;
const BACKUP_LIMIT = 20;
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

/** 只接受工程内普通文件；拒绝符号链接、目录与超大文件。 */
export async function resolveFixTarget(root: string, value: string): Promise<string> {
  const base = path.resolve(root);
  const candidate = path.resolve(base, value);
  // Reject a lexically escaping path before touching the filesystem outside the project.
  if (candidate !== base && !candidate.startsWith(base + path.sep)) throw Error('FIX_PATH');
  // No symlink component: a link could redirect the write outside the project.
  let current = base;
  for (const part of path.relative(base, candidate).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if ((await fs.lstat(current)).isSymbolicLink()) throw Error('FIX_PATH');
  }
  const stat = await fs.lstat(candidate);
  if (!stat.isFile() || stat.isSymbolicLink()) throw Error('FIX_PATH');
  if (stat.size > MAX_FILE) throw Error('FIX_SIZE');
  const realRoot = await fs.realpath(base);
  const real = await fs.realpath(candidate);
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) throw Error('FIX_PATH');
  return real;
}

interface Planned { ruleId: string; message: string; plan: FixPlan; runId?: string; findingId: string; findings: Finding[] }

interface ScanResult { runId?: string; contentHash?: string; findings: Finding[] }

async function scanFile(file: string, host: CliHost, io: CliIO): Promise<ScanResult> {
  // scan 只接受工程相对路径；绝对路径会被源码读取边界拒绝。
  const tool = await host.call('quality.scan', { path: path.relative(host.root, file) }, io.signal);
  if (tool.status === 'failed') throw Error(tool.error?.code ?? 'FIX_SCAN');
  const run = tool.data as { runId?: string; contentHash?: string; findings?: Finding[] } | undefined;
  return { runId: run?.runId, contentHash: run?.contentHash, findings: run?.findings ?? [] };
}

const references = (findings: Finding[]): FindingRef[] => findings.map(finding => ({
  id: finding.id, ruleId: finding.ruleId, file: finding.file, message: finding.message }));

async function verifyApplied(file: string, planned: Planned, beforeText: string, afterText: string,
  host: CliHost, io: CliIO): Promise<FixVerificationReceipt> {
  const after = await scanFile(file, host, io);
  return verifyFix({ file: path.relative(host.root, file), ruleId: planned.ruleId, findingId: planned.findingId,
    plan: planned.plan, beforeText, afterText, beforeFindings: references(planned.findings),
    afterRun: { findings: references(after.findings), contentHash: after.contentHash ?? '' } });
}

/** 重新扫描当前文件并取最新 fixPlan；不复用旧缓存，避免把过期编辑写进源码。 */
async function planFor(file: string, ruleId: string | undefined, host: CliHost, io: CliIO): Promise<Planned> {
  const run = await scanFile(file, host, io);
  const findings = run.findings.filter(finding =>
    finding.fixCapability === 'safe-local' && finding.fixPlan && finding.fixPlan.edits.length > 0);
  const finding = ruleId ? findings.find(value => value.ruleId === ruleId) : findings[0];
  if (!finding?.fixPlan) throw Error('FIX_NOT_APPLICABLE');
  return { ruleId: finding.ruleId, message: finding.message, plan: finding.fixPlan, runId: run.runId,
    findingId: finding.id, findings: run.findings };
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

async function writeAtomic(file: string, text: string, mode = 0o600, beforeCommit?: () => Promise<void>): Promise<void> {
  const temporary = `${file}.quallens-${randomUUID()}.tmp`;
  let owned = false;
  try {
    const handle = await fs.open(temporary, 'wx', mode);
    owned = true;
    try {
      await handle.writeFile(text);
      await handle.chmod(mode);
      await handle.sync();
    } finally { await handle.close(); }
    await beforeCommit?.();
    await fs.rename(temporary, file);
    owned = false;
  } finally {
    if (owned) await fs.rm(temporary, { force: true }).catch(() => undefined);
  }
}

async function backupDirectory(root: string, create = false): Promise<string> {
  let directory = root;
  for (const part of ['.quallens', 'fix-backups']) {
    directory = path.join(directory, part);
    if (create) await fs.mkdir(directory, { mode: 0o700 }).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
    if (!(await fs.lstat(directory)).isDirectory()) throw Error('FIX_BACKUP_PATH');
  }
  return directory;
}

async function backup(root: string, record: Record<string, unknown>): Promise<string> {
  const target = path.join(await backupDirectory(root, true), `${Date.now()}-${randomUUID()}.json`);
  await writeAtomic(target, JSON.stringify({ schemaVersion: 'quallens.fix-backup/1', ...record, prepared: true }, null, 2) + '\n');
  return path.relative(root, target);
}

/** Record the remediation receipt on an already-written backup; the undo record must exist first. */
async function recordVerification(root: string, backupPath: string, verification: unknown): Promise<void> {
  const target = path.join(root, backupPath);
  const record = JSON.parse(await fs.readFile(target, 'utf8')) as Record<string, unknown>;
  await writeAtomic(target, JSON.stringify({ ...record, prepared: false, verification }, null, 2) + '\n');
}

async function latestBackup(root: string, file: string, currentHash: string): Promise<{ path: string; text: string; data: Record<string, unknown> } | null> {
  const directory = await backupDirectory(root).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!directory) return null;
  let entries: string[];
  entries = await fs.readdir(directory);
  for (const name of entries.filter(value => value.endsWith('.json')).sort().reverse()) {
    const target = path.join(directory, name);
    if (!(await fs.lstat(target)).isFile()) continue;
    const text = await fs.readFile(target, 'utf8');
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (parsed.file === file && typeof parsed.original === 'string' && typeof parsed.appliedHash === 'string' &&
        (parsed.prepared !== true || parsed.appliedHash === currentHash))
      return { path: target, text, data: parsed };
  }
  return null;
}

async function pruneBackups(root: string, keep: string): Promise<void> {
  const directory = await backupDirectory(root);
  const names = (await fs.readdir(directory)).filter(name => name.endsWith('.json')).sort().reverse();
  for (const name of names.filter(name => name !== path.basename(keep)).slice(BACKUP_LIMIT - 1)) {
    const file = path.join(directory, name);
    if (!(await fs.lstat(file)).isFile()) continue;
    // A prepared record can be the only recovery point after an interruption.
    if (JSON.parse(await fs.readFile(file, 'utf8')).prepared !== true) await fs.rm(file);
  }
}

function review(result: CliResult, diff: string): CliResult {
  return Object.assign(result, { [fixDiffView]: diff });
}

async function approveReview(io: CliIO, terminal: TerminalControls, request: ReturnType<typeof approvalRequest>, diff: string) {
  if (!diff) throw Error('FIX_NOT_APPLICABLE');
  if (diff === FIX_DIFF_REDACTED) throw Error(`FIX_PREVIEW_REDACTED: ${diff}`);
  if (Buffer.byteLength(diff) > MAX_FIX_REVIEW_BYTES) throw Error('FIX_PREVIEW_LIMIT: 差异过长，请在编辑器中人工审阅');
  await new Promise<void>((resolve, reject) => io.error.write(diff + '\n', error => error ? reject(error) : resolve()));
  const expired = () => Error('APPROVAL_EXPIRED: 请重新发起并审阅差异');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([confirm(terminal, request), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(expired()), Math.max(0, request.expiresAt - Date.now()));
    })]);
    io.signal.throwIfAborted();
    if (Date.now() >= request.expiresAt) throw expired();
  } finally { clearTimeout(timer); }
}

/**
 * `fix preview` 只读；`fix apply` / `fix revert` 默认只返回计划，
 * 必须显式 `--apply` 且在真实 TTY 中批准后才写源码。
 */
export async function fixCommand(command: Command, host: CliHost, terminal: TerminalControls, io: CliIO): Promise<CliResult> {
  const file = await resolveFixTarget(host.root, required(command, 'file'));
  const relative = path.relative(host.root, file);
  const rule = typeof command.options.rule === 'string' ? command.options.rule : undefined;

  if (command.name === 'fix preview') {
    const planned = await planFor(file, rule, host, io);
    const current = await fs.readFile(file, 'utf8');
    const next = applyEdits(current, planned.plan);
    return review(outcome({ file: relative, runId: planned.runId, ruleId: planned.ruleId,
      message: planned.message, contentHash: planned.plan.contentHash, edits: planned.plan.edits }),
    renderFixDiff(relative, current, next, planned.plan.edits));
  }

  const identity = await fs.stat(file);
  const assertWritable = async (target: string) => {
    if (!(identity.mode & 0o222)) throw Error('FIX_READ_ONLY: 目标文件不可写，未修改源码');
    await fs.access(target, constants.W_OK).catch(() => { throw Error('FIX_READ_ONLY: 目标文件不可写，未修改源码'); });
  };
  const assertCurrent = async (expected: string) => {
    io.signal.throwIfAborted();
    const resolved = await resolveFixTarget(host.root, required(command, 'file'))
      .catch(() => { throw Error('FIX_SOURCE_CHANGED'); });
    const currentIdentity = await fs.stat(resolved);
    if (resolved !== file || currentIdentity.dev !== identity.dev || currentIdentity.ino !== identity.ino ||
        currentIdentity.mode !== identity.mode || hash(await fs.readFile(resolved)) !== hash(expected))
      throw Error('FIX_SOURCE_CHANGED');
    await assertWritable(resolved);
    io.signal.throwIfAborted();
  };

  if (command.name === 'fix apply') {
    const planned = await planFor(file, rule, host, io);
    const current = await fs.readFile(file, 'utf8');
    if (hash(current) !== planned.plan.contentHash) throw Error('FIX_STALE');
    const next = applyEdits(current, planned.plan);
    const plan = { file: relative, ruleId: planned.ruleId, contentHash: planned.plan.contentHash,
      edits: planned.plan.edits };
    const diff = renderFixDiff(relative, current, next, planned.plan.edits);
    if (command.options.apply !== true)
      return review(outcome(plan, 'requiresApproval', 'REQUIRES_APPROVAL', ['需要 --apply 并在真实 TTY 中批准']), diff);
    if (!terminal.interactive)
      return review(outcome(plan, 'requiresApproval', 'REQUIRES_APPROVAL', ['需要真实 TTY 才能执行；计划已返回，未写入源码']), diff);
    await assertWritable(file);
    await approveReview(io, terminal, approvalRequest(host.root, [terminalText(file)], 'quality.fix.apply',
      `应用 ${terminalText(planned.ruleId)} 到 ${terminalText(path.basename(file))}`, plan), diff);
    await assertCurrent(current);
    const appliedHash = hash(next);
    const saved = await backup(host.root, {
      file, ruleId: planned.ruleId, contentHash: planned.plan.contentHash,
      planHash: fixPlanHash(planned.plan), plan: planned.plan, findingId: planned.findingId,
      beforeFindings: references(planned.findings), appliedHash, appliedAt: new Date().toISOString(),
      original: current
    }).catch(() => { throw Error('FIX_BACKUP_WRITE: 无法准备撤销记录，未写入源码'); });
    try { await writeAtomic(file, next, identity.mode & 0o777, () => assertCurrent(current)); }
    catch (error) {
      await fs.rm(path.join(host.root, saved), { force: true }).catch(() => undefined);
      throw error;
    }
    // A failed verification must not cost the user the undo record.
    let verification: FixVerificationReceipt | { schemaVersion: string; status: 'unverified'; reason: string };
    try { verification = await verifyApplied(file, planned, current, next, host, io); }
    catch (error) { verification = { schemaVersion: 'quallens.fix-verification/1', status: 'unverified',
      reason: error instanceof Error ? error.message : String(error) }; }
    const recorded = await recordVerification(host.root, saved, verification).then(() => true, () => false);
    if (recorded) await pruneBackups(host.root, saved).catch(() => undefined);
    const verified = verification.status === 'verified';
    return outcome({ file: relative, ruleId: planned.ruleId, appliedHash, backup: saved, verification },
      verified && recorded ? 'completed' : 'incomplete',
      !recorded ? 'FIX_RECEIPT_INCOMPLETE' : verified ? 'OK' : `FIX_VERIFICATION_${verification.status.toUpperCase()}`,
      [...(verified ? [] : [`修复已写入，但复跑结果未通过整改验证（${verification.status}）`]),
        ...(recorded ? [] : ['已写入且保留撤销记录，但未能保存复验回执'])]);
  }

  const current = await fs.readFile(file, 'utf8');
  const saved = await latestBackup(host.root, file, hash(current));
  if (!saved) throw Error('FIX_BACKUP_MISSING');
  if (command.name === 'fix verify') {
    const record = saved.data as { ruleId?: string; findingId?: string; plan?: FixPlan; appliedHash?: string;
      beforeFindings?: FindingRef[]; original?: string };
    if (!record.plan || !Array.isArray(record.beforeFindings))
      return outcome({ file: path.relative(host.root, file), backup: path.relative(host.root, saved.path),
        status: 'unsupported-record' }, 'incomplete', 'FIX_VERIFICATION_RECORD',
        ['该备份记录早于整改验证，缺少计划或修复前发现；请重新执行修复以生成可验证记录']);
    if (hash(current) !== record.appliedHash)
      return outcome({ file: path.relative(host.root, file), backup: path.relative(host.root, saved.path),
        status: 'source-changed', currentHash: hash(current), appliedHash: record.appliedHash }, 'incomplete',
        'FIX_SOURCE_CHANGED', ['源码在修复后又被修改；该备份不能证明当前内容']);
    const after = await scanFile(file, host, io);
    const verification = verifyFix({ file: path.relative(host.root, file), ruleId: record.ruleId ?? '',
      findingId: record.findingId, plan: record.plan, beforeText: String(record.original ?? ''), afterText: current,
      beforeFindings: record.beforeFindings, afterRun: { findings: references(after.findings), contentHash: after.contentHash ?? '' } });
    return outcome({ file: path.relative(host.root, file), backup: path.relative(host.root, saved.path), verification },
      verification.status === 'verified' ? 'completed' : 'incomplete',
      verification.status === 'verified' ? 'OK' : `FIX_VERIFICATION_${verification.status.toUpperCase()}`,
      verification.status === 'verified' ? [] : [`复跑整改验证未通过（${verification.status}）`]);
  }

  // fix revert
  if (hash(current) !== saved.data.appliedHash) throw Error('FIX_SOURCE_CHANGED');
  const original = String(saved.data.original);
  if (hash(original) !== saved.data.contentHash) throw Error('FIX_BACKUP_INVALID: 撤销记录与原文指纹不符');
  const originalPlan = saved.data.plan as FixPlan | undefined;
  const edits = originalPlan ? inverseEdits(originalPlan.edits) : [{ start: 0, end: current.length, expectedText: current, newText: original }];
  if (originalPlan && applyEdits(original, originalPlan) !== current) throw Error('FIX_BACKUP_INVALID');
  const plan = { file: relative, appliedHash: saved.data.appliedHash, backup: path.relative(host.root, saved.path) };
  const diff = renderFixDiff(relative, current, original, edits);
  if (command.options.apply !== true)
    return review(outcome(plan, 'requiresApproval', 'REQUIRES_APPROVAL', ['需要 --apply 并在真实 TTY 中批准']), diff);
  if (!terminal.interactive)
    return review(outcome(plan, 'requiresApproval', 'REQUIRES_APPROVAL', ['需要真实 TTY 才能执行；计划已返回，未修改源码']), diff);
  await assertWritable(file);
  await approveReview(io, terminal, approvalRequest(host.root, [terminalText(file)], 'quality.fix.revert',
    `撤销 ${terminalText(path.basename(file))} 的最近一次 CLI 修复`, plan), diff);
  await assertCurrent(current);
  await writeAtomic(file, original, identity.mode & 0o777, async () => {
    const latest = await latestBackup(host.root, file, hash(current));
    if (latest?.path !== saved.path || latest.text !== saved.text) throw Error('FIX_SOURCE_CHANGED');
    await assertCurrent(current);
  });
  const removed = await fs.rm(saved.path, { force: true }).then(() => true, () => false);
  return outcome({ file: relative, restoredHash: hash(original) }, removed ? 'completed' : 'incomplete',
    removed ? 'OK' : 'FIX_RECEIPT_INCOMPLETE', removed ? [] : ['源码已恢复，但未能清理已使用的撤销记录']);
}
