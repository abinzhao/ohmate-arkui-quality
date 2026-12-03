import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { ConfigStore, modelSnapshot, type AppGalleryExecutionContext } from '@quallens/agent-runtime';
import { appGalleryPath, appGalleryMarkdown, appGalleryChecklist, appGalleryNotes, verifyAppGalleryInputs, sarif, type AppGalleryData } from '@quallens/core';
import type { QualityRun, ArtifactReference } from '@quallens/contracts';
import type { CliHost } from './host.js';
import { integer, type Command } from './arguments.js';
import { captureOptions, captureShots } from './capture.js';
import { outcome, type CliIO, type CliResult } from './io.js';

async function exportReports(root: string, output: string, run: QualityRun, signal: AbortSignal) {
  appGalleryPath(output);
  const inputs = (run.data as AppGalleryData).inputs ?? [];
  if (inputs.some(i => i.kind === 'directory' && (output === i.path || output.startsWith(i.path + '/'))) ||
    ['appgallery.json', 'appgallery.md', 'appgallery.sarif', 'appgallery-checklist.md', 'appgallery-notes.md']
      .some(name => inputs.some(i => i.path === `${output}/${name}`))) throw Error('APPGALLERY_OUTPUT_INPUT_COLLISION');
  let folder = root;
  for (const part of output.split('/')) {
    folder = path.join(folder, part);
    await fs.mkdir(folder, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    const stat = await fs.lstat(folder);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('APPGALLERY_OUTPUT_PATH');
  }
  const documents = { 'appgallery.json': JSON.stringify(run, null, 2), 'appgallery.md': appGalleryMarkdown(run),
    'appgallery.sarif': JSON.stringify(sarif(run, []), null, 2), 'appgallery-checklist.md': appGalleryChecklist(run),
    'appgallery-notes.md': appGalleryNotes(run) };
  for (const name of Object.keys(documents)) {
    const stat = await fs.lstat(path.join(folder, name)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (stat && (stat.isSymbolicLink() || !stat.isFile())) throw Error('APPGALLERY_OUTPUT_PATH');
  }
  for (const [name, text] of Object.entries(documents)) {
    signal.throwIfAborted();
    const handle = await fs.open(path.join(folder, name), constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
    try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
  }
  return Object.keys(documents).map(name => `${output}/${name}`);
}
export async function appgalleryCommand(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  if (command.name !== 'appgallery check') {
    const args = command.name === 'appgallery rule' ? { id: command.args[0] } :
      { offset: integer(command, 'offset', 0, 10000, 0), limit: integer(command, 'limit', 1, 100, 40) };
    const result = await host.call('appgallery.rules', args, io.signal);
    return outcome(result, result.status, result.error?.code ?? (result.status === 'completed' ? 'OK' : 'INCOMPLETE'), result.missing);
  }
  const o = command.options, args: Record<string, unknown> = {};
  for (const [flag, key] of [['metadata', 'metadata'], ['privacy-policy', 'privacyPolicy'], ['portfolio', 'portfolio'],
    ['artifact', 'artifact'], ['appanalyzer', 'appanalyzer']])
    if (o[flag] !== undefined) { appGalleryPath(String(o[flag])); args[key] = o[flag]; }
  const captureFlag = o.capture === true;
  if (captureFlag && o.screenshots !== undefined)
    throw Error('CLI_ARGUMENT: --capture 与 --screenshots 不能同时使用');
  let captured: Awaited<ReturnType<typeof captureShots>> | undefined;
  const captureGaps: string[] = [];
  if (captureFlag) {
    captured = await captureShots(host, io, captureOptions(command));
    if (captured.result.status === 'requiresApproval') {
      return outcome({ capture: captured.result }, 'requiresApproval', 'REQUIRES_APPROVAL',
        ['抓图需要真实 TTY 批准；在终端重试，或使用 --screenshots 提供已有截图', ...captured.result.missing]);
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
    args.screenshots = captured.files;
    if (captured.result.status === 'incomplete') captureGaps.push(...captured.result.missing);
  } else if (o.screenshots !== undefined) {
    const paths = String(o.screenshots).split(',').map(s => s.trim());
    if (!paths.length || paths.length > 20 || paths.some(s => !s)) throw Error('CLI_ARGUMENT: 截图路径为1–20项，不能含空项');
    paths.forEach(appGalleryPath); args.screenshots = paths;
  }
  args.includeDevelopmentModules = o['include-development-modules'] === true;
  const context: AppGalleryExecutionContext = { modelPolicy: o.ai === true ? 'required' : 'none' };
  if (o.ai === true) {
    const config = await new ConfigStore(host.root).read();
    const selected = config.models.find(m => m.id === config.activeModelId);
    if (selected) {
      const frozen = modelSnapshot(selected.provider, config.revision);
      context.provider = frozen.config; context.configRevision = frozen.configRevision;
    }
  }
  const result = await host.call('appgallery.check', args, io.signal, context);
  if (result.error) return outcome(result, result.status, result.error.code, result.missing);
  const observation = result.data as QualityRun;
  const ref = (observation.data as { reportArtifact: ArtifactReference }).reportArtifact;
  const run = JSON.parse(await host.app.readArtifact(ref)) as QualityRun;
  if (run.runId !== observation.runId || run.inputHash !== observation.inputHash || run.taskType !== 'appgallery') throw Error('APPGALLERY_REPORT_IDENTITY');
  io.signal.throwIfAborted();
  let exported: string[] = [];
  if (o.output !== undefined) {
    await verifyAppGalleryInputs(run, { projectRoot: host.root, ...args, signal: io.signal,
      product: typeof o.product === 'string' ? o.product : undefined });
    exported = await exportReports(host.root, String(o.output), run, io.signal);
  }
  const missingModel = o.ai === true && !context.provider;
  const truncated = Buffer.byteLength(JSON.stringify(run)) > 2 * 1024 * 1024;
  const shown = truncated ? observation : run;
  // 未配置模型时本轮 AI 复核未执行，不能按 completed 退出 0。
  const status = run.status === 'failed' ? 'failed' : truncated || missingModel ? 'incomplete' : run.status;
  const gaps = [...new Set([...run.missing, ...captureGaps,
    ...(truncated ? ['终端观察已截断；完整报告请读取受管产物或使用 --output 导出'] : [])])];
  const finalStatus = captureGaps.length && status === 'completed' ? 'incomplete' : status;
  return outcome({ ...result, status: finalStatus, truncated, data: shown, exported,
    ...(captured ? { capture: { status: captured.result.status, directory: captured.directory,
      device: captured.device, files: captured.files } } : {}) }, finalStatus,
    missingModel ? 'MODEL_REQUIRED' : finalStatus === 'completed' ? 'OK' : 'INCOMPLETE', gaps);
}
