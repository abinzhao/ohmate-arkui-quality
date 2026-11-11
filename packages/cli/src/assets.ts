import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { QualityRun, TaskReport } from '@quallens/contracts';
import type { AssetsData, PosterDevice, PosterPreset, PosterRatio, PosterTheme } from '@quallens/core';
import { appGalleryPath, copyManagedArtifact } from '@quallens/core';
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
async function copy(directory: string, name: string, root: string, artifact: AssetsData['artifacts'][number],
  signal: AbortSignal): Promise<string> {
  const target = path.join(directory, name);
  const stat = await fs.lstat(target).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
  if (stat && (stat.isSymbolicLink() || !stat.isFile())) throw Error('ASSET_OUTPUT_PATH');
  await copyManagedArtifact(root, artifact, target, 32 * 1024 * 1024, signal);
  return target;
}
async function subdirectory(directory: string, name: string): Promise<string> {
  const target = path.join(directory, name);
  await fs.mkdir(target, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  const stat = await fs.lstat(target);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('ASSET_OUTPUT_PATH');
  return target;
}
function svgSize(svg: string): { width: number; height: number } | undefined {
  const text = svg.slice(0, 4096);
  const width = Number(/\bwidth="(\d+)"/.exec(text)?.[1]), height = Number(/\bheight="(\d+)"/.exec(text)?.[1]);
  return Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0 ? { width, height } : undefined;
}
function browserCandidates(): string[][] {
  const candidates: string[][] = [];
  if (process.platform === 'darwin') candidates.push(['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']);
  if (process.platform === 'win32') {
    const roots = [process.env['PROGRAMFILES(X86)'], process.env.PROGRAMFILES, process.env.LOCALAPPDATA].filter(Boolean);
    for (const root of roots) {
      candidates.push([path.join(root!, 'Microsoft/Edge/Application/msedge.exe')]);
      candidates.push([path.join(root!, 'Google/Chrome/Application/chrome.exe')]);
    }
    candidates.push(['msedge.exe'], ['chrome.exe']);
  }
  if (process.platform === 'linux') candidates.push(['google-chrome'], ['chromium'], ['chromium-browser']);
  return candidates;
}
async function validPng(png: string, expected?: { width: number; height: number }): Promise<boolean> {
  const bytes = await fs.readFile(png).catch(() => undefined);
  if (!bytes || bytes.length < 24 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return false;
  return !expected || bytes.readUInt32BE(16) === expected.width && bytes.readUInt32BE(20) === expected.height;
}
export async function rasterizeSvg(svg: string, png: string, signal: AbortSignal): Promise<boolean> {
  const source = await fs.readFile(svg, 'utf8'), size = svgSize(source);
  const commands: { name: string; file: string; args: string[]; cleanup?: string }[] = [];
  const preferred = process.env.QUALLENS_SVG_RASTERIZER;
  // 浏览器优先保证中文、透明度和 Web 字体在各平台一致；原生转换器保留为回退。
  if (size && preferred !== 'sips') for (const [file] of browserCandidates()) {
    const profile = path.join(os.tmpdir(), `quallens-raster-${randomUUID()}`);
    commands.push({ name: 'browser', file, cleanup: profile, args: ['--headless=new', '--disable-gpu', '--hide-scrollbars',
      '--run-all-compositor-stages-before-draw', '--force-device-scale-factor=1', '--default-background-color=00000000',
      `--user-data-dir=${profile}`, `--window-size=${size.width},${size.height}`, `--screenshot=${png}`, pathToFileURL(svg).href] });
  }
  if (process.platform === 'darwin' && preferred !== 'browser') commands.push({ name: 'sips', file: '/usr/bin/sips',
    args: ['-s', 'format', 'png', svg, '--out', png] });
  if (process.platform === 'linux') {
    commands.push({ name: 'rsvg', file: 'rsvg-convert', args: ['-o', png, svg] });
    commands.push({ name: 'magick', file: 'magick', args: [svg, png] });
  }
  if (process.platform === 'win32') commands.push({ name: 'magick', file: 'magick', args: [svg, png] });
  for (const command of commands) {
    await fs.rm(png, { force: true }).catch(() => {});
    try {
      await execFileAsync(command.file, command.args, { signal, maxBuffer: 16 * 1024 * 1024, timeout: 45000 });
      if (await validPng(png, size)) return true;
    } catch { /* Try the next explicit renderer; failure is reported by the caller. */ }
    finally { if (command.cleanup) await fs.rm(command.cleanup, { recursive: true, force: true }).catch(() => {}); }
  }
  return false;
}
export async function assetsCommand(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  const o = command.options;
  const kit = command.name === 'assets kit';
  const args: Record<string, unknown> = { preset: (kit ? 'brand' : o.preset ?? 'appgallery') as PosterPreset,
    theme: (o.theme ?? 'both') as PosterTheme };
  const shots = list(o.shots, 20), devices = list(o.devices, 3) as PosterDevice[], ratios = list(o.ratios, 5) as PosterRatio[];
  if (shots.length) args.shots = shots;
  if (devices.length) args.devices = devices;
  if (ratios.length) args.ratios = ratios;
  else if (kit) args.ratios = ['1:1', '4:5', '9:16', '16:9', '3:2'];
  for (const [flag, key] of [['title', 'title'], ['subtitle', 'subtitle'], ['cta', 'cta'], ['locale', 'locale']] as const)
    if (o[flag] !== undefined) args[key] = o[flag];
  const annotations = list(o.annotations, 3);
  if (annotations.length) args.annotations = annotations;
  if (o['font-scale'] !== undefined) {
    const fontScale = Number(o['font-scale']);
    if (!Number.isFinite(fontScale) || fontScale < 0.8 || fontScale > 2) throw Error('CLI_ARGUMENT: --font-scale 必须在 0.8–2 范围内');
    args.fontScale = fontScale;
  }
  if ([o.accent, o.surface, o.text, o.font, o.logo, o['logo-light'], o['logo-dark']].some(value => value !== undefined)) args.brand = {
    ...(o.accent !== undefined ? { accent: o.accent } : {}), ...(o.surface !== undefined ? { surface: o.surface } : {}),
    ...(o.text !== undefined ? { text: o.text } : {}), ...(o.font !== undefined ? { fontFamily: o.font } : {}),
    ...(o.logo !== undefined ? { logo: o.logo } : {}),
    ...(o['logo-light'] !== undefined ? { logoLight: o['logo-light'] } : {}),
    ...(o['logo-dark'] !== undefined ? { logoDark: o['logo-dark'] } : {})
  };
  args.persistArtifacts = command.name === 'assets poster' || kit;
  const run = await host.analysis.execute('assets', { ...args, projectRoot: host.root }, io.signal) as QualityRun;
  const data = run.data as AssetsData;
  let exported: string[] = [];
  const rasterMissing: string[] = [];
  if (o.output !== undefined) {
    const directory = await outputDirectory(host.root, String(o.output));
    const writes: Promise<string>[] = data.artifacts.filter(artifact => !['screenshot', 'logo'].includes(artifact.role))
      .map(artifact => copy(directory, artifact.name, host.root, artifact, io.signal));
    const inputs = data.artifacts.filter(artifact => ['screenshot', 'logo'].includes(artifact.role));
    if (inputs.length) {
      const inputDirectory = await subdirectory(directory, 'inputs');
      for (const artifact of inputs) writes.push(copy(inputDirectory, artifact.name, host.root, artifact, io.signal));
    }
    exported = await Promise.all(writes);
    for (const variant of data.variants) {
      const svg = exported.find(item => item.endsWith(`/${variant.fileName}`));
      const png = svg ? svg.replace(/\.svg$/, '.png') : undefined;
      if (!svg || !png || !await rasterizeSvg(svg, png, io.signal)) {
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
    artifactsRoot: data.artifactsRoot, artifacts: data.artifacts, variants: data.variants.map(variant => ({ id: variant.id,
      fileName: variant.fileName, kind: variant.kind, width: variant.width, height: variant.height,
      theme: variant.theme, locale: variant.locale,
      artifact: variant.artifact, htmlArtifact: variant.htmlArtifact })),
    ...(compactReport ? { report: compactReport } : {}) };
  return outcome(shown, status, status === 'completed' ? 'OK' : 'INCOMPLETE', [...run.missing, ...rasterMissing]);
}
