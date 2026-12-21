import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { contentHash, type TextSnapshot } from '@quallens/contracts';
import { boundedString } from '../context/bounds.js';

const SKIP = new Set(['node_modules', 'oh_modules', 'build', '.git', '.idea', '.hvigor', '.quallens', '.preview']);
export function sourcePath(relative: unknown): string {
  const value = boundedString(relative, 'path', 1024), base = value.slice(value.lastIndexOf('/') + 1);
  if (path.isAbsolute(value) || value.includes('\\') ||
    value.split('/').some(part => !part || part === '.' || part === '..' || SKIP.has(part)) ||
    !/\.(ets|ts|json5|json|md)$/.test(value) ||
    /^(?:\.env|credentials?|secrets?|tokens?|passwords?|signing|keystore|auth)(?:[._-]|$)/i.test(base) ||
    /^(?:local\.properties|build-profile\.json5|oh-package-lock\.json5)$/.test(base))
    throw Error('PATH_DENIED: 仅支持非敏感工程源码；构建配置请用project.context');
  return value;
}
/** Document 覆盖只改变分析文本；磁盘基线仍用于任务结束时的过期检查。 */
export class SourceReader {
  readonly hashes = new Map<string, string>();
  private readonly overrides: Map<string, TextSnapshot>;
  constructor(private readonly root: string, snapshots: TextSnapshot[]) {
    this.overrides = new Map(snapshots.map(s => [s.file, s]));
  }
  private async guarded(relative: string): Promise<string> {
    sourcePath(relative);
    let current = this.root;
    for (const part of relative.split('/')) {
      current = path.join(current, part);
      if ((await fs.lstat(current)).isSymbolicLink()) throw Error('PATH_SYMLINK');
    }
    if (!(await fs.realpath(current)).startsWith(this.root + path.sep)) throw Error('PATH_ESCAPE');
    return current;
  }
  private async diskText(relative: string): Promise<string> {
    const handle = await fs.open(await this.guarded(relative), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 512 * 1024) throw Error('SOURCE_SIZE');
      // 多读一个字节以发现读取期间增长，不能把截断文本登记为完整磁盘基线。
      const buffer = Buffer.alloc(stat.size + 1);
      let length = 0;
      do {
        const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
        if (!bytesRead) break;
        length += bytesRead;
      } while (length < stat.size);
      if (length > stat.size) throw Error('SOURCE_SIZE');
      return buffer.toString('utf8', 0, length);
    } finally { await handle.close(); }
  }
  async read(relative: string): Promise<TextSnapshot> {
    const text = await this.diskText(relative), hash = contentHash(text);
    if (this.hashes.has(relative) && this.hashes.get(relative) !== hash) throw Error('STALE: source changed');
    this.hashes.set(relative, hash);
    return this.overrides.get(relative) ?? { file: relative, text, revision: hash, contentHash: hash };
  }
  async verify(): Promise<string[]> {
    const missing: string[] = [];
    for (const [relative, hash] of this.hashes) {
      try {
        if (contentHash(await this.diskText(relative)) !== hash) throw Error('changed');
      } catch { missing.push(`STALE: ${relative} 在分析期间已变化`); }
    }
    return missing;
  }
  async search(query: string, signal: AbortSignal): Promise<unknown> {
    const matches: unknown[] = [];
    const needle = query.toLowerCase();
    let visited = 0;
    const walk = async (dir: string) => {
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        signal.throwIfAborted();
        if (++visited > 10000 || matches.length >= 50) return;
        if (entry.isSymbolicLink() || SKIP.has(entry.name)) continue;
        const target = path.join(dir, entry.name), relative = path.relative(this.root, target).split(path.sep).join('/');
        if (entry.isDirectory()) await walk(target);
        else if (entry.isFile()) {
          try { sourcePath(relative); } catch { continue; }
          if (relative.toLowerCase().includes(needle)) matches.push({ file: relative });
          else if ((await fs.stat(target)).size <= 128 * 1024) {
            const source = await this.read(relative);
            source.text.split('\n').forEach((line, i) => {
              if (matches.length < 50 && line.toLowerCase().includes(needle))
                matches.push({ file: relative, line: i + 1, text: line.slice(0, 500) });
            });
          }
        }
      }
    };
    await walk(this.root);
    return { matches, truncated: visited > 10000 || matches.length >= 50 };
  }
}
