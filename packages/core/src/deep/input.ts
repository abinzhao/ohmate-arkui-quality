import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

export interface AnalysisInputIdentity { path: string; contentHash: string; bytes: number }
export function analysisInputName(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 4096 || path.isAbsolute(value) || /[\\\x00-\x1f]/.test(value) ||
    value.split('/').some(p => !p || p === '.' || p === '..' || /^(?:\.git|\.idea|\.quallens|node_modules|oh_modules|\.env.*)$/i.test(p)) ||
    /(?:^|[/_.-])(?:credentials?|secrets?|tokens?|passwords?|signing|keystore|auth)(?:[/_.-]|$)/i.test(value) ||
    /\.(?:pem|key|p12|pfx|cer|p7b|csr)$/i.test(value)) throw Error('ANALYSIS_INPUT_PATH');
  return value;
}
/** Explicit data files only; bounded reads, no symlink traversal, and identity recheck after analysis. */
export class AnalysisInputs {
  readonly identities: AnalysisInputIdentity[] = [];
  private total = 0;
  private imported?: ReadonlySet<string>;
  constructor(private readonly root: string, private readonly signal?: AbortSignal) {}
  /** 只为故障导入目录开窄口；普通分析清单仍不可读取 .quallens。 */
  static forCrashImport(root: string, input: string, hash: string, signal?: AbortSignal): AnalysisInputs {
    const match = /^\.quallens\/imports\/([a-f0-9]{64})\/([A-Za-z0-9_][A-Za-z0-9._-]{0,100}\.(?:zip|log|txt|json))$/i.exec(input);
    if (!match || match[1] !== hash || match[2]!.toLowerCase() === 'identity.json')
      throw Error('CRASH_COMPARE_IMPORT: 无效的故障导入身份');
    const files = new AnalysisInputs(root, signal);
    files.imported = new Set([input, `.quallens/imports/${hash}/identity.json`]);
    return files;
  }
  private async guarded(relative: string): Promise<string> {
    if (!this.imported?.has(relative)) analysisInputName(relative);
    let target = await fs.realpath(this.root);
    for (const part of relative.split('/')) {
      target = path.join(target, part);
      if ((await fs.lstat(target)).isSymbolicLink()) throw Error('ANALYSIS_INPUT_SYMLINK');
    }
    return target;
  }
  private async bytes(relative: string, limit: number): Promise<Buffer> {
    this.signal?.throwIfAborted();
    const target = await this.guarded(relative);
    // 避免清单引用命名管道时在文件类型校验之前阻塞。
    const handle = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || !stat.size || stat.size > limit) throw Error('ANALYSIS_INPUT_SIZE');
      const bytes = Buffer.alloc(stat.size + 1);
      let offset = 0;
      while (offset < bytes.length) {
        this.signal?.throwIfAborted();
        const result = await handle.read(bytes, offset, Math.min(65536, bytes.length - offset), offset);
        if (!result.bytesRead) break;
        offset += result.bytesRead;
      }
      const after = await handle.stat(), latest = await fs.lstat(await this.guarded(relative));
      if (offset !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs ||
        latest.ino !== stat.ino || latest.dev !== stat.dev || latest.size !== stat.size || latest.mtimeMs !== stat.mtimeMs)
        throw Error('ANALYSIS_INPUT_CHANGED');
      return bytes.subarray(0, offset);
    } finally { await handle.close(); }
  }
  async read(relative: string, limit = 8 * 1024 * 1024): Promise<Buffer> {
    if (this.identities.length >= 8) throw Error('ANALYSIS_INPUT_COUNT');
    const bytes = await this.bytes(relative, Math.min(limit, 256 * 1024 * 1024 - this.total));
    this.total += bytes.length;
    this.identities.push({ path: relative, contentHash: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length });
    return bytes;
  }
  async text(relative: string, limit?: number): Promise<string> {
    return new TextDecoder('utf-8', { fatal: true }).decode(await this.read(relative, limit));
  }
  async verify(): Promise<void> {
    for (const item of this.identities)
      if (createHash('sha256').update(await this.bytes(item.path, item.bytes)).digest('hex') !== item.contentHash)
        throw Error('ANALYSIS_INPUT_CHANGED');
  }
}
