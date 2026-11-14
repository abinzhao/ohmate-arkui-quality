import { createHash } from 'node:crypto';
import type { FileSystem } from '@deepseek-ai/dsh-fs';
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox';
import type { ArtifactView, DshResult } from './normalize.js';

export interface ArtifactOptions {
  fs: FileSystem;
  root: string;
  operation: DshResult['operation'];
  maxBytes: number;
  signal: AbortSignal;
  sandboxPolicy?: SandboxExecutionPolicy;
  /** File stem to write instead of the operation, e.g. `device-logs`. */
  file?: string;
  /** Second stem that keeps the newest result for cold-start hydration. */
  mirror?: string;
}

/** Write one bounded normalized result under `.quallens/dsh/results/`. */
export async function writeResultArtifact(result: DshResult, options: ArtifactOptions): Promise<{ result: DshResult; error?: string }> {
  const stem = options.file ?? options.operation;
  const relative = `.quallens/dsh/results/${stem}.json`;
  try {
    const root = await options.fs.resolve(options.root, { signal: options.signal });
    const target = await options.fs.resolve(relative, { cwd: options.root, signal: options.signal });
    if (!options.fs.contains(root, target)) return { result, error: '结果路径越出工程根' };
    // The file names itself, so a reader that only has the file — the panel's
    // cold start — still learns where the complete result lives. It carries no
    // content hash because the hash would depend on this line.
    const self: ArtifactView = { role: 'report', path: target.displayPath, bytes: 0 };
    const content = JSON.stringify({ ...result, artifacts: [self] }, null, 2);
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > options.maxBytes) return { result, error: `完整结果 ${bytes} 字节，超过 ${options.maxBytes} 字节上限` };
    self.bytes = bytes;
    const finalContent = JSON.stringify({ ...result, artifacts: [self] }, null, 2);
    await options.fs.writeText(target, finalContent, undefined, options.signal, options.sandboxPolicy);
    // A per-action file keeps the history; the mirror stays the newest result
    // the panel hydrates from, because the panel keys by operation.
    if (options.mirror && options.mirror !== stem) {
      const alias = await options.fs.resolve(`.quallens/dsh/results/${options.mirror}.json`,
        { cwd: options.root, signal: options.signal });
      if (options.fs.contains(root, alias)) {
        await options.fs.writeText(alias, finalContent, undefined, options.signal, options.sandboxPolicy);
      }
    }
    const info = await options.fs.stat(target, options.signal);
    const artifact: ArtifactView = {
      role: 'report',
      path: target.displayPath,
      contentHash: createHash('sha256').update(finalContent).digest('hex'),
      bytes: info?.size ?? bytes,
    };
    return { result: { ...result, artifacts: [artifact] } };
  } catch (error) {
    return { result, error: String(error) };
  }
}
