import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, type TextSnapshot } from '@quallens/contracts';
import { analyzeSkillReview } from '@quallens/core';
import type { Command } from './arguments.js';
import { outcome, type CliResult } from './io.js';

const MAX_FILES = 64;
const MAX_BYTES = 512 * 1024;
const extensions = new Set(['.md', '.markdown', '.json', '.json5', '.yaml', '.yml', '.txt']);

async function collect(root: string): Promise<TextSnapshot[]> {
  const files: TextSnapshot[] = [];
  const visit = async (folder: string) => {
    const entries = await fs.readdir(folder, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (files.length >= MAX_FILES) break;
      const target = path.join(folder, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { await visit(target); continue; }
      if (!entry.isFile() || !extensions.has(path.extname(entry.name).toLowerCase())) continue;
      const stat = await fs.lstat(target);
      if (!stat.isFile() || stat.size > MAX_BYTES) continue;
      const text = await fs.readFile(target, 'utf8');
      files.push({ file: path.relative(root, target).split(path.sep).join('/'), text, revision: 'local', contentHash: contentHash(text) });
    }
  };
  const stat = await fs.lstat(root);
  if (!stat.isFile()) await visit(root);
  else if (stat.size <= MAX_BYTES) {
    const name = path.basename(root), text = await fs.readFile(root, 'utf8');
    if (extensions.has(path.extname(name).toLowerCase()))
      files.push({ file: name, text, revision: 'local', contentHash: contentHash(text) });
  }
  return files;
}

/** Read-only preflight for Skill listing materials; never runs the Skill or claims an audit result. */
export async function skillReviewCommand(command: Command): Promise<CliResult> {
  const input = path.resolve(command.args[0]);
  const files = await collect(input);
  if (!files.length) return outcome({ skillReview: null }, 'incomplete', 'SKILL_REVIEW_EMPTY',
    ['目录中没有可读取的 SKILL.md 或 skill/manifest 清单']);
  const review = analyzeSkillReview(files);
  return outcome({ ...review, scope: files.map(file => file.file) }, review.status,
    review.status === 'completed' ? 'OK' : 'SKILL_REVIEW_INCOMPLETE', review.missing);
}
