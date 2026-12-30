import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { stableHash } from '@quallens/contracts';
import { isMissing, managedDirectory, readBounded } from './files.js';

export interface ResourceLease { paths: string[]; release(): Promise<void> }
class ResourceBusy extends Error {}
/** Only a demonstrably dead local PID permits reclamation; malformed, reused-PID or active locks fail closed. */
export class ResourceLocks {
  constructor(readonly projectRoot: string) {}
  private async reclaim(file: string): Promise<boolean> {
    const guard = `${file}.reclaim`;
    let handle: Awaited<ReturnType<typeof fs.open>>;
    try { handle = await fs.open(guard, 'wx', 0o600); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false; throw error; }
    try {
      let bytes: Buffer, owner: { pid: number; token: string };
      try { bytes = await readBounded(file, 8192); owner = JSON.parse(bytes.toString('utf8')); }
      catch (error) { return isMissing(error); }
      if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0 || !/^[a-f0-9-]{36}$/.test(owner.token)) return false;
      try { process.kill(owner.pid, 0); return false; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return false; }
      // All reclaimers hold this guard. A dead owner cannot release; a new owner cannot appear before this unlink.
      if (!(await readBounded(file, 8192)).equals(bytes)) return false;
      await fs.unlink(file);
      return true;
    } finally { await handle.close(); await fs.unlink(guard); }
  }
  /** Only these short metadata transactions may wait. Tool/thread leases remain fail-fast. */
  async acquireTransaction(resource: 'thread-catalog' | 'global-style' | 'model-settings' | 'project-memory' | 'global-memory' | 'memory-audit', signal?: AbortSignal): Promise<ResourceLease> {
    const deadline = performance.now() + 2000;
    let backoff = 10;
    for (;;) {
      signal?.throwIfAborted();
      try { return await this.acquire([resource], signal); }
      catch (error) {
        const remaining = deadline - performance.now();
        if (!(error instanceof ResourceBusy) || remaining <= 0) throw error;
        try { await delay(Math.min(backoff, remaining), undefined, { signal }); }
        catch (waitError) { signal?.throwIfAborted(); throw waitError; }
        signal?.throwIfAborted();
        if (performance.now() >= deadline) throw error;
        backoff = Math.min(80, backoff * 2);
      }
    }
  }
  async acquire(resources: string[], signal?: AbortSignal): Promise<ResourceLease> {
    signal?.throwIfAborted();
    if (resources.length > 64 || resources.some(key => !key || key.length > 4096)) throw Error('RESOURCE_SCOPE');
    const folder = await managedDirectory(this.projectRoot, ['.quallens', 'agent', 'locks'], true);
    const owned: { file: string; text: string }[] = [];
    let released = false;
    const release = async () => {
      if (released) return;
      const errors: unknown[] = [];
      for (const item of [...owned].reverse()) {
        try {
          if ((await readBounded(item.file, 8192)).toString('utf8') !== item.text) throw Error('RESOURCE_OWNER_CHANGED');
          await fs.unlink(item.file);
        } catch (error) { errors.push(error); }
      }
      released = true;
      if (errors.length) throw new AggregateError(errors, 'RESOURCE_RELEASE');
    };
    try {
      for (const resource of [...new Set(resources)].sort()) {
        signal?.throwIfAborted();
        const file = path.join(folder, `${stableHash(resource)}.lock`);
        let handle: Awaited<ReturnType<typeof fs.open>>;
        try { handle = await fs.open(file, 'wx', 0o600); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          if (!await this.reclaim(file)) throw new ResourceBusy(`RESOURCE_BUSY: ${resource}`);
          try { handle = await fs.open(file, 'wx', 0o600); }
          catch (retry) {
            if ((retry as NodeJS.ErrnoException).code === 'EEXIST') throw new ResourceBusy(`RESOURCE_BUSY: ${resource}`);
            throw retry;
          }
        }
        const text = JSON.stringify({ pid: process.pid, token: randomUUID(), resource, createdAt: new Date().toISOString() });
        try { await handle.writeFile(text); await handle.sync(); owned.push({ file, text }); }
        catch (error) { await fs.unlink(file); throw error; }
        finally { await handle.close(); }
      }
      signal?.throwIfAborted();
      return { paths: owned.map(item => item.file), release };
    } catch (error) { await release(); throw error; }
  }
}
