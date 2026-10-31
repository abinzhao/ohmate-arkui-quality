import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

export async function buildKnowledge(root, out) {
  const skills = path.resolve(process.env.OHMATE_SKILLS_ROOT ?? path.join(root, '../.trae/skills'));
  const sources = new Map();
  let documents = 0, bytes = 0;
  const walk = async dir => {
    for (const entry of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink() || ['node_modules', '.git', 'build'].includes(entry.name)) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile() && entry.name.endsWith('.md')) {
        const buffer = await fs.readFile(file);
        bytes += buffer.length;
        if (buffer.length > 4 * 1024 * 1024 || bytes > 100 * 1024 * 1024) throw Error(`KNOWLEDGE_SIZE: ${path.relative(skills, file)}`);
        const text = buffer.toString('utf8'), hash = createHash('sha256').update(text).digest('hex');
        const relative = path.relative(skills, file).replaceAll('\\', '/');
        const kind = /^(?:SUB_)?SKILL\.md$/.test(entry.name) ? 'skill-guidance' :
          relative.includes('/docs/') ? 'bundled-reference' : 'skill-reference';
        const existing = sources.get(hash);
        if (existing) {
          existing.paths.push(relative);
          if (kind === 'skill-guidance') existing.kind = kind;
        }
        else sources.set(hash, { paths: [relative], hash, kind, body: gzipSync(text, { level: 9 }).toString('base64') });
        documents++;
      }
    }
  };
  for (const entry of (await fs.readdir(skills, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory() && /^(harmonyos-|hmos-|arkts-)/.test(entry.name)) await walk(path.join(skills, entry.name));
  }
  // These captures were reviewed one URL at a time; only the exact hashed article body is evidence.
  const official = path.join(root, 'docs/acceptance/IDE-expansion-20261031/official');
  const catalog = JSON.parse(await fs.readFile(path.join(official, 'sources.json'), 'utf8'));
  for (const item of catalog) {
    if (!/^ide-[a-z0-9-]+$/.test(item.slug) ||
      item.url !== `https://developer.huawei.com/consumer/cn/doc/doccenter-deveco-studio/${item.slug}`)
      throw Error('KNOWLEDGE_OFFICIAL_PATH');
    const capture = JSON.parse(await fs.readFile(path.join(official, `${item.slug}.json`), 'utf8'));
    const text = capture.text, hash = createHash('sha256').update(text).digest('hex');
    if (capture.url !== item.url || capture.title !== item.title || capture.textHash !== hash || item.textHash !== hash)
      throw Error('KNOWLEDGE_OFFICIAL_HASH');
    bytes += Buffer.byteLength(text);
    if (Buffer.byteLength(text) > 4 * 1024 * 1024 || bytes > 100 * 1024 * 1024) throw Error('KNOWLEDGE_SIZE');
    const relative = `official/deveco/${item.slug}.md`;
    sources.set(`official:${hash}`, { paths: [relative], hash, kind: 'official-reference',
      url: item.url, acquiredAt: item.acquiredAt, body: gzipSync(text, { level: 9 }).toString('base64') });
    documents++;
  }
  if (!documents) throw Error('KNOWLEDGE_EMPTY: 请设置 OHMATE_SKILLS_ROOT');
  const data = gzipSync(JSON.stringify({ schemaVersion: '1.0', sources: [...sources.values()] }), { level: 9 });
  if (data.length > 24 * 1024 * 1024) throw Error('KNOWLEDGE_BUNDLE_SIZE');
  await fs.writeFile(path.join(out, 'knowledge.json.gz'), data);
  console.log(`知识资料 ${documents} 份，去重 ${sources.size} 份，压缩 ${data.length} bytes`);
}
