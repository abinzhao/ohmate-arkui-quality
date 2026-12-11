import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';

const { build } = createRequire(path.resolve('package.json'))('esbuild');

// Execute the actual Configuration transaction model. This covers queue routing and
// restore semantics only; it makes no claim about Ability lifecycle or device behaviour.
const bundle = await build({
  entryPoints: [path.resolve('packages/QualLensDebugKit/debugkit/src/main/ets/Configuration.ets')],
  bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node22',
  loader: { '.ets': 'ts' }, resolveExtensions: ['.ets', '.ts']
});
const sandbox = { module: { exports: {} }, console, setTimeout, clearTimeout };
vm.runInNewContext(bundle.outputFiles[0].text, sandbox);
const { Configuration } = sandbox.module.exports;

function persistence(raw = '') {
  let stored = raw;
  return {
    load: async () => stored,
    save: async value => { stored = value; },
    current: () => stored
  };
}
function config(store) {
  const value = new Configuration('local', store, true, 500);
  value.registerEnvironment({ id: 'local', label: '本机', values: [] });
  value.registerEnvironment({ id: 'offline', label: '离线', values: [] });
  value.registerFlag({ key: 'demo.banner', label: '演示提示', defaultValue: true, effect: 'hot' });
  value.registerFlag({ key: 'demo.limit', label: '演示阈值', defaultValue: 3, effect: 'restart' });
  value.registerFlag({ key: 'demo.mode', label: '演示模式', defaultValue: 'local', effect: 'next-launch' });
  return value;
}
function saved(snapshot) {
  return JSON.stringify({
    schemaVersion: 1, environment: 'local', version: 1, values: [],
    overrides: snapshot.overrides ?? [], restart: snapshot.restart,
    pending: snapshot.pending ?? [], enabled: false, panel: 'overview',
    theme: 'system', language: 'system'
  });
}
function valueOf(snapshot, key) {
  return snapshot.values.find(entry => entry.key === key)?.value;
}
/** Sandbox arrays/objects carry another realm's prototypes; compare plain JSON. */
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

// The first initialize in this process models a cold launch; later ones model a
// same-process Ability rebuild, which is the distinction restart/next-launch relies on.
test('cold launch applies hot, restart and next-launch values', async () => {
  const value = config(persistence(saved({
    overrides: [{ key: 'demo.banner', value: false }],
    restart: [{ key: 'demo.limit', value: 9 }],
    pending: [{ key: 'demo.mode', value: 'cold' }]
  })));
  await value.initialize();
  const snapshot = value.getCurrentConfig();
  assert.equal(valueOf(snapshot, 'demo.banner'), false);
  assert.equal(valueOf(snapshot, 'demo.limit'), 9);
  assert.equal(valueOf(snapshot, 'demo.mode'), 'cold');
});

test('same-process rebuild applies restart but keeps next-launch pending', async () => {
  const value = config(persistence(saved({
    restart: [{ key: 'demo.limit', value: 9 }],
    pending: [{ key: 'demo.mode', value: 'cold' }]
  })));
  await value.initialize();
  const snapshot = value.getCurrentConfig();
  assert.equal(valueOf(snapshot, 'demo.limit'), 9, 'restart values must apply after an Ability rebuild');
  assert.equal(valueOf(snapshot, 'demo.mode'), 'local', 'next-launch values must wait for the next process launch');
  assert.deepEqual(plain(snapshot.pending), [{ key: 'demo.mode', value: 'cold' }]);
  assert.deepEqual(plain(snapshot.restart), []);
});

test('same-process rebuild preserves an applied next-launch value while another is pending', async () => {
  const store = persistence(saved({
    overrides: [{ key: 'demo.mode', value: 'active' }],
    pending: [{ key: 'demo.mode', value: 'queued' }]
  }));
  for (let rebuild = 0; rebuild < 2; rebuild++) {
    const value = config(store);
    await value.initialize();
    const snapshot = value.getCurrentConfig();
    assert.equal(valueOf(snapshot, 'demo.mode'), 'active');
    assert.deepEqual(plain(snapshot.overrides), [{ key: 'demo.mode', value: 'active' }]);
    assert.deepEqual(plain(snapshot.pending), [{ key: 'demo.mode', value: 'queued' }]);
  }
});

test('setFlag routes each effect to its own queue', async () => {
  const value = config(persistence());
  await value.initialize();
  await value.setFlag('demo.banner', false);
  let snapshot = value.getCurrentConfig();
  assert.deepEqual(plain(snapshot.overrides), [{ key: 'demo.banner', value: false }]);
  assert.deepEqual(plain(snapshot.restart), []);
  assert.deepEqual(plain(snapshot.pending), []);
  assert.equal(valueOf(snapshot, 'demo.banner'), false);

  await value.setFlag('demo.limit', 9);
  snapshot = value.getCurrentConfig();
  assert.deepEqual(plain(snapshot.restart), [{ key: 'demo.limit', value: 9 }]);
  assert.deepEqual(plain(snapshot.pending), []);
  assert.equal(valueOf(snapshot, 'demo.limit'), 3, 'restart flags must not apply immediately');

  await value.setFlag('demo.mode', 'next');
  snapshot = value.getCurrentConfig();
  assert.deepEqual(plain(snapshot.pending), [{ key: 'demo.mode', value: 'next' }]);
  assert.equal(valueOf(snapshot, 'demo.mode'), 'local', 'next-launch flags must not apply immediately');
});

test('snapshots without a restart queue stay compatible', async () => {
  const store = persistence(JSON.stringify({
    schemaVersion: 1, environment: 'local', version: 2, values: [],
    overrides: [{ key: 'demo.banner', value: false }],
    pending: [{ key: 'demo.mode', value: 'cold' }],
    enabled: true, panel: 'logs', theme: 'dark', language: 'en'
  }));
  const value = config(store);
  await value.initialize();
  const snapshot = value.getCurrentConfig();
  assert.equal(value.notices.some(notice => notice.startsWith('RESTORE_DEFAULT')), false);
  assert.equal(snapshot.enabled, true);
  assert.equal(snapshot.panel, 'logs');
  assert.equal(valueOf(snapshot, 'demo.banner'), false);
  assert.equal(valueOf(snapshot, 'demo.mode'), 'local');
  assert.deepEqual(plain(snapshot.pending), [{ key: 'demo.mode', value: 'cold' }]);
  assert.deepEqual(plain(snapshot.restart), []);
});

test('combined queues beyond the 256 entry limit reset to defaults', async () => {
  const overrides = Array.from({ length: 257 }, (_, index) => ({ key: 'extra.' + index, value: index }));
  const value = config(persistence(saved({ overrides })));
  await value.initialize();
  const snapshot = value.getCurrentConfig();
  assert.equal(value.notices.some(notice => notice.includes('CONFIG_SCHEMA')), true);
  assert.equal(valueOf(snapshot, 'demo.banner'), true);
  assert.equal(valueOf(snapshot, 'demo.limit'), 3);
  assert.equal(valueOf(snapshot, 'demo.mode'), 'local');
  assert.deepEqual(plain(snapshot.overrides), []);
  assert.deepEqual(plain(snapshot.pending), []);
});

test('environment overrides are scoped, validated and persisted as schema v2', async () => {
  const store = persistence();
  const value = new Configuration('test', store, true, 500);
  value.registerEnvironment({ id: 'test', label: '测试', values: [{ key: 'apiBaseUrl', value: 'https://test' }],
    editableKeys: ['apiBaseUrl'] });
  value.registerEnvironment({ id: 'prod', label: '线上', values: [{ key: 'apiBaseUrl', value: 'https://prod' }],
    editableKeys: [] });
  await value.initialize();
  await value.setEnvironmentValue('test', 'apiBaseUrl', 'https://test-2');
  assert.equal(value.get('apiBaseUrl'), 'https://test-2');
  await assert.rejects(() => value.setEnvironmentValue('test', 'apiBaseUrl', 1), /ENVIRONMENT_VALUE_TYPE/);
  await value.switchEnvironment('prod');
  assert.equal(value.get('apiBaseUrl'), 'https://prod');
  await assert.rejects(() => value.setEnvironmentValue('prod', 'apiBaseUrl', 'x'), /ENVIRONMENT_READ_ONLY/);
  await value.switchEnvironment('test');
  assert.equal(value.get('apiBaseUrl'), 'https://test-2');
  const stored = JSON.parse(store.current());
  assert.equal(stored.schemaVersion, 2);
  assert.deepEqual(plain(stored.environmentOverrides),
    [{ environmentId: 'test', values: [{ key: 'apiBaseUrl', value: 'https://test-2' }] }]);
  await value.resetEnvironmentValues('test');
  assert.equal(value.get('apiBaseUrl'), 'https://test');
});

test('extension panel ids are accepted while unknown panels fall back', async () => {
  const store = persistence();
  const value = config(store);
  await value.initialize();
  await value.setPanel('ext:demo.panel');
  assert.equal(value.getCurrentConfig().panel, 'ext:demo.panel');
  await value.setPanel('design');
  assert.equal(value.getCurrentConfig().panel, 'design');
  await assert.rejects(() => value.setPanel('not a panel'), /UNKNOWN_PANEL/);
  const restored = config(persistence(saved({ overrides: [] })));
  await restored.initialize();
  assert.equal(restored.getCurrentConfig().panel, 'overview');
});

test('restored read-only environments keep the host value', async () => {
  const store = persistence(JSON.stringify({ schemaVersion: 2, version: 1, environment: 'prod', overrides: [], pending: [],
    environmentOverrides: [{ environmentId: 'prod', values: [{ key: 'endpoint', value: 'stale' }] }] }));
  const value = new Configuration('prod', store, true, 500);
  value.registerEnvironment({ id: 'prod', label: 'Prod', values: [{ key: 'endpoint', value: 'current' }], editableKeys: [] });
  await value.initialize();
  assert.equal(value.get('endpoint'), 'current');
  assert.deepEqual(JSON.parse(store.current()).environmentOverrides, []);
});

test('configuration recovers from oversized UTF-8 snapshots and reports startup write failures', async () => {
  const overrides = Array.from({ length: 40 }, (_, i) => ({ key: `fixture${i}`, value: '中'.repeat(900) }));
  const raw = saved({ overrides });
  assert.ok(raw.length < 65536 && Buffer.byteLength(raw) > 65536);
  for (const [input, reason] of [[raw, 'CONFIG_SIZE'], ['', 'DISK_FULL']]) {
    const value = config({
      load: async () => input,
      save: async () => { if (!input) throw Error('DISK_FULL'); }
    });
    await value.initialize();
    assert.equal(value.get('demo.limit'), 3);
    assert.ok(value.notices.some(message => message.includes(reason)));
  }
});
