import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as runtime from '../../agent-runtime/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';

const bundle = version => ({ schemaVersion: 1, manifest: { schemaVersion: 1, id: 'sample', version,
  name: 'Sample', source: 'local:development-fixture', license: 'MIT', skills: [], mcpServers: [], tools: [] },
  files: { 'README.md': `# ${version}` } });
async function setup() {
  assert.equal(typeof runtime.ExtensionControl, 'function', 'native and CLI must share extension control');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-control-')));
  return { root, control: new runtime.ExtensionControl(root), config: new runtime.ConfigStore(root),
    store: new runtime.ExtensionStore(root), async close() { await fs.rm(root, { recursive: true, force: true }); } };
}
async function execute(env, plan, decision) {
  const policy = new runtime.ApprovalPolicy();
  try {
    const registry = new runtime.ToolRegistry({ policy, locks: new runtime.ResourceLocks(env.root),
      onApproval: decision ? request => policy.respond(request.id, decision) : undefined });
    const id = await env.control.register(registry, plan);
    return (await registry.execute('native-control', id, {}, AbortSignal.timeout(10000))).result;
  } finally { policy.close(); }
}
test('native install preview is read-only, approval binds the exact plan and installation does not enable', async () => {
  const env = await setup();
  try {
    const plan = await env.control.preview({ action: 'install', bundle: bundle('0.1.0') });
    await assert.rejects(fs.stat(path.join(env.root, '.ohmate')), { code: 'ENOENT' });
    assert.equal((await execute(env, plan)).status, 'requiresApproval');
    assert.equal((await env.store.list()).revision, 0);
    assert.equal((await execute(env, plan, 'approve')).status, 'completed');
    assert.deepEqual((await env.config.read()).enabledExtensions, []);
    assert.equal((await env.control.catalog()).extensions[0].name, 'Sample');
    await assert.rejects(env.control.register(new runtime.ToolRegistry(), { ...plan, revision: 99 }), /CONTROL_STALE/);
  } finally { await env.close(); }
});
test('enable/disable previews keep unrelated context; changed configuration invalidates earlier approval', async () => {
  const env = await setup();
  try {
    await env.store.install(await env.store.preview(bundle('0.1.0'), []), AbortSignal.timeout(10000));
    const config = await env.config.read();
    await env.config.update(config.revision, { ...config, memory: { enabled: true, text: 'keep me' } });
    const enable = await env.control.preview({ action: 'enable', kind: 'extension', id: 'sample' });
    const rejected = await execute(env, enable, 'reject');
    assert.equal(rejected.status, 'failed');
    assert.equal(rejected.error.code, 'APPROVAL_REJECTED');
    assert.deepEqual((await env.config.read()).enabledExtensions, []);
    assert.equal((await execute(env, enable, 'approve')).status, 'completed');
    assert.equal((await env.config.read()).memory.text, 'keep me');
    await assert.rejects(env.control.preview({ action: 'uninstall', id: 'sample' }), /EXTENSION_DISABLE_REQUIRED/);
    const stale = await env.control.preview({ action: 'disable', kind: 'extension', id: 'sample' });
    const next = await env.config.read(); await env.config.update(next.revision, next);
    await assert.rejects(env.control.register(new runtime.ToolRegistry(), stale), /CONFIG_CONFLICT/);
    await assert.rejects(env.control.preview({ action: 'enable', kind: 'mcp', id: 'unknown' }), /MCP_EXTENSION_ENABLE_REQUIRED/);
  } finally { await env.close(); }
});
test('version restoration reviews owned targets and cannot select an unrelated stored bundle', async () => {
  const env = await setup();
  try {
    const target = { host: 'generic', root: env.root, directory: 'consumer', prefix: '' };
    await env.store.install(await env.store.preview(bundle('0.1.0'), [target]), AbortSignal.timeout(10000));
    const old = (await env.store.list()).extensions.sample.hash;
    await env.store.install(await env.store.preview(bundle('0.2.0'), [target]), AbortSignal.timeout(10000));
    const revert = await env.control.preview({ action: 'restore', id: 'sample', hash: old });
    assert.equal(revert.change.targets.length, 1);
    assert.equal((await execute(env, revert, 'approve')).status, 'completed');
    assert.equal(await fs.readFile(path.join(env.root, 'consumer/README.md'), 'utf8'), '# 0.1.0');
    await assert.rejects(env.control.preview({ action: 'restore', id: 'sample', hash: contentHash('outside') }), /EXTENSION_VERSION/);
  } finally { await env.close(); }
});
test('explicit JSON import rejects symlinks, private paths and invalid content before preview', async () => {
  const env = await setup();
  try {
    const file = path.join(env.root, 'bundle.json'); await fs.writeFile(file, JSON.stringify(bundle('0.1.0')));
    assert.equal((await env.control.importFile(file)).change.bundle.manifest.id, 'sample');
    await fs.symlink(file, path.join(env.root, 'linked.json'));
    await assert.rejects(env.control.importFile(path.join(env.root, 'linked.json')), /SYMLINK/);
    await fs.writeFile(path.join(env.root, '.env.json'), '{}');
    await assert.rejects(env.control.importFile(path.join(env.root, '.env.json')), /CONTROL_PATH/);
    await fs.writeFile(file, Buffer.from([0xff]));
    await assert.rejects(env.control.importFile(file));
    await assert.rejects(env.control.preview({ action: 'enable', kind: 'extension', id: 'sample', approval: true }), /CONTROL_ARGUMENT/);
  } finally { await env.close(); }
});
test('replacing an extension while its enable approval is pending invalidates that approval', async () => {
  const env = await setup(), policy = new runtime.ApprovalPolicy();
  try {
    await env.store.install(await env.store.preview(bundle('0.1.0'), []), AbortSignal.timeout(10000));
    const plan = await env.control.preview({ action: 'enable', kind: 'extension', id: 'sample' });
    const registry = new runtime.ToolRegistry({ policy, locks: new runtime.ResourceLocks(env.root), onApproval: async request => {
      await env.store.install(await env.store.preview(bundle('0.2.0'), []), AbortSignal.timeout(10000));
      policy.respond(request.id, 'approve');
    } });
    const id = await env.control.register(registry, plan);
    const result = (await registry.execute('changed-extension', id, {}, AbortSignal.timeout(10000))).result;
    assert.equal(result.status, 'failed');
    assert.equal(result.error.code, 'EXTENSION_STALE');
    assert.deepEqual((await env.config.read()).enabledExtensions, []);
  } finally { policy.close(); await env.close(); }
});
