import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { integrationPlan } from '../packages/core/src/integration.js';
import { applyIntegration } from '../packages/hvigor-plugin/src/integration.js';
import { readZipEntries } from '../packages/core/src/crash-import.js';
import { inspectReleaseEntries } from '../packages/hvigor-plugin/src/release-guard.js';
import { stableHash } from '../packages/contracts/src/index.js';

const repo = path.resolve(import.meta.dirname, '..');
const home = process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
const source = process.env.OHMATE_DEVICE_PROJECT;
const JSON5 = createRequire(path.join(repo, 'packages/core/package.json'))('json5');
const output = path.join(repo, 'build/kit-startup-device', String(Date.now()));
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-startup-device-'));
const candidate = path.join(temp, 'candidate'), baseline = path.join(temp, 'baseline');
const hdc = path.join(home, 'sdk/default/openharmony/toolchains/hdc');
const bundle = 'io.ohmate.debug.demo';
const sandbox = `/data/app/el2/100/base/${bundle}/haps/entry`;
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const result: any = { status: 'incomplete', cases: [], candidate, baseline, limitations: [
  'API26 single emulator and existing test-app signing; not physical-device or official certification.',
  'Size baseline uses identical generated host source, no HAR/plugin, and the same false build fields.',
  'Listener exclusion uses actual lifecycle bytecode plus foreground/background device behavior.'
] };
await fs.mkdir(output, { recursive: true });
let sequence = 0;
async function run(command: string, args: string[], name: string, cwd = candidate, expected = 0, timeout = 180000) {
  const file = path.join(output, `${++sequence}-${name}.log`), handle = await fs.open(file, 'wx');
  try {
    const code = await new Promise<number>((resolve, reject) => {
      const child = spawn(command, args, { cwd, stdio: ['ignore', handle.fd, handle.fd], env: { ...process.env,
        DEVECO_HOME: home, DEVECO_SDK_HOME: path.join(home, 'sdk'), JAVA_HOME: path.join(home, 'jbr/Contents/Home') } });
      const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('close', code => { clearTimeout(timer); resolve(code ?? -1); });
    });
    expected === 0 ? assert.equal(code, 0, `${name}: ${file}`) : assert.notEqual(code, 0, name);
  } finally { await handle.close(); }
  return fs.readFile(file, 'utf8');
}
const cli = (args: string[], name: string, cwd = candidate) => run('devecocli', args, name, cwd);
const shell = (args: string[], name: string) => run(hdc, ['shell', ...args], name);
const parse = (s: string) => JSON.parse(s.slice(s.indexOf('['), s.lastIndexOf(']') + 1));
const flatten = (tree: any[]): any[] => tree.flatMap(node => [node, ...flatten(node.children ?? [])]);
const contains = (node: any, id: string): boolean =>
  node.id === id || node.text === id || (node.children ?? []).some((child: any) => contains(child, id));
async function layout() { return flatten(parse(await cli(['ui', 'layout', '--format', 'json', '--mode', 'simplified'], 'layout'))); }
async function tap(id: string) {
  const nodes = await layout();
  const matches = nodes.filter(n => n.clickable && contains(n, id) &&
    !(n.children ?? []).some((child: any) => flatten([child]).some(item => item.clickable && contains(item, id))));
  assert.equal(matches.length, 1, `Unique visible target: ${id}`);
  const [x1, y1, x2, y2] = matches[0].bounds;
  assert.ok(x2 - x1 > 10 && y2 - y1 > 10, `Clipped target: ${id}`);
  await cli(['ui', 'click', String(Math.round((x1 + x2) / 2)), String(Math.round((y1 + y2) / 2))], 'tap');
}
async function reveal(id: string) {
  for (let i = 0; i < 8; i++) {
    const nodes = await layout();
    if (nodes.some(n => n.clickable && (n.id === id || n.text === id) && n.bounds[3] - n.bounds[1] >= 100)) return;
    const root = nodes.find(n => n.id === 'ohmate.navigation');
    assert.ok(root, 'Panel must be present to scroll');
    const [l, t, r, b] = root.bounds, x = Math.round(l + (r - l) * .8);
    await cli(['ui', 'swipe', String(x), String(Math.round(t + (b - t) * .8)),
      String(x), String(Math.round(t + (b - t) * .25)), '--speed', '1700'], 'scroll');
  }
  assert.fail(`Cannot reveal ${id}`);
}
async function open() {
  const nodes = await layout();
  if (nodes.some(n => n.id === 'ohmate.activate')) await tap('ohmate.activate');
  else if (!nodes.some(n => n.id === 'ohmate.close')) await tap('ohmate.entry');
  assert.ok((await layout()).some(n => n.id === 'ohmate.close'));
}
async function restart() {
  await shell(['aa', 'force-stop', bundle], 'stop');
  await shell(['aa', 'start', '-a', 'EntryAbility', '-b', bundle], 'start');
}
async function backToBusiness() {
  // A previous run may have persisted a module. Back must unwind it before closing the panel.
  for (let i = 0; i < 6; i++) {
    const nodes = await layout();
    assert.ok(nodes.some(n => n.id === 'startup-counter'), 'Panel back must retain the business page');
    if (!nodes.some(n => n.id === 'ohmate.close')) return;
    await shell(['uitest', 'uiInput', 'keyEvent', 'Back'], 'back-panel');
  }
  assert.fail('Panel did not close after unwinding its navigation');
}
async function count(value: number, release = false) {
  await tap('startup-count-button');
  const nodes = await layout();
  assert.equal(nodes.find(n => n.id === 'startup-counter')?.text, String(value));
  if (release) assert.ok(!nodes.some(n => n.id === 'ohmate.entry' || n.id === 'ohmate.activate' || n.id === 'ohmate.overlay'));
}
async function copy(from: string, to: string, excluded: string[] = []) {
  await fs.cp(from, to, { recursive: true, filter: file =>
    !path.relative(from, file).split(path.sep).some(p =>
      ['build', '.hvigor', 'oh_modules', '.idea', '.preview', ...excluded].includes(p)) &&
    path.basename(file) !== 'BuildProfile.ets' });
}
async function build(root: string, mode: string, expected = 0) {
  return run(path.join(home, 'tools/node/bin/node'), [path.join(home, 'tools/hvigor/bin/hvigorw.js'),
    'assembleApp', '--mode', 'project', '-p', 'product=default', '-p', `buildMode=${mode}`, '--no-daemon'],
  `${path.basename(root)}-${mode}`, root, expected);
}
const hap = (root: string, signed: boolean) => path.join(root, `entry/build/default/outputs/default/entry-default-${signed ? 'signed' : 'unsigned'}.hap`);
async function payload(file: string) {
  const bytes = await fs.readFile(file);
  const entries = readZipEntries(bytes, { count: 20000, entryBytes: 128 * 1024 * 1024,
    totalBytes: 256 * 1024 * 1024, ratio: 1000, dataOnly: false });
  return { entries, identity: { sha256: hash(bytes), compressedBytes: bytes.length,
    uncompressedBytes: entries.reduce((n, e) => n + e.data.length, 0),
    contentHash: stableHash(entries.map(e => [e.name, hash(e.data)]).sort((a, b) => a[0].localeCompare(b[0]))) } };
}
async function snapshot(name: string) {
  const listing = await shell(['find', `${sandbox}/files/ohmate_entry`, `${sandbox}/preferences`, '-type', 'f'], name + '-list');
  assert.doesNotMatch(listing, /No such file|Permission denied/);
  const files = listing.trim().split('\n').filter(f => f.startsWith(`${sandbox}/files/ohmate_entry/`) ||
    f === `${sandbox}/preferences/ohmate_entry`).sort();
  assert.ok(files.includes(`${sandbox}/preferences/ohmate_entry`));
  const values = [];
  for (const file of files) {
    assert.match(file, /^\/[A-Za-z0-9_./-]+$/);
    const digest = (await shell(['sha256sum', file], 'storage-hash')).trim().split(/\s+/)[0];
    const stat = (await shell(['stat', '-c', '%s:%Y', file], 'storage-stat')).trim();
    assert.match(digest, /^[a-f0-9]{64}$/); assert.match(stat, /^\d+:\d+$/);
    values.push({ file: file.slice(sandbox.length), sha256: digest, stat });
  }
  await fs.writeFile(path.join(output, `${name}.json`), JSON.stringify(values, null, 2));
  return values;
}
try {
  assert.ok(source, 'OHMATE_DEVICE_PROJECT must identify the existing signed test app.');
  await copy(path.join(repo, 'tests/fixtures/OHMateIdeFixture'), candidate);
  // Reuse only the already authorized test app's identity/signing; never inspect credential fields.
  await copy(path.join(source, 'AppScope'), path.join(candidate, 'AppScope'));
  const signedProfile = await fs.readFile(path.join(source, 'build-profile.json5'), 'utf8');
  const modulesTail = /(?:\r?\n)[ \t]*(?:"modules"|modules)\s*:\s*\[[\s\S]*\],?[ \t\r\n]*\}[ \t\r\n]*$/;
  const tail = (await fs.readFile(path.join(candidate, 'build-profile.json5'), 'utf8')).match(modulesTail)?.[0];
  assert.ok(tail && signedProfile.match(modulesTail));
  await fs.writeFile(path.join(candidate, 'build-profile.json5'), signedProfile.replace(modulesTail, tail));
  const page = path.join(candidate, 'entry/src/main/ets/pages/Index.ets');
  const original = await fs.readFile(page, 'utf8');
  assert.ok(original.includes("Text('下一行是合法反例')"));
  await fs.writeFile(page, "import { common } from '@kit.AbilityKit';\n" +
    original.replace('struct Index {', 'struct Index {\n  @Local private count: number = 0;\n' +
      '  private endAbility(): void {\n' +
      '    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;\n' +
      "    context.terminateSelf().catch((error: Error) => console.error(error.message));\n  }\n")
    .replace("Text('下一行是合法反例')", "Text(this.count.toString()).id('startup-counter')\n      Text('增加计数')\n" +
      "        .id('startup-count-button').onClick(() => { this.count++; })\n" +
      "      Text('结束页面').id('startup-end-button').onClick(() => this.endAbility())"));
  await fs.writeFile(path.join(candidate, 'ohmate.config.json5'), '{qualityChecks:{enabled:false}}');
  await fs.appendFile(path.join(candidate, 'AGENTS.md'), '\n## Generated device verification copy\n' +
    '- Uses existing io.ohmate.debug.demo signing identity on API26/default/entry emulator only.\n' +
    '- Adds a V2 business counter before automatic integration; source is identical in the no-HAR baseline.\n');
  await run('bash', [path.join(repo, '../.trae/skills/harmonyos-deveco-cli/scripts/preflight.sh'), candidate], 'preflight');
  const devices = parse(await cli(['device', 'list', '--format', 'json'], 'devices'));
  assert.equal(devices.length, 1); assert.equal(devices[0].kind, 'emulator');
  // Do not retain hardware identifiers in acceptance output.
  await fs.writeFile(path.join(output, `${sequence}-devices.log`), JSON.stringify({ count: 1, kind: 'emulator' }));
  const plan = await integrationPlan(candidate, { kitModules: ['entry'] });
  assert.equal(plan.kit.startup?.status, 'planned'); await applyIntegration(candidate, plan);
  assert.equal((await integrationPlan(candidate)).files.length, 0);
  result.harIdentity = hash(await fs.readFile(path.join(candidate, '.ohmate/ohmate-debug-kit.har')));
  result.pluginIdentity = hash(await fs.readFile(path.join(candidate, '.ohmate/hvigor-plugin.cjs')));
  await build(candidate, 'debug');
  result.debugIdentity = (await payload(hap(candidate, true))).identity;
  await cli(['run', '--module', 'entry', '--product', 'default', '--build-mode', 'debug',
    '--device', devices[0].name, '--skip-build'], 'debug-run');
  await open(); await backToBusiness();
  await count(1); result.cases.push('generated-startup-overlay-back-and-business-touch');
  await open(); await tap('ohmate.fullscreen'); await reveal('ohmate.module.storage'); await tap('ohmate.module.storage');
  await reveal('恢复默认'); await tap('恢复默认'); await tap('确认');
  assert.ok((await layout()).some(n => n.id === 'ohmate.activate'));
  await restart();
  const disabled = await layout();
  assert.ok(disabled.some(n => n.id === 'ohmate.activate') && !disabled.some(n => n.id === 'ohmate.entry'));
  await cli(['ui', 'screenshot', '--path', path.join(output, 'disabled-restart.png')], 'disabled-screenshot');
  result.cases.push('disabled-setting-survives-process-restart');
  await open(); await tap('ohmate.close'); await count(1);
  await shell(['uitest', 'uiInput', 'keyEvent', 'Home'], 'debug-background');
  await shell(['aa', 'start', '-a', 'EntryAbility', '-b', bundle], 'debug-foreground');
  await count(2);
  await shell(['uitest', 'uiInput', 'keyEvent', 'Back'], 'back-business');
  assert.ok(!(await layout()).some(n => n.id === 'startup-counter'));
  await shell(['aa', 'start', '-a', 'EntryAbility', '-b', bundle], 'return-after-exit');
  await open(); await tap('ohmate.close'); await count(3);
  await tap('startup-end-button');
  assert.ok(!(await layout()).some(n => n.id === 'startup-counter'));
  await shell(['aa', 'start', '-a', 'EntryAbility', '-b', bundle], 'recreate-ability');
  await open(); await tap('ohmate.close'); await count(1);
  result.cases.push('explicit-enable-background-return-and-ability-destruction-reentry');
  await cli(['ui', 'screenshot', '--path', path.join(output, 'debug-entry.png')], 'debug-screenshot');
  await copy(candidate, baseline, ['.ohmate']);
  await fs.writeFile(path.join(baseline, 'hvigorfile.ts'),
    "import { appTasks } from '@ohos/hvigor-ohos-plugin';\nexport default {system:appTasks, plugins:[]};\n");
  const manifestFile = path.join(baseline, 'entry/oh-package.json5');
  const manifest = JSON5.parse(await fs.readFile(manifestFile, 'utf8'));
  delete manifest.dependencies['@ohmate/debug-kit'];
  await fs.writeFile(manifestFile, JSON.stringify(manifest, null, 2));
  const profileFile = path.join(baseline, 'entry/build-profile.json5');
  const profile = JSON5.parse(await fs.readFile(profileFile, 'utf8'));
  for (const option of [profile.buildOption, ...profile.buildOptionSet]) {
    option.arkOptions ??= {}; option.arkOptions.branchElimination = true;
    option.arkOptions.buildProfileFields = { ...option.arkOptions.buildProfileFields, OHMATE_DEBUG_KIT: false };
  }
  await fs.writeFile(profileFile, JSON.stringify(profile, null, 2));
  for (const root of [candidate, baseline]) await run(path.join(home, 'tools/node/bin/node'),
    [path.join(home, 'tools/ohpm/bin/pm-cli.js'), 'install', '--all'], 'install-dependencies', root);
  assert.match(await build(candidate, 'release', 1), /RELEASE_GUARD: incomplete/);
  await build(baseline, 'release');
  const current = await payload(hap(candidate, false)), base = await payload(hap(baseline, false));
  assert.deepEqual(inspectReleaseEntries(current.entries), []);
  assert.equal(current.identity.contentHash, base.identity.contentHash);
  assert.equal(current.identity.uncompressedBytes - base.identity.uncompressedBytes, 0);
  const signed = await payload(hap(baseline, true));
  for (const entry of base.entries) assert.deepEqual(signed.entries.find(e => e.name === entry.name)?.data, entry.data);
  const added = signed.entries.filter(e => !base.entries.some(b => b.name === e.name));
  assert.deepEqual(added.map(e => e.name), ['.pages.info']);
  const signer = path.join(home, 'sdk/default/openharmony/toolchains/lib/hap-sign-tool.jar');
  const bitmap = (await run(path.join(home, 'jbr/Contents/Home/bin/java'), ['--class-path', signer,
    path.join(repo, 'scripts/VerifyHapPageMap.java'), hap(baseline, true)], 'official-page-map')).trim();
  assert.match(bitmap, /^[a-f0-9]+$/);
  assert.equal(added[0].data.toString('hex'), bitmap, 'Signing metadata must match the official page-map generator');
  result.signingMetadata = { name: added[0].name, hex: bitmap, signerIdentity: hash(await fs.readFile(signer)) };
  result.releaseIdentity = current.identity; result.baselineIdentity = base.identity; result.signedIdentity = signed.identity;
  const guardFile = path.join(candidate, '.ohmate/reports/release-entry-default.json');
  const guard = JSON.parse(await fs.readFile(guardFile, 'utf8'));
  assert.deepEqual(guard.missing.sort(), ['behavior', 'size']); assert.deepEqual(guard.errors, []);
  const assembly = await fs.readFile(path.join(candidate, '.ohmate/reports/entry-default-0.pa'), 'utf8');
  assert.doesNotMatch(assembly, /dynamicimport|addWatcher|OHMATE_DEBUG_KIT_RUNTIME|ohmate_vconsole|@ohmate\/debug-kit/);
  const hook = assembly.match(/\.function [^\n]*pages\.Index[^\n]*>#aboutToAppear[^\n]*\{([\s\S]*?)\n\}/)?.[1];
  assert.ok(hook); assert.doesNotMatch(hook, /newobj|call|definefunc|import/);
  await fs.writeFile(path.join(output, 'production.pa'), assembly);
  result.cases.push('generated-startup-release-zero-increase-and-inert-lifecycle');
  await shell(['aa', 'force-stop', bundle], 'stop-debug-for-release');
  const before = await snapshot('before-release');
  await cli(['run', '--module', 'entry', '--product', 'default', '--build-mode', 'release',
    '--device', devices[0].name, '--skip-build'], 'release-run', baseline);
  await count(1, true);
  await shell(['uitest', 'uiInput', 'keyEvent', 'Home'], 'release-background');
  await shell(['aa', 'start', '-a', 'EntryAbility', '-b', bundle], 'release-foreground');
  await count(2, true); await restart(); await count(1, true);
  const after = await snapshot('after-release'); assert.deepEqual(after, before);
  await cli(['ui', 'screenshot', '--path', path.join(output, 'release-business.png')], 'release-screenshot');
  const evidenceRoot = path.join(candidate, '.ohmate/release-evidence');
  await fs.mkdir(evidenceRoot, { recursive: true });
  const checks = ['no-entry', 'no-listener', 'no-preferences', 'no-collection', 'business-smoke'];
  const behavior = JSON.stringify({ status: 'passed', checks, before, after, candidate: current.identity,
    installed: signed.identity, cases: result.cases, measuredAt: new Date().toISOString() });
  const size = JSON.stringify({ candidate: current.identity, baseline: base.identity, maximumIncreaseBytes: 0, increaseBytes: 0 });
  await fs.writeFile(path.join(evidenceRoot, 'startup-behavior.json'), behavior);
  await fs.writeFile(path.join(evidenceRoot, 'startup-size.json'), size);
  await fs.writeFile(path.join(evidenceRoot, `${current.identity.contentHash}.json`), JSON.stringify({
    schemaVersion: '1.0', contentHash: current.identity.contentHash, policyIdentity: guard.policy.identity,
    behavior: { status: 'passed', checks, measuredAt: new Date().toISOString(), evidenceFiles: ['startup-behavior.json'] },
    size: { status: 'passed', baselineContentHash: base.identity.contentHash, baselineBytes: base.identity.uncompressedBytes,
      candidateBytes: current.identity.uncompressedBytes, maximumIncreaseBytes: 0, evidenceFiles: ['startup-size.json'] },
    files: { 'startup-behavior.json': hash(behavior), 'startup-size.json': hash(size) }
  }, null, 2));
  await build(candidate, 'release');
  const complete = JSON.parse(await fs.readFile(guardFile, 'utf8'));
  assert.equal(complete.status, 'completed');
  assert.deepEqual(Object.values(complete.layers), ['passed', 'passed', 'passed', 'passed', 'passed']);
  await fs.copyFile(guardFile, path.join(output, 'release-report.json'));
  await fs.writeFile(path.join(output, 'startup-behavior.json'), behavior);
  await fs.writeFile(path.join(output, 'startup-size.json'), size);
  result.cases.push('release-device-files-unchanged-and-standard-five-layer-guard');
  result.status = 'passed';
} catch (error) { result.status = 'failed'; result.error = String(error); process.exitCode = 1; }
finally {
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
  console.log(`${result.status}: ${result.cases.length} startup checks; ${output}`);
}
