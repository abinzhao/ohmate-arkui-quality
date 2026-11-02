import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { KnowledgeIndex } from '../../core/src/knowledge.ts';
import { contentHash } from '../../contracts/src/index.ts';

const bytes = await fs.readFile('build/node/knowledge.json.gz');
const corpus = JSON.parse(gunzipSync(bytes).toString('utf8'));
const index = new KnowledgeIndex(corpus);
const sourceDir = 'packages/core/resources/official/best-practices';
const catalog = JSON.parse(await fs.readFile(path.join(sourceDir, 'sources.json'), 'utf8'));
const holdout = JSON.parse(await fs.readFile(path.join(sourceDir, 'holdout-exclusions.json'), 'utf8'));
const sources = new Set(corpus.sources.map(s => s.url));
const seeds = catalog.filter(item => item.depth === 0);
assert.equal(seeds.length, 31);
for (const seed of seeds) assert.ok(sources.has(seed.url), seed.url);
for (const url of holdout.urls) assert.ok(!sources.has(url), `Holdout leaked: ${url}`);
const forbiddenCode = new Set(holdout.codeHashes), forbiddenWindows = new Set(holdout.windowHashes);
for (const source of corpus.sources) {
  assert.ok(!holdout.sourceHashes.includes(source.hash));
  const text = gunzipSync(Buffer.from(source.body, 'base64')).toString('utf8');
  for (const block of text.matchAll(/^```[^\n]*\n([\s\S]*?)^```[ \t]*$/gm)) {
    assert.ok(!forbiddenCode.has(contentHash(block[1].replace(/\s+/g, ''))), source.paths[0]);
    const lines = block[1].split('\n').map(line => line.replace(/\s+/g, '')).filter(Boolean);
    for (let i = 0; i + 8 <= lines.length; i++)
      assert.ok(!forbiddenWindows.has(contentHash(lines.slice(i, i + 8).join(''))), source.paths[0]);
  }
}
const examples = [];
for (const query of ['高性能JSON解析', '主线程超时', 'ArkWeb组件安全', '多目标产物构建']) {
  const hits = index.search(query);
  assert.ok(hits.length, query);
  examples.push({ query, sources: hits.map(hit => ({ source: hit.source, url: hit.url, sourceHash: hit.sourceHash })) });
}
console.log(JSON.stringify({ documents: corpus.sources.length, bytes: bytes.length, seedCoverage: seeds.length,
  officialReferences: corpus.sources.filter(s => s.kind === 'official-reference').length,
  withheldSources: holdout.urls.length, knownSnippetOverlap: 0, identity: index.identity, examples }, null, 2));
