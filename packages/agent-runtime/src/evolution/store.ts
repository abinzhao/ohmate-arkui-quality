import path from 'node:path';
import fs from 'node:fs/promises';
import { contentHash, stableHash } from '@ohmate/contracts';
import { atomicText, managedDirectory, readBounded, isMissing } from '../storage/files.js';
import type { EvolutionState } from './types.js';

/** One atomic state document: activation never rewrites user-authored memory or installed skills. */
export class EvolutionStore {
  constructor(readonly root: string) {}
  async read(): Promise<EvolutionState> {
    const scope = contentHash(await fs.realpath(this.root));
    try {
      const folder = await managedDirectory(this.root, ['.ohmate', 'agent', 'evolution']);
      const { hash, ...state } = JSON.parse((await readBounded(path.join(folder, 'state.json'), 2 * 1024 * 1024)).toString('utf8'));
      if (hash !== stableHash(state) || state.schemaVersion !== 1 || state.scope !== scope ||
        !Number.isSafeInteger(state.revision) || state.revision < 1 || typeof state.enabled !== 'boolean' ||
        !Array.isArray(state.candidates) || state.candidates.length > 64 ||
        new Set(state.candidates.map((c: { id: string }) => c.id)).size !== state.candidates.length) throw Error('EVOLUTION_CORRUPT');
      return state;
    } catch (error) {
      if (isMissing(error)) return { schemaVersion: 1, scope, revision: 0, enabled: false, candidates: [] };
      throw error;
    }
  }
  /** Caller owns evolution-state lease; revision also guards against out-of-band edits. */
  async write(previous: EvolutionState, next: EvolutionState): Promise<void> {
    if (stableHash(await this.read()) !== stableHash(previous)) throw Error('EVOLUTION_STALE');
    const folder = await managedDirectory(this.root, ['.ohmate', 'agent', 'evolution'], true);
    next.revision = previous.revision + 1;
    const bytes = JSON.stringify({ ...next, hash: stableHash(next) }) + '\n';
    if (Buffer.byteLength(bytes) > 512 * 1024) throw Error('EVOLUTION_LIMIT');
    await atomicText(path.join(folder, 'state.json'), bytes);
  }
}
