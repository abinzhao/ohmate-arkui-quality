import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { contentHash } from '../../contracts/src/index.ts';
import { KnowledgeIndex } from '../../core/src/knowledge.ts';
import { packKnowledgeIssues } from '../../core/src/knowledge-issues.ts';
import { encodeIndexedKnowledge } from '../../core/src/knowledge-pack.ts';
import * as core from '../../core/src/index.ts';

const source = (name, text) => ({ paths: [`reference/${name}.md`], hash: contentHash(text), text, kind: 'bundled-reference' });
test('indexed pack serves the same queries and validates bodies only when read', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-indexed-pack-'));
  const sources = [source('list', '# LazyForEach\n## 错误码 2300006\n优化列表'), source('freeze', '# APPFREEZE\n线程阻塞')];
  const file = path.join(folder, 'knowledge.json.gz');
  const baseline = new KnowledgeIndex({ schemaVersion: '1.0', sources });
  const corpus = { schemaVersion: '1.0', sources: sources.map(({ text, ...meta }) =>
    ({ ...meta, body: gzipSync(text).toString('base64') })), search: core.packKnowledgeSearch(core.buildKnowledgeSearch(sources)),
    issues: packKnowledgeIssues(baseline.issueCatalog()) };
  try {
    const bytes = encodeIndexedKnowledge(corpus);
    await fs.writeFile(file, bytes);
    const index = await KnowledgeIndex.load(file);
    assert.equal(index.identity, createHash('sha256').update(bytes).digest('hex'));
    assert.deepEqual(index.catalog(), baseline.catalog());
    assert.deepEqual(index.coverage(), baseline.coverage());
    assert.deepEqual(index.issueCatalog(), baseline.issueCatalog());
    assert.deepEqual(index.search('LazyForEach'), baseline.search('LazyForEach'));
    const hit = baseline.search('APPFREEZE')[0];
    assert.deepEqual(index.read(hit.id, hit.sourceHash), baseline.read(hit.id, hit.sourceHash));
    assert.deepEqual(KnowledgeIndex.loadSync(file).search('APPFREEZE'), baseline.search('APPFREEZE'));

    const changed = structuredClone(corpus);
    changed.sources[1].body = gzipSync('different content').toString('base64');
    await fs.writeFile(file, encodeIndexedKnowledge(changed));
    const suspect = await KnowledgeIndex.load(file);
    assert.equal(suspect.searchStats().decodedDocuments, 0);
    assert.deepEqual(suspect.search('LazyForEach'), baseline.search('LazyForEach'));
    assert.throws(() => suspect.read(hit.id, hit.sourceHash), /KNOWLEDGE_HASH/);

    const broken = Buffer.from(bytes.subarray(0, bytes.length - 1));
    await fs.writeFile(file, broken);
    await assert.rejects(KnowledgeIndex.load(file), /KNOWLEDGE_PACK/);

    const badIndex = Buffer.from(bytes);
    const indexOffset = 12 + badIndex.readUInt32LE(8);
    badIndex[indexOffset] ^= 1;
    await fs.writeFile(file, badIndex);
    assert.throws(() => KnowledgeIndex.loadSync(file), /KNOWLEDGE_PACK_HASH/);

    await fs.writeFile(file, gzipSync(JSON.stringify(corpus)));
    assert.deepEqual((await KnowledgeIndex.load(file)).search('LazyForEach'), baseline.search('LazyForEach'));
  } finally { await fs.rm(folder, { recursive: true, force: true }); }
});
test('indexed search decodes only matching documents and provides a hash-bound catalog/read roundtrip', () => {
  const sources = Array.from({ length: 120 }, (_, i) => source(`unrelated${i}`, `# topic${i}\ntext${i}`));
  sources.push(source('arkui', '# Grid 性能\n## 错误 2300006\n滑动列表 LazyForEach 减少耗时'));
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources });
  const before = index.searchStats().decodedDocuments;
  const hits = index.search('LazyForEach');
  assert.equal(hits.length, 1);
  assert.ok(index.searchStats().decodedDocuments - before <= 1);
  const page = index.catalog(120, 10);
  assert.equal(page.total, 121);
  const body = index.read(page.items[0].id, page.items[0].sourceHash, 1, 3);
  assert.equal(body.text, sources[120].text);
  assert.equal(body.startLine, 1); assert.equal(body.endLine, 3);
  assert.equal(index.search('unknownEmpty').length, 0);
  assert.throws(() => index.read(page.items[0].id, '0'.repeat(64), 1, 3), /KNOWLEDGE_STALE/);
  assert.throws(() => index.read(page.items[0].id, page.items[0].sourceHash, 0, 3), /KNOWLEDGE_RANGE/);
});
test('packed corpus verifies requested bodies and keeps an unusable issue catalog out of plain search', () => {
  const sources = [source('main', '# LazyForEach\nfirst result'), source('other', '# APPFREEZE\nunrelated')];
  const search = core.packKnowledgeSearch(core.buildKnowledgeSearch(sources));
  const packed = sources.map(({ text, ...meta }, i) =>
    ({ ...meta, body: gzipSync(i ? text + '\nmodified' : text).toString('base64') }));
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: packed, search,
    issues: gzipSync(JSON.stringify([{ sourceHash: 'invalid' }])).toString('base64') });
  assert.equal(index.search('LazyForEach')[0].sourceHash, sources[0].hash);
  assert.throws(() => index.search('APPFREEZE'), /KNOWLEDGE_HASH/);
  assert.throws(() => index.issueCatalog(), /KNOWLEDGE_ISSUE/);
  assert.throws(() => index.issueCatalog(), /KNOWLEDGE_ISSUE/);
});
test('grouped catalog preserves error ranking, full catalog and coverage without decoding unrelated groups', () => {
  const sources = Array.from({ length: 300 }, (_, i) => source(`errors${i}`,
    `# API 错误码\n## ${i === 0 || i === 139 ? '2300006' : (4100000 + i)}\n调用示例 ${i} 失败`));
  const current = new KnowledgeIndex({ schemaVersion: '1.0', sources });
  const records = current.issueCatalog();
  assert.ok(records.length > 128);
  const issues = packKnowledgeIssues(records);
  const search = core.packKnowledgeSearch(core.buildKnowledgeSearch(sources));
  const packed = sources.map(({ text, ...meta }) => ({ ...meta, body: gzipSync(text).toString('base64') }));
  const indexed = new KnowledgeIndex({ schemaVersion: '1.0', sources: packed, search, issues });
  const query = 'API 2300006';
  assert.deepEqual(indexed.issues(query), current.issues(query));
  assert.deepEqual(indexed.issues('not an error code'), []);
  assert.deepEqual(indexed.coverage(), current.coverage());
  assert.deepEqual(indexed.issueCatalog(), records);

  const untouched = issues.groups.findIndex((_, i) => !issues.codes['2300006'].includes(i));
  assert.ok(untouched >= 0);
  const groups = [...issues.groups];
  groups[untouched] = Buffer.from('invalid group').toString('base64');
  const broken = new KnowledgeIndex({ schemaVersion: '1.0', sources: packed, search, issues: { ...issues, groups } });
  assert.deepEqual(broken.issues(query), current.issues(query));
  assert.deepEqual(broken.coverage(), current.coverage());
  assert.throws(() => broken.issueCatalog(), /KNOWLEDGE_ISSUE/);
  const misrouted = new KnowledgeIndex({ schemaVersion: '1.0', sources: packed, search,
    issues: { ...issues, codes: { ...issues.codes, '2300006': [untouched] } } });
  assert.throws(() => misrouted.issues(query), /KNOWLEDGE_ISSUE_DIRECTORY/);
});
test('prebuilt index rejects corruption rather than silently reporting no hits', () => {
  const sources = [source('freeze', '# APPFREEZE\nReason: THREAD_BLOCK_6S')];
  const search = core.buildKnowledgeSearch(sources);
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources, search });
  assert.equal(index.search('APPFREEZE')[0].sourceHash, sources[0].hash);
  search.postings.appfreeze = [];
  assert.throws(() => new KnowledgeIndex({ schemaVersion: '1.0', sources, search }), /KNOWLEDGE_INDEX/);
});
test('columnar index serves identical hits without materialising every posting', () => {
  const sources = [source('arkui', '# Grid 性能\n滑动列表 LazyForEach 减少耗时'), source('freeze', '# APPFREEZE\nTHREAD_BLOCK_6S')];
  const logical = core.buildKnowledgeSearch(sources);
  const packed = core.packKnowledgeSearch(logical);
  assert.equal(packed.encoding, 'columnar-delta-v1');
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources, search: packed });
  assert.deepEqual(index.search('LazyForEach').map(hit => hit.source), [sources[0].paths[0]]);
  assert.equal(index.search('APPFREEZE')[0].source, sources[1].paths[0]);
  assert.equal(index.search('unknownEmpty').length, 0);
  assert.equal(index.searchStats().terms, Object.keys(logical.postings).length);
  assert.equal(index.searchStats().chunks, logical.chunks.length);
});
test('columnar index rejects tampered bodies, offsets and hashes', () => {
  const sources = [source('arkui', '# Grid 性能\n滑动列表 LazyForEach 减少耗时')];
  const packed = core.packKnowledgeSearch(core.buildKnowledgeSearch(sources));
  const tampered = { ...packed, body: `${packed.body.slice(0, -4)}AAAA` };
  assert.throws(() => new KnowledgeIndex({ schemaVersion: '1.0', sources, search: tampered }), /KNOWLEDGE_INDEX/);
  const offsets = { ...packed, postingOffsets: Buffer.from(new Uint32Array([0, 1])).toString('base64') };
  assert.throws(() => new KnowledgeIndex({ schemaVersion: '1.0', sources, search: offsets }), /KNOWLEDGE_INDEX/);
  const identity = { ...packed, identity: '0'.repeat(64) };
  assert.throws(() => new KnowledgeIndex({ schemaVersion: '1.0', sources, search: identity }), /KNOWLEDGE_INDEX/);
  const other = { ...packed, sourceIdentity: '0'.repeat(64) };
  assert.throws(() => new KnowledgeIndex({ schemaVersion: '1.0', sources, search: other }), /KNOWLEDGE_INDEX/);
});
test('exact titles and error codes retain source scope without substring code matches', () => {
  const sources = [source('exact', '# 高性能JSON解析\n标题命中'),
    source('mention', '# unrelated\n高性能JSON解析'), source('code', '# 2300006\nAPI 出错'),
    source('not-code', '# 123000069\n不是目标'), source('symbolic', '# BUSINESS_THREAD_BLOCK_6S\n业务线程')];
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources });
  assert.equal(index.search('高性能JSON解析')[0].source, sources[0].paths[0]);
  assert.deepEqual(index.search('code:2300006').map(h => h.source), [sources[2].paths[0]]);
  assert.equal(index.search('BUSINESS_THREAD_BLOCK_6S')[0].source, sources[4].paths[0]);
});

test('版本适用性、符号精确命中与片段回读排序增强，冻结查询集首条/无匹配/回读不退步', () => {
  const sources = [
    { ...source('old', '# 旧版材质\nAPI 20 systemMaterial 需要降级处理'), versionScope: 'API 20' },
    { ...source('new', '# 新版材质\nAPI 26 systemMaterial 支持新材质'), versionScope: 'HarmonyOS 7.0.0 (API 26)' },
    source('symbol', '# LazyForEach 列表\nLazyForEach 需要稳定 key'),
    source('mention', '# 列表优化\n使用懒加载和稳定 key，不提及完整符号拆分')
  ];
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources });
  const versionHits = index.search('API 26 systemMaterial');
  assert.equal(versionHits[0].source, sources[1].paths[0], '显式 API 26 查询应优先适用版本');
  assert.equal(versionHits.find(hit => hit.source === sources[0].paths[0])?.applicable, false);
  assert.equal(versionHits.find(hit => hit.source === sources[1].paths[0])?.applicable, true);
  const optionHits = index.search('systemMaterial', 5, { api: '26.0.1' });
  assert.equal(optionHits[0].source, sources[1].paths[0], '26.0.1 与 API 26 同 Level，选项应提升适用文档');
  assert.equal(optionHits[0].applicable, true);
  const symbolHits = index.search('LazyForEach');
  assert.equal(symbolHits[0].source, sources[2].paths[0], '符号查询应优先精确标题/路径命中');
  assert.equal(symbolHits[0].symbolMatch, true);
  assert.equal(index.search('不存在物种XYZ').length, 0, '无匹配查询保持空结果');

  const frozenQueries = [
    { query: 'API 26 systemMaterial', expect: sources[1].paths[0] },
    { query: 'LazyForEach', expect: sources[2].paths[0] },
    { query: '  ', expect: undefined }
  ];
  for (const item of frozenQueries) {
    const hits = index.search(item.query);
    assert.equal(hits[0]?.source, item.expect, `冻结查询集不退步: ${item.query}`);
    if (hits[0]) {
      const body = index.read(hits[0].id, hits[0].sourceHash, undefined, undefined, item.query);
      assert.ok(body.text.trim().length > 0);
      assert.equal(body.sourceHash, hits[0].sourceHash);
      if (item.query === 'LazyForEach') {
        assert.match(body.text, /LazyForEach/);
        assert.equal(body.focusLine, hits[0].startLine);
      }
    }
  }
  const multi = source('long', '# 长文档\n' + Array.from({ length: 80 }, (_, i) => `line-${i}`).join('\n') +
    '\nLazyForEach target\n' + Array.from({ length: 80 }, (_, i) => `tail-${i}`).join('\n'));
  const longIndex = new KnowledgeIndex({ schemaVersion: '1.0', sources: [multi] });
  const hit = longIndex.search('LazyForEach')[0];
  const focused = longIndex.read(hit.id, hit.sourceHash, undefined, undefined, 'LazyForEach');
  assert.match(focused.text, /LazyForEach target/);
  assert.ok(focused.focusLine > focused.startLine && focused.focusLine <= focused.endLine);
  assert.throws(() => longIndex.read(hit.id, hit.sourceHash, 1, 10, ' '), /KNOWLEDGE_FOCUS/);
});

test('explicit platform queries do not substitute another platform and rank direct error entries first', () => {
  const oh = {
    ...source('oh', '# 数据管理错误码\n## 14800014 目标实例已关闭\n连接对象已关闭\n## UIAbility\n只提及能力名称'),
    kind: 'openharmony-reference',
    url: 'https://gitee.com/openharmony/docs/raw/master/zh-cn/application-dev/reference/apis-arkdata/errorcode-data-rdb.md',
    versionScope: 'OpenHarmony master', acquiredAt: '2026-11-30'
  };
  const harmony = source('harmony', '# UIAbility onCreate\nHarmonyOS 应用启动参考');
  const mention = source('mention', '# 安全代码 code:14800014\n只提及该编号');
  const fixtures = [mention, harmony, oh];
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: fixtures,
    search: core.packKnowledgeSearch(core.buildKnowledgeSearch(fixtures)) });
  assert.equal(index.search('code:14800014')[0]?.source, oh.paths[0]);
  assert.equal(index.search('OpenHarmony 14800014')[0]?.source, oh.paths[0]);
  assert.deepEqual(index.search('OpenHarmony UIAbility onCreate'), []);
  assert.equal(index.search('HarmonyOS UIAbility onCreate')[0]?.source, harmony.paths[0]);
  assert.ok(index.search('HarmonyOS 14800014').every(hit => hit.kind !== 'openharmony-reference'));
});

test('paginated search reports the true total and structured fault rules are searchable', async () => {
  const sources = Array.from({ length: 12 }, (_, i) => source(`permission-${i}`, `# 权限 ${i}\n申请权限前说明用途`));
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources });
  const page = index.searchPage('权限', 0, 5);
  assert.equal(page.total, 12);
  assert.equal(page.items.length, 5);
  const next = index.searchPage('权限', 5, 5);
  assert.equal(next.items.length, 5);
  assert.notEqual(next.items[0].id, page.items[0].id);
  const rules = await core.searchFaultRules(process.cwd(), { query: '主线程', limit: 10 });
  assert.ok(rules.total > 0);
  assert.ok(rules.items.some(item => item.type === 'fault-rule' && item.matchedFields.length));
});

test('paginated search beyond the bounded top-K window preserves totals and ordering', () => {
  const sources = Array.from({ length: 1100 }, (_, i) => source(`permission-${i}`, `# 权限 ${i}\n申请权限前说明用途`));
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources,
    search: core.packKnowledgeSearch(core.buildKnowledgeSearch(sources)) });
  const first = index.searchPage('权限', 0, 5);
  assert.equal(first.total, 1100);
  const deep = index.searchPage('权限', 1025, 50);
  assert.equal(deep.total, 1100);
  assert.equal(deep.items.length, 50);
  assert.deepEqual(deep, index.searchPage('权限', 1025, 50));
  assert.equal(deep.items[0].documentId, index.catalog(1025, 1).items[0].id);
});

test('cached excerpts and issue groups keep returned values isolated', () => {
  const sources = [source('list', '# LazyForEach\n## 错误码 2300006\n优化列表')];
  const baseline = new KnowledgeIndex({ schemaVersion: '1.0', sources });
  const corpus = { schemaVersion: '1.0', sources: sources.map(({ text, ...meta }) => ({ ...meta, body: gzipSync(text).toString('base64') })),
    search: core.packKnowledgeSearch(core.buildKnowledgeSearch(sources)), issues: packKnowledgeIssues(baseline.issueCatalog()) };
  const index = new KnowledgeIndex(corpus);
  const hit = index.search('LazyForEach')[0];
  const expectedHit = structuredClone(hit);
  hit.aliases.push('mutated'); hit.versions.push('mutated');
  assert.deepEqual(index.search('LazyForEach')[0], expectedHit);
  const issue = index.issues('2300006')[0];
  assert.ok(issue);
  const expectedIssue = structuredClone(issue);
  issue.codes.push('mutated'); issue.versions.push('mutated'); issue.requiredEvidence.push('mutated');
  assert.deepEqual(index.issues('2300006')[0], expectedIssue);
});

if (process.argv.includes('--corpus')) test('fixed development queries report cold/hot timings, memory and source identities', async () => {
  const start = performance.now();
  const index = await KnowledgeIndex.load('build/node/knowledge.json.gz');
  const coldMs = performance.now() - start;
  const queries = ['高性能JSON解析', '主线程超时', 'ArkWeb组件安全', '多目标产物构建',
    'Error code:14800014 relationalStore', 'LazyForEach', 'BUSINESS_THREAD_BLOCK_6S'];
  const results = queries.map(query => {
    const start = performance.now(), hits = index.search(query);
    const coldQueryMs = performance.now() - start, again = performance.now();
    const hot = index.search(query), hotMs = performance.now() - again;
    assert.ok(hits.length, query);
    assert.deepEqual(hot.map(h => h.id), hits.map(h => h.id));
    return { query, coldQueryMs, hotMs, source: hits[0].source, hash: hits[0].sourceHash };
  });
  console.log(JSON.stringify({ coldMs, rss: process.memoryUsage().rss, stats: index.searchStats(), results }));
});

if (process.argv.includes('--corpus')) test('packaged corpus cites the OpenHarmony UIAbility onCreate contract', async () => {
  const index = await KnowledgeIndex.load('build/node/knowledge.json.gz');
  const [hit] = index.search('OpenHarmony UIAbility onCreate');
  assert.equal(hit?.kind, 'openharmony-reference');
  assert.equal(hit.heading, 'UIAbility onCreate');
  assert.match(hit.versionScope, /OpenHarmony/);
  const body = index.read(hit.documentId, hit.sourceHash, hit.startLine, hit.endLine);
  assert.match(body.text, /onCreate\(want: Want, launchParam: AbilityConstant\.LaunchParam\): void/);
  assert.match(body.text, /冷启动/);
  const [harmony] = index.search('HarmonyOS UIAbility onCreate');
  assert.ok(harmony && harmony.kind !== 'openharmony-reference');
});

if (process.argv.includes('--corpus')) test('AppGallery screenshot lookup leads to the Huawei review guidance', async () => {
  const index = await KnowledgeIndex.load('build/node/knowledge.json.gz');
  const [hit] = index.search('AppGallery 截图');
  assert.equal(hit?.source, 'official/appgallery/app-info-20261109-screenshots.md');
  assert.match(hit.url, /^https:\/\/developer\.huawei\.com\/consumer\/cn\/forum\/topic\//);
  assert.match(hit.excerpt, /应用截图不符合规范/);
  assert.match(hit.excerpt, /agc-help-app-visual-asset-spec/);
  assert.equal(index.read(hit.documentId, hit.sourceHash, hit.startLine, hit.endLine).text, hit.excerpt);
});
