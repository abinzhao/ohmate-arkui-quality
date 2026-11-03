import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';

const { build } = createRequire(path.resolve('package.json'))('esbuild');

// Execute the actual model. Only device services and ArkUI decorators are replaced;
// these tests make no claim about rendering, native focus or platform file pickers.
const deviceStubs = {
  '@kit.ArkUI': 'export class FrameCallback {}',
  './PanelFiles': 'export class PanelFiles {}',
  './ComponentInspector': 'export class ComponentTree { nodes = []; missing = []; }',
  './RuntimeInfo': 'export class RuntimeInfoSnapshot { fields = []; missing = []; }'
};
const bundle = await build({
  entryPoints: [path.resolve('packages/OHMateDebugKit/debugkit/src/main/ets/DebugPanelModel.ets')],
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
