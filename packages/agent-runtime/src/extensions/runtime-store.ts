import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { stableHash } from '@ohmate/contracts';
import { ProcessRunner } from '@ohmate/toolchain';
import { isMissing, managedDirectory, readBounded, atomicText } from '../storage/files.js';
import { ResourceLocks } from '../storage/locks.js';
import { exact } from './bundle.js';
import { syncParent } from './tree.js';
import { inspectRuntime, runtimeHash, runtimeDigest, runtimeLimit, validateRuntimeReceipt,
  type RuntimeSource, type RuntimeReceipt } from './runtime-bundle.js';

export interface RuntimeState {
  schemaVersion: 1; revision: number; active: string | null; launcherHash: string | null;
  versions: Record<string, RuntimeReceipt>; transactionId?: string;
}
export interface RuntimePlan {
  operation: 'install' | 'use' | 'remove'; home: string; revision: number;
  request: RuntimeSource | null; selected: string | null; receipt: RuntimeReceipt | null; identity: string;
}
interface Journal {
  id: string; before: RuntimeState; after: RuntimeState; request: RuntimeSource | null;
  added: string | null; identity: string;
}
const empty = (): RuntimeState => ({ schemaVersion: 1, revision: 0, active: null, launcherHash: null, versions: {} });
function validateState(raw: RuntimeState): RuntimeState {
  exact(raw, ['schemaVersion', 'revision', 'active', 'launcherHash', 'versions', 'transactionId']);
  if (raw.schemaVersion !== 1 || !Number.isSafeInteger(raw.revision) || raw.revision < 0 ||
    [raw.active, raw.launcherHash].some(h => h !== null && !runtimeHash.test(h)) ||
    raw.transactionId !== undefined && !/^[a-f0-9-]{36}$/.test(raw.transactionId) ||
    !raw.versions || Array.isArray(raw.versions) || typeof raw.versions !== 'object' ||
    Object.keys(raw.versions).length > 16) throw Error('RUNTIME_STATE');
  for (const [hash, receipt] of Object.entries(raw.versions)) {
    if (!runtimeHash.test(hash)) throw Error('RUNTIME_STATE');
    validateRuntimeReceipt(receipt);
    if (receipt.files['manifest.json'].sha256 !== hash) throw Error('RUNTIME_STATE');
  }
  if (raw.active && (!Object.hasOwn(raw.versions, raw.active) || !raw.launcherHash)) throw Error('RUNTIME_STATE');
  return raw;
}
/** 版本目录不可变；state.json是唯一启用点，现有进程/外部宿主可继续使用固定版本入口。 */
export class RuntimeStore {
  constructor(readonly home: string, private readonly options: { checkpoint?: (point: string) => void | Promise<void> } = {}) {}
  private folder(create = false): Promise<string> { return managedDirectory(this.home, ['.ohmate', 'runtime'], create); }
  async list(): Promise<RuntimeState> {
    try { return validateState(JSON.parse((await readBounded(path.join(await this.folder(), 'state.json'), 100 * 1024)).toString('utf8'))); }
    catch (error) { if (isMissing(error)) return empty(); throw error; }
  }
  private async noPending(): Promise<void> {
    try { await fs.lstat(path.join(await this.folder(), 'transaction.json')); }
    catch (error) { if (isMissing(error)) return; throw error; }
    throw Error('RUNTIME_RECOVERY_REQUIRED');
  }
  private async version(hash: string): Promise<string> {
    if (!runtimeHash.test(hash)) throw Error('RUNTIME_HASH');
    return managedDirectory(await this.folder(), ['versions', hash]);
  }
  private async verifyVersion(hash: string, receipt: RuntimeReceipt): Promise<string> {
    const source = await this.version(hash), actual = await inspectRuntime({ source, version: receipt.version, manifestHash: hash });
    if (stableHash(actual.files) !== stableHash(receipt.files)) throw Error('RUNTIME_HASH');
    return path.join(source, 'ohmate.mjs');
  }
  private async verifyLauncher(state: RuntimeState): Promise<string> {
    const launcher = path.join(await this.folder(), 'ohmate.mjs');
    if (state.launcherHash) {
      if (runtimeDigest(await readBounded(launcher, 4 * 1024 * 1024)) !== state.launcherHash) throw Error('RUNTIME_LAUNCHER_CHANGED');
    } else {
      try { await fs.lstat(launcher); }
      catch (error) { if (isMissing(error)) return launcher; throw error; }
      throw Error('RUNTIME_CONFLICT');
    }
    return launcher;
  }
  /** 不执行未知包。调用包装会先冻结一份state，再核对所选版本的全部资源。 */
  async check(): Promise<RuntimeState & { entry: string | null; launcher: string }> {
    const state = await this.list();
    const launcher = state.launcherHash ? await this.verifyLauncher(state) : path.join(path.resolve(this.home), '.ohmate/runtime/ohmate.mjs');
    const entry = state.active ? await this.verifyVersion(state.active, state.versions[state.active]) : null;
    return { ...state, entry, launcher };
  }
  private async baseline(): Promise<RuntimeState> {
    await this.noPending();
    const state = await this.list();
    // 空store预览保持无写入；有版本时核对所有受管资源，避免升级掩盖损坏。
    if (state.launcherHash) await this.verifyLauncher(state);
    else try { await this.verifyLauncher(state); } catch (error) { if (!isMissing(error)) throw error; }
    for (const [hash, receipt] of Object.entries(state.versions)) await this.verifyVersion(hash, receipt);
    return state;
  }
  async previewInstall(request: RuntimeSource): Promise<RuntimePlan> {
    const receipt = await inspectRuntime(request), state = await this.baseline();
    const normalized = { ...request, source: receipt.source };
    for (const [hash, old] of Object.entries(state.versions))
      if (old.version === receipt.version && hash !== request.manifestHash) throw Error('RUNTIME_VERSION_REUSED');
    if (!state.versions[request.manifestHash] && Object.keys(state.versions).length >= 16) throw Error('RUNTIME_STORE_LIMIT');
    try {
      const directory = await managedDirectory(await this.folder(), ['versions']);
      const entries = await fs.readdir(directory, { withFileTypes: true });
      if (entries.some(e => !e.isDirectory() || !runtimeHash.test(e.name))) throw Error('RUNTIME_CONFLICT');
      if (!entries.some(e => e.name === request.manifestHash) && entries.length >= 16) throw Error('RUNTIME_STORE_LIMIT');
      if (entries.some(e => e.name === request.manifestHash)) await this.verifyVersion(request.manifestHash, receipt);
    } catch (error) { if (!isMissing(error)) throw error; }
    const plan = { operation: 'install' as const, home: await fs.realpath(this.home), revision: state.revision,
      request: normalized, selected: request.manifestHash, receipt };
    return { ...plan, identity: stableHash(plan) };
  }
  async previewUse(hash: string): Promise<RuntimePlan> {
    const state = await this.baseline();
    if (!runtimeHash.test(hash) || !Object.hasOwn(state.versions, hash)) throw Error('RUNTIME_NOT_FOUND');
    const plan = { operation: 'use' as const, home: await fs.realpath(this.home), revision: state.revision,
      request: null, selected: hash, receipt: state.versions[hash] };
    return { ...plan, identity: stableHash(plan) };
  }
  /** 解除活动版本，不删除可能仍被外部宿主和在途任务引用的不可变目录。 */
  async previewRemove(): Promise<RuntimePlan> {
    const state = await this.baseline();
    const plan = { operation: 'remove' as const, home: await fs.realpath(this.home), revision: state.revision,
      request: null, selected: null, receipt: null };
    return { ...plan, identity: stableHash(plan) };
  }
  private async write(file: string, bytes: Buffer): Promise<void> {
    const handle = await fs.open(file, 'wx', 0o600);
    try {
      // 显式分段也使真实进程中断覆盖部分写入边界；journal先于文件创建。
      const middle = Math.floor(bytes.length / 2);
      await handle.writeFile(bytes.subarray(0, middle));
      await this.options.checkpoint?.('staging-file');
      await handle.writeFile(bytes.subarray(middle)); await handle.sync();
    } finally { await handle.close(); }
    await syncParent(file);
  }
  private async selfCheck(source: string, version: string, signal: AbortSignal): Promise<void> {
    const runner = new ProcessRunner();
    try {
      const result = await runner.run({ executable: process.execPath, args: [path.join(source, 'ohmate.mjs'), '--version'],
        cwd: source, timeoutMs: 5000, outputLimit: 8192 }, signal);
      signal.throwIfAborted();
      let value;
      try { value = JSON.parse(result.stdout); } catch { throw Error('RUNTIME_SELF_CHECK'); }
      if (result.status !== 'completed' || result.exitCode !== 0 || result.truncated ||
        value.schemaVersion !== '1.0' || value.status !== 'completed' || value.data?.version !== version)
        throw Error('RUNTIME_SELF_CHECK');
    } finally { await runner.close(); }
  }
  async apply(raw: RuntimePlan, signal: AbortSignal): Promise<RuntimeState> {
    signal.throwIfAborted();
    const plan = structuredClone(raw), { identity, ...body } = plan;
    if (!runtimeHash.test(identity) || identity !== stableHash(body) || plan.home !== await fs.realpath(this.home))
      throw Error('RUNTIME_STALE');
    const lease = await new ResourceLocks(this.home).acquire(['runtime-install'], signal);
    let journal: Journal | undefined;
    try {
      const current = plan.operation === 'install' && plan.request ? await this.previewInstall(plan.request) :
        plan.operation === 'use' && plan.selected ? await this.previewUse(plan.selected) :
          plan.operation === 'remove' ? await this.previewRemove() : null;
      if (current?.identity !== identity) throw Error('RUNTIME_STALE');
      const before = await this.list(), after = structuredClone(before), id = randomUUID();
      const added = plan.operation === 'install' && !before.versions[plan.selected!] ? plan.selected! : null;
      if (added) after.versions[added] = plan.receipt!;
      after.active = plan.selected;
      after.launcherHash ??= plan.receipt?.files['launcher.mjs'].sha256 ?? null;
      after.revision++; after.transactionId = id; validateState(after);
      const data = { id, before, after, request: plan.request, added };
      journal = { ...data, identity: stableHash(data) };
      const folder = await this.folder(true), stage = path.join(folder, `stage-${id}`);
      await atomicText(path.join(folder, 'transaction.json'), JSON.stringify(journal));
      await this.options.checkpoint?.('intent');
      if (added) {
        const versions = await managedDirectory(folder, ['versions'], true), target = path.join(versions, added);
        let retained = false;
        try { await this.version(added); retained = true; } catch (error) { if (!isMissing(error)) throw error; }
        if (retained) {
          await this.verifyVersion(added, plan.receipt!);
          await this.selfCheck(target, plan.receipt!.version, signal);
        } else {
          await fs.mkdir(stage, { mode: 0o700 });
          for (const [name, file] of Object.entries(plan.receipt!.files)) {
            signal.throwIfAborted();
            const bytes = await readBounded(path.join(plan.request!.source, name), runtimeLimit(name));
            if (bytes.length !== file.bytes || runtimeDigest(bytes) !== file.sha256) throw Error('RUNTIME_HASH');
            await this.write(path.join(stage, name), bytes);
          }
          await inspectRuntime({ source: stage, version: plan.receipt!.version, manifestHash: added });
          await this.selfCheck(stage, plan.receipt!.version, signal);
          await inspectRuntime({ source: stage, version: plan.receipt!.version, manifestHash: added });
          try { await fs.lstat(target); throw Error('RUNTIME_CONFLICT'); }
          catch (error) { if (!isMissing(error)) throw error; }
          await fs.rename(stage, target); await syncParent(target);
        }
        await this.options.checkpoint?.('version-installed');
      }
      if (!before.launcherHash && after.launcherHash) {
        const source = await this.version(after.active!);
        await this.write(path.join(folder, 'ohmate.mjs'), await readBounded(path.join(source, 'launcher.mjs'), 4 * 1024 * 1024));
      }
      signal.throwIfAborted();
      if (after.active) await this.verifyVersion(after.active, after.versions[after.active]);
      await this.verifyLauncher(after);
      if (stableHash(await this.list()) !== stableHash(before)) throw Error('RUNTIME_STALE');
      await atomicText(path.join(folder, 'state.json'), JSON.stringify(after));
      await this.options.checkpoint?.('committed');
      await this.finish(journal); return after;
    } catch (error) {
      if (journal) await this.finish(journal);
      throw error;
    } finally { await lease.release(); }
  }
  /** 部分文件需匹配原包前缀；缺失原包时只清理完整hash匹配文件，不能猜测归属。 */
  private async verifyPartial(file: string, name: string, receipt: RuntimeReceipt): Promise<void> {
    const expected = receipt.files[name], bytes = await readBounded(file, runtimeLimit(name));
    if (expected && bytes.length === expected.bytes && runtimeDigest(bytes) === expected.sha256) return;
    if (!expected || bytes.length > expected.bytes) throw Error('RUNTIME_RECOVERY_CONFLICT');
    let intended: Buffer;
    try { intended = await readBounded(path.join(receipt.source, name), runtimeLimit(name)); }
    catch { throw Error('RUNTIME_RECOVERY_CONFLICT'); }
    if (runtimeDigest(intended) !== expected.sha256 || !intended.subarray(0, bytes.length).equals(bytes))
      throw Error('RUNTIME_RECOVERY_CONFLICT');
  }
  private async removeStage(stage: string, receipt: RuntimeReceipt): Promise<void> {
    try {
      const stat = await fs.lstat(stage);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('RUNTIME_RECOVERY_CONFLICT');
    } catch (error) { if (isMissing(error)) return; throw error; }
    for (const entry of await fs.readdir(stage, { withFileTypes: true })) {
      if (!entry.isFile() || !Object.hasOwn(receipt.files, entry.name)) throw Error('RUNTIME_RECOVERY_CONFLICT');
      await this.verifyPartial(path.join(stage, entry.name), entry.name, receipt);
    }
    await fs.rm(stage, { recursive: true }); await syncParent(stage);
  }
  private async finish(journal: Journal): Promise<void> {
    const state = await this.list(), committed = stableHash(state) === stableHash(journal.after);
    if (!committed && stableHash(state) !== stableHash(journal.before)) throw Error('RUNTIME_RECOVERY_STATE');
    const folder = await this.folder(), stage = path.join(folder, `stage-${journal.id}`);
    if (committed) {
      if (state.active) await this.verifyVersion(state.active, state.versions[state.active]);
      await this.verifyLauncher(state);
    } else if (!journal.before.launcherHash && journal.after.launcherHash) {
      const launcher = path.join(folder, 'ohmate.mjs');
      try {
        await this.verifyPartial(launcher, 'launcher.mjs', journal.after.versions[journal.after.active!]);
        await fs.unlink(launcher); await syncParent(launcher);
      } catch (error) { if (!isMissing(error)) throw error; }
    }
    if (journal.added) {
      const receipt = journal.after.versions[journal.added];
      await this.removeStage(stage, receipt);
      if (!committed) {
        // 已落盘版本可能已被固定路径消费者使用，或早于当前事务存在；恢复只撤销启用。
        // 下一次明确安装同一hash可校验复用，不根据缺少收据删除整个目录。
        try { await this.verifyVersion(journal.added, receipt); }
        catch (error) { if (!isMissing(error)) throw error; }
      }
    }
    await fs.unlink(path.join(folder, 'transaction.json')); await syncParent(path.join(folder, 'transaction.json'));
  }
  async pending(): Promise<Journal | null> {
    let journal: Journal;
    try { journal = JSON.parse((await readBounded(path.join(await this.folder(), 'transaction.json'), 256 * 1024)).toString('utf8')); }
    catch (error) { if (isMissing(error)) return null; throw error; }
    exact(journal, ['id', 'before', 'after', 'request', 'added', 'identity']);
    const { identity, ...data } = journal;
    if (identity !== stableHash(data) || !/^[a-f0-9-]{36}$/.test(journal.id) ||
      journal.added !== null && !runtimeHash.test(journal.added)) throw Error('RUNTIME_RECOVERY_STATE');
    validateState(journal.before); validateState(journal.after);
    if (journal.after.revision !== journal.before.revision + 1 || journal.after.transactionId !== journal.id ||
      journal.added && (!journal.after.versions[journal.added] || journal.before.versions[journal.added]))
      throw Error('RUNTIME_RECOVERY_STATE');
    return journal;
  }
  async recover(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    const lease = await new ResourceLocks(this.home).acquire(['runtime-install'], signal);
    try { const journal = await this.pending(); if (journal) await this.finish(journal); }
    finally { await lease.release(); }
  }
}
