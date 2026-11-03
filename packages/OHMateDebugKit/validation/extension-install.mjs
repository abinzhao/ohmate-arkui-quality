import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as runtime from '../../agent-runtime/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';

const body = '# Quality\nRead registered evidence.';
function bundle(version = '0.1.0', text = body) {
  return { schemaVersion: 1, manifest: { schemaVersion: 1, id: 'quality', version, name: 'Quality workflows',
    source: 'local:verified', license: 'MIT', tools: [], mcpServers: [], skills: [{
      id: 'quality-scan', version, name: 'quality-scan', description: '检查源码', source: 'local:verified',
      entry: 'quality-scan/SKILL.md', contentHash: contentHash(text), references: [], requiredTools: ['quality.scan'],
      compatibility: { runtime: '0.1.0' }
    }] }, files: { 'quality-scan/SKILL.md': text } };
}
async function environment() {
  assert.equal(typeof runtime.ExtensionStore, 'function', 'shared transactional extension store is required');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-install-')));
  const target = { host: 'generic', root, directory: 'host/skills/quality-scan', prefix: 'quality-scan' };
  return { root, target, store: new runtime.ExtensionStore(root), file: path.join(root, target.directory, 'SKILL.md'),
    async close() { await fs.rm(root, { recursive: true, force: true }); } };
}
const signal = () => AbortSignal.timeout(10000);

if (process.argv.includes('--crash-install')) {
  const root = process.argv.at(-2), point = process.argv.at(-1);
  const store = new runtime.ExtensionStore(root, { checkpoint: current => { if (current === point) process.exit(77); } });
  const target = { host: 'generic', root, directory: 'host/skills/quality-scan', prefix: 'quality-scan' };
  await store.install(await store.preview(bundle('0.2.0', '# v2'), [target]), signal());
  process.exit(78);
} else {
test('preview is read-only; install records version/content/target ownership and only explicitly enabled sources load', async () => {
  const env = await environment();
  try {
    const plan = await env.store.preview(bundle(), [env.target]);
    await assert.rejects(fs.stat(path.join(env.root, '.ohmate')), { code: 'ENOENT' });
    assert.match(plan.identity, /^[a-f0-9]{64}$/);
    await env.store.install(plan, signal());
    assert.equal(await fs.readFile(env.file, 'utf8'), body);
    const state = await env.store.list();
    assert.equal(state.revision, 1);
    assert.equal(Object.keys(state.targets).length, 1);
    const library = new runtime.SkillLibrary();
    for (const source of await env.store.skillSources([])) library.add(source);
    assert.equal(library.catalog().length, 0);
    for (const source of await env.store.skillSources(['quality'])) library.add(source);
    assert.equal((await library.read(library.catalog()[0].key)).text, body);
  } finally { await env.close(); }
});
test('host-reviewed installation requests stay pending until exact approval, then disabled sources stay out of subsequent turns', async () => {
  const env = await environment();
  try {
    const plan = await env.store.preview(bundle(), []);
    const policy = new runtime.ApprovalPolicy(), locks = new runtime.ResourceLocks(env.root);
    const registry = new runtime.ToolRegistry({ policy, locks });
    const id = await runtime.registerExtensionOperation(registry, env.root, env.store, plan);
    assert.equal((await registry.execute('pending', id, {}, signal())).result.status, 'requiresApproval');
    assert.equal((await env.store.list()).revision, 0);
    const host = new runtime.ToolRegistry({ policy, locks, onApproval: request => policy.respond(request.id, 'approve') });
    await runtime.registerExtensionOperation(host, env.root, env.store, plan);
    assert.equal((await host.execute('approved', id, {}, signal())).result.status, 'completed');
    const builtin = new runtime.SkillLibrary();
    assert.equal((await runtime.loadProjectSkills(env.root, builtin)).catalog().length, 0);
    const config = new runtime.ConfigStore(env.root), before = await config.read();
    const enabled = await config.update(before.revision, { ...before, enabledExtensions: ['quality'] });
    assert.equal((await runtime.loadProjectSkills(env.root, builtin)).catalog().length, 1);
    await config.update(enabled.revision, { ...enabled, enabledExtensions: [] });
    assert.equal((await runtime.loadProjectSkills(env.root, builtin)).catalog().length, 0);
    policy.close();
  } finally { await env.close(); }
});
test('unowned directories, changed previews, reused versions, traversal and invalid hashes are rejected', async () => {
  const env = await environment();
  try {
    const plan = await env.store.preview(bundle(), [env.target]);
    await assert.rejects(env.store.install({ ...plan, removeSource: true }, signal()), /EXTENSION_STALE/);
    await fs.mkdir(path.dirname(env.file), { recursive: true });
    await fs.writeFile(env.file, 'user content');
    await assert.rejects(env.store.install(plan, signal()), /EXTENSION_(CONFLICT|STALE)/);
    assert.equal(await fs.readFile(env.file, 'utf8'), 'user content');
    for (const patch of ['../escape', '/absolute', 'host/../escape'])
      await assert.rejects(env.store.preview(bundle(), [{ ...env.target, directory: patch }]), /EXTENSION_PATH/);
    const wrong = bundle(); wrong.files['quality-scan/SKILL.md'] = 'tampered';
    await assert.rejects(env.store.preview(wrong, []), /SKILL_STALE/);
    await env.store.install(await env.store.preview(bundle(), []), signal());
    await assert.rejects(env.store.preview(bundle('0.1.0', 'new bytes'), []), /EXTENSION_VERSION_REUSED/);
  } finally { await env.close(); }
});
test('upgrade replaces only owned bytes; uninstall preserves user changes and other consumers', async () => {
  const env = await environment();
  try {
    const other = { ...env.target, host: 'second', directory: 'other/quality-scan' };
    await env.store.install(await env.store.preview(bundle(), [env.target, other]), signal());
    await env.store.install(await env.store.preview(bundle('0.2.0', '# v2'), [env.target]), signal());
    assert.equal(await fs.readFile(env.file, 'utf8'), '# v2');
    assert.equal(await fs.readFile(path.join(env.root, other.directory, 'SKILL.md'), 'utf8'), body);
    await fs.appendFile(env.file, '\nlocal change');
    await assert.rejects(env.store.previewUninstall('quality'), /EXTENSION_CONFLICT/);
    assert.match(await fs.readFile(env.file, 'utf8'), /local change/);
    const state = await env.store.list();
    const second = Object.entries(state.targets).find(([, receipt]) => receipt.target.host === 'second')[0];
    await env.store.uninstall(await env.store.previewUninstall('quality', [second]), signal());
    await assert.rejects(fs.stat(path.join(env.root, other.directory)), { code: 'ENOENT' });
    assert.match(await fs.readFile(env.file, 'utf8'), /local change/);
    assert.equal(Object.keys((await env.store.list()).targets).length, 1);
  } finally { await env.close(); }
});
test('a failure after directory replacement rolls back all targets and keeps the previous version active', async () => {
  const env = await environment();
  try {
    const other = { ...env.target, host: 'second', directory: 'other/quality-scan' }, targets = [env.target, other];
    await env.store.install(await env.store.preview(bundle(), targets), signal());
    const plan = await env.store.preview(bundle('0.2.0', '# v2'), targets);
    let installed = 0;
    const faulty = new runtime.ExtensionStore(env.root, { checkpoint: point => {
      if (point === 'target-installed' && ++installed === 2) throw Error('INJECTED_DISK_FAILURE');
    } });
    await assert.rejects(faulty.install(plan, signal()), /INJECTED_DISK_FAILURE/);
    assert.equal(await fs.readFile(env.file, 'utf8'), body);
    assert.equal(await fs.readFile(path.join(env.root, other.directory, 'SKILL.md'), 'utf8'), body);
    assert.equal((await env.store.list()).extensions.quality.version, '0.1.0');
    await env.store.install(await env.store.preview(bundle('0.2.0', '# v2'), [env.target]), signal());
    assert.equal(await fs.readFile(env.file, 'utf8'), '# v2');
  } finally { await env.close(); }
});
test('OS-process death before commit restores the old target; death after commit finishes cleanup without undoing the version', async () => {
  for (const point of ['target-backed-up', 'target-installed', 'committed']) {
    const env = await environment();
    try {
      await env.store.install(await env.store.preview(bundle(), [env.target]), signal());
      const child = spawnSync(process.execPath, [process.argv[1], '--crash-install', env.root, point], { encoding: 'utf8', timeout: 10000 });
      assert.equal(child.status, 77, child.stderr);
      await assert.rejects(env.store.preview(bundle(), [env.target]), /EXTENSION_RECOVERY_REQUIRED/);
      await new runtime.ExtensionStore(env.root).recover(signal());
      assert.equal(await fs.readFile(env.file, 'utf8'), point === 'committed' ? '# v2' : body);
      assert.equal((await env.store.list()).extensions.quality.version, point === 'committed' ? '0.2.0' : '0.1.0');
      const leftovers = await fs.readdir(path.dirname(path.dirname(env.file)));
      assert.ok(!leftovers.some(name => /^\.ohmate-(stage|backup)/.test(name)));
      await env.store.recover(signal());
    } finally { await env.close(); }
  }
});
test('partial staged bytes are cleaned on write failure while foreign additions block recovery', async () => {
  for (const foreign of [false, true]) {
    const env = await environment();
    try {
      await env.store.install(await env.store.preview(bundle(), [env.target]), signal());
      const faulty = new runtime.ExtensionStore(env.root, { checkpoint: async point => {
        if (point !== 'staged') return;
        const parent = path.dirname(path.dirname(env.file));
        const stage = (await fs.readdir(parent)).find(name => name.startsWith('.ohmate-stage-'));
        await fs.writeFile(path.join(parent, stage, foreign ? 'user.txt' : 'SKILL.md'), foreign ? 'preserve' : '# v');
        throw Error('INJECTED_DISK_FAILURE');
      } });
      await assert.rejects(faulty.install(await env.store.preview(bundle('0.2.0', '# v2'), [env.target]), signal()),
        foreign ? /EXTENSION_RECOVERY_CONFLICT/ : /INJECTED_DISK_FAILURE/);
      assert.equal(await fs.readFile(env.file, 'utf8'), body);
      if (foreign) {
        await assert.rejects(env.store.recover(signal()), /EXTENSION_RECOVERY_CONFLICT/);
        const parent = path.dirname(path.dirname(env.file));
        const stage = (await fs.readdir(parent)).find(name => name.startsWith('.ohmate-stage-'));
        assert.equal(await fs.readFile(path.join(parent, stage, 'user.txt'), 'utf8'), 'preserve');
      }
    } finally { await env.close(); }
  }
});
}
test('cancellation, target links and simultaneous installers cannot bypass ownership or the store lock', async () => {
  const env = await environment();
  try {
    const plan = await env.store.preview(bundle(), [env.target]);
    await assert.rejects(env.store.install(plan, AbortSignal.abort()), /abort/i);
    await fs.mkdir(path.join(env.root, 'outside'));
    await fs.symlink(path.join(env.root, 'outside'), path.join(env.root, 'host'), 'dir');
    await assert.rejects(env.store.preview(bundle(), [env.target]), /SYMLINK/);
    await fs.unlink(path.join(env.root, 'host'));
    const lock = await new runtime.ResourceLocks(env.root).acquire(['extensions']);
    try { await assert.rejects(env.store.install(plan, signal()), /RESOURCE_BUSY/); }
    finally { await lock.release(); }
    await env.store.install(plan, signal());
    await assert.rejects(env.store.install(plan, signal()), /EXTENSION_STALE/);
  } finally { await env.close(); }
});
