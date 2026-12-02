import path from 'node:path';
import fs from 'node:fs/promises';
import { nativeFaultStackLines } from '@quallens/contracts';
import type { ProcessResult } from '../process/runner.js';
import type { ToolchainResolver, ToolchainSnapshot } from '../discovery/resolver.js';

export interface CrashFrame { raw: string; file?: string; line?: number; column?: number }
export interface CrashThread { role: string; tid?: number; name?: string; frames: CrashFrame[] }
export interface CrashBinder { caller?: string; callee?: string; interface?: string; transaction?: string;
  frames: CrashFrame[]; raw: string }
export interface CrashLogReport {
  schemaVersion: string; logType: string; subtype?: string;
  identify: Record<string, unknown>; basicInfo: Record<string, unknown>;
  threads: CrashThread[]; hotspots: Array<Record<string, unknown>>;
  binders?: CrashBinder[];
  summary?: Record<string, unknown>; topProjectFrame?: CrashFrame;
}
export interface CrashLogResult { result: ProcessResult; report?: CrashLogReport; error?: string }

const LOG_TYPE = /^[a-z][a-z0-9_]{1,40}$/;
const FRAME_FILE = /((?:[A-Za-z]:)?[^\s()"'<>|]+?\.(?:ets|ts|tsx|jsx|js|mjs|cjs|cpp|cc|cxx|c|hpp|hh|h|so))(?::(\d+))?(?::(\d+))?/g;

/** 帧文本只用于定位；工程外的系统路径不进入 file，避免把 /system 下的 .so 当作可跳转位置。 */
export function frameLocation(raw: string, root: string): { file?: string; line?: number; column?: number } {
  if (typeof raw !== 'string' || !raw || raw.length > 4096) return {};
  let match: RegExpExecArray | undefined;
  for (const item of raw.matchAll(FRAME_FILE)) match = item as RegExpExecArray;
  if (!match) return {};
  const candidate = match[1]!.replaceAll('\\', '/');
  const line = match[2] ? Number(match[2]) : undefined;
  const column = match[3] ? Number(match[3]) : undefined;
  const relative = (path.isAbsolute(candidate) ? path.relative(root, candidate) : candidate)
    .replaceAll('\\', '/').replace(/^\.\//, '');
  const inside = Boolean(relative) && !relative.startsWith('../') && !path.isAbsolute(relative) && relative.length <= 1024;
  return { ...(inside ? { file: relative } : {}), ...(line ? { line } : {}), ...(column ? { column } : {}) };
}
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function framesOf(value: unknown, root: string): CrashFrame[] {
  if (!Array.isArray(value)) return [];
  return value.filter(item => typeof item === 'string').slice(0, 200)
    .map(raw => ({ raw: (raw as string).slice(0, 2048), ...frameLocation(raw as string, root) }));
}
/** Binder 链在不同故障类型下字段不同；只保留可核对的字符串行和工程内位置。 */
function bindersOf(value: unknown, root: string): CrashBinder[] {
  if (!Array.isArray(value)) return [];
  const binders: CrashBinder[] = [];
  for (const item of value.slice(0, 16)) {
    const recordValue = record(item);
    if (!Object.keys(recordValue).length) continue;
    const lines: string[] = [];
    for (const key of ['chain', 'stack', 'frames', 'callChain', 'ipcChain']) {
      const nested = recordValue[key];
      if (Array.isArray(nested)) for (const line of nested) if (typeof line === 'string') lines.push(line);
    }
    for (const key of ['caller', 'callee', 'peer', 'from', 'to', 'service', 'interface', 'transaction', 'code']) {
      const text = recordValue[key];
      if (typeof text === 'string' && text.trim()) lines.push(`${key}: ${text}`);
      else if (typeof text === 'number') lines.push(`${key}: ${text}`);
    }
    const frames = lines.slice(0, 64).map(line => ({ raw: line.slice(0, 2048), ...frameLocation(line, root) }));
    const raw = JSON.stringify(recordValue).slice(0, 2048);
    binders.push({ frames, raw,
      ...(typeof recordValue.caller === 'string' ? { caller: recordValue.caller.slice(0, 200) } : {}),
      ...(typeof recordValue.callee === 'string' ? { callee: recordValue.callee.slice(0, 200) } : {}),
      ...(typeof recordValue.interface === 'string' ? { interface: recordValue.interface.slice(0, 200) } : {}),
      ...(typeof recordValue.transaction === 'string' ? { transaction: recordValue.transaction.slice(0, 200) } : {}) });
  }
  return binders;
}
/** DevEco CLI can report a JS crash with no `frames`; recover the textual stack it already printed. */
function rawStackFrames(text: string, root: string): CrashFrame[] {
  const frames: CrashFrame[] = [];
  let inStack = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(?:Stacktrace|HybridStack|Fault thread info)\s*[:：]/i.test(line)) { inStack = true; continue; }
    if (!inStack) continue;
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (!/^(?:#\d+\s|at\s)/i.test(trimmed)) { if (frames.length) break; continue; }
    frames.push({ raw: trimmed.slice(0, 2048), ...frameLocation(trimmed, root) });
    if (frames.length >= 200) break;
  }
  return frames;
}
/** 解析 `devecocli log --crash|--stack --format json`；只保留定位所需字段，原始文本不落模型。 */
export function parseCrashLogReport(text: string, root: string, rawText?: string): CrashLogReport {
  let value: Record<string, unknown>;
  try { value = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>; } catch { throw Error('CRASH_LOG_JSON'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('CRASH_LOG_JSON');
  const logType = typeof value.logType === 'string' ? value.logType : '';
  if (!LOG_TYPE.test(logType)) throw Error('CRASH_LOG_JSON');
  const key = record(value['key-report']);
  const threads: CrashThread[] = Array.isArray(key.threads) ? key.threads.map(item => {
    const thread = record(item), role = typeof thread.role === 'string' ? thread.role.slice(0, 40) : 'unknown';
    return { role, ...(typeof thread.tid === 'number' ? { tid: thread.tid } : {}),
      ...(typeof thread.name === 'string' ? { name: thread.name.slice(0, 200) } : {}), frames: framesOf(thread.frames, root) };
  }).slice(0, 32) : [];
  const hotspots = Array.isArray(value.hotspots) ? value.hotspots.map(record).slice(0, 40) : [];
  const native = /^(?:cpp|native)_?crash$/.test(logType);
  const fault = threads.find(thread => thread.role === 'fault');
  if (rawText && (native ? !fault?.frames.length : !threads.some(thread => thread.frames.length))) {
    const fallback = native
      ? framesOf(nativeFaultStackLines(rawText.split(/\r?\n/), /^\s*Reason\s*[:：]\s*GWP-ASAN\s*$/im.test(rawText)), root)
      : rawStackFrames(rawText, root);
    if (fallback.length) {
      if (fault) fault.frames = fallback;
      else threads.push({ role: 'fault', frames: fallback });
    }
  }
  const summary = record(value.summary), all = threads.flatMap(thread => thread.frames);
  const binders = bindersOf(key.binders ?? value.binders, root);
  const topProjectFrame = threads.find(thread => thread.role === 'fault')?.frames.find(frame => frame.file) ??
    (native ? undefined : all.find(frame => frame.file));
  return { schemaVersion: String(value.schemaVersion ?? '').slice(0, 20) || 'unknown', logType,
    ...(typeof value.subtype === 'string' ? { subtype: value.subtype.slice(0, 60) } : {}),
    identify: record(value.identify), basicInfo: record(key['basic-info']), threads, hotspots,
    ...(binders.length ? { binders } : {}),
    ...(Object.keys(summary).length ? { summary } : {}), ...(topProjectFrame ? { topProjectFrame } : {}) };
}
function jsonSlice(text: string): string {
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  return start >= 0 && end > start ? text.slice(start, end + 1) : '';
}
async function analyze(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, root: string, args: string[],
  signal: AbortSignal, rawPath?: string): Promise<CrashLogResult> {
  const result = await resolver.cli(snapshot, args, root, signal, { timeoutMs: 120000, outputLimit: 2 * 1024 * 1024 });
  const text = jsonSlice(result.stdout);
  if (!text) return { result, error: result.status === 'completed' ? '官方命令没有返回 JSON' : '官方命令执行未完成' };
  try {
    const rawText = rawPath ? await fs.readFile(rawPath, 'utf8').catch(() => undefined) : undefined;
    return { result, report: parseCrashLogReport(text, root, rawText) };
  }
  catch (error) { return { result, error: String(error) }; }
}
export function devecoCrashLog(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, root: string,
  target: string, signal: AbortSignal): Promise<CrashLogResult> {
  return analyze(resolver, snapshot, root, ['log', '--crash', '--path', target, '--format', 'json'], signal, target);
}
export function devecoStackLog(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, root: string,
  target: string, limit: number, signal: AbortSignal): Promise<CrashLogResult> {
  const bounded = Math.max(1, Math.min(100, Math.trunc(limit)));
  return analyze(resolver, snapshot, root,
    ['log', '--stack', '--path', target, '--format', 'json', '--limit', String(bounded)], signal, target);
}
