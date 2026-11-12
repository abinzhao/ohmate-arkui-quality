import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import type { ProcessRunner, ProcessResult } from '../process/runner.js';

export interface CrashCaptureOptions {
  device: string;
  bundleName: string;
  outputDir: string;
  maxFaultLogs?: number;
  includeHilog?: boolean;
  signal: AbortSignal;
}
export interface CapturedFile { name: string; path: string; bytes: number; sha256: string; header: string; truncated?: boolean }
export interface CrashCaptureManifest {
  schemaVersion: 'quallens.crash-capture/1.0';
  capturedAt: string;
  device: string;
  bundleName: string;
  outputDir: string;
  faultlogs: CapturedFile[];
  hilog?: CapturedFile;
  bundleDump?: CapturedFile;
  deviceFields: Record<string, string>;
  missing: string[];
}
const serial = /^[\w.][\w.:-]{0,127}$/;
const bundle = /^[A-Za-z][\w]*(?:\.[A-Za-z][\w]*){1,15}$/;
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const faultlogName = /^(?:jscrash|cppcrash|appfreeze|freeze|.*fd_leak).*\.log$/i;

export function crashListArguments(device: string): string[] {
  if (!serial.test(device)) throw Error('CRASH_DEVICE');
  return ['-t', device, 'shell', 'ls', '-lt', '/data/log/faultlog/faultlogger'];
}
export function crashReceiveArguments(device: string, name: string, local: string): string[] {
  if (!serial.test(device) || !faultlogName.test(name) || name.includes('/') || name.includes('\\') || name.includes('..'))
    throw Error('CRASH_FAULTLOG');
  return ['-t', device, 'file', 'recv', `/data/log/faultlog/faultlogger/${name}`, local];
}
export function crashHilogArguments(device: string): string[] {
  if (!serial.test(device)) throw Error('CRASH_DEVICE');
  return ['-t', device, 'shell', 'hilog', '-x'];
}
export function crashParamArguments(device: string, key: string): string[] {
  if (!serial.test(device) || !/^const\.[a-z0-9_.]+$/.test(key)) throw Error('CRASH_PARAM');
  return ['-t', device, 'shell', 'param', 'get', key];
}
export function crashBundleArguments(device: string, bundleName: string): string[] {
  if (!serial.test(device) || !bundle.test(bundleName)) throw Error('CRASH_BUNDLE');
  return ['-t', device, 'shell', 'bm', 'dump', '-n', bundleName];
}
export function parseFaultlogNames(text: string, bundleName: string, max: number): string[] {
  if (!bundle.test(bundleName)) throw Error('CRASH_BUNDLE');
  const names = text.split(/\r?\n/).map(line => line.trim().split(/\s+/).pop() ?? '')
    .filter(name => faultlogName.test(name) && !name.includes('/') && !name.includes('..'));
  const matching = names.filter(name => name.toLowerCase().includes(bundleName.toLowerCase()));
  return [...new Set((matching.length ? matching : names))].slice(0, Math.max(1, Math.min(8, max)));
}
function header(text: string): string {
  return text.split(/\r?\n/).slice(0, 80).join('\n').slice(0, 8192);
}
async function receiveFile(runner: ProcessRunner, hdc: string, args: string[], target: string,
  signal: AbortSignal): Promise<CapturedFile | undefined> {
  const result = await runner.run({ executable: hdc, args, cwd: path.dirname(target),
    timeoutMs: 120000, outputLimit: 2 * 1024 * 1024 }, signal);
  if (result.status !== 'completed') return undefined;
  const exists = await fs.stat(target).then(stat => stat.isFile(), () => false);
  if (!exists) return undefined;
  const data = await fs.readFile(target);
  return { name: path.basename(target), path: target, bytes: data.length, sha256: hash(data),
    header: header(data.toString('utf8')) };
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
  const outputDir = path.resolve(options.outputDir);
  await fs.mkdir(outputDir, { recursive: true });
  const missing: string[] = [];
  const list = await runner.run({ executable: hdc, args: crashListArguments(options.device), cwd: outputDir,
    timeoutMs: 30000, outputLimit: 256 * 1024 }, options.signal);
  if (list.status !== 'completed' || list.truncated) throw Error('CRASH_FAULTLOG_LIST');
  const names = parseFaultlogNames(list.stdout, options.bundleName, options.maxFaultLogs ?? 4);
  if (!names.length) missing.push('未找到与 bundle 匹配的 faultlog');
  const faultlogs: CapturedFile[] = [];
  for (const name of names) {
    const target = path.join(outputDir, name);
    const file = await receiveFile(runner, hdc, crashReceiveArguments(options.device, name, target), target, options.signal);
    if (!file) { missing.push(`faultlog 读取失败或截断: ${name}`); continue; }
    const text = await fs.readFile(target, 'utf8');
    if (!text.toLowerCase().includes(options.bundleName.toLowerCase()) && !/PACKAGE_NAME|PROCESS_NAME|processName/i.test(text)) {
      missing.push(`faultlog 未确认属于 ${options.bundleName}: ${name}`);
      continue;
    }
    faultlogs.push(file);
  }
  let hilog: CapturedFile | undefined;
  if (options.includeHilog !== false) {
    hilog = await captureFile(runner, hdc, crashHilogArguments(options.device), path.join(outputDir, 'hilog.txt'),
      options.signal, 30000, 256 * 1024);
    if (!hilog) missing.push('hilog 采集失败');
    else if (hilog.truncated) missing.push('hilog 已截断为 256KiB');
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
