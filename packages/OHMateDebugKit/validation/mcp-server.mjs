import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { KnowledgeIndex } from '../../core/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';
import * as runtime from '../../agent-runtime/src/index.ts';

if (process.argv.includes('--serve-product')) {
  const app = new runtime.ApplicationTools(process.argv.at(-1), {
    knowledge: new KnowledgeIndex({ schemaVersion: '1.0', sources: [] })
  });
  await runtime.serveMcp(app, process.stdin, process.stdout);
} else {
async function environment() {
  assert.equal(typeof runtime.ApplicationTools, 'function', 'external tools must use shared Runtime');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-server-')));
  const knowledge = new KnowledgeIndex({ schemaVersion: '1.0', sources: [] });
  const app = new runtime.ApplicationTools(root, { knowledge });
  return { root, app, async close() { await app.close(); await fs.rm(root, { recursive: true, force: true }); } };
}

test('external source reads are fresh across calls and diagnostic text is explicitly attributed', async () => {
  const env = await environment();
  try {
    await fs.writeFile(path.join(env.root, 'source.ts'), 'const n = 1;');
    const first = await env.app.call('source.read', { path: 'source.ts' }, AbortSignal.timeout(5000));
    assert.equal(first.status, 'completed');
    await fs.writeFile(path.join(env.root, 'source.ts'), 'const n = 2;');
    const second = await env.app.call('source.read', { path: 'source.ts' }, AbortSignal.timeout(5000));
    assert.notEqual(first.data.hash, second.data.hash);
    const text = 'Error: 201 Permission denied';
    const log = await env.app.call('diagnostics.analyze', { text }, AbortSignal.timeout(5000));
    assert.equal(log.status, 'completed');
    assert.ok(log.evidence.some(e => e.source === 'external-input' && e.contentHash === contentHash(text)));
    const denied = await env.app.call('source.read', { path: '../outside.ts' }, AbortSignal.timeout(5000));
    assert.equal(denied.status, 'failed');
    const extra = await env.app.call('source.read', { path: 'source.ts', approved: true }, AbortSignal.timeout(5000));
    assert.equal(extra.error.code, 'TOOL_ARGUMENTS');
  } finally { await env.close(); }
});

test('external calls never self-approve even when a caller supplies approval metadata', async () => {
  const env = await environment();
  let executed = 0;
  const effect = new runtime.ApplicationTools(env.root, { knowledge: new KnowledgeIndex({ schemaVersion: '1.0', sources: [] }),
    configure: async registry => registry.register({
      id: 'test.install', version: '0.1.0', description: 'install boundary',
      inputSchema: { type: 'object', additionalProperties: false, properties: {} }, outputSchema: {},
      effect: 'install', requiredCapabilities: ['install'], resourceLocks: ['install'], timeoutMs: 1000, outputLimit: 1000
    }, () => { executed++; return { data: {} }; },
    { projectRoot: env.root, targets: [env.root], executableHash: 'a'.repeat(64), configRevision: 1 })
  });
  try {
    const call = await effect.call('test.install', {}, AbortSignal.timeout(5000));
    assert.equal(call.status, 'requiresApproval'); assert.equal(executed, 0);
    assert.equal((await effect.call('test.install', { approved: true }, AbortSignal.timeout(5000))).status, 'failed');
    assert.equal(executed, 0);
  } finally { await effect.close(); await env.close(); }
});

async function connection(app) {
  assert.equal(typeof runtime.serveMcp, 'function');
  const input = new PassThrough(), output = new PassThrough();
  const messages = [], waiters = [];
  let buffer = '';
  output.on('data', bytes => {
    buffer += bytes;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const message = JSON.parse(buffer.slice(0, index)); buffer = buffer.slice(index + 1);
      messages.push(message);
      for (const waiter of [...waiters]) if (waiter.id === message.id) {
        clearTimeout(waiter.timer); waiters.splice(waiters.indexOf(waiter), 1); waiter.resolve(message);
      }
    }
  });
  const done = runtime.serveMcp(app, input, output);
  const send = (method, params, id) => input.write(JSON.stringify({ jsonrpc: '2.0', method, params, ...(id === undefined ? {} : { id }) }) + '\n');
  const request = (method, params, id) => {
    const answer = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('RESPONSE_TIMEOUT')), 5000);
      waiters.push({ id, resolve, timer });
    });
    send(method, params, id);
    return answer;
  };
  return { input, output, messages, done, send, request, async close() { input.end(); await done; } };
}

test('stdio lifecycle negotiates supported protocol, serves shared tools and rejects self loops / malformed calls', async () => {
  const env = await environment(), wire = await connection(env.app);
  try {
    assert.equal((await wire.request('tools/list', {}, 1)).error.code, -32000);
    assert.equal((await wire.request('initialize', { protocolVersion: '2025-06-18', capabilities: {},
      clientInfo: { name: 'ohmate', version: 'test' } }, 2)).error.message, 'MCP_SELF_LOOP');
    const init = await wire.request('initialize', { protocolVersion: '2099-01-01', capabilities: {},
      clientInfo: { name: 'external-test', version: 'test' } }, 3);
    assert.equal(init.result.protocolVersion, '2025-06-18');
    wire.send('notifications/initialized');
    const list = (await wire.request('tools/list', {}, 4)).result;
    const source = list.tools.find(tool => tool.name === 'ohmate_source_read');
    assert.ok(source); assert.equal(source.annotations.readOnlyHint, true);
    assert.ok(!list.tools.some(tool => /approve|shell|mcp_call/.test(tool.name)));
    const bad = await wire.request('tools/call', { name: source.name, arguments: { path: '../secret.ts' } }, 5);
    assert.equal(bad.result.isError, true);
    assert.equal(bad.result.structuredContent.status, 'failed');
    const unknown = await wire.request('tools/call', { name: 'approve', arguments: {} }, 6);
    assert.equal(unknown.error.code, -32602);
    assert.equal((await wire.request('tools/list', { cursor: 'invalid' }, 7)).error.code, -32602);
    assert.equal((await wire.request('ping', {}, 4)).error.message, 'MCP_DUPLICATE_ID');
  } finally { await wire.close(); await env.close(); }
});

test('cancel notifications drain handlers, suppress late result and EOF closes the runtime', async () => {
  let entered, cancelled, closed = false, settled = false;
  const started = new Promise(resolve => { entered = resolve; });
  const cancellation = new Promise(resolve => { cancelled = resolve; });
  const app = {
    catalog: async () => [{ id: 'test.wait', version: '0.1.0', effect: 'read', description: 'wait',
      inputSchema: { type: 'object' }, outputSchema: {} }],
    call: async (_id, _args, signal) => {
      entered();
      await new Promise(resolve => { signal.addEventListener('abort', () => { cancelled(); resolve(); }, { once: true }); });
      settled = true;
      return { callId: 'test', toolId: 'test.wait', status: 'completed', data: {}, evidence: [], artifacts: [], missing: [] };
    },
    close: async () => { closed = true; }
  };
  const wire = await connection(app);
  try {
    await wire.request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'external', version: '1' } }, 1);
    wire.send('notifications/initialized');
    await wire.request('tools/list', {}, 2);
    wire.send('tools/call', { name: 'ohmate_test_wait', arguments: {} }, 3);
    await started;
    wire.send('notifications/cancelled', { requestId: 3 });
    await cancellation;
  } finally { await wire.close(); }
  assert.equal(settled, true); assert.equal(closed, true);
  assert.ok(!wire.messages.some(message => message.id === 3));
});

test('oversized / non-UTF8 stdio input fails closed without touching the application', async () => {
  for (const bytes of [Buffer.alloc(1024 * 1024 + 1, 65), Buffer.from([0xff, 10])]) {
    let closed = false;
    const wire = await connection({ catalog: async () => { throw Error('must not list'); },
      call: async () => { throw Error('must not call'); }, close: async () => { closed = true; } });
    const rejected = assert.rejects(wire.done, /MCP_(MESSAGE_LIMIT|UTF8)/);
    wire.input.write(bytes); wire.input.end();
    await rejected; assert.equal(closed, true);
  }
});

test('real subprocess exchanges only MCP messages and shuts down after stdin closes', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-server-wire-')));
  const child = spawn(process.execPath, [process.argv[1], '--serve-product', root], { stdio: ['pipe', 'pipe', 'pipe'] });
  const exit = once(child, 'exit');
  const messages = [], waiting = new Map();
  let buffer = '', stderr = '';
  child.stderr.on('data', bytes => { stderr += bytes; });
  child.stdout.on('data', bytes => {
    buffer += bytes;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const message = JSON.parse(buffer.slice(0, i)); buffer = buffer.slice(i + 1);
      messages.push(message); waiting.get(message.id)?.(message);
    }
  });
  const request = (method, params, id) => {
    const result = new Promise(resolve => waiting.set(id, resolve));
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params, id }) + '\n'); return result;
  };
  const timeout = setTimeout(() => child.kill('SIGKILL'), 8000);
  try {
    await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'node-client', version: '1' } }, 1);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const result = await request('tools/call', { name: 'ohmate_diagnostics_analyze', arguments: { text: 'Error: 201 Permission denied' } }, 2);
    assert.equal(result.result.structuredContent.status, 'completed');
    child.stdin.end();
    const [code] = await exit;
    assert.equal(code, 0, stderr);
    assert.ok(messages.every(message => message.jsonrpc === '2.0'));
    assert.equal(buffer, ''); assert.equal(stderr, '');
  } finally {
    clearTimeout(timeout);
    if (child.exitCode === null) { child.kill('SIGKILL'); await exit; }
    await fs.rm(root, { recursive: true, force: true });
  }
});
}
