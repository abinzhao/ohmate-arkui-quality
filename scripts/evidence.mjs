import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

export const evidenceHash = bytes => createHash('sha256').update(bytes).digest('hex');

async function safeFile(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) ||
    relative.split(/[\\/]/).some(part => !part || part === '..' || part === '.'))
    throw Error(`EVIDENCE_PATH: ${relative}`);
  let file = root;
  for (const part of relative.split('/')) {
    file = path.join(file, part);
    try { if ((await fs.lstat(file)).isSymbolicLink()) throw Error(`EVIDENCE_PATH: ${relative}`); }
    catch (error) { if (error.code === 'ENOENT') break; throw error; }
  }
  return path.join(root, relative);
}

export async function evidenceIndex(root) {
  const file = await safeFile(root, 'docs/evidence-archives.json');
  let index;
  try { index = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return { schemaVersion: '1.0', files: {} }; throw error; }
  if (index.schemaVersion !== '1.0' || !index.files || typeof index.files !== 'object' || Array.isArray(index.files))
    throw Error('EVIDENCE_INDEX');
  return index;
}

async function archivedBytes(root, entry) {
  const file = await safeFile(root, entry.archive);
  if (!/^docs\/evidence\/[a-f0-9]{64}\.json\.gz$/.test(entry.archive) ||
    !/^[a-f0-9]{64}$/.test(entry.sha256) || !Number.isSafeInteger(entry.bytes) || entry.bytes <= 0)
    throw Error('EVIDENCE_INDEX_ENTRY');
  const bytes = gunzipSync(await fs.readFile(file), { maxOutputLength: 128 * 1024 * 1024 });
  if (bytes.length !== entry.bytes || evidenceHash(bytes) !== entry.sha256) throw Error(`EVIDENCE_HASH: ${entry.archive}`);
  return bytes;
}

/** 返回归档前的原始字节；旧验收索引与身份哈希无需换绑。 */
export async function readEvidence(root, relative) {
  const file = await safeFile(root, relative);
  const index = await evidenceIndex(root);
  const entry = index.files[relative];
  if (entry) return archivedBytes(root, entry);
  return fs.readFile(file);
}

export async function verifyEvidenceArchives(root) {
  const index = await evidenceIndex(root), seen = new Set();
  for (const [logical, entry] of Object.entries(index.files)) {
    await safeFile(root, logical);
    if (seen.has(entry.archive)) {
      const first = Object.values(index.files).find(item => item.archive === entry.archive);
      if (entry.sha256 !== first.sha256 || entry.bytes !== first.bytes) throw Error('EVIDENCE_INDEX_ALIAS');
    } else {
      await archivedBytes(root, entry);
      seen.add(entry.archive);
    }
  }
  return { files: Object.keys(index.files).length, archives: seen.size };
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  if (process.argv.length !== 3) throw Error('用法：node scripts/evidence.mjs docs/<原始证据路径.json>');
  process.stdout.write(await readEvidence(path.resolve(import.meta.dirname, '..'), process.argv[2]));
}
