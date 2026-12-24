import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { networkFixture, input, origin, response, drain } from './network-fixture.mjs';

const { build } = createRequire(path.resolve('package.json'))('esbuild');
const bundle = await build({
  entryPoints: [path.resolve('packages/QualLensDebugKit/debugkit/src/main/ets/MockRules.ets')],
  bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node22',
  loader: { '.ets': 'ts' }, resolveExtensions: ['.ets', '.ts']
});
const sandbox = { module: { exports: {} }, console, setTimeout, clearTimeout };
vm.runInNewContext(bundle.outputFiles[0].text, sandbox);
const { MockRule, MockRuleEngine, wildcardMatch } = sandbox.module.exports;

test('Debug Kit 请求用同一入口区分 Mock 与真实回环，回执保留实际修订', async t => {
  let requests = 0;
  const server = createServer((_request, reply) => {
    requests++;
    reply.writeHead(200, { 'Content-Type': 'application/json' });
    reply.end('{"source":"loopback"}');
  });
  server.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const fixture = networkFixture({ http: { HttpDataType: { STRING: 'string' }, createHttp: () => ({
    async request(url, options) {
      assert.equal(options.maxRedirects, 0);
      assert.equal(options.usingCache, false);
      const result = await fetch(url, { redirect: 'error' });
      return { responseCode: result.status, header: {}, result: await result.text() };
    },
    destroy() {}
  }) } });
  fixture.net.registerAdapter(fixture.demoAdapter([origin]));
  await fixture.net.setCollecting(true);
  fixture.net.registerMock({ interfaceId: 'items', scenario: 'fixture', fallbackErrors: [],
    response: { status: 200, headers: [], body: '{"source":"mock"}' } });
  fixture.net.selectScenario('items', 'fixture');
  const req = { ...input, adapterId: 'demo.http', url: origin + '/items' };
  const mock = await fixture.net.request({ ...req, traceId: 'b4-mock' });
  assert.deepEqual([mock.source, mock.configVersion, requests], ['mock', 1, 0]);
  fixture.change('mock.enabled', false);
  const real = await fixture.net.request({ ...req, traceId: 'b4-network' });
  assert.deepEqual([real.source, real.configVersion, requests], ['network', 2, 1]);
  assert.equal(real.response.body, '{"source":"loopback"}');
});

function request(overrides = {}) {
  return { adapterId: 'demo', interfaceId: 'demo.items', url: 'https://example.com/api/items?x=1',
    method: 'GET', headers: [], body: '', traceId: 't', ...overrides };
}
function rule(overrides = {}) {
  const value = new MockRule();
  value.id = 'mock-1'; value.name = 'rule'; value.enabled = true; value.priority = 0;
  value.match = { interfaceId: 'demo.items' };
  value.response = { status: 200, headers: [], body: '{"ok":true}' };
  return Object.assign(value, overrides);
}

test('a host rule cannot be toggled through the panel operation', () => {
  const engine = new MockRuleEngine();
  engine.upsert(rule({ source: 'host' }));
  assert.throws(() => engine.setEnabled('mock-1', false), /MOCK_HOST_RULE_READONLY/);
  assert.equal(engine.list()[0].enabled, true);
});

test('editing a rule keeps its exhausted hit budget and creation identity', () => {
  const engine = new MockRuleEngine();
  engine.upsert(rule({ maxHits: 1, createdAt: 123 }));
  engine.hit(engine.match(request()));
  const prior = engine.list()[0];
  engine.upsert(rule({ maxHits: 1, name: 'Renamed' }));
  const next = engine.list()[0];
  assert.equal(next.name, 'Renamed');
  assert.equal(next.hits, 1);
  assert.equal(next.lastHitAt, prior.lastHitAt);
  assert.equal(next.createdAt, 123);
  assert.equal(engine.match(request()), undefined);
});

test('wildcard matching supports at most two stars and prefix/suffix', () => {
  assert.equal(wildcardMatch('*/api/*', 'https://example.com/api/items'), true);
  assert.equal(wildcardMatch('/api/items', '/api/items?x=1'), true);
  assert.equal(wildcardMatch('/api/*/detail', '/api/items/detail'), true);
  assert.equal(wildcardMatch('/api/*/detail', '/api/items/other'), false);
  assert.equal(wildcardMatch('*a*b*c*', '/a/b/c'), false, 'more than two stars is rejected');
});

test('priority, disabled and maxHits decide the first match', () => {
  const engine = new MockRuleEngine();
  const low = rule({ id: 'mock-low', name: 'low', priority: 1 });
  const high = rule({ id: 'mock-high', name: 'high', priority: 10, response: { status: 201, headers: [], body: 'high' } });
  engine.upsert(low); engine.upsert(high);
  assert.equal(engine.match(request()).id, 'mock-high');
  engine.setEnabled('mock-high', false);
  assert.equal(engine.match(request()).id, 'mock-low');
  engine.setEnabled('mock-high', true);
  engine.upsert(rule({ id: 'mock-high', name: 'high', priority: 10, maxHits: 1,
    response: { status: 201, headers: [], body: 'high' } }));
  const hit = engine.match(request());
  engine.hit(hit);
  assert.equal(engine.match(request()).id, 'mock-low', 'maxHits reached falls through');
});

test('interface/method/url/query/body/header conditions are all enforced', () => {
  const engine = new MockRuleEngine();
  engine.upsert(rule({ id: 'mock-match', name: 'match', match: {
    interfaceId: 'demo.items', method: 'POST', urlPattern: '*/api/*', queryContains: 'x=1',
    bodyContains: 'keyword', headerContains: [{ key: 'X-Trace', value: 'abc' }]
  } }));
  assert.equal(engine.match(request()), undefined, 'method mismatch');
  const matched = request({ method: 'POST', body: 'keyword', headers: [{ key: 'x-trace', value: 'ABC-1' }] });
  assert.equal(engine.match(matched).id, 'mock-match');
  assert.equal(engine.match(request({ method: 'POST', body: 'other',
    headers: [{ key: 'x-trace', value: 'ABC-1' }] })), undefined, 'body mismatch');
});

test('export/load round-trips panel rules and skips invalid rows', () => {
  const engine = new MockRuleEngine();
  engine.upsert(rule({ id: 'mock-1', name: 'one' }));
  const raw = engine.export();
  const next = new MockRuleEngine();
  assert.equal(next.load(raw), 1);
  assert.equal(next.list()[0].id, 'mock-1');
  assert.equal(next.load(JSON.stringify({ schemaVersion: 1, rules: [
    { id: 'bad id', name: '', response: { status: 0 } }
  ] })), 0);
  assert.throws(() => next.load('x'.repeat(262145)), /MOCK_RULE_FILE_LIMIT/);
});
function inFlight(f) {
  const deferred = Promise.withResolvers();
  const unregister = f.net.registerAdapter({ id: input.adapterId, allowedOrigins: [origin],
    send: () => deferred.promise, cancel() {} });
  const pending = f.net.request(input);
  // 先发起真实请求，再登记回退规则，避免普通规则在发送前直接命中。
  f.net.upsertMockRule(f.rule());
  return { pending, unregister, ...deferred };
}

for (const [boundary, error] of [['timeout', 'TIMEOUT'], ['unregister', 'NETWORK_CANCELLED']]) {
  test(boundary + ' archives once and a late transport error spends no fallback hit', async () => {
    const f = networkFixture(), call = inFlight(f);
    const ended = assert.rejects(call.pending, new RegExp(error));
    if (boundary === 'timeout') f.fire(15000); else call.unregister();
    await ended;
    const before = f.net.exportHar();
    call.reject(Error('NETWORK_OFFLINE'));
    await drain();
    assert.equal(f.net.listMockRules()[0].hits, 0);
    assert.equal(f.net.records().length, 1);
    assert.equal(f.net.records()[0].originalError, error);
    assert.equal(f.net.exportHar(), before);
    f.net.dispose();
  });
}

for (const boundary of ['disabled', 'new-version', 'off-on', 'fallback-off', 'eligible']) {
  test('transport fallback at completion: ' + boundary, async () => {
    const f = networkFixture(), call = inFlight(f);
    if (boundary === 'disabled' || boundary === 'off-on') f.change('mock.enabled', false);
    if (boundary === 'off-on') f.change('mock.enabled', true);
    if (boundary === 'new-version') f.change('business.flag', true);
    if (boundary === 'fallback-off') f.change('mock.fallback', false);
    call.reject(Error('NETWORK_OFFLINE'));
    if (boundary === 'eligible') {
      const result = await call.pending;
      assert.equal(result.source, 'fallback');
      assert.equal(result.originalError, 'NETWORK_OFFLINE');
      assert.equal(result.response.body, 'mock');
    } else {
      await assert.rejects(call.pending, /NETWORK_OFFLINE/);
      assert.equal(f.net.records()[0].stale, true);
    }
    assert.equal(f.net.records().length, 1);
    assert.equal(f.net.listMockRules()[0].hits, boundary === 'eligible' ? 1 : 0);
    f.net.dispose();
  });
}

for (const boundary of ['disable', 'cancel', 'new-version']) {
  test('pending delayed rule does not spend its hit after ' + boundary, async () => {
    const f = networkFixture();
    f.net.upsertMockRule(f.rule({ response: { ...response, delayMs: 200 } }));
    let sends = 0;
    const unregister = f.net.registerAdapter({ id: input.adapterId, allowedOrigins: [origin],
      async send() { sends++; return response; }, cancel() {} });
    const pending = f.net.request(input);
    if (boundary === 'cancel') unregister();
    else {
      if (boundary === 'disable') f.change('mock.enabled', false);
      else f.change('business.flag', true);
      f.fire(200);
    }
    const result = await pending.catch(e => e);
    if (boundary === 'cancel') assert.match(result.message, /NETWORK_CANCELLED/);
    if (boundary === 'disable') assert.ok(result.message, 'disabled Mock must not be delivered');
    if (boundary === 'new-version') assert.equal(f.net.records()[0].stale, true);
    assert.equal(f.net.listMockRules()[0].hits, 0);
    assert.equal(sends, 0, 'do not replay an already selected Mock as a real request');
    f.net.dispose();
  });
}

test('Web and delayed HTTP share a single hit, disabled Web leaves it untouched', async () => {
  const f = networkFixture(), web = await f.web();
  f.net.upsertMockRule(f.rule({ response: { ...response, body: 'web', delayMs: 200 } }));
  f.change('mock.enabled', false);
  assert.equal(web.intercept('items', input), undefined);
  f.change('mock.enabled', true);
  f.net.registerAdapter({ id: input.adapterId, allowedOrigins: [origin], async send() { return response; }, cancel() {} });
  const pending = f.net.request(input);
  assert.equal(web.intercept('items', input)?.body, 'web');
  f.fire(200);
  assert.equal((await pending).source, 'network');
  assert.equal(f.net.listMockRules()[0].hits, 1);
  f.net.dispose();
});

for (const kind of ['场景', '不限次规则', '限次规则']) {
  for (const change of ['业务配置', '关闭 Mock', '关闭后重开', '暂停后恢复']) {
    test('慢网等待中的' + kind + '遇到' + change + '不发送真实请求', async t => {
      const f = networkFixture();
      t.after(() => f.net.dispose());
      let sends = 0;
      f.net.registerAdapter({ id: input.adapterId, allowedOrigins: [origin], cancel() {},
        async send() { sends++; return response; } });
      f.net.setCondition('slow');
      if (kind === '场景') {
        f.net.registerMock({ interfaceId: input.interfaceId, scenario: 'local', fallbackErrors: [],
          response: { ...response, body: '本地响应' } });
        f.net.selectScenario(input.interfaceId, 'local');
      } else {
        f.net.upsertMockRule(f.rule({ maxHits: kind === '限次规则' ? 1 : undefined }));
      }
      const pending = f.net.request(input);
      if (change === '暂停后恢复') { f.net.setCollecting(false); f.net.setCollecting(true); }
      else if (change === '业务配置') f.change('business.flag', true);
      else {
        f.change('mock.enabled', false);
        if (change === '关闭后重开') f.change('mock.enabled', true);
      }
      f.fire(800);
      const [outcome] = await Promise.allSettled([pending]);
      assert.equal(sends, 0, 'adapter.send 调用次数');
      const records = f.net.records();
      if (kind === '场景' && ['业务配置', '关闭后重开'].includes(change)) {
        assert.equal(outcome.status, 'fulfilled');
        assert.equal(outcome.value.source, 'mock');
        assert.equal(outcome.value.response.body, '本地响应');
        assert.equal(outcome.value.stale, true);
      } else {
        assert.equal(outcome.status, 'rejected');
        assert.match(outcome.reason.message, /NETWORK_MOCK_INVALIDATED/);
      }
      if (kind !== '场景') assert.equal(f.net.listMockRules()[0].hits, 0);
      if (change === '暂停后恢复') assert.equal(records.length, 0);
      else {
        assert.equal(records.length, 1);
        assert.equal(records[0].configVersion, 1);
        assert.equal(records[0].stale, true);
      }
    });
  }
}

for (const wait of ['慢网', '规则延迟']) {
  test(wait + '期间撤销已选普通规则不转为真实请求', async t => {
    const f = networkFixture();
    t.after(() => f.net.dispose());
    let sends = 0;
    f.net.registerAdapter({ id: input.adapterId, allowedOrigins: [origin], cancel() {},
      async send() { sends++; return response; } });
    if (wait === '慢网') f.net.setCondition('slow');
    f.net.upsertMockRule(f.rule({ maxHits: undefined, response: { ...response, delayMs: 200 } }));
    const pending = f.net.request(input);
    f.net.removeMockRule('once');
    f.fire(wait === '慢网' ? 800 : 200);
    const [outcome] = await Promise.allSettled([pending]);
    assert.equal(sends, 0, 'adapter.send 调用次数');
    assert.equal(outcome.status, 'rejected');
    assert.match(outcome.reason.message, /NETWORK_MOCK_INVALIDATED/);
  });
}

test('限次耗尽只在配置未变时允许真实发送；原本未选 Mock 的请求不受影响', async t => {
  for (const mode of ['只耗尽', '耗尽且换代', '原本不匹配']) {
    const f = networkFixture(), web = await f.web();
    t.after(() => f.net.dispose());
    let sends = 0;
    f.net.registerAdapter({ id: input.adapterId, allowedOrigins: [origin], cancel() {},
      async send() { sends++; return response; } });
    f.net.setCondition('slow');
    f.net.upsertMockRule(f.rule());
    const matched = mode !== '原本不匹配';
    const pending = f.net.request(matched ? input : { ...input, interfaceId: 'other' });
    if (matched) assert.equal(web.intercept('items', input)?.status, 201);
    if (mode !== '只耗尽') f.change('business.flag', true);
    f.fire(800);
    if (mode === '耗尽且换代') {
      await assert.rejects(pending, /NETWORK_MOCK_INVALIDATED/);
      assert.equal(sends, 0);
    } else {
      assert.equal((await pending).source, 'network');
      assert.equal(sends, 1);
    }
    assert.equal(f.net.records()[0].stale, mode !== '只耗尽');
    assert.equal(f.net.listMockRules()[0].hits, matched ? 1 : 0);
  }
});

function fullSnapshot(f) {
  const rows = Array.from({ length: 4 }, (_, i) => f.rule({ id: 'row-' + i,
    response: { ...response, body: i < 3 ? '界'.repeat(21845) : '' } }));
  const encode = () => JSON.stringify({ schemaVersion: 1, rules: rows });
  const space = 262144 - Buffer.byteLength(encode());
  rows[3].response.body = '界'.repeat(Math.floor(space / 3)) + 'x'.repeat(space % 3);
  assert.ok(Buffer.byteLength(rows[3].response.body) <= 65536);
  assert.equal(Buffer.byteLength(encode()), 262144);
  return encode();
}

test('exact 256 KiB snapshot restores; oversized edit and small merge leave it recoverable', async () => {
  let disk = '', writes = 0;
  const storage = { async read() { return disk; }, async write(name, text) {
    assert.equal(name, 'mocks.json'); writes++; disk = text;
  } };
  const f = networkFixture({ storage });
  const exact = fullSnapshot(f);
  assert.equal(f.net.importMockRules(exact), 4);
  await f.net.flushMockRules();
  assert.equal(disk, exact);
  const oneMore = JSON.parse(exact);
  oneMore.rules.at(-1).response.body += 'x';
  const raw = JSON.stringify(oneMore);
  assert.equal(Buffer.byteLength(raw), 262145);
  assert.throws(() => f.net.importMockRules(raw), /MOCK_RULE_FILE_LIMIT/);
  assert.throws(() => f.net.upsertMockRule(oneMore.rules.at(-1)), /MOCK_RULE_FILE_LIMIT/);
  assert.throws(() => f.net.importMockRules(JSON.stringify({ schemaVersion: 1, rules: [f.rule()] })), /MOCK_RULE_FILE_LIMIT/);
  assert.equal(f.net.exportMockRules(), exact);
  assert.equal(writes, 1);
  const restarted = networkFixture({ storage });
  await restarted.net.initializeMocks();
  assert.equal(restarted.net.mockRestoreNotice(), '');
  assert.equal(restarted.net.exportMockRules(), exact);
  f.net.dispose(); restarted.net.dispose();
});

test('a failed replacement write restores the last durable panel rules and preserves host rules', async () => {
  let disk = '', fail = false;
  const storage = { async read() { return disk; }, async write(_name, text) {
    if (fail) throw Error('DISK_FULL');
    disk = text;
  } };
  const f = networkFixture({ storage });
  f.net.upsertMockRule(f.rule());
  await f.net.flushMockRules();
  const previous = disk;
  f.net.upsertMockRule(f.rule({ id: 'host', source: 'host' }));
  f.net.upsertMockRule(f.rule({ name: 'Replacement' }));
  fail = true;
  await assert.rejects(f.net.flushMockRules(), /DISK_FULL/);
  assert.equal(f.net.exportMockRules(), previous);
  assert.equal(disk, previous);
  assert.ok(f.net.listMockRules().some(rule => rule.id === 'host'));
  f.net.dispose();
});

test('superseded failed flush does not undo the same edit queued for retry', async () => {
  let disk = '', block = false;
  const gate = Promise.withResolvers();
  const f = networkFixture({ storage: { async write(_name, text) {
    if (block) { block = false; await gate.promise; }
    disk = text;
  } } });
  f.net.upsertMockRule(f.rule());
  await f.net.flushMockRules();
  f.net.upsertMockRule(f.rule({ name: 'Retry' }));
  const edited = f.net.exportMockRules();
  block = true;
  const failure = assert.rejects(f.net.flushMockRules(), /DISK_FULL/);
  const retry = f.net.flushMockRules();
  await drain();
  gate.reject(Error('DISK_FULL'));
  await failure; await retry;
  assert.equal(disk, edited);
  assert.equal(f.net.exportMockRules(), disk);
  f.net.dispose();
});

test('rolling back a failed edit does not replenish a previously spent hit', async () => {
  let fail = false;
  const f = networkFixture({ storage: { async write() { if (fail) throw Error('DISK_FULL'); } } });
  f.net.upsertMockRule(f.rule());
  await f.net.flushMockRules();
  f.net.registerAdapter({ id: input.adapterId, allowedOrigins: [origin], async send() { return response; }, cancel() {} });
  assert.equal((await f.net.request(input)).source, 'rule');
  f.net.upsertMockRule(f.rule({ name: 'Edit after hit' }));
  fail = true;
  await assert.rejects(f.net.flushMockRules(), /DISK_FULL/);
  assert.equal(f.net.listMockRules()[0].name, 'Once');
  assert.equal(f.net.listMockRules()[0].hits, 1);
  assert.equal((await f.net.request(input)).source, 'network');
  f.net.dispose();
});

test('a host page lookup that disables Mock cannot return or count a Web response', async () => {
  const f = networkFixture();
  let disable = false;
  const web = await f.web(() => {
    if (disable) f.change('mock.enabled', false);
    return origin + '/';
  });
  f.net.upsertMockRule(f.rule());
  disable = true;
  assert.equal(web.intercept('items', input), undefined);
  assert.equal(f.net.listMockRules()[0].hits, 0);
  f.net.dispose();
});

test('an empty transport rejection is terminal too and never resends the request', async () => {
  const f = networkFixture();
  let sends = 0;
  f.net.registerAdapter({ id: input.adapterId, allowedOrigins: [origin], cancel() {}, async send() {
    sends++; throw (sends === 1 ? '' : Error('resent'));
  } });
  await assert.rejects(f.net.request(input));
  assert.equal(sends, 1);
  f.net.dispose();
});

test('hit metadata growing past the byte boundary never overwrites the recoverable file', async () => {
  let disk = '', writes = 0;
  const f = networkFixture({ storage: { async write(_name, text) { disk = text; writes++; } } });
  const exact = fullSnapshot(f);
  f.net.importMockRules(exact);
  await f.net.flushMockRules();
  f.net.registerAdapter({ id: input.adapterId, allowedOrigins: [origin], async send() { return response; }, cancel() {} });
  assert.equal((await f.net.request(input)).source, 'rule');
  await assert.rejects(f.net.flushMockRules(), /MOCK_RULE_FILE_LIMIT/);
  assert.equal(writes, 1);
  assert.equal(disk, exact);
  f.net.dispose();
});

test('the Demo delayed scenario still returns a stale record across a hot configuration change', async () => {
  const f = networkFixture();
  f.net.registerAdapter({ id: input.adapterId, allowedOrigins: [origin], cancel() {},
    async send() { throw Error('unexpected transport'); } });
  f.net.registerMock({ interfaceId: input.interfaceId, scenario: 'slow', response,
    fallbackErrors: [], delayMs: 600 });
  f.net.selectScenario(input.interfaceId, 'slow');
  const pending = f.net.request(input);
  f.change('mock.fallback', false);
  f.fire(600);
  const record = await pending;
  assert.equal(record.stale, true);
  assert.equal(record.source, 'mock');
  assert.equal(f.net.records()[0].stale, true);
  f.net.dispose();
});

test('a timely transport failure cannot commit a delayed fallback after Mock is disabled', async () => {
  const f = networkFixture(), call = inFlight(f);
  f.net.upsertMockRule(f.rule({ response: { ...response, delayMs: 200 } }));
  call.reject(Error('NETWORK_OFFLINE'));
  await drain();
  f.change('mock.enabled', false);
  f.fire(200);
  await assert.rejects(call.pending, /NETWORK_OFFLINE/);
  assert.equal(f.net.records()[0].source, 'network');
  assert.equal(f.net.listMockRules()[0].hits, 0);
  f.net.dispose();
});
