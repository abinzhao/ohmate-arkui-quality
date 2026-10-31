import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { stableHash } from '../packages/contracts/src/index.js';
import { validateLocalEndpoint } from '../packages/core/src/crash.js';

export interface EvaluationArtifacts {
  bridgeHash: string; knowledgeBundleHash: string; distributionManifestHash: string; nodeVersion: string;
}
export interface EvaluationModel { endpoint: string; model: string; identityHash?: string }
export async function evaluationModelIdentity(model: EvaluationModel): Promise<string> {
  const url = validateLocalEndpoint(model.endpoint);
  url.pathname = url.pathname.replace(/\/chat\/completions$/, '/ohmate-identity');
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok || Number(response.headers.get('content-length') ?? '0') > 65536) throw Error('EVALUATION_MODEL_IDENTITY');
  const reader = response.body!.getReader();
  const chunks: Buffer[] = []; let bytes = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.length;
      if (bytes > 65536) throw Error('EVALUATION_MODEL_IDENTITY_SIZE');
      chunks.push(Buffer.from(next.value));
    }
  } finally { await reader.cancel(); }
  const identity = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (identity.model !== model.model || !identity.revision || !identity.artifacts ||
    !identity.runtime || !identity.generation || !/^[a-f0-9]{64}$/.test(identity.serverHash ?? ''))
    throw Error('EVALUATION_MODEL_IDENTITY');
  return stableHash(identity);
}
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
export async function evaluationArtifacts(root: string): Promise<EvaluationArtifacts> {
  const read = async (name: string, limit: number) => {
    const file = path.join(root, 'build/node', name), stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) throw Error('EVALUATION_ARTIFACT_PATH');
    return fs.readFile(file);
  };
  const manifestBytes = await read('manifest.json', 65536);
  const manifest = JSON.parse(manifestBytes.toString('utf8')) as { files: Record<string, string> };
  const hashes = new Map<string, string>();
  // Validate the complete shipped bundle; filenames come from an explicit allowlist.
  for (const name of ['bridge.mjs', 'knowledge.json.gz', 'hvigor-plugin.cjs', 'restore.mjs', 'LICENSE', 'ohmate-debug-kit.har']) {
    const hash = digest(await read(name, name === 'knowledge.json.gz' ? 24 * 1024 * 1024 : 4 * 1024 * 1024));
    if (hash !== manifest.files[name]) throw Error('EVALUATION_ARTIFACT_CHANGED');
    hashes.set(name, hash);
  }
  return { bridgeHash: hashes.get('bridge.mjs')!, knowledgeBundleHash: hashes.get('knowledge.json.gz')!,
    distributionManifestHash: digest(manifestBytes), nodeVersion: process.versions.node };
}
export async function excludedEvaluationSources(root: string) {
  const corpus = JSON.parse(gunzipSync(await fs.readFile(path.join(root, 'build/node/knowledge.json.gz')),
    { maxOutputLength: 100 * 1024 * 1024 }).toString('utf8')) as { sources: { paths: string[]; hash: string }[] };
  const hashes = new Set(corpus.sources.map(source => source.hash));
  const ids = new Set(corpus.sources.flatMap(source => source.paths));
  let count = 0;
  const walk = async (dir: string) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || ['oh_modules', 'node_modules', 'build', '.hvigor', '.preview'].includes(entry.name)) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile() && /\.(?:ets|ts|md|json|json5|log|txt)$/.test(entry.name)) {
        if (++count > 10000 || (await fs.stat(file)).size > 4 * 1024 * 1024) throw Error('EVALUATION_EXCLUSIONS_SIZE');
        hashes.add(digest(await fs.readFile(file)));
        ids.add(path.relative(root, file).replaceAll('\\', '/'));
      }
    }
  };
  await walk(path.join(root, 'tests'));
  // Active Demo fault injection is development data, even when it is absent from tests/knowledge.
  await walk(path.join(root, 'packages/OHMateDebugKit/entry/src'));
  return { hashes, ids, hash: stableHash({ hashes: [...hashes].sort(), ids: [...ids].sort() }) };
}
