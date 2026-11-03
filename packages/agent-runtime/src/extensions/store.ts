import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { stableHash } from '@ohmate/contracts';
import { isMissing, managedDirectory, readBounded, atomicText } from '../storage/files.js';
import { ResourceLocks, type ResourceLease } from '../storage/locks.js';
import type { SkillScope, SkillSource } from '../skills/library.js';
import { validateBundle, validateTarget, targetKey, targetFiles, extensionId, exact,
  type ExtensionBundle, type ExtensionTarget } from './bundle.js';
import { targetPath, filesHash, treeHash, writeTree, removeTree, removeStage, syncParent } from './tree.js';

interface Installed { hash: string; version: string; versions: string[] }
interface Receipt { extensionId: string; bundleHash: string; target: ExtensionTarget; treeHash: string }
export interface ExtensionState {
  schemaVersion: 1; revision: number; transactionId?: string;
  extensions: Record<string, Installed>; targets: Record<string, Receipt>;
}
export interface ExtensionPlan {
  operation: 'install' | 'uninstall'; revision: number; extensionId: string;
  bundle?: ExtensionBundle; targets: ExtensionTarget[]; beforeHashes: Record<string, string | null>;
  removeSource: boolean; identity: string;
}
interface Operation { target: ExtensionTarget; before: string | null; after: string | null }
interface Transaction { id: string; beforeRevision: number; after: ExtensionState; operations: Operation[]; identity: string }
const empty = (): ExtensionState => ({ schemaVersion: 1, revision: 0, extensions: {}, targets: {} });
const hashPattern = /^[a-f0-9]{64}$/;

function validateState(raw: ExtensionState): ExtensionState {
  exact(raw, ['schemaVersion', 'revision', 'transactionId', 'extensions', 'targets']);
  if (raw.schemaVersion !== 1 || !Number.isSafeInteger(raw.revision) || raw.revision < 0 ||
    raw.transactionId !== undefined && !/^[a-f0-9-]{36}$/.test(raw.transactionId)) throw Error('EXTENSION_STATE');
  if (!raw.extensions || !raw.targets || Array.isArray(raw.extensions) || Array.isArray(raw.targets) ||
    typeof raw.extensions !== 'object' || typeof raw.targets !== 'object' ||
    Object.keys(raw.extensions).length > 64 || Object.keys(raw.targets).length > 128) throw Error('EXTENSION_STATE');
  for (const [id, installed] of Object.entries(raw.extensions)) {
    extensionId(id); exact(installed, ['hash', 'version', 'versions']);
    if (!hashPattern.test(installed.hash) || !/^\d+\.\d+\.\d+$/.test(installed.version) ||
      !Array.isArray(installed.versions) || installed.versions.length > 16 ||
      !installed.versions.includes(installed.hash) || installed.versions.some(hash => !hashPattern.test(hash)))
      throw Error('EXTENSION_STATE');
  }
  for (const [key, receipt] of Object.entries(raw.targets)) {
    exact(receipt, ['extensionId', 'bundleHash', 'target', 'treeHash']);
    extensionId(receipt.extensionId); validateTarget(receipt.target);
    if (targetKey(receipt.target) !== key || !hashPattern.test(receipt.bundleHash) || !hashPattern.test(receipt.treeHash))
      throw Error('EXTENSION_STATE');
  }
  return structuredClone(raw);
}
/** Immutable version store + owned target receipts. All writes require a host-approved plan. */
export class ExtensionStore {
  constructor(readonly root: string, private readonly options: { checkpoint?: (point: string) => void | Promise<void> } = {}) {}
  private folder(create = false): Promise<string> {
    return managedDirectory(this.root, ['.ohmate', 'agent', 'extensions'], create);
  }
  async list(): Promise<ExtensionState> {
    try { return validateState(JSON.parse((await readBounded(path.join(await this.folder(), 'state.json'), 256 * 1024)).toString('utf8'))); }
    catch (error) { if (isMissing(error)) return empty(); throw error; }
  }
  private async noPending(): Promise<void> {
    try { await fs.lstat(path.join(await this.folder(), 'transaction.json')); }
    catch (error) { if (isMissing(error)) return; throw error; }
    throw Error('EXTENSION_RECOVERY_REQUIRED');
  }
  async bundle(hash: string): Promise<ExtensionBundle> {
    if (!hashPattern.test(hash)) throw Error('EXTENSION_HASH');
    const file = path.join(await managedDirectory(await this.folder(), ['store']), `${hash}.json`);
    const bundle = await validateBundle(JSON.parse((await readBounded(file, 4 * 1024 * 1024)).toString('utf8')));
    if (stableHash(bundle) !== hash) throw Error('EXTENSION_HASH');
    return bundle;
  }
  private async normalize(targets: ExtensionTarget[]): Promise<ExtensionTarget[]> {
    if (!Array.isArray(targets) || targets.length > 32) throw Error('EXTENSION_TARGET_LIMIT');
    const result = [];
    for (const value of targets) {
      const target = validateTarget(value); target.root = await fs.realpath(target.root);
      await targetPath(target);
      result.push(target);
    }
    const paths = result.map(target => path.join(target.root, target.directory)).sort();
    if (paths.some((file, i) => i > 0 && (file === paths[i - 1] || file.startsWith(paths[i - 1] + path.sep))))
      throw Error('EXTENSION_TARGET_OVERLAP');
    return result;
  }
  private async baseline(state: ExtensionState, id: string, targets: ExtensionTarget[]) {
    const hashes: Record<string, string | null> = {};
    for (const target of targets) {
      const location = path.join(target.root, target.directory);
      if (Object.values(state.targets).some(receipt => {
        const other = path.join(receipt.target.root, receipt.target.directory);
        return other !== location && (other.startsWith(location + path.sep) || location.startsWith(other + path.sep));
      })) throw Error('EXTENSION_TARGET_OVERLAP');
      const key = targetKey(target), actual = await treeHash(await targetPath(target)), owned = state.targets[key];
      if (owned ? owned.extensionId !== id || actual !== owned.treeHash : actual !== null) throw Error('EXTENSION_CONFLICT');
      hashes[key] = actual;
    }
    return hashes;
  }
  async preview(raw: ExtensionBundle, rawTargets: ExtensionTarget[]): Promise<ExtensionPlan> {
    await this.noPending();
    const bundle = await validateBundle(raw), targets = await this.normalize(rawTargets), state = await this.list();
    const id = bundle.manifest.id, old = state.extensions[id], hash = stableHash(bundle);
    for (const previous of old?.versions ?? []) {
      const stored = await this.bundle(previous);
      if (stored.manifest.version === bundle.manifest.version && previous !== hash) throw Error('EXTENSION_VERSION_REUSED');
    }
    for (const target of targets) targetFiles(bundle, target);
    const plan = { operation: 'install' as const, revision: state.revision, extensionId: id, bundle, targets,
      beforeHashes: await this.baseline(state, id, targets), removeSource: false };
    return { ...plan, identity: stableHash(plan) };
  }
  async previewUninstall(id: string, keys?: string[]): Promise<ExtensionPlan> {
    extensionId(id); await this.noPending();
    const state = await this.list(), owned = Object.entries(state.targets).filter(([, value]) => value.extensionId === id);
    if (!state.extensions[id] && !owned.length) throw Error('EXTENSION_NOT_FOUND');
    if (keys && (!Array.isArray(keys) || keys.length > 32 || new Set(keys).size !== keys.length ||
      keys.some(key => !owned.some(([id]) => id === key)))) throw Error('EXTENSION_TARGET');
    const targets = (keys ? owned.filter(([key]) => keys.includes(key)) : owned).map(([, value]) => value.target);
    const plan = { operation: 'uninstall' as const, revision: state.revision, extensionId: id, targets,
      beforeHashes: await this.baseline(state, id, targets), removeSource: keys === undefined };
    return { ...plan, identity: stableHash(plan) };
  }
  install(plan: ExtensionPlan, signal: AbortSignal): Promise<ExtensionState> {
    if (plan.operation !== 'install') throw Error('EXTENSION_PLAN');
    return this.apply(plan, signal);
  }
  uninstall(plan: ExtensionPlan, signal: AbortSignal): Promise<ExtensionState> {
    if (plan.operation !== 'uninstall') throw Error('EXTENSION_PLAN');
    return this.apply(plan, signal);
  }
  private async lock(targets: ExtensionTarget[], signal: AbortSignal): Promise<ResourceLease[]> {
    const roots = [...new Set([await fs.realpath(this.root), ...targets.map(target => target.root)])].sort(), leases: ResourceLease[] = [];
    try {
      for (const root of roots) leases.push(await new ResourceLocks(root).acquire(['extensions'], signal));
      return leases;
    } catch (error) { for (const lease of leases.reverse()) await lease.release(); throw error; }
  }
  private async store(bundle: ExtensionBundle): Promise<void> {
    const folder = await managedDirectory(await this.folder(true), ['store'], true), hash = stableHash(bundle);
    const names = await fs.readdir(folder);
    if (names.includes(`${hash}.json`)) { await this.bundle(hash); return; }
    if (names.length >= 128) throw Error('EXTENSION_STORE_LIMIT');
    let bytes = 0;
    for (const name of names) bytes += (await fs.lstat(path.join(folder, name))).size;
    const text = JSON.stringify(bundle);
    if (bytes + Buffer.byteLength(text) > 64 * 1024 * 1024) throw Error('EXTENSION_STORE_LIMIT');
    await atomicText(path.join(folder, `${hash}.json`), text);
  }
  private async locations(transaction: Transaction, operation: Operation) {
    const target = await targetPath(operation.target, true), suffix = `${transaction.id}-${targetKey(operation.target).slice(0, 16)}`;
    return { target, stage: path.join(path.dirname(target), `.ohmate-stage-${suffix}`),
      backup: path.join(path.dirname(target), `.ohmate-backup-${suffix}`) };
  }
  private async apply(raw: ExtensionPlan, signal: AbortSignal): Promise<ExtensionState> {
    signal.throwIfAborted();
    exact(raw, ['operation', 'revision', 'extensionId', 'bundle', 'targets', 'beforeHashes', 'removeSource', 'identity']);
    const plan = structuredClone(raw), { identity, ...body } = plan;
    if (!hashPattern.test(identity) || stableHash(body) !== identity) throw Error('EXTENSION_STALE');
    const targets = await this.normalize(plan.targets), leases = await this.lock(targets, signal);
    let transaction: Transaction | undefined;
    try {
      const current = plan.operation === 'install' ? await this.preview(plan.bundle!, targets) :
        await this.previewUninstall(plan.extensionId, plan.removeSource ? undefined : targets.map(targetKey));
      if (current.identity !== plan.identity) throw Error('EXTENSION_STALE');
      const state = await this.list(), next = structuredClone(state), id = randomUUID();
      if (plan.bundle) {
        await this.store(plan.bundle);
        const hash = stableHash(plan.bundle), versions = [...new Set([...(state.extensions[plan.extensionId]?.versions ?? []), hash])];
        next.extensions[plan.extensionId] = { hash, version: plan.bundle.manifest.version, versions };
      }
      for (const target of targets) {
        const key = targetKey(target);
        if (plan.bundle) next.targets[key] = { extensionId: plan.extensionId, bundleHash: stableHash(plan.bundle),
          target, treeHash: filesHash(targetFiles(plan.bundle, target)) };
        else delete next.targets[key];
      }
      if (plan.removeSource) delete next.extensions[plan.extensionId];
      next.revision++; next.transactionId = id; validateState(next);
      const data = { id, beforeRevision: state.revision, after: next, operations: targets.map(target => ({
        target, before: plan.beforeHashes[targetKey(target)], after: next.targets[targetKey(target)]?.treeHash ?? null
      })) };
      transaction = { ...data, identity: stableHash(data) };
      const journal = path.join(await this.folder(true), 'transaction.json');
      // Intent precedes the first target mutation; state.json is the sole commit point.
      await atomicText(journal, JSON.stringify(transaction));
      await this.options.checkpoint?.('intent');
      for (const operation of transaction.operations) {
        signal.throwIfAborted();
        const paths = await this.locations(transaction, operation);
        if (operation.after) await writeTree(paths.stage, targetFiles(plan.bundle!, operation.target));
        await this.options.checkpoint?.('staged');
        if (await treeHash(paths.target) !== operation.before) throw Error('EXTENSION_CONFLICT');
        if (operation.before) { await fs.rename(paths.target, paths.backup); await syncParent(paths.target); }
        await this.options.checkpoint?.('target-backed-up');
        if (operation.after) { await fs.rename(paths.stage, paths.target); await syncParent(paths.target); }
        await this.options.checkpoint?.('target-installed');
      }
      signal.throwIfAborted();
      for (const operation of transaction.operations)
        if (await treeHash(await targetPath(operation.target)) !== operation.after) throw Error('EXTENSION_CONFLICT');
      await atomicText(path.join(await this.folder(), 'state.json'), JSON.stringify(next));
      await this.options.checkpoint?.('committed');
      await this.finish(transaction);
      return next;
    } catch (error) {
      if (transaction) await this.finish(transaction);
      throw error;
    } finally { for (const lease of leases.reverse()) await lease.release(); }
  }
  /** Idempotent recovery never trusts a directory that no longer matches either side of the recorded transaction. */
  private async finish(transaction: Transaction): Promise<void> {
    const state = await this.list(), committed = state.transactionId === transaction.id;
    if (!committed && state.revision !== transaction.beforeRevision) throw Error('EXTENSION_RECOVERY_STATE');
    for (const operation of [...transaction.operations].reverse()) {
      const paths = await this.locations(transaction, operation);
      const target = await treeHash(paths.target), backup = await treeHash(paths.backup);
      if (committed) {
        if (target !== operation.after) throw Error('EXTENSION_RECOVERY_CONFLICT');
        await removeTree(paths.backup, operation.before);
      } else if (backup !== null) {
        if (backup !== operation.before || target !== null && target !== operation.after) throw Error('EXTENSION_RECOVERY_CONFLICT');
        await removeTree(paths.target, operation.after);
        await fs.rename(paths.backup, paths.target); await syncParent(paths.target);
      } else if (target !== operation.before) {
        if (operation.before !== null) throw Error('EXTENSION_RECOVERY_CONFLICT');
        await removeTree(paths.target, operation.after);
      }
      if (operation.after) {
        const receipt = transaction.after.targets[targetKey(operation.target)];
        if (!receipt) throw Error('EXTENSION_RECOVERY_STATE');
        await removeStage(paths.stage, targetFiles(await this.bundle(receipt.bundleHash), operation.target));
      } else await removeTree(paths.stage, null);
    }
    await fs.unlink(path.join(await this.folder(), 'transaction.json')).catch(error => { if (!isMissing(error)) throw error; });
  }
  async recover(signal: AbortSignal): Promise<void> {
    let transaction: Transaction;
    try { transaction = JSON.parse((await readBounded(path.join(await this.folder(), 'transaction.json'), 512 * 1024)).toString('utf8')); }
    catch (error) { if (isMissing(error)) return; throw error; }
    exact(transaction, ['id', 'beforeRevision', 'after', 'operations', 'identity']);
    const { identity, ...data } = transaction;
    if (identity !== stableHash(data) || !/^[a-f0-9-]{36}$/.test(transaction.id) ||
      !Number.isSafeInteger(transaction.beforeRevision) || !Array.isArray(transaction.operations) ||
      transaction.operations.length > 32) throw Error('EXTENSION_RECOVERY_STATE');
    validateState(transaction.after);
    for (const operation of transaction.operations) {
      exact(operation, ['target', 'before', 'after']); validateTarget(operation.target);
      if ([operation.before, operation.after].some(hash => hash !== null && !hashPattern.test(hash)))
        throw Error('EXTENSION_RECOVERY_STATE');
    }
    const targets = await this.normalize(transaction.operations.map(operation => operation.target)), leases = await this.lock(targets, signal);
    try {
      const current = JSON.parse((await readBounded(path.join(await this.folder(), 'transaction.json'), 512 * 1024)).toString('utf8'));
      if (stableHash(current) !== stableHash(transaction)) throw Error('EXTENSION_RECOVERY_STATE');
      await this.finish(transaction);
    } finally { for (const lease of leases.reverse()) await lease.release(); }
  }
  async skillSources(enabled: string[], scope: SkillScope = 'project'): Promise<SkillSource[]> {
    const state = await this.list(), sources: SkillSource[] = [];
    for (const id of new Set(enabled)) {
      const installed = Object.hasOwn(state.extensions, id) ? state.extensions[id] : undefined;
      if (!installed) continue;
      const bundle = await this.bundle(installed.hash);
      sources.push({ scope, enabled: true, descriptors: bundle.manifest.skills.map(skill => ({
        ...skill, source: `extension:${scope}:${id}:${bundle.manifest.source}`
      })), read: async file => {
        const current = await this.bundle(installed.hash);
        if (!Object.hasOwn(current.files, file)) throw Error('EXTENSION_FILE_MISSING');
        return current.files[file];
      } });
    }
    return sources;
  }
}
