import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const exec = promisify(execFile);
const repo = path.resolve(import.meta.dirname, '..');
const project = await fs.realpath(process.env.OHMATE_DEVICE_PROJECT ?? path.join(repo, 'packages/OHMateDebugKit'));
const home = process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
const hdc = path.join(home, 'sdk/default/openharmony/toolchains/hdc');
const mode = process.argv[2] ?? 'collection';
assert.ok(['collection', 'panel', 'web'].includes(mode), 'Expected collection, panel or web');
const output = path.join(repo, 'build/kit-overhead', `${Date.now()}-${mode}`);
const budgetBytes = await fs.readFile(path.join(repo,
  'docs/acceptance/IDE-expansion-20261030/runtime-device',
  mode === 'collection' ? 'overhead-budget.json' : 'surface-overhead-budget.json'));
const budget = JSON.parse(budgetBytes);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const result = { status: 'incomplete', mode, budgetHash: hash(budgetBytes), phases: [], comparisons: [],
  cases: [], limitations: budget.limitations };
const clockProbe = `/data/local/tmp/ohmate-cpu-clock-${Date.now()}`;
let probeInstalled = false;
let targetDevice, targetSerial;
await fs.mkdir(output, { recursive: true });
await fs.writeFile(path.join(output, 'budget.json'), budgetBytes);
await fs.copyFile(import.meta.filename, path.join(output, 'verification-script.mjs'));
const run = async (command, args) => {
  if (command === hdc) {
    assert.ok(targetSerial, 'Explicit emulator selection required before hdc');
    args = ['-t', targetSerial, ...args];
  }
  return (await exec(command, args, { cwd: project, timeout: 30000, maxBuffer: 1024 * 1024 })).stdout;
};
const cli = args => {
  if (args[0] === 'ui') {
    assert.ok(targetDevice, 'Explicit emulator selection required before UI');
    args = [...args, '--device', targetDevice];
  }
  return run('devecocli', args);
};
const parse = text => JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
const flatten = tree => tree.flatMap(node => [node, ...flatten(node.children ?? [])]);
const layout = async () => flatten(parse(await cli(['ui', 'layout', '--format', 'json', '--mode', 'simplified'])));
const back = () => run(hdc, ['shell', 'uitest', 'uiInput', 'keyEvent', 'Back']);
async function tap(node) {
  assert.ok(node && node.clickable, 'Expected visible button');
  const [l, t, r, b] = node.bounds;
  assert.ok(r - l > 20 && b - t > 20);
  await cli(['ui', 'click', String(Math.round((l + r) / 2)), String(Math.round((t + b) / 2))]);
}
async function enable(enabled) {
  let nodes = await layout();
  const close = nodes.find(n => n.id === 'ohmate.close');
  if (close) { await tap(close); nodes = await layout(); }
  for (let i = 0; i < 8; i++) {
    const button = nodes.find(n => n.type === 'Button' && ['启用调试', '停用采集'].includes(n.text));
    if (button && button.bounds[3] - button.bounds[1] >= 100) {
      if ((button.text === '停用采集') !== enabled) await tap(button);
      let ready = false;
      for (let attempt = 0; attempt < 8 && !ready; attempt++) {
        const current = await layout();
        const reopened = current.find(n => n.id === 'ohmate.close');
        if (reopened) { await tap(reopened); continue; }
        ready = current.some(n => n.type === 'Button' && n.text === (enabled ? '停用采集' : '启用调试')) &&
          current.some(n => n.id === 'ohmate.entry') === enabled;
      }
      assert.ok(ready, 'Collection transition did not complete');
      return;
    }
    const root = nodes.find(n => n.id === 'demo-root');
    assert.ok(root, 'Demo business page required');
    const [l, t, r, b] = root.bounds;
    const x = Math.round(l + .8 * (r - l));
    await cli(['ui', 'swipe', String(x), String(Math.round(t + .25 * (b - t))),
      String(x), String(Math.round(t + .8 * (b - t))), '--speed', '1700']);
    nodes = await layout();
  }
  assert.fail('Cannot observe collection toggle');
}
async function reveal(match, panel, direction = 'down') {
  for (let i = 0; i < 10; i++) {
    const nodes = await layout(), node = nodes.find(match);
    if (node && node.bounds[3] - node.bounds[1] >= 100) return node;
    const root = nodes.find(n => n.id === (panel ? 'ohmate.navigation' : 'demo-root'));
    assert.ok(root, 'Expected scoped scroll root');
    const [l, t, r, b] = root.bounds, x = Math.round(l + .78 * (r - l));
    const a = Math.round(t + .25 * (b - t)), z = Math.round(t + .8 * (b - t));
    await cli(['ui', 'swipe', String(x), String(direction === 'down' ? z : a),
      String(x), String(direction === 'down' ? a : z), '--speed', '1700']);
  }
  assert.fail('Expected surface control not visible');
}
async function panel(open) {
  let nodes = await layout();
  if (nodes.some(n => n.id === 'ohmate.close') !== open) {
    await tap(nodes.find(n => n.id === (open ? 'ohmate.entry' : 'ohmate.close')));
    nodes = await layout();
  }
  assert.equal(nodes.some(n => n.id === 'ohmate.close'), open);
}
async function panelHome() {
  await panel(true);
  for (let i = 0; i < 6; i++) {
    if ((await layout()).some(n => n.id?.startsWith('ohmate.module.'))) return;
    await back();
  }
  assert.fail('Expected native panel overview');
}
async function web(active) {
  await panelHome();
  await tap(await reveal(n => n.id === 'ohmate.module.web', true));
  // Native navigation animates the form. Freeze click coordinates only after
  // two observations agree, including the full switch/label bounds.
  let nodes = [], previous = '', stable = false;
  for (let i = 0; i < 8; i++) {
    nodes = await layout();
    const position = JSON.stringify(nodes.filter(n => n.type === 'Toggle' ||
      n.type === 'Text' && n.text === '本机演示页面').map(n => n.bounds));
    if (position !== '[]' && position === previous) { stable = true; break; }
    previous = position;
  }
  assert.ok(stable, 'Web form did not settle');
  await fs.writeFile(path.join(output, `web-${result.phases.length}-${active}-before.json`), JSON.stringify(nodes));
  const label = nodes.find(n => n.type === 'Text' && n.text === '本机演示页面');
  assert.ok(label, 'Expected registered local Web instance');
  const toggle = nodes.filter(n => n.type === 'Toggle' &&
    n.bounds[1] <= label.bounds[3] && n.bounds[3] >= label.bounds[1]);
  assert.equal(toggle.length, 1);
  const current = nodes.some(n => n.text === 'mounted');
  if (current !== active) await tap(toggle[0]);
  let settled = false;
  for (let i = 0; i < 8 && !settled; i++) {
    const state = await layout();
    settled = state.some(n => n.text === (active ? 'mounted' : 'stopped'));
    if (settled || i === 7) await fs.writeFile(path.join(output,
      `web-${result.phases.length}-${active}-after.json`), JSON.stringify(state));
  }
  assert.ok(settled, 'Web injection did not reach its expected state');
  // A delayed native Toggle reconciliation once re-enabled Web after a successful unmount.
  // Observe successive UI turns before accepting the transition as a measurement baseline.
  for (let i = 0; i < 3; i++) {
    const state = await layout();
    assert.ok(state.some(n => n.text === (active ? 'mounted' : 'stopped')),
      'Web state reverted after native toggle reconciliation');
  }
  await panel(false);
  if (active) {
    const before = await layout();
    await tap(before.find(n => n.text === 'vConsole' && n.clickable));
    const shown = await layout();
    assert.ok(shown.some(n => n.type === 'link' && n.text === 'Log'));
  } else assert.ok(!(await layout()).some(n => n.text === 'vConsole'));
}
async function sourceHash(root) {
  const entries = [];
  async function visit(relative) {
    const file = path.join(root, relative), stat = await fs.lstat(file);
    assert.ok(!stat.isSymbolicLink());
    if (stat.isDirectory()) {
      for (const name of (await fs.readdir(file)).sort()) {
        if (name !== '.DS_Store' && !name.startsWith('._')) await visit(path.join(relative, name));
      }
    } else entries.push([relative, hash(await fs.readFile(file))]);
  }
  for (const relative of ['debugkit/Index.ets', 'debugkit/src', 'entry/src']) await visit(relative);
  return hash(JSON.stringify(entries));
}
async function metrics(pid) {
  const before = performance.now();
  const text = await run(hdc, ['shell', 'cat', `/proc/${pid}/stat`, `/proc/${pid}/status`]);
  assert.ok(!/Permission denied|No such file/.test(text), 'Process counters unavailable');
  const processLine = text.split('\n')[0];
  const fields = processLine.slice(processLine.lastIndexOf(')') + 2).split(/\s+/);
  const ticks = Number(fields[11]) + Number(fields[12]);
  const rssBytes = Number(text.match(/^VmRSS:\s+(\d+) kB/m)?.[1]) * 1024;
  const threads = Number(text.match(/^Threads:\s+(\d+)/m)?.[1]);
  assert.ok(rssBytes > 0 && Number.isFinite(ticks));
  return { at: (before + performance.now()) / 2, ticks,
    rssBytes, threads, processStarted: fields[19] };
}
const median = values => {
  const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
try {
  result.sourceHash = await sourceHash(project);
  assert.equal(result.sourceHash, await sourceHash(path.join(repo, 'packages/OHMateDebugKit')));
  result.signedHapHash = hash(await fs.readFile(path.join(project,
    'entry/build/default/outputs/default/entry-default-signed.hap')));
  const devices = parse(await cli(['device', 'list', '--format', 'json']));
  const emulators = devices.filter(device => device.kind === 'emulator' &&
    (!process.env.OHMATE_DEVICE_NAME || device.name === process.env.OHMATE_DEVICE_NAME));
  assert.equal(emulators.length, 1, 'Requires exactly one matching running emulator');
  targetDevice = emulators[0].name; targetSerial = emulators[0].serial;
  assert.ok(typeof targetDevice === 'string' && typeof targetSerial === 'string' && targetSerial.length > 0);
  const pid = (await run(hdc, ['shell', 'pidof', 'io.ohmate.debug.demo'])).trim();
  assert.match(pid, /^\d+$/);
  assert.equal((await run(hdc, ['shell', 'uname', '-m'])).trim(), 'aarch64', 'Clock probe requires arm64 emulator');
  const native = path.join(home, 'sdk/default/openharmony/native'), probe = path.join(output, 'cpu-clock');
  await run(path.join(native, 'llvm/bin/clang'), ['--target=aarch64-linux-ohos',
    `--sysroot=${path.join(native, 'sysroot')}`, path.join(repo, 'scripts/kit-cpu-clock.c'), '-o', probe]);
  await run(hdc, ['file', 'send', probe, clockProbe]);
  probeInstalled = true;
  await run(hdc, ['shell', 'chmod', '700', clockProbe]);
  result.clockTicksPerSecond = Number((await run(hdc, ['shell', clockProbe])).trim());
  assert.ok(Number.isSafeInteger(result.clockTicksPerSecond) && result.clockTicksPerSecond > 0);
  if (mode !== 'collection') {
    await enable(true);
    if (mode === 'panel') { await panelHome(); await panel(false); }
    else {
      if (!(await layout()).some(n => n.type === 'Web')) {
        await tap(await reveal(n => n.type === 'Button' && n.text === 'WebDemo', false));
      }
      assert.ok((await layout()).some(n => n.text === '本机 Web 演示'));
    }
  }
  for (const enabled of [false, true, false, true, false]) {
    if (mode === 'collection') await enable(enabled);
    else if (mode === 'panel') await panel(enabled);
    else await web(enabled);
    const phaseLayout = await layout();
    await fs.writeFile(path.join(output, `phase-${result.phases.length + 1}-layout.json`),
      JSON.stringify(phaseLayout, null, 2));
    // Warm each transition without including UI automation in the measurement.
    for (let i = 0; i < 4; i++) {
      await metrics(pid); await new Promise(resolve => setTimeout(resolve, budget.sampleIntervalMs));
    }
    const samples = [await metrics(pid)];
    for (let i = 0; i < budget.samplesPerPhase; i++) {
      await new Promise(resolve => setTimeout(resolve, budget.sampleIntervalMs));
      samples.push(await metrics(pid));
    }
    assert.ok(samples.every(s => s.processStarted === samples[0].processStarted));
    const first = samples[0], last = samples.at(-1);
    assert.ok(last.at > first.at && last.ticks >= first.ticks);
    result.phases.push({ enabled, samples,
      oneCoreCpuPercent: 100000 * (last.ticks - first.ticks) / result.clockTicksPerSecond / (last.at - first.at),
      medianRssBytes: median(samples.map(s => s.rssBytes)) });
    console.log(`Measured ${mode} ${enabled ? 'active' : 'baseline'} phase ${result.phases.length}/5`);
  }
  for (const i of [1, 3]) {
    const current = result.phases[i], before = result.phases[i - 1], after = result.phases[i + 1];
    result.comparisons.push({
      incrementalOneCoreCpuPercent: current.oneCoreCpuPercent - (before.oneCoreCpuPercent + after.oneCoreCpuPercent) / 2,
      incrementalResidentBytes: current.medianRssBytes - (before.medianRssBytes + after.medianRssBytes) / 2
    });
  }
  result.failedBudgets = result.comparisons.flatMap((comparison, index) => Object.entries(budget.limits)
    .filter(([key, limit]) => comparison[key] > limit).map(([key, limit]) => ({ index, key, limit, actual: comparison[key] })));
  assert.equal(await sourceHash(project), result.sourceHash);
  assert.deepEqual(result.failedBudgets, [], 'Paired measurement exceeded frozen internal budget');
  result.cases.push(`two-${mode}-phases-bracketed-by-baselines`,
    'same-process-kernel-cpu-ticks-and-rss-without-app-self-reporting');
  result.status = 'passed';
} catch (error) { result.status = 'failed'; result.error = String(error); process.exitCode = 1; }
finally {
  try {
    if (probeInstalled) await run(hdc, ['shell', 'rm', clockProbe]);
    if (targetDevice && mode === 'panel') { await panel(false); await enable(false); }
    if (targetDevice && mode === 'web') { await web(false); await back(); await enable(false); }
  } catch (error) { result.cleanupError = String(error); result.status = 'failed'; process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
  console.log(`${result.status}: ${output}`);
}
