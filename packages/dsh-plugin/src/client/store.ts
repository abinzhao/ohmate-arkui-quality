/**
 * Session-scoped memory of the latest QualLens result per operation.
 *
 * Tool cards are the only producer: each settled card records its bounded
 * `CardMeta`, and the right-sidebar panel reads it back. Keeping the data here
 * — module memory rather than component state — means a card that scrolls out
 * of the transcript, or a panel opened later, still sees the last result.
 * Nothing is persisted: a page reload starts empty, and the panel says so.
 */

/** Bounded structured extras the panel renders beyond counts and findings. */
export interface DesignBlock {
  pages: { title: string; route?: string }[];
  components: string[];
  pageCount?: number;
  componentCount?: number;
  colors: { role: string; value?: string; dark?: string; status?: string }[];
  groups: { id: string; title: string; severity: string; count: number; dimension?: string }[];
  dimensions: { id: string; label: string; status: string }[];
  hardcoded?: number;
  missingDark: string[];
}

export interface UiBlock {
  designId: string;
  version: number;
  devices: string[];
  pageCount: number;
  pages: { title: string; pageType: string }[];
  assumptions: string[];
  gaps: number;
  html?: string;
  doc?: string;
  markdown?: string;
}

export interface ExcludedBlock {
  test: number;
  configured: number;
  reasons: { pattern: string; reason: string; count: number }[];
}

export interface AssetsBlock {
  variants: { device?: string; theme?: string; path?: string; html?: string }[];
  validation: { status?: string; missing: string[] };
  root?: string;
  exported: number;
}

export interface DeviceBlock {
  action: string;
  name?: string;
  statusAfter?: string;
  faultlog?: string;
  lines?: number;
  threads?: number;
  hilogLines?: number;
  hilogBundleLines?: number;
  hilogWindowSeconds?: number;
  hilogTruncated?: boolean;
  items: { id: string; title: string; source?: string }[];
}

/** One step of the report's reading path, with selectable evidence badges. */
export interface TimelineStepView {
  id: string;
  kind: string;
  status: 'done' | 'warn' | 'missing';
  count: number;
  total?: number;
  refs: { id: string; source: string; kind: 'file' | 'sdk' | 'input' | 'other' }[];
}

/** The compact payload the host persists with every QualLens tool result. */
export interface CardMeta {
  v: number;
  intent?: 'findings' | 'timeline' | 'diff' | 'tree' | 'preview' | 'metrics' | 'empty' | 'text';
  title?: string;
  rows?: { label: string; value?: string; status?: string }[];
  op: string;
  status: string;
  code: string;
  summary: string;
  project?: { root: string; product?: string };
  counts?: Record<string, number>;
  coverage?: { id: string; label: string; status: string; checked?: number; total?: number; missing?: number }[];
  findings?: { ruleId: string; severity: string; file: string; line?: number; message: string; fixCapability?: string; diffFragment?: string }[];
  gaps?: string[];
  artifacts?: { path: string; role: string }[];
  details?: Record<string, unknown>;
  truncated?: boolean;
  design?: DesignBlock;
  ui?: UiBlock;
  assets?: AssetsBlock;
  device?: DeviceBlock;
  excluded?: ExcludedBlock;
  timeline?: TimelineStepView[];
}

/** One session's recorded results, newest per operation plus an arrival order. */
interface SessionRecord {
  byOp: Map<string, CardMeta>;
  /** The card each operation replaced, so the panel can show what changed. */
  previous: Map<string, CardMeta>;
  /** The last few results per operation, newest first, for the trend row. */
  history: Map<string, CardMeta[]>;
  order: string[];
  version: number;
}

export interface SessionCards {
  /** Newest result per operation, keyed by `CardMeta.op`. */
  byOp: ReadonlyMap<string, CardMeta>;
  /** The result the newest one replaced, per operation; empty on a first run. */
  previous: ReadonlyMap<string, CardMeta>;
  /** Up to five recent results per operation, newest first. */
  history: ReadonlyMap<string, CardMeta[]>;
  /** Operation names, most recently recorded first. */
  order: readonly string[];
  /** Monotonic counter; changes on every record so selectors can diff. */
  version: number;
}

export const EMPTY: SessionCards = { byOp: new Map(), previous: new Map(), history: new Map(), order: [], version: 0 };

/** Operations kept per session; older results beyond this are dropped. */
const MAX_OPS = 12;

const records = new Map<string, SessionRecord>();
const listeners = new Set<() => void>();
const snapshots = new Map<string, SessionCards>();

/**
 * Coalesce listener notifications by the cost of the previous one.
 *
 * DSH renders the streaming transcript itself; this only bounds the plugin's own
 * card/panel repaints when several tool results settle in quick succession. The
 * snapshot is published synchronously above, so a reader never sees stale data;
 * only the re-render is deferred, and the delay follows the measured cost.
 */
let notifyScheduled = false;
let notifyAt = 0;
const NOTIFY_MAX_DELAY_MS = 200;

function scheduleNotify(): void {
  if (notifyScheduled) return;
  notifyScheduled = true;
  const delay = Math.max(0, notifyAt - Date.now());
  setTimeout(() => {
    notifyScheduled = false;
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (const listener of [...listeners]) {
      try { listener(); } catch { /* one bad subscriber must not strand the rest */ }
    }
    const ended = typeof performance !== 'undefined' ? performance.now() : Date.now();
    notifyAt = Date.now() + Math.min(NOTIFY_MAX_DELAY_MS, Math.max(0, (ended - started) * 2));
  }, delay);
}

function publish(sessionId: string): void {
  const record = records.get(sessionId);
  if (!record) { snapshots.delete(sessionId); return; }
  snapshots.set(sessionId, {
    byOp: new Map(record.byOp),
    previous: new Map(record.previous),
    history: new Map([...record.history].map(([op, rows]) => [op, rows.slice()])),
    order: record.order.slice(),
    version: record.version,
  });
  scheduleNotify();
}

/**
 * Record one settled result for a session.
 * @param sessionId - owning session; `undefined` records nothing.
 * @param meta - the card payload carried by the tool result.
 */
export function recordResult(sessionId: string | undefined, meta: CardMeta): void {
  if (!sessionId) return;
  const record = records.get(sessionId) ?? { byOp: new Map(), previous: new Map(), history: new Map(), order: [], version: 0 };
  const replaced = record.byOp.get(meta.op);
  if (replaced) {
    record.previous.set(meta.op, replaced);
    record.history.set(meta.op, [replaced, ...(record.history.get(meta.op) ?? [])].slice(0, 5));
  }
  record.byOp.set(meta.op, meta);
  record.order = [meta.op, ...record.order.filter(op => op !== meta.op)].slice(0, MAX_OPS);
  for (const op of [...record.byOp.keys()]) {
    if (record.order.includes(op)) continue;
    record.byOp.delete(op);
    record.previous.delete(op);
    record.history.delete(op);
  }
  record.version += 1;
  records.set(sessionId, record);
  publish(sessionId);
}

/**
 * Read one session's snapshot without subscribing.
 * @param sessionId - session to read.
 * @returns the current snapshot; a shared empty value when nothing is recorded.
 */
export function readCards(sessionId: string | undefined): SessionCards {
  if (!sessionId) return EMPTY;
  return snapshots.get(sessionId) ?? EMPTY;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
