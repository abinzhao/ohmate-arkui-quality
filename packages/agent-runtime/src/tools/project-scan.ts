import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { type QualityRun } from '@quallens/contracts';
import { attachTaskReport, CrossFileBatchCoverage, discoverFiles, executeTask, projectContext, requireKnownProduct, resolveQualityScope } from '@quallens/core';
import type { AnalysisExecutor } from '../session/analysis.js';
import { SourceReader } from './source.js';

interface ScanOptions { product?: string; cache?: boolean; batch?: number }
const localAnalysis: AnalysisExecutor = (task, payload, signal) => executeTask(task, { ...payload, signal });

/**
 * Incremental scan cache lives under the user's home, keyed by the project's
 * real path. A cloned or copied workspace cannot ship a poisoned cache.
 */
export async function projectScanCacheDirectory(root: string): Promise<string> {
  const actual = await fs.realpath(root).catch(() => path.resolve(root));
  return path.join(os.homedir(), '.quallens', 'cache', 'scan',
    createHash('sha256').update(actual).digest('hex').slice(0, 24));
}

/** Shared project scan. Consumers project or redact the result at their own output boundary. */
export async function runProjectScan(root: string, options: ScanOptions, signal: AbortSignal,
  analyze: AnalysisExecutor = localAnalysis, sources = new SourceReader(root, [])):
  Promise<{ run?: QualityRun; missing: string[] }> {
  const context = await projectContext(root);
  if (context.status !== 'ready') return { missing: [...context.missing, ...context.errors] };
  requireKnownProduct(context, options.product);
  if (options.product === undefined && context.products.length > 1)
    return { missing: [`SCOPE: 多产品工程请选择产品：${context.products.map(product => product.name).join('、')}`] };
  const scope = await resolveQualityScope(root, { context, product: options.product, mode: 'product', signal });
  const cacheDirectory = options.cache ? await projectScanCacheDirectory(root).catch(() => undefined) : undefined;
  const scanBatch = async (files: Awaited<ReturnType<typeof sources.read>>[], missing: string[], batchFactCount?: number) => {
    const run = await analyze('scan', { projectRoot: root, product: options.product, files, scanScope: 'project',
      ...(cacheDirectory ? { cacheDirectory } : {}), ...(batchFactCount ? { batchFactCount } : {}) }, signal);
    run.missing = [...new Set([...run.missing, ...missing])];
    if (run.missing.length && run.status === 'completed') run.status = 'incomplete';
    return attachTaskReport(run);
  };
  const readBatch = async (maxFiles: number, startAfter?: string | null) => {
    signal.throwIfAborted();
    const found = await discoverFiles(root, { roots: scope.sourceRoots,
      maxFiles, maxBytes: 32 * 1024 * 1024, ...(startAfter ? { startAfter } : {}) });
    const files: Awaited<ReturnType<typeof sources.read>>[] = [];
    for (const file of found.files) {
      signal.throwIfAborted();
      try { files.push(await sources.read(file.file)); }
      catch { found.missing.push(`${file.file}: 超出安全源码读取范围`); }
    }
    return { found, files };
  };
  if (options.batch === undefined) {
    const { found, files } = await readBatch(5000);
    return { run: await scanBatch(files, found.missing), missing: [] };
  }
  const runs: QualityRun[] = [], gaps: string[] = [];
  const crossFile = new CrossFileBatchCoverage();
  const maxBatches = 50;
  let cursor: string | null = null, filesSeen = 0, bytesSeen = 0, pending = false;
  for (let index = 0; index < maxBatches; index += 1) {
    const { found, files } = await readBatch(options.batch, cursor);
    const missing = found.missing.filter(message => !message.startsWith('扫描范围达到'));
    if (files.length) {
      runs.push(await scanBatch(files, missing, crossFile.add(files)));
    } else {
      gaps.push(...missing);
    }
    filesSeen += files.length;
    bytesSeen += found.bytes;
    pending = found.truncated;
    if (!pending) break;
    if (!found.next || found.next === cursor) { gaps.push('补扫无法推进：文件游标没有前进'); break; }
    cursor = found.next;
    if (index === maxBatches - 1) gaps.push(`补扫达到 ${maxBatches} 批上限，未覆盖全部文件；从 ${cursor} 之后继续`);
  }
  if (!runs.length) return { missing: ['SCOPE: 没有可读取的源码文件', ...gaps] };
  return { run: await crossFile.merge(runs, { batchCount: runs.length, files: filesSeen, bytes: bytesSeen,
    truncated: pending, next: cursor, gaps }, root, signal), missing: [] };
}
