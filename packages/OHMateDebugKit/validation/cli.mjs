import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { PassThrough } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { ConfigStore, defaultConfig, ProjectRuntime } from '../../agent-runtime/src/index.ts';
import { KnowledgeIndex } from '../../core/src/index.ts';
import { contentHash, EventCursor, validateRuntimeMessage } from '../../contracts/src/index.ts';
import { buildBuiltinSkills } from '../../agent-integrations/src/skills.mjs';
const { build } = createRequire(path.resolve('package.json'))('esbuild');
const source = path.resolve('packages/cli/src/main.ts');
const test = process.argv.includes('--live-cli') ? () => {} : nodeTest;

async function environment() {
  assert.ok(await fs.stat(source).catch(() => null), 'CLI must have a runnable product entry');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-cli-')));
  const assets = path.join(root, 'assets');
  await fs.mkdir(assets);
  const entry = path.join(assets, 'ohmate.mjs'), api = path.join(assets, 'api.mjs');
  for (const [input, outfile] of [[source, entry], ['packages/cli/src/index.ts', api]]) {
    await build({ entryPoints: [input], outfile, bundle: true, platform: 'node', format: 'esm', target: 'node22',
      banner: { js: 'import { createRequire as __r } from "node:module"; const require = __r(import.meta.url);' } });
  }
  const text = '# Offline document\nPermission error 201 belongs to the calling API.';
  await fs.writeFile(path.join(assets, 'knowledge.json.gz'), gzipSync(JSON.stringify({
    schemaVersion: '1.0', sources: [{ paths: ['official/offline.md'], kind: 'reference', text, hash: contentHash(text) }]
  })));
  await fs.writeFile(path.join(assets, 'skills.json'), JSON.stringify(await buildBuiltinSkills(
    'packages/agent-integrations/resources/skills', '0.1.0')));
  const children = new Set();
  const launch = args => {
    const child = spawn(process.execPath, [entry, ...args], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
    children.add(child);
    let stdout = '', stderr = '';
    child.stdout.on('data', bytes => { stdout += bytes; });
    child.stderr.on('data', bytes => { stderr += bytes; });
    const done = once(child, 'close').then(([code, signal]) => {
      children.delete(child); return { code, signal, stdout, stderr };
    });
    return { child, done };
  };
  const command = async (args, stdin = '') => {
    const call = launch(args);
    call.child.stdin.end(stdin);
    const result = await call.done;
    return { ...result, value: JSON.parse(result.stdout) };
  };
  return { root, assets, entry, api, launch, command, async close() {
    for (const child of children) child.kill('SIGTERM');
    await Promise.all([...children].map(child => once(child, 'close')));
    await fs.rm(root, { force: true, recursive: true });
  } };
}

test('CLI help, validation and offline documents do not require a HarmonyOS project or SDK', async () => {
  const env = await environment();
  try {
    const help = await env.command(['--help', '--format', 'json']);
    assert.equal(help.code, 0); assert.ok(help.value.data.commands.some(c => c.startsWith('serve mcp')));
    const version = await env.command(['--version', '--format', 'json']);
    assert.equal(version.value.data.version, '0.1.0');
    for (const args of [['doctor', '--yes'], ['docs', 'search', 'x', '--approved', 'true'],
      ['sync', '--project', env.root, '--project', env.root], ['build', '--mode', 'invalid']]) {
      const result = await env.command([...args, '--format', 'json']);
      assert.equal(result.code, 1); assert.equal(result.value.code, 'CLI_ARGUMENT');
    }
    const catalog = await env.command(['docs', 'catalog', '--format', 'json']);
    assert.equal(catalog.code, 0);
    const read = await env.command(['docs', 'read', catalog.value.data.data.items[0].id, '--format', 'json']);
    assert.equal(read.code, 0); assert.match(JSON.stringify(read.value.data), /Permission error 201/);
    await fs.unlink(path.join(env.assets, 'knowledge.json.gz'));
    assert.equal((await env.command(['--help', '--format', 'json'])).code, 0);
    const missing = await env.command(['docs', 'search', 'permission', '--format', 'json']);
    assert.equal(missing.code, 2); assert.equal(missing.value.code, 'KNOWLEDGE_UNAVAILABLE');
  } finally { await env.close(); }
});

test('CLI stdin logs retain caller provenance, input bounds and deterministic missing evidence', async () => {
  const env = await environment();
  try {
    const text = 'Error: 201 Permission denied';
    const result = await env.command(['analyze', '--input', '-', '--kind', 'diagnostics', '--format', 'json'], text);
    assert.equal(result.code, 0);
    assert.ok(result.value.data.evidence.some(e => e.source === 'external-input' && e.contentHash === contentHash(text)));
    const huge = await env.command(['analyze', '--input', '-', '--format', 'json'], 'x'.repeat(33000));
    assert.equal(huge.code, 1); assert.equal(huge.value.code, 'CLI_INPUT_LIMIT');
    const invalid = await env.command(['analyze', '--input', '-', '--format', 'json'], Buffer.from([0xff]));
    assert.equal(invalid.value.code, 'CLI_INPUT_UTF8');
    const scan = await env.command(['scan', '--project', env.root, '--format', 'json']);
    assert.equal(scan.code, 2); assert.notEqual(scan.value.status, 'completed');
    const model = await env.command(['agent', '--prompt', 'Explain this error', '--format', 'json']);
    assert.equal(model.code, 2); assert.equal(model.value.code, 'MODEL_REQUIRED');
  } finally { await env.close(); }
});
test('CLI exposes unified task report projection and text output without changing exit codes', async () => {
  const env = await environment();
  try {
    const log = 'Reason: TypeError\nError message: Cannot read property name of undefined\nStacktrace:\n at render (page.ets:12:1)\n';
    const crash = await env.command(['analyze', '--input', '-', '--format', 'json'], log);
    assert.ok(crash.value.report, JSON.stringify(crash.value).slice(0, 1500));
    assert.equal(crash.value.report.schemaVersion, 'ohmate.task-report/1.0');
    assert.equal(crash.value.report.kind, 'crash');
    assert.equal(crash.value.task, crash.value.report.taskId);
    assert.equal(crash.value.spec.taskId, crash.value.report.taskId);
    assert.match(crash.value.specHash, /^[a-f0-9]{64}$/);
    assert.equal(crash.value.spec.kind, 'crash');
    assert.ok(crash.value.spec.inputs.some(input => input.role === 'log' && input.ref === 'inline-text'));
    assert.ok(crash.value.spec.scope.projectId);
    assert.ok(crash.value.coverage && Number.isInteger(crash.value.coverage.checked) && Number.isInteger(crash.value.coverage.total));
    assert.ok(Array.isArray(crash.value.findings));
    assert.equal(crash.value.verified, false);
    assert.equal(crash.value.report.verification.status, 'not-run');
    const summary = await env.command(['report', 'summary', '--input', '-', '--format', 'json'],
      JSON.stringify(crash.value.data.data));
    assert.equal(summary.code, 0);
    assert.equal(summary.value.report.schemaVersion, 'ohmate.task-report/1.0');
    assert.equal(summary.value.report.kind, 'crash');
    assert.match(summary.value.specHash, /^[a-f0-9]{64}$/);
    const call = env.launch(['analyze', '--input', '-', '--format', 'text']);
    call.child.stdin.end(log);
    const text = await call.done;
    assert.equal(text.code, crash.code);
    assert.match(text.stdout, /OHMate CLI/);
    assert.match(text.stdout, /覆盖：/);
    assert.match(text.stdout, /复验：未复验/);
  } finally { await env.close(); }
});
test('CLI exposes structured fault rules without a corpus or SDK', async () => {
  const env = await environment();
  try {
    await fs.unlink(path.join(env.assets, 'knowledge.json.gz'));
    const catalog = await env.command(['rules', 'catalog', '--limit', '3']);
    assert.equal(catalog.code, 0);
    assert.equal(catalog.value.data.data.items.length, 3);
    const item = catalog.value.data.data.items[0];
    const read = await env.command(['rules', 'read', item.id, '--hash', item.sourceHash]);
    assert.equal(read.code, 0);
    assert.equal(read.value.data.data.rule.id, item.id);
    const stale = await env.command(['rules', 'read', item.id, '--hash', '0'.repeat(64)]);
    assert.notEqual(stale.code, 0);
  } finally { await env.close(); }
});

function bundle() {
  return { schemaVersion: 1, manifest: { schemaVersion: 1, id: 'cli-fixture', version: '1.0.0',
    name: 'CLI fixture', source: 'local validation', license: 'Apache-2.0', skills: [], mcpServers: [], tools: [] },
  files: { 'README.md': 'Owned extension data.' } };
}
test('CLI preview and piped --apply never install or self-approve', async () => {
  const env = await environment();
  try {
    const file = path.join(env.root, 'extension.json');
    await fs.writeFile(file, JSON.stringify(bundle()));
    const preview = await env.command(['plugins', 'install', file, '--format', 'json']);
    assert.equal(preview.code, 2); assert.equal(preview.value.code, 'REQUIRES_APPROVAL');
    assert.equal(preview.value.data.plan.bundle.manifest.id, 'cli-fixture');
    assert.equal(await fs.stat(path.join(env.root, '.ohmate')).catch(() => null), null);
    const piped = await env.command(['plugins', 'install', file, '--apply', '--format', 'json'], 'approve\n');
    assert.equal(piped.code, 2); assert.equal(piped.value.status, 'requiresApproval');
    const listing = await env.command(['plugins', 'list', '--format', 'json']);
    assert.deepEqual(listing.value.data.extensions, {});
  } finally { await env.close(); }
});

test('runtime commands inspect empty stores and require a specific offline package before approval', async () => {
  const env = await environment();
  try {
    const result = await env.command(['runtime', 'check', '--home', env.root]);
    assert.equal(result.code, 0);
    assert.equal(result.value.data.active, null);
    const missing = await env.command(['runtime', 'install', env.assets, '--home', env.root]);
    assert.equal(missing.value.code, 'CLI_ARGUMENT');
    const removed = await env.command(['runtime', 'remove', '--home', env.root, '--apply'], '{"approved":true}\n');
    assert.equal(removed.code, 2);
    await assert.rejects(fs.stat(path.join(env.root, '.ohmate/runtime')), { code: 'ENOENT' });
  } finally { await env.close(); }
});

test('evolution CLI lists local candidates and never enables improvement from piped approval', async () => {
  const env = await environment();
  try {
    const list = await env.command(['evolution', 'list']);
    assert.equal(list.code, 0);
    assert.equal(list.value.data.enabled, false);
    const preview = await env.command(['evolution', 'enable', '--apply'], 'approve\n');
    assert.equal(preview.code, 2);
    assert.equal(preview.value.data.plan.request.action, 'enable');
    assert.equal((await env.command(['evolution', 'list'])).value.data.enabled, false);
    assert.equal((await env.command(['evolution', 'extract', '--thread', 'x', '--turn', 'y',
      '--target', 'memory', '--name', 'test', '--trigger', 'test'])).value.code, 'EVOLUTION_DISABLED');
  } finally { await env.close(); }
});

test('init previews exactly one selected host and preserves configuration until real approval', async () => {
  const env = await environment();
  try {
    const result = await env.command(['init', '--skill', '--agent', 'codex', '--project', env.root, '--apply']);
    assert.equal(result.code, 2); assert.equal(result.value.code, 'REQUIRES_APPROVAL');
    assert.equal(result.value.data.plan.targets.length, 8);
    assert.equal(await fs.stat(path.join(env.root, '.agents')).catch(() => null), null);
    const mcp = await env.command(['init', '--mcp', '--agent', 'codex', '--project', env.root]);
    assert.equal(mcp.code, 2); assert.match(mcp.value.data.plan.inserted, /\[mcp_servers\.ohmate\]/);
    assert.equal(await fs.stat(path.join(env.root, '.codex')).catch(() => null), null);
    const qoder = await env.command(['init', '--plugin', '--agent', 'qoder', '--path', path.join(env.root, 'qoder')]);
    assert.equal(qoder.code, 2);
    assert.ok(qoder.value.data.plan.bundle.files['.qoder-plugin/plugin.json']);
    const generic = await env.command(['init', '--mcp', '--path', path.join(env.root, 'generic')]);
    assert.equal(generic.code, 2);
    for (const args of [['init', '--mcp', '--skill', '--agent', 'codex'],
      ['init', '--plugin', '--agent', 'codex']]) {
      assert.equal((await env.command(args)).code, 1);
    }
    const missingPath = await env.command(['init', '--skill', '--agent', 'trae']);
    assert.equal(missingPath.code, 2); assert.equal(missingPath.value.code, 'HOST_PATH_REQUIRED');
  } finally { await env.close(); }
});

test('configuration CLI rejects stale revisions and keeps secrets out of text output', async () => {
  const env = await environment();
  try {
    const config = defaultConfig();
    config.memory.text = 'password=super-secret-fixture';
    // Existing on-disk legacy private text must be preserved; new edits now reject this content.
    await fs.mkdir(path.join(env.root, '.ohmate/agent'), { recursive: true });
    await fs.writeFile(path.join(env.root, '.ohmate/agent/config.json'), JSON.stringify(config));
    await new ConfigStore(env.root).read();
    const input = path.join(env.root, 'candidate.json');
    await fs.writeFile(input, JSON.stringify(config));
    const stale = await env.command(['config', 'update', '--input', input, '--revision', '0', '--format', 'json']);
    assert.equal(stale.value.code, 'CONFIG_CONFLICT');
    const call = env.launch(['config', 'show', '--format', 'text']); call.child.stdin.end();
    const text = await call.done;
    assert.equal(text.code, 0);
    assert.ok(!text.stdout.includes('super-secret-fixture'), 'text mode must use the same redaction boundary as JSON');
    assert.equal((await new ConfigStore(env.root).read()).memory.text, 'password=super-secret-fixture');
  } finally { await env.close(); }
});

test('real CLI exposes current context metadata and never approves a piped review', async () => {
  const env = await environment();
  try {
    const store = new ConfigStore(env.root);
    const config = await store.update(0, { ...defaultConfig(), memory: { text: '工程约定', enabled: true } });
    const show = await env.command(['memory', 'show', '--format', 'json']);
    assert.equal(show.code, 0);
    assert.equal(show.value.data.contexts.memory.status, 'active');
    assert.equal(show.value.data.memory.metadata.version, 1);
    const plan = await env.command(['memory', 'review', 'memory', '--revision', '1', '--apply', '--format', 'json']);
    assert.equal(plan.code, 2);
    assert.equal(plan.value.code, 'REQUIRES_APPROVAL');
    assert.equal(plan.value.data.plan.before.text, '工程约定');
    assert.deepEqual(await store.read(), config);
    assert.equal((await env.command(['memory', 'review', 'other', '--format', 'json'])).value.code, 'CLI_ARGUMENT');
  } finally { await env.close(); }
});

test('real pseudo-terminal can approve a specific action without writing approval on stdout', async () => {
  const env = await environment();
  try {
    const file = path.join(env.root, 'extension.json');
    await fs.writeFile(file, JSON.stringify(bundle()));
    const script = `import os,pty,subprocess,sys,select,re,time
master,slave=pty.openpty()
p=subprocess.Popen([sys.argv[1],sys.argv[2],"plugins","install",sys.argv[3],"--project",sys.argv[4],"--apply","--format","json"],stdin=slave,stderr=slave,stdout=subprocess.PIPE)
os.close(slave)
data=b""
deadline=time.monotonic()+15
try:
 while p.poll() is None and time.monotonic()<deadline:
  ready,_,_=select.select([master],[],[],0.2)
  if ready:
   try: data+=os.read(master,65536)
   except OSError: break
   match=re.search(rb"approve ([a-f0-9-]{36})",data)
   if match:
    os.write(master,b"approve "+match.group(1)+b"\\n")
    data=b""
 if p.poll() is None: p.wait(timeout=5)
 sys.stdout.buffer.write(p.stdout.read())
 sys.exit(p.returncode)
finally:
 if p.poll() is None: p.terminate();p.wait(timeout=5)
 os.close(master)
`;
    const child = spawn('python3', ['-c', script, process.execPath, env.entry, file, env.root], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', bytes => { stdout += bytes; }); child.stderr.on('data', bytes => { stderr += bytes; });
    const [code] = await once(child, 'close');
    assert.equal(code, 0, stderr);
    const result = JSON.parse(stdout);
    assert.equal(result.status, 'completed'); assert.ok(result.data.extensions['cli-fixture']);
  } finally { await env.close(); }
});

test('TTY approval is bound to the pending action; install, enable, disable and remove use shared stores', async () => {
  const env = await environment();
  try {
    const { runCli } = await import(pathToFileURL(env.api));
    const file = path.join(env.root, 'extension.json');
    await fs.writeFile(file, JSON.stringify(bundle()));
    async function interactive(args, approve = true) {
      const input = new PassThrough(), output = new PassThrough(), error = new PassThrough();
      input.isTTY = true; error.isTTY = true;
      let stdout = '', stderr = '', supplied = false;
      output.on('data', bytes => { stdout += bytes; });
      error.on('data', bytes => {
        stderr += bytes;
        const match = /approve ([a-f0-9-]{36})/.exec(stderr);
        if (match && !supplied) {
          supplied = true; input.write('approve wrong-id\n');
          input.write(`${approve ? 'approve' : 'reject'} ${match[1]}\n`);
        }
      });
      const code = await runCli([...args, '--project', env.root, '--apply', '--format', 'json'],
        { input, output, error, signal: AbortSignal.timeout(10000) },
        { resources: env.assets, workerEntry: pathToFileURL(env.entry) });
      input.end();
      return { code, value: JSON.parse(stdout), stderr };
    }
    const rejected = await interactive(['plugins', 'install', file], false);
    assert.notEqual(rejected.code, 0);
    assert.deepEqual((await env.command(['plugins', 'list', '--format', 'json'])).value.data.extensions, {});
    const installed = await interactive(['plugins', 'install', file]);
    assert.equal(installed.code, 0);
    assert.ok(installed.value.data.extensions['cli-fixture']);
    assert.ok(!(await new ConfigStore(env.root).read()).enabledExtensions.includes('cli-fixture'));
    assert.equal((await interactive(['plugins', 'enable', 'cli-fixture'])).code, 0);
    assert.ok((await new ConfigStore(env.root).read()).enabledExtensions.includes('cli-fixture'));
    assert.equal((await interactive(['plugins', 'disable', 'cli-fixture'])).code, 0);
    assert.equal((await interactive(['plugins', 'remove', 'cli-fixture'])).code, 0);
    assert.deepEqual((await env.command(['plugins', 'list', '--format', 'json'])).value.data.extensions, {});
    assert.equal((await interactive(['init', '--mcp', '--agent', 'codex'])).code, 0);
    const hostConfig = path.join(env.root, '.codex/config.toml');
    assert.match(await fs.readFile(hostConfig, 'utf8'), /\[mcp_servers\.ohmate\]/);
    assert.equal((await interactive(['init', '--mcp', '--agent', 'codex', '--remove'])).code, 0);
    assert.equal(await fs.stat(hostConfig).catch(() => null), null);
    assert.equal((await interactive(['init', '--skill', '--agent', 'codex'])).code, 0);
    assert.equal((await fs.readdir(path.join(env.root, '.agents/skills'))).length, 8);
    const store = new ConfigStore(env.root), config = await store.read();
    await store.update(config.revision, { ...config, memory: { text: 'TTY复核上下文', enabled: true } });
    assert.equal((await interactive(['memory', 'review', 'memory'], false)).code, 1);
    assert.equal((await store.read()).memory.metadata.version, 1);
    assert.equal((await interactive(['memory', 'review', 'memory'])).code, 0);
    assert.equal((await store.read()).memory.metadata.version, 2);
    assert.equal((await interactive(['evolution', 'enable'], false)).code, 1);
    assert.equal((await interactive(['evolution', 'enable'])).code, 0);
    await fs.writeFile(path.join(env.root, 'source.ts'), 'export const limit = 1;');
    const app = new ProjectRuntime(env.root);
    let calls = 0;
    try {
      const run = await app.run({ threadId: 'source-task', turnId: 'origin', generation: 1, inputHash: contentHash('origin') },
        { projectRoot: env.root, prompt: '读取约束' }, { knowledge: new KnowledgeIndex({ schemaVersion: '1.0', sources: [] }),
          model: { async complete(messages) {
            return calls++ === 0 ? { type: 'tool', text: '读取', tool: 'source.read', arguments: { path: 'source.ts' }, citations: [] } :
              { type: 'final', text: '先读取来源再判断约束。', tool: '', arguments: {},
                citations: [/工具观察 ([^\s]+) /.exec(messages.at(-1).content)[1]] };
          } } });
      assert.equal(run.status, 'completed');
    } finally { await app.close(); }
    const candidate = await interactive(['evolution', 'extract', '--thread', 'source-task', '--turn', 'origin',
      '--target', 'memory', '--name', '读取约束', '--trigger', '检查约束时']);
    assert.equal(candidate.code, 0, candidate.stderr);
    const id = candidate.value.data.data.candidates[0].id;
    assert.equal((await interactive(['evolution', 'activate', id])).code, 2);
    const replay = await interactive(['evolution', 'replay', id]);
    assert.equal(replay.code, 0, replay.stderr);
    assert.equal(replay.value.data.data.candidates[0].replay.status, 'passed');
    assert.equal((await interactive(['evolution', 'activate', id])).code, 0);
    assert.equal((await env.command(['evolution', 'list'])).value.data.candidates[0].status, 'active');
    assert.equal((await interactive(['evolution', 'withdraw', id])).code, 0);
    assert.equal((await interactive(['evolution', 'disable'])).code, 0);
  } finally { await env.close(); }
});

test('real CLI MCP entry emits only JSON-RPC and closes on EOF or SIGTERM', async () => {
  const env = await environment();
  try {
    for (const termination of ['EOF', 'SIGTERM']) {
      const { child, done } = env.launch(['serve', 'mcp']);
      const waiting = new Map();
      let buffer = '';
      child.stdout.on('data', bytes => {
        buffer += bytes;
        let i;
        while ((i = buffer.indexOf('\n')) >= 0) {
          const message = JSON.parse(buffer.slice(0, i)); buffer = buffer.slice(i + 1);
          assert.equal(message.jsonrpc, '2.0'); waiting.get(message.id)?.(message);
        }
      });
      const request = (id, method, params) => {
        const response = new Promise(resolve => waiting.set(id, resolve));
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); return response;
      };
      const init = await request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {},
        clientInfo: { name: 'validation-client', version: '1' } });
      assert.equal(init.result.serverInfo.name, 'ohmate-mcp-server');
      child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
      const result = await request(2, 'tools/call', { name: 'ohmate_skills_list', arguments: {} });
      assert.equal(result.result.structuredContent.data.length, 7);
      if (termination === 'EOF') child.stdin.end(); else child.kill('SIGTERM');
      const closed = await done;
      assert.equal(closed.code, termination === 'EOF' ? 0 : 130);
      assert.equal(closed.stderr, '');
    }
  } finally { await env.close(); }
});

test('CLI Agent events carry ordered identities, consume steer input and cancel active transport', async () => {
  const env = await environment();
  const received = [];
  let notify, hang = false;
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    received.push(JSON.parse(body)); notify?.();
    if (hang) return;
    await new Promise(resolve => setTimeout(resolve, 100));
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ choices: [{ finish_reason: 'stop',
      message: { content: JSON.stringify({ type: 'final', text: 'Finished with supplied context', tool: '', arguments: {}, citations: [] }) } }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const config = defaultConfig();
    config.models = [{ id: 'test', name: 'test', provider: { type: 'local', model: 'test',
      endpoint: `http://127.0.0.1:${server.address().port}/v1/chat/completions` } }];
    config.activeModelId = 'test';
    await new ConfigStore(env.root).update(0, config);
    const run = env.launch(['agent', '--prompt', 'Original request', '--events']);
    await new Promise(resolve => { if (received.length) resolve(); else notify = resolve; });
    run.child.stdin.write('{"type":"steer","text":"Supplement from user"}\n');
    const result = await run.done;
    assert.equal(result.code, 0, result.stderr);
    assert.equal(received.length, 2);
    assert.match(JSON.stringify(received[1].messages), /Supplement from user/);
    const messages = result.stdout.trim().split('\n').map(line => validateRuntimeMessage(line));
    const cursor = new EventCursor(messages[0].requestId, messages[0].identity);
    for (const message of messages.filter(m => m.messageType === 'event')) assert.equal(cursor.accept(message), true);
    assert.equal(messages.at(-1).messageType, 'result');
    hang = true; notify = undefined;
    const cancelled = env.launch(['agent', '--prompt', 'Cancel test', '--events']);
    await new Promise(resolve => { notify = resolve; });
    cancelled.child.kill('SIGINT');
    const stopped = await cancelled.done;
    assert.equal(stopped.code, 130);
    assert.equal(stopped.stdout.trim().split('\n').map(JSON.parse).at(-1).result.status, 'cancelled');
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await env.close(); }
});

if (process.argv.includes('--live-cli')) nodeTest('real CLI queries bundled corpus, discovers local tools and scans only the unique validation project', async () => {
  const env = await environment();
  const project = await fs.realpath('packages/OHMateDebugKit');
  const configBefore = await new ConfigStore(project).read();
  const threads = path.join(project, '.ohmate/agent/threads'), before = new Set(await fs.readdir(threads).catch(() => []));
  const callIds = new Set();
  try {
    await fs.copyFile('build/node/knowledge.json.gz', path.join(env.assets, 'knowledge.json.gz'));
    await fs.copyFile('build/node/hvigor-plugin.cjs', path.join(env.assets, 'hvigor-plugin.cjs'));
    const doctor = await env.command(['doctor', '--format', 'json']);
    assert.equal(doctor.code, 0, JSON.stringify(doctor.value));
    assert.equal(doctor.value.data.data.tools.cli.version, '1.3.5');
    const search = await env.command(['docs', 'search', 'ListItemGroup', '--format', 'json']);
    assert.equal(search.code, 0);
    const hit = search.value.data.data[0]; assert.ok(hit.documentId);
    const read = await env.command(['docs', 'read', hit.documentId, '--hash', hit.sourceHash, '--format', 'json']);
    assert.equal(read.code, 0); assert.equal(read.value.data.data.sourceHash, hit.sourceHash);
    for (const args of [
      ['scan', '--file', 'entry/src/main/ets/entryability/EntryAbility.ets'],
      ['scan'], ['build', '--product', 'default', '--mode', 'release']
    ]) {
      const response = await env.command([...args, '--project', project, '--format', 'json']);
      if (response.value.data?.callId) callIds.add(response.value.data.callId);
      if (args[0] === 'build') {
        assert.equal(response.value.code, 'REQUIRES_APPROVAL', JSON.stringify(response.value));
        assert.match(response.value.data.data.presentation.description, /default\/release/);
      } else {
        assert.ok([0, 2].includes(response.code), JSON.stringify(response.value));
        assert.ok(response.value.data.data.findings);
        assert.equal(response.value.data.error, undefined);
      }
      console.log(JSON.stringify({ command: args.join(' '), exit: response.code, status: response.value.status,
        findings: response.value.data.data.findings?.length }));
    }
    assert.deepEqual(await new ConfigStore(project).read(), configBefore, 'CLI selection must not persist into IDE preferences');
  } finally {
    for (const name of await fs.readdir(threads).catch(() => [])) {
      if (before.has(name) || !/^external-[a-f0-9-]{36}$|^cli-[a-f0-9-]{36}$/.test(name)) continue;
      const records = (await fs.readFile(path.join(threads, name, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
      if (records.length && records.every(record => callIds.has(`tool-${record.identity.turnId}`)))
        await fs.rm(path.join(threads, name), { force: true, recursive: true });
    }
    await env.close();
  }
});
