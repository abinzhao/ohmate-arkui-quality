/** 按会话和工程记录最近的工具结果，供侧栏读取；磁盘恢复由 results.ts 管理。 */
import { readReportFacts, type ReportFacts } from '../report-facts.js';
import type { PosterReceipt } from '../poster-validation.js';

/** Bounded structured extras the panel renders beyond counts and findings. */
export interface DesignBlock {
  pages: { title: string; route?: string }[];
  components: string[];
  pageCount?: number;
  componentCount?: number;
  unmatchedPages?: string[];
  colors: { role: string; resourceName?: string; value?: string; dark?: string; status?: string }[];
  rawFindingCount?: number;
  actionCount?: number;
  groups: { id: string; title: string; severity: string; count: number; dimension?: string; actionCount?: number; basisText?: string }[];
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
  pendingDevice?: number;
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
  validation: { status?: string; checks?: PosterReceipt['checks']; missing: string[] };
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
  resultId?: string;
  intent?: 'findings' | 'timeline' | 'diff' | 'tree' | 'preview' | 'metrics' | 'empty' | 'text';
  title?: string;
  rows?: { label: string; value?: string; status?: string }[];
  op: string;
  status: string;
  code: string;
  summary: string;
  project?: { root: string; product?: string };
  facts?: ReportFacts;
  counts?: Record<string, number>;
  coverage?: { id: string; label: string; status: string; checked?: number; total?: number; missing?: number }[];
  findings?: { ruleId: string; severity: string; file: string; line?: number; semanticAnchor?: string; message: string; fixCapability?: string; diffFragment?: string }[];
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
  /** 仅磁盘恢复项有时间戳；实时结果优先且保持到达顺序。 */
  restoredAt: Map<string, number>;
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
const MAX_INACTIVE_SCOPES = 64;
const pinned = new Map<string, number>();

const records = new Map<string, SessionRecord>();
const listeners = new Set<() => void>();
const snapshots = new Map<string, SessionCards>();
const scopeKey = (sessionId: string, root?: string): string => JSON.stringify([sessionId, root]);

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

function trimScopes(): void {
  let inactive = records.size - [...pinned.keys()].filter(key => records.has(key)).length;
  for (const key of records.keys()) {
    if (inactive <= MAX_INACTIVE_SCOPES) break;
    if (pinned.has(key)) continue;
    records.delete(key); snapshots.delete(key); inactive--;
  }
}
export function subscribeScope(session: string | undefined, root: string | undefined, listener: () => void): () => void {
  const key = scopeKey(session ?? '', root);
  pinned.set(key, (pinned.get(key) ?? 0) + 1);
  const off = subscribe(listener);
  return () => {
    off();
    const count = (pinned.get(key) ?? 1) - 1;
    if (count) pinned.set(key, count); else pinned.delete(key);
    trimScopes();
  };
}
export function forgetSession(session: string): void {
  for (const key of records.keys()) if (JSON.parse(key)[0] === session) {
    records.delete(key); snapshots.delete(key);
  }
  scheduleNotify();
}
export function reconcileRestored(session: string, root: string | undefined, incoming: ReadonlySet<string>): void {
  const key = scopeKey(session, root), record = records.get(key);
  if (!record) return;
  const removed = [...record.restoredAt.keys()].filter(op => !incoming.has(op));
  if (!removed.length) return;
  for (const op of removed) {
    record.byOp.delete(op); record.restoredAt.delete(op); record.history.delete(op); record.previous.delete(op);
  }
  record.order = record.order.filter(op => record.byOp.has(op));
  record.version++; publish(key);
}

/**
 * Record one settled result for a session.
 * @param sessionId - owning session; `undefined` records nothing.
 * @param meta - the card payload carried by the tool result.
 * @param recovery - 仅恢复写入传入工程和文件时间，用于排序和去重。
 */
export function recordResult(sessionId: string | undefined, meta: CardMeta,
  recovery?: { root?: string; updatedAt: number }): boolean {
  if (!sessionId) return false;
  const scope = scopeKey(sessionId, recovery?.root ?? meta.project?.root);
  const record = records.get(scope) ?? { byOp: new Map(), restoredAt: new Map(),
    previous: new Map(), history: new Map(), order: [], version: 0 };
  const replaced = record.byOp.get(meta.op);
  const priorStamp = record.restoredAt.get(meta.op);
  if (recovery && replaced && (priorStamp === undefined || recovery.updatedAt <= priorStamp)) return false;
  const sameResult = replaced === meta || (!!meta.resultId && replaced?.resultId === meta.resultId);
  if (!recovery && sameResult && priorStamp === undefined) return false;
  if (recovery) record.restoredAt.set(meta.op, recovery.updatedAt);
  else record.restoredAt.delete(meta.op);
  if (replaced && !sameResult) {
    record.previous.set(meta.op, replaced);
    record.history.set(meta.op, [replaced, ...(record.history.get(meta.op) ?? [])].slice(0, 5));
  }
  record.byOp.set(meta.op, meta.facts === undefined ? meta : { ...meta, facts: readReportFacts(meta.facts) });
  record.order = [meta.op, ...record.order.filter(op => op !== meta.op)]
    .sort((left, right) => {
      const a = record.restoredAt.get(left), b = record.restoredAt.get(right);
      if (a === undefined) return b === undefined ? 0 : -1;
      return b === undefined ? 1 : b - a;
    }).slice(0, MAX_OPS);
  for (const op of [...record.byOp.keys()]) {
    if (record.order.includes(op)) continue;
    record.byOp.delete(op);
    record.restoredAt.delete(op);
    record.previous.delete(op);
    record.history.delete(op);
  }
  record.version += 1;
  records.delete(scope); records.set(scope, record);
  publish(scope); trimScopes();
  return record.byOp.has(meta.op);
}

/**
 * Read one session's snapshot without subscribing.
 * @param sessionId - session to read.
 * @returns the current snapshot; a shared empty value when nothing is recorded.
 */
export function readCards(sessionId: string | undefined, root?: string): SessionCards {
  if (!sessionId) return EMPTY;
  const key = scopeKey(sessionId, root), record = records.get(key);
  if (record) { records.delete(key); records.set(key, record); }
  return snapshots.get(key) ?? EMPTY;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
