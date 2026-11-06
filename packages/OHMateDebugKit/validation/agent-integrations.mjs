import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import * as runtime from '../../agent-runtime/src/index.ts';
import * as adapters from '../../agent-integrations/src/hosts.ts';
import { buildBuiltinSkills } from '../../agent-integrations/src/skills.mjs';
import { stableHash } from '../../contracts/src/index.ts';
const signal = () => AbortSignal.timeout(10000);
const section = '# OHMate managed MCP begin\n[mcp_servers.ohmate]\ncommand = "/node"\nargs = ["/cli.mjs", "serve", "mcp"]\n# OHMate managed MCP end\n';
async function environment() {
  assert.equal(typeof runtime.HostConfigStore, 'function', 'shared host section transactions are required');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-host-config-')));
  await fs.mkdir(path.join(root, '.codex'));
  const file = path.join(root, '.codex/config.toml');
  return { root, file, store: new runtime.HostConfigStore(root),
    async close() { await fs.rm(root, { force: true, recursive: true }); } };
}
if (process.argv.includes('--crash-host')) {
  const root = process.argv.at(-2), point = process.argv.at(-1);
  const store = new runtime.HostConfigStore(root, { checkpoint: current => { if (point === current) process.exit(77); } });
  await store.apply(await store.preview(section.replace('/node', '/node-v2')), signal());
  process.exit(78);
} else {
test('external adapters share authored skills and emit host-native formats with exact argv, no auto hooks', async () => {
  assert.equal(typeof adapters.buildHostIntegration, 'function', 'host adapter builder is required');
  const built = await buildBuiltinSkills('packages/agent-integrations/resources/skills', '0.1.0');
  const input = { version: '0.1.0', projectRoot: '/project with spaces', node: '/node', cli: '/bin/ohmate.mjs', builtin: built };
  const codex = adapters.buildHostIntegration({ ...input, agent: 'codex', kind: 'skill' });
  assert.equal(codex.targets.length, 8);
  assert.ok(codex.targets.every(t => t.directory.startsWith('.agents/skills/ohmate-')));
  await runtime.validateBundle(codex.bundle);
  const qoder = adapters.buildHostIntegration({ ...input, agent: 'qoder', kind: 'plugin', output: '/export/qoder' });
  await runtime.validateBundle(qoder.bundle);
  const manifest = JSON.parse(qoder.bundle.files['.qoder-plugin/plugin.json']);
  assert.equal(manifest.name, 'ohmate'); assert.equal(manifest.hooks, undefined);
  const mcp = JSON.parse(qoder.bundle.files['.mcp.json']).mcpServers.ohmate;
  assert.deepEqual(mcp.args, ['/bin/ohmate.mjs', 'serve', 'mcp', '--project', '/project with spaces']);
  assert.equal(mcp.trust, undefined); assert.equal(mcp.alwaysAllow, undefined);
  assert.equal(Object.keys(qoder.bundle.files).filter(f => f.endsWith('SKILL.md')).length, 8);
  assert.ok(!JSON.stringify(qoder).includes('--yes'));
  const generic = adapters.buildHostIntegration({ ...input, agent: 'generic', kind: 'skill', output: '/export/my-skills' });
  await runtime.validateBundle(generic.bundle);
  assert.equal(generic.targets[0].directory, 'my-skills');
  const claude = adapters.buildHostIntegration({ ...input, agent: 'claude', kind: 'plugin', output: '/export/claude' });
  await runtime.validateBundle(claude.bundle);
  assert.ok(claude.bundle.files['.claude-plugin/plugin.json']);
  assert.ok(claude.bundle.files['.mcp.json']);
  assert.ok(claude.bundle.files['skills/ohmate-cli/SKILL.md']);
  const opencode = adapters.buildHostIntegration({ ...input, agent: 'opencode', kind: 'plugin', output: '/export/opencode' });
  await runtime.validateBundle(opencode.bundle);
  assert.equal(JSON.parse(opencode.bundle.files['opencode.json']).mcp.ohmate.type, 'local');
  assert.ok(opencode.bundle.files['skills/ohmate-cli/SKILL.md']);
  const trae = adapters.buildHostIntegration({ ...input, agent: 'trae', kind: 'plugin', output: '/export/trae' });
  await runtime.validateBundle(trae.bundle);
  assert.ok(trae.bundle.files['.trae/plugin.json']);
  assert.ok(trae.bundle.files['.trae/mcp.json']);
  assert.ok(trae.bundle.files['.trae/skills/ohmate-cli/SKILL.md']);
  assert.ok(trae.bundle.files['.trae/rules/ohmate.md']);
  assert.equal(trae.bundle.files['skills/ohmate-cli/SKILL.md'], trae.bundle.files['.trae/skills/ohmate-cli/SKILL.md']);
  const traeManifest = JSON.parse(trae.bundle.files['.codex-plugin/plugin.json']);
  assert.equal(traeManifest.name, 'ohmate');
  assert.equal(traeManifest.skills, './skills/');
  assert.equal(traeManifest.mcpServers, './.mcp.json');
  assert.equal(JSON.parse(trae.bundle.files['.mcp.json']).mcpServers.ohmate.type, 'stdio');
  assert.deepEqual(trae.next, ['trae-cli', 'plugin', 'install', '/export/trae']);
  const traeSkill = adapters.buildHostIntegration({ ...input, agent: 'trae', kind: 'skill', output: '/export/trae-skill' });
  await runtime.validateBundle(traeSkill.bundle);
  assert.ok(traeSkill.bundle.files['.codex-plugin/plugin.json']);
  assert.equal(traeSkill.bundle.files['.mcp.json'], undefined);
  assert.equal(JSON.parse(traeSkill.bundle.files['.codex-plugin/plugin.json']).mcpServers, undefined);
  assert.throws(() => adapters.buildHostIntegration({ ...input, agent: 'codex', kind: 'plugin' }), /HOST_TARGET/);
});
test('shared TOML preview is read-only and carries only owned diff; uninstall preserves unrelated comments and edits', async () => {
  const env = await environment();
  try {
    const original = '# user comment\r\nmodel = "other"\r\n[mcp_servers.existing]\r\ncommand = "existing"\r\n';
    await fs.writeFile(env.file, original);
    const plan = await env.store.preview(section);
    assert.ok(!JSON.stringify(plan).includes('existing'), 'full host configuration is not copied into plans or receipts');
    assert.equal(await fs.stat(path.join(env.root, '.ohmate')).catch(() => null), null);
    await env.store.apply(plan, signal());
    assert.ok((await fs.readFile(env.file, 'utf8')).startsWith(original));
    await fs.appendFile(env.file, '\n# user added\n[other]\nvalue = true\n');
    await env.store.apply(await env.store.preview(null), signal());
    assert.equal(await fs.readFile(env.file, 'utf8'), original + '\n# user added\n[other]\nvalue = true\n');
  } finally { await env.close(); }
});
test('duplicate, ambiguous, edited, linked or stale config cannot be overwritten', async () => {
  const env = await environment();
  try {
    for (const text of ['[mcp_servers.ohmate]\ncommand = "user"\n', '[mcp_servers."ohmate"]\ncommand = "user"\n',
      'mcp_servers = { ohmate = { command = "user" } }\n', 'mcp_servers.ohmate.command = "user"\n',
      'text = """\n[mcp_servers.fake]\n"""\n']) {
      await fs.writeFile(env.file, text);
      await assert.rejects(env.store.preview(section), /HOST_(CONFLICT|TOML_UNSUPPORTED)/);
      assert.equal(await fs.readFile(env.file, 'utf8'), text);
    }
    await fs.writeFile(env.file, '# before\n');
    const plan = await env.store.preview(section);
    await fs.appendFile(env.file, '# changed\n');
    await assert.rejects(env.store.apply(plan, signal()), /HOST_STALE/);
    const current = await env.store.preview(section);
    await assert.rejects(env.store.apply({ ...current, afterHash: stableHash('other') }, signal()), /HOST_STALE/);
    await env.store.apply(current, signal());
    await fs.appendFile(env.file, '[mcp_servers.ohmate.env]\nX = "Y"\n');
    await assert.rejects(env.store.preview(null), /HOST_CONFLICT/);
  } finally { await env.close(); }
});
test('new config can be removed exactly; owned edits and symlinks block installation and removal', async () => {
  const env = await environment();
  try {
    await env.store.apply(await env.store.preview(section), signal());
    await env.store.apply(await env.store.preview(null), signal());
    assert.equal(await fs.stat(env.file).catch(() => null), null);
    await fs.symlink(path.join(env.root, 'not-read'), env.file);
    await assert.rejects(env.store.preview(section), /SYMLINK/);
    await fs.unlink(env.file);
    await env.store.apply(await env.store.preview(section), signal());
    await fs.writeFile(env.file, section.replace('/node', '/user-node'));
    await assert.rejects(env.store.preview(null), /HOST_CONFLICT/);
  } finally { await env.close(); }
});
test('host config transaction recovers OS process death before and after commit without losing the user text', async () => {
  for (const point of ['intent', 'staged', 'target-written', 'committed']) {
    const env = await environment();
    try {
      await fs.writeFile(env.file, '# preserve\n');
      await env.store.apply(await env.store.preview(section), signal());
      const child = spawnSync(process.execPath, [process.argv[1], '--crash-host', env.root, point], { encoding: 'utf8', timeout: 10000 });
      assert.equal(child.status, 77, child.stderr);
      await assert.rejects(env.store.preview(section), /HOST_RECOVERY_REQUIRED/);
      await env.store.recover(signal());
      const expected = point === 'committed' ? section.replace('/node', '/node-v2') : section;
      assert.equal(await fs.readFile(env.file, 'utf8'), '# preserve\n' + expected);
      await env.store.recover(signal());
      const receipt = await env.store.list();
      assert.equal(receipt.section, expected);
      assert.deepEqual(await fs.readdir(path.dirname(env.file)), ['config.toml'], 'recovery removes its own staged shared-file bytes');
    } finally { await env.close(); }
  }
});
test('host transaction preserves file mode and refuses rollback over concurrent external changes', async () => {
  const env = await environment();
  try {
    await fs.writeFile(env.file, '# preserve\n', { mode: 0o640 });
    const faulty = new runtime.HostConfigStore(env.root, { checkpoint: async point => {
      if (point === 'target-written') {
        await fs.appendFile(env.file, '# concurrent user edit\n');
        throw Error('INJECTED_FAILURE');
      }
    } });
    await assert.rejects(faulty.apply(await faulty.preview(section), signal()), /HOST_RECOVERY_CONFLICT/);
    assert.match(await fs.readFile(env.file, 'utf8'), /concurrent user edit/);
    await assert.rejects(env.store.recover(signal()), /HOST_RECOVERY_CONFLICT/);
    assert.equal((await fs.stat(env.file)).mode & 0o777, 0o640);
  } finally { await env.close(); }
});
if (process.argv.includes('--live-codex-config')) test('installed Codex parses the generated MCP config without using personal configuration', async () => {
  const env = await environment();
  try {
    const version = spawnSync('codex', ['--version'], { encoding: 'utf8', timeout: 10000 });
    assert.equal(version.status, 0, version.stderr);
    await env.store.apply(await env.store.preview(adapters.codexMcpSection({
      node: process.execPath, cli: path.join(env.root, 'not-started.mjs'), projectRoot: env.root
    })), signal());
    const result = spawnSync('codex', ['mcp', 'get', 'ohmate', '--json'], {
      encoding: 'utf8', timeout: 10000, cwd: env.root, env: { ...process.env, CODEX_HOME: path.join(env.root, '.codex') }
    });
    assert.equal(result.status, 0, result.stderr);
    const server = JSON.parse(result.stdout);
    assert.equal(server.name, 'ohmate');
    assert.equal(server.transport.command, process.execPath);
    assert.deepEqual(server.transport.args, [path.join(env.root, 'not-started.mjs'), 'serve', 'mcp', '--project', env.root]);
    console.log(JSON.stringify({ host: version.stdout.trim(), parsed: true, started: false }));
  } finally { await env.close(); }
});
if (process.argv.includes('--live-codex-host')) test('installed Codex loads exported Skills and calls the packaged MCP without a model substitute', { timeout: 120000 }, async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-codex-host-')));
  const project = await fs.realpath('packages/OHMateDebugKit');
  const cli = await fs.realpath('build/node/ohmate.mjs');
  const home = path.join(root, 'codex-home');
  const threads = path.join(project, '.ohmate/agent/threads');
  const before = new Set(await fs.readdir(threads).catch(() => [])), callIds = new Set();
  let child, exited;
  const waiting = new Map();
  try {
    await fs.mkdir(home);
    const builtin = JSON.parse(await fs.readFile('build/node/skills.json', 'utf8'));
    const built = adapters.buildHostIntegration({ agent: 'codex', kind: 'skill', version: '0.1.0',
      projectRoot: root, node: process.execPath, cli, builtin });
    const store = new runtime.ExtensionStore(root);
    await store.apply(await store.preview(built.bundle, built.targets), AbortSignal.timeout(10000));
    await fs.writeFile(path.join(home, 'config.toml'),
      adapters.codexMcpSection({ node: process.execPath, cli, projectRoot: project }) +
      '\n[analytics]\nenabled = false\n');
    const version = spawnSync('codex', ['--version'], { encoding: 'utf8', timeout: 10000 });
    assert.equal(version.status, 0);
    child = spawn('codex', ['app-server', '--stdio'], {
      cwd: root, env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: os.tmpdir(), CODEX_HOME: home },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    exited = once(child, 'exit');
    let buffer = '', sequence = 0, stderr = '';
    child.stderr.on('data', bytes => { stderr = (stderr + bytes).slice(-8000); });
    child.stdout.on('data', bytes => {
      buffer += bytes;
      let offset;
      while ((offset = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, offset); buffer = buffer.slice(offset + 1);
        if (!line.trim()) continue;
        const message = JSON.parse(line);
        if (message.id !== undefined && waiting.has(message.id)) {
          const pending = waiting.get(message.id); waiting.delete(message.id); clearTimeout(pending.timer);
          if (message.error) pending.reject(Error(JSON.stringify(message.error)));
          else pending.resolve(message.result);
        }
      }
    });
    child.on('exit', () => {
      for (const pending of waiting.values()) { clearTimeout(pending.timer); pending.reject(Error('Codex exited: ' + stderr)); }
      waiting.clear();
    });
    const request = (method, params) => new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { waiting.delete(id); reject(Error('Codex timeout: ' + method)); }, 45000);
      waiting.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    });
    await request('initialize', { clientInfo: { name: 'ohmate_host_validation', version: '0.1.0' },
      capabilities: { experimentalApi: true } });
    child.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n');
    const listed = await request('skills/list', { cwds: [root], forceReload: true });
    const skills = listed.data.flatMap(item => item.skills).filter(skill => skill.name.startsWith('ohmate-'));
    assert.equal(skills.length, 8, JSON.stringify(listed));
    assert.ok(skills.every(skill => skill.enabled && skill.path.startsWith(root)));
    const thread = await request('thread/start', { cwd: root, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'untrusted' });
    const threadId = thread.thread.id;
    const inventory = await request('mcpServerStatus/list', { threadId });
    const server = inventory.data.find(item => item.name === 'ohmate');
    assert.ok(server?.tools?.ohmate_source_read, JSON.stringify(inventory));
    const sourcePath = 'entry/src/main/ets/entryability/EntryAbility.ets';
    const result = await request('mcpServer/tool/call', { threadId, server: 'ohmate', tool: 'ohmate_source_read',
      arguments: { path: sourcePath } });
    const response = result.structuredContent ?? JSON.parse(result.content.find(item => item.type === 'text').text);
    if (response.callId) callIds.add(response.callId);
    assert.equal(response.status, 'completed', JSON.stringify(result));
    const source = await fs.readFile(path.join(project, sourcePath), 'utf8');
    assert.equal(response.data.hash, (await import('../../contracts/src/index.ts')).contentHash(source));
    const command = await request('command/exec', { command: [process.execPath, cli, '--version'], cwd: root,
      sandboxPolicy: { type: 'readOnly' }, timeoutMs: 10000 });
    assert.equal(command.exitCode, 0, JSON.stringify(command));
    assert.match(command.stdout, /0\.1\.0/);
    console.log(JSON.stringify({ host: version.stdout.trim(), loadedSkills: skills.length, mcpTools: Object.keys(server.tools).length,
      sourceHashVerified: true, cliExecuted: true, modelTurnStarted: false }));
  } finally {
    for (const pending of waiting.values()) clearTimeout(pending.timer);
    if (child && child.exitCode === null) { child.stdin.end(); child.kill('SIGTERM'); await exited; }
    for (const name of await fs.readdir(threads).catch(() => [])) {
      if (before.has(name) || !/^external-[a-f0-9-]{36}$/.test(name)) continue;
      const records = (await fs.readFile(path.join(threads, name, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
      if (records.length && records.every(record => callIds.has(`tool-${record.identity.turnId}`)))
        await fs.rm(path.join(threads, name), { recursive: true, force: true });
    }
    await fs.rm(root, { recursive: true, force: true });
  }
});
}
