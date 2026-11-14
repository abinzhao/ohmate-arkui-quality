import type { ToolResult } from '@quallens/contracts';
import type { Command } from './arguments.js';
import type { CliHost } from './host.js';
import type { CliIO } from './io.js';

/** Options shared by `device capture` and `assets poster --capture`. */
export interface CaptureCliOptions {
  device?: string;
  labels: string[];
  launch: boolean;
  reinstall: boolean;
}

/** Parse and validate capture flags without letting them reach an external command. */
export function captureOptions(command: Command): CaptureCliOptions {
  const o = command.options;
  if (o.launch === true && o['no-launch'] === true)
    throw Error('CLI_ARGUMENT: --launch 与 --no-launch 不能同时使用');
  const raw = o.device === undefined ? '' : String(o.device).trim();
  if (raw && (raw.length > 128 || /[\u0000-\u001f]/.test(raw)))
    throw Error('CLI_ARGUMENT: --device 必须是 1–128 字符且不含控制字符');
  const labels = o.labels === undefined ? [] :
    String(o.labels).split(/[,，]/).map(item => item.trim()).filter(Boolean);
  if (labels.length > 8) throw Error('CLI_ARGUMENT: --labels 最多 8 项');
  if (labels.some(label => label.length > 64))
    throw Error('CLI_ARGUMENT: 单个 --labels 项不能超过 64 字符');
  return { ...(raw ? { device: raw } : {}), labels, launch: o['no-launch'] !== true, reinstall: o.reinstall === true };
}

/** The files a capture returned, already filtered to the images a poster can use. */
export interface CaptureResult {
  result: ToolResult;
  files: string[];
  directory?: string;
  device?: unknown;
}

/**
 * Run the existing `device.capture` tool through the shared application layer.
 *
 * The tool keeps its own approval and resource-lock gate. This helper only
 * projects the returned files into project-relative image paths, so a caller
 * can feed them to `assets poster` without inventing a second capture path.
 */
export async function captureShots(host: CliHost, io: CliIO, options: CaptureCliOptions): Promise<CaptureResult> {
  const result = await host.call('device.capture', {
    ...(options.device ? { device: options.device } : {}),
    ...(options.labels.length ? { labels: options.labels } : {}),
    launch: options.launch,
    ...(options.reinstall ? { reinstall: true } : {}),
  }, io.signal);
  const data = result.data && typeof result.data === 'object'
    ? result.data as { files?: { file?: unknown; kind?: unknown }[]; directory?: unknown; device?: unknown }
    : {};
  const files = (Array.isArray(data.files) ? data.files : []).flatMap(item => {
    if (!item || typeof item.file !== 'string' || item.kind === 'recording' || !/\.(png|jpe?g)$/i.test(item.file)) return [];
    return [item.file];
  });
  return { result, files, ...(typeof data.directory === 'string' ? { directory: data.directory } : {}),
    ...(data.device === undefined ? {} : { device: data.device }) };
}
