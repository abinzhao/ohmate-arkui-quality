import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, type ArtifactReference } from '@quallens/contracts';
import { redact } from '@quallens/core';
import { isMissing, managedDirectory, readBounded, storageId } from './files.js';
import { ResourceLocks } from './locks.js';

export class ArtifactStore {
  private readonly segments: string[];
  constructor(private readonly projectRoot: string, threadId: string) {
    this.segments = ['.quallens', 'agent', 'threads', storageId(threadId), 'artifacts'];
  }
  async put(text: string, maxBytes = 1024 * 1024): Promise<ArtifactReference> {
    // Store the complete publishable observation, never credentials or hidden model reasoning.
    const safe = redact(text), hash = contentHash(safe), bytes = Buffer.byteLength(safe);
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 8 * 1024 * 1024 || bytes > maxBytes) throw Error('ARTIFACT_SIZE');
    const folder = await managedDirectory(this.projectRoot, this.segments, true);
    const reference = { id: `artifact-${hash}`, path: [...this.segments, `${hash}.txt`].join('/'),
      contentHash: hash, bytes, mediaType: 'text/plain; charset=utf-8' };
    const lease = await new ResourceLocks(this.projectRoot).acquire([`artifacts:${this.segments[3]}`]);
    try {
      const file = path.join(folder, `${hash}.txt`);
      try { await this.read(reference); return reference; } catch (error) { if (!isMissing(error)) throw error; }
      const files = await fs.readdir(folder);
      if (files.length >= 128) throw Error('ARTIFACT_LIMIT');
      let total = bytes;
      for (const name of files) {
        const stat = await fs.lstat(path.join(folder, name));
        if (stat.isSymbolicLink() || !stat.isFile()) throw Error('ARTIFACT_PATH');
        total += stat.size;
      }
      if (total > 32 * 1024 * 1024) throw Error('ARTIFACT_LIMIT');
      const handle = await fs.open(file, 'wx', 0o600);
      try { await handle.writeFile(safe); await handle.sync(); } finally { await handle.close(); }
      return reference;
    } finally { await lease.release(); }
  }
  async read(reference: ArtifactReference): Promise<string> {
    if (!/^[a-f0-9]{64}$/.test(reference.contentHash) ||
      reference.path !== [...this.segments, `${reference.contentHash}.txt`].join('/') ||
      reference.id !== `artifact-${reference.contentHash}`) throw Error('ARTIFACT_PATH');
    const folder = await managedDirectory(this.projectRoot, this.segments);
    if (!Number.isSafeInteger(reference.bytes) || reference.bytes < 0 || reference.bytes > 8 * 1024 * 1024) throw Error('ARTIFACT_SIZE');
    const bytes = await readBounded(path.join(folder, `${reference.contentHash}.txt`), 8 * 1024 * 1024);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (contentHash(text) !== reference.contentHash || bytes.length !== reference.bytes) throw Error('ARTIFACT_HASH');
    return text;
  }
}
