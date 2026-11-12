import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, stableHash } from '@quallens/contracts';
import { atomicText, isMissing, readBounded } from '../storage/files.js';
import { globalStylePath, homeDirectory, readGlobalStyle } from './store.js';
import { DEFAULT_GLOBAL_MEMORY } from './default-global-memory.js';

export type GlobalSyncTarget = 'codex' | 'claude' | 'cursor' | 'copilot';
const TARGETS: Record<GlobalSyncTarget, string[]> = {
  codex: ['.codex', 'AGENTS.md'],
  claude: ['.claude', 'CLAUDE.md'],
  cursor: ['.cursor', 'rules', 'quallens-personal.mdc'],
  copilot: ['.copilot', 'copilot-instructions.md']
};
const START = '<!-- quallens:personal:start -->';
const END = '<!-- quallens:personal:end -->';

export function globalSyncPath(target: GlobalSyncTarget, home = homeDirectory()): string {
  return path.join(home, ...TARGETS[target]);
}

export function isGlobalSyncTarget(value: unknown): value is GlobalSyncTarget {
  return value === 'codex' || value === 'claude' || value === 'cursor' || value === 'copilot';
}

export interface GlobalSyncPlan {
  target: GlobalSyncTarget; path: string; exists: boolean; changed: boolean;
  beforeHash: string; afterHash: string; content: string; identity: string;
}

function block(content: string): string {
  return `${START}\n${content.trim()}\n${END}`;
}

function merge(existing: string, content: string, target: GlobalSyncTarget): string {
  const body = block(content);
  if (existing.includes(START) && existing.includes(END)) {
    return existing.replace(new RegExp(`${START}[\\s\\S]*?${END}`), body);
  }
  if (target === 'cursor' && !existing.trimStart().startsWith('---')) {
    return `---\ndescription: QualLens personal style\nalwaysApply: true\n---\n\n${body}\n`;
  }
  return `${existing.trimEnd()}${existing.trim() ? '\n\n' : ''}${body}\n`;
}

export async function previewGlobalSync(target: GlobalSyncTarget, home = homeDirectory()): Promise<GlobalSyncPlan> {
  const source = await readGlobalStyle(home, DEFAULT_GLOBAL_MEMORY);
  const content = source.text || '';
  const file = globalSyncPath(target, home);
  let existing = '';
  try { existing = (await readBounded(file, 64 * 1024)).toString('utf8'); } catch (error) { if (!isMissing(error)) throw error; }
  const after = merge(existing, content, target);
  if (Buffer.byteLength(after) > 64 * 1024) throw Error('MEMORY_SIZE');
  return { target, path: file, exists: existing !== '', changed: after !== existing,
    beforeHash: contentHash(existing), afterHash: contentHash(after), content: after,
    identity: stableHash({ target, before: existing, after }) };
}

export async function applyGlobalSync(plan: GlobalSyncPlan, expectedIdentity?: string): Promise<GlobalSyncPlan> {
  if (expectedIdentity && expectedIdentity !== plan.identity) throw Error('MEMORY_STALE');
  await fs.mkdir(path.dirname(plan.path), { recursive: true, mode: 0o700 });
  await atomicText(plan.path, plan.content);
  return { ...plan, exists: true, changed: false };
}

export function canonicalGlobalPath(home = homeDirectory()): string {
  return globalStylePath(home);
}
