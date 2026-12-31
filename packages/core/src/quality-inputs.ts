import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { contentHash, stableHash, type TextSnapshot } from '@quallens/contracts';

export interface QualityOptions {
  maxStateConsumers?: number;
  maxArchiveBytes?: number;
  requiredLocales?: string[];
  maxFiles?: number;
  maxEntries?: number;
  maxBytes?: number;
  maxTextBytes?: number;
}
export interface QualityLimits {
  maxStateConsumers: number; maxArchiveBytes: number; requiredLocales: string[];
  maxFiles: number; maxEntries: number; maxBytes: number; maxTextBytes: number;
}
export function qualityLimits(options: QualityOptions = {}): QualityLimits {
  const limits: QualityLimits = { maxStateConsumers: 8, maxArchiveBytes: 10 * 1024 * 1024,
    requiredLocales: [], maxFiles: 5000, maxEntries: 20000, maxBytes: 32 * 1024 * 1024, maxTextBytes: 1024 * 1024, ...options };
  for (const [key, ceiling] of Object.entries({ maxStateConsumers: 10000, maxArchiveBytes: 1024 * 1024 * 1024,
    maxFiles: 5000, maxEntries: 20000, maxBytes: 32 * 1024 * 1024, maxTextBytes: 4 * 1024 * 1024 })) {
    const value = limits[key as keyof QualityLimits];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > ceiling) throw Error(`LIMIT: ${key}`);
  }
  if (!Array.isArray(limits.requiredLocales) || limits.requiredLocales.length > 64 ||
    limits.requiredLocales.some(locale => typeof locale !== 'string' || !/^[a-z]{2,3}(?:_[A-Za-z0-9]{2,8}){0,2}$/.test(locale)))
    throw Error('INPUT: requiredLocales');
  limits.requiredLocales = [...new Set(limits.requiredLocales)].sort();
  return limits;
}
export function checkCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw Error('CANCELLED');
}
export function relativePath(file: string): string {
  if (!file || file.includes('\0') || file.includes('\\') || path.isAbsolute(file) ||
    file.split('/').some(part => part === '..' || !part) || file.split('/').includes('.'))
    throw Error('PATH: 文件必须是工程内规范相对路径');
  return file;
}
export function validateSnapshots(files: TextSnapshot[], maxBytes = 32 * 1024 * 1024): TextSnapshot[] {
  if (!Array.isArray(files) || files.length > 5000) throw Error('INPUT: 快照数量超过上限');
  const unique = new Map<string, TextSnapshot>();
  let bytes = 0;
  for (const file of files) {
    if (!file || typeof file.text !== 'string' || typeof file.revision !== 'string' || typeof file.file !== 'string')
      throw Error('INPUT: 非法快照');
    relativePath(file.file);
    if (contentHash(file.text) !== file.contentHash) throw Error(`HASH: ${file.file}`);
    const previous = unique.get(file.file);
    if (previous && (previous.contentHash !== file.contentHash || previous.revision !== file.revision)) throw Error('IDENTITY: 同路径输入冲突');
    if (previous) continue;
    bytes += Buffer.byteLength(file.text);
    if (Buffer.byteLength(file.text) > 4 * 1024 * 1024 || bytes > maxBytes) throw Error('SIZE: 源码快照超过上限');
    unique.set(file.file, file);
  }
  return [...unique.values()];
}
export interface QualityInputFile {
  file: string; revision: string; contentHash: string; bytes: number;
  kind: 'text' | 'archive' | 'directory'; origin: 'snapshot' | 'disk';
}
/** No traversal through symlinks; directory handles bound enumeration even for very large directories. */
export class QualityReader {
  readonly files: TextSnapshot[] = [];
  readonly identities: QualityInputFile[] = [];
  readonly missing: string[] = [];
  readonly missingEn: string[] = [];
  readonly directories = new Set<string>();
  private bytes = 0;
  private entries = 0;
  private stopped = false;
  private actualRoot = '';
  private seen = new Set<string>();
  get attemptedFiles(): readonly string[] { return [...this.seen]; }
  constructor(readonly root: string, readonly limits: QualityLimits, readonly overrides: TextSnapshot[] = [],
    readonly signal?: AbortSignal) {}
  missingInput(relative: string, reason: string, reasonEn: string) {
    this.missing.push(`${relative || '.'}: ${reason}`);
    this.missingEn.push(`${relative || '.'}: ${reasonEn}`);
  }
  async init(rootFailure = {
    zh: '工程根无效或为符号链接', en: 'Root is unavailable or is a symbolic link'
  }): Promise<boolean> {
    checkCancelled(this.signal);
    try {
      const stat = await fs.lstat(this.root);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('SYMLINK');
      this.actualRoot = await fs.realpath(this.root);
      return true;
    } catch {
      this.missingInput('.', rootFailure.zh, rootFailure.en);
      return false;
    }
  }
  private async guarded(relative: string): Promise<string> {
    relativePath(relative);
    let target = this.root;
    for (const part of relative.split('/')) {
      checkCancelled(this.signal);
      target = path.join(target, part);
      if ((await fs.lstat(target)).isSymbolicLink()) throw Error('SYMLINK');
    }
    const actual = await fs.realpath(target);
    if (!actual.startsWith(this.actualRoot + path.sep)) throw Error('PATH');
    return target;
  }
  private reserve(relative: string, bytes: number): boolean {
    if (this.identities.length >= this.limits.maxFiles || this.bytes + bytes > this.limits.maxBytes) {
      this.stopped = true;
      this.missingInput(relative, '质量输入达到数量/字节上限', 'Quality input file or byte limit reached');
      return false;
    }
    return true;
  }
  async read(relative: string, required = false, archive = false,
    maxFileBytes = archive ? this.limits.maxBytes : this.limits.maxTextBytes): Promise<Buffer | undefined> {
    if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1 || maxFileBytes > 32 * 1024 * 1024) throw Error('LIMIT: maxFileBytes');
    checkCancelled(this.signal);
    if (this.stopped || this.seen.has(relative)) return;
    this.seen.add(relative);
    try {
      relativePath(relative);
      const override = !archive ? this.overrides.find(file => file.file === relative) : undefined;
      // New unsaved files are allowed only under an existing, guarded parent.
      if (override && !await fs.lstat(path.join(this.root, relative)).then(() => true, e => {
        if (e.code !== 'ENOENT') throw e;
        return false;
      })) {
        const parent = path.posix.dirname(relative);
        if (parent !== '.') await this.guarded(parent);
      } else await this.guarded(relative);
      if (override) {
        const buffer = Buffer.from(override.text);
        if (buffer.length > maxFileBytes) throw Error('SIZE');
        if (!this.reserve(relative, buffer.length)) return;
        this.bytes += buffer.length;
        this.files.push(override);
        this.identities.push({ file: relative, revision: override.revision, contentHash: override.contentHash,
          bytes: buffer.length, kind: 'text', origin: 'snapshot' });
        return buffer;
      }
      const handle = await fs.open(path.join(this.root, relative), constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const before = await handle.stat();
        if (!before.isFile() || before.size > maxFileBytes) throw Error('SIZE');
        if (!this.reserve(relative, before.size)) return;
        // Read a bounded buffer rather than readFile, which can grow with a concurrently appended file.
        const buffer = Buffer.alloc(before.size + 1);
        let length = 0;
        while (length < buffer.length) {
          checkCancelled(this.signal);
          const read = await handle.read(buffer, length, buffer.length - length, length);
          if (!read.bytesRead) break;
          length += read.bytesRead;
        }
        const after = await handle.stat();
        await this.guarded(relative);
        if (before.size !== length || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino) throw Error('STALE');
        const value = buffer.subarray(0, length);
        this.bytes += length;
        // 文本身份跟随 UTF-8 解码后的内容；二进制身份跟随原字节。
        const text = archive ? undefined : value.toString('utf8');
        const identity: QualityInputFile = { file: relative, revision: `disk:${before.mtimeMs}:${before.size}`,
          contentHash: text === undefined ? createHash('sha256').update(value).digest('hex') : contentHash(text),
          bytes: length, kind: archive ? 'archive' : 'text', origin: 'disk' };
        if (text !== undefined) {
          this.files.push({ file: relative, text, revision: identity.revision, contentHash: identity.contentHash });
        }
        this.identities.push(identity);
        return value;
      } finally { await handle.close(); }
    } catch (e) {
      checkCancelled(this.signal);
      const code = e instanceof Error ? ('code' in e ? String(e.code) : e.message) : 'READ';
      if (!required && code === 'ENOENT') return;
      this.missingInput(relative, code === 'SYMLINK' || code === 'ELOOP' ? '符号链接已排除' : `无法完整读取 (${code})`,
        code === 'SYMLINK' || code === 'ELOOP' ? 'Symbolic link excluded' : `Input unavailable (${code})`);
    }
  }
  async walk(relative: string, kind: 'resources' | 'sources' | 'native' = 'resources', optional = false): Promise<void> {
    checkCancelled(this.signal);
    if (/(^|\/)src\/main\/ets\/quallens_examples(\/|$)/.test(relative.replace(/\\/g, '/'))) return;
    if (this.stopped) return;
    try {
      const target = await this.guarded(relative);
      const stat = await fs.lstat(target);
      if (!stat.isDirectory()) return;
      this.directories.add(relative);
      const directory = await fs.opendir(target);
      for await (const entry of directory) {
        checkCancelled(this.signal);
        if (this.stopped) break;
        if (++this.entries > this.limits.maxEntries) {
          this.stopped = true;
          this.missingInput(relative, '目录遍历达到上限', 'Directory traversal limit reached');
          break;
        }
        const child = `${relative}/${entry.name}`;
        if (entry.isSymbolicLink()) this.missingInput(child, '符号链接已排除', 'Symbolic link excluded');
        else if (entry.isDirectory() && !['node_modules', 'oh_modules', 'build', '.git', '.quallens', '.hvigor', '.idea'].includes(entry.name))
          await this.walk(child, kind);
        else if (entry.isFile() && (kind === 'resources' ? /\/element\/[^/]+\.json$/.test(child) :
          (kind === 'native' ? /\.(cpp|cc|cxx|c|hpp|h)$/.test(child) : /\.(ets|ts)$/.test(child)) &&
          !/(?:^|[/_.-])(?:credentials?|secrets?|tokens?|passwords?|signing|keystore|auth)(?:[/_.-]|$)/i.test(child))) await this.read(child, true);
      }
    } catch (e) {
      checkCancelled(this.signal);
      if (optional && e instanceof Error && 'code' in e && e.code === 'ENOENT') return;
      this.missingInput(relative, '资源目录无法读取或为符号链接', 'Resource directory is unavailable or is a symbolic link');
    }
  }
  /** 显式素材目录只列一层；目录成员身份也进入重验，不递归扫描未知内容。 */
  async directoryEntries(relative: string, limit = 200): Promise<{ name: string; type: 'file' | 'other' }[] | undefined> {
    checkCancelled(this.signal);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw Error('LIMIT: directoryEntries');
    try {
      const target = await this.guarded(relative);
      if (!(await fs.lstat(target)).isDirectory()) return;
      const entries: { name: string; type: 'file' | 'other' }[] = [];
      const directory = await fs.opendir(target);
      for await (const entry of directory) {
        checkCancelled(this.signal);
        if (entries.length >= limit) {
          this.missingInput(relative, `素材目录超过${limit}项，截断`, 'Material directory truncated'); break;
        }
        entries.push({ name: entry.name, type: entry.isFile() ? 'file' : 'other' });
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      this.directories.add(relative);
      if (this.reserve(relative, 0)) this.identities.push({ file: relative, revision: 'directory-members',
        contentHash: stableHash(entries), bytes: 0, kind: 'directory', origin: 'disk' });
      return entries;
    } catch {
      checkCancelled(this.signal);
      this.missingInput(relative, '素材目录或文件无法读取，符号链接已排除', 'Material directory unavailable or symbolic link');
    }
  }
}
