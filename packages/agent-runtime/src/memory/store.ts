import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { contentHash, stableHash } from '@quallens/contracts';
import { redact } from '@quallens/core';
import { atomicText, isMissing, managedDirectory, readBounded } from '../storage/files.js';
import { ResourceLocks } from '../storage/locks.js';
import { DEFAULT_GLOBAL_MEMORY } from './default-global-memory.js';
import { clipContext } from './relevance.js';
import { MEMORY_LIMITS, MEMORY_SCHEMA_VERSION, type MemoryDocument, type MemoryEntry, type MemoryKind,
  type MemoryLayer, type MemoryMeta, type MemoryScope, type MemoryStatus, isMemoryKind } from './types.js';
import { mergeEntries } from './merge.js';

const HEADINGS: Record<MemoryKind, string> = {
  preference: '偏好', convention: '约定', environment: '环境与命令',
  decision: '决策', lesson: '经验', 'open-question': '待确认'
};
const KIND_BY_HEADING = new Map(Object.entries(HEADINGS).map(([kind, heading]) => [heading, kind as MemoryKind]));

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
  const entries: MemoryEntry[] = [];
  let kind: MemoryKind = scope === 'global' ? 'preference' : 'convention';
  let current: { kind: MemoryKind; text: string[]; trigger?: string } | null = null;
  const flush = () => {
    if (!current) return;
    const body = normalizeMemoryText(current.text.join('\n'));
    const trigger = current.trigger ? normalizeMemoryTrigger(current.trigger) : '';
    if (body) {
      const now = new Date().toISOString();
      entries.push({ id: memoryEntryId(scope, current.kind, body, trigger), scope, layer,
        kind: current.kind, text: body, ...(trigger ? { trigger } : {}), tags: [current.kind],
        confidence: 1, status: 'active', origin: 'user', createdAt: now, updatedAt: now });
    }
    current = null;
  };
  for (const line of text.split('\n')) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      flush();
      kind = KIND_BY_HEADING.get(heading[1].trim()) ?? kind;
      continue;
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet && !/^\s{2,}/.test(line)) {
      flush();
      current = { kind, text: [bullet[1].trim()] };
      continue;
    }
    if (current) {
      // `>` 是新格式；`-`/`*` 兼容旧文件。正文续行统一缩进两格，因此不会与条目起始混淆。
      const trigger = /^\s{2,}[>*\-]\s*适用[:：]\s*(.+)$/.exec(line);
      if (trigger) current.trigger = trigger[1].trim();
      else if (line.trim()) current.text.push(line.trim());
    }
  }
  flush();
  // 纯文本旧记忆整体保留；受管文件只有标题/说明或空分组时不生成“标题即记忆”的伪条目。
  if (!entries.length && text.trim()) {
    const body = normalizeMemoryText(text.split('\n')
      .filter(line => !/^#{1,6}\s/.test(line) && !/^>\s?/.test(line)).join('\n')).slice(0, MEMORY_LIMITS.entryBytes);
    if (body) {
      const now = new Date().toISOString();
      entries.push({ id: memoryEntryId(scope, 'convention', body), scope, layer, kind: 'convention', text: body,
        tags: ['legacy'], confidence: 1, status: 'active', origin: 'user', createdAt: now, updatedAt: now });
    }
  }
  return entries.slice(0, scope === 'global' ? MEMORY_LIMITS.globalEntries : MEMORY_LIMITS.projectEntries);
}

export function renderMemoryMarkdown(entries: MemoryEntry[], scope: MemoryScope): string {
  const title = scope === 'global' ? '# QualLens 全局记忆（扩展）' : '# QualLens 项目记忆';
  const note = scope === 'global'
    ? '> 机器级扩展记忆；个人风格核心在 ~/.agents/AGENTS.md。可直接编辑。'
    : '> 项目级记忆；团队法则在项目 AGENTS.md，本文件是项目知识补充。可直接编辑。';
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
  return `${title}\n\n${note}\n\n${blocks.join('\n\n')}\n`;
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
    if (expectedHash !== undefined && expectedHash !== current.hash) throw Error('MEMORY_STALE');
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
    if (text === null) return { path: this.file, text: '', entries: [], meta: null, exists: false, truncated: false };
    const meta = await this.readMeta();
    const entries = meta?.entries ?? parseMemoryMarkdown(text, this.scope);
    return { path: this.file, text, entries, meta, exists: true, truncated: Buffer.byteLength(text) >= this.maxBytes };
  }

  private async readMeta(): Promise<MemoryMeta | null> {
    const text = await readText(this.metaFile, this.maxBytes + 64 * 1024);
    if (text === null) return null;
    try {
      const value = JSON.parse(text) as MemoryMeta;
      if (!value || value.schemaVersion !== MEMORY_SCHEMA_VERSION || value.scope !== this.scope ||
        !Number.isSafeInteger(value.revision) || value.revision < 0 || !Array.isArray(value.entries) ||
        value.entries.length > (this.scope === 'global' ? MEMORY_LIMITS.globalEntries : MEMORY_LIMITS.projectEntries)) return null;
      return { ...value, entries: value.entries.map(entry => validateMemoryEntry(entry, this.scope)) };
    } catch { return null; }
  }

  async write(entries: MemoryEntry[], revision?: number): Promise<MemoryDocument> {
    const clean = entries.slice(0, this.scope === 'global' ? MEMORY_LIMITS.globalEntries : MEMORY_LIMITS.projectEntries)
      .map(entry => validateMemoryEntry(entry, this.scope));
    const text = renderMemoryMarkdown(clean, this.scope);
    if (Buffer.byteLength(text) > this.maxBytes) throw Error('MEMORY_SIZE');
    const meta: MemoryMeta = { schemaVersion: MEMORY_SCHEMA_VERSION, revision: (revision ?? (await this.read()).meta?.revision ?? 0) + 1,
      scope: this.scope, contentHash: contentHash(text), updatedAt: new Date().toISOString(), entries: clean };
    await writeText(this.file, text);
    await writeText(this.metaFile, JSON.stringify(meta, null, 2) + '\n');
    return { path: this.file, text, entries: clean, meta, exists: true, truncated: false };
  }

  async append(entries: MemoryEntry[]): Promise<MemoryDocument> {
    const current = await this.read();
    const merged = mergeEntries(current.entries, entries);
    return this.write(merged, current.meta?.revision ?? 0);
  }

  async remove(id: string): Promise<MemoryDocument> {
    const current = await this.read();
    return this.write(current.entries.filter(entry => entry.id !== id), current.meta?.revision ?? 0);
  }
}

export function projectStore(root: string): MemoryFileStore {
  return new MemoryFileStore(root, 'project', projectMemoryPath(root), projectMetaPath(root), MEMORY_LIMITS.projectStoreBytes);
}

export function globalExtendedStore(home = homeDirectory()): MemoryFileStore {
  return new MemoryFileStore(home, 'global', globalExtendedPath(home), globalExtendedMetaPath(home), MEMORY_LIMITS.globalStoreBytes);
}

export async function appendAudit(root: string, event: Record<string, unknown>): Promise<void> {
  const file = auditPath(root);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  let existing = '';
  try { existing = (await readBounded(file, 1024 * 1024)).toString('utf8'); } catch { /* new audit */ }
  const line = JSON.stringify({ schemaVersion: 1, at: new Date().toISOString(), ...event,
    text: typeof event.text === 'string' ? redact(event.text).slice(0, 2000) : undefined }) + '\n';
  const lines = existing.split('\n').filter(Boolean);
  const bounded = [...lines.slice(-1999), line.trimEnd()].join('\n') + '\n';
  await atomicText(file, clipContext(bounded, 1024 * 1024));
}

export async function readAudit(root: string, limit = 100): Promise<Record<string, unknown>[]> {
  try {
    const text = (await readBounded(auditPath(root), 1024 * 1024)).toString('utf8');
    return text.split('\n').filter(Boolean).slice(-Math.max(1, Math.min(limit, 1000))).flatMap(line => {
      try { return [JSON.parse(line) as Record<string, unknown>]; } catch { return []; }
    });
  } catch { return []; }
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
