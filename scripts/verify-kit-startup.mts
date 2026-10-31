import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { integrationPlan } from '../packages/core/src/integration.js';
import { applyIntegration } from '../packages/hvigor-plugin/src/integration.js';
import { readZipEntries } from '../packages/core/src/crash-import.js';
import { inspectReleaseEntries } from '../packages/hvigor-plugin/src/release-guard.js';

const repo = path.resolve(import.meta.dirname, '..');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-kit-startup-'));
const output = path.join(repo, 'build/kit-startup-verification');
await fs.mkdir(output, { recursive: true });
const cases: string[] = [];
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
async function build(mode: string) {
  const log = await fs.open(path.join(output, `${mode}.log`), 'w');
  try {
    return await new Promise<number>((resolve, reject) => {
      const child = spawn('devecocli', ['build', '--modules', 'entry', '--build-mode', mode],
        { cwd: root, stdio: ['ignore', log.fd, log.fd] });
      const timer = setTimeout(() => child.kill('SIGKILL'), 180000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('close', code => { clearTimeout(timer); resolve(code ?? -1); });
    });
  } finally { await log.close(); }
}
async function artifact() {
  const directory = path.join(root, 'entry/build/default/outputs/default');
  const name = (await fs.readdir(directory)).find(n => n.endsWith('-unsigned.hap'));
  assert.ok(name);
  const bytes = await fs.readFile(path.join(directory, name));
  const entries = readZipEntries(bytes, { count: 20000, entryBytes: 128 * 1024 * 1024,
    totalBytes: 256 * 1024 * 1024, ratio: 1000, dataOnly: false });
  return { bytes, entries };
}
try {
  await fs.cp(path.join(repo, 'tests/fixtures/OHMateIdeFixture'), root, { recursive: true,
    filter: source => !path.relative(path.join(repo, 'tests/fixtures/OHMateIdeFixture'), source).split(path.sep)
      .some(p => ['build', '.hvigor', '.ohmate', 'oh_modules', '.idea', '.preview'].includes(p)) });
  await fs.writeFile(path.join(root, 'ohmate.config.json5'), '{qualityChecks:{enabled:false}}');
  const plan = await integrationPlan(root, { kitModules: ['entry'] });
  assert.equal(plan.kit.startup?.status, 'planned');
  await applyIntegration(root, plan);
  assert.equal((await integrationPlan(root)).files.length, 0);
  cases.push('pure-plan-and-idempotent-single-entry-startup');
  assert.equal(await build('debug'), 0, await fs.readFile(path.join(output, 'debug.log'), 'utf8'));
  const debug = await artifact();
  assert.ok(debug.entries.some(e => e.data.includes(Buffer.from('OHMATE_DEBUG_KIT_RUNTIME'))));
  cases.push('generated-bootstrap-compiles-with-bundled-har');
  assert.notEqual(await build('release'), 0, 'Missing device/size evidence must still block release');
  const release = await artifact();
  assert.deepEqual(inspectReleaseEntries(release.entries), []);
  const guard = JSON.parse(await fs.readFile(path.join(root, '.ohmate/reports/release-entry-default.json'), 'utf8'));
  assert.deepEqual(guard.errors, []);
  assert.deepEqual(guard.missing.sort(), ['behavior', 'size']);
  assert.equal(guard.layers.artifact, 'passed');
  cases.push('release-bytecode-removes-har-and-still-requires-behavior-size');
  await fs.copyFile(path.join(root, '.ohmate/reports/release-entry-default.json'), path.join(output, 'release-report.json'));
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({
    status: 'passed', cases, fixture: root, harIdentity: hash(await fs.readFile(path.join(root, '.ohmate/ohmate-debug-kit.har'))),
    pluginIdentity: hash(await fs.readFile(path.join(root, '.ohmate/hvigor-plugin.cjs'))),
    debugIdentity: hash(debug.bytes), releaseIdentity: hash(release.bytes),
    limitations: ['Unsigned compile/artifact checks only; startup device UI, size and native Undo/Redo remain separate.']
  }, null, 2));
  console.log(cases.join('\n'));
} catch (error) {
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ status: 'failed', cases, fixture: root, error: String(error) }, null, 2));
  throw error;
}
