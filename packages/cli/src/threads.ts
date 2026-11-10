import fs from 'node:fs/promises';
import path from 'node:path';
import { integer, type Command } from './arguments.js';
import type { CliHost } from './host.js';
import { outcome, type CliResult, type TerminalControls } from './io.js';
import { approvalRequest, confirm } from './approval.js';

const ephemeral = (name: string) =>
  name.startsWith('external-') || name.startsWith('ide-tool-') || name.startsWith('ide-turn-');
const directory = (root: string) => path.join(root, '.quallens/agent/threads');
async function bytes(folder: string): Promise<number> {
  try {
    const entries = await fs.readdir(folder, { recursive: true, withFileTypes: true });
    let total = 0;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const file = path.join(entry.parentPath, entry.name);
      total += (await fs.lstat(file).catch(() => null))?.size ?? 0;
    }
    return total;
  } catch { return 0; }
}
async function catalog(root: string) {
  const folder = directory(root), rows: { name: string; ephemeral: boolean; mtime: number }[] = [];
  for (const entry of await fs.readdir(folder, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const stat = await fs.lstat(path.join(folder, entry.name)).catch(() => null);
    if (stat?.isDirectory()) rows.push({ name: entry.name, ephemeral: ephemeral(entry.name), mtime: stat.mtimeMs });
  }
  rows.sort((left, right) => left.mtime - right.mtime);
  return { folder, rows };
}
/** 只清理临时线程；会话目录必须由用户显式处理，避免误删对话历史。 */
export async function threadsCommand(command: Command, host: CliHost, terminal: TerminalControls): Promise<CliResult> {
  const { folder, rows } = await catalog(host.root);
  const sessions = rows.filter(row => !row.ephemeral).length, ephemeralCount = rows.length - sessions;
  if (command.name === 'threads list') {
    return outcome({ directory: folder, total: rows.length, sessions, ephemeral: ephemeralCount,
      bytes: await bytes(folder), oldest: rows[0] ? new Date(rows[0].mtime).toISOString() : null,
      newest: rows.length ? new Date(rows.at(-1)!.mtime).toISOString() : null,
      names: rows.slice(-20).map(row => row.name) });
  }
  const days = integer(command, 'older-than', 0, 365, 7)!, cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const planned = rows.filter(row => row.ephemeral && row.mtime < cutoff).map(row => row.name);
  const plan = { directory: folder, olderThanDays: days, remove: planned, removed: 0, sessions };
  if (!planned.length) return outcome(plan, 'completed', 'OK', ['没有超过保留期的临时线程']);
  if (command.options.apply !== true)
    return outcome(plan, 'requiresApproval', 'REQUIRES_APPROVAL', ['需要 --apply 并在真实 TTY 中批准']);
  if (!terminal.interactive)
    return outcome(plan, 'requiresApproval', 'REQUIRES_APPROVAL', ['需要真实 TTY 才能删除；计划已返回']);
  await confirm(terminal, approvalRequest(host.root, planned.map(name => path.join(folder, name)),
    'threads.prune', `删除 ${planned.length} 个临时线程并保留 ${sessions} 个会话`,
    { olderThanDays: days, remove: planned }));
  let removed = 0;
  for (const name of planned) {
    try { await fs.rm(path.join(folder, name), { recursive: true, force: true }); removed += 1; }
    catch { /* 保留失败项，结果按实际删除数返回。 */ }
  }
  return outcome({ ...plan, removed, failed: planned.length - removed });
}
