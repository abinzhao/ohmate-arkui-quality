import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import type { QualityRun, TaskReport } from '@quallens/contracts';
import type { DesignData, DesignDevice } from '@quallens/core';
import type { CliHost } from './host.js';
import type { Command } from './arguments.js';
import { appGalleryPath } from '@quallens/core';
import { outcome, type CliIO, type CliResult } from './io.js';

function list(value: unknown, limit: number): string[] {
  if (value === undefined) return [];
  const items = String(value).split(',').map(item => item.trim()).filter(Boolean);
  if (items.length > limit) throw Error('CLI_ARGUMENT: 列表项超过上限');
  return [...new Set(items)];
}
async function outputDirectory(root: string, relative: string): Promise<string> {
  appGalleryPath(relative);
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    await fs.mkdir(current, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('DESIGN_OUTPUT_PATH');
  }
  return current;
}
async function write(directory: string, name: string, content: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const target = path.join(directory, name);
  const stat = await fs.lstat(target).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
  if (stat && (stat.isSymbolicLink() || !stat.isFile())) throw Error('DESIGN_OUTPUT_PATH');
  const handle = await fs.open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
  try { await handle.writeFile(content); await handle.sync(); } finally { await handle.close(); }
  return target;
}
export async function designCommand(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  const o = command.options, mode = command.name === 'design generate' ? 'generate' : 'audit';
  const devices = list(o.devices, 6) as DesignDevice[];
  const args: Record<string, unknown> = { mode };
  for (const [flag, key] of [['product', 'product'], ['brief', 'brief'], ['users', 'targetUsers'], ['locale', 'locale']] as const)
    if (o[flag] !== undefined) args[key] = o[flag];
  if (devices.length) args.devices = devices;
  if (o.pages !== undefined) args.pages = list(o.pages, 64);
  if ([o.accent, o.surface, o.text, o.font].some(value => value !== undefined)) args.brand = {
    ...(o.accent !== undefined ? { accent: o.accent } : {}), ...(o.surface !== undefined ? { surface: o.surface } : {}),
    ...(o.text !== undefined ? { text: o.text } : {}), ...(o.font !== undefined ? { fontFamily: o.font } : {})
  };
  const run = await host.analysis.execute('design', { ...args, projectRoot: host.root }, io.signal) as QualityRun;
  const data = run.data as DesignData;
  let exported: string[] = [];
  if (o.output !== undefined) {
    const directory = await outputDirectory(host.root, String(o.output));
    exported = await Promise.all([
      write(directory, 'design-contract.md', data.markdown, io.signal),
      write(directory, 'design-board.html', data.html, io.signal),
      write(directory, 'design-spec.json', data.json, io.signal),
      write(directory, 'design-cover.svg', data.svg, io.signal)
    ]);
  }
  const status = run.status === 'failed' ? 'failed' : run.status;
  const report = run.report ?? undefined;
  const compactReport: TaskReport | undefined = report ? { ...report, findings: report.findings.slice(0, 20),
    gaps: report.gaps.slice(0, 20) } : undefined;
  const compact = { runId: run.runId, taskType: run.taskType, status: run.status, inputHash: run.inputHash,
    summary: data.summary, findings: run.findings.slice(0, 20), missing: run.missing, exported,
    profile: { product: data.profile.product, devices: data.profile.devices, pages: data.profile.pages.length,
      components: data.profile.components.length, visualSystem: data.profile.visualSystem.colors.length },
    audit: { checkedFiles: data.audit.checkedFiles, dimensions: data.audit.dimensions,
      findings: data.audit.findings.length, missing: data.audit.missing.slice(0, 20) },
    ...(compactReport ? { report: compactReport } : {}) };
  return outcome(compact, status, status === 'completed' ? 'OK' : 'INCOMPLETE', run.missing);
}
