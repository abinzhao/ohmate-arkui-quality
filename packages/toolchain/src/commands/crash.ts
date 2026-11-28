import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { ProcessRunner, ProcessResult } from '../process/runner.js';

export interface CrashCaptureOptions {
  device: string;
  bundleName: string;
  outputDir: string;
  maxFaultLogs?: number;
  includeHilog?: boolean;
  /** Look-back start, in seconds before capture time. Defaults to ten minutes. */
  fromSeconds?: number;
  /** Look-back end, in seconds before capture time. Zero means "now". */
  toSeconds?: number;
  signal: AbortSignal;
}
export interface CapturedFile { name: string; path: string; bytes: number; sha256: string; header: string; truncated?: boolean }
export interface HilogCapture extends CapturedFile {
  lines: number;
  bundleLines: number;
  windowSeconds: number;
  pids: number[];
  fromEpochMs: number;
  toEpochMs: number;
}
export interface CrashCaptureManifest {
  schemaVersion: 'quallens.crash-capture/1.0';
  capturedAt: string;
  device: string;
  bundleName: string;
  outputDir: string;
  faultlogs: CapturedFile[];
  hilog?: HilogCapture;
  bundleDump?: CapturedFile;
  deviceFields: Record<string, string>;
  missing: string[];
}
const serial = /^[\w.][\w.:-]{0,127}$/;
const bundle = /^[A-Za-z][\w]*(?:\.[A-Za-z][\w]*){1,15}$/;
export const DEFAULT_CRASH_HILOG_FROM_SECONDS = 600;
const MAX_HILOG_LINES = 5000;
const MAX_HILOG_PIDS = 5;
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const faultlogName = /^(?:jscrash|cppcrash|appfreeze|freeze|.*fd_leak).*\.log$/i;

export function crashListArguments(device: string): string[] {
  if (!serial.test(device)) throw Error('CRASH_DEVICE');
  return ['-t', device, 'shell', 'ls', '-lt', '/data/log/faultlog/faultlogger'];
}
export function crashFaultlogListArguments(device: string, max: number): string[] {
  if (!serial.test(device) || !Number.isInteger(max) || max < 1 || max > 8) throw Error('CRASH_DEVICE');
  return ['-t', device, 'shell', 'hidumper', '-s', 'HiviewFaultLogger', '-e', '--list', '-n', String(max)];
}
export function crashFaultlogPrintArguments(device: string, recordId: string): string[] {
  if (!serial.test(device) || !/^\d{10,32}$/.test(recordId)) throw Error('CRASH_FAULTLOG');
  return ['-t', device, 'shell', 'hidumper', '-e', '--print', recordId];
}
export function crashReceiveArguments(device: string, name: string, local: string): string[] {
  if (!serial.test(device) || !faultlogName.test(name) || name.includes('/') || name.includes('\\') || name.includes('..'))
    throw Error('CRASH_FAULTLOG');
  return ['-t', device, 'file', 'recv', `/data/log/faultlog/faultlogger/${name}`, local];
}
export function crashPidArguments(device: string, bundleName: string): string[] {
  if (!serial.test(device) || !bundle.test(bundleName)) throw Error('CRASH_DEVICE');
  return ['-t', device, 'shell', 'pidof', bundleName];
}
export function crashEpochArguments(device: string): string[] {
  if (!serial.test(device)) throw Error('CRASH_DEVICE');
  return ['-t', device, 'shell', 'date', '+%s'];
}
export function crashHilogArguments(device: string, pids: number[]): string[] {
  if (!serial.test(device) || !pids.length || pids.length > MAX_HILOG_PIDS ||
    pids.some(pid => !Number.isSafeInteger(pid) || pid < 1 || pid > 2147483647)) throw Error('CRASH_HILOG_PID');
  return ['-t', device, 'shell', 'hilog', '-z', String(MAX_HILOG_LINES), '-P', pids.join(','),
    '-v', 'epoch', '-v', 'msec'];
}
export function crashParamArguments(device: string, key: string): string[] {
  if (!serial.test(device) || !/^const\.[a-z0-9_.]+$/.test(key)) throw Error('CRASH_PARAM');
  return ['-t', device, 'shell', 'param', 'get', key];
}
export function crashBundleArguments(device: string, bundleName: string): string[] {
  if (!serial.test(device) || !bundle.test(bundleName)) throw Error('CRASH_BUNDLE');
  return ['-t', device, 'shell', 'bm', 'dump', '-n', bundleName];
}
function matchesProcess(value: string, bundleName: string): boolean {
  return value === bundleName || value.startsWith(`${bundleName}:`) && /^[\w.:]+$/.test(value.slice(bundleName.length + 1));
}

export function parseFaultlogNames(text: string, bundleName: string, max: number): string[] {
  if (!bundle.test(bundleName)) throw Error('CRASH_BUNDLE');
  const names = text.split(/\r?\n/).map(line => line.trim().split(/\s+/).pop() ?? '')
    .filter(name => faultlogName.test(name) && !name.includes('/') && !name.includes('\\') && !name.includes('..'));
  return [...new Set(names)].flatMap(name => {
    const match = /^(?:jscrash|cppcrash|appfreeze|freeze|fd_leak)-([\w.:]+)-\d+(?:-(\d{14,17}))?\.log$/i.exec(name);
    if (!match || !matchesProcess(match[1]!, bundleName)) return [];
    const timestamp = match[2] ?? /-(\d{14,17})\.log$/i.exec(name)?.[1];
    return [{ name, time: timestamp?.padEnd(17, '0') ?? '' }];
  }).sort((a, b) => b.time.localeCompare(a.time)).slice(0, Math.max(1, Math.min(8, max))).map(entry => entry.name);
}
export interface HidumperFaultlogRecord { recordId: string; processName: string; reason: string; timestamp: string }
/** Parse the `HiviewFaultLogger --list` table; only exact bundle/process rows are returned. */
export function parseHidumperFaultlogs(text: string, bundleName: string, max: number): HidumperFaultlogRecord[] {
  if (!bundle.test(bundleName) || !Number.isInteger(max) || max < 1 || max > 8) throw Error('CRASH_BUNDLE');
  const records: HidumperFaultlogRecord[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 6 || !/^\d{4}-\d{2}-\d{2}$/.test(parts[0]!) || !/^\d{2}:\d{2}:\d{2}$/.test(parts[1]!) ||
      !/^\d{10,32}$/.test(parts[4]!)) continue;
    const processName = parts[5]!;
    if (!matchesProcess(processName, bundleName)) continue;
    if (seen.has(parts[4]!)) continue;
    seen.add(parts[4]!);
    records.push({ timestamp: `${parts[0]} ${parts[1]}`, reason: parts[3]!, recordId: parts[4]!, processName });
  }
  return records.sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, max);
}
export function parseHidumperFaultlogName(text: string): string | undefined {
  const match = /\/data\/log\/faultlog\/faultlogger\/([^/\s]+\.log)/.exec(text);
  return match && faultlogName.test(match[1]!) ? match[1] : undefined;
}
/** Drop hidumper's ability header so the saved file remains a normal faultlog. */
export function hidumperFaultlogBody(text: string): string {
  const start = text.indexOf('Generated by HiviewDFX');
  return (start >= 0 ? text.slice(start) : text).trimStart();
}
/** Parse `pidof <bundle>` output; reject mixed/error text instead of guessing. */
export function parseBundlePids(text: string): number[] {
  const values = text.trim().split(/\s+/).filter(Boolean);
  if (!values.length || values.length > 16) return [];
  const pids = values.map(value => /^\d{1,10}$/.test(value) ? Number(value) : NaN);
  if (pids.some(pid => !Number.isSafeInteger(pid) || pid < 1 || pid > 2147483647)) return [];
  return [...new Set(pids)].slice(0, MAX_HILOG_PIDS);
}
function faultlogIdentityHeader(text: string): string[] {
  const lines = header(text).split(/\r?\n/);
  // `Reason` may precede PID or process metadata in some faultlog formats.
  const stack = lines.findIndex(line => /^\s*(?:Stacktrace|HybridStack|Fault thread info|Other thread info|Registers|Error message)\s*[:：]/i.test(line));
  return stack < 0 ? lines : lines.slice(0, stack);
}
function belongsToBundle(lines: string[], bundleName: string): boolean {
  const values = (labels: RegExp) => lines.flatMap(line => {
    const match = /^\s*([A-Za-z _]+)\s*[:：]\s*(\S+)\s*$/.exec(line);
    return match && labels.test(match[1]!.replace(/[ _]/g, '')) ? [match[2]!] : [];
  });
  const bundles = values(/^(?:bundle|package)name$/i);
  const processes = values(/^processname$/i);
  const identities = [...bundles, ...processes];
  return identities.length
    ? bundles.every(value => value === bundleName) && processes.every(value => matchesProcess(value, bundleName))
    : values(/^modulename$/i).some(value => matchesProcess(value, bundleName));
}

/** Recover a PID only from the header of a faultlog owned by the target app. */
export function parseFaultlogPid(text: string, bundleName: string): number | undefined {
  const lines = faultlogIdentityHeader(text);
  if (!belongsToBundle(lines, bundleName)) return undefined;
  const match = /^\s*Pid\s*[:：]\s*(\d{1,10})\s*$/im.exec(lines.join('\n'));
  if (!match) return undefined;
  const pid = Number(match[1]);
  return Number.isSafeInteger(pid) && pid >= 1 && pid <= 2147483647 ? pid : undefined;
}

export interface HilogWindowOptions {
  bundleName: string;
  pids: number[];
  fromSeconds: number;
  toSeconds: number;
  nowMs: number;
}
export interface HilogWindowResult {
  text: string;
  lines: number;
  bundleLines: number;
  windowSeconds: number;
  fromEpochMs: number;
  toEpochMs: number;
}

/** Keep only timestamped lines from the selected app PIDs inside the requested look-back window. */
export function filterHilogWindow(text: string, options: HilogWindowOptions): HilogWindowResult {
  const { bundleName, pids, fromSeconds, toSeconds, nowMs } = options;
  if (!bundle.test(bundleName) || !pids.length || pids.length > MAX_HILOG_PIDS ||
    !Number.isInteger(fromSeconds) || fromSeconds < 1 || fromSeconds > 86400 ||
    !Number.isInteger(toSeconds) || toSeconds < 0 || toSeconds >= fromSeconds ||
    !Number.isFinite(nowMs) || nowMs < 0) throw Error('CRASH_HILOG_WINDOW');
  const fromEpochMs = nowMs - fromSeconds * 1000;
  const toEpochMs = nowMs - toSeconds * 1000;
  const wanted = new Set(pids);
  const kept: string[] = [];
  let bundleLines = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\r$/, '');
    const match = /^(\d{10})(?:\.(\d{1,9}))?\s+(\d{1,10})\s+/.exec(line);
    if (!match) continue;
    const pid = Number(match[3]);
    if (!wanted.has(pid)) continue;
    const fraction = (match[2] ?? '').padEnd(3, '0').slice(0, 3);
    const timestamp = Number(match[1]) * 1000 + Number(fraction || '0');
    if (timestamp < fromEpochMs || timestamp > toEpochMs) continue;
    kept.push(line);
    if (line.toLowerCase().includes(bundleName.toLowerCase())) bundleLines += 1;
  }
  return {
    text: kept.length ? `${kept.join('\n')}\n` : '',
    lines: kept.length,
    bundleLines,
    windowSeconds: fromSeconds - toSeconds,
    fromEpochMs,
    toEpochMs,
  };
}
function header(text: string): string {
  return text.split(/\r?\n/).slice(0, 80).join('\n').slice(0, 8192);
}
async function receiveFile(runner: ProcessRunner, hdc: string, args: string[], target: string,
  signal: AbortSignal): Promise<Buffer | undefined> {
  const result = await runner.run({ executable: hdc, args, cwd: path.dirname(target),
    timeoutMs: 120000, outputLimit: 2 * 1024 * 1024 }, signal);
  if (result.status !== 'completed') return undefined;
  const exists = await fs.stat(target).then(stat => stat.isFile(), () => false);
  if (!exists) return undefined;
  return fs.readFile(target);
}
async function captureFile(runner: ProcessRunner, hdc: string, args: string[], target: string,
  signal: AbortSignal, timeoutMs = 60000, outputLimit = 256 * 1024): Promise<CapturedFile | undefined> {
  const result: ProcessResult = await runner.run({ executable: hdc, args, cwd: path.dirname(target),
    timeoutMs, outputLimit }, signal);
  if (result.status !== 'completed') return undefined;
  if (result.stdout) await fs.writeFile(target, result.stdout);
  else {
    const exists = await fs.stat(target).then(stat => stat.isFile(), () => false);
    if (!exists) return undefined;
  }
  const data = await fs.readFile(target);
  return { name: path.basename(target), path: target, bytes: data.length, sha256: hash(data),
    header: header(data.toString('utf8')), ...(result.truncated ? { truncated: true } : {}) };
}
export async function captureCrash(runner: ProcessRunner, hdc: string, options: CrashCaptureOptions): Promise<CrashCaptureManifest> {
  if (!serial.test(options.device) || !bundle.test(options.bundleName)) throw Error('CRASH_INPUT');
  const fromSeconds = options.fromSeconds ?? DEFAULT_CRASH_HILOG_FROM_SECONDS;
  const toSeconds = options.toSeconds ?? 0;
  if (!Number.isInteger(fromSeconds) || fromSeconds < 1 || fromSeconds > 86400 ||
    !Number.isInteger(toSeconds) || toSeconds < 0 || toSeconds >= fromSeconds) throw Error('CRASH_HILOG_WINDOW');
  const outputDir = path.resolve(options.outputDir);
  await fs.mkdir(outputDir, { recursive: true });
  const missing: string[] = [];
  const maxFaultLogs = options.maxFaultLogs ?? 4;
  const list = await runner.run({ executable: hdc, args: crashListArguments(options.device), cwd: outputDir,
    timeoutMs: 30000, outputLimit: 256 * 1024 }, options.signal);
  const names = list.status === 'completed' && !list.truncated
    ? parseFaultlogNames(list.stdout, options.bundleName, 8) : [];
  const faultlogs: CapturedFile[] = [];
  const faultlogPids = new Set<number>();
  for (const name of names) {
    if (faultlogs.length >= maxFaultLogs) break;
    const target = path.join(outputDir, name);
    // Do not publish an unverified receive under the faultlog's final name.
    const staging = await fs.mkdtemp(path.join(outputDir, '.faultlog-'));
    try {
      const staged = path.join(staging, name);
      const data = await receiveFile(runner, hdc, crashReceiveArguments(options.device, name, staged), staged, options.signal);
      if (!data) { missing.push(`faultlog 读取失败或截断: ${name}`); continue; }
      const text = header(data.subarray(0, 32768).toString('utf8'));
      if (!belongsToBundle(faultlogIdentityHeader(text), options.bundleName)) {
        missing.push(`faultlog 未确认属于 ${options.bundleName}: ${name}`);
        continue;
      }
      await fs.rename(staged, target);
      faultlogs.push({ name, path: target, bytes: data.length, sha256: hash(data), header: text });
      const pid = parseFaultlogPid(text, options.bundleName);
      if (pid) faultlogPids.add(pid);
    } finally {
      await fs.rm(staging, { recursive: true, force: true });
    }
  }
  // Production devices deny `ls` on the faultlogger directory to the shell user.
  // HiviewFaultLogger exposes the same records through hidumper; use it when the
  // direct list/recv path produced nothing, and keep the old path for emulators.
  if (!faultlogs.length) {
    const hidumperList = await runner.run({ executable: hdc,
      args: crashFaultlogListArguments(options.device, 8), cwd: outputDir,
      timeoutMs: 30000, outputLimit: 256 * 1024 }, options.signal);
    if (hidumperList.status === 'completed' && !hidumperList.truncated) {
      for (const record of parseHidumperFaultlogs(hidumperList.stdout, options.bundleName, 8)) {
        if (faultlogs.length >= maxFaultLogs) break;
        const printed = await runner.run({ executable: hdc,
          args: crashFaultlogPrintArguments(options.device, record.recordId), cwd: outputDir,
          timeoutMs: 30000, outputLimit: 2 * 1024 * 1024 }, options.signal);
        if (printed.status !== 'completed' || printed.truncated) { missing.push(`faultlog 读取失败或截断: ${record.recordId}`); continue; }
        const text = hidumperFaultlogBody(printed.stdout);
        if (!belongsToBundle(faultlogIdentityHeader(text), options.bundleName)) {
          missing.push(`faultlog 未确认属于 ${options.bundleName}: ${record.recordId}`);
          continue;
        }
        const name = parseHidumperFaultlogName(printed.stdout) ?? `${record.recordId}.log`;
        if (name.includes('/') || name.includes('\\') || name.includes('..')) {
          missing.push(`faultlog 文件名无效: ${name}`);
          continue;
        }
        const target = path.join(outputDir, name);
        const data = Buffer.from(text);
        await fs.writeFile(target, data);
        faultlogs.push({ name, path: target, bytes: data.length, sha256: hash(data), header: header(text) });
        const pid = parseFaultlogPid(text, options.bundleName);
        if (pid) faultlogPids.add(pid);
      }
    } else if (list.status !== 'completed' || list.truncated) {
      throw Error('CRASH_FAULTLOG_LIST');
    }
  }
  if (!faultlogs.length) missing.push('未找到与 bundle 匹配的 faultlog');
  let hilog: HilogCapture | undefined;
  if (options.includeHilog !== false) {
    const pids = new Set<number>(faultlogPids);
    const pidResult = await runner.run({ executable: hdc, args: crashPidArguments(options.device, options.bundleName),
      cwd: outputDir, timeoutMs: 10000, outputLimit: 8192 }, options.signal);
    if (pidResult.status === 'completed' && !pidResult.truncated) {
      for (const pid of parseBundlePids(pidResult.stdout)) pids.add(pid);
    }
    if (!pids.size) {
      missing.push('未能确定应用 PID，hilog 未采集；无法保证仅含本应用');
    } else {
      const selected = [...pids].slice(0, MAX_HILOG_PIDS);
      if (pids.size > selected.length) missing.push(`应用 PID 超过 ${MAX_HILOG_PIDS} 个；hilog 仅过滤前 ${MAX_HILOG_PIDS} 个`);
      const nowResult = await runner.run({ executable: hdc, args: crashEpochArguments(options.device),
        cwd: outputDir, timeoutMs: 10000, outputLimit: 8192 }, options.signal);
      const deviceNow = nowResult.status === 'completed' && !nowResult.truncated
        ? Number(nowResult.stdout.trim()) * 1000 : Number.NaN;
      const nowMs = Number.isFinite(deviceNow) && deviceNow > 0 ? deviceNow : Date.now();
      if (!Number.isFinite(deviceNow) || deviceNow <= 0) missing.push('设备时间不可读；hilog 时间窗按本机时间计算');
      const raw = await runner.run({ executable: hdc, args: crashHilogArguments(options.device, selected),
        cwd: outputDir, timeoutMs: 30000, outputLimit: 1024 * 1024 }, options.signal);
      if (raw.status !== 'completed') {
        missing.push('hilog 采集失败');
      } else {
        const filtered = filterHilogWindow(raw.stdout, {
          bundleName: options.bundleName, pids: selected, fromSeconds, toSeconds, nowMs,
        });
        const target = path.join(outputDir, 'hilog.txt');
        await fs.writeFile(target, filtered.text);
        const data = await fs.readFile(target);
        hilog = {
          name: path.basename(target), path: target, bytes: data.length, sha256: hash(data),
          header: header(filtered.text), lines: filtered.lines, bundleLines: filtered.bundleLines,
          windowSeconds: filtered.windowSeconds, pids: selected,
          fromEpochMs: filtered.fromEpochMs, toEpochMs: filtered.toEpochMs,
          ...(raw.truncated ? { truncated: true } : {}),
        };
        if (raw.truncated) missing.push('hilog 达到 1MiB 输出上限；时间窗可能不完整');
        if (!filtered.lines) missing.push('hilog 时间窗内没有本应用日志');
      }
    }
  }
  const deviceFields: Record<string, string> = {};
  for (const key of ['const.product.model', 'const.ohos.apiversion', 'const.product.software.version']) {
    const result = await runner.run({ executable: hdc, args: crashParamArguments(options.device, key), cwd: outputDir,
      timeoutMs: 10000, outputLimit: 8192 }, options.signal);
    if (result.status === 'completed' && !result.truncated) deviceFields[key] = result.stdout.trim().slice(0, 1024);
    else missing.push(`设备字段不可读: ${key}`);
  }
  const bundleDump = await captureFile(runner, hdc, crashBundleArguments(options.device, options.bundleName),
    path.join(outputDir, 'bundle.txt'), options.signal, 30000, 128 * 1024);
  if (!bundleDump) missing.push('bundle dump 采集失败或达到输出上限');
  const manifest: CrashCaptureManifest = { schemaVersion: 'quallens.crash-capture/1.0', capturedAt: new Date().toISOString(),
    device: options.device, bundleName: options.bundleName, outputDir, faultlogs,
    ...(hilog ? { hilog } : {}), ...(bundleDump ? { bundleDump } : {}), deviceFields, missing };
  await fs.writeFile(path.join(outputDir, 'capture.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}
