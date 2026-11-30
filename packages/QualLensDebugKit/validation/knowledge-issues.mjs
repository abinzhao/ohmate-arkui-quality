import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { KnowledgeIndex } from '../../core/src/knowledge.ts';
import { analyzeDiagnostics } from '../../core/src/diagnostics.ts';
import { contentHash } from '../../contracts/src/index.ts';
import { crash } from '../../core/src/crash.ts';
import { runAgent } from '../../agent-runtime/src/index.ts';

const source = (file, text) => ({ paths: [file], hash: contentHash(text), kind: 'skill-reference', text });
const codes = (module, rows) => source(`hmos-apifault-analysis/references/knowledge/${module}/error_codes.json`, JSON.stringify(rows));
test('error maps become scoped candidates with source pointers, causes and evidence boundaries', () => {
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: [
    codes('multimedia_player_framework', [{ code: '5400103', message: 'IO Error', description: '检查 URI 可达性与文件读取。' }]),
    codes('another_module', [{ code: '5400103', message: 'Other IO error', description: '核对另一模块' }]),
    source('hmos-apifault-analysis/references/knowledge/multimedia_player_framework/api_chain.json',
      JSON.stringify([{ api_name: 'AVPlayer.prepare', impl_func: 'PlayerServer::Prepare' }]))
  ] });
  const result = analyzeDiagnostics('AVPlayer.prepare failed Error code:5400103', index);
  assert.equal(result.issueMatches.length, 2);
  const issue = result.issueMatches[0];
  assert.equal(issue.module, 'multimedia_player_framework');
  assert.equal(issue.code, '5400103');
  assert.equal(issue.pointer, '/0');
  assert.equal(issue.confidence, 'candidate');
  assert.match(issue.cause, /URI/);
  assert.ok(issue.requiredEvidence.length);
  assert.equal(issue.sourceHash, contentHash(JSON.stringify([{ code: '5400103', message: 'IO Error', description: '检查 URI 可达性与文件读取。' }])));
});
test('short codes need error context and never imply a unique cause or module', () => {
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: [
    codes('camera', [{ code: '801', message: 'Unsupported', description: 'Camera capability unavailable' }]),
    codes('media', [{ code: '801', message: 'Unsupported', description: 'Media capability unavailable' }])
  ] });
  assert.deepEqual(analyzeDiagnostics('frame=801 size=201 line:401', index).codes, []);
  const result = analyzeDiagnostics('BusinessError code:801', index);
  assert.deepEqual(result.codes, ['801']);
  assert.equal(result.issueMatches.length, 2);
  assert.ok(result.missing.some(s => /模块|API/.test(s)));
  assert.equal(result.issueMatches.every(i => i.confidence === 'candidate'), true);
});
test('codes match whole tokens; successful return values are not fault candidates', () => {
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: [
    codes('sample', [{ code: '0', message: 'Success', description: '操作成功' },
      { code: '401', message: 'Invalid Parameter', description: '检查参数' },
      { code: '140100', message: 'Other', description: '另一个错误' }])
  ] });
  assert.deepEqual(index.issues('Error code:0'), []);
  assert.deepEqual(index.issues('Error code:401').map(i => i.code), ['401']);
  assert.deepEqual(index.issues('Error code:940100'), []);
});
test('Markdown error sections preserve complete context and exact source ranges', () => {
  const text = '# API\n\n## 201 权限校验失败\n\n原因：缺少权限声明。\n\n**解决方法**：检查 module.json5。\n\n## 401 参数错误\n检查类型。';
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: [source('harmonyos-example/docs/errors.md', text)] });
  const hits = index.issues('Error code:201');
  assert.equal(hits.length, 1);
  assert.match(hits[0].excerpt, /解决方法/);
  assert.equal(hits[0].excerpt, text.split('\n').slice(hits[0].startLine - 1, hits[0].endLine).join('\n'));
  assert.equal(index.issueCatalog().some(i => i.codes.includes('401')), true);
});
test('ArkTS restrictions are indexed without claiming an arbitrary source is faulty', () => {
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: [
    source('arkts-grammar-standards/docs/syntax.md', '# Rules\n## arkts-no-any-unknown\n不支持 any 和 unknown；使用明确类型。\n## 正确写法\n示例。')
  ] });
  const result = analyzeDiagnostics('ERROR arkts-no-any-unknown at Main.ets:8:2', index);
  assert.ok(result.issueMatches.some(i => i.codes.includes('arkts-no-any-unknown')));
  assert.equal(index.issues('let value: any;').length, 0);
});
test('plain official error tables and chapters keep codes with the associated cause', () => {
  const table = '# HTTP\n错误码ID\t错误信息\n401\tParameter error.\n2300006\tFailed to resolve the host name.\n\n示例：\n```ts\n2300007\tNot a table row\n```';
  const chapter = '# HTTP错误码\n2300006 域名解析失败\n错误信息\n\nFailed to resolve the host name.\n\n错误描述\n服务器的域名无法解析。\n\n可能原因\n传入的服务器域名不正确或不存在。\n\n处理步骤\n检查域名。\n\n2300007 连接失败\n错误信息\nFailed to connect.\n\n进程记录\n9999999 某进程';
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: [
    source('harmonyos-network-kit/text/http.md', table),
    source('harmonyos-network-kit/text/errors.md', chapter)
  ] });
  const matches = index.issues('http.request 错误码2300006');
  assert.equal(matches.length, 2);
  assert.deepEqual(index.issues('http.request 2300006'), matches);
  assert.deepEqual(index.issues('frame=2300006 size=401'), []);
  assert.ok(matches.some(i => i.excerpt.includes('传入的服务器域名不正确或不存在')));
  for (const match of matches) {
    const original = match.source.endsWith('/http.md') ? table : chapter;
    assert.equal(match.excerpt, original.split('\n').slice(match.startLine - 1, match.endLine).join('\n'));
    assert.ok(!match.excerpt.includes('2300007'));
  }
  assert.ok(!index.issueCatalog().some(i => i.codes.includes('9999999')));
  assert.ok(!index.issues('Error code:2300007').some(i => i.source.endsWith('/http.md')));
});
test('malformed JSON remains retrievable and explicitly unstructured', () => {
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: [
    source('hmos-apifault-analysis/references/knowledge/rdb/error_codes.json',
      '[{"code":"14800000","description":')
  ] });
  assert.ok(index.search('14800000').length);
  assert.ok(index.coverage().warnings.some(s => /JSON/.test(s)));
  assert.equal(index.issues('Error code:14800000').length, 0);
});
test('damaged UTF-8 retains original byte identity and cannot become a structured cause', () => {
  const file = 'harmonyos-network-boost-kit/text/errors.md';
  const raw = Buffer.concat([Buffer.from('# Network Boost\n## 2300006 域名错误\n原因：'), Buffer.from([0x80])]);
  const rawHash = createHash('sha256').update(raw).digest('hex');
  const reference = { ...source(file, raw.toString('utf8')), decodingIssues: [{ path: file, rawHash }] };
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: [reference] });
  assert.equal(index.issues('2300006').length, 0);
  assert.ok(index.coverage().warnings.some(warning => warning.includes(file) && warning.includes('UTF-8')));
  const [hit] = index.search('2300006');
  assert.equal(hit.sourceHash, reference.hash);
  assert.deepEqual(hit.decodingIssues, reference.decodingIssues);
  assert.match(hit.sourceWarning, /非法 UTF-8/);
  assert.notEqual(rawHash, reference.hash);
  assert.notEqual(index.identity, new KnowledgeIndex({ schemaVersion: '1.0',
    sources: [{ ...reference, decodingIssues: [{ path: file, rawHash: '0'.repeat(64) }] }] }).identity);
  for (const decodingIssues of [[{ path: '../other.md', rawHash }], [{ path: file, rawHash: 'invalid' }], 'invalid']) {
    assert.throws(() => new KnowledgeIndex({ schemaVersion: '1.0', sources: [{ ...reference, decodingIssues }] }),
      /KNOWLEDGE_ENCODING/);
  }
});
test('official RDB snapshot supplies all 33 code chapters with verifiable causes and version boundaries', async () => {
  const capture = JSON.parse(await fs.readFile('packages/core/resources/official/openharmony/errorcode-data-rdb.json', 'utf8'));
  const reference = { ...source('official/openharmony/errorcode-data-rdb.md', capture.text),
    kind: 'openharmony-reference', url: capture.url, acquiredAt: capture.acquiredAt, versionScope: capture.versionScope };
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: [reference] });
  const chapters = [...capture.text.matchAll(/^##\s+(\d{8})\s+(.+)$/gm)];
  assert.equal(chapters.length, 33);
  assert.equal(index.issueCatalog().filter(issue => issue.detection === 'error-code-candidate').length, 33);
  assert.equal(index.issueCatalog().filter(issue => issue.detection === 'context-review').length, 1);
  for (const [, code, title] of chapters) {
    const [issue] = index.issues(`relationalStore Error code:${code}`);
    assert.equal(issue.heading, `${code} ${title}`);
    assert.equal(issue.excerpt, capture.text.split('\n').slice(issue.startLine - 1, issue.endLine).join('\n'));
    assert.equal(issue.sourceHash, capture.textHash);
    assert.equal(issue.url, capture.url);
    assert.equal(issue.acquiredAt, capture.acquiredAt);
    assert.equal(issue.versionScope, capture.versionScope);
    assert.match(issue.excerpt, /可能原因/);
    assert.match(issue.excerpt, /处理步骤/);
    assert.equal(issue.confidence, 'candidate');
  }
  assert.match(index.issues('14800014')[0].excerpt, /RdbStore、ResultSet/);
  assert.match(index.issues('14800024')[0].excerpt, /UIAbility和DataShareExtensionAbility/);
  assert.match(index.issues('14800047')[0].excerpt, /结果集未关闭/);
  assert.equal(index.search('14800014')[0].versionScope, capture.versionScope);
  const run = await crash({ projectRoot: '.', text: 'Error name:BusinessError\nError code:14800014\nError message:The target instance is already closed.\nStacktrace:\n at query (Page.ets:4:2)' }, index);
  assert.ok(run.data.markdown.includes(capture.versionScope));
});
test('verified OpenHarmony core Kit error-code supplements keep chapters, causes and scope', async () => {
  const catalog = JSON.parse(await fs.readFile('packages/core/resources/official/openharmony/sources.json', 'utf8'))
    .filter(item => item.slug.startsWith('errorcode-'));
  assert.ok(catalog.length >= 8);
  for (const item of catalog) {
    const capture = JSON.parse(await fs.readFile(`packages/core/resources/official/openharmony/${item.slug}.json`, 'utf8'));
    const reference = { ...source(`official/openharmony/${item.slug}.md`, capture.text), kind: 'openharmony-reference',
      url: capture.url, acquiredAt: capture.acquiredAt, versionScope: capture.versionScope };
    const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: [reference] });
    assert.ok(index.coverage().issues > 0, item.slug);
    const issues = index.issueCatalog();
    assert.ok(issues.every(issue => issue.sourceHash === capture.textHash && issue.url === capture.url &&
      issue.versionScope === capture.versionScope && issue.confidence === 'candidate'), item.slug);
    assert.ok(issues.filter(issue => issue.detection === 'error-code-candidate').length > 0, item.slug);
  }
});
test('OpenHarmony references reject unapproved URLs, missing scope and changed bodies', () => {
  const text = '# RDB\n## 14800014 目标实例已关闭\n**可能原因**\n对象已调用close方法。';
  const reference = { ...source('official/openharmony/errorcode-data-rdb.md', text), kind: 'openharmony-reference',
    url: 'https://gitee.com/openharmony/docs/raw/master/zh-cn/application-dev/reference/apis-arkdata/errorcode-data-rdb.md',
    acquiredAt: '2026-11-02T07:03:42.852Z', versionScope: 'OpenHarmony docs master 文档快照；使用前核对目标 SDK。' };
  const load = overrides => new KnowledgeIndex({ schemaVersion: '1.0', sources: [{ ...reference, ...overrides }] });
  assert.notEqual(load({}).identity, load({ versionScope: reference.versionScope + ' 待核验版本。' }).identity);
  assert.throws(() => load({ text: text + '\n篡改原因' }), /KNOWLEDGE_HASH/);
  for (const url of [
    reference.url.replace('gitee.com', 'gitee.com.example.org'),
    reference.url.replace('/openharmony/', '/unverified/'),
    reference.url.replace('/raw/master/', '/raw/other-branch/'),
    reference.url.replace('/errorcode-data-rdb.md', '/other.md'),
    reference.url + '?raw=true',
    reference.url.replace('/errorcode-data-rdb.md', '/../errorcode-data-rdb.md')
  ]) assert.throws(() => load({ url }), /KNOWLEDGE_URL/);
  assert.throws(() => load({ versionScope: undefined }), /KNOWLEDGE_SCOPE/);
  assert.throws(() => load({ acquiredAt: 'invalid' }), /KNOWLEDGE_SCOPE/);
  assert.throws(() => load({ kind: 'official-reference' }), /KNOWLEDGE_SCOPE/);
});
test('literal control characters are normalized explicitly, while symbolic and internal codes retain scope', () => {
  const raw = '[{"code":"14800000","message":"error","description":"first\nsecond"}]';
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: [
    source('hmos-apifault-analysis/references/knowledge/rdb/error_codes.json', raw),
    codes('object', [{ code: '1651 (internal)', error_class: 'ERR_DB_SET_PROCESS', message: 'Database setup failure',
      description: '内部码，不直接抛给应用。' }])
  ] });
  assert.equal(index.issues('Error code:14800000')[0].cause, 'first\nsecond');
  assert.equal(index.issues('ERR_DB_SET_PROCESS')[0].code, '1651 (internal)');
  assert.equal(index.coverage().warnings.length, 1);
  assert.match(index.coverage().warnings[0], /原文与哈希未修改/);
});
test('Crash model receives issue references separately from current fault facts', async () => {
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: [
    codes('sample', [{ code: '2501000', message: 'Operation failed', description: '核对操作状态，不证明特定API。' }])
  ] });
  let observed;
  const run = await crash({ projectRoot: '.', text: 'Error name:BusinessError\nError message:BusinessError 2501000: Operation failed.\nError code:2501000\nStacktrace:\n at run (Page.ets:4:2)',
    modelTransport: { identity: { endpoint: 'fixture', model: 'fixture' }, async complete(messages) {
      observed = JSON.parse(messages[1].content);
      const c = observed.candidates[0];
      return JSON.stringify({ patternId: c.pattern.id, confidence: .7, evidenceIds: c.evidenceIds,
        explanation: '未捕获业务异常；需要调用API和状态。', suggestions: ['核对调用前状态'] });
    } }
  }, index);
  assert.equal(observed.referenceKnowledge.issues[0].code, '2501000');
  assert.equal(run.data.errorCodeChains[0].code, '2501000');
  assert.equal(run.data.errorCodeChains[0].modules[0].module, 'sample');
  assert.ok(run.data.errorCodeChains[0].modules[0].requiredEvidence.length);
  assert.ok(observed.evidenceIds.every(id => id.startsWith('fact:')));
  assert.ok(run.data.problemReferences.length);
  assert.equal(run.environment.referenceKnowledgeHash, index.identity);
});
test('Agent accepts returned issue references and still rejects invented references', async () => {
  const knowledge = new KnowledgeIndex({ schemaVersion: '1.0', sources: [
    codes('http', [{ code: '2300006', message: 'Failed to resolve the host name.' }])
  ] });
  for (const forged of [false, true]) {
    let turn = 0;
    const result = await runAgent({ projectRoot: 'packages/QualLensDebugKit', prompt: '查询 HTTP 错误码2300006' }, {
      knowledge, model: { async complete() {
        if (++turn === 1) return { type: 'tool', text: '查询错误码', tool: 'knowledge.issues',
          arguments: { query: 'http.request 2300006' }, citations: [] };
        return { type: 'final', text: '资料表示域名解析失败，当前工程原因仍待核验。', tool: '', arguments: {},
          citations: [forged ? 'issue-invented' : knowledge.issues('2300006')[0].id] };
      } }
    });
    assert.equal(result.status, forged ? 'incomplete' : 'completed');
    assert.equal(result.missing.some(m => /引用无法/.test(m)), forged);
  }
});
