import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash } from '@quallens/contracts';
import { redact } from '@quallens/core';
import { clipContext } from './relevance.js';
import { globalStylePath, homeDirectory } from './store.js';

const MAX_FILE_BYTES = 64 * 1024;
const MAX_TOTAL_BYTES = 16 * 1024;
const MAX_FILES = 8;
const MAX_GLOBAL_FILES = 8;

export interface MemoryFileRef { path: string; hash: string; bytes: number }

export interface GlobalPersonalStyle {
  text: string;
  files: MemoryFileRef[];
  truncated: boolean;
  usedDefault: boolean;
}

export interface ProjectTeamLaw {
  teamLawText: string;
  guidanceText: string;
  files: MemoryFileRef[];
  truncated: boolean;
}

async function readSafe(root: string, relative: string, maxBytes = MAX_FILE_BYTES, allowSymlink = false): Promise<{ text: string; bytes: number }> {
  if (relative.includes('\\') || relative.startsWith('/') ||
    relative.split('/').some(part => !part || part === '.' || part === '..')) throw Error('MEMORY_FILE_PATH');
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink() && !allowSymlink) throw Error('MEMORY_FILE_SYMLINK');
  }
  const real = await fs.realpath(current);
  if (!real.startsWith(root + path.sep) && real !== root) throw Error('MEMORY_FILE_ESCAPE');
  const stat = await fs.stat(real);
  if (!stat.isFile() || stat.size > maxBytes) throw Error('MEMORY_FILE_SIZE');
  const bytes = await fs.readFile(real);
  return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), bytes: bytes.length };
}

async function exists(file: string): Promise<boolean> {
  try { await fs.lstat(file); return true; } catch { return false; }
}

function section(relative: string, text: string): string {
  return `## ${relative}\n${text.trim()}`;
}

function safeText(text: string, limit: number): { text: string; truncated: boolean } {
  const redacted = redact(text.trim());
  const clipped = clipContext(redacted, limit);
  return { text: clipped, truncated: clipped.length < redacted.length };
}

async function projectAgentsPaths(root: string, currentFile?: string): Promise<string[]> {
  const paths: string[] = [];
  const add = async (relative: string) => {
    if (paths.includes(relative)) return;
    if (await exists(path.join(root, relative))) paths.push(relative);
  };
  await add('AGENTS.md'); await add('AGENTS.override.md');
  if (currentFile) {
    const parts = currentFile.split('/').slice(0, -1);
    for (let i = 1; i <= parts.length; i++) {
      const folder = parts.slice(0, i).join('/');
      await add(`${folder}/AGENTS.md`); await add(`${folder}/AGENTS.override.md`);
    }
  }
  return paths;
}

const GUIDANCE = ['CLAUDE.md', 'QUALLENS.md', 'OHMATE.md', 'GEMINI.md',
  '.github/copilot-instructions.md', '.cursorrules'];

/** Project AGENTS.md is team law; other agent files are lower-priority team guidance. */
export async function readProjectTeamLaw(root: string, currentFile?: string): Promise<ProjectTeamLaw> {
  root = await fs.realpath(root);
  const files: MemoryFileRef[] = [];
  const law: string[] = [], guidance: string[] = [];
  let used = 0, truncated = false;
  const add = async (relative: string, target: string[]) => {
    if (files.length >= MAX_FILES || used >= MAX_TOTAL_BYTES) { truncated = true; return; }
    try {
      const { text, bytes } = await readSafe(root, relative);
      const remaining = Math.max(0, Math.min(MAX_TOTAL_BYTES - used, 8 * 1024));
      const safe = safeText(text, remaining);
      if (!safe.text) return;
      target.push(section(relative, safe.text));
      files.push({ path: relative, hash: contentHash(text), bytes });
      used += Buffer.byteLength(safe.text) + Buffer.byteLength(relative) + 8;
      if (safe.truncated) truncated = true;
    } catch { /* missing, symlink, too large or invalid text */ }
  };
  for (const relative of await projectAgentsPaths(root, currentFile)) await add(relative, law);
  for (const relative of GUIDANCE) await add(relative, guidance);
  try {
    const folder = path.join(root, '.trae/rules');
    const stat = await fs.lstat(folder);
    if (stat.isDirectory() && !stat.isSymbolicLink()) {
      const entries = await fs.readdir(folder, { withFileTypes: true });
      for (const entry of entries.filter(item => item.isFile() && /^[\p{L}\p{N}._ ()-]{1,80}\.md$/u.test(item.name))
        .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 4)) await add(`.trae/rules/${entry.name}`, guidance);
    }
  } catch { /* optional */ }
  return {
    teamLawText: law.length ? `# 项目团队法则（AGENTS.md，优先于个人风格）\n\n${law.join('\n\n')}` : '',
    guidanceText: guidance.length ? `# 项目团队指导（低于 AGENTS.md）\n\n${guidance.join('\n\n')}` : '',
    files, truncated
  };
}

async function globalCandidates(home: string): Promise<string[]> {
  const candidates = [globalStylePath(home),
    path.join(home, '.codex', 'AGENTS.md'), path.join(home, '.claude', 'CLAUDE.md'),
    path.join(home, '.copilot', 'copilot-instructions.md')];
  try {
    const folder = path.join(home, '.cursor', 'rules');
    const entries = await fs.readdir(folder, { withFileTypes: true });
    candidates.push(...entries.filter(entry => entry.isFile() && /\.(md|mdc)$/.test(entry.name))
      .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 4).map(entry => path.join(folder, entry.name)));
  } catch { /* optional */ }
  return candidates;
}

/** Read canonical personal style plus common tool-global AGENTS/CLAUDE files. */
export async function readGlobalPersonalStyle(home = homeDirectory(), fallback = ''): Promise<GlobalPersonalStyle> {
  const files: MemoryFileRef[] = [], sections: string[] = [], seen = new Set<string>();
  let used = 0, truncated = false;
  for (const file of await globalCandidates(home)) {
    if (files.length >= MAX_GLOBAL_FILES || used >= MAX_TOTAL_BYTES) { truncated = true; break; }
    try {
      const real = await fs.realpath(file);
      if (seen.has(real)) continue;
      seen.add(real);
      const stat = await fs.stat(real);
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) { truncated = true; continue; }
      const text = await fs.readFile(real, 'utf8');
      const remaining = Math.max(0, Math.min(MAX_TOTAL_BYTES - used, 8 * 1024));
      const safe = safeText(text, remaining);
      if (!safe.text) continue;
      const label = file === globalStylePath(home) ? '~/.agents/AGENTS.md' : file.replace(home, '~');
      sections.push(section(label, safe.text));
      files.push({ path: label, hash: contentHash(text), bytes: stat.size });
      used += Buffer.byteLength(safe.text) + label.length + 8;
      if (safe.truncated) truncated = true;
    } catch { /* missing or invalid */ }
  }
  const text = sections.length ? `# 个人风格（跨工程；项目 AGENTS.md 优先）\n\n${sections.join('\n\n')}`
    : fallback ? `# 个人风格（内置默认；保存后写入 ~/.agents/AGENTS.md）\n\n${fallback.trim()}` : '';
  return { text: clipContext(text, MAX_TOTAL_BYTES), files, truncated, usedDefault: !sections.length && Boolean(fallback) };
}
