/**
 * `profiler mem-analyzer` only exists on the DevEco CLI develop channel.
 * This module normalizes recorded `{code,message,data,meta}` samples and probes
 * capability; it never exposes an unstable command as a stable feature.
 */
export interface MemAnalyzerEntry {
  kind: 'trace' | 'tshandle' | 'jsleak' | 'unknown';
  status: string;
  message?: string;
  candidate?: string;
  frames: string[];
  fields: Record<string, string | number | boolean>;
}
export interface MemAnalyzerNormalized {
  schemaVersion: string;
  available: true;
  entries: MemAnalyzerEntry[];
  missing: string[];
  truncated: boolean;
}
const MAX_ENTRIES = 50, MAX_FRAMES = 32, MAX_FIELDS = 24;
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

function framesOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(item => typeof item === 'string').slice(0, MAX_FRAMES).map(item => (item as string).slice(0, 2048));
}
function fieldsOf(value: Record<string, unknown>): Record<string, string | number | boolean> {
  const fields: Record<string, string | number | boolean> = {};
  for (const [key, item] of Object.entries(value).slice(0, MAX_FIELDS)) {
    if (typeof item === 'string') fields[key] = item.slice(0, 500);
    else if (typeof item === 'number' || typeof item === 'boolean') fields[key] = item;
  }
  return fields;
}
function kindOf(value: string): MemAnalyzerEntry['kind'] {
  return /jsleak|js-leak|heap/i.test(value) ? 'jsleak' : /tshandle|ts-handle/i.test(value) ? 'tshandle' :
    /trace|profile/i.test(value) ? 'trace' : 'unknown';
}

export function normalizeMemAnalyzer(raw: unknown): MemAnalyzerNormalized {
  const root = record(raw), data = record(root.data ?? root.result ?? root);
  const missing: string[] = [];
  const list = Array.isArray(data.entries) ? data.entries : Array.isArray(data.items) ? data.items :
    Array.isArray(root.entries) ? root.entries : [];
  const entries: MemAnalyzerEntry[] = [];
  for (const item of list.slice(0, MAX_ENTRIES)) {
    const entry = record(item);
    if (!Object.keys(entry).length) continue;
    entries.push({ kind: kindOf(`${entry.kind ?? entry.type ?? entry.category ?? ''}`),
      status: String(entry.status ?? entry.conclusion ?? 'unknown').slice(0, 80),
      ...(typeof entry.message === 'string' ? { message: entry.message.slice(0, 2000) } : {}),
      ...(typeof entry.candidate === 'string' ? { candidate: entry.candidate.slice(0, 500) } : {}),
      frames: framesOf(entry.frames ?? entry.stack ?? entry.chain),
      fields: fieldsOf(entry) });
  }
  if (!entries.length) missing.push('录制数据中没有可识别的 mem-analyzer 条目');
  if (list.length > MAX_ENTRIES) missing.push(`条目 ${list.length} 超过 ${MAX_ENTRIES} 上限，已截断`);
  const meta = record(root.meta ?? root);
  return { schemaVersion: String(meta.schemaVersion ?? root.schemaVersion ?? 'unknown').slice(0, 40),
    available: true, entries, missing, truncated: list.length > MAX_ENTRIES };
}
