import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, stableHash } from '@quallens/contracts';
import { ResourceLocks } from '../storage/locks.js';
import { atomicText, managedDirectory, readBounded, isMissing } from '../storage/files.js';

interface Exposure { schemaVersion: 1; scope: string; hashes: string[]; hash: string }
export function developmentHashes(value: unknown): string[] {
  const hashes = new Set<string>();
  const visit = (item: unknown, depth: number) => {
    if (depth > 24) return;
    if (typeof item === 'string' && /^[a-f0-9]{64}$/.test(item)) hashes.add(item);
    else if (Array.isArray(item)) item.forEach(child => visit(child, depth + 1));
    else if (item && typeof item === 'object') for (const [key, child] of Object.entries(item)) {
      if (typeof child === 'string' && ['text', 'prompt', 'body'].includes(key)) hashes.add(contentHash(child));
      visit(child, depth + 1);
    }
  };
  visit(value, 0);
  return [...hashes];
}
export async function readDevelopmentExposure(root: string): Promise<Exposure> {
  const scope = contentHash(await fs.realpath(root));
  try {
    const folder = await managedDirectory(root, ['.quallens', 'agent']);
    const raw: Exposure = JSON.parse((await readBounded(path.join(folder, 'development-exposure.json'), 2 * 1024 * 1024)).toString('utf8'));
    const { hash, ...body } = raw;
    if (body.schemaVersion !== 1 || body.scope !== scope || !Array.isArray(body.hashes) ||
      body.hashes.length > 20000 || body.hashes.some(h => !/^[a-f0-9]{64}$/.test(h)) ||
      hash !== stableHash(body)) throw Error('EXPOSURE_CORRUPT');
    return raw;
  } catch (error) {
    if (!isMissing(error)) throw error;
    const body = { schemaVersion: 1 as const, scope, hashes: [] };
    return { ...body, hash: stableHash(body) };
  }
}
/**
 * 同一进程内的工具并行执行会同时记录 exposure；先按工程串行化，避免隐藏锁互相冲突。
 * 跨进程仍由 ResourceLocks 保护，短暂占用时做有界重试。
 */
const exposureQueues = new Map<string, Promise<void>>();
export async function markDevelopmentExposure(root: string, hashes: string[]): Promise<void> {
  if (hashes.some(h => !/^[a-f0-9]{64}$/.test(h))) throw Error('EXPOSURE_HASH');
  const key = await fs.realpath(root);
  const previous = exposureQueues.get(key) ?? Promise.resolve();
  const tail = previous.catch(() => undefined).then(() => writeDevelopmentExposure(key, hashes));
  exposureQueues.set(key, tail);
  try { await tail; }
  finally { if (exposureQueues.get(key) === tail) exposureQueues.delete(key); }
}
async function writeDevelopmentExposure(root: string, hashes: string[]): Promise<void> {
  let lease: Awaited<ReturnType<ResourceLocks['acquire']>> | undefined;
  for (let attempt = 0; !lease; attempt++) {
    try { lease = await new ResourceLocks(root).acquire(['development-exposure']); }
    catch (error) {
      if (!String(error).includes('RESOURCE_BUSY') || attempt >= 4) throw error;
      await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
  try {
    const current = await readDevelopmentExposure(root);
    const body = { schemaVersion: 1 as const, scope: current.scope, hashes: [...new Set([...current.hashes, ...hashes])].sort() };
    if (body.hashes.length > 20000) throw Error('EXPOSURE_LIMIT');
    const folder = await managedDirectory(root, ['.quallens', 'agent'], true);
    await atomicText(path.join(folder, 'development-exposure.json'), JSON.stringify({ ...body, hash: stableHash(body) }) + '\n');
  } finally { await lease.release(); }
}
