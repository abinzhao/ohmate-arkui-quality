import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { ModelSettingsStore, modelSnapshot, type AppGalleryExecutionContext } from '@quallens/agent-runtime';
import { appGalleryPath, appGalleryMarkdown, appGalleryChecklist, appGalleryNotes, previewAppGalleryImages, verifyAppGalleryInputs, sarif, type AppGalleryData } from '@quallens/core';
import type { QualityRun, ArtifactReference } from '@quallens/contracts';
import type { CliHost } from './host.js';
import { integer, type Command } from './arguments.js';
import { captureFailure, captureOptions, captureShots } from './capture.js';
import { outcome, type CliIO, type CliResult, type TerminalControls } from './io.js';
import { approvalRequest } from './approval.js';
import { terminalText } from './fix-diff.js';
import { appGalleryImageEditor } from './appgallery-image-editor.js';

async function outputFolder(root: string, output: string, signal: AbortSignal) {
  appGalleryPath(output);
  let folder = root;
  for (const part of output.split('/')) {
    signal.throwIfAborted();
    folder = path.join(folder, part);
    await fs.mkdir(folder, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    const stat = await fs.lstat(folder);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('APPGALLERY_OUTPUT_PATH');
  }
  return folder;
}

async function exportReports(root: string, output: string, run: QualityRun, signal: AbortSignal) {
  appGalleryPath(output);
  const inputs = (run.data as AppGalleryData).inputs ?? [];
  if (inputs.some(i => i.kind === 'directory' && (output === i.path || output.startsWith(i.path + '/'))) ||
    ['appgallery.json', 'appgallery.md', 'appgallery.sarif', 'appgallery-checklist.md', 'appgallery-notes.md']
      .some(name => inputs.some(i => i.path === `${output}/${name}`))) throw Error('APPGALLERY_OUTPUT_INPUT_COLLISION');
  const folder = await outputFolder(root, output, signal);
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
export async function appgalleryCommand(command: Command, host: CliHost, io: CliIO, terminal: TerminalControls): Promise<CliResult> {
  if (command.name === 'appgallery prepare-images') {
    const output = command.options.output;
    if (typeof output !== 'string') throw Error('CLI_ARGUMENT: --output 需要提供工程内的相对目录');
    const folder = await outputFolder(host.root, output, io.signal);
    const name = 'appgallery-image-editor.html';
    io.signal.throwIfAborted();
    await fs.writeFile(path.join(folder, name), appGalleryImageEditor(), { flag: 'wx', mode: 0o600 });
    return outcome({ file: output + '/' + name, upload: false }, 'completed', 'OK', []);
  }
  if (command.name !== 'appgallery check') {
    const args = command.name === 'appgallery rule' ? { id: command.args[0] } :
      { offset: integer(command, 'offset', 0, 10000, 0), limit: integer(command, 'limit', 1, 100, 40) };
    const result = await host.call('appgallery.rules', args, io.signal);
    return outcome(result, result.status, result.error?.code ?? (result.status === 'completed' ? 'OK' : 'INCOMPLETE'), result.missing);
  }
  const o = command.options, args: Record<string, unknown> = {};
  const images = typeof o['ai-images'] === 'string' ? o['ai-images'].split(',').map(s => s.trim()) : undefined;
  if (images) {
    if (o.ai !== true || images.length > 3 || new Set(images).size !== images.length ||
      images.some(s => !s || s.length > 1024 || /[\p{Cc}\p{Cf}]/u.test(s) || terminalText(s) !== s))
      throw Error('CLI_ARGUMENT: --ai-images 需要 --ai 和 1–3 个可明确展示的不重复截图文件');
    images.forEach(appGalleryPath);
    if (!terminal.interactive) return outcome(null, 'requiresApproval', 'APPROVAL_TTY_REQUIRED',
      ['未发送文本或图片；请在真实终端核对原图范围，或移除 --ai-images 仅复核文本']);
  }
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
    const failure = captureFailure(captured.result, { files: captured.files.length, replacement: '--screenshots' });
    if (failure) return outcome({ capture: captured.result }, failure.status, failure.code, failure.missing);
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
    const config = await new ModelSettingsStore().read();
    const selected = config.models.find(m => m.id === config.defaultModelId);
    if (selected) {
      const frozen = modelSnapshot(selected.provider, config.revision);
      context.provider = frozen.config; context.configRevision = frozen.configRevision;
      if (images) {
        if (!frozen.capabilities.inputModalities.includes('image'))
          throw Error('APPGALLERY_IMAGE_UNAVAILABLE: 当前模型不支持图片；请移除 --ai-images 仅复核文本');
        const { type: provider, endpoint, model } = frozen.config;
        if ([endpoint, model].some(s => terminalText(s) !== s || /[\p{Cc}\p{Cf}]/u.test(s)))
          throw Error('APPGALLERY_IMAGE_SELECTION: 不能明确展示接收端；未发送图片');
        const preview = await previewAppGalleryImages({ ...args, projectRoot: host.root, signal: io.signal,
          product: typeof o.product === 'string' ? o.product : undefined }, images);
        args.screenshots = preview.screenshots;
        const consent = { provider, endpoint, model, files: preview.files };
        const description = `用途：上架截图视觉复核（个人信息、第三方元素、宣传一致性）。接收端：${provider} · ${model} · ${endpoint}。` +
          `本轮视觉复核仅发送以上 ${images.length} 个文件的当前内容及相对路径、尺寸，失败时可能对同图重试一次。未编辑的文件会按原图发送，可先用 appgallery prepare-images 在本地裁剪或遮盖。拒绝则仅复核文本，Ctrl-C 取消本轮。`;
        const request = approvalRequest(host.root, images, 'appgallery.reviewImages', description, consent);
        request.action.capabilities = ['send-model-images']; request.action.configRevision = frozen.configRevision;
        let timer: NodeJS.Timeout | undefined;
        try {
          const approved = await new Promise<boolean>((resolve, reject) => {
            timer = setTimeout(() => reject(Error('APPROVAL_EXPIRED: 请重新确认图片范围')), Math.max(0, request.expiresAt - Date.now()));
            terminal.approve(request, decision => resolve(decision === 'approve'));
          });
          io.signal.throwIfAborted();
          if (Date.now() >= request.expiresAt) throw Error('APPROVAL_EXPIRED: 请重新确认图片范围');
          if (approved) context.imageConsent = consent;
        } finally { clearTimeout(timer); }
      }
    }
  }
  const result = await host.call('appgallery.check', args, io.signal, context);
  if (result.status === 'cancelled') return outcome(result, 'cancelled', 'CANCELLED', result.missing);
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
  const status = run.status === 'cancelled' || run.status === 'failed' ? run.status :
    truncated || missingModel ? 'incomplete' : run.status;
  const gaps = [...new Set([...run.missing, ...captureGaps,
    ...(truncated ? ['终端观察已截断；完整报告请读取受管产物或使用 --output 导出'] : [])])];
  const finalStatus = captureGaps.length && status === 'completed' ? 'incomplete' : status;
  return outcome({ ...result, status: finalStatus, truncated, data: shown, exported,
    ...(captured ? { capture: { status: captured.result.status, directory: captured.directory,
      device: captured.device, files: captured.files } } : {}) }, finalStatus,
    finalStatus === 'cancelled' ? 'CANCELLED' : finalStatus === 'failed' ? 'APPGALLERY_FAILED' :
      missingModel ? 'MODEL_REQUIRED' : finalStatus === 'completed' ? 'OK' : 'INCOMPLETE', gaps);
}
