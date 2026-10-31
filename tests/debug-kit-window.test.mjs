import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';

// Node executes the lifecycle logic, while the official compiler/device validates lazy loading.
const arktsLogic = {
  name: 'arkts-logic-syntax',
  setup(api) {
    api.onLoad({ filter: /\.ets$/ }, async args => ({
      contents: (await fs.readFile(args.path, 'utf8')).replace(/^import lazy /gm, 'import '),
      loader: 'ts'
    }));
  }
};

test('Demo启用采集不自动打开面板，存储只准备一次，销毁等待在途建库', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-demo-test-'));
  const transport = { preferences: 0, databases: 0, closed: 0, defer: undefined };
  globalThis.__demoStorage = transport;
  let session;
  try {
    const target = path.join(temp, 'demo.cjs');
    const stubs = {
      '@kit.AbilityKit': 'export const ConfigurationConstant={ColorMode:{COLOR_MODE_NOT_SET:0}}',
      '@kit.ArkUI': 'export class FrameCallback {}',
      '@kit.BasicServicesKit': 'export const systemDateTime={TimeType:{STARTUP:0},getUptime(){return 1}}',
      '@kit.ArkTS': 'export const process={}',
      '@kit.CoreFileKit': 'export const fileIo={async access(){return true}}',
      '@kit.ArkData': 'export const preferences={async getPreferences(){globalThis.__demoStorage.preferences++;return {async has(){return true}}}};' +
        'export const relationalStore={SecurityLevel:{S1:1},async getRdbStore(){const s=globalThis.__demoStorage;s.databases++;' +
        'if(s.defer)await s.defer();return {async executeSql(){},async close(){s.closed++}}}};',
      '../DemoState': '',
      './DemoState': 'export const DemoLaunch={wallTime:1,uptime:1}'
    };
    await build({
      entryPoints: ['packages/OHMateDebugKit/entry/src/main/ets/DemoSession.ets'], outfile: target,
      bundle: true, platform: 'node', format: 'cjs', loader: { '.ets': 'ts' },
      resolveExtensions: ['.ets', '.ts', '.js'],
      plugins: [arktsLogic, { name: 'demo-system-transport', setup(api) {
        api.onResolve({ filter: /.*/ }, args => Object.hasOwn(stubs, args.path) ?
          { path: args.path, namespace: 'demo-sdk' } : undefined);
        api.onLoad({ filter: /.*/, namespace: 'demo-sdk' }, args => ({ contents: stubs[args.path], loader: 'js' }));
      } }]
    });
    const { DemoSession } = createRequire(import.meta.url)(target);
    let enabled = false, listener, opened = 0;
    const resources = new Map(), state = { enabled: false, counter: 0 };
    const runtime = {
      configuration: { getCurrentConfig: () => ({ enabled, environment: 'local', theme: 'system', language: 'system' }),
        onReset() {}, subscribe(fn) { listener = fn; return () => {}; } },
      network: { registerAdapter() {}, registerMock() {}, selectScenario() {} },
      states: { register() {} }, plugins: { async register() {} },
      storage: { register(resource) { assert.ok(!resources.has(resource.id)); resources.set(resource.id, resource); } },
      async setEnabled(value) { enabled = value; listener({ enabled, environment: 'local' }); },
      async dispose() {}
    };
    const kit = {
      createDebugKit: async () => runtime, createHttpNetworkAdapter() {},
      createPreferencesResource: id => ({ id }),
      createDatabaseTableResource: (_db, config) => ({ id: config.id }),
      createMappedStorageResource: id => ({ id }), createCacheDirectoryResource: id => ({ id }),
      attachDebugOverlay: async () => ({ open() { opened++; }, dispose() {} })
    };
    const ui = { postFrameCallback() {}, runScopedTask(fn) { fn(); } };
    const context = { cacheDir: '/test', getApplicationContext: () => ({ setColorMode() {}, setLanguage() {} }) };
    session = new DemoSession(state, ui, context);
    await session.start(kit);
    assert.equal(transport.databases, 0);
    assert.equal(transport.preferences, 0);
    await session.enable();
    assert.equal(transport.databases, 1);
    assert.equal(transport.preferences, 1);
    assert.deepEqual([...resources.keys()].sort(), ['demo.cache', 'demo.notes', 'demo.prefs', 'demo.v2']);
    assert.equal(opened, 0, '启用只启动采集，面板由已有打开按钮显式创建');
    assert.equal(state.testingReady, true);
    session.open();
    assert.equal(opened, 1, '显式打开仍使用原Overlay入口');
    await session.enable();
    assert.equal(state.enabled, false);
    assert.equal(state.testingReady, true, '停采保留已创建的测试控件');
    assert.equal(opened, 1);
    await session.enable();
    assert.equal(state.enabled, true);
    assert.equal(opened, 1, '再次启用不自动重开面板');
    await session.enable(); await session.enable();
    assert.equal(transport.databases, 1, '重复开关不重建演示数据');
    await session.dispose();
    assert.equal(transport.closed, 1);
    resources.clear();
    session = new DemoSession(state, ui, context);
    await session.start(kit);
    assert.equal(transport.databases, 2, '持久化启用时启动完成前准备存储示例');
    assert.equal(opened, 1, '持久化启用也不自动打开面板');
    assert.deepEqual([...resources.keys()].sort(), ['demo.cache', 'demo.notes', 'demo.prefs', 'demo.v2']);
    await session.dispose();
    resources.clear(); enabled = false; state.enabled = false;
    session = new DemoSession(state, ui, context);
    await session.start(kit);
    let complete, entered;
    const entering = new Promise(resolve => { entered = resolve; });
    transport.defer = () => new Promise(resolve => { complete = resolve; entered(); });
    const enabling = session.enable();
    await entering;
    const closing = session.dispose(), before = opened;
    complete();
    await Promise.all([enabling, closing]);
    assert.equal(transport.closed, 3, '在途建库结束后释放连接');
    assert.equal(opened, before, '销毁后不打开面板或启用采集');
    assert.equal(enabled, false, '销毁后的在途准备不能重新启用运行时');
  } finally {
    await session?.dispose();
    delete globalThis.__demoStorage;
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test('停采初始化不读取设备信息，首次启用及持久化启用均取得信息', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-init-test-'));
  const transport = {
    stored: '', captures: 0,
    async capture() { this.captures++; return { timestamp: 123, fields: [{ label: '设备', value: 'test' }], missing: [] }; }
  };
  globalThis.__runtimeInfoTransport = transport;
  const stubs = {
    '@kit.AbilityKit': 'export class ApplicationStateChangeCallback {}; export const bundleManager = {' +
      'BundleFlag:{GET_BUNDLE_INFO_WITH_APPLICATION:1},async getBundleInfoForSelf(){return {name:"io.ohmate.test",appInfo:{debug:true}}}};',
    '@kit.ArkTS': 'export const util={generateRandomUUID(){return "runtime-test"}};',
    '../../../BuildProfile': 'export const DEBUG=true, OHMATE_DEBUG_KIT=true;',
    './PlatformStorage': 'export class PreferencesPersistence {' +
      'async load(){return globalThis.__runtimeInfoTransport.stored} async save(value){globalThis.__runtimeInfoTransport.stored=value}}' +
      'export class SandboxFiles { data=new Map(); async initialize(){} async read(name){return this.data.get(name)||""}' +
      'async write(name,value){this.data.set(name,value)}}',
    './PlatformDiagnostics': 'export class SystemPerformanceAdapter {};' +
      'export class SystemFaultCollector {async start(){} async stop(){}};',
    './RuntimeInfo': 'export class RuntimeInfoSnapshot {timestamp=0;fields=[];missing=["设备与应用信息尚未采集"]}' +
      'export class RuntimeInfo {async capture(){return globalThis.__runtimeInfoTransport.capture()}}',
    './WebDebug': 'export class WebDebug {async setActive(){} async dispose(){}};',
    './IssueExport': 'export class IssueExport {};',
    './ConsoleHook': 'export function attachConsole(){return ()=>{}};',
    './ComponentInspector': 'export class ComponentInspector {};',
    './WindowProbe': 'export class WindowProbe {};'
  };
  let runtime;
  try {
    const target = path.join(temp, 'runtime.cjs');
    await build({
      entryPoints: ['packages/OHMateDebugKit/debugkit/src/main/ets/DebugRuntime.ets'],
      outfile: target, bundle: true, platform: 'node', format: 'cjs',
      loader: { '.ets': 'ts' }, resolveExtensions: ['.ets', '.ts', '.js'],
      plugins: [arktsLogic, { name: 'runtime-system-transport', setup(api) {
        api.onResolve({ filter: /.*/ }, args => Object.hasOwn(stubs, args.path) ?
          { path: args.path, namespace: 'runtime-sdk' } : undefined);
        api.onLoad({ filter: /.*/, namespace: 'runtime-sdk' }, args => ({ contents: stubs[args.path], loader: 'js' }));
      } }]
    });
    const { DebugRuntime } = createRequire(import.meta.url)(target);
    const app = { filesDir: '/test', on() {}, off() {} };
    const context = { filesDir: '/test', getApplicationContext: () => app };
    const options = { scope: 'entry', buildMode: 'debug', buildId: 'test', allowed: true,
      startedAt: 1, defaultEnvironment: 'local', environments: [{ id: 'local', label: 'Local', values: [] }], flags: [] };
    runtime = await DebugRuntime.create(context, options);
    assert.equal(transport.captures, 0, '持久化停采时不能查询设备与应用信息');
    assert.equal(runtime.infoSnapshot.timestamp, 0);
    assert.ok(runtime.infoSnapshot.missing.length > 0);
    await runtime.setEnabled(true);
    assert.equal(transport.captures, 1);
    assert.equal(runtime.infoSnapshot.fields[0].value, 'test');
    await runtime.setEnabled(true);
    await runtime.setForeground(false);
    await runtime.setForeground(true);
    assert.equal(transport.captures, 1, '恢复前台保留首次快照，显式刷新才重新查询');
    await runtime.refreshInfo();
    assert.equal(transport.captures, 2);
    await runtime.dispose();
    runtime = await DebugRuntime.create(context, options);
    assert.equal(transport.captures, 3, '持久化启用时首次启动即读取信息');
    await runtime.setEnabled(false);
    await runtime.dispose();
    runtime = await DebugRuntime.create(context, options);
    assert.equal(transport.captures, 3, '持久化停采后重启再次延迟');
    let complete;
    transport.capture = () => new Promise(resolve => { complete = resolve; });
    const pending = runtime.refreshInfo();
    await runtime.dispose();
    complete({ timestamp: 456, fields: [{ label: '设备', value: 'late' }], missing: [] });
    await pending;
    assert.equal(runtime.infoSnapshot.timestamp, 0, '销毁后不发布迟到的设备快照');
    await assert.rejects(runtime.refreshInfo(), /RUNTIME_DISPOSED/);
  } finally {
    await runtime?.dispose();
    delete globalThis.__runtimeInfoTransport;
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test('窗口观察器恢复业务NavBar身份，忽略面板返回并成对撤销监听', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-window-test-'));
  try {
    // Only replace the platform event transport. Execute the production observer and cleanup code.
    const target = path.join(temp, 'window.cjs');
    await build({
      entryPoints: ['packages/OHMateDebugKit/debugkit/src/main/ets/WindowProbe.ets'],
      outfile: target, bundle: true, platform: 'node', format: 'cjs',
      loader: { '.ets': 'ts' }, resolveExtensions: ['.ets', '.ts', '.js'],
      plugins: [arktsLogic, {
        name: 'arkui-event-transport',
        setup(api) {
          api.onResolve({ filter: /^@kit\.ArkUI$/ }, () => ({ path: 'arkui', namespace: 'sdk' }));
          api.onLoad({ filter: /.*/, namespace: 'sdk' }, () => ({
            contents: 'export class FrameCallback {};\nexport const uiObserver = {' +
              ' NavDestinationState: { ON_SHOWN: 0 }, RouterPageState: { ON_PAGE_SHOW: 1 } };',
            loader: 'js'
          }));
        }
      }]
    });
    const { WindowProbe } = createRequire(import.meta.url)(target);
    const callbacks = new Map(), pages = [], events = [];
    const observer = {
      on(name, callback) { assert.ok(!callbacks.has(name)); callbacks.set(name, callback); },
      off(name, callback) { assert.equal(callbacks.get(name), callback); callbacks.delete(name); }
    };
    const probe = new WindowProbe({ getUIObserver: () => observer }, 'main',
      { record: (...args) => events.push(args), log: (...args) => assert.fail(args.join(' ')) },
      {}, page => pages.push(page));
    probe.start(false);
    callbacks.get('navDestinationUpdate')({ navigationId: 'business', name: 'PrivateDemo', state: 0 });
    assert.deepEqual(pages, ['PrivateDemo']);
    const switched = callbacks.get('navDestinationSwitch');
    assert.equal(typeof switched, 'function');
    switched({ from: { navigationId: 'business', name: 'PrivateDemo' }, to: 'navBar' });
    assert.equal(pages.at(-1), 'navBar:business');
    const count = pages.length;
    switched({ from: { navigationId: 'ohmate.navigation', name: 'ohmate.network' }, to: 'navBar' });
    switched({ from: 'navBar', to: { navigationId: 'business', name: 'PrivateDemo' } });
    assert.equal(pages.length, count, '面板导航和已由ON_SHOWN处理的业务目标不重复改变身份');
    probe.stop();
    assert.equal(callbacks.size, 0);
    switched({ from: { navigationId: 'business', name: 'PrivateDemo' }, to: 'navBar' });
    assert.equal(pages.length, count, '停止后迟到回调不能恢复入口');
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test('系统NativeCrash的frames结构保留源码位置且不误报堆栈缺失', { timeout: 15000 }, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-fault-test-'));
  try {
    const target = path.join(temp, 'fault.cjs');
    await build({
      entryPoints: ['packages/OHMateDebugKit/debugkit/src/main/ets/PlatformDiagnostics.ets'],
      outfile: target, bundle: true, platform: 'node', format: 'cjs',
      loader: { '.ets': 'ts' }, resolveExtensions: ['.ets', '.ts', '.js'],
      plugins: [arktsLogic, { name: 'system-fault-transport', setup(api) {
        api.onResolve({ filter: /^@kit\.|^\.\/ProcessProbe$/ }, args => ({ path: args.path, namespace: 'sdk' }));
        api.onLoad({ filter: /.*/, namespace: 'sdk' }, args => ({
          contents: args.path === '@kit.PerformanceAnalysisKit' ?
            'export const hidebug = {}; export const hiAppEvent = {' +
            'domain:{OS:"OS"},event:{APP_CRASH:"APP_CRASH"}, async setEventParam(){},' +
            'addWatcher(w){ globalThis.__faultWatcher = w; },removeWatcher(w){}};' :
            'export const taskpool = {}; export const fileIo = {}; export const statfs = {}; export const sampleProcess = () => {};',
          loader: 'js'
        }));
      } }]
    });
    const { SystemFaultCollector } = createRequire(import.meta.url)(target);
    const identity = { bundle: 'io.ohmate.test', session: 'test', build: 'fixture', module: 'entry', startedAt: 1 };
    let records, persisted;
    const journal = { matchCrash: () => identity, previous: () => undefined, lastFlushedAt: 12 };
    const storage = {
      read: async () => '',
      write: async (_name, value) => { records = JSON.parse(value); persisted(); }
    };
    const collector = new SystemFaultCollector(journal, storage, { log() {}, record() {} }, identity);
    await collector.start();
    const watcher = globalThis.__faultWatcher;
    async function receive(time, exception) {
      const written = new Promise(resolve => { persisted = resolve; });
      watcher.onReceive('OS', [{ name: 'APP_CRASH', appEventInfos: [{ params: {
        time, bundle_name: identity.bundle, crash_type: 'NativeCrash',
        ohmateSession: identity.session, ohmateBuild: identity.build, exception
      } }] }]);
      await written;
      return records.at(-1);
    }
    // Shape and field names observed in the actual API26 APP_CRASH payload.
    const frames = [
      { file: '/system/lib/ld-musl-aarch64.so.1', symbol: 'abort', pc: '000000000016ee40', offset: 20 },
      { file: 'entry/src/main/ets/DemoSession.ets', symbol: 'anonymous', line: 219, column: 42, packageName: 'entry' }
    ];
    const native = await receive(13, { frames });
    assert.ok(!native.missing.includes('结构化堆栈缺失'));
    assert.deepEqual(JSON.parse(native.stack).frames, frames);
    assert.equal(native.session, identity.session);
    assert.equal(native.lastFlushedAt, 12);
    for (const exception of [{}, { stack: ' ' }, { frames: [] }, { frames: [{}] }, { frames: [null] }]) {
      assert.ok((await receive(14 + records.length, exception)).missing.includes('结构化堆栈缺失'));
    }
    const text = await receive(30, { stack: 'at test (entry/src/main/ets/DemoSession.ets:219:42)' });
    assert.ok(!text.missing.includes('结构化堆栈缺失'), '原JS堆栈字符串仍可识别');
    await collector.stop();
  } finally {
    delete globalThis.__faultWatcher;
    await fs.rm(temp, { recursive: true, force: true });
  }
});
