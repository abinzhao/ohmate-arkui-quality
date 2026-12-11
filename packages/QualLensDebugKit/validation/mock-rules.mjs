import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';

const { build } = createRequire(path.resolve('package.json'))('esbuild');
const bundle = await build({
  entryPoints: [path.resolve('packages/QualLensDebugKit/debugkit/src/main/ets/MockRules.ets')],
  bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node22',
  loader: { '.ets': 'ts' }, resolveExtensions: ['.ets', '.ts']
});
const sandbox = { module: { exports: {} }, console, setTimeout, clearTimeout };
vm.runInNewContext(bundle.outputFiles[0].text, sandbox);
const { MockRule, MockRuleEngine, wildcardMatch } = sandbox.module.exports;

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
