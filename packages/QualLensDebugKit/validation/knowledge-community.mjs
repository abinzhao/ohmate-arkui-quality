import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash } from '../../contracts/src/index.ts';
import { KnowledgeIndex } from '../../core/src/knowledge.ts';
import { buildKnowledgeSearch } from '../../core/src/index.ts';

const root = path.resolve('packages/core/resources/official/policy');

async function load() {
  const catalog = JSON.parse(await fs.readFile(path.join(root, 'sources.json'), 'utf8'));
  const sources = [];
  for (const item of catalog) {
    const capture = JSON.parse(await fs.readFile(path.join(root, `${item.slug}.json`), 'utf8'));
    assert.equal(capture.textHash, contentHash(capture.text), `${item.slug} 正文 hash 不匹配`);
    assert.equal(capture.title, item.title);
    assert.equal(capture.url, item.url);
    assert.equal(capture.versionScope, item.versionScope);
    assert.ok(item.url.startsWith('https://'));
    assert.ok(item.versionScope.length > 0 && item.versionScope.length <= 500);
    sources.push({ paths: [`official/policy/${item.slug}.md`], hash: capture.textHash, text: capture.text,
      kind: 'official-reference', url: item.url, acquiredAt: item.acquiredAt, versionScope: item.versionScope });
  }
  return sources;
}

test('API26、AppAnalyzer、Skill、HarmonyOS 7 与社区 FAQ 快照可检索且可回读原文', async () => {
  const sources = await load();
  assert.equal(sources.length, 5);
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources, search: buildKnowledgeSearch(sources) });
  const cases = [
    ['PC 应用窗口透明', 'community-faq-20261203', 'windowStage'],
    ['AppAnalyzer', 'appanalyzer-20261203', 'incomplete'],
    ['LIFECYCLE_TIMEOUT', 'api26-changes-20261203', 'NativeModuleErrorInfo'],
    ['materialLevel', 'h7-design-20261203', 'ImmersiveMaterial'],
    ['AgentCard', 'skill-review-20261203', 'intents']
  ];
  for (const [query, slug, expected] of cases) {
    const before = index.searchStats().decodedDocuments;
    const hits = index.search(query);
    assert.ok(hits.length, `${query} 无命中`);
    assert.ok(hits[0].source.endsWith(`official/policy/${slug}.md`), `${query} 首条为 ${hits[0].source}`);
    assert.ok(index.searchStats().decodedDocuments - before <= 8, `${query} 解码文档过多`);
    const body = index.read(hits[0].id, hits[0].sourceHash, 1, 200);
    assert.ok(body.text.includes(expected), `${query} 首条正文不可回读 ${expected}`);
    assert.ok(body.text.length > 0);
  }
  const bytes = sources.reduce((sum, source) => sum + Buffer.byteLength(source.text), 0);
  assert.ok(bytes <= 32 * 1024, `知识快照超出预算：${bytes}`);
});

test('发行构建登记官方 policy 目录并校验 URL、版本与正文 hash', async () => {
  const build = await fs.readFile(path.resolve('scripts/build-knowledge.mjs'), 'utf8');
  assert.match(build, /official\/policy/);
  assert.match(build, /KNOWLEDGE_POLICY_SOURCE/);
  assert.match(build, /KNOWLEDGE_POLICY_HASH/);
  const catalog = JSON.parse(await fs.readFile(path.join(root, 'sources.json'), 'utf8'));
  assert.ok(catalog.every(item => /^https:\/\/(developer\.huawei\.com|device\.harmonyos\.com)\//.test(item.url)));
  assert.ok(catalog.every(item => Number.isFinite(Date.parse(item.acquiredAt))));
});
