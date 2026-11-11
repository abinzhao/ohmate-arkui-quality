import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';

const { build } = createRequire(path.resolve('package.json'))('esbuild');

// Execute the actual model. Only device services and ArkUI decorators are replaced;
// these tests make no claim about rendering, native focus or platform file pickers.
const deviceStubs = {
  '@kit.ArkUI': 'export class FrameCallback {}\nexport const window = {};',
  './PanelFiles': 'export class PanelFiles {}',
  './ComponentInspector': 'export class ComponentTree { nodes = []; missing = []; }',
  './RuntimeInfo': 'export class RuntimeInfoSnapshot { fields = []; missing = []; }'
};
const bundle = await build({
  entryPoints: [path.resolve('packages/QualLensDebugKit/debugkit/src/main/ets/DebugPanelModel.ets')],
  bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node22',
  loader: { '.ets': 'ts' }, resolveExtensions: ['.ets', '.ts'],
  tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
  plugins: [{ name: 'device-services', setup(builder) {
    builder.onResolve({ filter: /.*/ }, args => Object.hasOwn(deviceStubs, args.path) ?
      { path: args.path, namespace: 'device-service' } : undefined);
    builder.onLoad({ filter: /.*/, namespace: 'device-service' }, args => ({ contents: deviceStubs[args.path] }));
  } }]
});
const sandbox = {
  module: { exports: {} }, console, setTimeout, clearTimeout,
  ObservedV2: value => value, Trace: () => {}, $r: name => name,
  NavPathStack: class { paths = []; pushPath(p) { this.paths.push(p); } clear() { this.paths = []; } },
  Scroller: class { scrollTo() {} scrollBy() {} }
};
vm.runInNewContext(bundle.outputFiles[0].text, sandbox);
const { DebugPanelModel } = sandbox.module.exports;
function model(storage = {}) {
  const runtime = {
    configuration: { getCurrentConfig: () => ({ panel: 'overview' }), setPanel: async () => {} },
    report: error => { throw error; }, storage
  };
  const value = new DebugPanelModel(runtime, {}, {}, 'main');
  value.opened = true;
  value.refresh = () => {};
  return value;
}
test('switching module clears hidden details before Back is handled', async () => {
  const value = model();
  value.module = 'network'; value.requestEditor = true; value.selectedRequest = { id: 'old' };
  value.resourceId = 'old-resource'; value.captureDetail = { timestamp: 1 };
  value.navigate('logs');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(value.module, 'logs');
  assert.equal(value.back(), true);
  assert.equal(value.module, '', 'Back must leave logs, not consume a hidden network editor');
  assert.equal(value.selectedRequest, undefined);
  assert.equal(value.resourceId, '');
});
test('leaving a resource invalidates an outstanding read and clears its editor', async () => {
  let resolve;
  const value = model({ read: () => new Promise(done => { resolve = done; }), schema: async () => [] });
  value.editKey = 'previous'; value.editValue = 'previous value';
  const pending = value.readResource('prefs');
  value.closeResource();
  resolve([{ key: 'late', value: 'late result' }]);
  await pending;
  assert.equal(value.resourceId, '');
  assert.equal(value.rows.length, 0);
  assert.equal(value.loadingRows, false);
  assert.equal(value.editKey, '');
  assert.equal(value.editValue, '');
});
test('switching resources discards the previous query and edit but refreshing preserves them', async () => {
  const reads = [];
  const value = model({ read: async (id, options) => { reads.push({ id, ...options }); return []; }, schema: async () => [] });
  value.resourceId = 'first'; value.resourceFilter = 'id=old'; value.editKey = 'old';
  await value.readResource('second');
  assert.equal(reads[0].filter, '');
  assert.equal(value.editKey, '');
  value.resourceFilter = 'current'; value.editKey = 'current-key';
  await value.readResource('second', 50);
  assert.equal(reads[1].filter, 'current');
  assert.equal(value.editKey, 'current-key');
});
test('request comparison picks the previous same method and path, ignoring the query', () => {
  const value = model();
  value.runtime.network = { records: () => [
    { id: 'a', request: { method: 'GET', url: 'https://api.test/items?a=1' } },
    { id: 'b', request: { method: 'POST', url: 'https://api.test/items?a=1' } },
    { id: 'c', request: { method: 'GET', url: 'https://api.test/items?b=2' } }
  ] };
  const current = { id: 'c', request: { method: 'GET', url: 'https://api.test/items?b=2' } };
  assert.equal(value.previousRequest(current).id, 'a');
  assert.equal(value.previousRequest({ id: 'a', request: { method: 'GET', url: 'https://api.test/items?x=9' } }), undefined,
    'the first recorded request has no baseline');
  assert.equal(value.previousRequest({ id: 'b', request: { method: 'DELETE', url: 'https://api.test/items' } }), undefined,
    'different methods are not comparable');
});

const networkBundle = await build({
  entryPoints: [path.resolve('packages/QualLensDebugKit/debugkit/src/main/ets/Network.ets')],
  bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node22',
  loader: { '.ets': 'ts' }, resolveExtensions: ['.ets', '.ts'],
  tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
  plugins: [{ name: 'network-services', setup(builder) {
    builder.onResolve({ filter: /^\.\/(Configuration|EventStore)$/ }, args =>
      ({ path: args.path, namespace: 'network-service' }));
    builder.onLoad({ filter: /.*/, namespace: 'network-service' }, args => ({ contents: args.path === './Configuration' ?
      'export class Configuration {}' : 'export class EventStore {}\nexport function redact(text) { return text; }' }));
  } }]
});
const networkSandbox = { module: { exports: {} }, console, setTimeout, clearTimeout };
vm.runInNewContext(networkBundle.outputFiles[0].text, networkSandbox);
const { Network } = networkSandbox.module.exports;
function network() {
  const events = { record() {} };
  const configuration = { getCurrentConfig: () => ({ version: 7, environment: 'test' }) };
  return new Network(configuration, events);
}
const har = entries => JSON.stringify({ log: { version: '1.2', creator: { name: 'devtools', version: '1' }, entries } });
test('Web summaries preserve unknown timing while keeping measured zero and export identity', () => {
  const value = network();
  for (const [name, duration] of [['unknown', -1], ['invalid', Number.NaN], ['zero', 0], ['measured', 12.5]]) {
    value.ingestWebResource('http://127.0.0.1:18765/' + name, 'GET', 0, duration, -1);
  }
  const records = value.records();
  assert.equal(records.find(r => r.request.url.endsWith('/unknown')).durationMs, -1);
  assert.equal(records.find(r => r.request.url.endsWith('/invalid')).durationMs, -1);
  assert.equal(records.find(r => r.request.url.endsWith('/zero')).durationMs, 0);
  assert.equal(records.find(r => r.request.url.endsWith('/measured')).durationMs, 12.5);
  const exported = JSON.parse(value.exportHar()).log.entries;
  assert.equal(exported.find(r => r.request.url.endsWith('/unknown')).time, -1);
  assert.ok(records.every(r => r.source === 'web' && r.request.headers.length === 0 && r.response.body === ''));
});
test('HAR import keeps valid entries, redacts credentials and skips invalid ones', () => {
  const value = network();
  const count = value.importHar(har([
    { startedDateTime: '2026-01-01T00:00:00.000Z', time: 42,
      request: { method: 'GET', url: 'https://api.test/items?id=7', headers: [{ name: 'Authorization', value: 'Bearer secret' }] },
      response: { status: 200, content: { text: '{"ok":true}' } } },
    { request: { method: 'GET', url: 'ftp://api.test/file' }, response: { status: 200 } },
    { request: { method: 'GET', url: 'https://api.test/items' }, response: { status: 999 } },
    { request: { method: 'TRACE', url: 'https://api.test/items' }, response: { status: 200 } }
  ]));
  assert.equal(count, 1);
  const [record] = value.records();
  assert.equal(record.source, 'har');
  assert.equal(record.durationMs, 42);
  assert.equal(record.environment, 'test');
  assert.equal(record.request.headers[0].value, '[redacted]', 'imported credentials must not be kept verbatim');
  assert.equal(value.importHar(har([])), 0, 'an empty HAR imports nothing instead of failing');
});
test('HAR import rejects malformed documents and oversized input', () => {
  const value = network();
  assert.throws(() => value.importHar('{"log":{}}'), /HAR_FORMAT/);
  assert.throws(() => value.importHar('not json'), /HAR_FORMAT/);
  assert.throws(() => value.importHar('x'.repeat(8388609)), /HAR_LIMIT/);
});

// Execute the sampler with only native services replaced. esbuild does not parse
// ArkTS lazy imports or @Concurrent; their device scheduling is verified separately.
const probeSource = await fs.readFile(path.resolve('packages/QualLensDebugKit/debugkit/src/main/ets/ProcessProbe.ets'), 'utf8');
const probeBundle = await build({
  stdin: { contents: probeSource.replace(/import lazy /g, 'import ').replace(/^@Concurrent$/m, ''),
    loader: 'ts', resolveDir: path.resolve('packages/QualLensDebugKit/debugkit/src/main/ets') },
  bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node22',
  plugins: [{ name: 'process-native-services', setup(builder) {
    builder.onResolve({ filter: /^@kit\./ }, args => ({ path: args.path, namespace: 'process-native' }));
    builder.onLoad({ filter: /.*/, namespace: 'process-native' }, args => ({ contents:
      args.path === '@kit.PerformanceAnalysisKit' ? 'export const hidebug = globalThis.nativeDebug;' :
        'export const batteryInfo = {}; export const deviceInfo = { sdkApiVersion: 26 };' }));
  } }]
});
test('process memory limits reject unrepresentable and nonpositive values without inventing a budget', async () => {
  let limit = 0n, calls = 0;
  const scope = { module: { exports: {} }, nativeDebug: {
    getAppMemoryLimit() { calls++; return { rssLimit: limit }; }
  } };
  vm.runInNewContext(probeBundle.outputFiles[0].text, scope);
  const { sampleProcess } = scope.module.exports;
  for (const [raw, expected] of [
    [18446744073709551615n, -1], [-1n, -1], [0n, -1],
    [8796093022208n, -1], [8796093022207n, 8796093022207 * 1024],
    [262144n, 268435456]
  ]) {
    limit = raw;
    assert.equal((await sampleProcess(1))[15], expected, 'RSS limit in KiB: ' + raw);
  }
  const before = calls;
  assert.equal((await sampleProcess(0))[15], -1);
  assert.equal(calls, before, 'light samples must not query heavy memory limits');
});
