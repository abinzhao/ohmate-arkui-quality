import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { decodeIssue } from '../../core/src/issue-import.ts';
import { zipBuffer } from '../../../scripts/zip-archive.mjs';
import { PerformanceMonitor } from '../debugkit/src/main/ets/Performance.ets';
import { webPageAuthorized } from '../debugkit/src/main/ets/WebPageScope.ets';
import { capabilityMatrix, canUseLeakWatcher, normalizeApiLevel } from '../debugkit/src/main/ets/RuntimeCapabilities.ets';
import { ResourceEventRecorder } from '../debugkit/src/main/ets/ResourceEventRecorder.ets';
import { delayedFault, faultBatchFits } from '../debugkit/src/main/ets/FaultInbox.ets';
import { SafeBounds, avoidCrease, parseRequestHeaders } from '../debugkit/src/main/ets/PanelLogic.ets';

test('窗口坐标中的折痕选择可用空间较大的一侧', () => {
  const b = new SafeBounds(); b.width=800; b.height=600; b.bottom=30;
  avoidCrease(b,390,0,20,600); assert.equal(b.right,410);
  avoidCrease(b,900,0,20,600); assert.equal(b.right,410);
  const half = new SafeBounds(); half.width=500; half.height=900;
  avoidCrease(half,0,300,500,12); assert.equal(half.top,312);
});

const kitPackageVersion = JSON.parse(fsSync.readFileSync('packages/QualLensDebugKit/debugkit/oh-package.json5', 'utf8')).version;

test('请求头校验的英文提示保留原有拒绝边界', () => {
  assert.throws(() => parseRequestHeaders('Invalid row', true), /Invalid request header/);
  assert.throws(() => parseRequestHeaders('Example: value\nexample: again', true), /Duplicate request header/);
  assert.throws(() => parseRequestHeaders('Invalid row'), /请求头格式错误/);
  assert.deepEqual(parseRequestHeaders('Example: value', true), [{ key: 'Example', value: 'value' }]);
});

test('WebDebug reads require an active, mounted and authorized page', () => {
  const page = 'https://demo.example/';
  assert.equal(webPageAuthorized(true, true, 'mounted', page, [page], ''), true);
  assert.equal(webPageAuthorized(false, true, 'mounted', page, [page], ''), false);
  assert.equal(webPageAuthorized(true, false, 'mounted', page, [page], ''), false);
  assert.equal(webPageAuthorized(true, true, 'out-of-scope', page, [page], ''), false);
  assert.equal(webPageAuthorized(true, true, 'mounted', '', [page], ''), false);
  assert.equal(webPageAuthorized(true, true, 'mounted', 'https://other.example/', [page], ''), false);
  assert.equal(webPageAuthorized(true, true, 'mounted', page, [page], 'https://other.example/'), false);
});

test('performance pauses expensive work only for blocking samples and recovers after three healthy samples', async () => {
  const budget = { intervalMs: 1000, maxWorkPercent: 5, maxSamples: 30, maxBytes: 65536, heapThresholdBytes: 10 };
  for (const blocking of [true, false]) {
    let now = 0, cost = 101, captures = 0, reductions = 0;
    const monitor = new PerformanceMonitor({
      blocking, async sample() { now += cost; return { cpuPercent: 0, pssBytes: 10, heapBytes: 10 }; },
      async capture() { captures++; return { format: 'summary', content: '{}', path: '', raw: false }; }
    }, { record() {}, log() {}, reduceBudget() { reductions++; } }, () => now);
    monitor.configure(budget);
    monitor.setActive(true, false);
    await monitor.sampleNow();
    assert.equal(monitor.samples()[0].graphicsBytes, -1);
    if (!blocking) {
      assert.equal(monitor.intervalMs, 1000);
      assert.equal(monitor.status, 'collecting');
      assert.equal(reductions, 0);
      assert.equal(captures, 1);
      continue;
    }
    assert.equal(monitor.intervalMs, 2000);
    assert.equal(monitor.status, 'degraded');
    assert.equal(reductions, 1);
    assert.equal(captures, 0);
    cost = 1;
    await monitor.sampleNow(); await monitor.sampleNow();
    assert.equal(captures, 0);
    await monitor.sampleNow();
    assert.equal(monitor.intervalMs, 2000);
    assert.equal(monitor.status, 'collecting');
    assert.equal(captures, 1);
  }
});

const { build } = createRequire(path.resolve('package.json'))('esbuild');

// Execute the actual model. Only device services and ArkUI decorators are replaced;
// these tests make no claim about rendering, native focus or platform file pickers.
const deviceStubs = {
  '@kit.ArkUI': 'export class FrameCallback {}\nexport const window = globalThis.testWindow; export const ComponentContent = globalThis.testContent;',
  '@kit.PerformanceAnalysisKit': 'export class FaultLogExtensionAbility {} export const hiAppEvent = globalThis.appEvents; export const hidebug = {}; export const hilog = globalThis.testHilog;',
  '@kit.ArkTS': 'export const taskpool = {}; export const util = globalThis.testUtil;',
  '@kit.ArkData': 'export const preferences = {}; export const relationalStore = {};',
  'BuildProfile': 'export const DEBUG = true;',
  '@kit.BasicServicesKit': 'export const deviceInfo = globalThis.testDeviceInfo;',
  '@kit.ArkWeb': 'export const webview = {};',
  '@kit.AbilityKit': 'export const common = {};',
  '@kit.AccessibilityKit': 'export const accessibility = globalThis.testAccessibility;',
  '@kit.LocalizationKit': 'export const i18n = globalThis.testI18n;',
  '@kit.ImageKit': 'export const image = {};',
  '@kit.CoreFileKit': `export const fileIo = globalThis.testFiles; export const statfs = {};
    export const picker = { DocumentViewPicker: class {
      save(options) { return globalThis.testPicker(options); }
      select(options) { return globalThis.testPicker(options); }
    } };`,
  './ProcessProbe': 'export const sampleProcess = () => [];',
  './PlatformArchive': 'export const SystemArchiveCodec = globalThis.testArchiveCodec;',
  './RuntimeInfo': 'export class RuntimeInfoSnapshot { fields = []; missing = []; } export class RuntimeInfo { static windowField(id) { return {label:"当前窗口所在屏", value:String(id), source:"testDisplay"}; } }'
};
const bundle = await build({
  stdin: { contents: `export { DebugPanelModel } from './DebugPanelModel';
    export { DesignProbe } from './DesignProbe';
    export { ComponentInspector } from './ComponentInspector';
    export * from './PanelLogic';
    export * from './JsonOutline';
    export { Network } from './Network';
    export { WebDebug } from './WebDebug';
    export { MockRule } from './MockRules';
    export { PanelFiles } from './PanelFiles';
    export { IssueArchive } from './IssueArchive';
    export { IssueExport } from './IssueExport';
    export { EventStore } from './EventStore';
    export { SandboxFiles, DatabaseTableResource } from './PlatformStorage';
    export { SystemFaultCollector } from './PlatformDiagnostics';
    export { StateRegistry } from './Registries';
    export { default as FaultLogReceiver } from '../../../../entry/src/main/ets/faultlog/FaultLogReceiver';
    export { SessionJournal } from './SessionJournal';`,
    resolveDir: path.resolve('packages/QualLensDebugKit/debugkit/src/main/ets') },
  bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node22',
  loader: { '.ets': 'ts' }, resolveExtensions: ['.ets', '.ts'],
  tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
  plugins: [{ name: 'device-services', setup(builder) {
    builder.onResolve({ filter: /^@quallens\/debug-kit\/src\/main\/ets\/FaultInbox$/ },
      () => ({ path: path.resolve('packages/QualLensDebugKit/debugkit/src/main/ets/FaultInbox.ets') }));
    builder.onResolve({ filter: /.*/ }, args => Object.hasOwn(deviceStubs, args.path) ?
      { path: args.path, namespace: 'device-service' } : undefined);
    builder.onLoad({ filter: /.*/, namespace: 'device-service' }, args => ({ contents: deviceStubs[args.path] }));
    builder.onLoad({ filter: /(?:PanelFiles|PlatformDiagnostics|PlatformStorage)\.ets$/ }, async args => ({
      loader: 'ts', contents: (await fs.readFile(args.path, 'utf8')).replace(/^import lazy /gm, 'import ')
    }));
  } }]
});
const sandbox = {
  module: { exports: {} }, console, setTimeout, clearTimeout, setInterval, clearInterval,
  testFiles: {},
  testArchiveCodec: class {
    encode(s) { return Buffer.from(s); }
    decode(b) { return Buffer.from(b).toString('utf8'); }
    async digest(b) { return createHash('sha256').update(b).digest('hex'); }
    async compress(b) { return deflateRawSync(b); }
    async decompress(b) { return inflateRawSync(b); }
  },
  testUtil: { TextEncoder: class { encodeInto(value) { return Uint8Array.from(Buffer.from(value)); } },
    generateRandomUUID: () => 'staged-test' },
  testDeviceInfo: {},
  testWindow: { AvoidAreaType: { TYPE_SYSTEM: 0, TYPE_CUTOUT: 1, TYPE_NAVIGATION_INDICATOR: 2, TYPE_KEYBOARD: 3 } },
  testAccessibility: { isScreenReaderOpenSync: () => false, async sendAccessibilityEvent() {} },
  testI18n: { System: { getSystemLanguage: () => 'zh-Hans-CN' } },
  testHilog: { info() {}, warn() {} },
  ObservedV2: value => value, Trace: () => {}, Computed: () => {}, $r: name => name,
  appEvents: {
    domain: { OS: 'OS' }, event: { APP_FREEZE: 'APP_FREEZE', APP_CRASH: 'APP_CRASH' },
    async setEventParam() {}, addWatcher(watcher) { this.watcher = watcher; return {}; }, removeWatcher() { this.watcher = undefined; }
  },
  testContent: class {
    constructor(ui, builder, model) { Object.assign(this, { ui, builder, model, disposed: false }); }
    dispose() { assert.equal(this.disposed, false); this.disposed = true; }
  },
  SheetSize: { LARGE: 'large' },
  NavPathStack: class { paths = []; pushPath(p) { this.paths.push(p); } pop() { return this.paths.pop(); } clear() { this.paths = []; } },
  Scroller: class { scrollTo() {} scrollBy() {} }
};
vm.runInNewContext(bundle.outputFiles[0].text, sandbox);
const { DebugPanelModel, DesignProbe, EventStore, SessionJournal, IssueArchive, SystemFaultCollector, PanelFiles } = sandbox.module.exports;
const { StateRegistry } = sandbox.module.exports;

test('design evidence uses the inspected window after focus moves and reports missing evidence after it closes', async () => {
  const probe = new DesignProbe();
  const context = { config: { fontSizeScale: 1 } };
  const ui = { getWindowName: () => 'A', px2vp: value => value };
  let keyboard = false;
  const rect = (width = 0, height = 0, top = 0) => ({ left: 0, top, width, height });
  const host = (id, width, height) => ({
    getWindowProperties: () => ({ id, windowRect: rect(width, height), drawableRect: rect(width, height) }),
    getWindowAvoidArea: type => ({ topRect: rect(), leftRect: rect(), rightRect: rect(),
      bottomRect: id === 1 && keyboard && type === 3 ? rect(width, 200, height - 200) : rect() })
  });
  const windows = new Map([['A', host(1, 360, 520)], ['B', host(2, 800, 680)]]);
  let top = 'A';
  sandbox.testWindow.getLastWindow = async () => windows.get(top);
  sandbox.testWindow.findWindow = name => {
    if (!windows.has(name)) throw Error('target window closed');
    return windows.get(name);
  };
  const tree = { nodes: [{ x: 350, y: 400, width: 20, height: 30, visible: true, attributes: [] }], missing: [] };
  const field = (snapshot, label) => snapshot.fields.find(row => row.label === label)?.value;
  const first = await probe.capture(context, ui, tree);
  assert.equal(field(first, '窗口尺寸'), '360 vp × 520 vp');
  top = 'B';
  keyboard = true;
  const afterFocus = await probe.capture(context, ui, tree);
  assert.equal(field(afterFocus, '窗口尺寸'), '360 vp × 520 vp');
  assert.equal(field(afterFocus, '布局溢出'), '1 个节点');
  assert.equal(field(afterFocus, '安全区偏差'), '1 个节点');
  windows.delete('A');
  const closed = await probe.capture(context, ui, tree);
  assert.equal(field(closed, '窗口尺寸'), undefined);
  assert.ok(closed.missing.some(reason => reason.startsWith('窗口:')));
});

test('HTTP and Web Mock honor the saved master flag, including HTTP failure fallback', async () => {
  const { Network, WebDebug, MockRule } = sandbox.module.exports;
  const flags = new Map([['mock.enabled', false], ['mock.fallback', true]]);
  const config = { get: key => flags.get(key), async setFlag(key, value) { flags.set(key, value); },
    freeze: () => ({ version: 1, environment: 'fixture', values: [...flags].map(([key, value]) => ({ key, value })) }),
    getCurrentConfig: () => ({ version: 1 }) };
  const rule = new MockRule();
  Object.assign(rule, { id: 'fixture', name: 'fixture', fallbackErrors: ['NETWORK_FIXTURE'], maxHits: 6 });
  const events = new EventStore('fixture', () => 1000);
  const network = new Network(config, events, () => 1000, {
    async read() { return JSON.stringify({ schemaVersion: 1, rules: [rule] }); }
  });
  await network.initializeMocks();
  assert.equal(flags.get('mock.enabled'), false);
  assert.equal(network.listMockRules().length, 1);
  const origin = 'https://demo.example', page = origin + '/';
  const request = { adapterId: 'http', interfaceId: 'fixture', url: origin + '/api',
    method: 'GET', headers: [], body: '', traceId: '' };
  const web = new WebDebug({}, events, network.rules, undefined, () => network.mockEnabled());
  web.register({ id: 'fixture', label: 'fixture', authorizedPages: [page], traceId: '',
    controller: { getUrl: () => page } });
  await web.configure('fixture', true);
  await web.setActive(true);
  network.registerAdapter({ id: 'http', allowedOrigins: [origin], cancel() {},
    async send() { throw Error('NETWORK_FIXTURE'); } });
  assert.equal(web.intercept('fixture', request), undefined);
  await assert.rejects(network.request(request), /NETWORK_FIXTURE/);
  assert.equal(network.listMockRules()[0].hits, 0);
  flags.set('mock.enabled', true);
  assert.equal(web.intercept('fixture', request).status, 200);
  assert.equal((await network.request(request)).source, 'rule');
  flags.set('mock.enabled', false);
  assert.equal(web.intercept('fixture', request), undefined);
  assert.equal(network.listMockRules()[0].hits, 2);
  network.clearPanelMockRules();
  assert.equal(network.listMockRules().length, 0);
});

test('time travel never writes a redacted state value into the app', () => {
  const registry = new StateRegistry(new EventStore('fixture', () => 1000));
  const applied = [];
  registry.register({ id: 'fixture', label: 'Fixture', model: 'V2', componentId: 'page', affectedComponents: [],
    value: 'token=fixture-only', apply: value => applied.push(value) });
  registry.update('fixture', 'safe');
  assert.throws(() => registry.travel('fixture', 0, true), /STATE_TRAVEL_REDACTED/);
  registry.travel('fixture', 1, true);
  assert.deepEqual(applied, ['safe']);
});

test('invalid persisted crash rows do not break listing or hide valid rows', async () => {
  const identity = { session: 'fixture', build: 'fixture', bundle: 'com.example.app', module: 'entry', startedAt: 100 };
  const valid = { id: 'valid', session: '', build: '', bundle: identity.bundle, type: 'JsError', stack: 'fixture',
    timestamp: 200, receivedAt: 210, lastFlushedAt: 0, missing: [] };
  const collector = new SystemFaultCollector({}, { async read() { return JSON.stringify([
    { ...valid, id: 'invalid', missing: null }, valid
  ]); } }, new EventStore('fixture', () => 300), identity);
  await collector.start();
  try { assert.deepEqual(Array.from(collector.list(), item => item.id), ['valid']); }
  finally { await collector.stop(); }
});

test('普通监听拒绝空返回和异常，退订失败后保留句柄并可安全重启', async () => {
  const api = sandbox.appEvents;
  const add = api.addWatcher, remove = api.removeWatcher;
  let mode = 'empty', registrations = 0, watcher;
  api.addWatcher = value => {
    registrations++;
    if (mode === 'empty') return undefined;
    if (mode === 'throw') throw Error('REGISTER_FAILED');
    assert.equal(watcher, undefined, '不能重复注册未完成清理的 watcher');
    watcher = value;
    return {};
  };
  api.removeWatcher = value => {
    assert.equal(watcher, value);
    if (mode === 'stop-fails') throw Error('UNREGISTER_FAILED');
    watcher = undefined;
  };
  const events = new EventStore('watcher-fixture', () => 300);
  const collector = new SystemFaultCollector({}, { async read() { return ''; } }, events,
    { session: 'watcher-fixture', build: 'fixture', bundle: 'com.example.app', module: 'entry', startedAt: 100 });
  try {
    await collector.start();
    assert.match(collector.status, /FAULT_WATCHER_NOT_REGISTERED/);
    mode = 'throw';
    await collector.start();
    assert.match(collector.status, /REGISTER_FAILED/);
    await collector.stop();
    mode = 'active';
    await collector.start();
    assert.equal(collector.status, 'watching');
    await collector.start();
    assert.equal(registrations, 3);
    mode = 'stop-fails';
    await collector.stop();
    assert.match(collector.status, /UNREGISTER_FAILED/);
    watcher.onReceive('OS', [{ name: 'APP_FREEZE', appEventInfos: [{ params: { time: 200 } }] }]);
    assert.equal(Array.from(events.timeline()).filter(event => event.kind === 'system-APP_FREEZE').length, 0);
    await collector.start();
    assert.equal(registrations, 3);
    mode = 'active';
    await collector.start();
    assert.equal(registrations, 4);
    assert.equal(collector.status, 'watching');
    await collector.stop();
    assert.equal(collector.status, 'stopped');
    assert.equal(watcher, undefined);
  } finally {
    mode = 'active';
    try { if (watcher !== undefined) await collector.stop(); }
    finally { api.addWatcher = add; api.removeWatcher = remove; }
  }
});

test('API21+ pre-registers an empty delayed watcher independently of the foreground collector', async () => {
  const api = sandbox.appEvents;
  const add = api.addWatcher, remove = api.removeWatcher;
  const watchers = new Map();
  const attempts = [];
  let rejectDelayed = true;
  api.addWatcher = watcher => {
    attempts.push(watcher.name);
    if (watcher.name === 'quallens_faultlog' && rejectDelayed) return null;
    watchers.set(watcher.name, watcher);
    return {};
  };
  api.removeWatcher = watcher => { assert.equal(watchers.get(watcher.name), watcher); watchers.delete(watcher.name); };
  const events = new EventStore('fixture', () => 300);
  const collector = new SystemFaultCollector({}, { async read() { return ''; } }, events,
    { session: 'fixture', build: 'fixture', bundle: 'com.example.app', module: 'entry', startedAt: 100 }, '/inbox');
  try {
    sandbox.testDeviceInfo.sdkApiVersion = 20;
    collector.setDelayedSubscription?.(true);
    assert.deepEqual(attempts, []);
    sandbox.testDeviceInfo.sdkApiVersion = 21;
    collector.setDelayedSubscription?.(true);
    assert.deepEqual(attempts, ['quallens_faultlog'], 'host must pre-register the extension watcher before faults');
    assert.equal(watchers.size, 0, 'null response did not register the watcher');
    rejectDelayed = false;
    collector.setDelayedSubscription(true);
    const delayed = watchers.get('quallens_faultlog');
    assert.ok(delayed);
    assert.equal(delayed.appEventFilters[0].domain, 'OS');
    assert.deepEqual(Array.from(delayed.appEventFilters[0].names), ['APP_CRASH', 'APP_FREEZE']);
    delayed.onReceive('OS', [{ name: 'APP_FREEZE', appEventInfos: [{ params: { time: 200 } }] }]);
    assert.equal(collector.list().length, 0);
    assert.equal(Array.from(events.timeline()).filter(event => event.kind === 'system-APP_FREEZE').length, 0);
    collector.setDelayedSubscription(true);
    assert.deepEqual(attempts, ['quallens_faultlog', 'quallens_faultlog']);
    await collector.start();
    assert.ok(watchers.has('quallensFaults'));
    await collector.stop();
    assert.deepEqual([...watchers.keys()], ['quallens_faultlog'], 'backgrounding must preserve the delayed subscription');
    await collector.start();
    assert.equal(watchers.get('quallens_faultlog'), delayed, '前台恢复不能重复注册延迟 watcher');
    assert.ok(watchers.has('quallensFaults'));
    assert.equal(attempts.filter(name => name === 'quallensFaults').length, 2);
    await collector.stop();
    collector.setDelayedSubscription(false);
    assert.equal(watchers.size, 0);
  } finally {
    await collector.stop();
    collector.setDelayedSubscription?.(false);
    delete sandbox.testDeviceInfo.sdkApiVersion;
    api.addWatcher = add; api.removeWatcher = remove;
  }
});

test('故障扩展在 API20 不订阅，API21 连接内只注册一次，断开后可重新注册', async () => {
  const { FaultLogReceiver } = sandbox.module.exports;
  const api = sandbox.appEvents, add = api.addWatcher, remove = api.removeWatcher;
  const receiver = new FaultLogReceiver();
  let active, registrations = 0, removals = 0;
  api.addWatcher = watcher => {
    assert.equal(active, undefined);
    active = watcher; registrations++; return {};
  };
  api.removeWatcher = watcher => {
    assert.equal(watcher, active);
    active = undefined; removals++;
  };
  try {
    sandbox.testDeviceInfo.sdkApiVersion = 20;
    receiver.onFaultReportReady();
    assert.deepEqual([registrations, removals], [0, 0]);
    sandbox.testDeviceInfo.sdkApiVersion = 21;
    receiver.onFaultReportReady();
    const first = active;
    receiver.onFaultReportReady();
    assert.ok(first);
    assert.equal(active, first);
    assert.deepEqual([registrations, removals], [1, 0]);
    receiver.onDisconnect();
    receiver.onDisconnect();
    assert.equal(active, undefined);
    assert.deepEqual([registrations, removals], [1, 1]);
    receiver.onFaultReportReady();
    assert.notEqual(active, first);
    receiver.onDisconnect();
    assert.deepEqual([registrations, removals], [2, 2]);
  } finally {
    try { receiver.onDisconnect(); }
    finally {
      delete sandbox.testDeviceInfo.sdkApiVersion;
      api.addWatcher = add; api.removeWatcher = remove;
    }
  }
});

test('RDB 列名按 API 23 切换，读完或解析失败都关闭 ResultSet', async () => {
  const { DatabaseTableResource } = sandbox.module.exports;
  try {
    for (const api of [20, 21, 22, 23, 26]) {
      sandbox.testDeviceInfo.sdkApiVersion = api;
      let queried = 0, closed = 0, columnReads = 0;
      const store = { async querySql(sql) {
        assert.equal(sql, 'PRAGMA table_info("items")');
        let offset = 0;
        const names = ['id', 'name'];
        const fail = queried++ === 1;
        return {
          get columnNames() { assert.ok(api < 23); columnReads++; return names; },
          getColumnNames() { assert.ok(api >= 23); columnReads++; return names; },
          goToNextRow() { return offset++ === 0; },
          getValue(i) { if (fail) throw Error('CURSOR_READ_FAILED'); return i === 0 ? 7 : 'fixture'; },
          close() { closed++; }
        };
      } };
      const resource = new DatabaseTableResource(store,
        { id: 'items', database: 'fixture', module: 'entry', table: 'items', primaryKey: 'id', writable: false });
      const [row] = await resource.schema();
      assert.equal(row.key, '7');
      assert.deepEqual(JSON.parse(row.value), { id: 7, name: 'fixture' });
      await assert.rejects(resource.schema(), /CURSOR_READ_FAILED/);
      assert.deepEqual([queried, closed, columnReads], [2, 2, 2]);
    }
  } finally { delete sandbox.testDeviceInfo.sdkApiVersion; }
});

test('delayed freeze and crash are retried after a failed write and acknowledged only after storage', async () => {
  const identity = { session: 'fixture', build: 'fixture', bundle: 'com.example.app', module: 'entry', startedAt: 100 };
  const inbox = 'quallens-fault-' + Date.now() + '-test.json';
  const path = '/inbox/' + inbox;
  const rows = JSON.stringify([
    { time: 200, bundle_name: identity.bundle, crash_type: 'AppFreeze', exception: { name: 'THREAD_BLOCK_6S' } },
    { time: 201, bundle_name: identity.bundle, crash_type: 'JsError',
      exception: { name: 'TypeError', message: 'fixture', stack: 'at fixture (Entry.ets:1:1)' } }
  ]);
  let retained = true, saved = '', failWrite = true;
  Object.assign(sandbox.testFiles, {
    listFile: async () => retained ? [inbox] : [],
    lstat: async file => {
      assert.equal(file, path);
      return { isFile: () => true, isSymbolicLink: () => false, size: Buffer.byteLength(rows) };
    },
    readText: async () => rows,
    unlink: async file => { assert.equal(file, path); assert.ok(saved); retained = false; }
  });
  const files = { async read() { return saved; }, async write(name, text) {
    assert.equal(name, 'crashes.json');
    if (failWrite) throw Error('ENOSPC');
    saved = text;
  } };
  const events = new EventStore('fixture', () => 300);
  const create = () => new SystemFaultCollector({}, files, events, identity, '/inbox');
  const first = create();
  await first.start();
  assert.equal(first.list().length, 0);
  assert.equal(retained, true);
  await first.stop();
  failWrite = false;
  const second = create();
  await second.start();
  assert.deepEqual(Array.from(second.list(), item => item.type), ['AppFreeze', 'JsError']);
  assert.match(second.list()[0].stack, /THREAD_BLOCK_6S/);
  assert.equal(retained, false);
  await second.stop();
  retained = true;
  const duplicate = create();
  await duplicate.start();
  assert.equal(duplicate.list().length, 2);
  assert.equal(retained, false);
  await duplicate.stop();
});

const MiB = 1024 * 1024;
const fixtureIdentity = { session: 'bounded', module: 'entry', build: '测试🧪', bundle: 'example.test', startedAt: 100 };
function memoryFiles() {
  const files = new Map();
  return { files, read: async name => files.get(name) ?? '', async write(name, value) {
    assert.ok(Buffer.byteLength(value) <= 2 * MiB, 'SandboxFiles full UTF-8 limit');
    files.set(name, value);
  } };
}
for (const delta of [-1, 0, 1]) {
  test('journal complete UTF-8 envelope at 2 MiB ' + delta, async () => {
    const storage = memoryFiles(), events = new EventStore('bounded', () => 200, 5000, 4 * MiB);
    const journal = new SessionJournal(storage, events, fixtureIdentity, () => 200);
    const base = journal.snapshot(), mixed = '测🧪\n"'.repeat(1000);
    const rawSize = (rows, stats) => Buffer.byteLength(JSON.stringify({ ...base, events: rows, stats }));
    while (events.stats().bytes < 2 * MiB - 17000) events.mark(mixed);
    const before = events.timeline(), stats = events.stats();
    events.mark('');
    const last = events.timeline().at(-1), empty = events.stats();
    const room = 2 * MiB + delta - rawSize([...before, last], empty);
    // 先用每个占 6 字节的 JSON 转义字符填充，再用 ASCII 补足剩余字节。
    assert.ok(room > 0 && room < 48000);
    const tail = '\u0001'.repeat(Math.floor(room / 6)) + '.'.repeat(room % 6);
    const input = new EventStore('bounded', () => 200, 5000, 4 * MiB);
    for (let i = 0; i < stats.count; i++) input.mark(mixed);
    input.mark(tail);
    assert.equal(rawSize(input.timeline(), input.stats()), 2 * MiB + delta);
    const actual = new SessionJournal(storage, input, fixtureIdentity, () => 200);
    await actual.initialize();
    const saved = JSON.parse(storage.files.get('current.json'));
    assert.equal(saved.events.at(-1).text, tail);
    assert.equal(saved.events[0].sequence, delta === 1 ? 2 : 1);
    assert.equal(saved.stats.count, saved.events.length);
    assert.equal(saved.stats.bytes, saved.events.reduce((n, row) => n + Buffer.byteLength(JSON.stringify(row)), 0));
    assert.equal(saved.stats.overwritten, delta === 1 ? 1 : 0);
  });
}

test('4 MiB live ring exports newest suffix, restarts from disk and both issue readers report loss', async t => {
  const events = new EventStore('bounded', () => 300);
  events.configure(5000, 4 * MiB);
  const storage = memoryFiles(), journal = new SessionJournal(storage, events, fixtureIdentity, () => 300);
  await journal.initialize();
  for (let i = 0; i < 300; i++) events.mark('🧪测\n'.repeat(2000));
  const live = events.stats();
  assert.ok(live.bytes > 4 * MiB - 20000 && live.overwritten > 0);
  await journal.flush();
  const restart = new SessionJournal(storage, new EventStore('next', () => 400),
    { ...fixtureIdentity, session: 'next', startedAt: 400 }, () => 400);
  await restart.initialize();
  const saved = restart.previous();
  assert.equal(saved.events.at(-1).sequence, 300);
  assert.equal(saved.events[0].sequence, 301 - saved.events.length);
  assert.equal(saved.stats.overwritten, 300 - saved.events.length);
  assert.ok(saved.stats.overwritten > live.overwritten);
  assert.equal(events.stats().count, live.count, 'persistence must not evict live events');
  const codec = { encode: s => Buffer.from(s), decode: b => Buffer.from(b).toString('utf8'),
    digest: async b => createHash('sha256').update(b).digest('hex'),
    compress: async b => deflateRawSync(b), decompress: async b => inflateRawSync(b) };
  const archive = new IssueArchive(codec), zip = await archive.create(saved, [], []);
  const opened = await archive.open(zip);
  assert.equal(opened.session.stats.overwritten, saved.stats.overwritten);
  const host = decodeIssue([{ name: 'manifest.json', data: codec.encode(JSON.stringify(opened.manifest)) },
    ...opened.files], Buffer.from(zip), 'bounded.zip');
  assert.ok(host.missing.some(text => text.includes('覆盖')));
  assert.equal(host.timeline.length, Math.min(saved.events.length, 200));
  t.diagnostic(`300 events: live=${live.count}/${live.bytes} B, restored=${saved.stats.count}/${Buffer.byteLength(storage.files.get('previous.json'))} B (full JSON), overwritten=${saved.stats.overwritten}, newest=${saved.events.at(-1).sequence}`);
});

for (const delta of [-1, 0, 1]) {
  test('live 4 MiB event budget ' + delta + ' evicts only when the event bytes overflow', () => {
    const events = new EventStore('bounded', () => 300);
    events.configure(5000, 4 * MiB);
    assert.throws(() => events.configure(5000, 4 * MiB + 1), /EVENT_BUFFER_BUDGET/);
    while (events.stats().bytes < 4 * MiB - 30000) events.mark('测🧪'.repeat(2000));
    const rows = events.timeline(), sequence = rows.at(-1).sequence + 1;
    const empty = { ...rows.at(-1), sequence, id: 'bounded-' + sequence, text: '' };
    const room = 4 * MiB + delta - events.stats().bytes - Buffer.byteLength(JSON.stringify(empty));
    const tail = '\u0001'.repeat(Math.floor(room / 6)) + '.'.repeat(room % 6);
    events.mark(tail);
    assert.equal(events.timeline().at(-1).text, tail);
    assert.equal(events.stats().overwritten, delta === 1 ? 1 : 0);
    assert.equal(events.stats().bytes, 4 * MiB + delta - (delta === 1 ? Buffer.byteLength(JSON.stringify(rows[0])) : 0));
  });
}

test('invalid event clock cannot replace the last readable snapshot', async () => {
  let monotonic = 200;
  const events = new EventStore('bounded', () => 200, 1000, MiB, 60000, () => monotonic);
  const storage = memoryFiles(), journal = new SessionJournal(storage, events, fixtureIdentity, () => 200);
  events.mark('saved'); await journal.initialize();
  const saved = storage.files.get('current.json');
  monotonic = NaN; events.mark('invalid');
  await assert.rejects(journal.flush(), /JOURNAL_SCHEMA/);
  assert.equal(storage.files.get('current.json'), saved);
});

test('unchanged flush skips IO; eviction, close and failed writes keep an honest durable watermark', async () => {
  let now = 200, fail = false, writes = 0;
  const storage = memoryFiles(), write = storage.write;
  storage.write = async (name, text) => {
    if (fail) throw Error('ENOSPC');
    writes++; await write(name, text);
  };
  const events = new EventStore('bounded', () => now);
  const journal = new SessionJournal(storage, events, fixtureIdentity, () => now);
  await journal.initialize();
  events.mark('saved'); await journal.flush();
  now++;
  await journal.flush();
  assert.equal(writes, 2, 'unchanged snapshot is not rewritten');
  events.mark('unsaved'); fail = true;
  await assert.rejects(journal.flush(), /ENOSPC/);
  assert.ok(journal.lastError);
  assert.equal(journal.lastFlushedAt, 200);
  fail = false;
  // 重启只读取完整落盘的当前槽，不带入写失败时滞留在内存中的事件。
  const cloned = memoryFiles();
  cloned.files.set('current.json', storage.files.get('current.json'));
  const next = new SessionJournal(cloned, new EventStore('next', () => now),
    { ...fixtureIdentity, session: 'next', startedAt: now }, () => now);
  await next.initialize();
  assert.deepEqual(Array.from(next.previous().events, e => e.text), ['saved']);
  await journal.flush();
  assert.equal(journal.lastError, '');
  now += 60001; await journal.flush();
  assert.equal(JSON.parse(storage.files.get('current.json')).events.length, 0);
  await journal.dispose();
  assert.equal(JSON.parse(storage.files.get('current.json')).closedAt, now);
});

test('failed rotation never clobbers last good current; initialization can retry', async () => {
  const storage = memoryFiles(), events = new EventStore('bounded', () => 200);
  events.mark('last-success');
  await new SessionJournal(storage, events, fixtureIdentity, () => 200).initialize();
  const previous = storage.files.get('current.json'), write = storage.write;
  storage.write = async (name, value) => { if (name === 'previous.json') throw Error('ENOSPC'); await write(name, value); };
  const restart = new SessionJournal(storage, new EventStore('next', () => 300),
    { ...fixtureIdentity, session: 'next', startedAt: 300 }, () => 300);
  await assert.rejects(restart.initialize(), /ENOSPC/);
  assert.equal(storage.files.get('current.json'), previous);
  storage.write = write;
  await restart.initialize();
  assert.equal(restart.previous().events.at(-1).text, 'last-success');
});

test('停采超过 60 秒后销毁，保留停止时写入的轨迹并能在重启后恢复', async () => {
  let wall = 200, monotonic = 1000;
  const storage = memoryFiles(), write = storage.write, writes = [];
  storage.write = async (name, raw) => {
    await write(name, raw);
    if (name === 'current.json') writes.push({ wall, record: JSON.parse(raw) });
  };
  const events = new EventStore('bounded', () => wall, 1000, MiB, 60000, () => monotonic);
  const journal = new SessionJournal(storage, events, fixtureIdentity, () => wall);
  await journal.initialize();
  journal.start();
  try {
    events.mark('停采前的故障线索');
    wall += 10; monotonic += 10;
    journal.stop();
    events.record('lifecycle', 'stopped');
    events.collecting = false;
    await journal.flush();
    const stopped = writes.at(-1);
    assert.equal(stopped.wall, wall);
    assert.deepEqual(stopped.record.events.map(e => e.text), ['停采前的故障线索', 'stopped']);
    wall += 60001; monotonic += 60001;
    await journal.dispose();
    const closed = writes.at(-1);
    assert.equal(closed.wall, wall);
    assert.equal(closed.record.closedAt, wall);
    assert.equal(closed.record.flushedAt, journal.lastFlushedAt);
    assert.deepEqual(closed.record.events, stopped.record.events);
    assert.deepEqual(closed.record.stats, stopped.record.stats);
    const restart = new SessionJournal(storage, new EventStore('next', () => wall),
      { ...fixtureIdentity, session: 'next', startedAt: wall }, () => wall);
    await restart.initialize();
    assert.deepEqual(JSON.parse(JSON.stringify(restart.previous())), closed.record);
  } finally { journal.stop(); }
});

test('旧槽读取超限仍恢复当前槽；任一槽暂时不可读时，两份磁盘原件保持不变', async () => {
  await localInbox(async dir => {
    const api = sandbox.testFiles;
    Object.assign(api, { access: async file => fsSync.existsSync(file), mkdir: fs.mkdir, listFile: fs.readdir,
      open: async file => ({ fd: fsSync.openSync(file, 'wx') }), close: file => fsSync.closeSync(file.fd),
      write: api.writeSync, fsync: fsSync.fsyncSync, rename: fs.rename });
    const storage = new sandbox.module.exports.SandboxFiles(dir, 'entry');
    await storage.initialize();
    const make = (session, time) => {
      const events = new EventStore(session, () => time);
      events.mark(session);
      return new SessionJournal(storage, events, { ...fixtureIdentity, session, startedAt: time }, () => time);
    };
    await make('older', 200).initialize();
    await make('good', 300).initialize();
    const previous = storage.path('previous.json'), current = storage.path('current.json');
    const good = await fs.readFile(current, 'utf8'), older = await fs.readFile(previous, 'utf8');
    const next = make('next', 400), read = api.readText;
    for (const blocked of [previous, current]) {
      api.readText = async file => { if (file === blocked) throw Error('EIO'); return read(file); };
      await assert.rejects(next.initialize(), /EIO/);
      assert.equal(await fs.readFile(current, 'utf8'), good);
      assert.equal(await fs.readFile(previous, 'utf8'), older);
    }
    api.readText = read;
    // 填充合法 JSON 的尾部空白，由文件层而非 JSON 解析器拒绝。
    await fs.writeFile(previous, older + ' '.repeat(2 * MiB + 1 - Buffer.byteLength(older)));
    assert.equal((await fs.stat(previous)).size, 2 * MiB + 1);
    await assert.rejects(storage.read('previous.json'), /FILE_READ_LIMIT/);
    await next.initialize();
    assert.equal(JSON.stringify(next.previous()), good);
    assert.equal(await storage.read('previous.json'), good);
    assert.equal(JSON.parse(await storage.read('current.json')).identity.session, 'next');
  });
});

test('redacted fault text has stable bytes across journal reads and rotation', async () => {
  const storage = memoryFiles(), events = new EventStore('bounded', () => 200);
  events.mark('token=fixture-value');
  const journal = new SessionJournal(storage, events, fixtureIdentity, () => 200);
  await journal.initialize();
  const original = storage.files.get('current.json');
  assert.doesNotMatch(original, /fixture-value/);
  const restart = new SessionJournal(storage, new EventStore('next', () => 300),
    { ...fixtureIdentity, session: 'next', startedAt: 300 }, () => 300);
  await restart.initialize();
  assert.equal(JSON.stringify(restart.previous()), original);
});

test('journal reports a failed initial write, and retries on the same runtime', async () => {
  const storage = memoryFiles(), write = storage.write;
  storage.write = async () => { throw Error('ENOSPC'); };
  const journal = new SessionJournal(storage, new EventStore('bounded', () => 300), fixtureIdentity, () => 300);
  await assert.rejects(journal.initialize(), /ENOSPC/);
  assert.equal(journal.lastFlushedAt, 0);
  assert.ok(journal.lastError);
  storage.write = write;
  await journal.initialize();
  assert.equal(journal.lastFlushedAt, 300);
  assert.equal(journal.lastError, '');
});

test('actual issue export records the installed Kit version and the last committed session', async () => {
  let now = 200, zip;
  const storage = memoryFiles(), events = new EventStore('bounded', () => now);
  const journal = new SessionJournal(storage, events, fixtureIdentity, () => now);
  events.mark('committed'); await journal.initialize();
  const exporter = new sandbox.module.exports.IssueExport({ ...storage, path: s => s,
    async writeBytes(name, data) { assert.equal(name, 'last-issue.zip'); zip = data; } }, '/unused');
  now = 210;
  await journal.flush();
  const perf = { samples: () => [], timings: () => [], snapshots: () => [] };
  await exporter.create(journal, events, { exportHar: () => '{}' }, perf, { list: () => [] }, { missing: [] });
  const opened = await exporter.open(zip);
  assert.equal(opened.manifest.kitVersion, kitPackageVersion);
  assert.equal(JSON.stringify(opened.session), storage.files.get('current.json'));
  assert.equal(opened.session.flushedAt, journal.lastFlushedAt);
});

test('the extension projects only bounded fault fields before the cross-process write', () => {
  const cause = 'token=fixture-only';
  const row = delayedFault({ time: 200, bundle_name: 'com.example.app', unused: 'omit-me',
    external_log: ['/data/storage/el2/log/hiappevent/APP_FREEZE_test.log', '/other/test.log'],
    exception: { name: 'TypeError', message: cause, stack: '测'.repeat(20000),
      frames: Array.from({ length: 15 }, () => ({ file: 'Entry.ets', line: 1, raw: cause })) } }, 'AppFreeze');
  const value = JSON.stringify([row]);
  assert.ok(faultBatchFits(value));
  assert.doesNotMatch(value, /fixture-only|omit-me|\/other\/test.log/);
  assert.equal(row.exception.frames.length, 8);
  assert.equal(row.exception.stack.length, 2048);
});

async function localInbox(run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-fault-test-'));
  const api = sandbox.testFiles, original = { ...api };
  const list = (root, options) => {
    const patterns = options.filter.displayName.map(s => new RegExp('^' + s.replaceAll('.', '\\.').replaceAll('*', '.*') + '$'));
    const names = fsSync.readdirSync(root).filter(name => patterns.some(p => p.test(name)));
    return options.listNum ? names.slice(0, options.listNum) : names;
  };
  Object.assign(api, { listFileSync: list, listFile: async (...args) => list(...args),
    lstatSync: fsSync.lstatSync, lstat: fs.lstat, unlinkSync: fsSync.unlinkSync, unlink: fs.unlink,
    readText: name => fs.readFile(name, 'utf8'), OpenMode: { CREATE: 1, WRITE_ONLY: 2 },
    openSync: file => ({ fd: fsSync.openSync(file, 'wx') }), closeSync: fsSync.closeSync,
    writeSync: (fd, chunk) => fsSync.writeSync(fd, Buffer.from(chunk)),
    fsyncSync: fsSync.fsyncSync, renameSync: fsSync.renameSync });
  try { await run(dir); } finally {
    for (const key of Object.keys(api)) delete api[key];
    Object.assign(api, original);
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('fault extension counts full UTF-8 staged and pending bytes and reclaims expired slots', async () => {
  await localInbox(async dir => {
    const now = Date.now(), leaf = (time, id) => path.join(dir, 'quallens-fault-' + time + '-' + id + '.json');
    const row = { time: now - 1000, bundle_name: fixtureIdentity.bundle, crash_type: 'JsError',
      exception: { stack: '合成🧪', message: 'token=fixture-private' } };
    const staged = JSON.stringify([delayedFault(row, 'JsError')]);
    const receiver = new sandbox.module.exports.FaultLogReceiver();
    receiver.context = { cacheDir: dir };
    for (let i = 0; i < 10; i++) await fs.writeFile(leaf(now, 'keep' + i), ' '.repeat(96 * 1024));
    const pending = leaf(now, 'pending') + '.tmp';
    // 距下一批还差一个字节；按字符数判断会错误放行。
    await fs.writeFile(pending, ' '.repeat(64 * 1024 - Buffer.byteLength(staged) + 1));
    const expired = leaf(now - 86400001, 'expired'), abandoned = expired + '.tmp';
    await fs.writeFile(expired, '[]'); await fs.writeFile(abandoned, 'x');
    sandbox.testDeviceInfo.sdkApiVersion = 21;
    try {
      receiver.onFaultReportReady();
      const emit = () => sandbox.appEvents.watcher.onReceive('OS', [{ name: 'APP_CRASH', appEventInfos: [{ params: row }] }]);
      emit();
      assert.equal(fsSync.existsSync(expired) || fsSync.existsSync(abandoned), false);
      assert.equal((await fs.readdir(dir)).length, 11, 'full inbox rejects new batch without acknowledging old ones');
      await fs.truncate(pending, (await fs.stat(pending)).size - 1);
      emit();
      const names = await fs.readdir(dir), target = names.find(name => name.endsWith('-staged-test.json'));
      assert.ok(target, 'a batch that exactly fills the budget is allowed');
      assert.equal(await fs.readFile(path.join(dir, target), 'utf8'), staged);
      assert.doesNotMatch(staged, /fixture-private/);
      assert.equal(names.reduce((n, name) => n + fsSync.statSync(path.join(dir, name)).size, 0), MiB);
    } finally { receiver.onDisconnect(); delete sandbox.testDeviceInfo.sdkApiVersion; }
  });
});

test('fault consumer cleans expired, malformed and oversized entries, retries IO, preserves unrelated files', async () => {
  await localInbox(async dir => {
    const now = Date.now(), leaf = (id, time = now) => path.join(dir, 'quallens-fault-' + time + '-' + id + '.json');
    const row = { time: now - 1000, bundle_name: fixtureIdentity.bundle, crash_type: 'AppFreeze' };
    const expired = leaf('expired', now - 86400001), pending = leaf('pending') + '.tmp';
    const retry = leaf('retry'), keep = path.join(dir, 'host-file.txt'), mixed = leaf('mixed');
    const discard = [expired, expired + '.tmp', leaf('corrupt'), leaf('big'), leaf('empty'), leaf('link')];
    await fs.writeFile(expired, JSON.stringify([row])); await fs.writeFile(expired + '.tmp', 'x');
    await fs.writeFile(discard[2], '{'); await fs.writeFile(discard[3], '测'.repeat(32769));
    await fs.writeFile(discard[4], '[]'); await fs.writeFile(keep, 'untouched'); await fs.symlink(keep, discard[5]);
    await fs.writeFile(pending, 'writer'); await fs.writeFile(retry, JSON.stringify([{ ...row, time: now - 2000 }]));
    await fs.writeFile(mixed, JSON.stringify([{ ...row, bundle_name: 'different' }, row]));
    const directory = leaf('directory'); await fs.mkdir(directory);
    const read = sandbox.testFiles.readText;
    sandbox.testFiles.readText = name => name === retry ? Promise.reject(Error('EIO')) : read(name);
    const storage = memoryFiles(), events = new EventStore('bounded', () => now);
    const collector = new SystemFaultCollector({}, storage, events, fixtureIdentity, dir);
    try {
      await collector.start();
      assert.equal(collector.list().length, 1, 'valid row in mixed batch is still committed');
      assert.match(collector.delayedDeliveryProbe(), /已投递 .*T/);
      assert.equal(collector.list()[0].timestamp, row.time);
      assert.equal(discard.filter(name => fsSync.lstatSync(name, { throwIfNoEntry: false })).length, 0);
      assert.equal(fsSync.existsSync(mixed), false);
      assert.equal(fsSync.existsSync(retry), true);
      assert.ok(events.logs().some(e => /清理/.test(e.text)));
      assert.equal(await fs.readFile(keep, 'utf8'), 'untouched');
      assert.ok(fsSync.existsSync(pending) && fsSync.statSync(directory).isDirectory());
    } finally { await collector.stop(); }
  });
});

test('unreadable crash store cannot be overwritten or acknowledge a delayed file', async () => {
  await localInbox(async dir => {
    const now = Date.now(), name = path.join(dir, 'quallens-fault-' + now + '-retry.json');
    await fs.writeFile(name, JSON.stringify([{ time: now - 500, bundle_name: fixtureIdentity.bundle, crash_type: 'JsError' }]));
    const storage = memoryFiles(), read = storage.read;
    storage.read = async () => { throw Error('EIO'); };
    const collector = new SystemFaultCollector({}, storage, new EventStore('bounded'), fixtureIdentity, dir);
    try {
      await collector.start();
      assert.ok(fsSync.existsSync(name) && !storage.files.has('crashes.json'));
      assert.equal(collector.delayedDeliveryProbe(), undefined);
      storage.read = read;
      await collector.start();
      assert.equal(collector.list().length, 1);
      assert.equal(fsSync.existsSync(name), false);
    } finally { await collector.stop(); }
  });
});

test('large escaped fault excerpts keep the newest cases within the complete crash-store byte limit', async () => {
  await localInbox(async dir => {
    const now = Date.now(), leaf = path.join(dir, 'quallens-fault-' + now + '-large.json');
    const rows = Array.from({ length: 8 }, (_, i) => ({ time: now - 80 + i, bundle_name: fixtureIdentity.bundle,
      crash_type: 'AppFreeze', external_log: ['/data/storage/el2/log/fixture.log'] }));
    await fs.writeFile(leaf, JSON.stringify(rows));
    const api = sandbox.testFiles, stat = api.lstat, read = api.readText;
    api.lstat = name => name === rows[0].external_log[0] ?
      { size: 65536, isFile: () => true, isSymbolicLink: () => false } : stat(name);
    api.readText = name => name === rows[0].external_log[0] ? '\u0001'.repeat(65536) : read(name);
    const storage = memoryFiles(), collector = new SystemFaultCollector({}, storage, new EventStore('bounded'), fixtureIdentity, dir);
    try {
      await collector.start();
      assert.equal(fsSync.existsSync(leaf), false, 'an otherwise valid batch cannot be permanently wedged at 2 MiB');
      const saved = JSON.parse(storage.files.get('crashes.json'));
      assert.ok(saved.length > 0 && saved.length < rows.length);
      assert.deepEqual(saved.map(item => item.timestamp), rows.slice(-saved.length).map(row => row.time));
    } finally { await collector.stop(); }
  });
});

test('the same crash or delayed freeze archive can be imported after a flush between fault and receipt', async () => {
  const identity = { session: 'fixture', build: 'fixture', bundle: 'com.example.app', module: 'entry', startedAt: 100 };
  const codec = { encode: s => Buffer.from(s), decode: b => Buffer.from(b).toString('utf8'),
    digest: async b => createHash('sha256').update(b).digest('hex'),
    compress: async b => deflateRawSync(b), decompress: async b => inflateRawSync(b) };
  const archive = new IssueArchive(codec);
  const journal = new SessionJournal({}, new EventStore('fixture', () => 300), identity, () => 300);
  const session = journal.snapshot();
  for (const [type, cause] of [['NativeCrash', 'Signal:SIGABRT'], ['AppFreeze', 'THREAD_BLOCK_6S']]) {
    const crashes = [{ id: 'fault', session: identity.session, build: identity.build, bundle: identity.bundle,
      type, stack: 'Reason: ' + cause, timestamp: 200, receivedAt: 250, lastFlushedAt: 225, missing: [] }];
    const zip = await archive.create(session, [{ name: 'crashes.json', data: codec.encode(JSON.stringify(crashes)) }], []);
    const opened = await archive.open(zip);
    assert.ok(opened.faultText.includes(cause));
    const files = [{ name: 'manifest.json', data: codec.encode(JSON.stringify(opened.manifest)) }, ...opened.files];
    assert.ok(decodeIssue(files, Buffer.from(zip), 'issue.zip').text.includes(cause));
  }
});
test('Save As preserves an existing destination and reports partial writes without consuming the source', async () => {
  let source = Buffer.from('approved archive content');
  const before = createHash('sha256').update(source).digest('hex');
  let target = Buffer.from('user document'), offset = 0, interrupted = false, writes = 0;
  const stat = (size, ino) => ({ size, ino, dev: 1, mtime: 1, ctime: 1, isFile: () => true, isSymbolicLink: () => false });
  Object.assign(sandbox.testFiles, {
    OpenMode: { READ_ONLY: 0, WRITE_ONLY: 1, TRUNC: 2 },
    lstat: async () => stat(source.length, 1),
    open: async (uri, mode) => {
      if (uri === 'source.zip') { offset = 0; return { fd: 1 }; }
      if (mode & 2) target = Buffer.alloc(0);
      return { fd: 2 };
    },
    stat: async fd => fd === 1 ? stat(source.length, 1) : stat(target.length, 2),
    read: async (_, buffer) => {
      const bytes = source.subarray(offset, offset + buffer.byteLength);
      new Uint8Array(buffer).set(bytes); offset += bytes.length; return bytes.length;
    },
    write: async (_, buffer) => {
      if (interrupted && writes++) throw Error('ENOSPC');
      const bytes = Buffer.from(new Uint8Array(buffer)).subarray(0, 4);
      target = Buffer.concat([target, bytes]); return bytes.length;
    },
    fsync: async () => {}, close: async () => {}
  });
  const files = new PanelFiles({});
  sandbox.testPicker = async () => [];
  assert.equal(await files.save('source.zip'), false);
  sandbox.testPicker = async () => ['provider://selected'];
  await assert.rejects(files.save('source.zip'), /EXPORT_TARGET_NOT_EMPTY/);
  assert.equal(target.toString(), 'user document');
  target = Buffer.alloc(0); interrupted = true;
  await assert.rejects(files.save('source.zip'), /EXPORT_TARGET_INCOMPLETE/);
  assert.equal(target.length, 4);
  assert.equal(createHash('sha256').update(source).digest('hex'), before);
  target = Buffer.alloc(0); interrupted = false;
  assert.equal(await files.save('source.zip'), true);
  assert.equal(createHash('sha256').update(target).digest('hex'), before);
  source = Buffer.alloc(0); target = Buffer.alloc(0);
  assert.equal(await files.save('source.zip'), true, 'empty text exports are valid');
});

test('问题包选择取消、拒绝及超过上限均不读内容；有效原件只读', async () => {
  const body = Buffer.alloc(24, 'a');
  const oldFiles = { ...sandbox.testFiles }, oldPicker = sandbox.testPicker;
  let opens = 0, reads = 0, closes = 0, bytes = 16 * 1024 * 1024 + 1;
  Object.assign(sandbox.testFiles, {
    OpenMode: { READ_ONLY: 0 },
    open: async (uri, mode) => {
      assert.equal(uri, 'provider://original.zip');
      assert.equal(mode, 0);
      opens++; return { fd: 1 };
    },
    stat: async () => ({ size: bytes, isFile: () => true }),
    read: async (_, buffer) => { reads++; new Uint8Array(buffer).set(body); return body.length; },
    close: async () => { closes++; }
  });
  const files = new PanelFiles({});
  try {
    sandbox.testPicker = async () => [];
    assert.equal(await files.readIssue(), undefined);
    sandbox.testPicker = async () => { throw Error('PICKER_PERMISSION_DENIED'); };
    await assert.rejects(files.readIssue(), /PICKER_PERMISSION_DENIED/);
    assert.deepEqual([opens, reads, closes], [0, 0, 0]);
    sandbox.testPicker = async () => ['provider://original.zip'];
    await assert.rejects(files.readIssue(), /16MiB/);
    assert.deepEqual([opens, reads, closes], [1, 0, 1]);
    bytes = body.length;
    assert.deepEqual(Buffer.from(await files.readIssue()), body);
    assert.deepEqual([opens, reads, closes], [2, 1, 2]);
  } finally {
    sandbox.testPicker = oldPicker;
    for (const key of Object.keys(sandbox.testFiles)) delete sandbox.testFiles[key];
    Object.assign(sandbox.testFiles, oldFiles);
  }
});
test('Freeze callback keeps incident identity ahead of truncation without borrowing current session fields', async () => {
  const events = new EventStore('live-session', () => 3000);
  const collector = new SystemFaultCollector({}, { async read() { return ''; } }, events,
    { session: 'live-session', build: 'live-build', bundle: 'com.example.app', module: 'entry', startedAt: 2000 });
  await collector.start();
  try {
    const emit = params => sandbox.appEvents.watcher.onReceive('OS', [{ name: 'APP_FREEZE', appEventInfos: [{ params }] }]);
    emit({ hilog: ['x'.repeat(12000)], time: 1000, bundle_name: 'com.example.app', process_name: 'com.example.app:worker',
      pid: 456, quallensSession: 'fault-session', quallensBuild: 'fault-build' });
    emit({ hilog: ['x'.repeat(12000)], time: 1200, bundle_name: 'com.example.app', quallensBuild: 'bad\nvalue' });
    const records = Array.from(events.timeline()).filter(event => event.kind === 'system-APP_FREEZE');
    assert.equal(records.length, 2);
    const headers = records.map(event => JSON.parse(event.text.split('\n')[0]));
    assert.deepEqual(headers[0], { source: 'HiAppEvent.APP_FREEZE', time: 1000, bundle_name: 'com.example.app',
      process_name: 'com.example.app:worker', pid: 456, quallensSession: 'fault-session', quallensBuild: 'fault-build' });
    assert.equal(headers[1].quallensSession, null);
    assert.equal(headers[1].quallensBuild, null);
    assert.equal(records[0].timestamp, 3000);
    assert.match(records[0].text, /系统事件字段已截断/);
  } finally { await collector.stop(); }
});
test('device fault-only packages expose evidence on both hosts without inventing a session', async () => {
  const text = 'Reason: Signal:SIGABRT(SI_TKILL)\nFault thread info:\n#00 pc 0001 libc.so';
  const data = Buffer.from(text), sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
  const codec = { encode: s => Buffer.from(s), decode: b => Buffer.from(b).toString('utf8'),
    digest: async b => sha256(b), compress: async b => deflateRawSync(b), decompress: async b => inflateRawSync(b) };
  const manifest = { schemaVersion: 1, kitVersion: '', id: 'issue-fault-1', session: '',
    bundle: 'com.example.app', build: '', scope: 'device-faultlog', redaction: 'fault excerpt',
    attachments: [{ name: 'faultlog.txt', bytes: data.length, sha256: sha256(data) }], missing: [] };
  const files = [{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) }, { name: 'faultlog.txt', data }];
  const zip = zipBuffer(files);
  const device = await new IssueArchive(codec).open(new Uint8Array(zip));
  const host = decodeIssue(files, zip, 'issue.zip');
  assert.equal(device.faultText, text);
  assert.equal(device.session.events.length, 0);
  assert.equal(host.text, text);
  assert.equal(host.sessionId, undefined);
  assert.ok(host.missing.length);
  const archive = new IssueArchive(codec);
  const generated = await archive.createFaultlog('com.example.app', text, ['No app session']);
  assert.equal((await archive.open(generated)).faultText, text);
  await assert.rejects(archive.createFaultlog('com.example.app', ' ', []), /ISSUE_FAULTLOG_SCOPE/);
  const tampered = zipBuffer([files[0], { name: 'faultlog.txt', data: Buffer.from(text + '!') }]);
  await assert.rejects(new IssueArchive(codec).open(new Uint8Array(tampered)), /ATTACHMENT_HASH/);
  const view = model();
  view.files = { readIssue: async () => new Uint8Array(zip) };
  view.runtime.exporter = { open: bytes => archive.open(bytes) };
  view.timelineTab = 'trace';
  await view.importIssue();
  assert.equal(view.timelineTab, 'crash');
  assert.equal(view.replay.faultText, text);
  assert.equal(view.timeline().length, 0);
});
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

test('QL-22 current, last valid time and actual peak belong to the selected metric window', () => {
  const view = model();
  view.chartWindow = 30;
  for (const [rows, expected] of [
    [[], [-1, -1, -1, 0, -1]],
    [[0], [0, 0, 0, 1, 40000]],
    [[0.2, 0.4], [0.4, 0.3, 0.4, 2, 41000]],
    [[0.2, 0.4, -1], [-1, 0.3, 0.4, 2, 41000]],
    [[-1, NaN, Infinity], [-1, -1, -1, 0, -1]]
  ]) {
    view.samples = rows.map((cpuPercent, i) => ({ timestamp: 40000 + 1000 * i, cpuPercent }));
    if (rows.length) view.samples.unshift({ timestamp: 100, cpuPercent: 99 });
    const { current, average, peak, count, lastValidAt } = view.metricWindow;
    assert.deepEqual([current, Number(average.toFixed(3)), peak, count, lastValidAt], expected);
  }
  view.chartMetric = 'pss';
  view.samples = [{ timestamp: 10, pssBytes: 0, cpuPercent: 99 }, { timestamp: 20, pssBytes: -1 }];
  assert.equal(view.metricWindow.current, -1);
  assert.equal(view.metricWindow.peak, 0);
});

test('QL-23 gaps split both area and stroke, and missing metrics cannot carry draw-gap marks', () => {
  const view = model();
  view.samples = [0, 0.5, -1, NaN, 0.2, -1, 0].map((cpuPercent, timestamp) =>
    ({ timestamp, cpuPercent, maxFrameGapMs: timestamp >= 2 ? 51 : 50 }));
  const { segments } = view.metricWindow;
  assert.deepEqual(Array.from(segments, segment => Array.from(segment, p => p.timestamp)), [[0, 1], [4], [6]]);
  assert.deepEqual(Array.from(segments.flat()).filter(p => p.drawGap).map(p => p.timestamp), [4, 6]);
});

function liveTreeFixture() {
  const reads = [], effects = [], observers = [], live = new Map(), roots = new Map();
  function frame(id, key, parent = null, type = 'Row') {
    const f = { id, key, parent, type, children: [], attached: true, disposed: false,
      isAttached() { return this.attached; }, isDisposed() { return this.disposed; },
      getParent() { return this.parent; }, getUniqueId() { return this.id; }, getId() { return this.key; },
      getNodeType() { return this.type; }, getMeasuredSize: () => ({ width: 48, height: 48 }),
      getPositionToWindowWithTransform: () => ({ x: 4, y: 8 }), getOpacity: () => 1, isVisible: () => true,
      isClipToFrame: () => false, getChildrenCount() { return this.children.length; },
      getChild(i) { return this.children[i] ?? null; }, getInspectorInfo() { reads.push(this); return { title: 'value' }; } };
    live.set(id, f);
    if (parent) parent.children.push(f);
    return f;
  }
  const root = frame(11, 'root-A'), other = frame(12, 'root-B'), child = frame(25, 'same-label', root);
  roots.set(root.key, root); roots.set(other.key, other);
  const ui = { px2vp: n => n, getFrameNodeById: key => roots.get(key) ?? [...live.values()].find(n => n.key === key),
    getFrameNodeByUniqueId: id => live.get(id), getUIInspector: () => ({ createComponentObserver(id) {
      const handlers = new Map();
      const ob = { id, handlers, on(k, cb) { handlers.set(k, cb); }, off(k, cb) { if (handlers.get(k) === cb) handlers.delete(k); } };
      observers.push(ob); return ob;
    } }) };
  const view = model();
  const inspector = new sandbox.module.exports.ComponentInspector(ui, 'main', root.key,
    { record: () => effects.push('event'), log() {} },
    { recordLayout: () => effects.push('layout'), recordDraw: () => effects.push('draw') },
    item => { if (item) effects.push('selected:' + item.uniqueId); }, [root.key, other.key]);
  inspector.setActive(true); view.runtime.inspector = () => inspector;
  view.runtime.report = () => {}; view.close = () => { view.opened = false; };
  view.inspect();
  const row = view.tree.nodes.find(r => r.uniqueId === child.id);
  function replace() {
    root.children = []; child.attached = false;
    return frame(child.id, child.key, root, child.type);
  }
  return { inspector, view, root, child, other, roots, row, effects, observers, reads, replace, frame };
}

test('QL-25 captured actions refuse a replaced node and the wrong registered root before any side effect', () => {
  for (const mutation of ['same-id-and-label', 'other-root', 'renamed', 'new-registered-root']) {
    const f = liveTreeFixture(), id = f.row.uniqueId;
    const detail = f.inspector.detail(id, f.row);
    if (mutation === 'same-id-and-label') f.replace();
    if (mutation === 'other-root') { f.root.children = []; f.child.parent = f.other; f.other.children = [f.child]; }
    if (mutation === 'renamed') f.child.key = 'other-label';
    if (mutation === 'new-registered-root') {
      f.root.attached = false; const fresh = f.frame(f.root.id, f.root.key); f.roots.set(f.root.key, fresh);
      f.child.parent = fresh; fresh.children = [f.child];
    }
    for (const act of [() => f.inspector.detail(id, f.row), () => f.inspector.select(id, detail),
      () => f.inspector.watch(id, true, detail)]) assert.throws(act, /COMPONENT_STALE/, mutation);
    assert.deepEqual(f.reads, [f.child], mutation); assert.deepEqual(f.effects, [], mutation);
    assert.equal(f.observers.length, 0);
  }
});
test('QL-25 captured watch does not cross ID reuse, including a queued callback or stale stop', () => {
  const f = liveTreeFixture(), id = f.row.uniqueId;
  const savedApi = sandbox.testDeviceInfo.sdkApiVersion;
  try {
    sandbox.testDeviceInfo.sdkApiVersion = 20;
    f.inspector.watch(id, true, f.row);
    assert.equal(f.observers[0].id, 'same-label');
    const late = f.observers[0].handlers.get('draw');
    f.replace(); late(); assert.deepEqual(f.effects, [], 'removed nodes must not emit a draw');
    const fresh = f.inspector.snapshot().nodes.find(r => r.uniqueId === id);
    assert.equal(fresh.watched, false);
    sandbox.testDeviceInfo.sdkApiVersion = 26;
    f.inspector.watch(id, true, fresh); assert.equal(f.observers.at(-1).id, id);
    assert.throws(() => f.inspector.watch(id, false, f.row), /COMPONENT_STALE/);
    late(); assert.deepEqual(f.effects, [], 'old callback must not remove or update the new subscription');
    f.observers.at(-1).handlers.get('layout')(); assert.deepEqual(f.effects, ['layout']);
    f.inspector.select(id, fresh); assert.deepEqual(f.effects, ['layout', 'selected:25']);
    f.inspector.watch(id, false, fresh); assert.equal(f.observers.at(-1).handlers.size, 0);
  } finally { sandbox.testDeviceInfo.sdkApiVersion = savedApi; }
});
test('QL-25 captured detail refuses stale highlight and watch, keeps the panel and requests a reread', async () => {
  const f = liveTreeFixture(), detail = f.inspector.detail(f.row.uniqueId, f.row);
  f.view.componentDetail = detail; f.replace();
  for (const op of [() => f.view.highlightComponent(detail), () => f.view.toggleComponentWatch(detail, true)]) {
    assert.doesNotThrow(op); await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.view.opened, true); assert.equal(f.view.componentDetail, detail);
    assert.match(f.view.error, /重新读取/); assert.deepEqual(f.effects, []); assert.equal(f.observers.length, 0);
  }
  f.view.inspect(); assert.equal(f.view.componentDetail, undefined, 'an identical-looking replacement is a new instance');
});

const sheetTick = () => new Promise(resolve => setImmediate(resolve));
function nativeDetailFixture() {
  const f = liveTreeFixture(), opened = [], closed = [];
  delete f.view.close;
  f.view.runtime.panelClosed = () => {};
  f.view.ui.openBindSheet = async (content, options) => { opened.push({ content, options }); };
  f.view.ui.closeBindSheet = async content => {
    assert.equal(content, opened.at(-1).content, '关闭必须指向打开时的原生内容实例');
    closed.push(content);
  };
  async function open() {
    f.view.openComponentDetail(f.row, {});
    await sheetTick();
    assert.ok(opened.length, '详情必须实际打开当前窗口的原生 Sheet');
    return opened.at(-1);
  }
  return { ...f, opened, closed, open };
}

test('QL-25/31 高亮实际请求关闭同一 Sheet，直到原生退场才重新校验并选中', async () => {
  for (const scenario of ['live', 'replaced-during-exit', 'panel-closed', 'manual']) {
    const f = nativeDetailFixture(), sheet = await f.open(), detail = f.view.componentDetail;
    assert.equal(detail.instanceId, f.row.instanceId);
    if (scenario === 'manual') {
      sheet.options.onDisappear();
    } else {
      f.view.highlightComponent(detail);
      await sheetTick();
      assert.deepEqual(f.closed, [sheet.content]);
      assert.equal(f.view.opened, true);
      assert.equal(f.view.componentDetail, detail, '保留仍占有触摸事件的原生详情内容，直到退场');
      assert.deepEqual(f.effects, []);
      if (scenario === 'replaced-during-exit') f.replace();
      if (scenario === 'panel-closed') {
        f.view.close();
        f.view.runtime.subscribe = () => () => {};
        f.view.runtime.panelOpened = () => {};
        f.view.open();
      }
      sheet.options.onDisappear();
    }
    await sheetTick();
    assert.equal(f.view.busy, false);
    assert.equal(sheet.content.disposed, true);
    assert.equal(f.view.componentDetail, undefined);
    assert.equal(f.view.opened, scenario !== 'live');
    if (scenario === 'replaced-during-exit') assert.match(f.view.error, /重新读取/);
    sheet.options.onDisappear();
    assert.deepEqual(f.effects, scenario === 'live' ? ['selected:25'] : []);
  }
});

test('QL-31 原生关闭失败可重试；过期的退场回调不会关闭后来打开的详情', async () => {
  const f = nativeDetailFixture(), first = await f.open(), detail = f.view.componentDetail;
  const close = f.view.ui.closeBindSheet;
  f.view.ui.closeBindSheet = async () => { throw Error('native close refused'); };
  f.view.highlightComponent(detail);
  await sheetTick();
  assert.match(f.view.error, /native close refused/);
  assert.equal(f.view.componentDetail, detail);
  assert.equal(first.content.disposed, false);
  assert.deepEqual(f.effects, []);
  f.view.ui.closeBindSheet = close;
  assert.equal(f.view.back(), true);
  await sheetTick();
  assert.deepEqual(f.closed, [first.content]);
  first.options.onDisappear();
  const second = await f.open();
  first.options.onDisappear();
  assert.notEqual(second.content, first.content);
  assert.ok(f.view.componentDetail);
  f.view.highlightComponent(f.view.componentDetail);
  await sheetTick(); second.options.onDisappear();
  assert.deepEqual(f.effects, ['selected:25']);
});

function inspectorFixture() {
  const view = model();
  const nodes = Array.from({ length: 5 }, (_, i) => ({
    uniqueId: i + 1, parentUniqueId: i, depth: i, windowId: 'main', type: i === 4 ? 'Leaf' : 'Branch',
    componentId: 'component-' + i, visible: true, watched: false
  }));
  view.runtime.inspector = () => ({ snapshot: () => ({ nodes: nodes.map(node => ({ ...node })) }) });
  const ids = () => Array.from(view.componentRows(), node => node.uniqueId);
  return { view, nodes, ids };
}
test('QL-24 collapsed ancestors hide all descendants; visible search retains only connected visible paths', () => {
  const { view, nodes, ids } = inspectorFixture();
  view.inspect();
  view.componentExpanded = [1, 2, 3, 4];
  for (const id of [1, 2, 3, 4]) {
    view.toggleComponent(id);
    assert.deepEqual(ids(), [1, 2, 3, 4, 5].slice(0, id));
    view.toggleComponent(id);
  }
  view.componentExpanded = [];
  view.componentQuery = 'LEAF';
  assert.deepEqual(ids(), [1, 2, 3, 4, 5]);
  view.componentOnlyVisible = true;
  for (const index of [4, 2]) {
    nodes[index].visible = false;
    view.inspect();
    assert.deepEqual(ids(), []);
    nodes[index].visible = true;
  }
  view.componentOnlyVisible = false;
  assert.deepEqual(ids(), [1, 2, 3, 4, 5]);
  view.componentQuery = '';
  assert.deepEqual(ids(), [1]);
});
test('QL-25 resampling keeps surviving expansion and detail, but never inherits removed or replaced identities', () => {
  const { view, nodes, ids } = inspectorFixture();
  view.inspect();
  assert.deepEqual(ids(), [1, 2, 3]);
  view.toggleComponent(3);
  view.toggleComponent(4);
  view.componentDetail = { ...nodes[3], attributes: [{ key: 'sample', value: 'held' }] };
  for (let i = 0; i < 3; i++) {
    view.inspect();
    assert.deepEqual(ids(), [1, 2, 3, 4, 5]);
    assert.equal(view.componentDetail.attributes[0].value, 'held');
  }
  const removed = nodes.splice(3);
  view.inspect();
  assert.equal(view.componentDetail, undefined);
  nodes.push(...removed);
  view.inspect();
  assert.deepEqual(ids(), [1, 2, 3, 4]);
  nodes[2].componentId = 'different-node-with-reused-id';
  view.inspect();
  assert.deepEqual(ids(), [1, 2, 3]);
});
test('QL-25 stopped, off-page and unmounted tree timers do not sample', async () => {
  const dir = path.resolve('packages/QualLensDebugKit/debugkit/src/main/ets');
  const source = await fs.readFile(path.join(dir, 'ComponentTreeView.ets'), 'utf8');
  const view = source.slice(source.indexOf('export struct ComponentTreeView'));
  const methods = view.slice(0, view.indexOf('  @Builder')).replace('export struct ', 'export class ')
    .replace(/@(?:ComponentV2|Local|Require|Param)\s*/g, '');
  const result = await build({ stdin: { contents: methods + '\n}', loader: 'ts', resolveDir: dir },
    bundle: true, write: false, loader: { '.ets': 'ts' }, resolveExtensions: ['.ets', '.ts'], format: 'cjs' });
  let tick, reads = 0, id = 0;
  const scope = { module: { exports: {} }, setInterval: fn => { tick = fn; return ++id; }, clearInterval() {} };
  vm.runInNewContext(result.outputFiles[0].text, scope);
  const tree = new scope.module.exports.ComponentTreeView();
  tree.model = { module: 'data', dataTab: 'components', opened: true, inspect() { reads++; } };
  tree.setAuto(true); tick(); tick(); tick();
  tree.setAuto(false); tick();
  assert.equal(reads, 3);
  tree.setAuto(true);
  tree.model.module = 'logs'; tick();
  tree.model.module = 'data'; tree.model.dataTab = 'states'; tick();
  tree.model.dataTab = 'components'; tree.model.opened = false; tick();
  tree.aboutToDisappear(); tree.model.opened = true; tick();
  assert.equal(reads, 3);
});
test('QL-30 mutable HAR lists bind Repeat items by identity and serialize only opened details', async () => {
  const panel = await fs.readFile('packages/QualLensDebugKit/debugkit/src/main/ets/DebugPanel.ets', 'utf8');
  for (const list of ['infoRows', 'timings', 'storageRows', 'webs', 'plugins']) {
    assert.ok(panel.includes('Repeat(this.model.' + list + ')'), list);
  }
  assert.doesNotMatch(panel, /=> JSON\.stringify\((field|timing|row|web|plugin)\)/);
  assert.doesNotMatch(panel, /StructuredValue\(\{ text: JSON\.stringify/);
});
test('QL-30 retained timing keys survive eviction even for identical names and timestamps', () => {
  const monitor = new PerformanceMonitor({}, { record() {} }, () => 123);
  monitor.setActive(true, false);
  const keys = () => Array.from(monitor.timings(), (_, i) => monitor.timingOffset + i);
  for (let i = 0; i < 100; i++) monitor.recordTiming('same', 1, 'a', 'b');
  const before = keys();
  monitor.recordTiming('same', 1, 'a', 'b');
  assert.equal(new Set(before).size, 100);
  assert.deepEqual(keys().slice(0, -1), before.slice(1));
  assert.equal(keys().at(-1), 100);
  assert.deepEqual(Object.keys(monitor.timings()[0]).sort(), ['durationMs', 'end', 'name', 'start', 'timestamp']);
});
test('QL-30 storage and device row keys distinguish duplicates and do not encode hot values', () => {
  const view = model();
  view.rows = [{ key: 'a', type: 'string', value: 'old' }, { key: 'a', type: 'string', value: 'first' },
    { key: 'a:1', type: 'string', value: 'other' }];
  view.info.fields = view.rows.map(r => ({ label: r.key, value: r.value, source: 'same' }));
  const keys = rows => Array.from(rows, r => r.key);
  const stored = keys(view.storageRows);
  const info = keys(view.infoRows);
  assert.equal(new Set(stored).size, 3);
  assert.equal(new Set(info).size, 3);
  view.rows = view.rows.map(r => ({ ...r, value: 'new' }));
  view.info.fields = view.info.fields.map(f => ({ ...f, value: 'new' }));
  assert.deepEqual(keys(view.storageRows), stored);
  assert.deepEqual(keys(view.infoRows), info);
  assert.equal(view.storageRows[0].value.value, 'new');
});

const quantile = (ms, fraction) => Number([...ms].sort((a, b) => a - b)[Math.ceil(ms.length * fraction) - 1].toFixed(3));
test('QL-29 panel open, notification bursts, inactive streams and close (Node model, not UI frames)', async t => {
  const openMs = [];
  const calls = { tree: 0, samples: 0, snapshots: 0, timings: 0, mocks: 0, storage: 0, states: 0, web: 0, plugins: 0 };
  const track = key => () => { calls[key]++; return []; };
  const events = new EventStore('panel-profile');
  let listener, afterClose = 0;
  const frames = [];
  const ui = { runScopedTask: f => f(), postFrameCallback: f => frames.push(f) };
  const flush = () => { for (const frame of frames.splice(0)) frame.onFrame(1); };
  const runtime = {
    configuration: { getCurrentConfig: () => ({ panel: 'overview' }), setPanel: async () => {} },
    subscribe: fn => { listener = fn; return () => { listener = undefined; }; }, panelOpened() {}, panelClosed() {},
    inspector: () => ({ snapshot: track('tree') }), journal: {}, events,
    network: { records: () => [], snapshotRevision: () => 0, listMockRules: track('mocks'), currentCondition: () => 'normal' },
    faults: { list: () => [], snapshotRevision: () => 0 },
    performance: { samples: track('samples'), snapshots: track('snapshots'), timings: track('timings') },
    storage: { list: track('storage') }, states: { list: track('states') }, web: { list: track('web') },
    plugins: { count: 2, list: track('plugins') }, extensions: { list: () => [] }
  };
  let refreshes = 0;
  for (let cycle = 0; cycle < 30; cycle++) {
    const view = new DebugPanelModel(runtime, ui, {}, 'benchmark');
    const refresh = view.refresh.bind(view);
    view.refresh = () => { refreshes++; refresh(); };
    view.designProbe.capture = async () => ({ timestamp: 1 });
    const start = performance.now();
    view.open();
    openMs.push(performance.now() - start);
    listener(); listener(); listener(); flush();
    listener(); view.close();
    const before = refreshes;
    flush();
    afterClose += refreshes - before;
    await Promise.resolve();
  }
  t.diagnostic(JSON.stringify({ method: 'node-model-no-render', cycles: 30, openP50ms: quantile(openMs, 0.5),
    openP95ms: quantile(openMs, 0.95), refreshes, afterClose, calls }));
  assert.deepEqual(Object.values(calls), Object.values(calls).map(() => 0));
  assert.equal(refreshes, 60, 'initial hydration and one refresh for the visible frame per opening');
  assert.equal(afterClose, 0);
  const view = new DebugPanelModel(runtime, ui, {}, 'navigation');
  view.open();
  assert.equal(view.pluginCount, 2, 'home badge reads count without copying descriptors');
  view.navigate('performance');
  assert.ok(calls.samples > 0 && calls.snapshots > 0 && calls.timings > 0);
  assert.equal(calls.tree, 0);
  await new Promise(resolve => setImmediate(resolve));
  view.navigate('data');
  assert.ok(calls.storage > 0 && calls.states > 0);
  await new Promise(resolve => setImmediate(resolve));
  view.navigate('web');
  assert.ok(calls.web > 0);
  await new Promise(resolve => setImmediate(resolve));
  view.navigate('network');
  assert.ok(calls.mocks > 0);
  await new Promise(resolve => setImmediate(resolve));
  view.back();
  assert.equal(view.pluginCount, 2);
  view.dispose();
});

test('QL-30 unchanged tree queries reuse rows at 256/2000 nodes (Node model, not device trace)', t => {
  const results = [];
  for (const count of [256, 2000]) {
    const view = model();
    const nodes = Array.from({ length: count }, (_, i) => {
      const depth = i % 16;
      return { uniqueId: i + 1, parentUniqueId: depth ? i : 0, depth, visible: true,
        componentId: 'item-' + i, type: depth === 15 ? 'Needle' : 'Branch' };
    });
    view.tree = { nodes };
    const ms = [];
    let reused = true;
    for (let i = 0; i < 30; i++) {
      view.componentQuery = i % 2 === 0 ? 'needle' : '';
      const start = performance.now();
      const rows = view.componentRows();
      ms.push(performance.now() - start);
      reused = view.componentRows() === rows && reused;
      assert.equal(rows.length, i % 2 === 0 ? count : count / 16);
    }
    t.diagnostic(JSON.stringify({ method: 'node-model-search-clear', count, calls: ms.length, reused,
      p50ms: quantile(ms, 0.5), p95ms: quantile(ms, 0.95) }));
    results.push(reused);
  }
  assert.deepEqual(results, [true, true], 'unchanged inputs should reuse the last row projection');
});

// Execute the production Canvas methods with a command recorder, without simulating ArkUI layout.
async function chartRecorder() {
  const dir = path.resolve('packages/QualLensDebugKit/debugkit/src/main/ets');
  const source = await fs.readFile(path.join(dir, 'PerformanceChart.ets'), 'utf8');
  const methods = source.slice(0, source.indexOf('\n  build()')).replace('export struct ', 'export class ')
    .replace(/@(?:Monitor\([^\n]*\)|ComponentV2|Local|Require|Param)\s*/g, '');
  const result = await build({ stdin: { contents: methods + '\n}', loader: 'ts', resolveDir: dir },
    loader: { '.ets': 'ts' }, resolveExtensions: ['.ets', '.ts'], bundle: true, write: false,
    format: 'cjs', platform: 'node', target: 'node22' });
  const scope = { module: { exports: {} }, $r: name => name, CanvasRenderingContext2D: class {},
    RenderingContextSettings: class {} };
  vm.runInNewContext(result.outputFiles[0].text, scope);
  const chart = new scope.module.exports.PerformanceChart();
  const areas = [], marks = [], labels = [];
  let line = [], arc;
  chart.context = {
    beginPath() { line = []; arc = undefined; }, moveTo(x, y) { line.push([x, y]); },
    lineTo(x, y) { line.push([x, y]); }, closePath() {}, clearRect() {}, stroke() {},
    arc(x, y) { arc = [x, y]; }, fill() { if (arc) marks.push([this.fillStyle, ...arc]); else areas.push(line); },
    fillText(s, x, y) { labels.push([s, x, y, this.font]); },
    measureText(s) { return { width: s.length * parseFloat(this.font) * 0.65 }; }
  };
  chart.sysColor = resource => resource;
  chart.ready = true;
  return { chart, areas, marks, labels };
}
test('QL-22 QL-23 recorded area paths never bridge gaps, marks and speech use actual valid points', async () => {
  const { chart, areas, marks } = await chartRecorder();
  const view = model();
  view.samples = [0.2, 0.4, -1, 0, 0.1, -1].map((cpuPercent, i) =>
    ({ timestamp: 60000 + 1000 * i, cpuPercent, maxFrameGapMs: i === 2 || i === 4 ? 60 : 0 }));
  Object.assign(chart, { samples: view.samples, series: view.metricWindow, chartWidth: 700 });
  chart.draw();
  assert.equal(areas.length, 2, 'one independent closed fill per contiguous run');
  assert.ok(Math.max(...areas[0].map(p => p[0])) < Math.min(...areas[1].map(p => p[0])));
  assert.equal(marks.filter(([color]) => color === 'sys.color.warning').length, 1);
  assert.match(chart.summary, /峰值 0\.4%/);
  assert.match(chart.summary, /当前未知/);
});
const panelSource = name => fs.readFile('packages/QualLensDebugKit/debugkit/src/main/ets/' + name + '.ets', 'utf8');
test('QL-27 跟随系统读取当前系统语言，不能沿用应用覆盖、空回调或旧快照', t => {
  let system = 'zh-Hans-CN', choice = 'en';
  t.mock.method(sandbox.testI18n.System, 'getSystemLanguage', () => system);
  const runtime = { configuration: { getCurrentConfig: () => ({ panel: 'environment', language: choice }) },
    infoSnapshot: { fields: [{ label: '语言', value: 'en-US' }] } };
  const host = { config: { fontSizeScale: 1, language: 'en-US' } };
  const view = new DebugPanelModel(runtime, {}, host, 'main');
  view.opened = true;
  const read = mode => { choice = mode; view.refresh(); return view.label('日志', 'Logs'); };
  assert.equal(read('en'), 'Logs');
  assert.equal(read('system'), '日志', '不等宿主语言回调，从 en 直接回到中文系统');
  assert.equal(read('zh-CN'), '日志');
  system = 'en-GB';
  assert.equal(read('zh-CN'), '日志', '显式中文优先');
  assert.equal(read('system'), 'Logs', '显式期间系统已变，切回必须读取当前值');
  system = 'zh-Hans-CN';
  view.updatePresentation(1.75);
  assert.equal(view.fontScale, 1.75);
  assert.equal(view.label('日志', 'Logs'), '日志', '跟随期间的环境通知也须刷新');
});
test('QL-27 mounted home shortcuts, accessibility labels and groups reread the current language', async () => {
  const src = await panelSource('DebugPanel'), ts = createRequire(path.resolve('package.json'))('typescript');
  const home = src.slice(src.indexOf('private home()'), src.indexOf('\n  }', src.indexOf('private home()')));
  const view = model(), labels = [], group = [], speak = [];
  function bind(name, args) {
    const builder = src.slice(src.indexOf('private ' + name + '(')).split('\n  }')[0];
    const title = args[name === 'quickEntry' ? 1 : 0];
    const getter = re => {
      const expression = builder.match(re)?.[1]; assert.ok(expression, name);
      return () => vm.runInNewContext(expression, { title });
    };
    (name === 'quickEntry' ? labels : group).push(getter(/\bText\((.*)\)\.fontSize/));
    if (name === 'quickEntry') speak.push(getter(/\.accessibilityText\((.*)\)\s*$/m));
  }
  const host = { text: (zh, en) => view.label(zh, en), quickEntry: (...a) => bind('quickEntry', a),
    moduleGroup: (...a) => bind('moduleGroup', a) };
  view.config.language = 'system'; view.updatePresentation(1);
  for (const m of home.matchAll(/this\.(?:quickEntry|moduleGroup)\(/g)) {
    const source = ts.createSourceFile('call.ts', home.slice(m.index), ts.ScriptTarget.Latest, true);
    const call = source.statements[0].expression; assert.ok(ts.isCallExpression(call));
    vm.runInNewContext('(function(){' + call.getText(source) + '}).call(host)', { host, $r: v => v });
  }
  for (const language of ['zh-CN', 'en', 'zh-CN']) {
    view.config.language = language;
    const english = language === 'en';
    const expected = english ? ['Logs', 'Network', 'Metrics', 'Timeline'] : ['日志', '抓包', '性能', '轨迹'];
    assert.deepEqual(labels.map(read => read()), expected);
    assert.deepEqual(speak.map(read => read()), expected);
    assert.deepEqual(group.map(read => read()), english ? ['Environment and data', 'Tools and resources'] : ['环境与数据', '工具与资料']);
  }
});
test('QL-26 touch and pointer controls use a 48vp baseline and the current display physical scale', async () => {
  const { panelTouchTarget } = sandbox.module.exports;
  assert.equal(panelTouchTarget(0, NaN, 0), 48);
  assert.equal(panelTouchTarget(240, 240, 2), 48);
  const target = panelTouchTarget(300, 320, 1.25);
  assert.equal(target, 71);
  for (const dpi of [300, 320]) assert.ok(target * 1.25 * 25.4 / dpi >= 7);
  const tree = await panelSource('ComponentTreeView');
  const button = tree.slice(tree.indexOf('function treeToolButton('), tree.indexOf('\n}', tree.indexOf('function treeToolButton(')));
  assert.match(button, /Button\(/);
  assert.match(button, /minWidth: model.touchTarget, minHeight: model.touchTarget/);
  assert.match(button, /accessibilitySelected/);
  for (const id of ['fast', 'full', 'auto', 'read', 'visible', 'collapse']) {
    assert.ok(tree.includes("treeToolButton(this.model, '" + id + "'"), id);
  }
  assert.match(tree, /Flex\(\{ wrap: FlexWrap.Wrap/);
});
test('QL-27 tabs and structured values keep bilingual counts, including on language change', async () => {
  const { panelTabLabel, JsonOutline, jsonNodePreview } = sandbox.module.exports;
  assert.equal(panelTabLabel('Logs', 23, true), 'Logs, 23 items');
  assert.equal(panelTabLabel('Log', 1, true), 'Log, 1 item');
  assert.equal(panelTabLabel('日志', 23, false), '日志，23 条');
  assert.equal(panelTabLabel('Logs', 0, true), 'Logs');
  const root = JsonOutline.parse('[{"key":"literal 项"}]').root;
  assert.equal(jsonNodePreview(root, false), '[…] 1 项');
  assert.equal(jsonNodePreview(root, true), '[…] 1 item');
  assert.equal(jsonNodePreview(root.children[0].children[0], true), '"literal 项"');
  const tabs = await panelSource('PanelTabs');
  assert.match(tabs, /ScrollDirection.Horizontal/);
  assert.doesNotMatch(tabs, /fontSize\(9\)|TextOverflow.Ellipsis/);
  for (const name of ['DebugPanel', 'ExtensionPanel', 'ComponentTreeView']) {
    const source = await panelSource(name);
    for (const call of source.matchAll(/(?:StructuredValue|PanelTabs)\(\{([^}]+)/g)) assert.match(call[1], /english:/);
  }
});
test('QL-27 recorded axis labels scale at 100/175%, narrow charts omit colliding times; missing summary is localized', async () => {
  const { chart, labels } = await chartRecorder();
  const view = model();
  view.chartMetric = 'pss';
  view.samples = [{ timestamp: 180000, pssBytes: 34567890 }, { timestamp: 181000, pssBytes: -1 }];
  Object.assign(chart, { metric: 'pss', english: true, series: view.metricWindow });
  for (const width of [200, 359, 840]) for (const scale of [1, 1.75]) {
    labels.length = 0;
    chart.chartWidth = width; chart.fontScale = scale; chart.draw();
    assert.match(chart.summary, /Current unknown.*Last valid.*Average.*Peak/);
    assert.ok(labels.length > 0 && labels.every(l => parseFloat(l[3]) >= 12 * scale));
    const times = labels.filter(([s]) => s.includes(':'));
    assert.ok(times.length >= 1);
    if (times.length === 2) assert.ok(times[0][1] + 16 * 12 * scale * 0.65 <= times[1][1], 'time labels overlap');
  }
  view.samples = [];
  chart.series = view.metricWindow;
  chart.draw();
  assert.equal(chart.summary, 'Waiting for samples');
});
test('QL-31 highlight tint follows semantic outline without dimming the border or intercepting touches', async () => {
  const overlay = await panelSource('DebugOverlay');
  const highlight = overlay.slice(overlay.indexOf('if (this.state.visible && this.state.selected'),
    overlay.indexOf('// Mount on first open'));
  assert.doesNotMatch(highlight, /#[0-9a-f]{6,8}/i);
  assert.match(highlight, /backgroundColor\(\$r\('sys.color.background_emphasize'\)\)\.opacity\(/);
  assert.match(highlight, /border\(\{ width: 2, color: \$r\('sys.color.background_emphasize'\)/);
  assert.match(highlight, /hitTestBehavior\(HitTestMode.None\)/);
  assert.doesNotMatch(await panelSource('ComponentTreeView'), /\.width\('100%'\)\.width\('100%'\)/);
});
test('QL-32 home adapts continuously to available width; caps four actions and keeps one scroll host', async () => {
  const { panelHomeLayout } = sandbox.module.exports;
  for (const [width, scale, groups, shortcuts] of [[359, 1, 1, 4], [359, 1.75, 1, 2], [600, 1, 1, 4],
    [839, 1, 1, 4], [840, 1, 2, 4], [1440, 1, 2, 4], [1440, 1.75, 2, 4]]) {
    const layout = panelHomeLayout(width, scale);
    assert.equal(layout.groups, groups);
    assert.equal(layout.shortcuts, shortcuts);
    assert.ok(layout.shortcutWidth <= width - 24);
    assert.ok(layout.shortcutWidth / shortcuts <= 150 * scale, 'wide shortcuts are capped');
  }
  const panel = await panelSource('DebugPanel');
  const home = panel.slice(panel.indexOf('private home()'), panel.indexOf('private overview()'));
  assert.equal(home.match(/Scroll\(this.model.scroller\('home'\)\)/g)?.length, 1);
  assert.match(home, /\.align\(Alignment\.TopStart\)\.scrollBar\(BarState\.Auto\)\.id\('quallens\.home'\)/);
  assert.match(home, /GridRow\(\{ columns: this.homeLayout.groups/);
  assert.match(home, /GridRow\(\{ columns: this.homeLayout.shortcuts/);
  assert.match(home, /width\(this.homeLayout.shortcutWidth\)/);
});
test('英文网络提示保留错误原因，且不把内部网络状态显示为用户标签', async () => {
  const view = model();
  const errors = [];
  let condition;
  view.runtime.report = error => { errors.push(error.message); };
  view.runtime.network = {
    setCondition: value => { condition = value; },
    importMockRules: () => { throw new Error('MOCK_RULE_FILE_FORMAT'); },
    listMockRules: () => [],
    importHar: () => { throw new Error('HAR_FORMAT'); }
  };
  view.files.readTextFile = async () => '{}';
  view.files.readHar = async () => '{}';
  for (const [language, selected, mockError, harError] of [
    ['en', 'Network condition: Offline', 'The mock rules file is not valid.', 'The HAR file is not valid.'],
    ['zh', '网络条件：断网', '模拟规则文件格式错误。', 'HAR 文件格式错误。']
  ]) {
    view.config.language = language;
    view.setNetworkCondition('offline');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(condition, 'offline');
    assert.equal(view.networkCondition, 'offline');
    assert.equal(view.message, selected);
    view.run(() => view.importMockRules());
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(view.error, mockError);
    view.run(() => view.importHar());
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(view.error, harError);
  }
  assert.deepEqual(errors, ['MOCK_RULE_FILE_FORMAT', 'HAR_FORMAT', 'MOCK_RULE_FILE_FORMAT', 'HAR_FORMAT']);
});

test('读屏开启时错误只走主动播报，播报失败仍显示 Toast', async () => {
  const view = model();
  const events = [], toasts = [];
  view.config.language = 'en';
  view.runtime.identity = { bundle: 'com.example.demo' };
  view.ui.getPromptAction = () => ({ showToast: options => toasts.push(options.message) });
  const accessibility = sandbox.testAccessibility;
  const original = { ...accessibility };
  try {
    accessibility.isScreenReaderOpenSync = () => true;
    accessibility.sendAccessibilityEvent = async event => { events.push(event); };
    view.notifyError('Invalid mock rule');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(view.error, 'Invalid mock rule');
    assert.equal(toasts.length, 0);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'announceForAccessibilityNotInterrupt');
    assert.equal(events[0].bundleName, 'com.example.demo');
    assert.equal(events[0].textAnnouncedForAccessibility, 'Action failed: Invalid mock rule');
    accessibility.sendAccessibilityEvent = async () => { throw new Error('unavailable'); };
    view.notifyError('Request rejected');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(toasts, ['Action failed: Request rejected']);
  } finally { Object.assign(accessibility, original); }
});

test('QL-29 four active pages reuse unchanged evidence and refresh their own streams when input changes', () => {
  let time = 1000, networkRevision = 0, faultRevision = 0;
  let condition = 'normal';
  const runtimeEvents = new EventStore('refresh', () => time, 1000, 1048576, 1000);
  runtimeEvents.log('info', 'demo', 'keep');
  const calls = { logs: 0, timeline: 0, network: 0, faults: 0 };
  const logs = runtimeEvents.logs.bind(runtimeEvents);
  const timeline = runtimeEvents.timeline.bind(runtimeEvents);
  runtimeEvents.logs = filter => { calls.logs++; return logs(filter); };
  runtimeEvents.timeline = () => { calls.timeline++; return timeline(); };
  const rows = [], faults = [], empty = () => [];
  const runtime = {
    configuration: { getCurrentConfig: () => ({ panel: 'overview' }) }, journal: {}, events: runtimeEvents,
    network: { records: filter => {
      calls.network++; return rows.filter(row => !filter?.query || row.id.includes(filter.query));
    }, snapshotRevision: () => networkRevision, listMockRules: empty, currentCondition: () => condition },
    faults: { list: () => { calls.faults++; return [...faults]; }, snapshotRevision: () => faultRevision },
    performance: { samples: empty, snapshots: empty, timings: empty },
    storage: { list: empty }, states: { list: empty }, web: { list: empty }, plugins: { list: empty },
    extensions: { list: empty }
  };
  const panels = Array.from({ length: 4 }, (_, idx) => {
    const value = new DebugPanelModel(runtime, {}, {}, String(idx));
    value.opened = true;
    value.module = ['logs', 'logs', 'network', 'timeline'][idx];
    return value;
  });
  const tick = () => panels.forEach(panel => panel.refresh());
  for (let index = 0; index < 150; index++) tick();
  assert.deepEqual(calls, { logs: 2, timeline: 1, network: 1, faults: 1 });
  condition = 'slow'; tick();
  assert.equal(panels[2].networkCondition, 'slow');
  assert.deepEqual(calls, { logs: 2, timeline: 1, network: 1, faults: 1 });
  rows.push({ id: 'new' }); networkRevision++;
  tick();
  assert.deepEqual(calls, { logs: 2, timeline: 1, network: 2, faults: 1 });
  assert.equal(panels[2].requests[0].id, 'new');
  faults.push({ id: 'older', timestamp: 2 }, { id: 'newer', timestamp: 3 }); faultRevision++;
  tick();
  assert.equal(calls.faults, 2);
  assert.equal(panels[3].crashes[0].id, 'newer');
  panels[2].networkQuery = 'missing'; panels[2].refreshNetwork();
  assert.equal(panels[2].requests.length, 0, 'filters must apply even when the underlying revision is unchanged');
  assert.ok(panels[3].events.length > 0);
  panels[0].paused = true;
  time = 2300;
  tick();
  assert.equal(panels[0].logs.length, 1);
  assert.equal(panels[1].logs.length, 0, 'expiry must invalidate the live view without new capture');
  assert.equal(panels[3].events.length, 0, 'pausing logs must not freeze the timeline');
  panels[0].paused = false; tick();
  assert.equal(panels[0].logs.length, 0);
});

test('扩展详情按自身路由读取，切换后回到旧路径仍使用正确描述', () => {
  const model = new DebugPanelModel({ configuration: { getCurrentConfig: () => ({ panel: 'overview' }) } }, {}, {}, 'fixture');
  model.extensionList = [{ id: 'summary', title: 'Summary' }, { id: 'retry', title: 'Retry' }];
  model.module = 'ext:retry';
  assert.equal(model.extensionDescriptorOrEmpty('summary').title, 'Summary');
  assert.equal(model.extensionDescriptorOrEmpty('retry').title, 'Retry');
  assert.equal(model.extensionDescriptorOrEmpty('removed').id, '');
});
test('QL-29 30 design reopen cycles detach listeners and discard queued updates from older openings', async () => {
  const value = model();
  value.opened = false;
  const subscriptions = new Set();
  const queue = [];
  const frames = [];
  const captures = [];
  let refreshes = 0, openings = 0;
  value.runtime.subscribe = listener => {
    subscriptions.add(listener);
    return () => subscriptions.delete(listener);
  };
  value.runtime.panelOpened = () => { ++openings; };
  value.runtime.panelClosed = () => { --openings; };
  value.ui.runScopedTask = callback => queue.push(callback);
  value.ui.postFrameCallback = frame => frames.push(frame);
  value.module = 'design';
  value.refresh = () => { ++refreshes; };
  value.designProbe.capture = () => new Promise(resolve => captures.push(resolve));

  for (let cycle = 0; cycle < 30; cycle++) {
    value.open();
    assert.equal(subscriptions.size, 1);
    assert.equal(captures.length, cycle, 'design tree is not read synchronously at open');
    for (const frame of frames.splice(0)) frame.onFrame(1);
    for (const listener of subscriptions) listener();
    value.close();
    assert.equal(subscriptions.size, 0);
    assert.equal(openings, 0);
  }
  value.open();
  for (const refresh of queue) refresh();
  for (const frame of frames.splice(0)) frame.onFrame(1);
  assert.equal(refreshes, 31, 'callbacks queued by closed panels must never refresh the current panel');
  assert.equal(captures.length, 31, 'each reopened panel can capture current design evidence');
  for (const finish of captures.slice(0, 30)) finish({ timestamp: 1 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(value.design.timestamp, 0);
  assert.equal(value.designLoading, true);
  captures[30]({ timestamp: 31 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(value.design.timestamp, 31);
  assert.equal(value.designLoading, false);
  value.dispose();
  assert.equal(subscriptions.size, 0);
  assert.equal(openings, 0);
});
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
test('closing or replacing a Web target cannot publish its pending storage and snapshot', async () => {
  const value = model();
  let completeStorage, completeSnapshot;
  let released = 0;
  value.runtime.web = {
    storage: () => new Promise(resolve => { completeStorage = resolve; }),
    snapshot: () => new Promise(resolve => { completeSnapshot = resolve; })
  };
  value.confirm = async () => true;
  value.run = job => { value.pending = job(); };
  value.webId = 'first';
  value.loadWebStorage('local');
  const oldStorage = value.pending;
  value.closeWeb();
  value.webId = 'second';
  completeStorage([{ key: 'old-page', value: '[redacted]' }]);
  await oldStorage;
  assert.equal(value.webStorage.length, 0);
  value.snapshotWeb();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof completeSnapshot, 'function', 'confirmed capture must be in flight before leaving');
  const oldSnapshot = value.pending;
  value.closeWeb();
  completeSnapshot({ release: async () => { released++; } });
  await oldSnapshot;
  assert.equal(value.webSnapshot, undefined);
  assert.equal(released, 1);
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

function evidenceModel() {
  const value = model();
  let now = 200000;
  const events = new EventStore('current', () => now);
  const records = [];
  value.runtime.events = events;
  value.runtime.network = { records: () => records.slice(), request: () => assert.fail('must not send'),
    replay: () => assert.fail('must not replay') };
  function addRequest(id, trace, source = 'network', recordEvent = true) {
    // A request property must never be the source of truth for matching.
    const record = { id, source, request: { traceId: 'different-from-event', url: 'https://example.test/items' } };
    records.push(record);
    if (recordEvent) events.record('network', 'GET https://example.test/items → 200', trace, id);
    return record;
  }
  return { value, events, records, addRequest, advance: ms => { now += ms; } };
}

test('request to logs uses exact current event evidence and restores source and filters on Back', () => {
  const { value, events, addRequest } = evidenceModel();
  value.module = 'network'; value.paths.pushPath({ name: 'quallens.network' });
  value.networkQuery = 'original query'; value.logLevel = 'error'; value.logPage = 3; value.paused = true;
  value.selectedRequest = addRequest('request-1', 'Trace-1');
  events.log('info', 'demo', 'first', 'Trace-1');
  events.log('warn', 'demo', 'second', 'Trace-1');
  events.log('info', 'demo', 'case is significant', 'trace-1');
  events.log('info', 'demo', 'text mentions Trace-1', 'unrelated');
  const before = JSON.stringify(events.stats());
  value.openRelatedLogs?.();
  assert.deepEqual(Array.from(value.related?.events ?? [], e => e.text), ['second', 'first']);
  assert.equal(value.paths.paths.at(-1).name, 'quallens.related');
  value.selectRelated(value.related.events[0].id);
  assert.equal(value.relatedEvent()?.text, 'second');
  assert.equal(value.back(), true);
  assert.equal(value.relatedEvent(), undefined);
  assert.equal(value.back(), true);
  assert.equal(value.paths.paths.at(-1).name, 'quallens.network');
  assert.equal(value.selectedRequest.id, 'request-1');
  assert.equal(value.networkQuery, 'original query');
  assert.equal(value.logLevel, 'error');
  assert.equal(value.logPage, 3);
  assert.equal(value.paused, true);
  assert.equal(JSON.stringify(events.stats()), before, 'opening associations must not mutate the collection window');
});

test('log to requests excludes HAR, missing relatedId and evicted request records', () => {
  const { value, events, records, addRequest } = evidenceModel();
  value.module = 'logs'; value.paths.pushPath({ name: 'quallens.logs' });
  value.logQuery = 'original'; value.logPage = 2; value.domain = 'other.test';
  addRequest('evicted-request', 'flow'); records.shift();
  addRequest('kept-request', 'flow');
  addRequest('har-import', 'flow', 'har');
  addRequest('network-without-event', 'flow', 'network', false);
  events.record('network', 'summary with no request reference', 'flow');
  events.log('info', 'demo', 'origin', 'flow');
  value.detail = events.logs()[0];
  value.openRelatedRequests?.();
  assert.deepEqual(Array.from(value.related?.requests ?? [], r => r.id), ['kept-request']);
  value.selectRelated('kept-request');
  assert.equal(value.relatedRequest()?.id, 'kept-request');
  records.splice(records.findIndex(r => r.id === 'kept-request'), 1);
  value.selectRelated('kept-request');
  assert.equal(value.relatedRequest(), undefined);
  assert.equal(value.related.status, 'expired');
  value.back(); value.back();
  assert.equal(value.detail.text, 'origin');
  assert.equal(value.logQuery, 'original');
  assert.equal(value.logPage, 2);
  assert.equal(value.domain, 'other.test');
});

test('association declines missing, masked and potentially clipped TraceIDs and never uses old logs', () => {
  const { value, events, addRequest, advance } = evidenceModel();
  value.module = 'network';
  for (const [requestTrace, logTrace, status] of [
    ['', '', 'no-trace'],
    ['fixture-a@example.test', 'fixture-b@example.test', 'no-trace'],
    ['token=sample-a', 'token=sample-b', 'no-trace'],
    ['x'.repeat(128) + 'a', 'x'.repeat(128) + 'b', 'no-trace'],
    ['x'.repeat(127), 'x'.repeat(127), 'ready'],
    ['case-sensitive', 'CASE-SENSITIVE', 'no-match']
  ]) {
    value.selectedRequest = addRequest('request-' + events.timeline().length, requestTrace);
    events.log('info', 'demo', 'candidate', logTrace);
    value.openRelatedLogs?.();
    assert.equal(value.related?.status, status);
    assert.equal(value.related.events.length, status === 'ready' ? 1 : 0);
    value.back();
  }
  value.selectedRequest = addRequest('import', 'any', 'har', false);
  value.openRelatedLogs();
  assert.equal(value.related.status, 'har');
  value.back();
  value.selectedRequest = addRequest('expired', 'age');
  events.log('info', 'demo', 'old', 'age');
  const oldLog = events.logs().at(-1);
  advance(60001);
  value.openRelatedLogs();
  assert.equal(value.related.status, 'expired');
  value.back();
  value.module = 'logs'; value.detail = oldLog;
  const newSessionEvents = new EventStore('other-session');
  newSessionEvents.record('network', 'new summary', 'age', 'expired');
  value.runtime.events = newSessionEvents;
  value.openRelatedRequests();
  assert.equal(value.related.status, 'expired');
});

test('related pagination preserves both the results page and the original log detail', () => {
  const { value, events, addRequest } = evidenceModel();
  value.module = 'logs'; value.logPage = 2;
  for (let i = 0; i < 101; i++) addRequest('req-' + i, 'flow');
  events.log('info', 'demo', 'origin', 'flow');
  value.detail = events.logs()[0];
  value.openRelatedRequests();
  assert.equal(value.relatedRequestRows().length, 100);
  assert.equal(value.relatedRequestRowCount(), 100);
  value.showRelatedPage(1);
  assert.deepEqual(Array.from(value.relatedRequestRows(), request => request.id), ['req-0']);
  assert.equal(value.relatedRequestRowCount(), 1);
  value.selectRelated('req-0');
  value.back();
  assert.equal(value.relatedPage, 1);
  value.back();
  assert.equal(value.logPage, 2);
  assert.equal(value.detail.text, 'origin');
});

test('crash view uses exact current or previous journal identity, with occurrence bounds and honest flush time', async () => {
  const files = new Map();
  const storage = { read: async name => files.get(name) ?? '', write: async (name, text) => files.set(name, text) };
  const identity = { session: 'previous', bundle: 'example.test', build: 'build-one', module: 'entry', startedAt: 50000 };
  let now = 70000;
  const previousEvents = new EventStore(identity.session, () => now, 1000, 1048576, 300000);
  const prior = new SessionJournal(storage, previousEvents, identity, () => now);
  await prior.initialize();
  previousEvents.mark('before the 120-second bound');
  now = 80000; previousEvents.mark('first included at the bound');
  now = 160000; previousEvents.record('network', 'saved network summary', 'trace-saved', 'request-1');
  now = 200000; previousEvents.mark('not provably before crash');
  now = 200001; previousEvents.mark('after occurrence');
  now = 201000; await prior.flush();
  now = 201500; previousEvents.mark('unflushed tail');
  const currentEvents = new EventStore('current', () => now);
  now = 203000;
  const current = new SessionJournal(storage, currentEvents,
    { ...identity, session: 'current', startedAt: now }, () => now);
  await current.initialize();
  const { value } = evidenceModel();
  value.runtime.journal = current;
  value.runtime.network.records = () => assert.fail('crash must not look up current request data');
  value.module = 'timeline'; value.timelineTab = 'crash'; value.timelineQuery = 'previous search'; value.timelinePage = 4;
  value.crashDetail = { id: 'previous-crash', timestamp: 200000, session: 'previous', bundle: 'example.test', build: 'build-one' };
  value.openCrashTrail?.();
  assert.deepEqual(Array.from(value.related?.events ?? [], e => e.text), ['first included at the bound', 'saved network summary']);
  assert.equal(value.related.windowMs, 300000);
  assert.equal(value.related.flushedAt, 201000);
  assert.equal(value.related.firstTimestamp, 80000);
  assert.equal(value.related.lastTimestamp, 160000);
  value.selectRelated(value.related.events[1].id);
  assert.equal(value.relatedEvent()?.text, 'saved network summary');
  value.back(); value.back();
  assert.equal(value.crashDetail.id, 'previous-crash');
  assert.equal(value.timelineTab, 'crash');
  assert.equal(value.timelineQuery, 'previous search');
  assert.equal(value.timelinePage, 4);
  const saved = value.crashDetail;
  for (const invalid of [
    { build: 'other-build' }, { bundle: 'other.bundle' }, { session: 'rotated-out' }, { session: '' },
    { timestamp: 49999 }, { timestamp: 204000 }
  ]) {
    value.crashDetail = { ...saved, ...invalid };
    value.openCrashTrail();
    assert.equal(value.related.status, 'no-session');
    assert.equal(value.related.events.length, 0);
    value.back();
  }
  value.crashDetail = { ...saved, timestamp: 201800 };
  value.openCrashTrail();
  assert.ok(!value.related.events.some(e => e.text === 'unflushed tail'), 'previous session only has its saved fragment');
  value.back();
  now = 204000; currentEvents.mark('current in-memory event');
  now = 205000;
  value.crashDetail = { ...saved, timestamp: now, session: 'current' };
  value.openCrashTrail();
  assert.deepEqual(Array.from(value.related.events, e => e.text), ['current in-memory event']);
  assert.equal(value.related.flushedAt, 203000, 'snapshot capture time must not masquerade as disk flush');
  assert.equal(value.related.windowMs, 60000);
  value.back();
  value.crashDetail = { ...value.crashDetail, timestamp: 203001 };
  value.openCrashTrail();
  assert.equal(value.related.status, 'no-events');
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
test('overlapping slow requests consume the same rule at most once', async () => {
  const snapshot = { version: 1, environment: 'test', values: [{ key: 'mock.enabled', value: true }] };
  const value = new Network({ get: () => true, freeze: () => snapshot, getCurrentConfig: () => snapshot },
    { record() {}, log() {} });
  value.setCollecting(true);
  value.setCondition('slow');
  value.registerAdapter({ id: 'fixture', allowedOrigins: ['https://example.test'], cancel() {},
    async send() { return { status: 200, headers: [], body: 'adapter' }; } });
  value.upsertMockRule({ id: 'fixture', name: 'Once', enabled: true, priority: 0, match: {},
    response: { status: 200, headers: [], body: 'mock' }, fallbackErrors: [], source: 'panel', maxHits: 1, hits: 0 });
  const request = { adapterId: 'fixture', interfaceId: 'fixture', method: 'GET', url: 'https://example.test/x',
    headers: [], body: '', traceId: 'fixture' };
  try {
    const results = await Promise.all([value.request(request), value.request(request)]);
    assert.deepEqual(results.map(item => item.response.body).sort(), ['adapter', 'mock']);
  } finally { value.dispose(); }
});
test('Mock storage failure reaches the panel caller and a retry writes current rules', async () => {
  const snapshots = [];
  let fail = true;
  const value = new Network({ get: () => true }, { record() {}, log() {} }, () => 1, {
    async write(name, text) {
      assert.equal(name, 'mocks.json');
      if (fail) { throw new Error('DISK_FULL'); }
      snapshots.push(JSON.parse(text));
    }
  });
  value.upsertMockRule({
    id: 'test-rule', name: 'Test rule', enabled: true, priority: 0, match: {},
    response: { status: 200, headers: [], body: '' }, fallbackErrors: [], source: 'panel'
  });
  try {
    await assert.rejects(async () => value.flushMockRules(), /DISK_FULL/);
    fail = false;
    assert.equal(await value.flushMockRules(), true);
    assert.equal(snapshots[0].rules[0].id, 'test-rule');
    assert.equal(await network().flushMockRules(), false);
  } finally {
    value.dispose();
  }
});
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
  const exported = JSON.parse(value.exportHar()).log;
  assert.equal(exported.creator.version, kitPackageVersion);
  assert.equal(exported.entries.find(r => r.request.url.endsWith('/unknown')).time, -1);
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
test('HAR import skips invalid body types and still imports later valid entries', () => {
  const value = network();
  const entry = (name, requestBody, responseBody) => ({
    request: { method: 'POST', url: 'https://api.test/' + name, postData: { text: requestBody } },
    response: { status: 200, content: { text: responseBody } }
  });
  try {
    const count = value.importHar(har([
      entry('bad-request', 42, 'valid'),
      entry('first', 'request-one', 'response-one'),
      entry('bad-response', 'valid', { unexpected: 'object' }),
      entry('bad-array', [], 'valid'),
      entry('bad-boolean', 'valid', true),
      entry('second', 'request-two', 'response-two')
    ]));
    assert.equal(count, 2);
    const records = value.records();
    assert.deepEqual(Array.from(records, record => record.request.url).sort(), ['https://api.test/first', 'https://api.test/second']);
    assert.equal(records.find(record => record.request.url.endsWith('/second')).response.body, 'response-two');
  } finally { value.dispose(); }
});
test('HAR import keeps absent or null optional bodies empty without inventing content', () => {
  const value = network();
  try {
    assert.equal(value.importHar(har([
      { request: { method: 'GET', url: 'https://api.test/absent' }, response: { status: 200 } },
      { request: { method: 'GET', url: 'https://api.test/null', postData: { text: null } },
        response: { status: 200, content: { text: null } } }
    ])), 2);
    assert.ok(value.records().every(record => record.request.body === '' && record.response.body === ''));
  } finally { value.dispose(); }
});
test('HAR import rejects a null root as HAR_FORMAT instead of a property-access exception', () => {
  const value = network();
  try { assert.throws(() => value.importHar('null'), /HAR_FORMAT/); }
  finally { value.dispose(); }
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


test('Debug Kit capability matrix gates new APIs and shows missing values as —', () => {
  const api20 = capabilityMatrix(20, {});
  const byId = id => api20.find(row => row.id === id);
  assert.equal(byId('leak-watcher').status, 'unverified');
  assert.equal(byId('hidbg-trace').status, 'unverified');
  assert.equal(capabilityMatrix(26, { cpu: true }).find(row => row.id === 'hidbg-cpu').status, 'available');
  assert.equal(byId('faultlog-extension').value, '—');
  assert.match(byId('faultlog-extension').note, /API 21/);
  const api19 = capabilityMatrix(19, {});
  assert.equal(api19.find(row => row.id === 'leak-watcher').value, '—');
  assert.equal(canUseLeakWatcher(19), false);
  assert.equal(canUseLeakWatcher(20), true);
  assert.equal(normalizeApiLevel('bad'), 0);
  const denied = capabilityMatrix(26, { memory: false });
  assert.equal(denied.find(row => row.id === 'hidbg-memory').value, '—');
  assert.match(denied.find(row => row.id === 'hidbg-memory').note, /未接入/);
  assert.equal(capabilityMatrix(0, {}).every(row => row.value === '—' && row.status === 'unavailable'), true);
});

test('复制失败反馈区分策略、忙碌与服务不可用，并避免暴露待复制内容', () => {
  const feedback = sandbox.module.exports.clipboardFailureMessage;
  for (const [code, message, reason] of [[27787278, '', /禁止/], [27787277, '', /忙/],
    [201, 'sample', /权限/], [0, 'permission denied', /权限/], [0, 'service unavailable', /服务不可用/]]) {
    assert.match(feedback(code, message, false), reason);
  }
  assert.doesNotMatch(feedback(0, 'sample private payload', true), /sample|payload/);
});

test('Debug Kit resource event recorder stays bounded and keeps verifiable event identity', () => {
  const recorder = new ResourceEventRecorder(2);
  const site = { file: 'entry/src/main/ets/pages/Index.ets', line: 42, column: 3 };
  const at = Date.parse('2026-12-18T00:00:00.000Z');
  const first = recorder.record('allocate', 'alloc-1', 'resource-1', 'image', site, at);
  const second = recorder.record('release', 'alloc-1', 'resource-1', 'image', site, at + 1000);
  const third = recorder.record('observe', 'alloc-2', 'resource-2', 'fd', site, at + 2000);
  assert.equal(first.sequence, 1);
  assert.equal(first.at, '2026-12-18T00:00:00.000Z');
  assert.equal(second.sequence, 2);
  assert.equal(third, undefined, '超出上限后拒绝新事件而不是静默覆盖');
  assert.equal(recorder.record('release', 'alloc-1', 'resource-1', 'image', { ...site, line: 0 }), undefined);
  assert.equal(recorder.record('release', 'alloc-1', 'resource-1', 'image', { ...site, file: '../outside.ets' }), undefined);
  const snapshot = recorder.snapshot('a'.repeat(64));
  assert.equal(snapshot.schema, 'quallens.resource-events/1');
  assert.equal(snapshot.events.length, 2);
  assert.equal(snapshot.dropped, 1);
  assert.equal(snapshot.events[0].sequence < snapshot.events[1].sequence, true);
  const summary = recorder.summary();
  assert.equal(summary.allocated, 1);
  assert.equal(summary.released, 1);
  assert.equal(summary.activeAllocations, 0);
  assert.match(summary.boundary, /不能单独证明泄漏/);
});
