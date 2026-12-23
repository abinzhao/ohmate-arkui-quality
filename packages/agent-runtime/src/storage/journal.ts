import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { stableHash, type InputIdentity, type RunStatus } from '@quallens/contracts';
import { redactValue } from '../providers/decision.js';
import { AgentControl } from '../session/control.js';
import { atomicText, isMissing, managedDirectory, readBounded, storageId } from './files.js';
import { ResourceLocks, type ResourceLease } from './locks.js';

type EventType = 'turn-start' | 'capabilities' | 'intent' | 'pipeline' | 'result' | 'step' | 'answer' | 'input' | 'compaction' | 'checkpoint' | 'turn-end';
interface JournalRecord {
  schemaVersion: 1; sequence: number; identity: InputIdentity; type: EventType;
  createdAt: string; previousHash: string; payload: Record<string, unknown>; hash: string;
}
export interface Recovery {
  records: JournalRecord[]; partialTail: boolean; identityMatches: boolean; status: RunStatus;
  uncertainActions: Record<string, unknown>[]; reusableObservations: Record<string, unknown>[];
  checkpointValid: boolean; sessionState: Record<string, unknown> | null;
}
const LIMIT = 8 * 1024 * 1024, RECORD_LIMIT = 1024 * 1024;
const DURABLE_THREADS = 100, EPHEMERAL_THREADS = 500;
const types: EventType[] = ['turn-start', 'capabilities', 'intent', 'pipeline', 'result', 'step', 'answer', 'input', 'compaction', 'checkpoint', 'turn-end'];
/** Messages derived from the append-only log; raw prompt/answer text is never added here. */
export interface DerivedSessionMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  callId?: string;
  status?: string;
}
export function deriveSessionMessages(records: JournalRecord[]): DerivedSessionMessage[] {
  const messages: DerivedSessionMessage[] = [];
  for (const record of records) {
    const payload = record.payload;
    if (record.type === 'turn-start' && typeof payload.prompt === 'string' && payload.prompt.trim())
      messages.push({ role: 'user', content: String(payload.promptHash ?? payload.prompt).slice(0, 500) });
    if (record.type === 'result' && typeof payload.callId === 'string')
      messages.push({ role: 'tool', content: String(payload.contentHash ?? payload.status ?? ''), callId: payload.callId,
        status: typeof payload.status === 'string' ? payload.status : undefined });
    if (record.type === 'answer' && typeof payload.textHash === 'string')
      messages.push({ role: 'assistant', content: payload.textHash,
        status: typeof payload.status === 'string' ? payload.status : undefined });
  }
  return messages;
}
/** 每次 CLI 调用或 IDE 工具请求都会产生临时线程；它们不应占用会话线程额度。 */
const ephemeralThread = (id: string) =>
  id.startsWith('external-') || id.startsWith('ide-tool-') || id.startsWith('ide-turn-');
/** 临时线程超过独立上限时按最旧回收；持锁的线程说明仍在执行，跳过。 */
async function evictOldestEphemeral(parent: string, locks: ResourceLocks): Promise<boolean> {
  const candidates: { name: string; mtime: number }[] = [];
  for (const entry of await fs.readdir(parent, { withFileTypes: true })) {
    if (!entry.isDirectory() || !ephemeralThread(entry.name)) continue;
    try {
      const stat = await fs.lstat(path.join(parent, entry.name));
      if (stat.isDirectory() && !stat.isSymbolicLink()) candidates.push({ name: entry.name, mtime: stat.mtimeMs });
    } catch { /* 已被其它进程回收。 */ }
  }
  candidates.sort((left, right) => left.mtime - right.mtime);
  for (const item of candidates) {
    let lease: ResourceLease | undefined;
    try { lease = await locks.acquire([`thread:${item.name}`]); }
    catch { continue; }
    try {
      await fs.rm(path.join(parent, item.name), { recursive: true, force: true });
      return true;
    } finally { await lease.release().catch(() => {}); }
  }
  return false;
}
async function records(file: string): Promise<{ records: JournalRecord[]; partialTail: boolean; bytes: number }> {
  let bytes: Buffer;
  try { bytes = await readBounded(file, LIMIT); }
  catch (error) { if (isMissing(error)) return { records: [], partialTail: false, bytes: 0 }; throw error; }
  const lastNewline = bytes.lastIndexOf(10), partialTail = lastNewline !== bytes.length - 1;
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, lastNewline + 1));
  const result: JournalRecord[] = [];
  const turns = new Set<string>();
  let activeIdentity = '', terminal = false;
  for (const line of text.split('\n').filter(Boolean)) {
    try {
      if (Buffer.byteLength(line) > RECORD_LIMIT) throw Error();
      const entry: JournalRecord = JSON.parse(line);
      const { hash, ...body } = entry;
      if (entry.schemaVersion !== 1 || entry.sequence !== result.length + 1 || !types.includes(entry.type) ||
        !entry.payload || typeof entry.payload !== 'object' || Array.isArray(entry.payload) ||
        entry.previousHash !== (result.at(-1)?.hash ?? '') || hash !== stableHash(body)) throw Error();
      new AgentControl(entry.identity);
      if (entry.type === 'turn-start') {
        if (turns.has(entry.identity.turnId)) throw Error();
        turns.add(entry.identity.turnId); activeIdentity = stableHash(entry.identity); terminal = false;
      } else if (!activeIdentity || activeIdentity !== stableHash(entry.identity) || terminal) throw Error();
      if (entry.type === 'turn-end') terminal = true;
      result.push(entry);
    } catch { throw Error('JOURNAL_CORRUPT: 记录完整性或版本无效，原文件保留'); }
  }
  return { records: result, partialTail, bytes: bytes.length };
}
/** 只读读取线程日志（含完整性校验），供恢复与长线程检索使用；不修改原字节。 */
export async function readThreadRecords(root: string, threadId: string):
  Promise<{ records: JournalRecord[]; partialTail: boolean }> {
  const folder = await managedDirectory(root, ['.quallens', 'agent', 'threads', storageId(threadId)]);
  const log = await records(path.join(folder, 'events.jsonl'));
  return { records: log.records, partialTail: log.partialTail };
}
export class ThreadJournal {
  private queue: Promise<unknown> = Promise.resolve();
  private closing = false;
  private broken = false;
  private started = false;
  private terminal = false;
  private constructor(readonly path: string, private readonly identity: InputIdentity, private readonly lease: ResourceLease,
    private sequence: number, private previousHash: string, private bytes: number) {}
  static async open(root: string, identity: InputIdentity, signal?: AbortSignal): Promise<ThreadJournal> {
    new AgentControl(identity);
    const locks = new ResourceLocks(root), lease = await locks.acquire([`thread:${identity.threadId}`], signal);
    try {
      const catalogLease = await locks.acquireTransaction('thread-catalog', signal);
      let folder: string;
      try {
        const parent = await managedDirectory(root, ['.quallens', 'agent', 'threads'], true);
        let children = await fs.readdir(parent);
        if (!children.includes(identity.threadId)) {
          if (ephemeralThread(identity.threadId)) {
            if (children.filter(ephemeralThread).length >= EPHEMERAL_THREADS && await evictOldestEphemeral(parent, locks))
              children = await fs.readdir(parent);
          } else if (children.filter(name => !ephemeralThread(name)).length >= DURABLE_THREADS) {
            throw Error(`THREAD_LIMIT: 会话线程已达 ${DURABLE_THREADS} 份；请清理 ${path.join(parent)} 中不再需要的会话后重试`);
          }
        }
        folder = await managedDirectory(root, ['.quallens', 'agent', 'threads', storageId(identity.threadId)], true);
      } finally { await catalogLease.release(); }
      const file = path.join(folder, 'events.jsonl'), previous = await records(file);
      signal?.throwIfAborted();
      if (previous.partialTail) throw Error('JOURNAL_PARTIAL: 仅可只读恢复；继续请创建新线程');
      if (previous.records.some(item => item.identity.turnId === identity.turnId)) throw Error('TURN_ALREADY_RECORDED');
      return new ThreadJournal(file, structuredClone(identity), lease, previous.records.length,
        previous.records.at(-1)?.hash ?? '', previous.bytes);
    } catch (error) { await lease.release(); throw error; }
  }
  append(type: EventType, payload: Record<string, unknown>): Promise<JournalRecord> {
    if (this.closing) return Promise.reject(Error('JOURNAL_CLOSED'));
    const safe = structuredClone(redactValue(payload)) as Record<string, unknown>;
    const operation = this.queue.then(async () => {
      if (this.broken) throw Error('JOURNAL_BROKEN');
      if (this.terminal || !this.started && type !== 'turn-start' || this.started && type === 'turn-start')
        throw Error('JOURNAL_ORDER');
      const body = { schemaVersion: 1 as const, sequence: this.sequence + 1, identity: this.identity, type,
        createdAt: new Date().toISOString(), previousHash: this.previousHash, payload: safe };
      const entry = { ...body, hash: stableHash(body) }, line = JSON.stringify(entry) + '\n', bytes = Buffer.byteLength(line);
      if (bytes > RECORD_LIMIT || this.bytes + bytes > LIMIT) throw Error('JOURNAL_LIMIT');
      const handle = await fs.open(this.path, constants.O_CREAT | constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size !== this.bytes) throw Error('JOURNAL_CHANGED');
        await handle.writeFile(line); await handle.sync();
      } finally { await handle.close(); }
      this.sequence++; this.previousHash = entry.hash; this.bytes += bytes;
      this.started = true; if (type === 'turn-end') this.terminal = true;
      return entry;
    });
    this.queue = operation.catch(error => { this.broken = true; throw error; });
    // Keep rejection observed even if a caller is cancelled before awaiting append.
    void this.queue.catch(() => {});
    return operation;
  }
  async checkpoint(state: Record<string, unknown>): Promise<void> {
    const entry = await this.append('checkpoint', state);
    await atomicText(path.join(path.dirname(this.path), 'checkpoint.json'),
      JSON.stringify({ schemaVersion: 1, sequence: entry.sequence, hash: entry.hash, state: entry.payload }) + '\n');
  }
  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    try { await this.queue; } finally { await this.lease.release(); }
  }
  static async recover(root: string, threadId: string, expected?: InputIdentity,
    verifyObservation?: (observation: Record<string, unknown>) => Promise<boolean>): Promise<Recovery> {
    const folder = await managedDirectory(root, ['.quallens', 'agent', 'threads', storageId(threadId)]);
    const log = await records(path.join(folder, 'events.jsonl')), last = log.records.at(-1);
    const current = last ? log.records.filter(item => item.identity.turnId === last.identity.turnId) : [];
    const identityMatches = Boolean(expected && last && stableHash(expected) === stableHash(last.identity));
    const intents = new Map<string, Record<string, unknown>>(), completed = new Map<string, Record<string, unknown>>();
    let status: RunStatus = 'incomplete', checkpointValid = true, sessionState: Record<string, unknown> | null = null;
    for (const item of current) {
      if (item.type === 'intent') intents.set(String(item.payload.callId), item.payload);
      if (item.type === 'result' && item.payload.settled !== false) completed.set(String(item.payload.callId), item.payload);
      if (item.type === 'turn-end' && ['completed', 'incomplete', 'failed', 'cancelled'].includes(String(item.payload.status)))
        status = item.payload.status as RunStatus;
    }
    try {
      const checkpoint = JSON.parse((await readBounded(path.join(folder, 'checkpoint.json'), RECORD_LIMIT)).toString('utf8'));
      const entry = log.records[checkpoint.sequence - 1];
      checkpointValid = checkpoint.schemaVersion === 1 && entry?.type === 'checkpoint' && entry.hash === checkpoint.hash &&
        stableHash(entry.payload) === stableHash(checkpoint.state);
      if (checkpointValid && checkpoint.state && typeof checkpoint.state === 'object' &&
        !Array.isArray(checkpoint.state) && checkpoint.state.sessionState && typeof checkpoint.state.sessionState === 'object' &&
        !Array.isArray(checkpoint.state.sessionState)) sessionState = structuredClone(checkpoint.state.sessionState) as Record<string, unknown>;
    } catch (error) { if (!isMissing(error)) checkpointValid = false; }
    const uncertainActions = [...intents.entries()].filter(([id, item]) => item.effect !== 'read' && !completed.has(id)).map(([, item]) => item);
    if (status !== 'cancelled' && (log.partialTail || uncertainActions.length || !checkpointValid)) status = 'incomplete';
    const candidates = identityMatches && status !== 'cancelled' && !log.partialTail && checkpointValid
      ? [...completed.entries()].filter(([id, item]) => intents.get(id)?.effect === 'read' && item.status === 'completed').map(([, item]) => item) : [];
    // A matching request hash alone cannot prove that disk sources or device state are still current.
    const reusableObservations: Record<string, unknown>[] = [];
    if (verifyObservation) for (const candidate of candidates) if (await verifyObservation(candidate)) reusableObservations.push(candidate);
    return { records: log.records, partialTail: log.partialTail, identityMatches, status, uncertainActions, reusableObservations,
      checkpointValid, sessionState };
  }
}
