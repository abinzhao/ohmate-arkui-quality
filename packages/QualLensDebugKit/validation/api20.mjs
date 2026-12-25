import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { contentHash } from '../../contracts/src/index.ts';
import { crash, scan } from '../../core/src/index.ts';
import { networkFixture, input, origin } from './network-fixture.mjs';

const root = path.resolve(process.cwd(), 'packages/QualLensDebugKit/validation/acceptance/api20');
const matrix = JSON.parse(await fs.readFile(path.join(root, 'matrix.json'), 'utf8'));

test('API20 matrix declares HarmonyOS 6.0.0+ coverage and every sample has a scenario', async () => {
  assert.equal(matrix.schemaVersion, 'quallens.api20-matrix/1.0');
  assert.equal(matrix.target.compatibleApi, 20);
  assert.equal(matrix.target.targetApi, 26);
  assert.match(matrix.target.os, /6\.0\.0/);
  assert.ok(matrix.samples.length >= 7);
  const ids = new Set(), scenarios = new Set();
  for (const sample of matrix.samples) {
    assert.ok(sample.id && sample.scenario && sample.expect, 'sample identity');
    assert.ok(!ids.has(sample.id), `duplicate sample ${sample.id}`);
    ids.add(sample.id); scenarios.add(sample.scenario);
    if (sample.file) await fs.access(path.join(root, sample.file));
  }
  for (const scenario of matrix.scenarios) assert.ok(scenarios.has(scenario), `scenario ${scenario}`);
  assert.ok(matrix.samples.filter(sample => sample.api === 20).length >= 6);
  assert.equal(matrix.samples.find(sample => sample.id === 'api26-only-declaration')?.api20Supported, false);
});

test('API20 ETS samples parse at both API20 and API26 without false version findings', async () => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-api20-'));
  try {
    for (const sample of matrix.samples.filter(item => item.file?.endsWith('.ets'))) {
      const text = await fs.readFile(path.join(root, sample.file), 'utf8');
      const file = `entry/src/main/ets/api20/${sample.id}.ets`;
      for (const targetApi of [20, 26]) {
        const run = await scan({ projectRoot: work, files: [{ file, text, revision: 'api20', contentHash: contentHash(text) }],
          scanScope: 'current-file', targetApi, maxDepth: 5, maxBuildComponents: 80, configurationHash: `api20-${targetApi}` });
        assert.equal(run.status, 'completed', `${sample.id} API${targetApi} should complete`);
        assert.ok(run.environment.parserVersion, `${sample.id} parser identity`);
        assert.deepEqual(run.errors, [], `${sample.id} API${targetApi} errors`);
        assert.equal(run.findings.filter(finding => finding.ruleId === 'ARKUI-API-VERSION').length, 0,
          `${sample.id} API${targetApi} has no false API version finding`);
      }
    }
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
});

test('API20 crash sample is parsed as facts without claiming a device run', async () => {
  const text = await fs.readFile(path.join(root, 'inputs/api20-crash.log'), 'utf8');
  const run = await crash({ projectRoot: root, text });
  assert.notEqual(run.status, 'failed');
  assert.equal(run.data.facts.errorName, 'TypeError');
  assert.match(run.data.facts.message, /Cannot read property name/);
  assert.ok(run.data.facts.frames.length >= 2);
  assert.match(text, /HarmonyOS 6\.0\.0/);
  assert.ok(matrix.limitations.some(item => /No API20 device/.test(item)));
});
for (const api of [20, 21, 22, 23, 26]) {
  test('API' + api + ' native HTTP redirect policy at the transport boundary', async () => {
    let creates = 0, sends = 0, destroys = 0, options;
    const http = { HttpDataType: { STRING: 1 }, createHttp() {
      creates++;
      return { async request(url, opts) {
        sends++; options = opts;
        assert.equal(url, input.url);
        return { responseCode: 200, header: {}, result: 'local fixture' };
      }, destroy() { destroys++; } };
    } };
    const { HttpNetworkAdapter } = networkFixture({ api, http });
    const adapter = new HttpNetworkAdapter('fixture', [origin]);
    if (api < 23) {
      await assert.rejects(adapter.send(input, 'old'), /HTTP_REDIRECT_CONTROL_UNAVAILABLE/);
      assert.equal(creates, 0);
      assert.equal(sends, 0);
    } else {
      await assert.rejects(adapter.send({ ...input, url: 'https://other.test/' }, 'denied'), /HTTP_ORIGIN/);
      assert.equal(creates, 0);
      assert.equal((await adapter.send(input, 'ok')).body, 'local fixture');
      assert.equal(options.maxRedirects, 0);
      assert.deepEqual([creates, sends, destroys], [1, 1, 1]);
    }
  });
}

test('API20 exposes a real HTTP failure but continues serving local HTTP and Web mocks', async () => {
  let clients = 0;
  const f = networkFixture({ api: 20, http: { createHttp() { clients++; throw Error('unexpected native I/O'); } } });
  f.net.registerAdapter(new f.HttpNetworkAdapter(input.adapterId, [origin]));
  f.change('mock.enabled', false);
  await assert.rejects(f.net.request(input), /HTTP_REDIRECT_CONTROL_UNAVAILABLE/);
  const failure = f.net.records()[0];
  assert.equal(failure.source, 'network');
  assert.equal(failure.response.status, 0);
  assert.match(failure.originalError, /HTTP_REDIRECT_CONTROL_UNAVAILABLE/);
  f.change('mock.enabled', true);
  f.net.upsertMockRule(f.rule({ maxHits: 2 }));
  assert.equal((await f.net.request(input)).source, 'rule');
  const web = await f.web();
  assert.equal(web.intercept('items', input)?.status, 201);
  assert.equal(f.net.listMockRules()[0].hits, 2);
  assert.equal(clients, 0);
  f.net.dispose();
});

async function listenLocal(t, handle) {
  const server = createServer(handle);
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return 'http://127.0.0.1:' + server.address().port;
}

// 只替换原生 RCP 边界。未显式关闭重定向时，底层 fetch 会真的跟随回环服务返回的 Location。
function loopbackRcp() {
  const counts = { sessions: 0, sent: 0, closed: 0, cancelled: 0 };
  const rcp = {
    Request: class {
      constructor(url, method, headers, content) { Object.assign(this, { url, method, headers, content }); }
    },
    createSession(options) {
      counts.sessions++;
      const controller = new AbortController();
      return {
        async fetch(req) {
          const cfg = req.configuration ?? options?.requestConfiguration;
          assert.equal(cfg?.proxy, 'no-proxy');
          counts.sent++;
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]);
          const res = await fetch(req.url, { method: req.method, headers: req.headers, body: req.content,
            signal, redirect: cfg?.transfer?.autoRedirect === false ? 'manual' : 'follow' });
          for await (const bytes of res.body) {
            req.destination(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
            signal.throwIfAborted();
          }
          return { statusCode: res.status, headers: Object.fromEntries(res.headers) };
        },
        cancel() { counts.cancelled++; controller.abort(); },
        close() { counts.closed++; controller.abort(); }
      };
    }
  };
  return { rcp, counts };
}

test('API20 Demo 真正向回环源取数，同源和跨源重定向都停在首跳', async t => {
  const foreignHits = [], localHits = [];
  const foreign = await listenLocal(t, (req, res) => { foreignHits.push(req.url); res.end('非授权源'); });
  const local = await listenLocal(t, (req, res) => {
    localHits.push(req.url);
    if (req.url === '/same' || req.url === '/other') {
      res.writeHead(302, { location: req.url === '/same' ? '/final' : foreign + '/final' });
      res.end();
    } else if (req.url === '/unavailable') {
      res.writeHead(503);
      res.end('暂时不可用');
    } else res.end('本地业务响应');
  });
  const { rcp, counts } = loopbackRcp();
  const f = networkFixture({ api: 20, rcp });
  t.after(() => f.net.dispose());
  const adapter = f.demoAdapter([local]);
  f.net.registerAdapter(adapter);
  f.change('mock.enabled', false);
  const req = url => ({ ...input, adapterId: 'demo.http', url });
  const direct = await f.net.request(req(local + '/items'));
  assert.equal(direct.source, 'network');
  assert.equal(direct.response.status, 200);
  assert.equal(direct.response.body, '本地业务响应');
  const unavailable = await f.net.request(req(local + '/unavailable'));
  assert.equal(unavailable.source, 'network');
  assert.equal(unavailable.response.status, 503);
  const recovered = await f.net.request(req(local + '/items'));
  assert.equal(recovered.response.status, 200);
  assert.equal(recovered.response.body, direct.response.body);
  for (const [path, location] of [['/same', '/final'], ['/other', foreign + '/final']]) {
    const { response } = await f.net.request(req(local + path));
    assert.equal(response.status, 302);
    assert.equal(response.headers.find(h => h.key === 'location')?.value, location);
  }
  await assert.rejects(f.net.request(req(foreign + '/direct')), /NETWORK_ORIGIN_DENIED/);
  await assert.rejects(adapter.send(req(foreign + '/direct'), 'denied'), /HTTP_ORIGIN/);
  assert.deepEqual(localHits, ['/items', '/unavailable', '/items', '/same', '/other']);
  assert.deepEqual(foreignHits, []);
  assert.deepEqual(counts, { sessions: 5, sent: 5, closed: 5, cancelled: 0 });
  // 正对照：去掉禁止重定向的配置，同一个测试传输确实会访问同源的第二跳。
  const control = rcp.createSession({ requestConfiguration: { proxy: 'no-proxy' } });
  try {
    const probe = new rcp.Request(local + '/same', 'GET');
    probe.destination = () => {};
    assert.equal((await control.fetch(probe)).statusCode, 200);
    assert.deepEqual(localHits.slice(5), ['/same', '/final']);
    assert.deepEqual(foreignHits, []);
  } finally { control.close(); }
});

test('Demo 只在 API20 至 22 且具备 RCP 能力时替换通用适配器', async () => {
  for (const api of [20, 21, 22, 23, 26]) {
    const { rcp, counts } = loopbackRcp();
    const f = networkFixture({ api, rcp });
    assert.equal(f.demoAdapter([origin]) instanceof f.HttpNetworkAdapter, api >= 23);
    assert.equal(counts.sessions, 0);
  }
  const f = networkFixture({ api: 20 });
  await assert.rejects(f.demoAdapter([origin]).send(input, 'no-rcp'), /HTTP_REDIRECT_CONTROL_UNAVAILABLE/);
});

test('旧版 Demo 只开放业务使用的无正文 GET，其它请求不创建会话', async () => {
  const local = 'http://127.0.0.1:18765';
  let sessions = 0;
  const f = networkFixture({ api: 20, rcp: { Request: class {}, createSession() {
    sessions++; throw Error('不应创建会话');
  } } });
  const adapter = f.demoAdapter([local]);
  for (const [method, body] of [['POST', ''], ['GET', '示例']]) {
    await assert.rejects(adapter.send({ ...input, url: local + '/items', method, body }, 'denied'),
      /DEMO_RCP_GET_ONLY/);
  }
  assert.equal(sessions, 0);
});

test('旧版 Demo 回环响应超出 1 MiB 时取消会话，不交付部分正文', async t => {
  const local = await listenLocal(t, (_req, res) => res.end(Buffer.alloc(1048577, 65)));
  const { rcp, counts } = loopbackRcp();
  const f = networkFixture({ api: 20, rcp });
  const adapter = f.demoAdapter([local]);
  await assert.rejects(adapter.send({ ...input, url: local + '/large' }, 'large'), /HTTP_RESPONSE_LIMIT/);
  assert.deepEqual(counts, { sessions: 1, sent: 1, closed: 1, cancelled: 1 });
});

test('旧版 Demo 对离线、超时和其它 RCP 错误分别归类，均不重发', async () => {
  const local = 'http://127.0.0.1:18765';
  for (const [code, message] of [[1007900007, 'NETWORK_OFFLINE'], [1007900028, 'NETWORK_TIMEOUT'],
    [1007900099, 'HTTP_RCP_1007900099']]) {
    let sent = 0, closed = 0;
    const rcp = { Request: class {}, createSession: () => ({
      async fetch() { sent++; throw Object.assign(Error('传输失败'), { code }); },
      close() { closed++; }
    }) };
    const f = networkFixture({ api: 20, rcp });
    await assert.rejects(f.demoAdapter([local]).send({ ...input, url: local }, 'fail'), { message });
    assert.deepEqual([sent, closed], [1, 1]);
  }
});

test('旧版 Demo 注销适配器会取消在途会话，迟到结果不改变归档', async () => {
  const local = 'http://127.0.0.1:18765', gate = Promise.withResolvers();
  let cancelled = 0, closed = 0;
  const rcp = { Request: class {}, createSession: () => ({
    fetch: () => gate.promise, cancel() { cancelled++; }, close() { closed++; }
  }) };
  const f = networkFixture({ api: 20, rcp });
  const unregister = f.net.registerAdapter(f.demoAdapter([local]));
  const pending = f.net.request({ ...input, adapterId: 'demo.http', url: local });
  unregister();
  await assert.rejects(pending, /NETWORK_CANCELLED/);
  const before = f.net.exportHar();
  gate.resolve({ statusCode: 200, headers: {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([cancelled, closed], [1, 1]);
  assert.equal(f.net.exportHar(), before);
  f.net.dispose();
});
