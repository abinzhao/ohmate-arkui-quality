import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

// Live verification of the in-app debug switch centre. The demo HAP must already be
// installed on exactly one emulator. Every step is driven through the public UI.
if (!process.argv.includes('--live-device')) throw Error('Use --live-device with the validation HAP installed');
const project = path.resolve(import.meta.dirname, '..');
const output = path.resolve(process.argv[process.argv.indexOf('--output') + 1] ?? '');
if (!process.argv.includes('--output') || !fs.statSync(output).isDirectory()) throw Error('An existing --output directory is required');
const reportFile = path.join(output, 'device-switch.json');
const skipCrash = process.argv.includes('--skip-crash');
const bundle = 'io.ohmate.quality.validation';
const env = { ...process.env, DEVECO_CLI_DISABLE_UPDATE: 'all', DEVECO_CLI_DISABLE_TELEMETRY: '1' };
// Non-login Node processes may not inherit the nvm bin directory; the shim also
// carries CRLF line endings, so resolve it and run it through the current Node.
const DEVECO = fs.realpathSync(execFileSync('/bin/sh', ['-lc', 'command -v devecocli'], { encoding: 'utf8' }).trim());
const cli = args => execFileSync(process.execPath, [DEVECO, ...args], { cwd: project, env, encoding: 'utf8', timeout: 60000 });
const devices = cli(['device', 'list']);
assert.equal((devices.match(/\bemulator\b/g) ?? []).length, 1, 'Exactly one connected emulator is required');
const serial = devices.match(/(\S+)\s+emulator\b/)?.[1];
if (!serial) throw Error('Cannot identify the emulator');
const hdcPath = '/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/toolchains/hdc';
const hdc = args => execFileSync(hdcPath, ['-t', serial, ...args], { encoding: 'utf8', timeout: 60000 });
const input = args => hdc(['shell', 'uitest', 'uiInput', ...args]);

const flatten = nodes => nodes.flatMap(n => [n, ...flatten(n.children ?? [])]);
let tree = [], width = 0, height = 0;
function read() {
  const raw = cli(['ui', 'layout', '--device', serial, '--format', 'json']);
  tree = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1));
  width = tree[0].bounds[2]; height = tree[0].bounds[3];
  return flatten(tree);
}
function visible(n) {
  return n.bounds && n.bounds[0] >= 0 && n.bounds[1] >= 0 &&
    n.bounds[2] <= width && n.bounds[3] < height - 60 &&
    n.bounds[3] > n.bounds[1] && n.bounds[2] > n.bounds[0];
}
function findText(value, scroll = false) {
  for (let attempt = 0; attempt < (scroll ? 9 : 1); attempt++) {
    const node = read().find(n => (n.id === value || (typeof n.text === 'string' && n.text.includes(value))) && visible(n));
    if (node) return node;
    if (scroll) input(['swipe', String(Math.round(width * .72)), String(Math.round(height * .8)),
      String(Math.round(width * .72)), String(Math.round(height * .38)), '1800']);
  }
  return undefined;
}
async function waitText(value, timeout = 15000, scroll = false) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const node = findText(value, scroll);
    if (node) return node;
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  throw Error('Visible text missing: ' + value);
}
function tap(value, scroll = false) {
  const node = findText(value, scroll);
  if (!node) throw Error('Visible node missing: ' + value);
  input(['click', String(Math.round((node.bounds[0] + node.bounds[2]) / 2)), String(Math.round((node.bounds[1] + node.bounds[3]) / 2))]);
}
function tapId(id) {
  const node = read().find(n => n.id === id && visible(n));
  if (!node) throw Error('Visible id missing: ' + id);
  input(['click', String(Math.round((node.bounds[0] + node.bounds[2]) / 2)), String(Math.round((node.bounds[1] + node.bounds[3]) / 2))]);
}
function back() { input(['keyEvent', 'Back']); }
function tapNode(node) {
  input(['click', String(Math.round((node.bounds[0] + node.bounds[2]) / 2)), String(Math.round((node.bounds[1] + node.bounds[3]) / 2))]);
}
async function tapActionInCard(cardId, text) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const nodes = read();
    const card = nodes.find(n => n.id === cardId);
    if (card) {
      const [left, top, right, bottom] = card.bounds;
      const button = nodes.find(n => typeof n.text === 'string' && n.text.includes(text) && visible(n) &&
        n.bounds[0] >= left && n.bounds[2] <= right && n.bounds[1] >= top && n.bounds[3] <= bottom);
      if (button) { tapNode(button); return; }
    }
    input(['swipe', String(Math.round(width * .72)), String(Math.round(height * .8)),
      String(Math.round(width * .72)), String(Math.round(height * .38)), '1800']);
  }
  throw Error('Action ' + text + ' not found inside ' + cardId);
}
function top() {
  for (let i = 0; i < 8; i++) input(['swipe', String(Math.round(width * .8)), String(Math.round(height * .4)),
    String(Math.round(width * .8)), String(Math.round(height * .84)), '2000']);
}
function demoStatus() {
  return read().find(n => n.id === 'demo-status')?.text ?? '';
}
async function waitStatus(fragment, timeout = 15000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (demoStatus().includes(fragment)) return demoStatus();
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  throw Error('Demo status missing "' + fragment + '": ' + demoStatus());
}
function screenshot(name) {
  const file = path.join(output, 'switch-' + name + '.png');
  fs.rmSync(file, { force: true });
  cli(['ui', 'screenshot', '--device', serial, '--path', file]);
}
const report = { schemaVersion: 1, createdAt: new Date().toISOString(), serial, bundle,
  scope: 'Live emulator verification of the in-app switch centre; API20 runtime evidence remains out of scope',
  steps: [], artifacts: [] };
function record(id, detail = {}) {
  const step = { id, status: 'passed' };
  if (Object.keys(detail).length) { step.observed = detail; }
  report.steps.push(step);
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
  console.log('PASS ' + id);
}
function artifact(name) {
  screenshot(name);
  report.artifacts.push('switch-' + name + '.png');
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
}
function launch() {
  hdc(['shell', 'aa', 'force-stop', bundle]);
  hdc(['shell', 'aa', 'start', '-b', bundle, '-a', 'EntryAbility']);
}
function appPid() {
  try { return hdc(['shell', 'pidof', bundle]).trim(); } catch { return ''; }
}
async function waitAppExit(timeout = 15000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (!appPid()) return;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw Error('Demo process did not exit after the crash confirmation');
}
async function waitDemo(timeout = 30000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try { if (read().some(n => n.id === 'demo-root')) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw Error('Demo root did not appear');
}
function enableDebug() {
  if (read().some(n => n.text === '启用调试' && visible(n))) {
    tap('启用调试');
    waitText('停用采集', 20000);
  }
}
async function openPanel() {
  top();
  tap('打开面板');
  await new Promise(resolve => setTimeout(resolve, 600));
  const full = read().find(n => n.id === 'ohmate.fullscreen' && visible(n));
  if (full && full.bounds[1] > height * .25) tapId('ohmate.fullscreen');
  for (let i = 0; i < 4 && !read().some(n => n.id?.startsWith('ohmate.module.')); i++) back();
  top();
}
async function closePanel() {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (!read().some(n => n.id === 'ohmate.close' && visible(n))) return;
    if (attempt === 0) tapId('ohmate.close'); else back();
    await new Promise(resolve => setTimeout(resolve, 900));
  }
  if (read().some(n => n.id === 'ohmate.close' && visible(n))) throw Error('Panel did not close');
}
function home() {
  for (let i = 0; i < 5 && !read().some(n => n.id?.startsWith('ohmate.module.')); i++) back();
  top();
}
async function module(id) {
  home();
  tap('ohmate.module.' + id, true);
  top();
}
function flagValue() {
  for (const node of read()) {
    if (typeof node.text !== 'string' || !node.text.includes('有效/待生效值：') || !visible(node)) continue;
    const value = Number(node.text.slice(node.text.lastIndexOf('：') + 1));
    if (Number.isFinite(value)) return value;
  }
  return NaN;
}
async function scrollToId(id) {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (read().some(n => n.id === id && visible(n))) return;
    input(['swipe', String(Math.round(width * .72)), String(Math.round(height * .8)),
      String(Math.round(width * .72)), String(Math.round(height * .38)), '1800']);
  }
  throw Error('Visible id missing after scroll: ' + id);
}
async function waitFlagValue(minimum, timeout = 15000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (flagValue() > minimum) return flagValue();
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  throw Error('Flag value did not change: ' + flagValue());
}

try {
  launch();
  await waitDemo();
  enableDebug();
  record('launch-and-enable');

  top();
  tap('success');
  const successStatus = await waitStatus('mock · 200');
  await waitText('本地示例', 15000, true);
  artifact('mock-success');
  record('scenario-success', { status: successStatus });

  top();
  tap('empty');
  await waitText('[]', 15000, true);
  artifact('mock-empty');
  record('scenario-empty', { status: demoStatus() });

  top();
  tap('error');
  const errorStatus = await waitStatus('mock · 503');
  artifact('mock-error');
  record('scenario-error', { status: errorStatus });

  top();
  tap('timeout');
  const timeoutStatus = await waitStatus('NETWORK_TIMEOUT');
  artifact('mock-timeout');
  record('scenario-timeout', { status: timeoutStatus });

  top();
  tap('stale');
  const staleStatus = await waitStatus('已过期');
  // The resource reset clears the cached value; the late response must not be written back.
  await waitText('尚无缓存结果', 15000, true);
  assert.ok(!findText('迟到响应'), 'Stale response must not be written to the demo repository');
  artifact('mock-stale');
  record('scenario-stale', { status: staleStatus });

  await openPanel();
  await module('environment');
  await waitText('运行环境');
  await waitText('当前 local');
  tap('断网验证', true);
  await waitText('当前 offline');
  artifact('environment-offline');
  record('environment-switch-offline');
  tap('本机服务', true);
  await waitText('当前 local');
  record('environment-switch-local');

  await scrollToId('ohmate.input.flag.demo.limit');
  cli(['ui', 'text', '5', '--device', serial, '--id', 'ohmate.input.flag.demo.limit']);
  back();
  await new Promise(resolve => setTimeout(resolve, 500));
  tap('应用', true);
  const pending = await waitText('等待重启/下次启动：demo.limit=', 15000, true);
  artifact('environment-next-launch');
  record('next-launch-pending', { pending: pending.text });

  closePanel();
  await waitDemo();
  launch();
  await waitDemo();
  await openPanel();
  await module('environment');
  await scrollToId('ohmate.input.flag.demo.limit');
  await waitFlagValue(3);
  artifact('next-launch-applied');
  record('next-launch-restart-applied');

  // Request history is per session; create a fresh capture after the restart.
  await closePanel();
  await waitDemo();
  top();
  tap('success');
  await waitStatus('mock · 200');
  await waitText('本地示例', 15000, true);
  await openPanel();

  await module('logs');
  await waitText('搜索日志');
  const pause = read().some(n => n.text === '暂停阅读' && visible(n));
  if (pause) {
    tap('暂停阅读', true);
    await waitText('恢复实时', 8000, true);
    tap('恢复实时', true);
    await waitText('暂停阅读', 8000, true);
    record('logs-pause-resume');
  }
  tap('导出日志', true);
  await waitText('另存文件', 15000);
  back();
  artifact('logs-export');
  record('logs-export-picker');

  await module('performance');
  await waitText('个样本');
  artifact('performance-chart');
  record('performance-chart');

  await module('network');
  await waitText('Mock 场景');
  await waitText('导出 HAR', 8000, true);
  assert.ok(findText('GET · 200', true), 'Recorded mock request must appear in the capture list');
  top();
  tap('导出 HAR', true);
  await waitText('另存文件', 15000);
  back();
  artifact('network-har');
  record('network-capture-and-har');

  await module('timeline');
  await waitText('系统 Crash', 8000, true);
  top();
  tap('导出问题包', true);
  await waitText('另存文件', 15000);
  artifact('issue-export');
  record('issue-export-picker');
  await module('timeline');
  top();
  tap('导入问题包', true);
  await new Promise(resolve => setTimeout(resolve, 2500));
  artifact('issue-import-picker');
  record('issue-import-picker', { note: 'system archive picker opened; archive round-trip is covered by the instrument test' });
  for (let i = 0; i < 3 && !read().some(n => n.id === 'ohmate.close'); i++) back();
  await new Promise(resolve => setTimeout(resolve, 500));
  const preCrashIds = read().filter(n => typeof n.id === 'string' && n.id.startsWith('ohmate.crash.')).map(n => n.id);

  if (!skipCrash) {
    await closePanel();
    await waitDemo();
    top();
    tap('触发测试崩溃', true);
    await waitText('触发并退出', 10000);
    // The confirmation dialog is rendered in a separate window; keep the coordinates valid.
    tap('触发并退出', true);
    await waitAppExit();
    // If the system already restarted the app, starting it again would rotate the
    // two-session journal and push the crash out of the exportable previous slot.
    for (let i = 0; i < 12 && !appPid(); i++) await new Promise(resolve => setTimeout(resolve, 500));
    if (!appPid()) launch();
    await waitDemo(60000);
    enableDebug();
    await openPanel();
    await module('timeline');
    await waitText('系统 Crash', 8000);
    const cards = read().filter(n => typeof n.id === 'string' && n.id.startsWith('ohmate.crash.') && !preCrashIds.includes(n.id));
    assert.ok(cards.length, 'A new system crash must be listed for the previous session');
    const latest = cards.sort((a, b) =>
      Number(/(\d{10,})/.exec(a.id)?.[1] ?? 0) - Number(/(\d{10,})/.exec(b.id)?.[1] ?? 0)).pop();
    await scrollToId(latest.id);
    await waitText('最后落盘', 8000, true);
    artifact('crash-previous-session');
    await tapActionInCard(latest.id, '导出关联会话');
    await waitText('另存文件', 15000);
    back();
    record('crash-previous-session-package');
  }

  await module('storage');
  await waitText('恢复默认', 8000, true);
  tap('恢复默认', true);
  await waitText('确认', 8000);
  tap('确认');
  await new Promise(resolve => setTimeout(resolve, 2500));
  const demo = read();
  assert.ok(demo.some(n => n.id === 'demo-root'), 'Panel must close after restoring defaults');
  assert.ok(demo.some(n => typeof n.text === 'string' && n.text.includes('当前环境：local')), 'Restore must return to the default environment');
  assert.ok(demo.some(n => n.text === '启用调试' && visible(n)), 'Restore must stop debug collection');
  artifact('restore-defaults');
  record('restore-defaults');
} catch (error) {
  report.steps.push({ id: 'interrupted', status: 'failed', error: error.message });
  try { artifact('failure'); } catch {}
  throw error;
} finally {
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
}
