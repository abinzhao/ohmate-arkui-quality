import type { ToolResult } from '@quallens/contracts';
import type { Command } from './arguments.js';
import type { CliHost } from './host.js';
import type { CliIO } from './io.js';

export type CaptureTheme = 'current' | 'light' | 'dark' | 'both';
export type CaptureResetState = 'none' | 'stop' | 'clear-data';

/** Options shared by `device capture` and `assets poster --capture`. */
export interface CaptureCliOptions {
  device?: string;
  display?: string;
  labels: string[];
  launch: boolean;
  reinstall: boolean;
  theme: CaptureTheme;
  stabilize: boolean;
  resetState: CaptureResetState;
}

const THEMES: CaptureTheme[] = ['current', 'light', 'dark', 'both'];
const RESET_STATES: CaptureResetState[] = ['none', 'stop', 'clear-data'];

/** Parse and validate capture flags without letting them reach an external command. */
export function captureOptions(command: Command): CaptureCliOptions {
  const o = command.options;
  if (o.launch === true && o['no-launch'] === true)
    throw Error('CLI_ARGUMENT: --launch 与 --no-launch 不能同时使用');
  if (o.stabilize === true && o['no-stabilize'] === true)
    throw Error('CLI_ARGUMENT: --stabilize 与 --no-stabilize 不能同时使用');
  const raw = o.device === undefined ? '' : String(o.device).trim();
  if (raw && (raw.length > 128 || /[\u0000-\u001f]/.test(raw)))
    throw Error('CLI_ARGUMENT: --device 必须是 1–128 字符且不含控制字符');
  const display = o.display === undefined ? undefined : String(o.display).trim();
  if (display !== undefined && !/^\d{1,6}$/.test(display))
    throw Error('CLI_ARGUMENT: --display 必须是数字显示器 ID');
  const labels = o.labels === undefined ? [] :
    String(o.labels).split(/[,，]/).map(item => item.trim()).filter(Boolean);
  if (labels.length > 8) throw Error('CLI_ARGUMENT: --labels 最多 8 项');
  if (labels.some(label => label.length > 64))
    throw Error('CLI_ARGUMENT: 单个 --labels 项不能超过 64 字符');
  const theme = (o.theme === undefined ? 'current' : String(o.theme)) as CaptureTheme;
  if (!THEMES.includes(theme))
    throw Error('CLI_ARGUMENT: --theme 仅支持 current/light/dark/both');
  const resetState = (o['reset-state'] === undefined ? 'none' : String(o['reset-state'])) as CaptureResetState;
  if (!RESET_STATES.includes(resetState))
    throw Error('CLI_ARGUMENT: --reset-state 仅支持 none/stop/clear-data');
  return { ...(raw ? { device: raw } : {}), ...(display ? { display } : {}), labels,
    launch: o['no-launch'] !== true, reinstall: o.reinstall === true,
    theme, stabilize: o['no-stabilize'] !== true, resetState };
}

/** One captured image and the theme it was captured in. */
export interface CaptureShot { file: string; theme?: 'light' | 'dark' }

/** The files a capture returned, already filtered to the images a poster can use. */
export interface CaptureResult {
  result: ToolResult;
  files: string[];
  shots: CaptureShot[];
  directory?: string;
  device?: unknown;
  themes: string[];
  deviceNotes: string[];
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
    ...(options.display ? { display: options.display } : {}),
    ...(options.labels.length ? { labels: options.labels } : {}),
    launch: options.launch,
    ...(options.reinstall ? { reinstall: true } : {}),
    ...(options.theme !== 'current' ? { theme: options.theme } : {}),
    ...(options.stabilize ? {} : { stabilize: false }),
    ...(options.resetState !== 'none' ? { resetState: options.resetState } : {}),
  }, io.signal);
  const data = result.data && typeof result.data === 'object'
    ? result.data as { files?: { file?: unknown; kind?: unknown; theme?: unknown }[]; directory?: unknown;
      device?: unknown; themes?: unknown; deviceNotes?: unknown }
    : {};
  const shots = (Array.isArray(data.files) ? data.files : []).flatMap(item => {
    if (!item || typeof item.file !== 'string' || item.kind === 'recording' || !/\.(png|jpe?g)$/i.test(item.file)) return [];
    const theme = item.theme === 'light' ? 'light' as const : item.theme === 'dark' ? 'dark' as const : undefined;
    return [{ file: item.file, ...(theme ? { theme } : {}) }];
  });
  const themes = Array.isArray(data.themes) ? data.themes.filter((item): item is string => typeof item === 'string') : [];
  const deviceNotes = Array.isArray(data.deviceNotes)
    ? data.deviceNotes.filter((item): item is string => typeof item === 'string') : [];
  return { result, files: shots.map(shot => shot.file), shots,
    ...(typeof data.directory === 'string' ? { directory: data.directory } : {}),
    ...(data.device === undefined ? {} : { device: data.device }), themes, deviceNotes };
}

export interface CaptureFailure {
  status: 'requiresApproval' | 'failed' | 'incomplete';
  code: string;
  missing: string[];
}

/**
 * 统一抓图失败的可见原因与恢复建议。调用方保留设备返回的原始缺口，
 * 并明确给出可执行的替代入口（已有截图）或修正方向，不静默生成空系列。
 */
export function captureFailure(result: ToolResult, options: { files?: number; replacement: string }): CaptureFailure | undefined {
  if (result.status === 'requiresApproval')
    return { status: 'requiresApproval', code: 'REQUIRES_APPROVAL',
      missing: [`抓图需要真实 TTY 批准；在终端重试，或使用 ${options.replacement} 提供已有截图`, ...result.missing] };
  if (result.status === 'failed')
    return { status: 'failed', code: result.error?.code ?? 'DEVICE_CAPTURE_FAILED',
      missing: [...(result.missing.length ? result.missing : ['设备抓图失败；确认模拟器已启动或真机已连接']),
        `确认设备连接后重试抓图，或使用 ${options.replacement} 提供已有截图`] };
  if ((options.files ?? 0) === 0)
    return { status: 'incomplete', code: 'DEVICE_CAPTURE_EMPTY',
      missing: ['没有抓到截图；确认模拟器已启动或真机已连接，并用 --labels 指定页面入口',
        `或使用 ${options.replacement} 提供已有截图`] };
  if (result.missing.some(text => /应用启动后崩溃|应用启动未完成|空白屏/.test(text)))
    return { status: 'incomplete', code: 'DEVICE_CAPTURE_BLOCKED',
      missing: ['抓图未通过启动检查；请先在设备上处理隐私/权限弹窗或修复启动问题，再用 --no-launch 重试', ...result.missing] };
  return undefined;
}
