import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

// 运行产品网络类；平台服务和定时器由测试控制。
const { build } = createRequire(path.resolve('package.json'))('esbuild');
const bundle = await build({
  stdin: { contents: `export { Network } from './Network'; export { MockRule, MockRuleEngine } from './MockRules';
    export { HttpNetworkAdapter } from './PlatformNetwork'; export { WebDebug } from './WebDebug';
    export { createDemoHttpAdapter } from '../../../../entry/src/main/ets/DemoHttpAdapter';`,
    resolveDir: path.resolve('packages/QualLensDebugKit/debugkit/src/main/ets') },
  bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node22',
  loader: { '.ets': 'ts' }, resolveExtensions: ['.ets', '.ts'],
  external: ['@kit.*'],
  plugins: [{ name: 'arkts-lazy-import', setup(builder) {
    builder.onLoad({ filter: /(?:PlatformNetwork|DemoHttpAdapter)\.ets$/ }, async args => ({
      loader: 'ts', contents: (await fs.readFile(args.path, 'utf8')).replace(/^import lazy /gm, 'import ')
    }));
  } }]
});

export const origin = 'https://fixture.test';
export const input = { adapterId: 'fixture', interfaceId: 'items', url: origin + '/items',
  method: 'GET', headers: [], body: '', traceId: '' };
export const response = { status: 200, headers: [], body: 'transport' };
export const drain = () => new Promise(resolve => setImmediate(resolve));

export function networkFixture({ api = 26, http, rcp, storage } = {}) {
  const timers = new Map(), flags = new Map([['mock.enabled', true], ['mock.fallback', true]]);
  let seq = 0, version = 1;
  const sandbox = { module: { exports: {} }, require(name) {
    if (name === '@kit.BasicServicesKit') return { deviceInfo: { sdkApiVersion: api } };
    if (name === '@kit.NetworkKit') return { http };
    if (name === '@kit.RemoteCommunicationKit') return { rcp };
    if (name === '@kit.ArkTS') return { util: {
      TextDecoder: { create(label) { const d = new TextDecoder(label);
        return { decodeToString: (bytes, opts) => d.decode(bytes, opts) }; } }
    } };
    if (['@kit.ArkWeb', '@kit.ImageKit'].includes(name)) return {};
    throw Error('Unexpected platform dependency: ' + name);
  }, canIUse: cap => cap === 'SystemCapability.Collaboration.RemoteCommunication' && !!rcp,
  setTimeout(fn, ms) { timers.set(++seq, { fn, ms }); return seq; }, clearTimeout(id) { timers.delete(id); } };
  vm.runInNewContext(bundle.outputFiles[0].text, sandbox);
  const { Network, MockRule, WebDebug, HttpNetworkAdapter, createDemoHttpAdapter } = sandbox.module.exports;
  const config = { get: key => flags.get(key), getCurrentConfig: () => ({ version }),
    freeze: () => ({ version, environment: 'fixture', values: [...flags].map(([key, value]) => ({ key, value })) }) };
  const events = { record() {}, log() {} };
  const net = new Network(config, events, () => 1000, storage);
  return { net, HttpNetworkAdapter, demoAdapter: origins => createDemoHttpAdapter({
    createHttpNetworkAdapter: (id, allowed) => new HttpNetworkAdapter(id, allowed)
  }, origins), rule: (extra = {}) => Object.assign(new MockRule(), {
    id: 'once', name: 'Once', maxHits: 1, match: { interfaceId: 'items' },
    response: { status: 201, headers: [], body: 'mock' }, fallbackErrors: ['NETWORK_OFFLINE']
  }, extra),
  change(key, value) { flags.set(key, value); version++; },
  fire(ms) {
    const pending = [...timers].filter(([, timer]) => timer.ms === ms);
    if (!pending.length) throw Error('No scheduled timer at ' + ms);
    for (const [id, timer] of pending) { timers.delete(id); timer.fn(); }
  },
  async web(getUrl = () => origin + '/') {
    const web = new WebDebug({}, events, net.rules, undefined, () => net.mockEnabled());
    web.register({ id: 'items', label: 'fixture', authorizedPages: [origin + '/'], traceId: '',
      controller: { getUrl } });
    await web.configure('items', true);
    await web.setActive(true);
    return web;
  } };
}
