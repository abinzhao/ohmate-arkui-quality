import { EventStore, redact } from './EventStore';
import { BufferStats, RuntimeEvent, byteLength, errorText, validId } from './RuntimeTypes';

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
export function validateSession(raw: string): SessionRecord {
  if (byteLength(raw) > 2097152) { throw new Error('JOURNAL_LIMIT'); }
  const record = JSON.parse(raw) as SessionRecord;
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
      !['debug', 'info', 'warn', 'error'].includes(event.level) || byteLength(JSON.stringify(event)) > 65536) {
      throw new Error('JOURNAL_SCHEMA');
    }
    sequence = event.sequence;
    event.text = redact(event.text);
  });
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
  notices: string[] = [];
  lastFlushedAt: number = 0;
  constructor(storage: JournalStorage, events: EventStore, identity: SessionIdentity,
    clock: () => number = () => Date.now()) {
    this.storage = storage; this.events = events; this.clock = clock;
    this.identity = { session: identity.session, bundle: identity.bundle, build: identity.build,
      module: identity.module, startedAt: identity.startedAt };
  }
  async initialize(): Promise<void> {
    if (this.initialized || this.disposed) { throw new Error('JOURNAL_LIFECYCLE'); }
    for (const name of ['previous.json', 'current.json']) {
      try {
        const raw = await this.storage.read(name);
        if (!raw) { continue; }
        const saved = validateSession(raw);
        if (saved.identity.bundle !== this.identity.bundle || saved.identity.module !== this.identity.module) {
          this.notice('JOURNAL_SCOPE_MISMATCH'); continue;
        }
        if (name === 'current.json') { await this.storage.write('previous.json', JSON.stringify(saved)); }
        this.prior = saved;
      } catch (error) { this.notice(errorText(error as Error)); }
    }
    this.initialized = true;
    await this.flush();
  }
  start(intervalMs: number = 2000): void {
    this.stop();
    if (!this.initialized || this.disposed) { throw new Error('JOURNAL_LIFECYCLE'); }
    this.timer = setInterval(() => {
      this.flush().catch((error: Error) => this.notice(errorText(error)));
    }, Math.max(1000, Math.min(10000, intervalMs)));
  }
  stop(): void { if (this.timer >= 0) { clearInterval(this.timer); this.timer = -1; } }
  flush(): Promise<void> {
    if (!this.initialized || this.disposed) { return Promise.reject(new Error('JOURNAL_LIFECYCLE')); }
    this.dirty = true;
    if (this.pending) { return this.pending; }
    const operation = this.writePending();
    this.pending = operation;
    operation.then(() => { this.pending = undefined; }, () => { this.pending = undefined; });
    return operation;
  }
  private async writePending(): Promise<void> {
    while (this.dirty) {
      this.dirty = false;
      const record = this.snapshot();
      const raw = JSON.stringify(record);
      validateSession(raw);
      await this.storage.write('current.json', raw);
      this.lastFlushedAt = record.flushedAt;
    }
  }
  snapshot(): SessionRecord {
    const record = new SessionRecord();
    record.identity = { session: this.identity.session, bundle: this.identity.bundle, build: this.identity.build,
      module: this.identity.module, startedAt: this.identity.startedAt };
    record.events = this.events.timeline(); record.stats = this.events.stats();
    record.flushedAt = this.clock(); record.closedAt = this.closedAt;
    return record;
  }
  previous(): SessionRecord | undefined {
    return this.prior ? validateSession(JSON.stringify(this.prior)) : undefined;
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
    this.notices.push(redact(text).slice(0, 512));
    if (this.notices.length > 16) { this.notices.shift(); }
  }
  async dispose(): Promise<void> {
    if (this.disposed) { return; }
    this.stop(); this.closedAt = this.clock();
    try { if (this.initialized) { await this.flush(); } } finally { this.disposed = true; }
  }
}
