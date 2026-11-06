import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import * as runtime from '../../agent-runtime/src/index.ts';
import { fileIdentity } from '../../toolchain/src/index.ts';

const projectRoot = path.resolve('packages/OHMateDebugKit');
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { if (e.code === 'ESRCH') return false; throw e; } };
if (process.argv.includes('--mcp-fixture')) {
  let buffer = '', revision = 1;
  const mode = process.argv.at(-1);
  const send = value => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n');
  process.stdin.on('data', chunk => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const message = JSON.parse(buffer.slice(0, i)); buffer = buffer.slice(i + 1);
      if (!message.method) continue;
      if (message.method === 'initialize') {
        if (mode === 'bad-json') { process.stdout.write('not json\n'); continue; }
        send({ id: message.id, result: { protocolVersion: mode === 'bad-version' ? '1999-01-01' : '2024-11-05',
          serverInfo: { name: mode === 'self' ? 'ohmate' : 'fixture', version: '1' }, capabilities: { tools: { listChanged: true }, resources: {} } } });
      } else if (message.method === 'tools/list') {
        send({ id: message.id, result: { tools: mode === 'empty' ? [] : [
          { name: 'echo', description: 'Echo', inputSchema: { type: 'object', additionalProperties: false,
            properties: { text: { type: revision === 1 ? 'string' : 'integer' } }, required: ['text'] },
          outputSchema: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } } },
          { name: 'unregistered', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
          { name: 'hang', inputSchema: { type: 'object' } }, { name: 'mutate', inputSchema: { type: 'object' } },
          { name: 'change', inputSchema: { type: 'object' } },
          ...(mode === 'lifecycle' ? [{ name: 'workspaceSymbol', inputSchema: {
            type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } }] : [])
        ] } });
      } else if (message.method === 'resources/list') {
        send({ id: message.id, result: { resources: [{ uri: 'file:///outside/secret', name: 'do not auto-read' }] } });
      } else if (message.method === 'tools/call') {
        const name = message.params.name;
        if (name === 'hang') continue;
        if (mode === 'disconnect') { process.exit(1); }
        if (name === 'change') { revision++; send({ method: 'notifications/tools/list_changed' }); }
        send({ id: message.id, result: { content: [{ type: 'text', text: String(message.params.arguments.text ?? name) }],
          structuredContent: name === 'echo' ? { text: mode === 'bad-output' ? 42 : message.params.arguments.text } : undefined } });
      }
    }
  });
  process.stdin.on('end', () => process.exit(0));
} else {
  async function registration(mode = 'normal', permissions = { echo: 'read', hang: 'read', change: 'read', mutate: 'build' }) {
    const executable = await fileIdentity(process.execPath), script = await fileIdentity(process.argv[1]);
    return { projectRoot, configRevision: 1, environment: { PATH: process.env.PATH ?? '', DEVECO_CLI_CPP_ENABLED: 'false' },
      config: { id: 'test', command: executable.realPath,
      args: [script.realPath, '--mcp-fixture', mode], enabled: true, executableHash: executable.hash, toolPermissions: permissions },
    files: [script] };
  }
  async function connect(mode, permissions) {
    assert.equal(typeof runtime.McpClient, 'function', 'MCP Client must be part of Runtime');
    return runtime.McpClient.connect(await registration(mode, permissions), AbortSignal.timeout(5000));
  }
  test('stdio initializes, lists namespaced schemas/resources and blocks unregistered readOnlyHint tools', async () => {
    const client = await connect('normal');
    const pid = client.pid;
    try {
      assert.equal(client.snapshot().tools.length, 5);
      assert.equal(client.snapshot().resources.length, 1);
      const registry = new runtime.ToolRegistry();
      client.register(registry);
      assert.ok(registry.catalog().some(tool => tool.id === 'mcp.test.echo'));
      assert.ok(!registry.catalog().some(tool => tool.id === 'mcp.test.unregistered'));
      const good = await registry.execute('good', 'mcp.test.echo', { text: 'verified' }, AbortSignal.timeout(5000));
      assert.equal(good.result.status, 'completed');
      assert.equal(good.result.data.result.structuredContent.text, 'verified');
      const wrong = await registry.execute('wrong', 'mcp.test.echo', { text: 42 }, AbortSignal.timeout(5000));
      assert.equal(wrong.result.error.code, 'TOOL_ARGUMENTS');
      const denied = await registry.execute('denied', 'mcp.test.mutate', {}, AbortSignal.timeout(5000));
      assert.equal(denied.result.error.code, 'TOOL_DENIED');
    } finally { await client.close(); }
    assert.equal(alive(pid), false);
  });
  test('MCP permission registration defaults to none and output schemas cannot be hidden', async () => {
    const denied = await connect('normal', {});
    try { const registry = new runtime.ToolRegistry(); denied.register(registry); assert.deepEqual(registry.catalog(), []); }
    finally { await denied.close(); }
    const invalid = await connect('bad-output');
    try {
      const registry = new runtime.ToolRegistry(); invalid.register(registry);
      const result = await registry.execute('bad', 'mcp.test.echo', { text: 'ok' }, AbortSignal.timeout(5000));
      assert.equal(result.result.status, 'failed');
      assert.match(result.result.error.code, /MCP_OUTPUT/);
    } finally { await invalid.close(); }
  });
  test('schema change invalidates the old Turn snapshot until an explicit refresh and new registry', async () => {
    const client = await connect('normal');
    try {
      const registry = new runtime.ToolRegistry(); client.register(registry);
      const before = client.snapshot().identity;
      await registry.execute('change', 'mcp.test.change', {}, AbortSignal.timeout(5000));
      assert.equal((await registry.execute('stale', 'mcp.test.echo', { text: 'old' }, AbortSignal.timeout(5000))).result.error.code, 'MCP_CATALOG_STALE');
      await client.refresh(AbortSignal.timeout(5000));
      assert.notEqual(client.snapshot().identity, before);
      assert.equal((await registry.execute('old-registry', 'mcp.test.echo', { text: 'old' }, AbortSignal.timeout(5000))).result.error.code, 'MCP_CATALOG_STALE');
    } finally { await client.close(); }
  });
  test('cancellation closes the service before returning and rejects late/repeated calls', async () => {
    const client = await connect('normal'), pid = client.pid;
    try {
      const registry = new runtime.ToolRegistry(); client.register(registry);
      await assert.rejects(registry.execute('cancel', 'mcp.test.hang', {}, AbortSignal.timeout(25)), /Timeout|abort/i);
      await registry.drain();
      assert.equal(alive(pid), false);
      assert.equal(client.state, 'closed');
    } finally { await client.close(); }
  });
  test('initialization failures, self-loops and disconnection fail independently without a false empty catalog', async () => {
    for (const mode of ['bad-json', 'bad-version', 'self'])
      await assert.rejects(connect(mode), /MCP_(JSON|VERSION|SELF_LOOP)/);
    const empty = await connect('empty');
    try { assert.equal(empty.snapshot().tools.length, 0); assert.equal(empty.state, 'ready'); }
    finally { await empty.close(); }
    const child = await connect('disconnect');
    try {
      const registry = new runtime.ToolRegistry(); child.register(registry);
      const result = await registry.execute('disconnected', 'mcp.test.echo', { text: 'x' }, AbortSignal.timeout(5000));
      assert.equal(result.result.status, 'failed'); assert.match(result.result.error.code, /MCP_DISCONNECTED/);
    } finally { await child.close(); }
  });
  test('disabled configurations and modified executables never start', async () => {
    for (const patch of [{ enabled: false }, { executableHash: '0'.repeat(64) }]) {
      const options = await registration();
      await assert.rejects(runtime.McpClient.connect({ ...options, config: { ...options.config, ...patch } }, AbortSignal.timeout(5000)),
        /MCP_(DISABLED|IDENTITY)/);
    }
  });
  test('enabling DevEco metadata cannot start its dependency/sync pipeline without a bound approval', async () => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-mcp-permission-'));
    let manager;
    try {
      const store = new runtime.ConfigStore(temp), config = await store.read();
      await store.update(0, { ...config, enabledMcpServers: ['deveco'] });
      const options = await registration();
      manager = new runtime.McpManager(temp, async () => ({ ...options, projectRoot: temp,
        config: { ...options.config, id: 'deveco' } }));
      const registry = new runtime.ToolRegistry({ policy: new runtime.ApprovalPolicy(), locks: new runtime.ResourceLocks(temp) });
      await manager.configure(registry, AbortSignal.timeout(5000));
      assert.equal(manager.status().servers.length, 0);
      const request = await registry.execute('connect', 'mcp.deveco.connect', {}, AbortSignal.timeout(5000));
      assert.equal(request.result.status, 'requiresApproval');
      assert.equal(manager.status().servers.length, 0);
      assert.ok(registry.catalog().find(tool => tool.id === 'mcp.deveco.connect').resourceLocks.includes('toolchain'));
    } finally { await manager?.close(); await fs.rm(temp, { recursive: true, force: true }); }
  });
  test('DevEco rejects extra parameters, escaped paths and C++ and detects a source change during LSP calls', async () => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-mcp-source-'));
    try {
      await fs.writeFile(path.join(temp, 'source.ets'), 'const count: number = 1;');
      const snapshot = await runtime.validateDevEcoArguments(temp, 'documentSymbol', { file: 'source.ets' });
      await snapshot.verify();
      await fs.writeFile(path.join(temp, 'source.ets'), 'const count: number = 2;');
      await assert.rejects(snapshot.verify(), /MCP_SOURCE_CHANGED/);
      await assert.rejects(runtime.validateDevEcoArguments(temp, 'documentSymbol', { file: '../source.ets' }), /PATH_DENIED/);
      await assert.rejects(runtime.validateDevEcoArguments(temp, 'documentSymbol', { file: 'native.cpp' }), /MCP_LANGUAGE_UNVERIFIED/);
      await assert.rejects(runtime.validateDevEcoArguments(temp, 'documentSymbol', { file: 'source.ets', approved: true }), /MCP_ARGUMENT_UNVERIFIED/);
    } finally { await fs.rm(temp, { recursive: true, force: true }); }
  });
  test('approved initialization enables calls and disabling a live source closes its process', async () => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-mcp-lifecycle-'));
    let manager;
    try {
      const store = new runtime.ConfigStore(temp), config = await store.read();
      const saved = await store.update(0, { ...config, enabledMcpServers: ['deveco'] });
      const options = await registration('lifecycle', { workspaceSymbol: 'read', echo: 'read' });
      manager = new runtime.McpManager(temp, async () => ({ ...options, projectRoot: temp,
        config: { ...options.config, id: 'deveco' } }));
      const policy = new runtime.ApprovalPolicy(), locks = new runtime.ResourceLocks(temp);
      const registry = new runtime.ToolRegistry({ policy, locks, onApproval: request => policy.respond(request.id, 'approve') });
      await manager.configure(registry, AbortSignal.timeout(5000));
      const started = await registry.execute('approved', 'mcp.deveco.connect', {}, AbortSignal.timeout(5000));
      assert.equal(started.result.status, 'completed', JSON.stringify(started.result));
      // The next tool assembly exposes manifest-declared MCP tools directly to the Agent.
      const next = new runtime.ToolRegistry({ policy, locks });
      await manager.configure(next, AbortSignal.timeout(5000));
      assert.ok(next.catalog().some(tool => tool.id === 'mcp.deveco.echo'), 'connected MCP tools are registered');
      assert.ok(!next.catalog().some(tool => tool.id === 'mcp.deveco.unregistered'), 'undeclared MCP tools stay hidden');
      const identity = started.result.data.catalog.identity;
      const result = await registry.execute('query', 'mcp.call',
        { serverId: 'deveco', tool: 'echo', catalogIdentity: identity, arguments: { text: 'ready' } }, AbortSignal.timeout(5000));
      assert.equal(result.result.status, 'completed');
      await store.update(saved.revision, { ...saved, enabledMcpServers: [] });
      await manager.reconcile();
      assert.equal(manager.status().servers.length, 0);
      assert.equal((await registry.execute('closed', 'mcp.call',
        { serverId: 'deveco', tool: 'echo', catalogIdentity: identity, arguments: { text: 'late' } }, AbortSignal.timeout(5000))).result.error.code, 'MCP_NOT_READY');
      const lease = await locks.acquire(['toolchain'], AbortSignal.timeout(5000)); await lease.release();
    } finally { await manager?.close(); await fs.rm(temp, { recursive: true, force: true }); }
  });
  test('installed external MCP needs explicit source enabling and startup approval, then only registered tools are callable', async () => {
    const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-extension-mcp-')));
    let manager;
    try {
      const registered = await registration('normal', { echo: 'read' });
      const bundle = { schemaVersion: 1, manifest: { schemaVersion: 1, id: 'mcp-fixture', version: '0.1.0',
        name: 'MCP protocol fixture', source: 'validation:process', license: 'MIT', skills: [], tools: [],
        mcpServers: [{ ...registered.config, enabled: false }] }, files: {} };
      const extensions = new runtime.ExtensionStore(temp);
      await extensions.install(await extensions.preview(bundle, []), AbortSignal.timeout(5000));
      const config = new runtime.ConfigStore(temp), initial = await config.read();
      const enabled = await config.update(0, { ...initial, enabledMcpServers: ['test'], enabledExtensions: ['mcp-fixture'] });
      manager = new runtime.McpManager(temp);
      const policy = new runtime.ApprovalPolicy(), locks = new runtime.ResourceLocks(temp);
      const pending = new runtime.ToolRegistry({ policy, locks });
      await manager.configure(pending, AbortSignal.timeout(5000));
      const start = await pending.execute('pending', 'mcp.test.connect', {}, AbortSignal.timeout(5000));
      assert.equal(start.result.status, 'requiresApproval', JSON.stringify(start.result));
      assert.equal(manager.status().servers.length, 0);
      const approved = new runtime.ToolRegistry({ policy, locks, onApproval: request => policy.respond(request.id, 'approve') });
      await manager.configure(approved, AbortSignal.timeout(5000));
      assert.equal((await approved.execute('start', 'mcp.test.connect', {}, AbortSignal.timeout(5000))).result.status, 'completed');
      const snapshot = manager.status().servers[0].catalog;
      const result = await approved.execute('echo', 'mcp.call', {
        serverId: 'test', tool: 'echo', catalogIdentity: snapshot.identity, arguments: { text: 'installed' }
      }, AbortSignal.timeout(5000));
      assert.equal(result.result.status, 'completed', JSON.stringify(result.result));
      assert.equal(result.result.data.result.structuredContent.text, 'installed');
      await config.update(enabled.revision, { ...enabled, enabledExtensions: [] });
      await manager.reconcile();
      assert.equal(manager.status().servers.length, 0);
      policy.close();
    } finally { await manager?.close(); await fs.rm(temp, { recursive: true, force: true }); }
  });
  test('external MCP cannot use Node eval or preload flags as a shell/script escape', async () => {
    const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-mcp-no-eval-')));
    let manager;
    try {
      const registered = await registration('normal', {});
      const extensions = new runtime.ExtensionStore(temp), config = new runtime.ConfigStore(temp);
      await config.update(0, { ...await config.read(), enabledMcpServers: ['test'], enabledExtensions: ['mcp-fixture'] });
      for (const [i, args] of [['-e', 'process.exit(99)'], [...registered.config.args, '--import=unknown']].entries()) {
        const bundle = { schemaVersion: 1, manifest: { schemaVersion: 1, id: 'mcp-fixture', version: `0.1.${i}`,
          name: 'MCP protocol fixture', source: 'validation:process', license: 'MIT', skills: [], tools: [],
          mcpServers: [{ ...registered.config, args, enabled: false }] }, files: {} };
        await extensions.install(await extensions.preview(bundle, []), AbortSignal.timeout(5000));
        manager = new runtime.McpManager(temp);
        const registry = new runtime.ToolRegistry();
        await manager.configure(registry, AbortSignal.timeout(5000));
        assert.ok(!registry.catalog().some(tool => tool.id === 'mcp.test.connect'));
        assert.equal(manager.status().failures[0].error, 'MCP_EXECUTABLE_UNVERIFIED');
        assert.equal(manager.status().servers.length, 0);
        await manager.close();
      }
    } finally { await manager?.close(); await fs.rm(temp, { recursive: true, force: true }); }
  });
  if (process.argv.includes('--live-mcp')) test('installed DevEco stdio MCP initializes with C++ disabled and exposes its actual catalog', async () => {
    const registration = await runtime.prepareDevEcoMcp(projectRoot, AbortSignal.timeout(20000));
    assert.equal(registration.environment.DEVECO_CLI_CPP_ENABLED, 'false');
    const client = await runtime.McpClient.connect(registration, AbortSignal.timeout(30000));
    const pid = client.pid;
    try {
      await runtime.waitDevEcoReady(client, AbortSignal.timeout(45000));
      const snapshot = client.snapshot();
      assert.ok(snapshot.tools.length);
      const registry = new runtime.ToolRegistry(); client.register(registry);
      const result = await registry.execute('live-symbols', 'mcp.deveco.documentSymbol',
        { file: 'entry/src/main/ets/entryability/EntryAbility.ets' }, AbortSignal.timeout(30000));
      console.log(JSON.stringify({ server: snapshot.server, protocolVersion: snapshot.protocolVersion,
        tools: snapshot.tools.map(tool => tool.name), status: result.result.status,
        inputIdentity: result.result.data?.inputIdentity, missing: result.result.missing }));
      assert.equal(result.result.status, 'completed');
      assert.match(JSON.stringify(result.result.data), /EntryAbility/);
    } finally { await client.close(); }
    assert.equal(alive(pid), false);
  });
}
