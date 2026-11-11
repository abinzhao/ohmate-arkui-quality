import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { QualityRun, TaskReport } from '@quallens/contracts';
import type { AssetsData, PosterDevice, PosterPreset, PosterRatio, PosterTheme } from '@quallens/core';
import { appGalleryPath } from '@quallens/core';
import type { CliHost } from './host.js';
import type { Command } from './arguments.js';
import { outcome, type CliIO, type CliResult } from './io.js';

const execFileAsync = promisify(execFile);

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
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('ASSET_OUTPUT_PATH');
  }
  return current;
}
async function write(directory: string, name: string, content: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const target = path.join(directory, name);
  const stat = await fs.lstat(target).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
  if (stat && (stat.isSymbolicLink() || !stat.isFile())) throw Error('ASSET_OUTPUT_PATH');
  const handle = await fs.open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
  try { await handle.writeFile(content); await handle.sync(); } finally { await handle.close(); }
  return target;
}
async function rasterize(svg: string, png: string, signal: AbortSignal): Promise<boolean> {
  try {
    if (process.platform === 'darwin') {
      await execFileAsync('/usr/bin/sips', ['-s', 'format', 'png', svg, '--out', png], { signal, maxBuffer: 16 * 1024 * 1024 });
      return true;
    }
    if (process.platform === 'linux') {
      await execFileAsync('rsvg-convert', ['-o', png, svg], { signal, maxBuffer: 16 * 1024 * 1024 });
      return true;
    }
  } catch { /* The explicit gap below is safer than silently claiming a PNG was produced. */ }
  return false;
}
export async function assetsCommand(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  const o = command.options;
  const args: Record<string, unknown> = { preset: (o.preset ?? 'appgallery') as PosterPreset,
    theme: (o.theme ?? 'both') as PosterTheme };
  const shots = list(o.shots, 20), devices = list(o.devices, 3) as PosterDevice[], ratios = list(o.ratios, 5) as PosterRatio[];
  if (shots.length) args.shots = shots;
  if (devices.length) args.devices = devices;
  if (ratios.length) args.ratios = ratios;
  for (const [flag, key] of [['title', 'title'], ['subtitle', 'subtitle'], ['cta', 'cta'], ['locale', 'locale']] as const)
    if (o[flag] !== undefined) args[key] = o[flag];
  if ([o.accent, o.surface, o.text, o.font, o.logo].some(value => value !== undefined)) args.brand = {
    ...(o.accent !== undefined ? { accent: o.accent } : {}), ...(o.surface !== undefined ? { surface: o.surface } : {}),
    ...(o.text !== undefined ? { text: o.text } : {}), ...(o.font !== undefined ? { fontFamily: o.font } : {}),
    ...(o.logo !== undefined ? { logo: o.logo } : {})
  };
  const run = await host.analysis.execute('assets', { ...args, projectRoot: host.root }, io.signal) as QualityRun;
  const data = run.data as AssetsData;
  let exported: string[] = [];
  const rasterMissing: string[] = [];
  if (o.output !== undefined) {
    const directory = await outputDirectory(host.root, String(o.output));
    const writes: Promise<string>[] = [
      write(directory, 'poster-manifest.json', data.manifest, io.signal),
      write(directory, 'poster.md', data.markdown, io.signal),
      write(directory, 'poster.html', data.html, io.signal),
      write(directory, 'poster-spec.json', data.json, io.signal)
    ];
    for (const variant of data.variants) {
      writes.push(write(directory, variant.fileName, variant.svg, io.signal));
      writes.push(write(directory, variant.fileName.replace(/\.svg$/, '.html'), variant.html, io.signal));
    }
    exported = await Promise.all(writes);
    for (const variant of data.variants) {
      const svg = exported.find(item => item.endsWith(`/${variant.fileName}`));
      const png = svg ? svg.replace(/\.svg$/, '.png') : undefined;
      if (!svg || !png || !await rasterize(svg, png, io.signal)) {
        rasterMissing.push(`无法将 ${variant.fileName} 栅格化为 PNG；需要 macOS sips 或 Linux rsvg-convert`);
      } else exported.push(png);
    }
  }
  const status = run.status === 'failed' ? 'failed' : run.status === 'cancelled' ? 'cancelled' : rasterMissing.length ? 'incomplete' : run.status;
  const report = run.report ?? undefined;
  const compactReport: TaskReport | undefined = report ? { ...report, findings: report.findings.slice(0, 20),
    gaps: report.gaps.slice(0, 20) } : undefined;
  const shown = { runId: run.runId, taskType: run.taskType, status: run.status, inputHash: run.inputHash,
    summary: data.summary, validation: data.validation, findings: run.findings.slice(0, 20), missing: run.missing, exported,
    spec: { preset: data.spec.preset, title: data.spec.title, subtitle: data.spec.subtitle, theme: data.spec.theme,
      devices: data.spec.devices, ratios: data.spec.ratios, locale: data.spec.locale, shots: data.spec.shots.map(shot => ({
        file: shot.file, format: shot.format, width: shot.width, height: shot.height, bytes: shot.bytes, contentHash: shot.contentHash })) },
    variants: data.variants.map(variant => ({ id: variant.id, fileName: variant.fileName, width: variant.width,
      height: variant.height, theme: variant.theme })),
    ...(compactReport ? { report: compactReport } : {}) };
  return outcome(shown, status, status === 'completed' ? 'OK' : 'INCOMPLETE', [...run.missing, ...rasterMissing]);
}
