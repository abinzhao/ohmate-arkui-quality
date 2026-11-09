import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { stableHash, contentHash } from '@quallens/contracts';
import { fileIdentity, ToolchainResolver, type ToolchainSnapshot, type FileIdentity } from '../discovery/resolver.js';

export interface LocalDocsSnapshot {
  available: boolean; reason?: string; version?: string; identity?: string; files?: FileIdentity[];
}
/** The inspected 1.3.5 docs route loads local packages only. Other versions require an offline-behavior audit. */
export async function discoverLocalDocs(snapshot: ToolchainSnapshot): Promise<LocalDocsSnapshot> {
  if (snapshot.tools.cli?.version !== '1.3.5') return { available: false, reason: 'LOCAL_DOCS_CLI_UNVERIFIED' };
  try {
    const file = createRequire(snapshot.tools.cli.realPath).resolve('@deveco/deveco-cli-knowledgebase/package.json');
    const metadata = JSON.parse(await fs.readFile(file, 'utf8')), root = path.dirname(file);
    if (metadata.name !== '@deveco/deveco-cli-knowledgebase' || metadata.apiVersion !== 1 || metadata.version !== '1.3.5')
      return { available: false, reason: 'LOCAL_DOCS_VERSION_UNVERIFIED' };
    const files: FileIdentity[] = [];
    for (const name of ['package.json', 'dist/engine/index.js', 'docs.zip', 'index.zip']) {
      if (name.endsWith('.zip')) {
        const handle = await fs.open(path.join(root, name), 'r');
        try {
          const header = Buffer.alloc(4); await handle.read(header, 0, 4, 0);
          if (!header.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) return { available: false, reason: 'LOCAL_DOCS_ARCHIVE_INVALID' };
        } finally { await handle.close(); }
      }
      files.push(await fileIdentity(path.join(root, name)));
    }
    return { available: true, version: metadata.version, identity: stableHash(files), files };
  } catch { return { available: false, reason: 'LOCAL_DOCS_NOT_INSTALLED' }; }
}
export async function executeLocalDocs(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, docs: LocalDocsSnapshot,
  root: string, operation: 'search' | 'catalog' | 'read', args: Record<string, unknown>, signal: AbortSignal) {
  if (!docs.available) throw Error(`LOCAL_DOCS_UNAVAILABLE: ${docs.reason}`);
  let command: string[];
  if (operation === 'catalog' && !Object.keys(args).length) command = ['docs', 'catalog', '--format', 'json'];
  else if (operation === 'search' && Object.keys(args).every(k => ['query', 'limit'].includes(k)) &&
    typeof args.query === 'string' && args.query.trim() && args.query.length <= 500 && !/[\0\r\n]/.test(args.query) &&
    Number.isInteger(args.limit ?? 3) && Number(args.limit ?? 3) >= 1 && Number(args.limit ?? 3) <= 8)
    command = ['docs', 'search', '--format', 'json', '--limit', String(args.limit ?? 3), '--', args.query];
  else if (operation === 'read' && Object.keys(args).every(k => k === 'id') && typeof args.id === 'string' &&
    args.id.length > 0 && args.id.length <= 1024 && !/^[-/\s]/.test(args.id) &&
    !/[\\\u0000-\u001f:%?#]/.test(args.id) && !args.id.split('/').some(p => !p || p === '..' || p === '.'))
    command = ['docs', 'read', '--', args.id];
  else throw Error('LOCAL_DOCS_OPTIONS');
  if (!(await resolver.capability(snapshot, `docs.${operation}`, signal)).available) throw Error('LOCAL_DOCS_CAPABILITY');
  await resolver.verify(snapshot);
  for (const file of docs.files ?? []) {
    const current = await fileIdentity(file.path);
    if (current.realPath !== file.realPath || current.hash !== file.hash) throw Error('LOCAL_DOCS_CHANGED');
  }
  // A private cache avoids selecting an unrelated user-installed doc-data version or changing that cache.
  let cache = await fs.realpath(root);
  for (const part of ['.quallens', 'agent', 'docs-cache']) {
    cache = path.join(cache, part);
    try { await fs.mkdir(cache); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    if (!(await fs.lstat(cache)).isDirectory() || await fs.realpath(cache) !== cache) throw Error('LOCAL_DOCS_CACHE');
  }
  if (await fs.lstat(path.join(cache, 'doc-data')).then(() => true, error => {
    if (error.code === 'ENOENT') return false;
    throw error;
  })) throw Error('LOCAL_DOCS_CACHE_CONFLICT');
  const result = await resolver.cli(snapshot, command, root, signal, {
    timeoutMs: 60000, outputLimit: 256 * 1024, env: { DEVECO_CLI_DATA_DIR: cache }
  });
  const truncated = result.truncated || /Full output saved to:|output (?:was )?truncated/i.test(result.stdout);
  return { ...result, truncated, source: 'local-deveco-cli', sourceVersion: docs.version,
    sourceIdentity: docs.identity, contentHash: contentHash(result.stdout),
    scope: '本机已安装的DevEco中文文档包；独立于内置知识，内容不等同于当前工程SDK接口核验' };
}
