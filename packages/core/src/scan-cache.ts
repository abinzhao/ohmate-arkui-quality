import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Finding } from '@quallens/contracts';
import type { QualityDimensionId } from './quality-analysis.js';
import type { CrossFileFacts } from './cross-file.js';
import { validRenderFacts } from './render-paths.js';

/** Serializable per-file analysis result. ASTs are never cached. */
export interface CachedFileAnalysis {
  contentHash: string;
  revision: string;
  /** Component names used by the file, needed to rebuild the SDK declaration set without parsing. */
  names: string[];
  /** Import specifiers and binding names, needed to rebuild the deprecation catalog without parsing. */
  imports: { specifier: string; bindings: string[] }[];
  crossFile?: CrossFileFacts;
  findings: Finding[];
  checked: QualityDimensionId[];
  /** Per-file dimension gap messages contributed by this file's analysis. */
  missing: { id: QualityDimensionId; zh: string; en: string }[];
  /** Dimensions that recorded findings for this file at analysis time. */
  dimensions: { id: QualityDimensionId; findingIds: string[] }[];
  maxStateConsumers: number;
}

interface CacheDocument {
  schemaVersion: 'quallens.scan-cache/1';
  identity: string;
  writtenAt: string;
  truncated: boolean;
  entries: Record<string, CachedFileAnalysis>;
}

export interface ScanCacheLoad {
  status: 'missing' | 'loaded' | 'corrupt' | 'schema';
  identity: string | null;
  entries: Map<string, CachedFileAnalysis>;
  bytes: number;
  truncated: boolean;
}

const SCHEMA = 'quallens.scan-cache/1';
export const SCAN_CACHE_MAX_BYTES = 8 * 1024 * 1024;
export const SCAN_CACHE_MAX_ENTRIES = 5000;

/**
 * Project-local, file-level scan cache.
 *
 * Correctness rules:
 * - Entries are keyed by file path and only reused when content hash and revision match.
 * - A single analysis identity (rules, parser, SDK declarations, deprecation catalog,
 *   scan options, module scope, exclusion file) guards every entry; any change discards all.
 * - Writes are atomic (same-directory temporary file + rename) and bounded in bytes and entries.
 * - A corrupt or schema-mismatched file degrades to a cold scan, never to a failed scan.
 */
export class ScanCache {
  readonly file: string;
  private readonly maxBytes: number;
  private readonly maxEntries: number;
  constructor(directory: string, options: { maxBytes?: number; maxEntries?: number } = {}) {
    this.file = path.join(directory, 'scan-cache.json');
    this.maxBytes = options.maxBytes ?? SCAN_CACHE_MAX_BYTES;
    this.maxEntries = options.maxEntries ?? SCAN_CACHE_MAX_ENTRIES;
  }
  async load(): Promise<ScanCacheLoad> {
    let raw: Buffer;
    try {
      const handle = await fs.open(this.file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > this.maxBytes)
          return { status: 'schema', identity: null, entries: new Map(), bytes: stat.size, truncated: false };
        raw = Buffer.allocUnsafe(stat.size);
        let offset = 0;
        while (offset < raw.length) {
          const { bytesRead } = await handle.read(raw, offset, raw.length - offset, offset);
          if (!bytesRead) throw Error('CACHE_SHORT_READ');
          offset += bytesRead;
        }
        const after = await handle.stat();
        if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs)
          throw Error('CACHE_CHANGED');
      } finally { await handle.close(); }
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { status: 'missing', identity: null, entries: new Map(), bytes: 0, truncated: false };
      return { status: 'corrupt', identity: null, entries: new Map(), bytes: 0, truncated: false };
    }
    let value: CacheDocument;
    try { value = JSON.parse(raw.toString('utf8')) as CacheDocument; }
    catch { return { status: 'corrupt', identity: null, entries: new Map(), bytes: raw.byteLength, truncated: false }; }
    if (!value || value.schemaVersion !== SCHEMA || typeof value.identity !== 'string' ||
      !value.entries || typeof value.entries !== 'object' || Array.isArray(value.entries))
      return { status: 'schema', identity: null, entries: new Map(), bytes: raw.byteLength, truncated: false };
    const entries = new Map<string, CachedFileAnalysis>();
    for (const [file, entry] of Object.entries(value.entries)) {
      if (!validEntry(file, entry)) continue;
      if (entries.size >= this.maxEntries) break;
      entries.set(file, entry);
    }
    return { status: 'loaded', identity: value.identity, entries, bytes: raw.byteLength, truncated: value.truncated === true };
  }
  /** Atomic, bounded write. Returns what actually landed so the run can report it truthfully. */
  async save(identity: string, entries: Map<string, CachedFileAnalysis>): Promise<{ saved: number; bytes: number; truncated: boolean }> {
    const writtenAt = new Date().toISOString();
    const prefix = (truncated: boolean) => JSON.stringify({
      schemaVersion: SCHEMA, identity, writtenAt, truncated, entries: {}
    } satisfies CacheDocument).slice(0, -2);
    const suffix = '}}', rows: string[] = [];
    let bytes = Buffer.byteLength(prefix(false)) + Buffer.byteLength(suffix);
    for (const file of [...entries.keys()].sort()) {
      if (rows.length >= this.maxEntries) break;
      const row = `${JSON.stringify(file)}:${JSON.stringify(entries.get(file))}`;
      const size = Buffer.byteLength(row) + (rows.length ? 1 : 0);
      // A large entry should not evict smaller entries following it.
      if (bytes + size > this.maxBytes) continue;
      rows.push(row); bytes += size;
    }
    const truncated = rows.length < entries.size;
    const text = prefix(truncated) + rows.join(',') + suffix;
    bytes = Buffer.byteLength(text);
    if (bytes > this.maxBytes) return { saved: 0, bytes: 0, truncated: true };
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, text, { flag: 'wx', mode: 0o600 });
      await fs.rename(temporary, this.file);
    } finally { await fs.rm(temporary, { force: true }); }
    return { saved: rows.length, bytes, truncated };
  }
}

function validEntry(file: string, entry: unknown): entry is CachedFileAnalysis {
  if (!file || file.includes('\\') || path.isAbsolute(file) || file.split('/').some(part => !part || part === '..' || part === '.')) return false;
  if (!entry || typeof entry !== 'object') return false;
  const value = entry as CachedFileAnalysis;
  if (typeof value.contentHash !== 'string' || typeof value.revision !== 'string') return false;
  if (!Array.isArray(value.names) || value.names.some(name => typeof name !== 'string')) return false;
  if (!Array.isArray(value.imports) || value.imports.some(item => !item || typeof item.specifier !== 'string' ||
    !Array.isArray(item.bindings) || item.bindings.some(binding => typeof binding !== 'string'))) return false;
  if (!Array.isArray(value.findings) || !Array.isArray(value.checked)) return false;
  if (!Array.isArray(value.missing) || value.missing.some(item => !item || typeof item.id !== 'string' ||
    typeof item.zh !== 'string' || typeof item.en !== 'string')) return false;
  if (!Array.isArray(value.dimensions) || value.dimensions.some(item => !item || typeof item.id !== 'string' ||
    !Array.isArray(item.findingIds) || item.findingIds.some(id => typeof id !== 'string'))) return false;
  if (!Number.isFinite(value.maxStateConsumers)) return false;
  const facts = value.crossFile;
  if (facts !== undefined && (!facts || !Array.isArray(facts.exports) || !Array.isArray(facts.calls) ||
    facts.render !== undefined && !validRenderFacts(facts.render) ||
    !Array.isArray(facts.bindings) || !facts.exports.every(e => e && e.file === file && typeof e.name === 'string' &&
      (e.isDefault === undefined || typeof e.isDefault === 'boolean') &&
      ['component', 'class', 'function', 'type'].includes(e.kind) && Array.isArray(e.requiredParams) &&
      e.requiredParams.every(p => typeof p === 'string') && Array.isArray(e.stateFields) &&
      e.stateFields.every(s => s && typeof s.name === 'string' && typeof s.decorator === 'string')) ||
    facts.identifiers !== undefined && (!Array.isArray(facts.identifiers) || !facts.identifiers.every(s => typeof s === 'string')) ||
    !facts.bindings.every(b => b && typeof b.local === 'string' && typeof b.imported === 'string' &&
      typeof b.spec === 'string' && typeof b.typeOnly === 'boolean') ||
    !facts.calls.every(c => c && typeof c.local === 'string' && Number.isSafeInteger(c.start) && c.start >= 0 &&
      Number.isSafeInteger(c.end) && c.end > c.start && Array.isArray(c.keys) && c.keys.every(s => typeof s === 'string')))) return false;
  return value.findings.every(finding => finding && typeof finding.ruleId === 'string' && typeof finding.file === 'string' &&
    typeof finding.id === 'string' && Array.isArray(finding.evidence) && !!finding.range &&
    Number.isInteger(finding.range.start) && Number.isInteger(finding.range.end));
}
