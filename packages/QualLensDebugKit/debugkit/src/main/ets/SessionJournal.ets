import { EventStore, redact } from './EventStore';
import { BufferStats, RuntimeEvent, byteLength, validId } from './RuntimeTypes';

export interface JournalStorage {
  read(name: string): Promise<string>;
  write(name: string, value: string): Promise<void>;
}
export interface SessionIdentity {
  session: string;
  bundle: string;
  build: string;
  module: string;
  startedAt: number;
}
export class SessionRecord {
  schemaVersion: number = 1;
  identity: SessionIdentity = { session: '', bundle: '', build: '', module: '', startedAt: 0 };
  flushedAt: number = 0;
  closedAt: number = 0;
  events: RuntimeEvent[] = [];
  stats: BufferStats = new BufferStats();
}
const JOURNAL_BYTES: number = 2 * 1024 * 1024;
function checkRecord(record: SessionRecord, restore: boolean): void {
  if (!record || record.schemaVersion !== 1 || !record.identity || !validId(record.identity.session) ||
    !validId(record.identity.module) || typeof record.identity.bundle !== 'string' ||
    typeof record.identity.build !== 'string' || record.identity.bundle.length > 256 ||
    record.identity.build.length > 256 || !Number.isFinite(record.identity.startedAt) ||
    !Number.isFinite(record.flushedAt) || record.flushedAt < record.identity.startedAt ||
    !Array.isArray(record.events) || record.events.length > 5000 || !record.stats) {
    throw new Error('JOURNAL_SCHEMA');
  }
  let sequence = 0;
  record.events.forEach((event: RuntimeEvent) => {
    if (!event || !Number.isSafeInteger(event.sequence) || event.sequence <= sequence ||
      typeof event.id !== 'string' || !event.id.startsWith(record.identity.session + '-') ||
      !Number.isFinite(event.timestamp) || !Number.isFinite(event.monotonicMs) ||
      typeof event.text !== 'string' || typeof event.kind !== 'string' || typeof event.module !== 'string' ||
      typeof event.traceId !== 'string' || typeof event.relatedId !== 'string' ||
      typeof event.page !== 'string' || typeof event.windowId !== 'string' ||
      !['debug', 'info', 'warn', 'error'].includes(event.level) || (restore && byteLength(JSON.stringify(event)) > 65536)) {
      throw new Error('JOURNAL_SCHEMA');
    }
    sequence = event.sequence;
    if (restore) { event.text = redact(event.text); }
  });
}
export function validateSession(raw: string): SessionRecord {
  if (byteLength(raw) > JOURNAL_BYTES) { throw new Error('JOURNAL_LIMIT'); }
  const record = JSON.parse(raw) as SessionRecord;
  checkRecord(record, true);
  return record;
}

/** Fixed two-session journal; repeated flushes coalesce instead of building an unbounded queue. */
export class SessionJournal {
  private storage: JournalStorage;
  private events: EventStore;
  private identity: SessionIdentity;
  private clock: () => number;
  private prior: SessionRecord | undefined = undefined;
  private pending: Promise<void> | undefined = undefined;
  private dirty: boolean = false;
  private initialized: boolean = false;
  private disposed: boolean = false;
  private timer: number = -1;
  private closedAt: number = 0;
  private savedRevision: number = -1;
  private savedClosedAt: number = -1;
  notices: string[] = [];
  lastFlushedAt: number = 0;
  lastOverwritten: number = 0;
  lastError: string = '';
  constructor(storage: JournalStorage, events: EventStore, identity: SessionIdentity,
    clock: () => number = () => Date.now()) {
    this.storage = storage; this.events = events; this.clock = clock;
    this.identity = { session: identity.session, bundle: identity.bundle, build: identity.build,
      module: identity.module, startedAt: identity.startedAt };
  }
  async initialize(): Promise<void> {
    if (this.initialized || this.disposed) { throw new Error('JOURNAL_LIFECYCLE'); }
    try {
      for (const name of ['previous.json', 'current.json']) {
        let raw: string;
        try { raw = await this.storage.read(name); }
        catch (error) {
          // 超限或文件类型不符只影响这一槽；暂时读失败不能当作没有快照。
          if ((error as Error).message !== 'FILE_READ_LIMIT') { throw error as Error; }
          this.notice(name + ': FILE_READ_LIMIT');
          continue;
        }
        if (!raw) { continue; }
        let saved: SessionRecord;
        try { saved = validateSession(raw); }
        catch (_) { this.notice('JOURNAL_SCHEMA'); continue; }
        if (saved.identity.bundle !== this.identity.bundle || saved.identity.module !== this.identity.module) {
          this.notice('JOURNAL_SCOPE_MISMATCH'); continue;
        }
        if (name === 'current.json') { await this.storage.write('previous.json', JSON.stringify(saved)); }
        this.prior = saved;
      }
      this.initialized = true;
      await this.flush();
    } catch (error) {
      this.initialized = false;
      this.lastError = '会话日志未能恢复或写入；保留最后成功快照';
      this.notice(this.lastError);
      throw error as Error;
    }
  }
  start(intervalMs: number = 2000): void {
    this.stop();
    if (!this.initialized || this.disposed) { throw new Error('JOURNAL_LIFECYCLE'); }
    this.timer = setInterval(() => {
      this.flush().catch(() => { /* 写入失败已在面板公开，下个周期重试。 */ });
    }, Math.max(1000, Math.min(10000, intervalMs)));
  }
  stop(): void { if (this.timer >= 0) { clearInterval(this.timer); this.timer = -1; } }
  flush(): Promise<void> {
    if (!this.initialized || this.disposed) { return Promise.reject(new Error('JOURNAL_LIFECYCLE')); }
    this.dirty = true;
    if (this.pending) { return this.pending; }
    this.pending = Promise.resolve().then(() => this.writePending());
    return this.pending;
  }
  private async writePending(): Promise<void> {
    try {
      while (this.dirty) {
        this.dirty = false;
        const revision = this.events.snapshotRevision();
        if (revision === this.savedRevision && this.closedAt === this.savedClosedAt) { continue; }
        const record = this.snapshot();
        checkRecord(record, false);
        await this.storage.write('current.json', JSON.stringify(record));
        this.savedRevision = revision; this.savedClosedAt = record.closedAt;
        this.lastFlushedAt = record.flushedAt; this.lastOverwritten = record.stats.overwritten;
        this.lastError = '';
      }
    } catch (error) {
      this.lastError = '会话日志落盘失败；保留最后成功快照';
      this.notice(this.lastError);
      throw error as Error;
    } finally { this.pending = undefined; }
  }
  snapshot(): SessionRecord {
    const record = new SessionRecord();
    record.identity = { session: this.identity.session, bundle: this.identity.bundle, build: this.identity.build,
      module: this.identity.module, startedAt: this.identity.startedAt };
    record.flushedAt = this.clock(); record.closedAt = this.closedAt;
    // 空事件数组已含方括号，只需再计入各事件及其间的逗号。
    record.events = this.events.snapshotTail((stats: BufferStats): boolean => {
      record.stats = stats;
      return byteLength(JSON.stringify(record)) + stats.bytes + Math.max(0, stats.count - 1) <= JOURNAL_BYTES;
    });
    return record;
  }
  previous(): SessionRecord | undefined {
    return this.prior ? validateSession(JSON.stringify(this.prior)) : undefined;
  }
  async committed(): Promise<SessionRecord> {
    await this.flush();
    const record = validateSession(await this.storage.read('current.json'));
    const id = record.identity;
    if (id.session !== this.identity.session || id.bundle !== this.identity.bundle ||
      id.build !== this.identity.build || id.module !== this.identity.module || id.startedAt !== this.identity.startedAt) {
      throw new Error('JOURNAL_SCOPE_MISMATCH');
    }
    return record;
  }
  matchCrash(bundle: string, build: string, timestamp: number): SessionIdentity | undefined {
    const candidates: SessionRecord[] = [];
    if (this.prior) { candidates.push(this.prior); }
    candidates.push(this.snapshot());
    const match = candidates.find((record: SessionRecord) => record.identity.bundle === bundle &&
      record.identity.build === build && timestamp >= record.identity.startedAt &&
      timestamp <= (record.closedAt || (record === this.prior ? this.identity.startedAt : this.clock())))?.identity;
    return match ? { session: match.session, bundle: match.bundle, build: match.build,
      module: match.module, startedAt: match.startedAt } : undefined;
  }
  private notice(text: string): void {
    if (this.notices[this.notices.length - 1] === text) { return; }
    this.notices.push(redact(text).slice(0, 512));
    if (this.notices.length > 16) { this.notices.shift(); }
  }
  async dispose(): Promise<void> {
    if (this.disposed) { return; }
    this.stop(); this.closedAt = this.clock();
    try { if (this.initialized) { await this.flush(); } } finally { this.disposed = true; }
  }
}
