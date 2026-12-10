import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Large tool results stay recoverable instead of being silently cut: the model
// sees a bounded preview plus the spill path, and `evidence.read` can page
// the original text back with a hash check. A failed save keeps the original
// observation, never a path that cannot be read.

export interface SpillContext {
  root: string;
  runId: string;
  maxInlineChars?: number;
  maxBytes?: number;
  maxFiles?: number;
  maxTotalBytes?: number;
}
export interface SpillResult {
  text: string;
  spilled: boolean;
  bytes: number;
  hash: string;
  path?: string;
  missing?: string;
}
const DEFAULT_INLINE_CHARS = 50000, DEFAULT_MAX_BYTES = 64 * 1024;
const MAX_FILES = 128, MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const CALL_ID = /^[A-Za-z0-9._-]{1,128}$/;

const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

function spillDirectory(context: SpillContext): string {
  return path.join(context.root, '.quallens', 'agent', 'spill', context.runId);
}

function displayPath(context: SpillContext, callId: string): string {
  return `.quallens/agent/spill/${context.runId}/${callId}.txt`;
}

export function shouldSpill(context: SpillContext, text: string): boolean {
  const maxBytes = context.maxBytes ?? DEFAULT_MAX_BYTES;
  return text.length > (context.maxInlineChars ?? DEFAULT_INLINE_CHARS) || Buffer.byteLength(text) > maxBytes;
}

export async function spillObservation(context: SpillContext, callId: string, text: string): Promise<SpillResult> {
  const bytes = Buffer.byteLength(text), hash = sha256(text);
  if (!CALL_ID.test(callId)) return { text, spilled: false, bytes, hash, missing: '工具调用 ID 无法作为 spill 文件名' };
  const directory = spillDirectory(context), target = path.join(directory, `${callId}.txt`);
  try {
    await fs.mkdir(directory, { recursive: true });
    const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
    // 纯原文写入，读回时 hash 可逐字节复核；身份信息只在模型提示中展示。
    await fs.writeFile(temporary, text);
    await fs.rename(temporary, target);
    await pruneSpill(context);
    const budget = Math.max(2000, context.maxInlineChars ?? DEFAULT_INLINE_CHARS);
    const spillPath = displayPath(context, callId);
    // The byte limit can trigger a spill even when all characters fit inline.
    const truncated = text.length > budget;
    const preview = truncated
      ? `模型仅保留头尾共 ${budget} 字符，省略 ${text.length - budget} 字符。`
      : '模型已保留全文。';
    const notice = `\n\n[完整结果 ${bytes} 字节；${preview}` +
      `完整结果：${spillPath}；可用 evidence.read 带 callId/offset/length 读取；hash=${hash.slice(0, 16)}]\n\n`;
    const head = Math.floor(budget / 2);
    const inline = truncated ? text.slice(0, head) + notice + text.slice(-(budget - head)) : text + notice;
    return { text: inline, spilled: true, bytes, hash, path: spillPath };
  } catch {
    return { text, spilled: false, bytes, hash, missing: '完整结果保存失败；保留原始观察，不替换为不可读路径' };
  }
}

export async function readSpill(context: SpillContext, callId: string, offset = 0, length = 12000): Promise<string> {
  if (!CALL_ID.test(callId)) throw Error('SPILL_PATH');
  const directory = path.resolve(spillDirectory(context)), target = path.resolve(directory, `${callId}.txt`);
  if (!target.startsWith(`${directory}${path.sep}`)) throw Error('SPILL_PATH');
  const handle = await fs.open(target, 'r').catch(() => { throw Error('SPILL_UNAVAILABLE'); });
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error('SPILL_LIMIT');
    if (offset < 0 || length < 1 || length > 4 * 1024 * 1024 || offset > stat.size) throw Error('SPILL_RANGE');
    const buffer = Buffer.alloc(Math.min(length, stat.size - offset));
    await handle.read(buffer, 0, buffer.length, offset);
    return buffer.toString('utf8');
  } finally { await handle.close(); }
}

export async function pruneSpill(context: SpillContext): Promise<void> {
  const root = path.join(context.root, '.quallens', 'agent', 'spill');
  const maxFiles = context.maxFiles ?? MAX_FILES, maxTotal = context.maxTotalBytes ?? MAX_TOTAL_BYTES;
  try {
    const runs = await fs.readdir(root, { withFileTypes: true });
    const files: { file: string; mtime: number; size: number }[] = [];
    for (const run of runs) {
      if (!run.isDirectory()) continue;
      for (const name of await fs.readdir(path.join(root, run.name))) {
        const file = path.join(root, run.name, name);
        try { const stat = await fs.stat(file); if (stat.isFile()) files.push({ file, mtime: stat.mtimeMs, size: stat.size }); }
        catch { /* removed concurrently */ }
      }
    }
    let total = files.reduce((sum, item) => sum + item.size, 0);
    if (files.length <= maxFiles && total <= maxTotal) return;
    let remaining = files.length;
    for (const item of [...files].sort((left, right) => left.mtime - right.mtime)) {
      if (remaining <= maxFiles && total <= maxTotal) break;
      try { await fs.rm(item.file, { force: true }); total -= item.size; remaining -= 1; }
      catch { /* best effort */ }
    }
  } catch { /* an empty or missing spill directory needs no pruning */ }
}
