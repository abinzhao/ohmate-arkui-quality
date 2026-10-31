import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { integrationPlan } from '../packages/core/src/integration.js';
import { applyIntegration } from '../packages/hvigor-plugin/src/integration.js';
import { readZipEntries } from '../packages/core/src/crash-import.js';
const repo = path.resolve(import.meta.dirname, '..');
const JSON5 = createRequire(path.join(repo, 'packages/core/package.json'))('json5');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-har-consumer-'));
const output = path.join(repo, 'build/har-consumer-verification');
await fs.mkdir(output, { recursive: true });
const cases: string[] = [];
try {
  await fs.cp(path.join(repo, 'packages/OHMateDebugKit'), root, { recursive: true,
    filter: file => !path.relative(path.join(repo, 'packages/OHMateDebugKit'), file).split(path.sep)
      .some(part => ['debugkit', 'build', '.hvigor', 'oh_modules', '.ohmate', '.idea'].includes(part)) &&
      path.basename(file) !== 'BuildProfile.ets' && !path.basename(file).includes('lock') });
  const profile = JSON5.parse(await fs.readFile(path.join(root, 'build-profile.json5'), 'utf8'));
  profile.modules = profile.modules.filter((m: { name: string }) => m.name !== 'debugkit');
  await fs.writeFile(path.join(root, 'build-profile.json5'), JSON.stringify(profile, null, 2));
  const manifest = JSON5.parse(await fs.readFile(path.join(root, 'entry/oh-package.json5'), 'utf8'));
  delete manifest.dependencies['@ohmate/debug-kit'];
  await fs.writeFile(path.join(root, 'entry/oh-package.json5'), JSON.stringify(manifest, null, 2));
  await fs.writeFile(path.join(root, 'ohmate.config.json5'), '{qualityChecks:{enabled:false}}');
  await fs.writeFile(path.join(root, 'hvigorfile.ts'), "import { appTasks } from '@ohos/hvigor-ohos-plugin';\nexport default { system: appTasks, plugins: [] };\n");
  const plan = await integrationPlan(root, { kitModules: ['entry'] });
  await applyIntegration(root, plan);
  await assert.rejects(fs.stat(path.join(root, 'debugkit')));
  const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const harIdentity = hash(await fs.readFile(path.join(root, '.ohmate/ohmate-debug-kit.har')));
  assert.equal(harIdentity, hash(await fs.readFile(path.join(repo, 'build/node/ohmate-debug-kit.har'))));
  cases.push('only-bundled-binary-har-without-source-module');
  const log = await fs.open(path.join(output, 'consumer-build.log'), 'w');
  let code: number | null;
  try {
    code = await new Promise((resolve, reject) => {
      const child = spawn('devecocli', ['build', '--modules', 'entry', '--build-mode', 'debug'],
        { cwd: root, stdio: ['ignore', log.fd, log.fd] });
      const timer = setTimeout(() => child.kill('SIGKILL'), 180000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('close', code => { clearTimeout(timer); resolve(code); });
    });
  } finally { await log.close(); }
  assert.equal(code, 0, await fs.readFile(path.join(output, 'consumer-build.log'), 'utf8'));
  const dir = path.join(root, 'entry/build/default/outputs/default');
  const name = (await fs.readdir(dir)).find(n => n.endsWith('-unsigned.hap'))!;
  const bytes = await fs.readFile(path.join(dir, name));
  const entries = readZipEntries(bytes, { count: 20000, entryBytes: 128 * 1024 * 1024, totalBytes: 256 * 1024 * 1024,
    ratio: 1000, dataOnly: false });
  assert.ok(entries.some(e => e.data.includes(Buffer.from('OHMATE_DEBUG_KIT_RUNTIME'))));
  cases.push('official-cli-compiled-consumer-with-runtime-bytecode');
  await applyIntegration(root, await integrationPlan(root, { action: 'remove' }));
  assert.deepEqual(JSON5.parse(await fs.readFile(path.join(root, 'entry/oh-package.json5'), 'utf8')), manifest);
  cases.push('removal-restores-consumer-dependencies');
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ status: 'passed', cases, harIdentity,
    hapIdentity: hash(bytes), fixture: root, limitations: ['仅独立HAR消费编译；未签名、未执行设备功能'] }, null, 2));
  console.log(cases.join('\n'));
} catch (error) {
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ status: 'failed', cases, fixture: root, error: String(error) }, null, 2));
  throw error;
}
