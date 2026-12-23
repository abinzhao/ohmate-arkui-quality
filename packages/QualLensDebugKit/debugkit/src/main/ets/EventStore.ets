import { BufferStats, LogFilter, LogLevel, RuntimeEvent, RuntimeEventContext, byteLength } from './RuntimeTypes';

const LEVELS: string[] = ['debug', 'info', 'warn', 'error'];
// 与 Core SENSITIVE_FIELD 保持镜像；新增字段时三端同步。
const SENSITIVE_KEY: string = 'credential|credentials|access[_-]?key(?:[_-]?id)?|secret[_-]?key|client[_-]?secret|private[_-]?key|id[_-]?(?:card|number)|identity[_-]?card|passport(?:[_-]?no)?|token|secret|password|cookie|authorization|api[_-]?key';
const PRIVATE_KEY: RegExp = new RegExp(SENSITIVE_KEY, 'i');
function validChineseId(value: string): boolean {
  if (!/^\d{17}[\dXx]$/.test(value)) { return false; }
  const weights: number[] = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const checks: string[] = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
  let sum: number = 0;
  for (let index = 0; index < weights.length; index++) { sum += Number(value.charAt(index)) * weights[index]; }
  return checks[sum % 11] === value.charAt(17).toUpperCase();
}
export const EVENT_TRACE_ID_LIMIT: number = 128;
function scrubBackupValue(value: Object | null, depth: number): Object | null {
  if (depth > 20) { throw new Error('STORAGE_BACKUP_DEPTH'); }
  if (value === null || typeof value === 'boolean' || typeof value === 'number') { return value; }
  if (typeof value === 'string') { return redact(value); }
  if (Array.isArray(value)) {
    return (value as Object[]).map((item: Object): Object | null => scrubBackupValue(item, depth + 1));
  }
  const source = value as Record<string, Object | null>, result: Record<string, Object | null> = {};
  const sensitiveRow = typeof source['key'] === 'string' && PRIVATE_KEY.test(source['key'] as string);
  Object.keys(source).forEach((key: string) => {
    result[key] = PRIVATE_KEY.test(key) || (sensitiveRow && key === 'value') ? '[redacted]' :
      scrubBackupValue(source[key], depth + 1);
  });
  return result;
}
export function redactBackup(raw: string): string {
  if (byteLength(raw) > 65536) { throw new Error('STORAGE_BACKUP_LIMIT'); }
  try { return JSON.stringify(scrubBackupValue(JSON.parse(raw) as Object, 0)); }
  catch (error) {
    if (error instanceof SyntaxError) { return redact(raw); }
    throw error as Error;
  }
}
const JSON_SECRET = new RegExp(`(["'](?:${SENSITIVE_KEY})["']\\s*:\\s*)"([^"\\\\]|\\\\.)*"`, 'gi');
const KEY_VALUE_SECRET = new RegExp(`((?:${SENSITIVE_KEY})\\s*["']?\\s*[:=]\\s*["']?)(?:\\[redacted\\]|[^\\s"',;&}\\]]+)`, 'gi');
export function redact(text: string): string {
  return text.slice(0, 65536)
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(JSON_SECRET, '$1"[redacted]"')
    .replace(/((?:authorization|cookie)\s*:\s*)[^\r\n]+/gi, '$1[redacted]')
    .replace(KEY_VALUE_SECRET, '$1[redacted]')
    .replace(/\b\d{17}[\dXx]\b/g, (value: string): string => validChineseId(value) ? '[redacted-id]' : value)
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1[redacted]@')
    .replace(/[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,253}\.[A-Z]{2,24}/gi, '[email]')
    .replace(/\b1[3-9]\d{9}\b/g, '[phone]');
}
export function copyEvent(event: RuntimeEvent): RuntimeEvent {
  const copy = new RuntimeEvent();
  copy.id = event.id; copy.sequence = event.sequence; copy.timestamp = event.timestamp;
  copy.monotonicMs = event.monotonicMs; copy.kind = event.kind; copy.level = event.level;
  copy.module = event.module; copy.traceId = event.traceId; copy.configVersion = event.configVersion;
  copy.page = event.page; copy.windowId = event.windowId; copy.text = event.text;
  copy.relatedId = event.relatedId; copy.truncated = event.truncated;
  return copy;
}

export class EventStore {
  private session: string;
  private clock: () => number;
  private monotonic: () => number;
  private maxCount: number;
  private maxBytes: number;
  private windowMs: number;
  private entries: RuntimeEvent[] = [];
  private sizes: number[] = [];
  private bytes: number = 0;
  private revision: number = 0;
  private sequence: number = 0;
  private overwritten: number = 0;
  private dropped: number = 0;
  private truncated: number = 0;
  private listeners: Map<number, () => void> = new Map();
  private listenerId: number = 0;
  private notifying: boolean = false;
  collecting: boolean = true;
  threshold: LogLevel = 'debug';
  configVersion: number = 0;
  module: string = 'entry';
  /** @deprecated 请随事件显式传入 context，跨窗口不应修改共享默认值。 */
  page: string = '';
  /** @deprecated 请随事件显式传入 context，跨窗口不应修改共享默认值。 */
  windowId: string = '';

  constructor(session: string, clock: () => number = () => Date.now(), maxCount: number = 1000,
    maxBytes: number = 1048576, windowMs: number = 60000, monotonic?: () => number) {
    this.session = session.slice(0, 96); this.clock = clock; this.monotonic = monotonic ?? clock;
    this.maxCount = Math.max(1, Math.min(5000, maxCount));
    this.maxBytes = Math.max(512, Math.min(4194304, maxBytes));
    this.windowMs = Math.max(1000, Math.min(300000, windowMs));
  }

  log(level: LogLevel, module: string, text: string, traceId: string = '', context?: RuntimeEventContext): void {
    if (!LEVELS.includes(level) || LEVELS.indexOf(level) < LEVELS.indexOf(this.threshold)) { return; }
    this.record('log', text, traceId, '', level, module, context);
  }
  mark(text: string, traceId: string = '', context?: RuntimeEventContext): void {
    this.record('mark', text, traceId, '', 'info', this.module, context);
  }
  record(kind: string, text: string, traceId: string = '', relatedId: string = '',
    level: LogLevel = 'info', module: string = this.module, context?: RuntimeEventContext): void {
    this.revision++;
    if (!this.collecting) { this.dropped++; return; }
    const event = new RuntimeEvent();
    event.sequence = ++this.sequence; event.id = this.session + '-' + event.sequence;
    event.timestamp = this.clock(); event.monotonicMs = this.monotonic();
    event.kind = kind.slice(0, 32); event.level = level; event.module = redact(module).slice(0, 128);
    event.traceId = redact(traceId).slice(0, EVENT_TRACE_ID_LIMIT); event.relatedId = relatedId.slice(0, 128);
    event.page = redact((context ? context.page : this.page) || 'unknown').slice(0, 128);
    event.windowId = redact((context ? context.windowId : this.windowId) || 'unknown').slice(0, 128);
    event.configVersion = this.configVersion;
    event.text = redact(text).slice(0, 8192);
    event.truncated = text.length > 8192;
    // Bound the encoded record, not only its UTF-16 character count.
    while (byteLength(JSON.stringify(event)) > this.maxBytes && event.text.length > 32) {
      event.text = event.text.slice(0, Math.floor(event.text.length / 2));
      event.truncated = true;
    }
    if (event.truncated) { this.truncated++; }
    const size = byteLength(JSON.stringify(event));
    if (size > this.maxBytes || size > 65536) { this.dropped++; return; }
    this.prune();
    while (this.entries.length >= this.maxCount || this.bytes + size > this.maxBytes) { this.evict(); }
    this.entries.push(event); this.sizes.push(size); this.bytes += size;
    this.notify();
  }
  logs(filter?: LogFilter): RuntimeEvent[] {
    this.prune();
    const query = filter?.query?.toLowerCase();
    // 筛选后再复制，避免日志页读取时为导航与网络事件创建不用的副本。
    return this.entries.filter((entry: RuntimeEvent) => entry.kind === 'log' &&
      (!filter?.level || entry.level === filter.level) && (!filter?.module || entry.module === filter.module) &&
      (!filter?.traceId || entry.traceId === filter.traceId) &&
      (!query || entry.text.toLowerCase().includes(query))).map(copyEvent);
  }
  timeline(): RuntimeEvent[] { this.prune(); return this.entries.map(copyEvent); }
  snapshotRevision(): number { this.prune(); return this.revision; }
  /** 只复制预算内最近的连续事件，不从内存缓冲中移除。 */
  snapshotTail(fits: (stats: BufferStats) => boolean): RuntimeEvent[] {
    const stats = this.stats();
    let start = 0;
    while (!fits(stats) && start < this.entries.length) {
      stats.bytes -= this.sizes[start++];
      stats.count--; stats.overwritten++;
      stats.oldestTimestamp = this.entries[start]?.timestamp ?? 0;
    }
    return this.entries.slice(start).map(copyEvent);
  }
  stats(): BufferStats {
    this.prune();
    const result = new BufferStats();
    result.count = this.entries.length; result.bytes = this.bytes; result.overwritten = this.overwritten;
    result.dropped = this.dropped; result.truncated = this.truncated;
    result.oldestTimestamp = this.entries[0]?.timestamp ?? 0; result.windowMs = this.windowMs;
    return result;
  }
  exportLogs(): string {
    return this.logs().map((event: RuntimeEvent) =>
      new Date(event.timestamp).toISOString() + ' [' + event.level + '] ' + event.module +
      ' trace=' + event.traceId + ' ' + event.text).join('\n');
  }
  clearLogs(): void {
    this.revision++;
    this.entries = this.entries.filter((item: RuntimeEvent) => item.kind !== 'log');
    this.sizes = this.entries.map((item: RuntimeEvent) => byteLength(JSON.stringify(item)));
    this.bytes = this.sizes.reduce((sum: number, size: number) => sum + size, 0);
    this.notify();
  }
  configure(maxCount: number, maxBytes: number): void {
    if (!Number.isInteger(maxCount) || maxCount < 16 || maxCount > 5000 ||
      !Number.isInteger(maxBytes) || maxBytes < 4096 || maxBytes > 4194304) {
      throw new Error('EVENT_BUFFER_BUDGET');
    }
    this.maxCount = maxCount; this.maxBytes = maxBytes;
    while (this.entries.length > this.maxCount || this.bytes > this.maxBytes) { this.evict(); }
    this.notify();
  }
  reduceBudget(): void {
    this.maxCount = Math.min(this.maxCount, Math.max(16, Math.floor(this.maxCount / 2)));
    this.maxBytes = Math.min(this.maxBytes, Math.max(4096, Math.floor(this.maxBytes / 2)));
    while (this.entries.length > this.maxCount || this.bytes > this.maxBytes) { this.evict(); }
    this.record('budget', '采集预算超限，已缩小缓冲区');
  }
  subscribe(listener: () => void): () => void {
    if (this.listeners.size >= 64) { throw new Error('EVENT_SUBSCRIPTION_LIMIT'); }
    const id = ++this.listenerId; this.listeners.set(id, listener);
    return () => { this.listeners.delete(id); };
  }
  private notify(): void {
    if (this.notifying) { return; }
    this.notifying = true;
    try {
      this.listeners.forEach((listener: () => void) => {
        try { listener(); } catch (_) { this.dropped++; }
      });
    } finally { this.notifying = false; }
  }
  private prune(): void {
    // 停采时保留最后的观测窗口；恢复采集后再按当前单调时钟裁剪。
    if (!this.collecting) { return; }
    const threshold = this.monotonic() - this.windowMs;
    while (this.entries.length && this.entries[0].monotonicMs < threshold) { this.evict(); }
  }
  private evict(): void {
    if (this.entries.length) {
      this.revision++;
      this.entries.shift(); this.bytes -= this.sizes.shift() ?? 0; this.overwritten++;
    }
  }
  dispose(): void {
    this.collecting = false;
    this.listeners.clear();
    this.entries = [];
    this.sizes = [];
    this.bytes = 0;
    this.revision++;
  }
}
