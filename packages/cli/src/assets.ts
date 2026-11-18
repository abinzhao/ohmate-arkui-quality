import fs from 'node:fs/promises';
import path from 'node:path';
import type { QualityRun, TaskReport } from '@quallens/contracts';
import type { AssetsData, PosterDevice, PosterTheme } from '@quallens/core';
import { appGalleryPath, copyManagedArtifact, rasterizeSvg } from '@quallens/core';
import type { CliHost } from './host.js';
import type { Command } from './arguments.js';
import { captureOptions, captureShots } from './capture.js';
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
export async function assetsCommand(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  const o = command.options;
  const args: Record<string, unknown> = { theme: (o.theme ?? 'both') as PosterTheme };
  const explicitShots = list(o.shots, 20);
  let darkShots = list(o['dark-shots'], 20);
  const captureFlag = o.capture === true, noCapture = o['no-capture'] === true;
  if (captureFlag && noCapture) throw Error('CLI_ARGUMENT: --capture 与 --no-capture 不能同时使用');
  if (captureFlag && explicitShots.length) throw Error('CLI_ARGUMENT: --capture 与 --shots 不能同时使用');
  // Poster theme defaults to `both`; capture follows it so AppGallery's
  // light/dark series come from one run instead of user-supplied files.
  const posterTheme = (o.theme ?? 'both') as PosterTheme;
  if (!['light', 'dark', 'both'].includes(posterTheme))
    throw Error('CLI_ARGUMENT: assets poster 的 --theme 仅支持 light/dark/both');
  const captureOpts = { ...captureOptions(command), theme: posterTheme };
  // Capture is the default poster path when the user did not supply screenshots.
  // `--shots` stays as an explicit advanced override, and `--no-capture` keeps
  // the old "validate what I gave you" behavior for scripts.
  const shouldCapture = command.name === 'assets poster' && !noCapture &&
    (captureFlag || (!explicitShots.length && !darkShots.length));
  let shots = explicitShots;
  let annotations = list(o.annotations, 10);
  let captured: Awaited<ReturnType<typeof captureShots>> | undefined;
  const captureGaps: string[] = [];
  if (shouldCapture) {
    captured = await captureShots(host, io, captureOpts);
    if (captured.result.status === 'requiresApproval') {
      return outcome({ capture: captured.result }, 'requiresApproval', 'REQUIRES_APPROVAL',
        ['抓图需要真实 TTY 批准；在终端重试，或使用 --shots 提供已有截图', ...captured.result.missing]);
    }
    if (captured.result.status === 'failed') {
      return outcome({ capture: captured.result }, 'failed', captured.result.error?.code ?? 'DEVICE_CAPTURE_FAILED',
        captured.result.missing.length ? captured.result.missing : ['设备抓图失败；确认模拟器已启动或真机已连接']);
    }
    if (!captured.files.length) {
      return outcome({ capture: captured.result }, 'incomplete', 'DEVICE_CAPTURE_EMPTY',
        ['没有抓到截图；确认模拟器已启动或真机已连接，并用 --labels 指定页面入口']);
    }
    const launchBlocked = captured.result.missing.some(text => /应用启动后崩溃|应用启动未完成|空白屏/.test(text));
    if (launchBlocked) {
      return outcome({ capture: captured.result }, 'incomplete', 'DEVICE_CAPTURE_BLOCKED',
        ['抓图未通过启动检查；请先在设备上处理隐私/权限弹窗或修复启动问题，再用 --no-launch 重试', ...captured.result.missing]);
    }
    const lightCaptured = captured.shots.filter(shot => shot.theme !== 'dark').map(shot => shot.file);
    const darkCaptured = captured.shots.filter(shot => shot.theme === 'dark').map(shot => shot.file);
    if (posterTheme === 'both') {
      shots = lightCaptured.length ? lightCaptured : captured.files;
      if (darkCaptured.length) darkShots = darkCaptured;
      else {
        args.theme = 'light';
        captureGaps.push('本次未采集到深色截图；已按浅色单套生成，深浅两套需要设备支持 device viewmode');
      }
    } else if (posterTheme === 'dark') {
      shots = darkCaptured.length ? darkCaptured : captured.files;
    } else shots = lightCaptured.length ? lightCaptured : captured.files;
    if (darkShots.length && shots.length && darkShots.length !== shots.length)
      throw Error(`ASSET_DARK_SHOTS: 深色截图 ${darkShots.length} 张与本次抓取的 ${shots.length} 张不一致`);
    if (!annotations.length && captureOpts.labels.length) annotations = captureOpts.labels;
    if (captured.result.status === 'incomplete') captureGaps.push(...captured.result.missing);
    if (shots.length < 3) captureGaps.push(`本次只抓到 ${shots.length} 张；AppGallery 每设备需要 3–10 页，请用 --labels 指定至少 2 个页面入口`);
  }
  const devices = list(o.devices, 3) as PosterDevice[];
  if (shots.length) args.shots = shots;
  if (darkShots.length) args.darkShots = darkShots;
  if (devices.length) args.devices = devices;
  for (const [flag, key] of [['title', 'title'], ['subtitle', 'subtitle'], ['cta', 'cta'], ['locale', 'locale']] as const)
    if (o[flag] !== undefined) args[key] = o[flag];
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
  args.persistArtifacts = command.name === 'assets poster';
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
    // 每台设备一个子目录，便于整组上传 PNG；SVG/HTML 保留在输出根目录便于回看。
    for (const device of [...new Set(data.variants.map(variant => variant.device))]) {
      const folder = await subdirectory(directory, device);
      for (const variant of data.variants.filter(item => item.device === device)) {
        const svg = exported.find(item => item.endsWith(`/${variant.fileName}`));
        const png = svg ? path.join(folder, path.basename(svg).replace(/\.svg$/, '.png')) : undefined;
        if (!svg || !png || !await rasterizeSvg(svg, png, io.signal)) {
          rasterMissing.push(`无法将 ${variant.fileName} 栅格化为 PNG；需要 Chrome/Edge、sips 或 rsvg-convert`);
          continue;
        }
        exported.push(png);
      }
    }
  }
  const captureMissing = captured?.result.status === 'incomplete' ? captured.result.missing : [];
  const gaps = [...new Set([...run.missing, ...rasterMissing, ...captureMissing, ...captureGaps])];
  const status = run.status === 'failed' ? 'failed' : run.status === 'cancelled' ? 'cancelled' :
    gaps.length ? 'incomplete' : run.status;
  const report = run.report ?? undefined;
  const compactReport: TaskReport | undefined = report ? { ...report, findings: report.findings.slice(0, 20),
    gaps: report.gaps.slice(0, 20) } : undefined;
  const shown = { runId: run.runId, taskType: run.taskType, status, inputHash: run.inputHash,
    summary: captured ? `${data.summary}（抓图 ${captured.files.length} 张）` : data.summary,
    validation: data.validation, findings: run.findings.slice(0, 20), missing: gaps, exported,
    ...(captured ? { capture: { status: captured.result.status, directory: captured.directory,
      device: captured.device, files: captured.files } } : {}),
    spec: { title: data.spec.title, subtitle: data.spec.subtitle, theme: data.spec.theme, devices: data.spec.devices,
      locale: data.spec.locale, accent: data.spec.brand.accent,
      shots: data.spec.shots.map(shot => ({ file: shot.file, page: shot.page, theme: shot.theme, format: shot.format,
        width: shot.width, height: shot.height, bytes: shot.bytes, contentHash: shot.contentHash })) },
    artifactsRoot: data.artifactsRoot, artifacts: data.artifacts, variants: data.variants.map(variant => ({ id: variant.id,
      fileName: variant.fileName, kind: variant.kind, device: variant.device, page: variant.page, width: variant.width,
      height: variant.height, theme: variant.theme, locale: variant.locale, artifact: variant.artifact, htmlArtifact: variant.htmlArtifact })),
    ...(compactReport ? { report: compactReport } : {}) };
  return outcome(shown, status, status === 'completed' ? 'OK' : 'INCOMPLETE', gaps);
}
