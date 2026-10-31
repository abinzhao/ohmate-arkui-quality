import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import vm from 'node:vm';

// Execute the actual platform-independent ArkTS sources, without copied test implementations.
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-runtime-test-'));
const root = path.resolve('packages/OHMateDebugKit/debugkit/src/main/ets');
await build({ stdin: { contents: ['RuntimeTypes', 'Configuration', 'EventStore', 'Network', 'Registries',
  'SessionJournal', 'Performance', 'IssueArchive', 'RuntimeLifecycle', 'PanelLogic', 'EnvironmentInfo']
  .map(name => `export * from ${JSON.stringify(`${root}/${name}.ets`)};`).join('\n'), resolveDir: root },
  outfile: path.join(dir, 'runtime.cjs'), bundle: true, platform: 'node', format: 'cjs',
  loader: { '.ets': 'ts' }, resolveExtensions: ['.ets', '.ts', '.js'] });
const runtime = createRequire(import.meta.url)(path.join(dir, 'runtime.cjs'));
const { Configuration, EventStore, Network, StorageRegistry, StateRegistry, PluginRegistry, redact } = runtime;

test('环境变量只读取显式允许列表，拒绝敏感名称、私密路径与超限值', () => {
  const reads = [];
  const reader = name => {
    reads.push(name);
    if (name === 'LANG') return 'zh_CN.UTF-8';
    if (name === 'MODE') return 'token=fixture-secret';
    if (name === 'CONFIG') return '/private/app/data';
    if (name === 'LONG') return 'x'.repeat(1025);
    if (name === 'FAIL') throw Error('provider secret');
    return undefined;
  };
  assert.deepEqual(runtime.collectRuntimeEnvironment([], reader).entries, []);
  assert.equal(reads.length, 0);
  for (const keys of [['TOKEN'], ['HOME'], ['DB_PASSWORD'], ['LANG', 'LANG'], ['invalid-key'], Array(17).fill('LANG')]) {
    assert.throws(() => runtime.collectRuntimeEnvironment(keys, reader), /ENVIRONMENT_ALLOWLIST/);
  }
  assert.equal(reads.length, 0, '必须先验证完整列表再调用系统API');
  const result = runtime.collectRuntimeEnvironment(['LANG', 'MODE', 'CONFIG', 'LONG', 'FAIL', 'MISSING'], reader);
  assert.deepEqual(result.entries, [{ key: 'LANG', value: 'zh_CN.UTF-8' }, { key: 'MODE', value: 'token=[redacted]' }]);
  assert.equal(result.missing.length, 4);
  assert.ok(!JSON.stringify(result).includes('fixture-secret'));
  assert.ok(!JSON.stringify(result).includes('/private/app'));
  assert.ok(!JSON.stringify(result).includes('provider secret'));
});

test('拖动与窗口缩小、键盘弹出后入口仍在安全区；吸附最近边缘', () => {
  const bounds = { width: 400, height: 800, left: 8, right: 8, top: 30, bottom: 300 };
  assert.deepEqual(runtime.constrainEntry(900, 1000, bounds, false), { x: 344, y: 452 });
  assert.deepEqual(runtime.constrainEntry(30, -30, bounds, true), { x: 12, y: 34 });
  assert.deepEqual(runtime.constrainEntry(260, 200, bounds, true), { x: 344, y: 200 });
});
test('Overlay按实际挂载区域换算窗口避让，不重复扣状态栏或越过导航条', () => {
  const windowBounds = { width: 400, height: 800, left: 0, right: 0, top: 40, bottom: 28 };
  const local = runtime.localSafeBounds(windowBounds, 0, 40, 400, 732);
  assert.equal(local.height, 732); assert.equal(local.top, 0); assert.equal(local.bottom, 0);
  const keyboard = runtime.localSafeBounds({ ...windowBounds, bottom: 300 }, 0, 40, 400, 732);
  assert.equal(keyboard.bottom, 272);
  const immersive = runtime.localSafeBounds(windowBounds, 0, 0, 400, 800);
  assert.equal(immersive.top, 40); assert.equal(immersive.bottom, 28);
});
test('重放编辑拒绝脱敏占位、重复头和控制字符；时间轴搜索保持来源数据只读', () => {
  assert.deepEqual(runtime.parseRequestHeaders('Accept: application/json\nX-Test: one'),
    [{ key: 'Accept', value: 'application/json' }, { key: 'X-Test', value: 'one' }]);
  for (const text of ['Cookie: [redacted]', 'X: first\nx: second', 'X: a\rb', 'Missing colon']) {
    assert.throws(() => runtime.parseRequestHeaders(text));
  }
  const events = [{ id: 'one', text: 'opened', traceId: 't-2', kind: 'page', module: 'shop', page: 'Detail' }];
  assert.equal(runtime.filterTimeline(events, 'T-2', 'page').length, 1);
  assert.equal(runtime.filterTimeline(events, 'T-2', 'log').length, 0);
  assert.equal(events.length, 1);
});
test('面板备份落盘失败不修改资源；调整容量立即裁剪且拒绝非数值预算', async () => {
  const events = new EventStore('panel'), storage = new StorageRegistry(events), changes = [];
  storage.register({ id: 'prefs', kind: 'preferences', label: 'test', scope: 'entry', writable: true,
    async read() { return []; }, async backup() { return '{"value":1}'; },
    async mutate() { changes.push('mutate'); }, async dispose() {} });
  const plan = await storage.prepare('prefs', 'clear', '', '', true);
  await assert.rejects(storage.execute(plan.id, true, async () => { throw new Error('disk full'); }), /disk full/);
  assert.deepEqual(changes, []);
  const next = await storage.prepare('prefs', 'clear', '', '', true);
  await storage.execute(next.id, true, async () => { changes.push('persist'); });
  assert.deepEqual(changes, ['persist', 'mutate']);
  for (let i = 0; i < 50; i++) events.log('info', 'test', String(i));
  events.configure(16, 4096);
  assert.ok(events.stats().count <= 16 && events.stats().bytes <= 4096);
  assert.throws(() => events.configure(NaN, 4096), /BUDGET/);
});

test('总生命周期串行开关，启动失败反向释放，后台/关闭后没有残留采集', async () => {
  const calls = [], events = new EventStore('lifecycle');
  const lifecycle = new runtime.RuntimeLifecycle(true, events);
  for (const id of ['journal', 'console', 'performance']) {
    lifecycle.register({ id, async start() {
      calls.push(`start:${id}`);
      if (id === 'performance') throw new Error('sensor unavailable');
    }, async stop() { calls.push(`stop:${id}`); }, async dispose() { calls.push(`dispose:${id}`); } });
  }
  await assert.rejects(lifecycle.setRunning(true), /sensor unavailable/);
  assert.deepEqual(calls, ['start:journal', 'start:console', 'start:performance',
    'stop:performance', 'stop:console', 'stop:journal']);
  assert.equal(lifecycle.status, 'stopped');
  await lifecycle.dispose();
  assert.equal(calls.filter(s => s.startsWith('dispose:')).length, 3);
  await assert.rejects(lifecycle.setRunning(true), /DISPOSED/);

  const release = new runtime.RuntimeLifecycle(false, events);
  release.register({ id: 'no-side-effects', async start() { assert.fail(); },
    async stop() { assert.fail(); }, async dispose() { assert.fail(); } });
  await release.setRunning(true); await release.dispose();
  assert.equal(release.status, 'disposed');
});

test('快速前后台切换按最终请求收敛，释放异常继续清理其它资源且禁止再次启动', async () => {
  const lifecycle = new runtime.RuntimeLifecycle(true, new EventStore('life')), calls = [];
  lifecycle.register({ id: 'one', async start() { calls.push('start'); },
    async stop() { calls.push('stop'); }, async dispose() {} });
  await Promise.all([lifecycle.setRunning(true), lifecycle.setRunning(false), lifecycle.setRunning(true)]);
  assert.deepEqual(calls, ['start', 'stop', 'start']);
  assert.equal(lifecycle.status, 'running');
  await lifecycle.dispose(); assert.equal(calls.at(-1), 'stop');
  const failed = new runtime.RuntimeLifecycle(true, new EventStore('life')), cleaned = [];
  for (const id of ['a', 'b']) failed.register({ id, async start() {}, async stop() {
    cleaned.push(id); if (id === 'b') throw new Error('cleanup failed');
  }, async dispose() {} });
  await failed.setRunning(true);
  await assert.rejects(failed.setRunning(false), /cleanup failed/);
  assert.deepEqual(cleaned, ['b', 'a']);
  await assert.rejects(failed.setRunning(true), /INCONSISTENT/);
  await failed.dispose();
});

test('console部分安装失败原子恢复且允许再次安装，不覆盖宿主后续包装', async () => {
  const source = (await fs.readFile(path.join(root, 'ConsoleHook.js'), 'utf8')).replace('export function', 'function');
  const original = () => {}, fake = { log: original, info: original, error: original, debug: original };
  Object.defineProperty(fake, 'warn', { value: original, writable: false, configurable: true });
  const context = vm.createContext({ console: fake });
  vm.runInContext(`'use strict'; ${source}; this.attach = attachConsole;`, context);
  assert.throws(() => context.attach(() => {}));
  assert.equal(fake.log, original); assert.equal(fake.info, original);
  Object.defineProperty(fake, 'warn', { value: original, writable: true, configurable: true });
  const detach = context.attach(() => {});
  const hostWrapper = () => {};
  fake.log = hostWrapper;
  detach();
  assert.equal(fake.log, hostWrapper); assert.equal(fake.info, original);
});

class Store {
  value = ''; writes = 0; fail = 0;
  async load() { return this.value; }
  async save(value) {
    this.writes++;
    this.value = value; // Simulate failure after an in-memory/partial durable write.
    if (this.fail-- > 0) throw new Error('disk full');
  }
}
async function config(store = new Store(), allowed = true) {
  const c = new Configuration('dev', store, allowed);
  c.registerEnvironment({ id: 'dev', label: '开发', values: [{ key: 'apiBaseUrl', value: 'https://dev.example.test' }] });
  c.registerEnvironment({ id: 'test', label: '测试', values: [{ key: 'apiBaseUrl', value: 'https://test.example.test' }] });
  c.registerFlag({ key: 'mock.enabled', label: 'Mock', defaultValue: false, effect: 'hot' });
  c.registerFlag({ key: 'mock.fallback', label: '失败回退', defaultValue: false, effect: 'hot' });
  c.registerFlag({ key: 'startup.flag', label: '下次启动', defaultValue: false, effect: 'next-launch' });
  await c.initialize();
  return c;
}

test('配置版本只在持久化和全部资源提交成功后发布，外部不能修改快照', async () => {
  const c = await config(), seen = [];
  c.onReset({ id: 'client', async prepare(previous, next) {
    assert.equal(previous.environment, 'dev'); assert.equal(next.environment, 'test');
  }, async commit() { assert.equal(c.getCurrentConfig().environment, 'dev'); }, async rollback() {} });
  const unsubscribe = c.subscribe(s => { s.environment = 'corrupted'; });
  c.subscribe(s => seen.push(s.environment));
  const before = c.getCurrentConfig(); before.values[0].value = 'corrupted';
  assert.equal(c.get('apiBaseUrl'), 'https://dev.example.test');
  await c.switchEnvironment('test');
  assert.equal(c.getCurrentConfig().environment, 'test');
  assert.deepEqual(seen, ['test']);
  unsubscribe();
});

test('部分持久化失败补偿；补偿失败阻止后续读取用于请求的配置', async () => {
  const store = new Store(), c = await config(store);
  const initial = store.value;
  store.fail = 1;
  await assert.rejects(c.switchEnvironment('test'), /disk full/);
  assert.equal(c.getCurrentConfig().environment, 'dev'); assert.equal(store.value, initial);
  store.fail = 2;
  await assert.rejects(c.switchEnvironment('test'), /CONFIG_INCONSISTENT/);
  assert.throws(() => c.freeze(), /CONFIG_INCONSISTENT/);
  await assert.rejects(c.switchEnvironment('dev'), /CONFIG_INCONSISTENT/);
});

test('资源提交失败逆序补偿所有已准备资源，订阅异常隔离，切换串行', async () => {
  const c = await config(), phases = [];
  for (const id of ['a', 'b']) c.onReset({ id, async prepare() { phases.push(`prepare-${id}`); },
    async commit() { phases.push(`commit-${id}`); if (id === 'b') throw new Error('reset failed'); },
    async rollback() { phases.push(`rollback-${id}`); } });
  await assert.rejects(c.switchEnvironment('test'), /reset failed/);
  assert.deepEqual(phases, ['prepare-a', 'prepare-b', 'commit-a', 'commit-b', 'rollback-b', 'rollback-a']);
  assert.equal(c.getCurrentConfig().environment, 'dev');
  const d = await config(), versions = [];
  d.subscribe(() => { throw new Error('subscriber failed'); });
  d.subscribe(s => versions.push(s.version));
  await Promise.all([d.switchEnvironment('test'), d.switchEnvironment('dev')]);
  assert.deepEqual(versions, [1, 2]); assert.equal(d.getCurrentConfig().environment, 'dev');
});

test('类型、注册表和启动恢复校验；延迟开关不提前生效；release无持久化副作用', async () => {
  const store = new Store(), c = await config(store);
  await assert.rejects(c.setFlag('missing', true), /UNKNOWN_FLAG/);
  await assert.rejects(c.setFlag('mock.enabled', 'yes'), /FLAG_TYPE/);
  await c.setFlag('startup.flag', true);
  assert.equal(c.get('startup.flag'), false);
  const restored = await config(store);
  assert.equal(restored.get('startup.flag'), true);
  store.value = '{"schemaVersion":200,"environment":"prod","enabled":true}';
  const fallback = await config(store);
  assert.equal(fallback.getCurrentConfig().environment, 'dev');
  assert.ok(fallback.notices.length);
  const disabledStore = new Store(), disabled = await config(disabledStore, false);
  await disabled.setEnabled(true); await disabled.switchEnvironment('test');
  assert.equal(disabledStore.writes, 0); assert.equal(disabled.getCurrentConfig().enabled, false);
});

test('事件流按条数、字节与时间窗限量，脱敏先于存储，暂停阅读不暂停采集', () => {
  let now = 1000;
  const events = new EventStore('session', () => now, 3, 1200, 60000);
  events.log('info', 'api', 'Authorization: Bearer SECRET_VALUE password=PRIVATE', 't1');
  assert.doesNotMatch(JSON.stringify(events.logs()), /SECRET_VALUE|PRIVATE/);
  events.log('warn', 'ui', 'second', 't2');
  events.log('error', 'api', 'third', 't1');
  events.log('debug', 'api', 'fourth', 't1');
  assert.equal(events.logs().length, 3);
  assert.equal(events.logs({ level: 'error', module: 'api', traceId: 't1', query: 'third' }).length, 1);
  assert.ok(events.stats().overwritten > 0);
  now += 61000; events.mark('later');
  assert.equal(events.timeline().length, 1);
  assert.equal(events.logs().length, 0);
  events.log('error', 'api', 'x'.repeat(10000));
  assert.ok(events.stats().truncated + events.stats().dropped > 0);
  assert.ok(events.stats().bytes <= 1200);
});

test('网络在真实边界采集并冻结配置；在途旧结果标记stale，不进入新配置缓存', async () => {
  const c = await config(), events = new EventStore('s');
  const n = new Network(c, events);
  let finish;
  n.registerAdapter({ id: 'api', allowedOrigins: ['https://dev.example.test'],
    send: () => new Promise(resolve => { finish = resolve; }), cancel() {} });
  const request = { adapterId: 'api', interfaceId: 'list', url: 'https://dev.example.test/items?token=SECRET',
    method: 'GET', headers: [{ key: 'Authorization', value: 'Bearer SECRET' }], body: '', traceId: 't1' };
  const response = n.request(request);
  await c.switchEnvironment('test');
  finish({ status: 200, headers: [], body: '{"ok":true}' });
  const result = await response;
  assert.equal(result.stale, true); assert.equal(result.configVersion, 0);
  assert.doesNotMatch(JSON.stringify(n.records()), /SECRET/);
  assert.equal(n.records({ query: 'items', status: 200 }).length, 1);
  await assert.rejects(n.request({ ...request, url: 'https://other.test' }), /ORIGIN/);
  assert.equal(JSON.parse(n.exportHar()).log.entries.length, 1);
});

test('Mock与失败回退保留真实故障，业务/鉴权错误不能被回退掩盖', async () => {
  const c = await config(), n = new Network(c, new EventStore('s'));
  let calls = 0, failCode = 'NETWORK_OFFLINE';
  n.registerAdapter({ id: 'api', allowedOrigins: ['https://dev.example.test'], async send() {
    calls++; throw new Error(failCode);
  }, cancel() {} });
  n.registerMock({ interfaceId: 'list', scenario: 'empty', response: { status: 200, headers: [], body: '[]' },
    fallbackErrors: ['NETWORK_OFFLINE'] });
  n.selectScenario('list', 'empty');
  const req = { adapterId: 'api', interfaceId: 'list', url: 'https://dev.example.test/items',
    method: 'GET', headers: [], body: '', traceId: 't' };
  await c.setFlag('mock.enabled', true);
  assert.equal((await n.request(req)).source, 'mock'); assert.equal(calls, 0);
  await c.setFlag('mock.enabled', false); await c.setFlag('mock.fallback', true);
  const fallback = await n.request(req);
  assert.equal(fallback.source, 'fallback'); assert.match(fallback.originalError, /NETWORK_OFFLINE/);
  failCode = 'AUTH_DENIED';
  await assert.rejects(n.request(req), /AUTH_DENIED/);
  assert.equal(n.records().at(-1).source, 'network');
});

test('HAR 1.2 导出请求头和响应头使用标准name/value，保留脱敏和真实MIME', async () => {
  const c = await config(), n = new Network(c, new EventStore('har-format'));
  n.registerAdapter({ id: 'api', allowedOrigins: ['https://dev.example.test'],
    async send() { return { status: 200, headers: [
      { key: 'Content-Type', value: 'application/json; charset=utf-8' },
      { key: 'Set-Cookie', value: 'session=FAKE_COOKIE' }
    ], body: '{"message":"中文"}' }; }, cancel() {} });
  await n.request({ adapterId: 'api', interfaceId: 'list', url: 'https://dev.example.test/items',
    method: 'GET', headers: [{ key: 'Accept', value: 'application/json' },
      { key: 'Authorization', value: 'Bearer FAKE_CREDENTIAL' }], body: '', traceId: 'har-fixture' });
  const exported = n.exportHar(), entry = JSON.parse(exported).log.entries[0];
  assert.deepEqual(entry.request.headers, [{ name: 'Accept', value: 'application/json' },
    { name: 'Authorization', value: '[redacted]' }]);
  assert.deepEqual(entry.response.headers, [{ name: 'Content-Type', value: 'application/json; charset=utf-8' },
    { name: 'Set-Cookie', value: '[redacted]' }]);
  assert.equal(entry.response.content.mimeType, 'application/json; charset=utf-8');
  assert.doesNotMatch(exported, /FAKE_COOKIE|FAKE_CREDENTIAL/);
});

test('重放必须显式确认，关联原请求，脱敏凭证不能静默重用；注销取消在途工作', async () => {
  const c = await config(), n = new Network(c, new EventStore('s'));
  let cancelled = 0;
  const unregister = n.registerAdapter({ id: 'api', allowedOrigins: ['https://dev.example.test'],
    async send() { return { status: 200, headers: [], body: 'ok' }; }, cancel() { cancelled++; } });
  const req = { adapterId: 'api', interfaceId: 'list', url: 'https://dev.example.test/items',
    method: 'GET', headers: [], body: '', traceId: 't' };
  const original = await n.request(req);
  await assert.rejects(n.replay(original.id, req, false), /CONFIRMATION/);
  const replay = await n.replay(original.id, req, true);
  assert.equal(replay.parentId, original.id);
  unregister(); assert.equal(cancelled, 1);
  await assert.rejects(n.request(req), /ADAPTER/);
});

test('存储读取分页与清理必须注册授权，备份失败不清理，计划不允许过期或重复执行', async () => {
  const r = new StorageRegistry(new EventStore('s'));
  let cleared = 0, failBackup = true;
  r.register({ id: 'prefs', kind: 'preferences', label: 'Demo preferences', scope: 'entry/demo',
    writable: true, async read(query) { return [{ key: 'theme', value: query.filter || 'light', type: 'string' }]; },
    async backup() { if (failBackup) throw new Error('backup failed'); return '{"theme":"light"}'; },
    async mutate() { cleared++; }, async dispose() {} });
  const plan = await r.prepare('prefs', 'clear', '', '', true);
  await assert.rejects(r.execute(plan.id, false), /CONFIRMATION/);
  await assert.rejects(r.execute(plan.id, true), /backup failed/); assert.equal(cleared, 0);
  failBackup = false;
  const next = await r.prepare('prefs', 'delete', 'theme', '', true);
  assert.equal((await r.execute(next.id, true)).backup, '{"theme":"light"}'); assert.equal(cleared, 1);
  await assert.rejects(r.execute(next.id, true), /PLAN/);
  await assert.rejects(r.prepare('unregistered', 'clear', '', '', false), /RESOURCE/);
  await assert.rejects(r.read('prefs', { offset: -1, limit: 50, filter: '' }), /QUERY/);
});

test('状态更新数与布局/绘制数独立，快照不可改写，未注册状态保持未知', () => {
  const s = new StateRegistry(new EventStore('s'));
  const unregister = s.register({ id: 'counter', componentId: 'counter-view', model: 'V2', label: '计数',
    value: '0', affectedComponents: ['count-label'] });
  s.update('counter', '1'); s.update('counter', '1');
  s.recordLayout('counter-view'); s.recordDraw('counter-view');
  const snapshot = s.list()[0];
  assert.equal(snapshot.updates, 1); assert.equal(snapshot.draws, 1); assert.equal(snapshot.layouts, 1);
  snapshot.affectedComponents.push('corrupted');
  assert.equal(s.list()[0].affectedComponents.length, 1);
  unregister(); assert.equal(s.list().length, 0);
  assert.throws(() => s.update('unknown', '2'), /STATE/);
});

test('插件权限、重复ID与版本校验；异常模块可重试，卸载执行释放', async () => {
  const c = await config(), events = new EventStore('s'), p = new PluginRegistry(c, events);
  let disposed = 0, context, failures = 1;
  const plugin = { id: 'demo', version: 1, label: 'Demo', order: 1, permissions: ['config'],
    async initialize(ctx) { context = ctx; if (failures-- > 0) throw new Error('plugin failed'); },
    async open() {}, async close() {}, async dispose() { disposed++; },
    async content() { return 'healthy'; } };
  await p.register(plugin);
  assert.equal(p.list()[0].status, 'failed');
  assert.throws(() => context.config(), /DISPOSED/);
  await assert.rejects(p.register(plugin), /DUPLICATE/);
  await assert.rejects(p.register({ ...plugin, id: 'v2', version: 2 }), /VERSION/);
  await p.retry('demo');
  assert.throws(() => context.logs(), /PERMISSION/);
  assert.equal(await p.open('demo'), 'healthy');
  await p.unregister('demo'); assert.ok(disposed >= 1); assert.equal(p.list().length, 0);
  assert.throws(() => context.config(), /DISPOSED/);
});

test('扩展抓包权限只返回脱敏副本；停用立即撤销上下文并释放，恢复创建新上下文', async () => {
  const c = await config(), events = new EventStore('plugin-network'), network = new Network(c, events);
  network.registerAdapter({ id: 'http', allowedOrigins: ['https://demo.test'], cancel() {},
    async send() { return { status: 200, headers: [], body: 'ok' }; } });
  await network.request({ adapterId: 'http', interfaceId: 'list', url: 'https://demo.test/list',
    method: 'GET', headers: [{ key: 'Authorization', value: 'test-secret' }], body: '', traceId: '' });
  const p = new PluginRegistry(c, events, 100, network, false), calls = [], contexts = [];
  await p.register({ id: 'probe', version: 1, label: 'probe', order: 0, permissions: ['network'],
    async initialize(ctx) { contexts.push(ctx); calls.push('initialize'); },
    async open() { calls.push('open'); }, async close() { calls.push('close'); },
    async dispose() { calls.push('dispose'); }, async content() { return 'ok'; } });
  assert.deepEqual(calls, []);
  await assert.rejects(p.open('probe'), /STOPPED/);
  await p.setActive(true); await p.open('probe');
  const snapshot = contexts[0].network();
  assert.doesNotMatch(JSON.stringify(snapshot), /test-secret/);
  snapshot[0].request.url = 'corrupted';
  assert.match(contexts[0].network()[0].request.url, /demo.test/);
  assert.throws(() => contexts[0].logs(), /PERMISSION/);
  const stopping = p.setActive(false);
  assert.throws(() => contexts[0].network(), /DISPOSED/);
  await stopping;
  assert.deepEqual(calls, ['initialize', 'open', 'close', 'dispose']);
  await p.setActive(true);
  assert.equal(contexts.length, 2);
  assert.throws(() => contexts[0].network(), /DISPOSED/);
  await p.dispose();
});

test('关闭失败扩展仍释放打开资源并保留原始错误，显式重试后才能恢复', async () => {
  const c = await config(), registry = new PluginRegistry(c, new EventStore('failed-close'));
  let closed = 0, fail = true;
  await registry.register({ id: 'broken', version: 1, label: 'Broken', order: 0, permissions: [],
    async initialize() {}, async open() { if (fail) throw new Error('ORIGINAL_OPEN_FAILURE'); },
    async close() { closed++; }, async dispose() {}, async content() { return 'recovered'; } });
  await registry.open('broken');
  assert.equal(registry.list()[0].error, 'ORIGINAL_OPEN_FAILURE');
  await registry.close('broken');
  assert.equal(closed, 1);
  assert.equal(registry.list()[0].status, 'failed');
  assert.equal(registry.list()[0].error, 'ORIGINAL_OPEN_FAILURE');
  await assert.rejects(registry.open('broken'), /RETRY_REQUIRED/);
  fail = false; await registry.retry('broken');
  assert.equal(await registry.open('broken'), 'recovered');
});

test('扩展打开期间停用，迟到结果不发布且先结束旧钩子再销毁', async () => {
  const p = new PluginRegistry(await config(), new EventStore('plugin-stop'), 100), calls = [];
  let finish, ctx;
  await p.register({ id: 'pending', version: 1, label: 'pending', order: 0, permissions: ['config'],
    async initialize(context) { ctx = context; },
    async open() { calls.push('open'); await new Promise(resolve => { finish = resolve; }); },
    async content() { calls.push('content'); return 'stale'; },
    async close() { calls.push('close'); }, async dispose() { calls.push('dispose'); } });
  const opening = p.open('pending'), stopping = p.setActive(false);
  assert.throws(() => ctx.config(), /DISPOSED/);
  await assert.rejects(p.setActive(true), /BUSY/);
  finish(); assert.equal(await opening, ''); await stopping;
  assert.deepEqual(calls, ['open', 'close', 'dispose']);
  assert.equal(p.list()[0].status, 'paused');
  await p.dispose();
});

test('扩展清理失败继续释放其它模块，未恢复一致性不能重新启用', async () => {
  const p = new PluginRegistry(await config(), new EventStore('plugin-failure')), closed = [];
  for (const id of ['bad', 'good']) {
    await p.register({ id, version: 1, label: id, order: 0, permissions: [],
      async initialize() {}, async open() {}, async close() {}, async content() { return ''; },
      async dispose() { closed.push(id); if (id === 'bad') throw new Error('cleanup'); } });
  }
  await assert.rejects(p.setActive(false), /cleanup/);
  assert.deepEqual(closed, ['bad', 'good']);
  await assert.rejects(p.setActive(true), /INCONSISTENT/);
  await p.dispose();
});

test('宿主耗时定义显式、快照限量且关闭不记录，导出副本不能更改源数据', () => {
  const events = new EventStore('timing');
  const p = new runtime.PerformanceMonitor({}, events, () => 100);
  p.recordTiming('startup', 4, 'onCreate', 'frame');
  assert.equal(p.timings().length, 0);
  p.setActive(true, false);
  assert.throws(() => p.recordTiming('invalid', -1, 'a', 'b'), /TIMING/);
  for (let i = 0; i < 110; i++) p.recordTiming('page', i, 'tap', 'ready');
  assert.equal(p.timings().length, 100);
  const sample = p.timings()[0]; sample.durationMs = 1000;
  assert.equal(p.timings()[0].durationMs, 10);
  assert.match(events.timeline().at(-1).text, /tap → ready/);
  p.dispose();
});

test('无分隔符长日志脱敏耗时有界，结构化cookie/口令不泄漏剩余值', () => {
  const start = performance.now();
  const result = redact('x'.repeat(65536));
  assert.ok(performance.now() - start < 150, '长行脱敏不得二次方回溯');
  assert.equal(result.length, 65536);
  assert.doesNotMatch(redact('{"password":"hello world","Cookie":"a=123; b=456"}'), /hello|world|123|456/);
});

test('配置超时冻结使用权，迟到资源完成不能发布新值', async () => {
  const store = new Store(), c = new Configuration('dev', store, true, 30);
  c.registerEnvironment({ id: 'dev', label: 'dev', values: [] });
  c.registerEnvironment({ id: 'test', label: 'test', values: [] });
  await c.initialize();
  let finish, rolledBack = false;
  c.onReset({ id: 'hang', prepare: () => new Promise(resolve => { finish = resolve; }),
    async commit() { throw new Error('must not commit'); }, async rollback() { rolledBack = true; } });
  await assert.rejects(c.switchEnvironment('test'), /CONFIG_INCONSISTENT/);
  assert.throws(() => c.freeze(), /CONFIG_INCONSISTENT/);
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(c.getCurrentConfig().environment, 'dev');
  assert.equal(rolledBack, true);
});

test('不完整恢复数据不得部分覆盖默认环境；环境注册类型在初始化前验证', async () => {
  const store = new Store();
  store.value = JSON.stringify({ schemaVersion: 1, environment: 'test', version: 2,
    enabled: true, panel: 'network', overrides: [null], pending: [] });
  const c = await config(store);
  assert.equal(c.getCurrentConfig().environment, 'dev');
  assert.equal(c.getCurrentConfig().enabled, false);
});

test('插件超时后不允许对仍在运行的旧实例重试或调用新钩子', async () => {
  const c = await config(), p = new PluginRegistry(c, new EventStore('s'), 30);
  let finish, count = 0;
  await p.register({ id: 'hang', version: 1, label: 'hang', order: 0, permissions: ['config'],
    initialize: () => new Promise(resolve => { finish = resolve; }), async open() { count++; },
    async close() {}, async dispose() {}, async content() { return ''; } });
  assert.equal(p.list()[0].status, 'failed');
  await assert.rejects(p.retry('hang'), /BUSY/);
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(count, 0);
});

test('未知console级别不能写入不合法事件，降低小预算不扩大容量', () => {
  const e = new EventStore('s', () => Date.now(), 3, 1200);
  e.log('fatal', 'test', 'bad level');
  assert.equal(e.logs().length, 0);
  e.reduceBudget();
  for (let i = 0; i < 20; i++) e.mark('x'.repeat(300));
  assert.ok(e.stats().bytes <= 1200);
  assert.ok(e.stats().count <= 3);
});

test('清理前超限备份必须拒绝，不能以截断数据冒充可用备份', async () => {
  const r = new StorageRegistry(new EventStore('s'));
  let cleared = false;
  r.register({ id: 'large', kind: 'preferences', label: 'large', scope: 'demo', writable: true,
    async read() { return []; }, async backup() { return JSON.stringify({ data: 'x'.repeat(80000) }); },
    async mutate() { cleared = true; }, async dispose() {} });
  const plan = await r.prepare('large', 'clear', '', '', true);
  await assert.rejects(r.execute(plan.id, true), /BACKUP_LIMIT/);
  assert.equal(cleared, false);
});

test('并发重试插件只能启动一个初始化，销毁失败后保持隔离', async () => {
  const p = new PluginRegistry(await config(), new EventStore('s'));
  let finishDispose, initializations = 0;
  await p.register({ id: 'retry', version: 1, label: 'retry', order: 0, permissions: [],
    async initialize() { initializations++; throw new Error('bad init'); },
    async open() {}, async close() {}, dispose: () => new Promise(resolve => { finishDispose = resolve; }),
    async content() { return ''; } });
  const first = p.retry('retry');
  await assert.rejects(p.retry('retry'), /BUSY/);
  finishDispose(); await first;
  assert.equal(initializations, 2);
});

class Files {
  data = new Map(); writes = 0; fail = false;
  async read(name) { return this.data.get(name) ?? ''; }
  async write(name, value) { if (this.fail) throw new Error('full'); this.data.set(name, value); this.writes++; }
}
const identity = { session: 'session-a', bundle: 'io.ohmate.demo', build: 'debug-a', module: 'entry', startedAt: 1000 };

test('会话轮转、故障时间与构建身份匹配；损坏内容不能进入恢复轨迹', async () => {
  const files = new Files(), events = new EventStore('session-a', () => 1500);
  const journal = new runtime.SessionJournal(files, events, identity, () => 2000);
  await journal.initialize(); events.mark('before crash'); await journal.flush();
  const next = new runtime.SessionJournal(files, new EventStore('session-b'),
    { ...identity, session: 'session-b', startedAt: 3000 });
  await next.initialize();
  assert.equal(next.previous().events[0].text, 'before crash');
  assert.equal(next.matchCrash('io.ohmate.demo', 'debug-a', 2100)?.session, 'session-a');
  assert.equal(next.matchCrash('other', 'debug-a', 2100), undefined);
  assert.equal(next.matchCrash('io.ohmate.demo', 'debug-a', 500), undefined);
  files.data.set('current.json', '{"schemaVersion":1,"events":[null]}');
  const corrupt = new runtime.SessionJournal(files, new EventStore('session-c'),
    { ...identity, session: 'session-c', startedAt: 5000 });
  await corrupt.initialize();
  assert.ok(corrupt.notices.some(s => /JOURNAL_SCHEMA/.test(s)));
  assert.equal(corrupt.previous()?.identity.session, 'session-a');
});

test('会话落盘合并在途写入且保留真实成功时间；写入失败保留上次成功快照', async () => {
  const files = new Files(), events = new EventStore('session-a', () => 1500);
  let now = 2000;
  const journal = new runtime.SessionJournal(files, events, identity, () => now);
  await journal.initialize();
  events.mark('one'); await journal.flush();
  const saved = files.data.get('current.json');
  files.fail = true; now = 2500; events.mark('two');
  await assert.rejects(journal.flush(), /full/);
  assert.equal(journal.lastFlushedAt, 2000); assert.equal(files.data.get('current.json'), saved);
  files.fail = false;
  await journal.dispose();
});

test('性能采样单位和帧源明确；快照冷却、预算降级和停止后的迟到结果隔离', async () => {
  let now = 1000, work = 0, captures = 0, finish;
  const events = new EventStore('perf');
  const adapter = {
    async sample() { now += work; return { cpuPercent: 25, pssBytes: 1048576, heapBytes: 524288 }; },
    async capture(reason, raw) { captures++; return { format: 'summary-json', content: '{}', path: '', reason, raw }; }
  };
  const p = new runtime.PerformanceMonitor(adapter, events, () => now);
  p.configure({ intervalMs: 1000, maxSamples: 60, maxBytes: 32768, maxWorkPercent: 5, heapThresholdBytes: 1 });
  p.setActive(true, false); p.frame(1000); p.frame(1016); now = 2000;
  await p.sampleNow();
  assert.equal(p.samples()[0].cpuPercent, 25);
  assert.equal(p.samples()[0].fps, 2);
  assert.equal(captures, 1);
  await assert.rejects(p.capture('manual', false), /COOLDOWN/);
  work = 100; now += 1000; await p.sampleNow();
  assert.equal(p.intervalMs, 2000); assert.equal(p.heavyPaused, true);
  adapter.sample = () => new Promise(resolve => { finish = resolve; });
  const pending = p.sampleNow(); p.setActive(false);
  finish({ cpuPercent: 99, pssBytes: 1, heapBytes: 1 }); await pending;
  assert.equal(p.samples().length, 2); assert.equal(captures, 1);
  p.dispose();
});

test('性能降级后连续健康采样恢复快照，保持原阈值及降频间隔', async () => {
  let now = 1000, work = 100, captures = 0;
  const adapter = {
    async sample() { now += work; return { cpuPercent: 1, pssBytes: 1048576, heapBytes: 524288 }; },
    async capture(reason, raw) {
      captures++;
      return { format: 'heapsnapshot', content: 'actual adapter boundary', path: '/fixture/owned', reason, raw };
    }
  };
  const p = new runtime.PerformanceMonitor(adapter, new EventStore('recovery'), () => now);
  p.configure({ intervalMs: 1000, maxSamples: 60, maxBytes: 32768, maxWorkPercent: 5, heapThresholdBytes: 0 });
  p.setActive(true, false);
  await p.sampleNow();
  assert.equal(p.heavyPaused, true);
  assert.equal(p.intervalMs, 2000);
  await assert.rejects(p.capture('manual', true, true), /HEAP_BUDGET_PAUSED/);
  work = 5;
  for (let i = 0; i < 2; i++) {
    now += 2000; await p.sampleNow();
    assert.equal(p.heavyPaused, true, '单次健康测量不能恢复重型操作');
    await assert.rejects(p.capture('manual', true, true), /HEAP_BUDGET_PAUSED/);
  }
  now += 2000; await p.sampleNow();
  assert.equal(p.heavyPaused, false, '连续三次符合原预算后应恢复');
  assert.equal(p.intervalMs, 2000, '恢复不能重新提高采样频率');
  assert.equal(p.status, 'collecting');
  const captured = await p.capture('manual', true, true);
  assert.equal(captured.raw, true); assert.equal(captures, 1);
  await assert.rejects(p.capture('manual', true, true), /HEAP_COOLDOWN/);
  p.dispose();
});

test('采样异常、停采和再次超预算均中断健康恢复序列', async () => {
  let now = 1000, work = 100, failure = false;
  const adapter = {
    async sample() {
      if (failure) { throw Error('provider unavailable'); }
      now += work; return { cpuPercent: 1, pssBytes: 1024, heapBytes: 1024 };
    },
    async capture() { assert.fail('恢复序列未完成时不得调用采集适配器'); }
  };
  const p = new runtime.PerformanceMonitor(adapter, new EventStore('recovery-boundary'), () => now);
  p.setActive(true, false); await p.sampleNow(); work = 5;
  for (let i = 0; i < 2; i++) { now += 2000; await p.sampleNow(); }
  failure = true; await p.sampleNow(); failure = false;
  now += 2000; await p.sampleNow();
  assert.equal(p.heavyPaused, true, '异常必须中断连续健康计数');
  p.setActive(false); p.setActive(true, false);
  assert.equal(p.status, 'degraded', '重启采集仍须遵守已有暂停状态');
  for (let i = 0; i < 2; i++) {
    now += 2000; await p.sampleNow(); assert.equal(p.heavyPaused, true);
  }
  now += 2000; await p.sampleNow(); assert.equal(p.heavyPaused, false);
  work = 101; now += 2000; await p.sampleNow();
  assert.equal(p.heavyPaused, true, '再次超过原5%预算必须立即暂停');
  assert.equal(p.intervalMs, 4000);
  await assert.rejects(p.capture('manual', true, true), /HEAP_BUDGET_PAUSED/);
  p.dispose();
});

const codec = {
  encode: text => new TextEncoder().encode(text),
  decode: data => new TextDecoder('utf-8', { fatal: true }).decode(data),
  async digest(data) { return createHash('sha256').update(data).digest('hex'); },
  async compress(data) { return new Uint8Array(deflateRawSync(data)); },
  async decompress(data, size) { return new Uint8Array(inflateRawSync(data, { maxOutputLength: Math.max(1, size) })); }
};
test('问题ZIP可读取真实deflate内容；hash、CRC、版本、路径和大小校验先于回放', async () => {
  const files = new Files(), events = new EventStore('session-a', () => 1500);
  const journal = new runtime.SessionJournal(files, events, identity, () => 2000);
  await journal.initialize(); events.mark('说明文字');
  const archive = new runtime.IssueArchive(codec);
  const zip = await archive.create(journal.snapshot(), [{ name: 'logs.txt', data: codec.encode(events.exportLogs()) }], []);
  assert.equal(new DataView(zip.buffer).getUint32(0, true), 0x04034b50);
  const imported = await archive.open(zip);
  assert.equal(imported.session.events[0].text, '说明文字');
  assert.equal(imported.manifest.schemaVersion, 1);
  assert.equal(imported.files.length, 2);
  await assert.rejects(archive.create(journal.snapshot(), [{ name: '../escape', data: new Uint8Array() }], []), /PATH/);
  await assert.rejects(archive.open(zip.slice(0, -3)), /ZIP/);
  const damaged = zip.slice(); damaged[35] ^= 1;
  await assert.rejects(archive.open(damaged), /ZIP|HASH|CRC|incorrect|invalid/);
  const tooLarge = new Uint8Array(16777217);
  await assert.rejects(archive.open(tooLarge), /LIMIT/);
});

test('console桥保留原始参数和出口，避免递归并在销毁时恢复', async () => {
  const source = await fs.readFile(path.join(root, 'ConsoleHook.js'), 'utf8');
  const { attachConsole } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  const originals = new Map(['log', 'info', 'warn', 'error', 'debug'].map(name => [name, console[name]]));
  const calls = [], seen = [];
  try {
    for (const name of originals.keys()) console[name] = (...args) => calls.push([name, ...args]);
    const restore = attachConsole((level, text) => {
      seen.push([level, text]); console.debug('nested'); console.debug('nested-again');
    });
    const obj = { value: 1 };
    console.log('message', obj); restore(); console.log('after');
    assert.equal(seen.length, 1);
    assert.deepEqual(calls, [['debug', 'nested'], ['debug', 'nested-again'], ['log', 'message', obj], ['log', 'after']]);
  } finally { for (const [name, method] of originals) console[name] = method; }
});

test('存储备份按结构脱敏，包括键值行与嵌套字段，仍保留有效JSON', async () => {
  const r = new StorageRegistry(new EventStore('s'));
  r.register({ id: 'sensitive', kind: 'preferences', label: 'prefs', scope: 'demo', writable: true,
    async read() { return []; }, async backup() {
      return JSON.stringify([{ key: 'auth.token', value: 'TOP_SECRET', type: 'string' },
        { key: 'profile', value: '{"password":"HIDDEN","theme":"dark"}', type: 'string' }]);
    }, async mutate() {}, async dispose() {} });
  const plan = await r.prepare('sensitive', 'clear', '', '', true);
  const result = await r.execute(plan.id, true);
  assert.doesNotMatch(result.backup, /TOP_SECRET|HIDDEN/);
  assert.equal(JSON.parse(result.backup)[1].key, 'profile');
});

test('停止采集后业务网络继续正常返回，但不执行Mock或记录迟到结果', async () => {
  const c = await config(), events = new EventStore('network-stop'), n = new Network(c, events);
  let finish, calls = 0;
  n.registerAdapter({ id: 'api', allowedOrigins: ['https://dev.example.test'], send() {
    calls++; return new Promise(resolve => { finish = resolve; });
  }, cancel() { assert.fail('停止采集不能取消宿主业务请求'); } });
  const req = { adapterId: 'api', interfaceId: 'items', url: 'https://dev.example.test/items',
    method: 'GET', headers: [], body: '', traceId: 'normal' };
  const pending = n.request(req);
  n.setCollecting(false);
  finish({ status: 200, headers: [], body: 'normal result' });
  assert.equal((await pending).response.body, 'normal result');
  assert.equal(n.records().length, 0); assert.equal(events.logs().length, 0);
  await c.setFlag('mock.enabled', true);
  n.registerMock({ interfaceId: 'items', scenario: 'empty',
    response: { status: 200, headers: [], body: '[]' }, fallbackErrors: [] });
  n.selectScenario('items', 'empty');
  const bypass = n.request(req);
  finish({ status: 200, headers: [], body: 'real' });
  assert.equal((await bypass).source, 'network'); assert.equal(calls, 2);
  n.setCollecting(true);
  assert.equal((await n.request(req)).source, 'mock'); assert.equal(n.records().length, 1);
});

function webPage(page = 'https://example.test/debug') {
  const handlers = new Map(), originals = [], messages = [];
  let panels = 0, destroyed = 0, closed = 0;
  const ctx = {
    console: Object.fromEntries(['log', 'info', 'warn', 'error', 'debug'].map(name => [
      name, (...args) => originals.push([name, args])
    ])),
    location: { href: page, origin: 'https://example.test' },
    addEventListener(name, fn) { handlers.set(name, fn); },
    removeEventListener(name, fn) { if (handlers.get(name) === fn) handlers.delete(name); },
    __ohmateVConsole: function () { panels++; this.destroy = () => { destroyed++; }; }
  };
  ctx.window = ctx; ctx.top = ctx;
  const realm = vm.createContext(ctx);
  return { realm, handlers, messages, originals,
    port: { postMessage(message) { messages.push(JSON.parse(message)); }, close() { closed++; } },
    stats: () => ({ panels, destroyed, closed }) };
}

test('Web注入只接受顶层授权页面和当前端口，保留原日志参数，关闭撤销全部监听', async () => {
  const source = await fs.readFile(path.join(root, '../resources/rawfile/ohmate-web-bootstrap.js'), 'utf8');
  const page = webPage();
  const original = page.realm.console.info;
  const mount = vm.runInContext(source, page.realm);
  assert.equal(mount('test-session', 'https://example.test/debug', 'trace-web'), 'mounted');
  page.handlers.get('message')({ data: 'wrong-session', origin: 'https://example.test', ports: [page.port] });
  page.realm.console.info('not connected');
  assert.equal(page.messages.length, 0);
  page.handlers.get('message')({ data: 'test-session', origin: 'https://evil.test', ports: [page.port] });
  assert.equal(page.messages.length, 0);
  page.handlers.get('message')({ data: 'test-session', origin: 'https://example.test', ports: [page.port] });
  const object = { value: 1 };
  page.realm.console.info('connected', object);
  assert.equal(page.messages[0].traceId, 'trace-web');
  assert.equal(page.originals.at(-1)[1][1], object);
  page.realm.__ohmateWeb.destroy();
  assert.equal(page.realm.console.info, original);
  assert.equal(page.handlers.size, 0);
  assert.deepEqual(page.stats(), { panels: 1, destroyed: 1, closed: 1 });
});

test('非授权页面或子frame不安装Web能力，导航撤销已挂载面板，日志桥限频', async () => {
  const source = await fs.readFile(path.join(root, '../resources/rawfile/ohmate-web-bootstrap.js'), 'utf8');
  const rejected = webPage('https://example.test/private');
  assert.equal(vm.runInContext(source, rejected.realm)('s', 'https://example.test/debug', 't'), 'scope-denied');
  assert.equal(rejected.stats().panels, 0);
  const child = webPage(); child.realm.top = {};
  assert.equal(vm.runInContext(source, child.realm)('s', 'https://example.test/debug', 't'), 'scope-denied');
  const page = webPage();
  vm.runInContext(source, page.realm)('s', 'https://example.test/debug', 't');
  page.handlers.get('message')({ data: 's', origin: '', ports: [page.port] });
  for (let index = 0; index < 100; index++) page.realm.console.log(index);
  assert.ok(page.messages.length <= 80, '100条同步输出最多跨两个秒窗口');
  assert.equal(page.originals.length, 100);
  page.realm.location.href = 'https://example.test/private';
  page.handlers.get('popstate')();
  assert.equal(page.realm.__ohmateWeb, undefined);
  assert.equal(page.stats().destroyed, 1);
});

test('Web的console安装失败恢复已安装包装并销毁面板', async () => {
  const source = await fs.readFile(path.join(root, '../resources/rawfile/ohmate-web-bootstrap.js'), 'utf8');
  const page = webPage(), original = page.realm.console.log;
  Object.defineProperty(page.realm.console, 'warn', { value: () => {}, writable: false });
  assert.throws(() => vm.runInContext(source, page.realm)('s', 'https://example.test/debug', 't'));
  assert.equal(page.realm.console.log, original);
  assert.equal(page.stats().destroyed, 1);
});
