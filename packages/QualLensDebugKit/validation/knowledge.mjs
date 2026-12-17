import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { KnowledgeIndex } from '../../core/src/knowledge.ts';
import { decodeIndexedKnowledge } from '../../core/src/knowledge-pack.ts';
import { contentHash } from '../../contracts/src/index.ts';

const packPath = process.argv[2] ?? 'build/node/knowledge.json.gz';
const bytes = await fs.readFile(packPath);
const corpus = decodeIndexedKnowledge(bytes) ?? JSON.parse(gunzipSync(bytes).toString('utf8'));
const { loadKnowledgeSources } = await import(pathToFileURL(path.resolve('scripts/knowledge-sources.mjs')).href);
const snapshot = await loadKnowledgeSources(process.cwd());
const originals = new Map(snapshot.sources.flatMap(source => source.paths.map(file => [file, source])));
const damagedOriginals = new Map(snapshot.rawSources.map(raw => [raw.path, Buffer.from(raw.base64, 'base64')]));
const index = await KnowledgeIndex.load(packPath);
const sourceDir = 'packages/core/resources/official/best-practices';
const catalog = JSON.parse(await fs.readFile(path.join(sourceDir, 'sources.json'), 'utf8'));
const holdout = JSON.parse(await fs.readFile(path.join(sourceDir, 'holdout-exclusions.json'), 'utf8'));
const sources = new Set(corpus.sources.map(s => s.url));
const seeds = catalog.filter(item => item.depth === 0);
assert.equal(seeds.length, 31);
for (const seed of seeds) assert.ok(sources.has(seed.url), seed.url);
// Full-reference collection is intentional. The retired holdout must be marked exposed, never presented as independent.
for (const url of holdout.urls) {
  const source = corpus.sources.find(s => s.url === url);
  assert.ok(source?.evaluationExposure, `Missing exposure marker: ${url}`);
}
for (const source of corpus.sources) {
  const text = source.text ?? gunzipSync(Buffer.from(source.body, 'base64')).toString('utf8');
  assert.equal(contentHash(text), source.hash);
  for (const file of source.paths.filter(file => !file.startsWith('official/'))) {
    const original = originals.get(file);
    assert.ok(original, `Missing repository source: ${file}`);
    assert.equal(source.hash, original.hash);
    assert.deepEqual(source.decodingIssues, original.decodingIssues);
    const raw = damagedOriginals.get(file) ?? Buffer.from(original.text);
    if (!raw.equals(Buffer.from(raw.toString('utf8')))) {
      const damage = source.decodingIssues?.find(issue => issue.path === file);
      assert.ok(damage, `Missing UTF-8 damage marker: ${file}`);
      assert.equal(damage.rawHash, createHash('sha256').update(raw).digest('hex'));
      assert.equal(index.issueCatalog().filter(issue => issue.sourceHash === source.hash).length, 0);
    }
  }
}
const rdbCapture = JSON.parse(await fs.readFile('packages/core/resources/official/openharmony/errorcode-data-rdb.json', 'utf8'));
const rdb = corpus.sources.find(source => source.url === rdbCapture.url);
assert.ok(rdb, 'Missing verified OpenHarmony RDB supplement');
assert.equal(rdb.kind, 'openharmony-reference');
assert.equal(rdb.hash, rdbCapture.textHash);
assert.equal(rdb.versionScope, rdbCapture.versionScope);
for (const [, code] of rdbCapture.text.matchAll(/^##\s+(\d{8})\s/gm)) {
  const issue = index.issues(`relationalStore Error code:${code}`).find(issue => issue.sourceHash === rdb.hash);
  assert.ok(issue, `Missing official RDB cause: ${code}`);
  assert.equal(issue.url, rdb.url);
  assert.equal(issue.versionScope, rdb.versionScope);
}
const capability = corpus.sources.find(source => source.kind === 'official-capability-reference');
assert.ok(capability, 'Missing verified HarmonyOS capability reference');
assert.ok(capability.versionScope, 'Missing capability version scope');
const redirects = JSON.parse(await fs.readFile('packages/core/resources/official/redirects.json', 'utf8'));
assert.equal(redirects.schemaVersion, '1.0');
const capturedSlugs = new Set(corpus.sources.map(source => source.url?.split('/').at(-1)).filter(Boolean));
const redirectSlugs = new Set([...Object.keys(redirects.redirects), ...Object.values(redirects.redirects)]
  .map(url => url.split('/').at(-1)));
const retiredSlugs = new Set(redirects.retired.map(url => url.split('/').at(-1)));
for (const source of corpus.sources) {
  const text = source.text ?? gunzipSync(Buffer.from(source.body, 'base64')).toString('utf8');
  for (const match of text.matchAll(/https:\/\/developer\.huawei\.com\/consumer\/cn\/doc\/[a-z0-9_-]+\/(bpta-[a-z0-9_-]+)/g)) {
    const slug = match[1];
    assert.ok(capturedSlugs.has(slug) || redirectSlugs.has(slug) || retiredSlugs.has(slug),
      `${source.paths[0]}: unresolved official link ${match[0]}`);
  }
}
for (const target of Object.values(redirects.redirects))
  assert.ok(capturedSlugs.has(target.split('/').at(-1)), `redirect target not captured: ${target}`);
const examples = [];
for (const query of ['高性能JSON解析', '主线程超时', 'ArkWeb组件安全', '多目标产物构建',
  '应用冻屏日志', 'CppCrash SIGSEGV', 'FD 句柄泄漏', 'ArkTS 内存泄漏']) {
  const hits = index.search(query);
  assert.ok(hits.length, query);
  examples.push({ query, sources: hits.map(hit => ({ source: hit.source, url: hit.url, sourceHash: hit.sourceHash })) });
}
console.log(JSON.stringify({ documents: corpus.sources.length, bytes: bytes.length, seedCoverage: seeds.length,
  officialReferences: corpus.sources.filter(s => s.kind === 'official-reference').length,
  openHarmonyReferences: corpus.sources.filter(s => s.kind === 'openharmony-reference').length,
  exposedSources: corpus.sources.filter(s => s.evaluationExposure).length,
  skills: corpus.inventory.skills.length, coverage: index.coverage(), identity: index.identity, examples }, null, 2));
if (process.argv[3]) {
  const records = index.issueCatalog();
  await fs.writeFile(process.argv[3], JSON.stringify({ identity: index.identity, coverage: index.coverage(),
    inventory: corpus.inventory, sources: corpus.sources.map(({ body, text, ...source }) => source), records }, null, 2));
}
