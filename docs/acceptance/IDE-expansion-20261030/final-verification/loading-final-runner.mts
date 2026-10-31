import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readZipEntries } from '../packages/core/src/crash-import.js';

const exec = promisify(execFile);
const repo = path.resolve(import.meta.dirname, '..');
assert.ok(process.env.OHMATE_DEVICE_PROJECT, 'Requires an existing signed acceptance copy');
const project = await fs.realpath(process.env.OHMATE_DEVICE_PROJECT);
assert.ok(project.startsWith('/private/tmp/ohmate-device-acceptance-'), 'Requires an isolated acceptance project');
const home = process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
const hdc = path.join(home, 'sdk/default/openharmony/toolchains/hdc');
const bundle = 'io.ohmate.debug.demo';
const output = path.join(repo, 'build/kit-loading-overhead', String(Date.now()));
await fs.mkdir(output, { recursive: true });
const budgetBytes = await fs.readFile(path.join(repo,
  'docs/acceptance/IDE-expansion-20261030/runtime-device/loading-overhead-budget.json'));
const budget = JSON.parse(budgetBytes.toString());
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const result: any = { status: 'incomplete', budgetHash: hash(budgetBytes), packages: [], phases: [], comparisons: [],
  cases: [], limitations: budget.limitations };
await fs.writeFile(path.join(output, 'budget.json'), budgetBytes);
await fs.copyFile(import.meta.filename, path.join(output, 'verification-script.mts'));
let sequence = 0, probeInstalled = false, builtOn = false;
const clockProbe = `/data/local/tmp/ohmate-loading-clock-${Date.now()}`;
const run = async (command: string, args: string[], name: string, env = process.env, timeout = 45000) => {
  const log = path.join(output, `${++sequence}-${name}.log`);
  try {
    const value = await exec(command, args, { cwd: project, env, timeout, maxBuffer: 4 * 1024 * 1024 });
    await fs.writeFile(log, value.stdout + value.stderr);
    return value.stdout;
  } catch (error: any) {
    await fs.writeFile(log, String(error.stdout ?? '') + String(error.stderr ?? ''));
    throw Error(`${name}: exit ${error.code}; see ${log}`,
      { cause: String(error.stdout ?? '') + String(error.stderr ?? '') });
  }
};
const shell = (args: string[], name: string) => run(hdc, ['shell', ...args], name);
const flatten = (nodes: any[]): any[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);
async function layout(name: string) {
  const text = await run('devecocli', ['ui', 'layout', '--format', 'json', '--mode', 'simplified'], name);
  return flatten(JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)));
}
async function sourceHash(root: string) {
  const rows: string[][] = [];
  async function visit(relative: string) {
    const file = path.join(root, relative), stat = await fs.lstat(file);
    assert.ok(!stat.isSymbolicLink());
    if (stat.isDirectory()) {
      for (const name of (await fs.readdir(file)).sort()) {
        if (name !== '.DS_Store' && !name.startsWith('._')) await visit(path.join(relative, name));
      }
    } else rows.push([relative, hash(await fs.readFile(file))]);
  }
  for (const relative of ['debugkit/Index.ets', 'debugkit/src', 'entry/src']) await visit(relative);
  return hash(JSON.stringify(rows));
}
async function build(request: string) {
  await run(path.join(home, 'tools/node/bin/node'), [path.join(home, 'tools/hvigor/bin/hvigorw.js'),
    'assembleApp', '--mode', 'project', '-p', 'product=default', '-p', 'buildMode=debug', '--no-daemon'],
  `build-${request}`, { ...process.env, DEVECO_HOME: home, DEVECO_SDK_HOME: path.join(home, 'sdk'),
    JAVA_HOME: path.join(home, 'jbr/Contents/Home'), OHMATE_DEBUG_KIT: request }, 180000);
  const data = await fs.readFile(path.join(project, 'entry/build/default/outputs/default/entry-default-signed.hap'));
  const entries = readZipEntries(data, { count: 20000, entryBytes: 128 * 1024 * 1024,
    totalBytes: 256 * 1024 * 1024, ratio: 1000, dataOnly: false });
  const containsKit = entries.some(entry => entry.data.includes(Buffer.from('OHMATE_DEBUG_KIT_RUNTIME')));
  assert.equal(containsKit, request === 'on', 'Built payload must match the requested Kit policy');
  await fs.writeFile(path.join(output, `${request}.hap`), data);
  result.packages.push({ request, sha256: hash(data), containsKit });
  if (request === 'on') builtOn = true;
}
async function start(request: string) {
  await shell(['aa', 'force-stop', bundle], 'stop-before-install');
  const installed = await run(hdc, ['install', '-r', path.join(output, `${request}.hap`)], 'install-' + request);
  assert.match(installed, /success/i);
  await shell(['aa', 'start', '-a', 'EntryAbility', '-b', bundle], 'start-' + request);
  let nodes: any[] = [];
  for (let i = 0; i < 10; i++) {
    try { nodes = await layout('launch-state'); }
    catch (error) {
      // aa start returns before a window is focused. Retain the failed log within the bounded launch wait.
      if (i < 9 && error instanceof Error && typeof error.cause === 'string' &&
        error.cause.includes('No window id specified and could not detect focused window')) { continue; }
      throw error;
    }
    if (nodes.some(n => n.id === 'demo-counter') &&
      (request === 'off' || nodes.some(n => n.text === '启用调试'))) break;
  }
  assert.equal(nodes.find(n => n.id === 'demo-counter')?.text, '0');
  assert.ok(!nodes.some(n => n.id === 'ohmate.close' || n.id === 'ohmate.entry' || n.text === '停用采集'));
  assert.equal(nodes.some(n => n.text === '启用调试'), request === 'on',
    'Kit must initialize with collection disabled; refuse to mutate the measurement state');
  const pid = (await shell(['pidof', bundle], 'pid')).trim();
  assert.match(pid, /^\d+$/);
  return pid;
}
async function metrics(pid: string) {
  const before = performance.now();
  const text = await shell(['cat', `/proc/${pid}/stat`, `/proc/${pid}/status`], 'metrics');
  const stat = text.split('\n')[0], fields = stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/);
  const ticks = Number(fields[11]) + Number(fields[12]);
  const rssBytes = Number(text.match(/^VmRSS:\s+(\d+) kB/m)?.[1]) * 1024;
  assert.ok(Number.isFinite(ticks) && rssBytes > 0);
  return { at: (before + performance.now()) / 2, ticks, rssBytes, started: fields[19] };
}
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b), i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
};
try {
  await run('bash', [path.join(repo, '../.trae/skills/harmonyos-deveco-cli/scripts/preflight.sh'), project], 'preflight');
  result.sourceHash = await sourceHash(project);
  assert.equal(result.sourceHash, await sourceHash(path.join(repo, 'packages/OHMateDebugKit')));
  const deviceText = await run('devecocli', ['device', 'list', '--format', 'json'], 'devices');
  const devices = JSON.parse(deviceText.slice(deviceText.indexOf('['), deviceText.lastIndexOf(']') + 1));
  assert.equal(devices.length, 1); assert.equal(devices[0].kind, 'emulator');
  const initial = await layout('initial-state');
  assert.ok(initial.some(n => n.text === '启用调试') && !initial.some(n => n.id === 'ohmate.close'),
    'Start at the Demo home page with collection disabled');
  await build('off'); await build('on');
  const native = path.join(home, 'sdk/default/openharmony/native'), probe = path.join(output, 'cpu-clock');
  assert.equal((await shell(['uname', '-m'], 'architecture')).trim(), 'aarch64');
  await run(path.join(native, 'llvm/bin/clang'), ['--target=aarch64-linux-ohos',
    `--sysroot=${path.join(native, 'sysroot')}`, path.join(repo, 'scripts/kit-cpu-clock.c'), '-o', probe], 'probe-build');
  await run(hdc, ['file', 'send', probe, clockProbe], 'probe-send'); probeInstalled = true;
  await shell(['chmod', '700', clockProbe], 'probe-mode');
  result.clockTicksPerSecond = Number((await shell([clockProbe], 'probe-run')).trim());
  assert.ok(Number.isSafeInteger(result.clockTicksPerSecond) && result.clockTicksPerSecond > 0);
  for (const request of ['off', 'on', 'off', 'on', 'off']) {
    const pid = await start(request);
    for (let i = 0; i < 8; i++) {
      await metrics(pid); await new Promise(resolve => setTimeout(resolve, budget.sampleIntervalMs));
    }
    const samples = [await metrics(pid)];
    for (let i = 0; i < budget.samplesPerPhase; i++) {
      await new Promise(resolve => setTimeout(resolve, budget.sampleIntervalMs)); samples.push(await metrics(pid));
    }
    assert.ok(samples.every(s => s.started === samples[0].started));
    const first = samples[0], last = samples.at(-1)!;
    result.phases.push({ request, samples, oneCoreCpuPercent:
      100000 * (last.ticks - first.ticks) / result.clockTicksPerSecond / (last.at - first.at),
    medianRssBytes: median(samples.map(s => s.rssBytes)) });
    console.log(`Measured ${request} loading phase ${result.phases.length}/5`);
  }
  for (const i of [1, 3]) {
    const current = result.phases[i], before = result.phases[i - 1], after = result.phases[i + 1];
    result.comparisons.push({
      incrementalOneCoreCpuPercent: current.oneCoreCpuPercent - (before.oneCoreCpuPercent + after.oneCoreCpuPercent) / 2,
      incrementalResidentBytes: current.medianRssBytes - (before.medianRssBytes + after.medianRssBytes) / 2
    });
  }
  assert.equal(await sourceHash(project), result.sourceHash);
  result.failedBudgets = result.comparisons.flatMap((comparison: Record<string, number>, index: number) =>
    Object.entries(budget.limits).filter(([key, limit]) => comparison[key] > Number(limit))
      .map(([key, limit]) => ({ index, key, limit, actual: comparison[key] })));
  assert.deepEqual(result.failedBudgets, [], 'Kit initialization exceeded frozen budget');
  result.cases.push('same-source-debug-kit-exclusion-and-disabled-initialization',
    'two-initialized-phases-bracketed-by-no-kit-fresh-launches');
  result.status = 'passed';
} catch (error) { result.status = 'failed'; result.error = String(error); process.exitCode = 1; }
finally {
  try {
    if (probeInstalled) await shell(['rm', clockProbe], 'probe-cleanup');
    if (builtOn) await start('on');
  } catch (error) { result.status = 'failed'; result.cleanupError = String(error); process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
  console.log(`${result.status}: ${output}`);
}
