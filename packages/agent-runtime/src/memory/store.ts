import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash, stableHash } from '@quallens/contracts';
import { redact } from '@quallens/core';
import { atomicText, isMissing, managedDirectory, readBounded } from '../storage/files.js';
import { ResourceLocks } from '../storage/locks.js';
import { DEFAULT_GLOBAL_MEMORY } from './default-global-memory.js';
import { MEMORY_LIMITS, MEMORY_SCHEMA_VERSION, type MemoryDocument, type MemoryEntry, type MemoryKind,
  type MemoryFileReview, type MemoryLayer, type MemoryMeta, type MemoryScope, isMemoryKind } from './types.js';
import { mergeEntries } from './merge.js';

const HEADINGS: Record<MemoryKind, string> = {
  preference: '偏好', convention: '约定', environment: '环境与命令',
  decision: '决策', lesson: '经验', 'open-question': '待确认'
};
const KIND_BY_HEADING = new Map(Object.entries(HEADINGS).map(([kind, heading]) => [heading, kind as MemoryKind]));
const TITLES = { global: '# QualLens 全局记忆（扩展）', project: '# QualLens 项目记忆' };
const NOTES = { global: '> 机器级扩展记忆；个人风格核心在 ~/.agents/AGENTS.md。可直接编辑。',
  project: '> 项目级记忆；团队法则在项目 AGENTS.md，本文件是项目知识补充。可直接编辑。' };

export function homeDirectory(): string {
  const configured = process.env.QUALLENS_HOME;
  return configured && path.isAbsolute(configured) ? configured : os.homedir();
}

export function globalStylePath(home = homeDirectory()): string {
  return path.join(home, '.agents', 'AGENTS.md');
}

export function globalExtendedPath(home = homeDirectory()): string {
  return path.join(home, '.agents', 'memory', 'global.md');
}

export function globalExtendedMetaPath(home = homeDirectory()): string {
  return path.join(home, '.agents', 'memory', 'global.meta.json');
}

export function projectMemoryPath(root: string): string {
  return path.join(root, '.quallens', 'agent', 'memory', 'project.md');
}

export function projectMetaPath(root: string): string {
  return path.join(root, '.quallens', 'agent', 'memory', 'project.meta.json');
}

export function auditPath(root: string): string {
  return path.join(root, '.quallens', 'agent', 'memory', 'audit.jsonl');
}

export function memoryEntryId(scope: MemoryScope, kind: MemoryKind, text: string, trigger = ''): string {
  return stableHash({ scope, kind, text: text.replace(/\s+/g, ' ').trim(), trigger: trigger.replace(/\s+/g, ' ').trim() });
}

/** 正文按非空行保存；渲染与解析共用同一形式，多行条目往返后文本和 id 都不变。 */
export function normalizeMemoryText(text: string): string {
  return text.replace(/\r\n?/g, '\n').split('\n').map(line => line.trim()).filter(Boolean).join('\n');
}

export function normalizeMemoryTrigger(trigger: string): string {
  return trigger.replace(/\s+/g, ' ').trim();
}

export function validateMemoryEntry(value: unknown, scope: MemoryScope): MemoryEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('MEMORY_ENTRY');
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !/^[a-f0-9]{64}$/.test(v.id) ||
    v.scope !== scope || !['personal-style', 'team-law', 'project-knowledge'].includes(String(v.layer)) ||
    !isMemoryKind(v.kind) || typeof v.text !== 'string' || !v.text.trim() || v.text.includes('\0') ||
    Buffer.byteLength(v.text) > MEMORY_LIMITS.entryBytes ||
    v.trigger !== undefined && (typeof v.trigger !== 'string' || v.trigger.includes('\0') || v.trigger.length > 1000) ||
    !Array.isArray(v.tags) || v.tags.length > 16 || v.tags.some(tag => typeof tag !== 'string' || tag.length > 40) ||
    typeof v.confidence !== 'number' || !Number.isFinite(v.confidence) || v.confidence < 0 || v.confidence > 1 ||
    !['active', 'pending', 'rejected', 'stale'].includes(String(v.status)) ||
    !['user', 'auto', 'legacy'].includes(String(v.origin)) ||
    typeof v.createdAt !== 'string' || !Number.isFinite(Date.parse(v.createdAt)) ||
    typeof v.updatedAt !== 'string' || !Number.isFinite(Date.parse(v.updatedAt)) ||
    v.supersedes !== undefined && (typeof v.supersedes !== 'string' || !/^[a-f0-9]{64}$/.test(v.supersedes))) throw Error('MEMORY_ENTRY');
  if (v.source !== undefined) {
    if (!v.source || typeof v.source !== 'object' || Array.isArray(v.source)) throw Error('MEMORY_ENTRY');
    const source = v.source as Record<string, unknown>;
    if (Object.keys(source).some(key => !['threadId', 'turnId', 'runId', 'files', 'hashes'].includes(key))) throw Error('MEMORY_ENTRY');
    for (const key of ['threadId', 'turnId', 'runId'] as const)
      if (source[key] !== undefined && (typeof source[key] !== 'string' || source[key].length > 128)) throw Error('MEMORY_ENTRY');
    if (source.files !== undefined && (!Array.isArray(source.files) || source.files.length > 64 ||
      source.files.some(file => typeof file !== 'string' || !file || file.length > 1024))) throw Error('MEMORY_ENTRY');
    if (source.hashes !== undefined && (!source.hashes || typeof source.hashes !== 'object' || Array.isArray(source.hashes) ||
      Object.keys(source.hashes).length > 64 || Object.entries(source.hashes).some(([file, hash]) =>
        !file || file.length > 1024 || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)))) throw Error('MEMORY_ENTRY');
  }
  return structuredClone(v) as unknown as MemoryEntry;
}

export function parseMemoryMarkdown(text: string, scope: MemoryScope,
  layer: MemoryLayer = scope === 'global' ? 'personal-style' : 'project-knowledge'): MemoryEntry[] {
  return parseMarkdown(text, scope, layer);
}

function parseMarkdown(text: string, scope: MemoryScope,
  layer: MemoryLayer = scope === 'global' ? 'personal-style' : 'project-knowledge',
  legacy = false, spans?: Map<string, [number, number][]>): MemoryEntry[] {
  const entries: MemoryEntry[] = [];
  let kind: MemoryKind = scope === 'global' ? 'preference' : 'convention';
  let current: { kind: MemoryKind; text: string[]; trigger?: string; start: number; end: number } | null = null;
  let prose: string[] = [];
  const flushProse = () => {
    const raw = prose.join('\n').trim(); prose = [];
    if (!raw.trim()) return;
    const now = new Date().toISOString();
    for (const part of splitMemoryText(raw)) if (part.trim()) {
      entries.push({ id: memoryEntryId(scope, 'convention', part), scope, layer, kind: 'convention', text: part,
        tags: ['legacy'], confidence: 1, status: 'active', origin: 'legacy', createdAt: now, updatedAt: now });
    }
  };
  const flush = () => {
    if (!current) return;
    const body = normalizeMemoryText(current.text.join('\n'));
    const trigger = current.trigger ? normalizeMemoryTrigger(current.trigger) : '';
    if (body) {
      const now = new Date().toISOString();
      if (!legacy && Buffer.byteLength(body) > MEMORY_LIMITS.entryBytes) throw Error('MEMORY_SIZE');
      for (const part of legacy ? splitMemoryText(body) : [body]) if (part.trim()) {
        const id = memoryEntryId(scope, current.kind, part, trigger);
        entries.push({ id, scope, layer, kind: current.kind, text: part, ...(trigger ? { trigger } : {}), tags: [current.kind],
          confidence: 1, status: 'active', origin: 'user', createdAt: now, updatedAt: now });
        if (spans && part === body) {
          const ranges = spans.get(id) ?? []; ranges.push([current.start, current.end]); spans.set(id, ranges);
        }
      }
    }
    current = null;
  };
  const managedHeader = text.trimStart().startsWith(TITLES[scope]);
  for (const match of text.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)) {
    if (!match[0]) continue;
    const line = match[0].replace(/[\r\n]+$/, ''), start = match.index!, end = start + match[0].length;
    if (managedHeader && (line === TITLES[scope] || line === NOTES[scope])) { flush(); flushProse(); continue; }
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading && KIND_BY_HEADING.has(heading[1].trim())) {
      flush(); flushProse();
      kind = KIND_BY_HEADING.get(heading[1].trim())!;
      continue;
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet && !/^\s{2,}/.test(line)) {
      flush(); flushProse();
      current = { kind, text: [bullet[1].trim()], start, end };
      continue;
    }
    if (current && (!line.trim() || /^\s/.test(line))) {
      // `>` 是新格式；`-`/`*` 兼容旧文件。正文续行统一缩进两格，因此不会与条目起始混淆。
      const trigger = /^\s{2,}[>*\-]\s*适用[:：]\s*(.+)$/.exec(line);
      if (line.trim()) current.end = end;
      if (trigger) current.trigger = trigger[1].trim();
      else if (line.trim()) current.text.push(line.trim());
    } else { flush(); prose.push(line); }
  }
  flush(); flushProse();
  if (entries.length > (scope === 'global' ? MEMORY_LIMITS.globalEntries : MEMORY_LIMITS.projectEntries))
    throw Error('MEMORY_CAPACITY: 请先归档并移除不再使用的条目');
  return entries;
}

/** 旧段落的展示切片按 UTF-8 计量；原 Markdown 单独按原字节保存。 */
export function splitMemoryText(text: string): string[] {
  const chunks: string[] = [];
  let part = '', size = 0;
  for (const char of text) {
    const bytes = Buffer.byteLength(char);
    if (size + bytes > MEMORY_LIMITS.entryBytes) { chunks.push(part); part = ''; size = 0; }
    part += char; size += bytes;
  }
  if (part) chunks.push(part);
  return chunks;
}

export function renderGroups(entries: MemoryEntry[]): string {
  const groups = new Map<MemoryKind, MemoryEntry[]>();
  for (const entry of entries) {
    const list = groups.get(entry.kind) ?? [];
    list.push(entry); groups.set(entry.kind, list);
  }
  const blocks = [...groups.entries()].map(([kind, list]) => {
    const lines = list.map(entry => {
      const [first, ...rest] = (normalizeMemoryText(entry.text) || entry.text.trim()).split('\n');
      const body = [`- ${first}`, ...rest.map(line => `  ${line}`)];
      const trigger = entry.trigger ? normalizeMemoryTrigger(entry.trigger) : '';
      if (trigger) body.push(`  > 适用：${trigger}`);
      return body.join('\n');
    });
    return `## ${HEADINGS[kind]}\n\n${lines.join('\n')}`;
  });
  return blocks.join('\n\n');
}

export function renderMemoryMarkdown(entries: MemoryEntry[], scope: MemoryScope): string {
  return `${TITLES[scope]}\n\n${NOTES[scope]}\n\n${renderGroups(entries)}\n`;
}

const bodyId = (e: MemoryEntry) => memoryEntryId(e.scope, e.kind, e.text, e.trigger);

function reconciledReview(doc: MemoryDocument, scope: MemoryScope): MemoryFileReview {
  if (doc.truncated) throw Error('MEMORY_CAPACITY: 请先归档过量的条目');
  const { meta } = doc;
  const text = doc.missingMarkdown && meta ? renderMemoryMarkdown(meta.entries, scope) : doc.text;
  if (doc.missingMarkdown && contentHash(text) !== meta?.contentHash) throw Error('MEMORY_STALE: 正文缺失，请从备份恢复原文');
  const ids = new Set(doc.entries.map(bodyId));
  const metadataOnly = doc.reconciliation && !doc.missingMarkdown ? meta?.entries.filter(e => !ids.has(bodyId(e))) : undefined;
  const pending = doc.entries.filter(e => e.status === 'pending' && (!doc.reconciliation ||
    !meta?.entries.some(old => old.status === 'pending' && bodyId(old) === bodyId(e))))
    .map(({ id, text, trigger, supersedes }) => ({ id, text, trigger, supersedes }));
  return { hash: contentHash(doc.text), revision: meta?.revision ?? 0, text,
    ...(pending.length ? { pending } : {}), ...(metadataOnly?.length ? { metadataOnly } : {}) };
}

async function readText(file: string, maxBytes: number, allowSymlink = false): Promise<string | null> {
  try {
    if (!allowSymlink) {
      const stat = await fs.lstat(file);
      if (stat.isSymbolicLink()) throw Error('MEMORY_SYMLINK');
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(await readBounded(file, maxBytes));
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

async function writeText(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const folder = await fs.lstat(path.dirname(file));
  if (folder.isSymbolicLink() || !folder.isDirectory()) throw Error('MEMORY_DIRECTORY');
  await atomicText(file, text);
}

export async function readGlobalStyle(home = homeDirectory(), fallback = ''): Promise<{ text: string; exists: boolean; path: string; hash: string; usedDefault: boolean }> {
  const file = globalStylePath(home), text = await readText(file, 64 * 1024, true);
  const body = text?.trim() || fallback.trim();
  return { text: body, exists: text !== null, path: file, hash: contentHash(body), usedDefault: text === null && Boolean(fallback) };
}

async function globalStyleLease(home: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  await fs.mkdir(home, { recursive: true, mode: 0o700 });
  return new ResourceLocks(home).acquireTransaction('global-style', signal);
}

export async function writeGlobalStyle(home: string, text: string, expectedHash?: string, signal?: AbortSignal) {
  const stored = text.trimEnd() + '\n';
  if (text.includes('\0') || Math.max(Buffer.byteLength(text), Buffer.byteLength(stored)) > 64 * 1024) throw Error('MEMORY_SIZE');
  const lease = await globalStyleLease(home, signal);
  try {
    const current = await readGlobalStyle(home, DEFAULT_GLOBAL_MEMORY);
    if (expectedHash === undefined ? current.exists : expectedHash !== current.hash) throw Error('MEMORY_STALE');
    signal?.throwIfAborted();
    await writeText(current.path, stored);
    return await readGlobalStyle(home, DEFAULT_GLOBAL_MEMORY);
  } finally { await lease.release(); }
}

/** A single Markdown+metadata store for project knowledge or extended global memory. */
export class MemoryFileStore {
  constructor(readonly root: string, readonly scope: MemoryScope, readonly file: string,
    readonly metaFile: string, readonly maxBytes: number) {}

  async read(): Promise<MemoryDocument> {
    const text = await readText(this.file, this.maxBytes);
    const meta = await this.readMeta();
    if (text === null) return { path: this.file, text: '', entries: [], meta, exists: Boolean(meta), truncated: false,
      ...(meta ? { reconciliation: 'needed' as const, missingMarkdown: true as const } : {}) };
    const mismatch = !meta || meta.contentHash !== contentHash(text);
    let entries: MemoryEntry[], truncated = false;
    try { entries = meta && !mismatch ? meta.entries : this.parseEdit(text, meta?.entries ?? [], true, true); }
    catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('MEMORY_CAPACITY')) throw error;
      entries = []; truncated = true; // 原文可供用户归档；超限文件不得部分注入或自动写回。
    }
    return { path: this.file, text, entries, meta, exists: true, truncated,
      ...(mismatch ? { reconciliation: 'needed' as const } : {}) };
  }

  private parseEdit(text: string, previous: MemoryEntry[], unconfirmed: boolean, legacy: boolean): MemoryEntry[] {
    const indexed = new Map<string, MemoryEntry[]>();
    for (const entry of previous) {
      const key = bodyId(entry);
      const bucket = indexed.get(key) ?? []; bucket.push(entry); indexed.set(key, bucket);
    }
    return parseMarkdown(text, this.scope, undefined, legacy).map(e => {
      const bucket = indexed.get(e.id) ?? [];
      const exact = bucket.filter(old => old.text === e.text && old.trigger === e.trigger);
      const matches = exact.length ? exact : bucket;
      const old = matches.find(item => item.status === 'rejected' || item.status === 'stale') ??
        matches.find(item => item.status === 'pending') ?? matches[0];
      if (!old) return unconfirmed ? { ...e, status: 'pending' } : e;
      if (exact.length) return old;
      return { ...old, text: e.text, trigger: e.trigger, origin: 'user', updatedAt: e.updatedAt,
        status: old.status === 'active' && unconfirmed ? 'pending' : old.status };
    });
  }

  private async readMeta(): Promise<MemoryMeta | null> {
    const text = await readText(this.metaFile, this.maxBytes + 256 * 1024);
    if (text === null) return null;
    try {
      const value = JSON.parse(text) as MemoryMeta;
      if (!value || value.schemaVersion !== MEMORY_SCHEMA_VERSION || value.scope !== this.scope ||
        !Number.isSafeInteger(value.revision) || value.revision < 0 || !Array.isArray(value.entries) ||
        value.entries.length > (this.scope === 'global' ? MEMORY_LIMITS.globalEntries : MEMORY_LIMITS.projectEntries) ||
        typeof value.contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(value.contentHash)) throw Error('MEMORY_METADATA');
      return { ...value, entries: value.entries.map(entry => validateMemoryEntry(entry, this.scope)) };
    } catch { throw Error('MEMORY_METADATA: 请先从备份恢复元数据'); }
  }

  private async transaction(change: (current: MemoryDocument) => MemoryEntry[] | undefined, revision?: number,
    expectedHash?: string, markdown?: string): Promise<MemoryDocument> {
    const lease = await new ResourceLocks(this.root).acquireTransaction(this.scope === 'project' ? 'project-memory' : 'global-memory');
    try {
      const current = await this.read();
      if (markdown !== undefined && current.exists && (revision === undefined || expectedHash === undefined) ||
        revision !== undefined && revision !== (current.meta?.revision ?? 0) ||
        expectedHash !== undefined && expectedHash !== contentHash(current.text) ||
        current.reconciliation && expectedHash === undefined) throw Error('MEMORY_STALE: 请重新读取并核对项目记忆');
      const next = change(current);
      if (!next) return current;
      const text = markdown ?? this.structuredText(current, next);
      return await this.persist(next, (current.meta?.revision ?? 0) + 1, text);
    } finally { await lease.release(); }
  }

  private structuredText(current: MemoryDocument, entries: MemoryEntry[]): string {
    if (!current.exists || current.text === renderMemoryMarkdown(current.entries, this.scope))
      return renderMemoryMarkdown(entries, this.scope);
    // 非标准排版只追加新分组，或撤回可精确匹配的分组，绝不从条目重绘手写段落。
    const bodies = (list: MemoryEntry[]) => JSON.stringify(list.map(e => [e.kind, e.text, e.trigger ?? '']));
    const before = current.entries;
    if (entries.length >= before.length && bodies(entries.slice(0, before.length)) === bodies(before)) {
      if (entries.length === before.length) return current.text;
      const text = current.text + '\n\n' + renderGroups(entries.slice(before.length)) + '\n';
      if (bodies(parseMarkdown(text, this.scope, undefined, true)) === bodies(entries)) return text;
    } else if (entries.length + 1 === before.length) {
      const removed = before.find(e => !entries.some(other => other.id === e.id));
      if (removed) {
        const block = '\n\n' + renderGroups([removed]) + '\n', at = current.text.indexOf(block);
        const spans = new Map<string, [number, number][]>();
        parseMarkdown(current.text, this.scope, undefined, true, spans);
        const ranges = spans.get(bodyId(removed)) ?? [];
        if (ranges.length === 1) {
          const [start, end] = at >= 0 && at === current.text.lastIndexOf(block) ? [at, at + block.length] : ranges[0];
          const text = current.text.slice(0, start) + current.text.slice(end);
          if (bodies(parseMarkdown(text, this.scope, undefined, true)) === bodies(entries)) return text;
        }
      }
    }
    throw Error('MEMORY_STALE: 无法无损修改手写排版，请从记忆编辑器复核原文');
  }

  private async persist(entries: MemoryEntry[], revision: number, text: string): Promise<MemoryDocument> {
    if (entries.length > (this.scope === 'global' ? MEMORY_LIMITS.globalEntries : MEMORY_LIMITS.projectEntries))
      throw Error('MEMORY_CAPACITY: 请先归档并移除不再使用的条目');
    const clean = entries.map(entry => validateMemoryEntry(entry, this.scope));
    if (text.includes('\0') || Buffer.byteLength(text) > this.maxBytes) throw Error('MEMORY_SIZE');
    const meta: MemoryMeta = { schemaVersion: MEMORY_SCHEMA_VERSION, revision,
      scope: this.scope, contentHash: contentHash(text), updatedAt: new Date().toISOString(), entries: clean };
    const json = JSON.stringify(meta, null, 2) + '\n';
    if (Buffer.byteLength(json) > this.maxBytes + 256 * 1024) throw Error('MEMORY_SIZE');
    // 先写状态。若正文未写成，读者只见待协调的旧正文，不会把未确认条目当成已授权知识。
    await writeText(this.metaFile, json);
    await writeText(this.file, text);
    return { path: this.file, text, entries: clean, meta, exists: true, truncated: false };
  }

  write(entries: MemoryEntry[], revision?: number, expectedHash?: string): Promise<MemoryDocument> {
    return this.transaction(() => entries, revision, expectedHash);
  }

  previewMarkdown(current: MemoryDocument): MemoryFileReview {
    return reconciledReview(current, this.scope);
  }

  reviewMarkdown(review: MemoryFileReview): Promise<MemoryDocument> {
    return this.saveMarkdown(review.text, review.revision, review.hash, review);
  }

  writeMarkdown(text: string, revision?: number, expectedHash?: string): Promise<MemoryDocument> {
    return this.saveMarkdown(text, revision, expectedHash);
  }

  private saveMarkdown(text: string, revision?: number, expectedHash?: string, review?: MemoryFileReview): Promise<MemoryDocument> {
    if (text.includes('\0') || Buffer.byteLength(text) > this.maxBytes) return Promise.reject(Error('MEMORY_SIZE'));
    return this.transaction(current => {
      if (review && stableHash(this.previewMarkdown(current)) !== stableHash(review)) throw Error('MEMORY_STALE');
      if (current.missingMarkdown && current.meta) {
        if (contentHash(text) !== current.meta.contentHash) throw Error('MEMORY_STALE: 正文缺失，须恢复与元数据匹配的原文');
        return current.meta.entries;
      }
      if (current.reconciliation && current.meta && !review)
        throw Error('MEMORY_STALE: 正文与元数据不一致，请先复核两份内容');
      const entries = this.parseEdit(text, current.entries, current.reconciliation === 'needed' && !review, text === current.text);
      const confirm = review?.pending?.map(e => e.id) ?? [];
      if (!confirm.length) return entries;
      const approvals = confirm.map(id => {
        const matches = entries.filter(e => e.id === id);
        if (matches.length !== 1 || matches[0].status !== 'pending') throw Error('MEMORY_STALE');
        return { ...matches[0], origin: 'user' as const, status: 'active' as const, updatedAt: new Date().toISOString() };
      });
      return mergeEntries(entries, approvals);
    }, revision, expectedHash, text);
  }

  append(entries: MemoryEntry[]): Promise<MemoryDocument> {
    return this.transaction(current => mergeEntries(current.entries, entries));
  }

  async appendExtracted(entry: MemoryEntry): Promise<MemoryEntry | undefined> {
    let created: MemoryEntry | undefined;
    await this.transaction(current => {
      const merged = mergeEntries(current.entries, [entry]);
      if (merged.length === current.entries.length) return undefined;
      created = merged[merged.length - 1];
      return merged;
    });
    return created;
  }

  async undoExtracted(id: string, entryHash: string | undefined, revision?: number): Promise<{ document: MemoryDocument; removed: boolean }> {
    let removed = false;
    const document = await this.transaction(current => {
      const matches = current.entries.filter(e => e.id === id);
      if (matches.length !== 1 || matches[0].origin !== 'auto' || !entryHash || stableHash(matches[0]) !== entryHash) return undefined;
      removed = true;
      return current.entries.filter(e => e.id !== id);
    }, revision);
    return { document, removed };
  }

  remove(id: string): Promise<MemoryDocument> {
    return this.transaction(current => current.entries.filter(entry => entry.id !== id));
  }
}

export function projectStore(root: string): MemoryFileStore {
  return new MemoryFileStore(root, 'project', projectMemoryPath(root), projectMetaPath(root), MEMORY_LIMITS.projectStoreBytes);
}

export function globalExtendedStore(home = homeDirectory()): MemoryFileStore {
  return new MemoryFileStore(home, 'global', globalExtendedPath(home), globalExtendedMetaPath(home), MEMORY_LIMITS.globalStoreBytes);
}

async function appendAuditLocked(root: string, event: Record<string, unknown>): Promise<void> {
  const limit = 1024 * 1024, file = auditPath(root);
  await managedDirectory(root, ['.quallens', 'agent', 'memory'], true);
  const existing = await readText(file, limit) ?? '';
  const lines = existing.split('\n').filter(Boolean);
  if (lines.length && !existing.endsWith('\n')) {
    // 兼容旧版从字节上限截断的尾行，有效的无换行记录仍保留。
    try { JSON.parse(lines[lines.length - 1]); } catch { lines.pop(); }
  }
  lines.push(JSON.stringify({ schemaVersion: 1, at: new Date().toISOString(), ...event,
    text: typeof event.text === 'string' ? redact(event.text).slice(0, 2000) : undefined }));
  let bytes = 0, start = lines.length;
  while (start > 0 && lines.length - start < 2000) {
    const size = Buffer.byteLength(lines[start - 1]) + 1;
    if (size > limit - bytes) break;
    bytes += size; start--;
  }
  if (start === lines.length) throw Error('MEMORY_SIZE');
  await atomicText(file, lines.slice(start).join('\n') + '\n');
}

export async function appendAudit(root: string, event: Record<string, unknown>): Promise<void> {
  const lease = await new ResourceLocks(root).acquireTransaction('memory-audit');
  try { await appendAuditLocked(root, event); } finally { await lease.release(); }
}

export async function readAudit(root: string, limit = 100): Promise<Record<string, unknown>[]> {
  try {
    const text = (await readBounded(auditPath(root), 1024 * 1024)).toString('utf8');
    return text.split('\n').filter(Boolean).slice(-Math.max(1, Math.min(limit, 1000))).flatMap(line => {
      try { return [JSON.parse(line) as Record<string, unknown>]; } catch { return []; }
    });
  } catch { return []; }
}

export interface ExtractionUndoPreview {
  id: string; scope: MemoryScope; entryHash: string; revision: number; eventHash: string;
}

function lastExtractionEvent(events: Record<string, unknown>[]) {
  for (let i = events.length - 1; i >= 0; i--)
    if (['extract-entry', 'extract-merged', 'undo'].includes(String(events[i].event))) return events[i];
  return undefined;
}

export async function previewExtractionUndo(root: string, events: Record<string, unknown>[]): Promise<ExtractionUndoPreview | undefined> {
  const last = lastExtractionEvent(events);
  if (last?.event !== 'extract-entry' || typeof last.entryId !== 'string' || typeof last.entryHash !== 'string' ||
    (last.scope !== 'project' && last.scope !== 'global')) return undefined;
  const doc = await (last.scope === 'project' ? projectStore(root) : globalExtendedStore()).read();
  if (doc.reconciliation || !doc.meta || !doc.entries.some(e => e.origin === 'auto' && e.id === last.entryId && stableHash(e) === last.entryHash))
    return undefined;
  return { id: last.entryId, scope: last.scope, entryHash: last.entryHash, revision: doc.meta.revision, eventHash: stableHash(last) };
}

export async function undoLastExtraction(root: string, scope: MemoryScope, id: string, preview?: ExtractionUndoPreview) {
  const store = scope === 'project' ? projectStore(root) : globalExtendedStore();
  const lease = await new ResourceLocks(root).acquireTransaction('memory-audit');
  try {
    const last = lastExtractionEvent(await readAudit(root));
    if (!preview || preview.scope !== scope || preview.id !== id || !last || preview.eventHash !== stableHash(last))
      return { document: await store.read(), removed: false };
    const result = await store.undoExtracted(id, preview.entryHash, preview.revision);
    if (result.removed) await appendAuditLocked(root, { event: 'undo', entryId: id, scope });
    return result;
  } finally { await lease.release(); }
}

/** Ensure the canonical personal-style file exists without rewriting user content. */
export async function ensureGlobalStyle(home: string, defaultText: string): Promise<{ created: boolean; path: string }> {
  const file = globalStylePath(home);
  const lease = await globalStyleLease(home);
  try {
    try { await fs.lstat(file); return { created: false, path: file }; }
    catch (error) { if (!isMissing(error)) throw error; }
    await writeText(file, defaultText.trimEnd() + '\n');
    return { created: true, path: file };
  } finally { await lease.release(); }
}

export async function listMemoryFiles(root: string, home = homeDirectory()): Promise<{ global: string; project: string }> {
  return { global: globalStylePath(home), project: projectMemoryPath(root) };
}
