import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const exec = promisify(execFile);
const zip = path.resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw Error('BUNDLE_ZIP_REQUIRED: 指定从真实宿主导出的接入ZIP');
const root = path.resolve(import.meta.dirname, '..');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-bundle-verification-'));
const output = path.join(root, 'build/bundle-verification');
await fs.mkdir(output, { recursive: true });
const observations = [], cases = [];
const home = process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
const environment = { ...process.env, DEVECO_HOME: home, DEVECO_SDK_HOME: path.join(home, 'sdk'),
  JAVA_HOME: path.join(home, 'jbr/Contents/Home') };
async function command(label, file, args, cwd = temp) {
  try {
    const result = await exec(file, args, { cwd, env: environment, timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
    await fs.writeFile(path.join(output, `${label}.log`), result.stdout + result.stderr);
    observations.push({ label, exitCode: 0, args }); return result.stdout;
  } catch (error) {
    await fs.writeFile(path.join(output, `${label}.log`), (error.stdout ?? '') + (error.stderr ?? ''));
    observations.push({ label, exitCode: error.code, args }); throw error;
  }
}
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
try {
  const bundle = path.join(temp, 'bundle');
  await fs.mkdir(bundle);
  await command('unzip', '/usr/bin/unzip', ['-q', zip, '-d', bundle]);
  const manifest = JSON.parse(await fs.readFile(path.join(bundle, 'manifest.json'), 'utf8'));
  assert.equal(manifest.schemaVersion, '1.0'); assert.equal(manifest.version, '0.1.0');
  assert.equal(manifest.kit.available, true); assert.equal(manifest.kit.minimumApi, 26);
  assert.deepEqual((await fs.readdir(bundle)).sort(),
    ['LICENSE', 'bridge.mjs', 'hvigor-plugin.cjs', 'manifest.json', 'restore.mjs', 'knowledge.json.gz', 'ohmate-debug-kit.har'].sort());
  for (const [name, expected] of Object.entries(manifest.files)) {
    const bytes = await fs.readFile(path.join(bundle, name));
    assert.equal(hash(bytes), expected);
    assert.equal(hash(await fs.readFile(path.join(root, 'build/node', name))), expected);
  }
  cases.push('native-export-and-built-manifest-content-identical');
  const project = path.join(temp, 'project');
  await fs.cp(path.join(root, 'tests/fixtures/OHMateIdeFixture'), project, { recursive: true,
    filter: source => !source.split(path.sep).some(p => ['.idea', 'build', '.ohmate', 'oh_modules'].includes(p)) });
  const original = await fs.readFile(path.join(project, 'hvigorfile.ts'), 'utf8');
  const restore = path.join(bundle, 'restore.mjs');
  const preview = JSON.parse(await command('preview', process.execPath, [restore, project, 'apply', 'default']));
  assert.equal(preview.files.length, 3); assert.equal(preview.kit.available, true); assert.deepEqual(preview.kit.modules, []);
  assert.equal(await fs.readFile(path.join(project, 'hvigorfile.ts'), 'utf8'), original);
  await command('apply', process.execPath, [restore, project, 'apply', 'default', '--apply']);
  const repeated = JSON.parse(await command('repeat', process.execPath, [restore, project, 'apply', 'default']));
  assert.equal(repeated.files.length, 0);
  await command('quality', path.join(home, 'tools/node/bin/node'), [path.join(home, 'tools/hvigor/bin/hvigorw.js'),
    'ohmateQuality', '--mode', 'project', '-p', 'product=default', '--no-daemon'], project);
  for (const type of ['scan', 'docs']) {
    const report = JSON.parse(await fs.readFile(path.join(project, '.ohmate/reports', `${type}.json`), 'utf8'));
    assert.equal(report.status, 'completed');
  }
  cases.push('no-ide-preview-apply-idempotent-real-hvigor-quality');
  await command('kit-apply', process.execPath, [restore, project, 'apply', 'default', '--apply', '--kit-modules=entry']);
  assert.equal(hash(await fs.readFile(path.join(project, '.ohmate/ohmate-debug-kit.har'))), manifest.files['ohmate-debug-kit.har']);
  const kitRepeat = JSON.parse(await command('kit-repeat', process.execPath, [restore, project, 'apply', 'default']));
  assert.equal(kitRepeat.files.length, 0);
  await command('kit-remove', process.execPath, [restore, project, 'apply', 'default', '--apply', '--kit-modules=']);
  await assert.rejects(fs.stat(path.join(project, '.ohmate/ohmate-debug-kit.har')));
  assert.ok((await fs.readFile(path.join(project, 'hvigorfile.ts'), 'utf8')).includes('ohmateQuality'));
  cases.push('no-ide-binary-kit-apply-repeat-remove-retains-quality');
  await fs.appendFile(path.join(project, 'hvigorfile.ts'), '\n// preserved user comment\n');
  await command('remove', process.execPath, [restore, project, 'remove', 'default', '--apply']);
  assert.equal(await fs.readFile(path.join(project, 'hvigorfile.ts'), 'utf8'), original + '\n// preserved user comment\n');
  await assert.rejects(fs.stat(path.join(project, '.ohmate/integration.json')));
  await assert.rejects(fs.stat(path.join(project, '.ohmate/hvigor-plugin.cjs')));
  cases.push('no-ide-remove-preserves-user-comment');
  const damaged = path.join(temp, 'damaged');
  await fs.cp(bundle, damaged, { recursive: true });
  await fs.appendFile(path.join(damaged, 'hvigor-plugin.cjs'), '\n// tampered');
  await assert.rejects(command('tampered', process.execPath, [path.join(damaged, 'restore.mjs'), project, 'apply', 'default']), /PACKAGE_HASH/);
  assert.equal(await fs.readFile(path.join(project, 'hvigorfile.ts'), 'utf8'), original + '\n// preserved user comment\n');
  cases.push('tampered-package-refused-before-write');
  const result = { status: 'passed', cases, bundleHash: hash(await fs.readFile(zip)), manifest, observations };
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
  console.log(cases.map(c => `${c}: passed`).join('\n'));
} catch (error) {
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
} finally { await fs.rm(temp, { recursive: true, force: true }); }
