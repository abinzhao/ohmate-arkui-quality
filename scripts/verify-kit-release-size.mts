import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { stableHash } from '../packages/contracts/src/index.js';
import { readZipEntries } from '../packages/core/src/crash-import.js';
import { inspectReleaseEntries } from '../packages/hvigor-plugin/src/release-guard.js';

const repo = path.resolve(import.meta.dirname, '..');
const JSON5 = createRequire(path.join(repo, 'packages/core/package.json'))('json5');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-release-size-'));
const output = path.join(repo, 'build/release-size-verification');
const home = process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
await fs.mkdir(output, { recursive: true });
async function prepare(name: string) {
  const root = path.join(temp, name);
  await fs.cp(path.join(repo, 'packages/OHMateDebugKit'), root, { recursive: true,
    filter: file => !path.relative(path.join(repo, 'packages/OHMateDebugKit'), file).split(path.sep)
      .some(part => ['debugkit', 'build', '.hvigor', 'oh_modules', '.ohmate', '.idea'].includes(part)) &&
      path.basename(file) !== 'BuildProfile.ets' && !path.basename(file).includes('lock') });
  const profile = JSON5.parse(await fs.readFile(path.join(root, 'build-profile.json5'), 'utf8'));
  profile.modules = profile.modules.filter((m: { name: string }) => m.name !== 'debugkit');
  await fs.writeFile(path.join(root, 'build-profile.json5'), JSON.stringify(profile, null, 2));
  return root;
}
async function run(root: string, name: string, expected: number) {
  const result = await new Promise<{ code: number; log: string }>((resolve, reject) => {
    const child = spawn(path.join(home, 'tools/node/bin/node'), [path.join(home, 'tools/hvigor/bin/hvigorw.js'),
      'assembleApp', '--mode', 'project', '-p', 'product=default', '-p', 'buildMode=release', '--no-daemon'],
    { cwd: root, env: { ...process.env, DEVECO_HOME: home, DEVECO_SDK_HOME: path.join(home, 'sdk'),
      JAVA_HOME: path.join(home, 'jbr/Contents/Home'), OHMATE_DEBUG_KIT: 'auto' } });
    let log = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 90000);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => {
      if (log.length < 4 * 1024 * 1024) log += String(data);
    });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer); resolve({ code: code ?? -1, log }); });
  });
  await fs.writeFile(path.join(output, name + '.log'), result.log);
  expected === 0 ? assert.equal(result.code, 0, result.log.slice(-6000)) : assert.notEqual(result.code, 0);
  if (expected) assert.match(result.log, /RELEASE_GUARD: incomplete/);
}
async function artifact(root: string) {
  const dir = path.join(root, 'entry/build/default/outputs/default');
  const name = (await fs.readdir(dir)).find(name => name.endsWith('-unsigned.hap'));
  assert.ok(name);
  const bytes = await fs.readFile(path.join(dir, name));
  const entries = readZipEntries(bytes, { count: 20000, entryBytes: 128 * 1024 * 1024,
    totalBytes: 256 * 1024 * 1024, ratio: 1000, dataOnly: false });
  assert.deepEqual(inspectReleaseEntries(entries), []);
  return { sha256: hash(bytes), compressedBytes: bytes.length,
    contentHash: stableHash(entries.map(entry => [entry.name, hash(entry.data)]).sort((a, b) => a[0].localeCompare(b[0]))),
    uncompressedBytes: entries.reduce((n, entry) => n + entry.data.length, 0) };
}
try {
  const candidate = await prepare('candidate'), baseline = await prepare('baseline');
  await fs.mkdir(path.join(candidate, '.ohmate'));
  await fs.copyFile(path.join(repo, 'build/node/hvigor-plugin.cjs'), path.join(candidate, '.ohmate/hvigor-plugin.cjs'));
  await fs.copyFile(path.join(repo, 'build/node/ohmate-debug-kit.har'), path.join(candidate, '.ohmate/ohmate-debug-kit.har'));
  await fs.writeFile(path.join(candidate, 'hvigorfile.ts'), "import { appTasks } from '@ohos/hvigor-ohos-plugin';\n" +
    "import { ohmateQuality } from './.ohmate/hvigor-plugin.cjs';\nexport default { system: appTasks, plugins: [ohmateQuality()] };\n");
  for (const root of [candidate, baseline]) {
    const file = path.join(root, 'entry/oh-package.json5');
    const manifest = JSON5.parse(await fs.readFile(file, 'utf8'));
    delete manifest.dependencies['@ohmate/debug-kit'];
    if (root === candidate) manifest.dependencies['@ohmate/debug-kit'] = 'file:../.ohmate/ohmate-debug-kit.har';
    await fs.writeFile(file, JSON.stringify(manifest, null, 2));
  }
  // Baseline has no plugin/HAR. Preserve the same inert public compile-time fields and pruning policy.
  await fs.writeFile(path.join(baseline, 'hvigorfile.ts'),
    "import { appTasks } from '@ohos/hvigor-ohos-plugin';\nexport default { system: appTasks, plugins: [] };\n");
  const profileFile = path.join(baseline, 'entry/build-profile.json5');
  const profile = JSON5.parse(await fs.readFile(profileFile, 'utf8'));
  for (const option of [profile.buildOption, ...profile.buildOptionSet]) {
    option.arkOptions ??= {};
    option.arkOptions.buildProfileFields = { ...option.arkOptions.buildProfileFields, OHMATE_DEBUG_KIT: false };
    option.arkOptions.branchElimination = true;
  }
  await fs.writeFile(profileFile, JSON.stringify(profile, null, 2));
  // Install the same declared test dependencies in both workspaces. The policy setter
  // forces ohpm on the candidate; omitting baseline installation changes pkgContextInfo.
  for (const root of [candidate, baseline]) {
    const log = execFileSync(path.join(home, 'tools/node/bin/node'),
      [path.join(home, 'tools/ohpm/bin/pm-cli.js'), 'install', '--all'],
      { cwd: root, encoding: 'utf8', timeout: 90000, maxBuffer: 4 * 1024 * 1024 });
    await fs.writeFile(path.join(output, path.basename(root) + '-install.log'), log);
  }
  await run(candidate, 'candidate-release', 1);
  await run(baseline, 'baseline-no-kit-release', 0);
  const current = await artifact(candidate), base = await artifact(baseline);
  // Freeze a zero-byte payload increase before comparing, rather than deriving a tolerance from the result.
  assert.ok(current.uncompressedBytes <= base.uncompressedBytes,
    `Release payload increase: ${current.uncompressedBytes - base.uncompressedBytes}`);
  const reportFile = path.join(candidate, '.ohmate/reports/release-entry-default.json');
  const report = JSON.parse(await fs.readFile(reportFile, 'utf8'));
  assert.equal(report.artifact.contentHash, current.contentHash);
  const measurement = JSON.stringify({ candidate: current, baseline: base,
    configuration: 'API26/default/release, same Entry source, no obfuscation, OHMATE_DEBUG_KIT=false, branchElimination=true',
    maximumIncreaseBytes: 0, increaseBytes: current.uncompressedBytes - base.uncompressedBytes }, null, 2);
  const evidenceRoot = path.join(candidate, '.ohmate/release-evidence');
  await fs.mkdir(evidenceRoot, { recursive: true });
  await fs.writeFile(path.join(evidenceRoot, 'size-measurement.json'), measurement);
  await fs.writeFile(path.join(evidenceRoot, `${current.contentHash}.json`), JSON.stringify({
    schemaVersion: '1.0', contentHash: current.contentHash, policyIdentity: report.policy.identity,
    size: { status: 'passed', baselineContentHash: base.contentHash, baselineBytes: base.uncompressedBytes,
      candidateBytes: current.uncompressedBytes, maximumIncreaseBytes: 0, evidenceFiles: ['size-measurement.json'] },
    files: { 'size-measurement.json': hash(measurement) }
  }, null, 2));
  await run(candidate, 'release-size-only-still-blocked', 1);
  const checked = JSON.parse(await fs.readFile(reportFile, 'utf8'));
  assert.equal(checked.layers.size, 'passed');
  assert.deepEqual(checked.missing, ['behavior']);
  await fs.copyFile(reportFile, path.join(output, 'release-report.json'));
  await fs.writeFile(path.join(output, 'size-measurement.json'), measurement);
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ status: 'passed',
    cases: ['same-source-no-kit-baseline', 'zero-byte-uncompressed-increase', 'size-evidence-accepted-behavior-still-blocked'],
    candidate, baseline, artifact: current, baselineArtifact: base,
    limitations: ['Unsigned artifacts only; device behavior remains missing. No signing or behavior evidence fabricated.'] }, null, 2));
  console.log('Release体积基线通过；缺少设备行为时Guard仍阻断');
} catch (error) {
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ status: 'failed', temp, error: String(error) }, null, 2));
  throw error;
}
