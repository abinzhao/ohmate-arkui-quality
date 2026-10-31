import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { stableHash } from '/Users/bytedance/Documents/my-demo/HM/ohmate-studio/ohmate-arkui-quality/packages/contracts/src/index.js';
import { readZipEntries } from '/Users/bytedance/Documents/my-demo/HM/ohmate-studio/ohmate-arkui-quality/packages/core/src/crash-import.js';
import { inspectReleaseEntries } from '/Users/bytedance/Documents/my-demo/HM/ohmate-studio/ohmate-arkui-quality/packages/hvigor-plugin/src/release-guard.js';

const repo = "/Users/bytedance/Documents/my-demo/HM/ohmate-studio/ohmate-arkui-quality";
const home = process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
const signedSource = process.env.OHMATE_DEVICE_PROJECT;
const output = path.join(repo, 'build/release-device-verification', String(Date.now()));
await fs.mkdir(output, { recursive: true });
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const hdc = path.join(home, 'sdk/default/openharmony/toolchains/hdc');
const bundle = 'io.ohmate.debug.demo';
const sandbox = `/data/app/el2/100/base/${bundle}/haps/entry`;
const result: any = { status: 'incomplete', cases: [], limitations: [
  'API26 emulator, same-content signed no-Kit baseline; not physical-device certification.',
  'Listener exclusion combines absence of Kit implementation/loading in bytecode with real foreground/background observation.',
  'Existing debug data is retained; this verifies no new or modified Kit files, not deletion of old debug data.'
] };
let project = repo;
let sequence = 0;
async function run(command: string, args: string[], name: string, timeout = 90000, cwd = project) {
  const logFile = path.join(output, `${++sequence}-${name}.log`);
  const log = await fs.open(logFile, 'wx');
  try {
    const code = await new Promise<number>((resolve, reject) => {
      const child = spawn(command, command === hdc ? ['-t', '127.0.0.1:5555', ...args] : command === 'devecocli' && args[0] === 'ui' ? [...args, '--device', '127.0.0.1:5555'] : args, { cwd, stdio: ['ignore', log.fd, log.fd],
        env: { ...process.env, DEVECO_HOME: home, DEVECO_SDK_HOME: path.join(home, 'sdk'),
          JAVA_HOME: path.join(home, 'jbr/Contents/Home') } });
      const timer = setTimeout(() => child.kill('SIGTERM'), timeout);
      const kill = setTimeout(() => child.kill('SIGKILL'), timeout + 5000);
      child.once('error', error => { clearTimeout(timer); clearTimeout(kill); reject(error); });
      child.once('close', code => { clearTimeout(timer); clearTimeout(kill); resolve(code ?? -1); });
    });
    assert.equal(code, 0, `${name} failed; see ${logFile}`);
  } finally { await log.close(); }
  return fs.readFile(logFile, 'utf8');
}
const cli = (args: string[], name: string) => run('devecocli', args, name, 180000);
const shell = (args: string[], name: string) => run(hdc, ['shell', ...args], name);
async function payload(file: string) {
  const data = await fs.readFile(file);
  const entries = readZipEntries(data, { count: 20000, entryBytes: 128 * 1024 * 1024,
    totalBytes: 256 * 1024 * 1024, ratio: 1000, dataOnly: false });
  assert.deepEqual(inspectReleaseEntries(entries), []);
  return { sha256: hash(data), contentHash: stableHash(entries.map(e => [e.name, hash(e.data)])
    .sort((a, b) => a[0].localeCompare(b[0]))), entries };
}
async function copySource(from: string, to: string) {
  await fs.cp(from, to, { recursive: true, filter: file =>
    !path.relative(from, file).split(path.sep).some(part =>
      ['build', '.hvigor', 'oh_modules', '.idea', '.test', '.preview', '.DS_Store'].includes(part)) &&
    path.basename(file) !== 'BuildProfile.ets' });
}
async function snapshot(name: string) {
  // Query only the test application's declared Kit namespace; do not dump preferences values.
  const listing = await shell(['find', `${sandbox}/files/ohmate_entry`, `${sandbox}/preferences`, '-type', 'f'], name + '-list');
  assert.ok(!/Permission denied|No such file|not found/.test(listing), 'Kit namespace cannot be observed');
  const names = listing.trim().split('\n').filter(file =>
    file.startsWith(`${sandbox}/files/ohmate_entry/`) || file === `${sandbox}/preferences/ohmate_entry`).sort();
  assert.ok(names.includes(`${sandbox}/files/ohmate_entry/current.json`) &&
    names.includes(`${sandbox}/preferences/ohmate_entry`), 'Requires an existing debug run as the observation baseline');
  const values = [];
  for (const file of names) {
    assert.match(file, /^\/[A-Za-z0-9_./-]+$/);
    const digest = (await shell(['sha256sum', file], name + '-hash')).trim().split(/\s+/)[0];
    assert.match(digest, /^[a-f0-9]{64}$/);
    const stat = (await shell(['stat', '-c', '%s:%Y', file], name + '-stat')).trim();
    assert.match(stat, /^\d+:\d+$/);
    values.push({ file: file.slice(sandbox.length), sha256: digest, stat });
  }
  await fs.writeFile(path.join(output, `${name}.json`), JSON.stringify(values, null, 2));
  return values;
}
const parseArray = (text: string) => JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
const flatten = (nodes: any[]): any[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);
async function layout(name: string) {
  const nodes = flatten(parseArray(await cli(['ui', 'layout', '--format', 'json', '--mode', 'simplified'], name)));
  assert.ok(nodes.some(node => node.id === 'demo-counter'), 'Release business page is not visible');
  assert.ok(!nodes.some(node => node.id?.startsWith('ohmate.') ||
    ['调试中心', '启用调试', '打开面板', 'Debug Center', 'Enable debug'].includes(node.text)),
  'Release exposes a debug entry');
  return nodes;
}
async function increment(name: string, expected: number) {
  const nodes = await layout(name + '-before'), button = nodes.find(node => node.id === 'demo-count-button');
  assert.ok(button?.clickable);
  const [x1, y1, x2, y2] = button.bounds;
  await cli(['ui', 'click', String(Math.round((x1 + x2) / 2)), String(Math.round((y1 + y2) / 2))], name + '-tap');
  const after = await layout(name + '-after');
  assert.equal(after.find(node => node.id === 'demo-counter')?.text, String(expected));
}
try {
  assert.ok(signedSource, 'Set OHMATE_DEVICE_PROJECT to the existing same-source signed demo; no signing is generated.');
  assert.equal(await run('bash', [path.join(repo, '../.trae/skills/harmonyos-deveco-cli/scripts/preflight.sh'),
    signedSource], 'signed-preflight').then(() => true), true);
  const available = parseArray(await run('devecocli', ['device', 'list', '--format', 'json'], 'devices', 30000, signedSource));
  const devices = available.filter((d: any) => d.kind === 'emulator' && d.name === 'OhosmateAudit20261023');
  result.target = { name: 'OhosmateAudit20261023', explicit: true, availableDeviceKinds: available.map((d: any) => d.kind), selectedCount: devices.length };
  assert.equal(devices.length, 1); assert.equal(devices[0].kind, 'emulator');
  await fs.writeFile(path.join(output, '2-devices.log'), JSON.stringify({ selectedCount: 1, kind: 'emulator', availableCount: available.length, explicitlySelected: true }));
  // Rebuild the current candidate and independent no-Kit baseline. The candidate must still be blocked.
  await run('pnpm', ['exec', 'tsx', 'scripts/verify-kit-release-size.mts'], 'size-baseline', 240000, repo);
  const measurement = JSON.parse(await fs.readFile(path.join(repo, 'build/release-size-verification/result.json'), 'utf8'));
  assert.equal(measurement.status, 'passed');
  assert.equal(measurement.artifact.contentHash, measurement.baselineArtifact.contentHash,
    'A different baseline cannot authorize candidate behavior');
  project = path.join(path.dirname(measurement.baseline), 'device-baseline');
  await copySource(measurement.baseline, project);
  // Preserve the existing signing region verbatim without parsing or emitting it. Only the
  // trailing public modules array changes: extra declared modules change resource IDs.
  const signedProfile = await fs.readFile(path.join(signedSource, 'build-profile.json5'), 'utf8');
  const baselineProfile = await fs.readFile(path.join(project, 'build-profile.json5'), 'utf8');
  const modulesTail = /(?:\r?\n)[ \t]*(?:"modules"|modules)\s*:\s*\[[\s\S]*\],?[ \t\r\n]*\}[ \t\r\n]*$/;
  const tail = baselineProfile.match(modulesTail)?.[0];
  assert.ok(tail && signedProfile.match(modulesTail), 'Profile modules must be a distinct trailing public field');
  await fs.writeFile(path.join(project, 'build-profile.json5'), signedProfile.replace(modulesTail, tail));
  await run('bash', [path.join(repo, '../.trae/skills/harmonyos-deveco-cli/scripts/preflight.sh'), project], 'device-preflight');
  await run(path.join(home, 'tools/node/bin/node'), [path.join(home, 'tools/ohpm/bin/pm-cli.js'),
    'install', '--all'], 'signed-baseline-install');
  await run(path.join(home, 'tools/node/bin/node'), [path.join(home, 'tools/hvigor/bin/hvigorw.js'), 'assembleApp',
    '--mode', 'project', '-p', 'product=default', '-p', 'buildMode=release', '--no-daemon'], 'signed-baseline-build');
  const hap = path.join(project, 'entry/build/default/outputs/default/entry-default-signed.hap');
  const unsignedHap = path.join(project, 'entry/build/default/outputs/default/entry-default-unsigned.hap');
  const built = await payload(unsignedHap), signed = await payload(hap);
  assert.equal(built.contentHash, measurement.artifact.contentHash,
    'Signing/build changed payload; refuse to use this device run for the guarded candidate');
  const unsignedNames = new Set(built.entries.map(entry => entry.name));
  for (const entry of built.entries) assert.deepEqual(signed.entries.find(item => item.name === entry.name)?.data,
    entry.data, `Official signing changed compiled payload: ${entry.name}`);
  const added = signed.entries.filter(entry => !unsignedNames.has(entry.name));
  assert.deepEqual(added.map(entry => entry.name), ['.pages.info']);
  // The current official SignHap adds this eight-byte page map. Keep both complete
  // package hashes and the exact added bytes; never rewrite or normalize either HAP.
  assert.equal(added[0].data.toString('hex'), '2022222222222202', 'Unknown signing metadata requires review');
  result.contentHash = built.contentHash;
  result.unsignedHapHash = built.sha256;
  result.signedHapHash = signed.sha256;
  result.signedContentHash = signed.contentHash;
  result.signingMetadata = { name: added[0].name, hex: added[0].data.toString('hex') };
  result.cases.push('baseline-candidate-identical-compiled-content-and-signer-only-page-map');
  const assembly = await fs.readFile(path.join(measurement.candidate, '.ohmate/reports/entry-default-0.pa'), 'utf8');
  assert.doesNotMatch(assembly, /dynamicimport|addWatcher|OHMATE_DEBUG_KIT_RUNTIME|ohmate_vconsole|@ohmate\/debug-kit/);
  const entryHook = assembly.match(/\.function [^\n]*pages\.Index[^\n]*>#aboutToAppear[^\n]*\{([\s\S]*?)\n\}/)?.[1];
  assert.ok(entryHook, 'Cannot establish the production entry lifecycle');
  assert.doesNotMatch(entryHook, /newobj|call|definefunc|import/);
  await fs.writeFile(path.join(output, 'entry-appearance.pa'), entryHook);
  await fs.copyFile(path.join(measurement.candidate, '.ohmate/reports/entry-default-0.pa'),
    path.join(output, 'production.pa'));
  // Stop debug collection before the baseline snapshot; do not erase any previously captured evidence.
  await shell(['aa', 'force-stop', bundle], 'stop-debug');
  const before = await snapshot('before');
  await cli(['run', '--module', 'entry', '--product', 'default', '--build-mode', 'release',
    '--device', devices[0].name, '--skip-build'], 'release-run');
  const first = await layout('release-home');
  assert.equal(first.find(node => node.id === 'demo-counter')?.text, '0');
  for (let i = 1; i <= 5; i++) await increment(`count-${i}`, i);
  await shell(['uitest', 'uiInput', 'keyEvent', 'Home'], 'background');
  await shell(['aa', 'start', '-a', 'EntryAbility', '-b', bundle], 'foreground');
  await increment('resumed-count', 6);
  await cli(['ui', 'screenshot', '--path', path.join(output, 'release-business.png')], 'release-screenshot');
  await shell(['aa', 'force-stop', bundle], 'release-stop');
  await shell(['aa', 'start', '-a', 'EntryAbility', '-b', bundle], 'release-restart');
  const restarted = await layout('release-restarted');
  assert.equal(restarted.find(node => node.id === 'demo-counter')?.text, '0');
  await increment('restarted-count', 1);
  const after = await snapshot('after');
  assert.deepEqual(after, before, 'Production changed Kit preferences or collected files');
  assert.equal((await payload(hap)).sha256, signed.sha256, 'Installed build changed during verification');
  const checks = ['no-entry', 'no-listener', 'no-preferences', 'no-collection', 'business-smoke'];
  result.cases.push(...checks);
  result.measuredAt = new Date().toISOString();
  const evidenceRoot = path.join(measurement.candidate, '.ohmate/release-evidence');
  const evidenceFile = path.join(evidenceRoot, `${built.contentHash}.json`);
  const evidence = JSON.parse(await fs.readFile(evidenceFile, 'utf8'));
  const behaviorFile = 'device-behavior.json';
  const behavior = JSON.stringify({ ...result, status: 'passed',
    before, after, checks, entryHook,
    files: Object.fromEntries(await Promise.all((await fs.readdir(output)).map(async name =>
      [name, hash(await fs.readFile(path.join(output, name)))]))) }, null, 2);
  await fs.writeFile(path.join(evidenceRoot, behaviorFile), behavior);
  evidence.behavior = { status: 'passed', checks, measuredAt: result.measuredAt, evidenceFiles: [behaviorFile] };
  evidence.files[behaviorFile] = hash(behavior);
  await fs.writeFile(evidenceFile, JSON.stringify(evidence, null, 2));
  await run(path.join(home, 'tools/node/bin/node'), [path.join(home, 'tools/hvigor/bin/hvigorw.js'), 'assembleApp',
    '--mode', 'project', '-p', 'product=default', '-p', 'buildMode=release', '--no-daemon'],
  'candidate-five-layer-guard', 90000, measurement.candidate);
  const guardFile = path.join(measurement.candidate, '.ohmate/reports/release-entry-default.json');
  const guard = JSON.parse(await fs.readFile(guardFile, 'utf8'));
  assert.equal(guard.status, 'completed');
  assert.equal(guard.artifact.contentHash, built.contentHash);
  assert.deepEqual(Object.values(guard.layers), ['passed', 'passed', 'passed', 'passed', 'passed']);
  await fs.copyFile(guardFile, path.join(output, 'release-report.json'));
  await fs.copyFile(path.join(evidenceRoot, behaviorFile), path.join(output, behaviorFile));
  await fs.copyFile(path.join(evidenceRoot, 'size-measurement.json'), path.join(output, 'size-measurement.json'));
  result.cases.push('standard-guard-five-layers-completed');
  result.status = 'passed';
} catch (error) {
  result.status = 'failed'; result.error = String(error); process.exitCode = 1;
} finally {
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
  console.log(`${result.status}: ${result.cases.length} release checks; ${output}`);
}
