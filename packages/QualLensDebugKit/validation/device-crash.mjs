import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { devecoCli } from './cli-path.mjs';

// Dedicated clean-install verification of the crash -> previous-session package flow.
// Reinstalling clears the app's persisted crash list, so the first crash in this run
// must be the one the panel associates with the previous session.
if (!process.argv.includes('--live-device')) throw Error('Use --live-device with exactly one emulator');
const project = path.resolve(import.meta.dirname, '..');
const output = path.resolve(process.argv[process.argv.indexOf('--output') + 1] ?? '');
if (!process.argv.includes('--output') || !fs.statSync(output).isDirectory()) throw Error('An existing --output directory is required');
const hap = path.resolve(process.argv[process.argv.indexOf('--hap') + 1] ??
  path.join(project, 'entry/build/default/outputs/default/entry-default-unsigned.hap'));
if (!process.argv.includes('--hap') || !fs.statSync(hap).isFile()) throw Error('An existing --hap is required');
const reportFile = path.join(output, 'device-crash.json');
const bundle = 'io.quallens.quality.validation';
const env = { ...process.env, DEVECO_CLI_DISABLE_UPDATE: 'all', DEVECO_CLI_DISABLE_TELEMETRY: '1' };
const DEVECO = devecoCli();
const cli = args => execFileSync(process.execPath, [DEVECO, ...args], { cwd: project, env, encoding: 'utf8', timeout: 60000 });
const devices = cli(['device', 'list']);
assert.equal((devices.match(/\bemulator\b/g) ?? []).length, 1, 'Exactly one connected emulator is required');
const serial = devices.match(/(\S+)\s+emulator\b/)?.[1];
const studio = process.env.DEVECO_HOME ?? (process.platform === 'darwin' ? '/Applications/DevEco-Studio.app/Contents' : '');
const sdk = process.env.DEVECO_SDK_HOME ?? (studio ? path.join(studio, 'sdk') : '');
const hdcPath = path.join(sdk, 'default/openharmony/toolchains', `hdc${process.platform === 'win32' ? '.exe' : ''}`);
const hdc = args => execFileSync(hdcPath, ['-t', serial, ...args], { encoding: 'utf8', timeout: 120000 });
const input = args => hdc(['shell', 'uitest', 'uiInput', ...args]);
const flatten = nodes => nodes.flatMap(n => [n, ...flatten(n.children ?? [])]);
let width = 0, height = 0;
function read() {
  const raw = cli(['ui', 'layout', '--device', serial, '--format', 'json']);
  const tree = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1));
  width = tree[0].bounds[2]; height = tree[0].bounds[3];
  return flatten(tree);
}
const visible = n => n.bounds && n.bounds[0] >= 0 && n.bounds[1] >= 0 &&
  n.bounds[2] <= width && n.bounds[3] < height - 60 && n.bounds[3] > n.bounds[1] && n.bounds[2] > n.bounds[0];
function tapNode(n) {
  input(['click', String(Math.round((n.bounds[0] + n.bounds[2]) / 2)), String(Math.round((n.bounds[1] + n.bounds[3]) / 2))]);
}
function findText(value, scroll = false) {
  for (let attempt = 0; attempt < (scroll ? 10 : 1); attempt++) {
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
function top() {
  for (let i = 0; i < 8; i++) input(['swipe', String(Math.round(width * .8)), String(Math.round(height * .4)),
    String(Math.round(width * .8)), String(Math.round(height * .84)), '2000']);
}
function tapActionInCard(cardId, text) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const nodes = read(), card = nodes.find(n => n.id === cardId);
    if (card) {
      const [left, topEdge, right, bottom] = card.bounds;
      const button = nodes.find(n => typeof n.text === 'string' && n.text.includes(text) && visible(n) &&
        n.bounds[0] >= left && n.bounds[2] <= right && n.bounds[1] >= topEdge && n.bounds[3] <= bottom);
      if (button) { tapNode(button); return; }
    }
    input(['swipe', String(Math.round(width * .72)), String(Math.round(height * .8)),
      String(Math.round(width * .72)), String(Math.round(height * .38)), '1800']);
  }
  throw Error('Action ' + text + ' not found inside ' + cardId);
}
function screenshot(name) {
  const file = path.join(output, 'crash-' + name + '.png');
  fs.rmSync(file, { force: true });
  cli(['ui', 'screenshot', '--device', serial, '--path', file]);
  return 'crash-' + name + '.png';
}
const report = { schemaVersion: 1, createdAt: new Date().toISOString(), serial, bundle, hap, steps: [], artifacts: [] };
function record(id, detail = {}) {
  const step = { id, status: 'passed' };
  if (Object.keys(detail).length) step.observed = detail;
  report.steps.push(step);
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
  console.log('PASS ' + id);
}
function launch() {
  hdc(['shell', 'aa', 'force-stop', bundle]);
  hdc(['shell', 'aa', 'start', '-b', bundle, '-a', 'EntryAbility']);
}
function appPid() { try { return hdc(['shell', 'pidof', bundle]).trim(); } catch { return ''; } }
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
    const button = read().find(n => n.text === '启用调试' && visible(n));
    tapNode(button);
  }
}
async function openPanel() {
  top();
  const open = read().find(n => n.text === '打开面板' && visible(n));
  if (!open) throw Error('Open panel button missing');
  tapNode(open);
  await new Promise(resolve => setTimeout(resolve, 800));
  const full = read().find(n => n.id === 'quallens.fullscreen' && visible(n));
  if (full && full.bounds[1] > height * .25) tapNode(full);
  for (let i = 0; i < 4 && !read().some(n => n.id?.startsWith('quallens.module.')); i++) input(['keyEvent', 'Back']);
  top();
}
function module(id) {
  for (let i = 0; i < 5 && !read().some(n => n.id?.startsWith('quallens.module.')); i++) input(['keyEvent', 'Back']);
  top();
  const node = findText('quallens.module.' + id, true);
  if (!node) throw Error('Module missing: ' + id);
  tapNode(node); top();
}

try {
  let uninstalled = false;
  try { hdc(['uninstall', bundle]); uninstalled = true; } catch {}
  hdc(['install', '-r', hap]);
  record('clean-install', { uninstalled, hap });
  launch(); await waitDemo(); enableDebug();
  await waitText('停用采集', 20000);
  await waitText('success', 20000);
  const success = read().find(n => n.text === 'success' && visible(n));
  if (success) tapNode(success);
  await new Promise(resolve => setTimeout(resolve, 1000));
  report.artifacts.push(screenshot('before'));
  top();
  const crash = findText('触发测试崩溃', true);
  if (!crash) throw Error('Crash trigger missing');
  tapNode(crash);
  const confirm = await waitText('触发并退出', 10000);
  tapNode(confirm);
  const until = Date.now() + 15000;
  while (Date.now() < until && appPid()) await new Promise(resolve => setTimeout(resolve, 500));
  assert.ok(!appPid(), 'Demo process must exit after the crash confirmation');
  record('crash-triggered');
  for (let i = 0; i < 12 && !appPid(); i++) await new Promise(resolve => setTimeout(resolve, 500));
  if (!appPid()) launch();
  await waitDemo(60000); enableDebug();
  await openPanel(); module('timeline');
  tapNode(await waitText('系统 Crash', 8000));
  await waitText('系统 Crash ·', 8000);
  const cards = read().filter(n => typeof n.id === 'string' && n.id.startsWith('quallens.crash.'));
  assert.ok(cards.length, 'The fresh crash must be listed');
  const latest = cards.sort((a, b) =>
    Number(/(\d{10,})/.exec(a.id)?.[1] ?? 0) - Number(/(\d{10,})/.exec(b.id)?.[1] ?? 0)).pop();
  await waitText('最后落盘', 8000, true);
  report.artifacts.push(screenshot('timeline'));
  await tapActionInCard(latest.id, '导出关联会话');
  await waitText('另存文件', 15000);
  report.artifacts.push(screenshot('export'));
  record('crash-previous-session-export', { crash: latest.id, artifacts: report.artifacts });
} catch (error) {
  report.steps.push({ id: 'interrupted', status: 'failed', error: error.message });
  try { report.artifacts.push(screenshot('failure')); } catch {}
  throw error;
} finally {
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
}
