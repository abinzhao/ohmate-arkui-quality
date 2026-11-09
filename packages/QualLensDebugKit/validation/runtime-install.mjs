import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import * as runtime from '../../agent-runtime/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';
const { build } = createRequire(path.resolve('package.json'))('esbuild');
const test = process.argv.includes('--bundle') ? () => {} : nodeTest;
const files = ['bridge.mjs', 'quallens.mjs', 'launcher.mjs', 'hvigor-plugin.cjs', 'restore.mjs',
  'LICENSE', 'NOTICE', 'knowledge.json.gz', 'heavy-tools.json.gz', 'quallens-debug-kit.har'];
const signal = () => AbortSignal.timeout(20000);

async function makeBundle(root, version, script) {
  const dir = path.join(root, `source-${version}`);
  await fs.mkdir(dir);
  for (const name of files) await fs.writeFile(path.join(dir, name), `fixture ${name}`);
  await fs.writeFile(path.join(dir, 'quallens.mjs'), script ??
    `console.log(JSON.stringify({schemaVersion:"1.0",status:"completed",data:{version:"${version}"}}));`);
  await build({ entryPoints: ['packages/cli/src/launcher.ts'], outfile: path.join(dir, 'launcher.mjs'),
    platform: 'node', bundle: true, format: 'esm', target: 'node22' });
  const manifest = { schemaVersion: '1.0', version,
    kit: { available: true, name: '@quallens/debug-kit', minimumApi: 20, byteCodeHar: true },
    files: Object.fromEntries(await Promise.all(files.map(async name => [name, contentHash(await fs.readFile(path.join(dir, name)))]))) };
  const text = JSON.stringify(manifest);
  await fs.writeFile(path.join(dir, 'manifest.json'), text);
  return { source: dir, version, manifestHash: contentHash(text) };
}

if (process.argv.includes('--bundle')) nodeTest('built offline package installs through real TTY and its launcher reads bundled knowledge', async () => {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-runtime-bundle-')));
  try {
    const source = path.resolve('build/node'), manifestHash = contentHash(await fs.readFile(path.join(source, 'manifest.json')));
    const version = JSON.parse(await fs.readFile('package.json', 'utf8')).version;
    await runtime.inspectRuntime({ source, version, manifestHash });
    const args = [path.join(source, 'quallens.mjs'), 'runtime', 'install', source, '--home', home, '--project', home,
      '--release', version, '--manifest-hash', manifestHash, '--apply'];
    const pending = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 10000 });
    assert.equal(pending.status, 2);
    assert.equal(JSON.parse(pending.stdout).code, 'REQUIRES_APPROVAL');
    await assert.rejects(fs.stat(path.join(home, '.quallens/runtime')), { code: 'ENOENT' });
    const script = `import os,pty,subprocess,sys,select,re,time
master,slave=pty.openpty()
p=subprocess.Popen(sys.argv[1:],stdin=slave,stderr=slave,stdout=subprocess.PIPE)
os.close(slave)
text=b''
approved=False
end=time.monotonic()+30
while p.poll() is None and time.monotonic()<end:
 if select.select([master],[],[],0.05)[0]:
  try: text+=os.read(master,65536)
  except OSError: break
  found=re.search(rb'approve ([a-f0-9-]{36})',text)
  if found and not approved:
   os.write(master,b'approve '+found.group(1)+b'\\n'); approved=True
if p.poll() is None: p.kill()
out=p.communicate(timeout=5)[0]
os.close(master)
sys.stdout.buffer.write(out)
sys.exit(p.returncode)
`;
    const applied = spawnSync('python3', ['-c', script, process.execPath, ...args], { encoding: 'utf8', timeout: 40000 });
    assert.equal(applied.status, 0, applied.stdout + applied.stderr);
    const checked = await new runtime.RuntimeStore(home).check();
    assert.equal(JSON.parse(invoke(checked.launcher).stdout).data.version, version);
    const catalog = spawnSync(process.execPath, [checked.launcher, 'docs', 'catalog', '--limit', '2', '--project', home],
      { encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024 });
    assert.equal(catalog.status, 0, catalog.stderr);
    assert.equal(JSON.parse(catalog.stdout).data.data.items.length, 2);
    console.log('Built CLI → TTY install → verified launcher → bundled knowledge: passed');
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});
async function environment() {
  assert.equal(typeof runtime.RuntimeStore, 'function', 'shared offline runtime installation is required');
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-runtime-install-')));
  return { home, store: new runtime.RuntimeStore(home),
    close: () => fs.rm(home, { recursive: true, force: true }) };
}
const invoke = entry => spawnSync(process.execPath, [entry, '--version'], { encoding: 'utf8', timeout: 10000 });

if (process.argv.includes('--crash-runtime')) {
  const home = process.argv.at(-2), point = process.argv.at(-1);
  const store = new runtime.RuntimeStore(home, { checkpoint: p => { if (p === point) process.exit(77); } });
  const source = path.join(home, 'source-0.2.0');
  await store.apply(await store.previewInstall({ source, version: '0.2.0',
    manifestHash: contentHash(await fs.readFile(path.join(source, 'manifest.json'))) }), signal());
  process.exit(78);
} else {
test('offline preview writes nothing; approved install creates a checked launcher and immutable receipt', async () => {
  const env = await environment();
  try {
    const input = await makeBundle(env.home, '0.1.0'), plan = await env.store.previewInstall(input);
    await assert.rejects(fs.stat(path.join(env.home, '.quallens')), { code: 'ENOENT' });
    assert.equal(plan.request.version, '0.1.0');
    const result = await env.store.apply(plan, signal());
    assert.equal(result.active, input.manifestHash);
    const checked = await env.store.check();
    assert.equal(invoke(checked.launcher).status, 0);
    assert.equal(JSON.parse(invoke(checked.launcher).stdout).data.version, '0.1.0');
    assert.equal(checked.entry, path.join(env.home, '.quallens/runtime/versions', input.manifestHash, 'quallens.mjs'));
    assert.equal((await fs.stat(checked.entry)).mode & 0o777, 0o600);
  } finally { await env.close(); }
});
test('exact source hash, version, allowlist, content bounds and links must validate before staging', async () => {
  const env = await environment();
  try {
    const input = await makeBundle(env.home, '0.1.0');
    await assert.rejects(env.store.previewInstall({ ...input, manifestHash: '0'.repeat(64) }), /RUNTIME_HASH/);
    await assert.rejects(env.store.previewInstall({ ...input, version: 'latest' }), /RUNTIME_VERSION/);
    await assert.rejects(env.store.previewInstall({ ...input, version: '0.2.0' }), /RUNTIME_VERSION/);
    await fs.writeFile(path.join(input.source, 'hook.js'), 'user data');
    await assert.rejects(env.store.previewInstall(input), /RUNTIME_FILES/);
    await fs.unlink(path.join(input.source, 'hook.js'));
    await fs.appendFile(path.join(input.source, 'quallens.mjs'), '\nchanged');
    await assert.rejects(env.store.previewInstall(input), /RUNTIME_HASH/);
    await fs.unlink(path.join(input.source, 'quallens.mjs'));
    await fs.symlink(path.join(input.source, 'bridge.mjs'), path.join(input.source, 'quallens.mjs'));
    await assert.rejects(env.store.previewInstall(input), /SYMLINK|RUNTIME_FILES/);
    await assert.rejects(fs.stat(path.join(env.home, '.quallens')), { code: 'ENOENT' });
  } finally { await env.close(); }
});
test('failed self-check, stale plans and reused versions never displace the previous working entry', async () => {
  const env = await environment();
  try {
    const first = await makeBundle(env.home, '0.1.0');
    await env.store.apply(await env.store.previewInstall(first), signal());
    const before = await env.store.check();
    const bad = await makeBundle(env.home, '0.2.0', 'process.exit(1);');
    await assert.rejects(env.store.apply(await env.store.previewInstall(bad), signal()), /RUNTIME_SELF_CHECK/);
    assert.equal((await env.store.check()).entry, before.entry);
    assert.equal(invoke(before.launcher).status, 0);
    const plan = await env.store.previewUse(first.manifestHash);
    await env.store.apply(await env.store.previewRemove(), signal());
    await assert.rejects(env.store.apply(plan, signal()), /RUNTIME_STALE/);
    await assert.rejects(env.store.previewInstall({ ...bad, version: '0.1.0' }), /RUNTIME_VERSION/);
    assert.equal(invoke(before.entry).status, 0, 'removal must preserve pinned consumers');
    assert.notEqual(invoke(before.launcher).status, 0);
  } finally { await env.close(); }
});
test('upgrades and rollback switch only future launches; modified installed files are never overwritten', async () => {
  const env = await environment();
  try {
    const first = await makeBundle(env.home, '0.1.0'), second = await makeBundle(env.home, '0.2.0');
    await env.store.apply(await env.store.previewInstall(first), signal());
    const pinned = (await env.store.check()).entry;
    await env.store.apply(await env.store.previewInstall(second), signal());
    const current = await env.store.check();
    assert.equal(JSON.parse(invoke(current.launcher).stdout).data.version, '0.2.0');
    assert.equal(JSON.parse(invoke(pinned).stdout).data.version, '0.1.0');
    await env.store.apply(await env.store.previewUse(first.manifestHash), signal());
    assert.equal((await env.store.check()).entry, pinned);
    await fs.appendFile(pinned, '\nuser change');
    await assert.rejects(env.store.check(), /RUNTIME_HASH/);
    await assert.rejects(env.store.previewRemove(), /RUNTIME_HASH/);
    assert.match(await fs.readFile(pinned, 'utf8'), /user change/);
    assert.notEqual(invoke(current.launcher).status, 0, 'launcher verifies content before executing it');
  } finally { await env.close(); }
});
test('real process death recovers a partial stage, installed version and committed activation without guessing', async () => {
  for (const point of ['staging-file', 'version-installed', 'committed']) {
    const env = await environment();
    try {
      const first = await makeBundle(env.home, '0.1.0'), second = await makeBundle(env.home, '0.2.0');
      await env.store.apply(await env.store.previewInstall(first), signal());
      const child = spawnSync(process.execPath, [process.argv[1], '--crash-runtime', env.home, point], { timeout: 15000 });
      assert.equal(child.status, 77, child.stderr?.toString());
      await assert.rejects(env.store.previewUse(first.manifestHash), /RUNTIME_RECOVERY_REQUIRED/);
      await env.store.recover(signal());
      assert.equal((await env.store.check()).active, point === 'committed' ? second.manifestHash : first.manifestHash);
      assert.equal(invoke((await env.store.check()).launcher).status, 0);
      const entries = await fs.readdir(path.join(env.home, '.quallens/runtime'));
      assert.ok(!entries.some(n => n.startsWith('stage-') || n === 'transaction.json'));
    } finally { await env.close(); }
  }
});
test('recovery preserves unexpected stage bytes instead of deleting user changes', async () => {
  const env = await environment();
  try {
    const first = await makeBundle(env.home, '0.1.0');
    await env.store.apply(await env.store.previewInstall(first), signal());
    await makeBundle(env.home, '0.2.0');
    const child = spawnSync(process.execPath, [process.argv[1], '--crash-runtime', env.home, 'staging-file'], { timeout: 15000 });
    assert.equal(child.status, 77);
    const base = path.join(env.home, '.quallens/runtime'), stage = (await fs.readdir(base)).find(n => n.startsWith('stage-'));
    await fs.writeFile(path.join(base, stage, 'user.txt'), 'keep');
    await assert.rejects(env.store.recover(signal()), /RUNTIME_RECOVERY_CONFLICT/);
    assert.equal(await fs.readFile(path.join(base, stage, 'user.txt'), 'utf8'), 'keep');
  } finally { await env.close(); }
});
test('unreceipted version directories are not removed or overwritten by a failed installation', async () => {
  const env = await environment();
  try {
    const input = await makeBundle(env.home, '0.1.0');
    const version = path.join(env.home, '.quallens/runtime/versions', input.manifestHash);
    await fs.mkdir(path.dirname(version), { recursive: true });
    await fs.cp(input.source, version, { recursive: true });
    const plan = await env.store.previewInstall(input);
    const faulty = new runtime.RuntimeStore(env.home, { checkpoint: p => { if (p === 'intent') throw Error('INJECTED'); } });
    await assert.rejects(faulty.apply(plan, signal()), /INJECTED/);
    assert.equal(await fs.readFile(path.join(version, 'NOTICE'), 'utf8'), 'fixture NOTICE');
    await env.store.apply(await env.store.previewInstall(input), signal());
    assert.equal((await env.store.check()).active, input.manifestHash);
  } finally { await env.close(); }
});
test('concurrent installs and cancellation preserve a single activation and release the owned lock', async () => {
  const env = await environment();
  try {
    const input = await makeBundle(env.home, '0.1.0'), plan = await env.store.previewInstall(input);
    const paused = Promise.withResolvers(), resume = Promise.withResolvers(), controller = new AbortController();
    const installing = new runtime.RuntimeStore(env.home, { checkpoint: async p => {
      if (p === 'intent') { paused.resolve(); await resume.promise; }
    } });
    const pending = installing.apply(plan, controller.signal);
    await paused.promise;
    await assert.rejects(env.store.apply(plan, signal()), /RESOURCE_BUSY/);
    controller.abort(Error('CANCELLED')); resume.resolve();
    await assert.rejects(pending, /CANCELLED/);
    assert.equal((await env.store.list()).active, null);
    await env.store.apply(await env.store.previewInstall(input), signal());
    assert.equal((await env.store.check()).active, input.manifestHash);
    const changed = path.join(input.source, 'NOTICE');
    await fs.writeFile(changed, 'changed');
    const manifestFile = path.join(input.source, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
    manifest.files.NOTICE = contentHash('changed');
    await fs.writeFile(manifestFile, JSON.stringify(manifest));
    await assert.rejects(env.store.previewInstall({ ...input, manifestHash: contentHash(JSON.stringify(manifest)) }),
      /RUNTIME_VERSION_REUSED/);
  } finally { await env.close(); }
});
}
