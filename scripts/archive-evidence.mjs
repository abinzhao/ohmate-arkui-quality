import fs from 'node:fs/promises';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { evidenceIndex, evidenceHash, verifyEvidenceArchives } from './evidence.mjs';

export async function archiveEvidence(root) {
  const index = await evidenceIndex(root);
  await verifyEvidenceArchives(root);
  const candidates = [], markdown = [];
  async function walk(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || ['.git', 'build', 'dist', 'node_modules', 'oh_modules', '.hvigor',
        '.gradle', '.kotlin', '.idea', '.preview', '.test'].includes(entry.name)) continue;
      const file = path.join(directory, entry.name), relative = path.relative(root, file).split(path.sep).join('/');
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) {
        if (entry.name.endsWith('.md')) markdown.push(file);
        if (/^docs\/(?:acceptance|ui-[^/]+)\//.test(relative) && entry.name.endsWith('.json') &&
          !relative.split('/').some(part => part === 'official' || part.includes('independent')) &&
          (await fs.stat(file)).size > 256 * 1024) candidates.push({ file, relative });
      }
    }
  }
  await walk(root);
  try {
    if ((await fs.lstat(path.join(root, 'docs/evidence'))).isSymbolicLink()) throw Error('EVIDENCE_PATH: docs/evidence');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  let originalBytes = 0;
  for (const candidate of candidates) {
    const bytes = await fs.readFile(candidate.file), sha256 = evidenceHash(bytes);
    JSON.parse(bytes.toString('utf8'));
    if (index.files[candidate.relative] && index.files[candidate.relative].sha256 !== sha256)
      throw Error(`EVIDENCE_CONFLICT: ${candidate.relative}`);
    const archive = `docs/evidence/${sha256}.json.gz`;
    const compressed = gzipSync(bytes, { level: 9 });
    if (!gunzipSync(compressed).equals(bytes)) throw Error(`EVIDENCE_HASH: ${candidate.relative}`);
    await fs.mkdir(path.join(root, 'docs/evidence'), { recursive: true });
    await fs.writeFile(path.join(root, archive), compressed);
    index.files[candidate.relative] = { archive, sha256, bytes: bytes.length };
    originalBytes += bytes.length;
  }
  if (candidates.length) {
    index.files = Object.fromEntries(Object.entries(index.files).sort(([a], [b]) => a.localeCompare(b)));
    const manifest = path.join(root, 'docs/evidence-archives.json');
    await fs.writeFile(`${manifest}.tmp`, JSON.stringify(index, null, 2) + '\n');
    await fs.rename(`${manifest}.tmp`, manifest);
    // 迁移可点击链接；代码片段及原始证据内路径保留历史身份。
    for (const file of markdown) {
      const original = await fs.readFile(file, 'utf8');
      const updated = original.replace(/(!?\[[^\]\n]*\]\()([^\s)]+)([^)]*\))/g, (match, prefix, target, suffix) => {
        const [pathname, fragment] = target.split('#');
        if (/^[a-z][a-z0-9+.-]*:/i.test(pathname) || pathname.startsWith('/')) return match;
        const logical = path.relative(root, path.resolve(path.dirname(file), decodeURIComponent(pathname))).split(path.sep).join('/');
        const entry = index.files[logical];
        if (!entry) return match;
        const archived = path.relative(path.dirname(file), path.join(root, entry.archive)).split(path.sep).join('/');
        return `${prefix}${archived}${fragment ? `#${fragment}` : ''}${suffix}`;
      });
      if (updated !== original) await fs.writeFile(file, updated);
    }
    await verifyEvidenceArchives(root);
    for (const candidate of candidates) await fs.unlink(candidate.file);
  }
  const archives = [...new Set(Object.values(index.files).map(entry => entry.archive))];
  let compressedBytes = 0;
  for (const archive of archives) compressedBytes += (await fs.stat(path.join(root, archive))).size;
  return { archivedFiles: candidates.length, uniqueArchives: archives.length, originalBytes, compressedBytes };
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  if (process.argv.length !== 2) throw Error('用法：pnpm archive:evidence');
  console.log(JSON.stringify(await archiveEvidence(path.resolve(import.meta.dirname, '..')), null, 2));
}
