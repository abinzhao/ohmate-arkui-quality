import { createHash } from 'node:crypto';
import type { CrashImport } from './crash-import.js';

export interface IssueContext {
  id: string; kitVersion: string; session: string; bundle: string; build: string; module: string;
  flushedAt: string; crashId?: string; scope?: 'device-faultlog'; attachments: { name: string; bytes: number; sha256: string }[];
}
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const id = (value: unknown) => typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9._-]{0,95}$/.test(value);
const text = (value: unknown, size: number) => typeof value === 'string' && value.length <= size && !value.includes('\0');
const time = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;
function requireValue(ok: unknown, code: string): asserts ok { if (!ok) throw Error(code); }
function record(value: unknown, keys: string[], code: string): asserts value is Record<string, any> {
  requireValue(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => keys.includes(key)) && keys.every(key => Object.hasOwn(value, key)), code);
}
function notices(value: unknown): asserts value is string[] {
  requireValue(Array.isArray(value) && value.length <= 64 && value.every(item => text(item, 4096)), 'ISSUE_MISSING_SCHEMA');
}
function json(bytes: Buffer, limit: number): any {
  requireValue(bytes.length <= limit, 'ISSUE_JSON_LIMIT');
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw Error('ISSUE_JSON'); }
}

/** Projects only the linked HiAppEvent exception. A system faultlog keeps priority. */
function nativeCallbackStack(log: string, timestamp: number): string | undefined {
  let exception: any;
  try { exception = JSON.parse(log); } catch { return undefined; }
  if (!exception || typeof exception !== 'object' || Array.isArray(exception) ||
    !Number.isSafeInteger(exception.tid) || exception.tid < 1 || exception.tid > 0x7fffffff) return undefined;
  const signo = exception.signal?.signo, code = exception.signal?.code;
  const signal = Number.isSafeInteger(signo) && signo > 0 && signo <= 64
    ? [`Reason: Signal: signo=${signo}${Number.isSafeInteger(code) ? `, si_code=${code}` : ''}`] : [];
  const frames: string[] = [];
  if (Array.isArray(exception.frames)) for (const frame of exception.frames.slice(0, 200)) {
    if (typeof frame?.pc !== 'string' || !/^(?:0x)?[0-9a-f]{1,16}$/i.test(frame.pc) ||
      typeof frame.file !== 'string' || !/^[^\s:\x00-\x1f\x7f]{1,1024}$/.test(frame.file)) continue;
    const symbol = typeof frame.symbol === 'string' && /^[\w.$:@+~<>-]{1,256}$/.test(frame.symbol) ? ` (${frame.symbol})` : '';
    frames.push(`#${String(frames.length).padStart(2, '0')} pc ${frame.pc.replace(/^0x/i, '')} ${frame.file}${symbol}`);
  }
  return ['Source: HiAppEvent exception summary (not the system faultlog)',
    `Timestamp: ${new Date(timestamp).toISOString()}`, 'crash_type: NativeCrash',
    ...signal, 'Fault thread info:', `Tid: ${exception.tid}`, ...frames].join('\n');
}

/** Data-only schema1 consumer. It never imports runtime code or writes/extracts attachments. */
export function decodeIssue(files: { name: string; data: Buffer }[], source: Buffer, name: string): CrashImport {
  const manifestFile = files.find(file => file.name === 'manifest.json');
  requireValue(manifestFile, 'ISSUE_MANIFEST_MISSING');
  const manifest = json(manifestFile.data, 65536);
  record(manifest, ['schemaVersion', 'kitVersion', 'id', 'session', 'bundle', 'build', 'scope',
    'redaction', 'attachments', 'missing'], 'ISSUE_MANIFEST_SCHEMA');
  const faultOnly = manifest.scope === 'device-faultlog';
  requireValue(manifest.schemaVersion === 1 && (faultOnly || manifest.scope === 'single-hap') && id(manifest.id) &&
    (faultOnly ? manifest.session === '' : id(manifest.session)) && text(manifest.bundle, 256) && text(manifest.build, 256) &&
    text(manifest.kitVersion, 64) && text(manifest.redaction, 512) &&
    Array.isArray(manifest.attachments) && manifest.attachments.length === files.length - 1, 'ISSUE_MANIFEST_SCHEMA');
  notices(manifest.missing);
  const seen = new Set(['manifest.json']);
  for (const attachment of manifest.attachments) {
    record(attachment, ['name', 'bytes', 'sha256'], 'ISSUE_ATTACHMENT_SCHEMA');
    requireValue(typeof attachment.name === 'string' && !seen.has(attachment.name), 'ISSUE_ATTACHMENT_DUPLICATE');
    seen.add(attachment.name);
    const file = files.find(item => item.name === attachment.name);
    requireValue(file && file.data.length === attachment.bytes && digest(file.data) === attachment.sha256, 'ISSUE_ATTACHMENT_HASH');
  }
  if (faultOnly) {
    const fault = files.find(file => file.name === 'faultlog.txt');
    requireValue(files.length === 2 && fault && fault.data.length > 0 && fault.data.length <= 2 * 1024 * 1024, 'ISSUE_FAULTLOG_SCOPE');
    const log = new TextDecoder('utf-8', { fatal: true }).decode(fault.data);
    requireValue(text(log, 2 * 1024 * 1024), 'ISSUE_FAULTLOG_SCOPE');
    return { text: log, name, contentHash: digest(source), timeline: [],
      missing: [...manifest.missing, '只有设备故障日志；未关联 Debug Kit 会话或已核验的应用构建'],
      issue: { id: manifest.id, kitVersion: manifest.kitVersion, session: '', bundle: manifest.bundle,
        build: manifest.build, module: '', flushedAt: '', scope: 'device-faultlog', attachments: manifest.attachments } };
  }
  const sessionFile = files.find(file => file.name === 'session.json');
  requireValue(sessionFile, 'ISSUE_SESSION_MISSING');
  const session = json(sessionFile.data, 2 * 1024 * 1024);
  record(session, ['schemaVersion', 'identity', 'flushedAt', 'closedAt', 'events', 'stats'], 'ISSUE_SESSION_SCHEMA');
  record(session.identity, ['session', 'bundle', 'build', 'module', 'startedAt'], 'ISSUE_SESSION_SCHEMA');
  const identity = session.identity;
  requireValue(session.schemaVersion === 1 && id(identity.module) &&
    identity.session === manifest.session && identity.bundle === manifest.bundle && identity.build === manifest.build &&
    time(identity.startedAt) && time(session.flushedAt) && session.flushedAt >= identity.startedAt &&
    time(session.closedAt) && (session.closedAt === 0 ||
      session.closedAt >= identity.startedAt && session.closedAt <= session.flushedAt) &&
    Array.isArray(session.events) && session.events.length <= 5000, 'ISSUE_SESSION_IDENTITY');
  record(session.stats, ['count', 'bytes', 'overwritten', 'dropped', 'truncated', 'oldestTimestamp', 'windowMs'], 'ISSUE_STATS_SCHEMA');
  requireValue(Object.values(session.stats).every(value => typeof value === 'number' &&
    Number.isSafeInteger(value) && value >= 0), 'ISSUE_STATS_SCHEMA');
  let sequence = 0;
  for (const event of session.events) {
    record(event, ['id', 'sequence', 'timestamp', 'monotonicMs', 'kind', 'level', 'module', 'traceId',
      'configVersion', 'page', 'windowId', 'text', 'relatedId', 'truncated'], 'ISSUE_EVENT_SCHEMA');
    requireValue(Number.isSafeInteger(event.sequence) && event.sequence > sequence &&
      event.id === `${identity.session}-${event.sequence}` && time(event.timestamp) &&
      event.timestamp >= identity.startedAt && event.timestamp <= session.flushedAt &&
      typeof event.monotonicMs === 'number' && Number.isFinite(event.monotonicMs) &&
      ['debug', 'info', 'warn', 'error'].includes(event.level) &&
      Number.isSafeInteger(event.configVersion) && event.configVersion >= 0 && typeof event.truncated === 'boolean' &&
      ['kind', 'module', 'traceId', 'page', 'windowId', 'text', 'relatedId'].every(key => text(event[key], 65536)) &&
      Buffer.byteLength(JSON.stringify(event)) <= 65536, 'ISSUE_EVENT_SCHEMA');
    sequence = event.sequence;
  }
  const missing = [...manifest.missing];
  const crashFile = files.find(file => file.name === 'crashes.json');
  const crashes = crashFile ? json(crashFile.data, 2 * 1024 * 1024) : [];
  requireValue(Array.isArray(crashes) && crashes.length <= 8, 'ISSUE_CRASH_SCHEMA');
  for (const fault of crashes) {
    record(fault, ['id', 'timestamp', 'receivedAt', 'session', 'bundle', 'build', 'type', 'stack',
      'lastFlushedAt', 'missing'], 'ISSUE_CRASH_SCHEMA');
    requireValue(id(fault.id) && fault.session === identity.session && fault.bundle === identity.bundle &&
      fault.build === identity.build && ['JsError', 'NativeCrash', 'AppFreeze'].includes(fault.type) &&
      time(fault.timestamp) && fault.timestamp >= identity.startedAt &&
      (!session.closedAt || fault.timestamp <= session.closedAt) &&
      time(fault.receivedAt) && fault.receivedAt >= fault.timestamp &&
      time(fault.lastFlushedAt) && fault.lastFlushedAt >= identity.startedAt &&
      fault.lastFlushedAt <= session.flushedAt && fault.lastFlushedAt <= fault.receivedAt &&
      text(fault.stack, 2 * 1024 * 1024) && Buffer.byteLength(fault.stack) <= 2 * 1024 * 1024, 'ISSUE_CRASH_IDENTITY');
    notices(fault.missing);
  }
  requireValue(crashes.length <= 1, 'ISSUE_CRASH_AMBIGUOUS: 请在Debug Kit中选择一个Crash后导出');
  const fault = crashes[0];
  let log = fault?.stack ?? '';
  if (fault) {
    missing.push(...fault.missing);
    // HiAppEvent can supply JSON alone when the external faultlog is unavailable.
    // When a faultlog is present, keep it unchanged for the existing deterministic parser.
    if (fault.type === 'JsError' && !/^\s*(?:Reason|Error name)\s*[:：]/m.test(log)) {
      let exception: any;
      try { exception = JSON.parse(log.split('\n')[0]); } catch { /* Missing structured data remains incomplete. */ }
      if (exception && typeof exception === 'object' && !Array.isArray(exception) &&
        typeof exception.name === 'string') {
        requireValue(/^(?:TypeError|SyntaxError|RangeError|ReferenceError|URIError|Error|OutOfMemoryError|TerminationError|BusinessError|AggregateError)$/.test(exception.name) &&
          text(exception.message, 65536) && text(exception.stack, 2 * 1024 * 1024), 'ISSUE_CRASH_STACK');
        log = `Timestamp:${new Date(fault.timestamp).toISOString()}\nError name:${exception.name}\n` +
          `Error message:${exception.message.replace(/[\r\n]/g, ' ')}\nStacktrace:\n${exception.stack}`;
      }
    }
    if (fault.type === 'NativeCrash') {
      const projected = nativeCallbackStack(log, fault.timestamp);
      if (projected !== undefined) {
        log = projected;
        missing.push('仅有 HiAppEvent 回调的故障线程摘要，未提供完整的系统 faultlog；无法补齐未回传的混合栈帧。');
      }
    }
  } else missing.push('问题包未包含已关联的Crash；仅展示会话轨迹与附件清单，不推断故障');
  const events = session.events.filter((event: any) => !fault || event.timestamp <= fault.timestamp);
  // Bound report size without silently implying the entire journal was displayed.
  if (events.length > 200) missing.push(`时间线仅展示最后200/${events.length}条；完整内容保留在原始问题包`);
  if (events.some((event: any) => event.text.length > 2000)) missing.push('时间线长文本仅展示前2000字符');
  if (session.stats.overwritten || session.stats.dropped) missing.push('轨迹已因容量/时间窗发生覆盖或丢弃，不能视为完整历史');
  return {
    text: log, name, contentHash: digest(source), sessionId: identity.session,
    timeline: events.slice(-200).map((event: any) => ({
      at: new Date(event.timestamp).toISOString(), event: `[${event.kind}/${event.module}] ${event.text.slice(0, 2000)}`
    })),
    missing,
    issue: { id: manifest.id, kitVersion: manifest.kitVersion, session: identity.session,
      bundle: identity.bundle, build: identity.build, module: identity.module,
      flushedAt: new Date(session.flushedAt).toISOString(), crashId: fault?.id, attachments: manifest.attachments }
  };
}
