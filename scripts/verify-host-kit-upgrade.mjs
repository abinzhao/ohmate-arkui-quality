import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { sendHost } from './host-command.mjs';

const exec = promisify(execFile);
const repo = path.resolve(import.meta.dirname, '..');
const folder = process.env.OHMATE_HOST_OUTPUT;
const previous = process.env.OHMATE_PREVIOUS_BUNDLE;
assert.ok(folder && previous, 'HOST_OUTPUT and PREVIOUS_BUNDLE are required');
const prefix = `kit-upgrade-${Date.now()}`;
const resume = process.env.OHMATE_UPGRADE_PROJECT;
const root = resume ?? path.join(folder, `project-${prefix}`);
assert.equal(path.dirname(path.resolve(root)), path.resolve(folder));
assert.ok(path.basename(root).startsWith('project-kit-upgrade-'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const result = { status: 'incomplete', cases: [], observations: [], uiMutationMs: [], limitations: [
  'Two actual 0.1.0 candidates; content upgrade, not released cross-version compatibility.',
  'Native service, VFS and global Undo; foreground keyboard and physical power loss are separate.'
] };
async function host(op, values = {}) {
  const response = await sendHost({ op, project: path.basename(root), ...values }, folder);
  result.observations.push({ op, status: response.status, hash: hash(JSON.stringify(response)) });
  assert.equal(response.status, 'completed', response.error);
  return response.data;
}
async function idle() {
  const end = Date.now() + 90000;
  while (Date.now() < end) {
    const state = await host('state');
    if (state.controls?.includes('New Window enabled=true showing=true')) {
      await host('click', { text: 'New Window' }); continue;
    }
    if (state.controls?.includes('Trust Project enabled=true showing=true')) {
      await host('click', { text: 'Trust Project' }); continue;
    }
    if (state.taskDetails && !state.taskDetails.some(t => ['queued', 'running'].includes(t.status))) return state;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw Error('UPGRADE_HOST_TIMEOUT');
}
async function preview(action = 'apply') {
  await host('integration', { action });
  const state = await idle(), task = state.taskDetails.at(-1);
  assert.equal(task.status, 'completed', task.message);
  return state.lastResult.data;
}
async function apply() {
  await host('apply-integration');
  const state = await idle(), task = state.taskDetails.at(-1);
  assert.equal(task.status, 'completed', task.message);
  result.uiMutationMs.push(task.uiMutationMs);
}
async function history(op) {
  await host(`${op}-start`, { global: true });
  const state = await host('state');
  if (/showing=true (Undo|Redo|撤销|重做)(\n|$)/.test(state.windows)) await host('click', { text: 'OK' });
  await idle();
  await host('save');
}
const har = '.ohmate/ohmate-debug-kit.har';
const startup = 'entry/src/main/ets/ohmate/DebugKitStartup.ets';
const page = 'entry/src/main/ets/pages/Index.ets';
const digest = async file => hash(await fs.readFile(path.join(root, file)));
try {
  assert.ok((await fs.stat(folder)).isDirectory());
  const manifestBytes = await fs.readFile(path.join(previous, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes);
  for (const [name, expected] of Object.entries(manifest.files)) {
    assert.ok(!name.includes('/') && !name.includes('..'));
    assert.equal(hash(await fs.readFile(path.join(previous, name))), expected, 'Historical bundle hash mismatch');
  }
  const oldHar = await fs.readFile(path.join(previous, 'ohmate-debug-kit.har'));
  const newHar = await fs.readFile(path.join(repo, 'build/node/ohmate-debug-kit.har'));
  assert.notEqual(hash(oldHar), hash(newHar), 'Requires genuinely different historical content');
  result.previous = { manifestHash: hash(manifestBytes), harHash: hash(oldHar), version: manifest.version };
  result.currentHarHash = hash(newHar);
  result.pluginZipHash = hash(await fs.readFile(path.join(repo, 'adapters/deveco/build/distributions/ohmate-deveco-plugin-0.1.0.zip')));
  result.project = root;
  if (!resume) {
    await assert.rejects(fs.stat(root), { code: 'ENOENT' });
    const fixture = path.join(repo, 'tests/fixtures/OHMateIdeFixture');
    await fs.cp(fixture, root, { recursive: true, filter: file =>
      !path.relative(fixture, file).split(path.sep).some(part =>
        ['build', '.hvigor', 'oh_modules', '.idea', '.ohmate', '.preview'].includes(part)) });
    await fs.appendFile(path.join(root, 'hvigorfile.ts'), '\n// user note retained across HAR upgrade\n');
    await exec(process.execPath, [path.join(previous, 'restore.mjs'), root, 'apply', 'default', '--apply',
      '--kit-modules=entry'], { timeout: 60000, maxBuffer: 1024 * 1024 });
  }
  assert.equal(await digest(har), hash(oldHar));
  await host('open-project'); await idle();
  await host('preferences', { automatic: false }); await host('show');
  // Initial IDE dependency discovery can change lock/config identities. Complete
  // the real synchronization before capturing the upgrade transaction baseline.
  await host('context');
  assert.equal((await idle()).projectContext?.status, 'ready', 'Initial IDE sync invalidated context; finish sync before resuming this fixture');
  await host('sync');
  const synced = (await idle()).taskDetails.at(-1);
  assert.equal(synced.status, 'completed', synced.message);
  // ohpm may legitimately create or update lock inputs during synchronization.
  await host('context');
  assert.equal((await idle()).projectContext?.status, 'ready', 'Inspect the synchronized configuration before preview');
  await host('open', { file: 'hvigorfile.ts' });
  const plan = await preview();
  assert.ok(plan.files.some(file => file.path === har));
  assert.deepEqual(plan.kit.modules, ['entry']);
  assert.equal(plan.kit.startup.status, 'planned');
  const oldPage = await fs.readFile(path.join(root, page), 'utf8');
  await apply(); await host('save');
  assert.equal(await digest(har), hash(newHar));
  assert.ok((await fs.readFile(path.join(root, page), 'utf8')).includes('this.ohmateStartup = session'));
  const startupHash = await digest(startup);
  assert.ok((await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8')).includes('// user note retained across HAR upgrade'));
  result.cases.push('actual-historical-bytecode-har-upgraded-through-native-service');
  await history('undo'); assert.equal(await digest(har), hash(oldHar));
  assert.equal((await fs.readFile(path.join(root, page), 'utf8')).replace(/\r\n?/g, '\n'), oldPage.replace(/\r\n?/g, '\n'));
  await assert.rejects(fs.stat(path.join(root, startup)));
  await history('redo'); assert.equal(await digest(har), hash(newHar));
  assert.equal(await digest(startup), startupHash);
  assert.equal((await preview()).files.length, 0);
  result.cases.push('global-undo-redo-restores-exact-old-and-new-har-idempotently');
  await preview('remove');
  const originals = new Map();
  for (const file of ['hvigorfile.ts', 'entry/oh-package.json5', 'ohmate.config.json5', '.ohmate/integration.json', page, startup]) {
    originals.set(file, await fs.readFile(path.join(root, file)));
  }
  // A same-length external edit must be rejected after preview, before any transaction writes.
  const modified = Buffer.from(newHar); modified[modified.length - 1] ^= 1;
  await fs.writeFile(path.join(root, har), modified);
  await host('apply-integration');
  const rejected = (await idle()).taskDetails.at(-1);
  assert.ok(['failed', 'cancelled'].includes(rejected.status), rejected.message);
  assert.equal(await digest(har), hash(modified), 'User-edited HAR was overwritten');
  for (const [file, bytes] of originals) assert.deepEqual(await fs.readFile(path.join(root, file)), bytes);
  await host('integration');
  const conflict = (await idle()).taskDetails.at(-1);
  assert.equal(conflict.status, 'failed'); assert.match(conflict.message, /CONFLICT|RECOVERY/);
  result.cases.push('same-length-har-edit-refused-before-writes-and-by-next-preview');
  await fs.writeFile(path.join(root, har), newHar);
  if (await fs.stat(path.join(root, '.ohmate/recovery.json')).then(() => true, () => false)) {
    await preview('recover'); await apply();
  }
  assert.equal((await preview()).files.length, 0);
  result.cases.push('restored-own-test-edit-recovers-without-losing-user-source');
  result.status = 'passed';
} catch (error) {
  result.status = 'failed'; result.error = String(error); process.exitCode = 1;
} finally {
  const file = path.join(folder, `${prefix}-result.json`);
  await fs.writeFile(file, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ status: result.status, cases: result.cases, error: result.error, file }));
}
