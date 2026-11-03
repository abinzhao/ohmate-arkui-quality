import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { contentHash, stableHash } from '@ohmate/contracts';
import { isMissing, managedDirectory, readBounded, atomicText } from '../storage/files.js';
import { ResourceLocks } from '../storage/locks.js';
import { assertNoOhmateTable, validateMcpSection } from './host-toml.js';
import { syncParent } from './tree.js';

interface HostReceipt { schemaVersion: 1; revision: number; section: string | null; createdFile: boolean; transactionId?: string }
export interface HostConfigPlan {
  revision: number; beforeHash: string | null; afterHash: string | null; offset: number; mode: number;
  removed: string; inserted: string; requested: string | null; after: HostReceipt; identity: string;
}
interface Journal { id: string; plan: HostConfigPlan; identity: string }
const empty = (): HostReceipt => ({ schemaVersion: 1, revision: 0, section: null, createdFile: false });
const hash = (text: string | null) => text === null ? null : contentHash(text);
function receipt(raw: HostReceipt): HostReceipt {
  if (!raw || raw.schemaVersion !== 1 || !Number.isSafeInteger(raw.revision) || raw.revision < 0 ||
    typeof raw.createdFile !== 'boolean' || raw.section !== null && typeof raw.section !== 'string' ||
    Object.keys(raw).some(k => !['schemaVersion', 'revision', 'section', 'createdFile', 'transactionId'].includes(k)) ||
    raw.transactionId !== undefined && !/^[a-f0-9-]{36}$/.test(raw.transactionId)) throw Error('HOST_STATE');
  if (raw.section !== null) validateMcpSection(raw.section.replace(/^\n/, ''));
  return raw;
}
function validatePlan(plan: HostConfigPlan): void {
  const { identity, ...body } = plan;
  if (stableHash(body) !== identity || !/^[a-f0-9]{64}$/.test(identity) ||
    [plan.beforeHash, plan.afterHash].some(h => h !== null && !/^[a-f0-9]{64}$/.test(h)) ||
    !Number.isSafeInteger(plan.offset) || plan.offset < 0 || !Number.isInteger(plan.mode) || plan.mode < 0 || plan.mode > 0o777 ||
    typeof plan.removed !== 'string' ||
    typeof plan.inserted !== 'string') throw Error('HOST_STALE');
  receipt(plan.after);
  if (plan.removed) validateMcpSection(plan.removed.replace(/^\n/, ''));
  if (plan.inserted) validateMcpSection(plan.inserted.replace(/^\n/, ''));
}
/** 单一Codex工程配置段事务。不保存共享文件的其他正文或凭据，收据只拥有本段字节。 */
export class HostConfigStore {
  constructor(readonly root: string, private readonly options: { checkpoint?: (point: string) => void | Promise<void> } = {}) {}
  private folder(create = false) { return managedDirectory(this.root, ['.ohmate', 'agent', 'host-config'], create); }
  private async read(): Promise<string | null> {
    try {
      const folder = await managedDirectory(this.root, ['.codex']);
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readBounded(path.join(folder, 'config.toml'), 256 * 1024));
    } catch (error) { if (isMissing(error)) return null; throw error; }
  }
  async list(): Promise<HostReceipt> {
    try { return receipt(JSON.parse((await readBounded(path.join(await this.folder(), 'state.json'), 32768)).toString('utf8'))); }
    catch (error) { if (isMissing(error)) return empty(); throw error; }
  }
  async preview(requested: string | null): Promise<HostConfigPlan> {
    try { await fs.lstat(path.join(await this.folder(), 'transaction.json')); throw Error('HOST_RECOVERY_REQUIRED'); }
    catch (error) { if (!isMissing(error)) throw error; }
    if (requested !== null) validateMcpSection(requested);
    const current = await this.read(), state = await this.list(), removed = state.section ?? '';
    const text = current ?? '', offset = removed ? text.indexOf(removed) : text.length;
    if (removed && (offset < 0 || text.indexOf(removed, offset + 1) !== -1)) throw Error('HOST_CONFLICT');
    if (!removed && requested === null) throw Error('HOST_NOT_INSTALLED');
    const outside = text.slice(0, offset) + text.slice(offset + removed.length);
    assertNoOhmateTable(outside);
    const inserted = requested === null ? '' : (offset > 0 && outside[offset - 1] !== '\n' ? '\n' : '') + requested;
    const afterText = outside.slice(0, offset) + inserted + outside.slice(offset);
    const createdFile = state.section !== null ? state.createdFile : current === null;
    const next: HostReceipt = { schemaVersion: 1, revision: state.revision + 1,
      section: requested === null ? null : inserted, createdFile: requested !== null && createdFile };
    const mode = current === null ? 0o600 : (await fs.lstat(path.join(await managedDirectory(this.root, ['.codex']), 'config.toml'))).mode & 0o777;
    const plan = { revision: state.revision, beforeHash: hash(current), mode,
      afterHash: !afterText && createdFile && requested === null ? null : hash(afterText),
      offset, removed, inserted, requested, after: next };
    return { ...plan, identity: stableHash(plan) };
  }
  private stage(id: string, folder: string): string { return path.join(folder, `.ohmate-host-${id}.tmp`); }
  private async write(text: string | null, transaction: Journal, notify = false): Promise<void> {
    const file = path.join(await managedDirectory(this.root, ['.codex'], true), 'config.toml');
    if (text === null) { await fs.unlink(file); await syncParent(file); return; }
    const stage = this.stage(transaction.id, path.dirname(file)), handle = await fs.open(stage, 'wx', 0o600);
    try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
    await syncParent(stage);
    if (notify) await this.options.checkpoint?.('staged');
    if (notify && hash(await this.read()) !== transaction.plan.beforeHash) throw Error('HOST_STALE');
    await fs.chmod(stage, transaction.plan.mode);
    await fs.rename(stage, file); await syncParent(file);
  }
  async apply(raw: HostConfigPlan, signal: AbortSignal): Promise<HostReceipt> {
    signal.throwIfAborted(); validatePlan(raw);
    const plan = structuredClone(raw), lease = await new ResourceLocks(this.root).acquire(['host-config'], signal);
    let transaction: Journal | undefined;
    try {
      if ((await this.preview(plan.requested)).identity !== plan.identity) throw Error('HOST_STALE');
      const id = randomUUID(), data = { id, plan };
      transaction = { ...data, identity: stableHash(data) };
      await atomicText(path.join(await this.folder(true), 'transaction.json'), JSON.stringify(transaction));
      await this.options.checkpoint?.('intent'); signal.throwIfAborted();
      const current = await this.read();
      if (hash(current) !== plan.beforeHash) throw Error('HOST_STALE');
      await this.write(this.patch(current, plan, false), transaction, true);
      await this.options.checkpoint?.('target-written'); signal.throwIfAborted();
      if (hash(await this.read()) !== plan.afterHash) throw Error('HOST_CONFLICT');
      await atomicText(path.join(await this.folder(), 'state.json'), JSON.stringify({ ...plan.after, transactionId: id }));
      await this.options.checkpoint?.('committed');
      await this.finish(transaction);
      return this.list();
    } catch (error) { if (transaction) await this.finish(transaction); throw error; }
    finally { await lease.release(); }
  }
  private patch(current: string | null, plan: HostConfigPlan, inverse: boolean): string | null {
    const before = inverse ? plan.inserted : plan.removed, after = inverse ? plan.removed : plan.inserted;
    const expected = inverse ? plan.beforeHash : plan.afterHash, text = current ?? '';
    if (text.slice(plan.offset, plan.offset + before.length) !== before) throw Error('HOST_RECOVERY_CONFLICT');
    const result = text.slice(0, plan.offset) + after + text.slice(plan.offset + before.length);
    if (expected === null) { if (result) throw Error('HOST_RECOVERY_CONFLICT'); return null; }
    if (hash(result) !== expected) throw Error('HOST_RECOVERY_CONFLICT');
    return result;
  }
  private async finish(transaction: Journal): Promise<void> {
    const state = await this.list(), plan = transaction.plan, current = await this.read(), currentHash = hash(current);
    // 中途断电可留下部分stage；仅清理本事务预期内容的前缀，不删除外来字节。
    if (currentHash !== plan.beforeHash && currentHash !== plan.afterHash) throw Error('HOST_RECOVERY_CONFLICT');
    const expected = [current, currentHash === plan.beforeHash ? this.patch(current, plan, false) : this.patch(current, plan, true)];
    const stage = this.stage(transaction.id, await managedDirectory(this.root, ['.codex'], true));
    try {
      const actual = await readBounded(stage, 256 * 1024);
      if (!expected.some(text => text !== null && Buffer.from(text).subarray(0, actual.length).equals(actual)))
        throw Error('HOST_RECOVERY_CONFLICT');
      await fs.unlink(stage); await syncParent(stage);
    } catch (error) { if (!isMissing(error)) throw error; }
    if (state.transactionId === transaction.id) {
      if (currentHash !== plan.afterHash) throw Error('HOST_RECOVERY_CONFLICT');
    } else {
      if (state.revision !== plan.revision) throw Error('HOST_RECOVERY_STATE');
      if (currentHash === plan.afterHash && currentHash !== plan.beforeHash) await this.write(this.patch(current, plan, true), transaction);
      else if (currentHash !== plan.beforeHash) throw Error('HOST_RECOVERY_CONFLICT');
    }
    const file = path.join(await this.folder(), 'transaction.json'); await fs.unlink(file); await syncParent(file);
  }
  async recover(signal: AbortSignal): Promise<void> {
    const lease = await new ResourceLocks(this.root).acquire(['host-config'], signal);
    try {
      let journal: Journal;
      try { journal = JSON.parse((await readBounded(path.join(await this.folder(), 'transaction.json'), 100 * 1024)).toString('utf8')); }
      catch (error) { if (isMissing(error)) return; throw error; }
      const { identity, ...body } = journal;
      if (stableHash(body) !== identity || !/^[a-f0-9-]{36}$/.test(journal.id)) throw Error('HOST_RECOVERY_STATE');
      validatePlan(journal.plan); await this.finish(journal);
    } finally { await lease.release(); }
  }
}
