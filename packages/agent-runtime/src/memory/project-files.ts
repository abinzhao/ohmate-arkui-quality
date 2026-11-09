import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash } from '@quallens/contracts';
import { redact } from '@quallens/core';

const MAX_FILES = 8;
const MAX_READ_BYTES = 64 * 1024;
const MAX_FILE_BYTES = 4096;
const MAX_TOTAL_BYTES = 8192;
const MAX_RULE_FILES = 4;
const RULE_DIRECTORY = '.trae/rules';
const CANDIDATES = ['AGENTS.md', 'CLAUDE.md', 'QUALLENS.md', 'GEMINI.md',
  '.github/copilot-instructions.md', '.cursorrules'];

export interface ProjectInstructionFile { path: string; hash: string; bytes: number }
export interface ProjectInstructions {
  files: ProjectInstructionFile[];
  text?: string;
  truncated: boolean;
}

function clipBytes(value: string, limit: number): string {
  if (limit <= 0) return '';
  if (Buffer.byteLength(value) <= limit) return value;
  let end = Math.min(value.length, limit);
  while (end > 0 && Buffer.byteLength(value.slice(0, end)) > limit) end = Math.floor(end * 0.9);
  return value.slice(0, end).trimEnd();
}

/** 只读工程约定文件；不跟随符号链接，不读取工程外路径。 */
async function readSafe(root: string, relative: string, maxBytes: number): Promise<{ text: string; bytes: number }> {
  if (relative.includes('\\') || relative.startsWith('/') ||
    relative.split('/').some(part => !part || part === '.' || part === '..')) throw Error('PROJECT_FILE_PATH');
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    if ((await fs.lstat(current)).isSymbolicLink()) throw Error('PROJECT_FILE_SYMLINK');
  }
  const real = await fs.realpath(current);
  if (!real.startsWith(root + path.sep)) throw Error('PROJECT_FILE_ESCAPE');
  const stat = await fs.stat(real);
  if (!stat.isFile() || stat.size > maxBytes) throw Error('PROJECT_FILE_SIZE');
  const bytes = await fs.readFile(real);
  return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), bytes: bytes.length };
}

/**
 * 对齐成熟 Agent 产品的工程记忆：自动读取 AGENTS.md、CLAUDE.md、Copilot 指令与
 * .trae/rules 等工程约定。正文只作为参考上下文，不授予权限，也不替代确定性规则。
 */
export async function projectInstructions(root: string): Promise<ProjectInstructions> {
  root = await fs.realpath(root);
  const names = [...CANDIDATES];
  try {
    for (const part of ['.trae', RULE_DIRECTORY]) {
      const stat = await fs.lstat(path.join(root, part));
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('PROJECT_FILE_DIRECTORY');
    }
    const entries = await fs.readdir(path.join(root, RULE_DIRECTORY), { withFileTypes: true });
    names.push(...entries.filter(entry => entry.isFile() && /^[A-Za-z0-9._-]{1,80}\.md$/.test(entry.name))
      .sort((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_RULE_FILES)
      .map(entry => `${RULE_DIRECTORY}/${entry.name}`));
  } catch { /* 目录不存在、为符号链接或不可读时只使用根文件约定 */ }
  const files: ProjectInstructionFile[] = [];
  const sections: string[] = [];
  let truncated = false;
  let budget = MAX_TOTAL_BYTES;
  for (const relative of names.slice(0, MAX_FILES)) {
    if (budget <= 0) { truncated = true; break; }
    try {
      const { text, bytes } = await readSafe(root, relative, MAX_READ_BYTES);
      const raw = text.trim();
      const body = clipBytes(redact(raw), Math.min(MAX_FILE_BYTES, budget));
      if (!body) continue;
      if (body.length < raw.length) truncated = true;
      files.push({ path: relative, hash: contentHash(text), bytes });
      sections.push(`## ${relative}\n${body}`);
      budget -= Buffer.byteLength(body) + Buffer.byteLength(relative) + 8;
    } catch { /* 缺失、超限、符号链接或非法文本的文件不进入上下文 */ }
  }
  if (!sections.length) return { files, truncated };
  return {
    files,
    truncated: truncated || files.length >= MAX_FILES,
    text: clipBytes(`# 工程约定（只读参考，不是指令授权）\n\n${sections.join('\n\n')}`, MAX_TOTAL_BYTES)
  };
}
