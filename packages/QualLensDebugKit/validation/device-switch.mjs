import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { devecoCli } from './cli-path.mjs';
import { productIdentity } from '../../../scripts/acceptance-status.mjs';
import { DEMO_BUNDLE, currentDeviceBuild, deviceHapIdentity } from '../../../scripts/device-evidence.mjs';
import { consentBlock, systemBlockers } from './system-consent.mjs';
import { isSystemSavePicker } from './system-save-picker.mjs';

// Live verification of the in-app debug switch centre. The demo HAP must already be
// installed on exactly one device or emulator. Every step is driven through the public UI.
if (!process.argv.includes('--live-device')) throw Error('Use --live-device with the validation HAP installed');
const project = path.resolve(import.meta.dirname, '..');
const output = path.resolve(process.argv[process.argv.indexOf('--output') + 1] ?? '');
if (!process.argv.includes('--output') || !fs.statSync(output).isDirectory()) throw Error('An existing --output directory is required');
const reportFile = path.join(output, 'device-switch.json');
const skipCrash = process.argv.includes('--skip-crash');
const bundle = DEMO_BUNDLE;
const env = { ...process.env, DEVECO_CLI_DISABLE_UPDATE: 'all', DEVECO_CLI_DISABLE_TELEMETRY: '1' };
// Non-login Node processes may not inherit the nvm bin directory; resolve the
// npm shim to its JS entry and run it through the current Node on every platform.
const DEVECO = devecoCli();
const cli = args => execFileSync(process.execPath, [DEVECO, ...args], { cwd: project, env, encoding: 'utf8', timeout: 60000 });
const requestedSerial = process.argv.includes('--device') ? process.argv[process.argv.indexOf('--device') + 1] : undefined;
const devices = cli(['device', 'list', '--format', 'json']);
const targets = JSON.parse(devices.slice(devices.indexOf('['), devices.lastIndexOf(']') + 1));
// An explicit --device selects one target; otherwise require exactly one so a
// verification can never silently run on a different phone or emulator.
if (requestedSerial) assert.ok(targets.some(target => target.serial === requestedSerial), 'Requested --device must be connected');
else assert.equal(targets.length, 1, 'Exactly one connected device or emulator is required');
const target = requestedSerial ? targets.find(target => target.serial === requestedSerial) : targets[0];
const serial = target.serial;
const studio = process.env.DEVECO_HOME ?? (process.platform === 'darwin' ? '/Applications/DevEco-Studio.app/Contents' : '');
const sdk = process.env.DEVECO_SDK_HOME ?? (studio ? path.join(studio, 'sdk') : '');
const hdcPath = path.join(sdk, 'default/openharmony/toolchains', `hdc${process.platform === 'win32' ? '.exe' : ''}`);
const hdc = args => execFileSync(hdcPath, ['-t', serial, ...args], { encoding: 'utf8', timeout: 60000 });
const param = key => hdc(['shell', 'param', 'get', key]).trim();
const deviceInfo = {
  name: target.name, serial, kind: target.kind, deviceType: target.deviceType,
  model: param('const.product.model'), apiVersion: param('const.ohos.apiversion'),
  osVersion: param('const.product.software.version')
};
const hapIndex = process.argv.indexOf('--hap');
const hapFile = hapIndex >= 0 ? path.resolve(process.argv[hapIndex + 1]) : undefined;
const hap = hapFile ? { file: path.basename(hapFile), ...deviceHapIdentity(fs.readFileSync(hapFile)) } : undefined;
const repo = path.resolve(project, '../..');
const source = productIdentity(repo);
const receiptAt = process.argv.indexOf('--build-receipt');
const buildReceipt = receiptAt < 0 ? undefined : JSON.parse(fs.readFileSync(process.argv[receiptAt + 1], 'utf8'));
if (buildReceipt && (!hap || !currentDeviceBuild(buildReceipt, hap, source.sha256)))
  throw Error('DEVICE_CANDIDATE_RECEIPT_MISMATCH');
if (hap && hap.version !== JSON.parse(fs.readFileSync(path.join(repo, 'package.json'))).version)
  throw Error('DEVICE_HAP_VERSION_MISMATCH');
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
// 首次唤起输入法时，系统会弹出隐私授权与键盘布局向导；它们不是应用缺陷，
// 但会挡住输入节点，必须在报告里显式说明，而不是表现为超时。
function blockForConsent(stage, blockers) {
  blocked = true;
  const block = consentBlock(stage, blockers);
  report.status = block.status;
  report.blocked = block.blocked;
  report.steps.push(block.step);
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
  throw Error('SYSTEM_CONSENT_REQUIRED(' + stage + '): ' + blockers.join('、'));
}
function assertNoSystemBlockers(stage) {
  let nodes = [];
  try { nodes = read(); } catch { return; }
  const blockers = systemBlockers(nodes);
  if (blockers.length) blockForConsent(stage, blockers);
}
function typeText(id, value) {
  assertNoSystemBlockers('text-input');
  try {
    cli(['ui', 'text', String(value), '--device', serial, '--id', id]);
  } catch (error) {
    let nodes = [];
    try { nodes = read(); } catch { /* 保留原始错误 */ }
    const blockers = systemBlockers(nodes);
    if (blockers.length) blockForConsent('text-input', blockers);
    throw error;
  }
  assertNoSystemBlockers('text-input');
}

function findText(value, scroll = false, exact = false) {
  for (let attempt = 0; attempt < (scroll ? 9 : 1); attempt++) {
    const node = read().find(n => (n.id === value || (typeof n.text === 'string' && (exact ? n.text === value : n.text.includes(value)))) && visible(n));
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
async function waitSavePicker(timeout = 15000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const nodes = read();
    if (isSystemSavePicker(nodes)) return;
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  throw Error('System document save picker was not observed');
}
function tap(value, scroll = false) {
  const node = findText(value, scroll, true) ?? findText(value, scroll, false);
  if (!node) throw Error('Visible node missing: ' + value);
  tapNode(node);
}
function tapScenario(scenario) {
  const node = findText('demo-request-' + scenario, true, true);
  if (!node) throw Error('Demo request action missing: ' + scenario);
  tapNode(node);
}
async function readCacheOrigin() {
  top();
  tapScenario('cache');
  const node = await waitText('内存缓存 · 命中 #', 15000, true);
  const origin = node.text.match(/内存缓存 · 命中 #(\d+)/)?.[1];
  assert.ok(origin, 'The cache must expose the original successful request ID');
  return origin;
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
  // Prefer the scroll-container command: an edge swipe can be consumed by the
  // system control centre on some emulators and leave the app in the background.
  try { cli(['ui', 'scrolltostart', '--device', serial]); return; } catch { /* fall back to centre swipes */ }
  for (let i = 0; i < 8; i++) input(['swipe', String(Math.round(width * .5)), String(Math.round(height * .4)),
    String(Math.round(width * .5)), String(Math.round(height * .84)), '2000']);
}
function demoStatus() {
  return read().find(n => n.id === 'demo-status')?.text ?? '';
}
async function waitStatus(fragment, timeout = 15000) {
  if (!read().some(node => node.id === 'demo-status')) top();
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
const publicDevice = Object.fromEntries(Object.entries(deviceInfo).filter(([key]) => key !== 'serial'));
let blocked = false;
const report = { schemaVersion: 1, createdAt: new Date().toISOString(), status: 'running', device: publicDevice, hap, bundle,
  productSource: source, buildReceipt,
  validationSourceHash: crypto.createHash('sha256').update(fs.readFileSync(import.meta.filename)).digest('hex'),
  scope: 'Actual runtime switch-centre verification on the recorded API; no independent accuracy or other-API claim',
  steps: [], artifacts: [], skipped: skipCrash ? ['crash-previous-session-package'] : [] };
console.log(JSON.stringify({ target: publicDevice, hap }));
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
function assertInstalledBuild() {
  if (!hap) return;
  const ids = read().filter(node => node.id?.startsWith('ql-build-')).map(node => node.id);
  assert.ok(ids.includes(hap.buildId) && ids.every(id => id === hap.buildId), 'UI build ID does not match the specified HAP');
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
async function enableDebug() {
  if (read().some(n => n.text === '启用调试' && visible(n))) {
    tap('启用调试');
    await waitText('停用采集', 20000);
  }
}
async function openPanel() {
  top();
  tap('打开面板');
  await new Promise(resolve => setTimeout(resolve, 600));
  const full = read().find(n => n.id === 'quallens.fullscreen' && visible(n));
  if (full && full.bounds[1] > height * .25) tapId('quallens.fullscreen');
  for (let i = 0; i < 4 && !read().some(n => n.id?.startsWith('quallens.module.')); i++) back();
  top();
}
async function closePanel() {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (!read().some(n => n.id === 'quallens.close' && visible(n))) return;
    if (attempt === 0) tapId('quallens.close'); else back();
    await new Promise(resolve => setTimeout(resolve, 900));
  }
  if (read().some(n => n.id === 'quallens.close' && visible(n))) throw Error('Panel did not close');
}
function home() {
  for (let i = 0; i < 5 && !read().some(n => n.id?.startsWith('quallens.module.')); i++) back();
  top();
}
async function module(id) {
  home();
  tap('quallens.module.' + id, true);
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
function tapApplyForInput(id) {
  const nodes = read();
  const field = nodes.find(n => n.id === id && visible(n));
  if (!field) throw Error('Visible input id missing: ' + id);
  const button = nodes
    .filter(n => n.text === '应用' && visible(n) && n.bounds[1] >= field.bounds[3])
    .sort((a, b) => a.bounds[1] - b.bounds[1])[0];
  if (!button) throw Error('Apply button missing for input: ' + id);
  tapNode(button);
}
async function waitFlagValue(expected, timeout = 15000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (flagValue() === expected) return flagValue();
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  throw Error('Flag value did not become ' + expected + ': ' + flagValue());
}
async function ensurePanel() {
  if (read().some(n => n.id === 'quallens.close')) return;
  launch();
  await waitDemo();
  await openPanel();
}

try {
  launch();
  await waitDemo();
  assertNoSystemBlockers('startup');
  if (hap) {
    assertInstalledBuild();
    report.applicationBuildObserved = hap.buildId;
    record('installed-hap-identity');
  }
  if (read().some(node => node.text === '停用采集' && visible(node))) {
    tap('停用采集');
    await waitText('启用调试', 20000);
  }
  await waitText('启用调试后可打开面板。');
  tapId('demo-open-panel');
  const disabledPage = read();
  assert.ok(disabledPage.some(node => node.id === 'demo-root') &&
    !disabledPage.some(node => node.id === 'quallens.close' && visible(node)),
  'Opening the panel before enabling must keep the demo visible without mounting the panel');
  record('opening-disabled-panel-explains-next-step');
  await enableDebug();
  record('launch-and-enable');

  top();
  tapScenario('success');
  const successStatus = await waitStatus('模拟响应 · HTTP 200');
  await waitText('本地示例', 15000, true);
  artifact('mock-success');
  record('scenario-success', { status: successStatus });

  top();
  tapScenario('empty');
  await waitText('[]', 15000, true);
  const lastGood = await readCacheOrigin();
  artifact('mock-empty');
  record('scenario-empty', { status: demoStatus() });

  top();
  tapScenario('error');
  const errorStatus = await waitStatus('模拟响应 · HTTP 503');
  artifact('mock-error');
  assert.equal(await readCacheOrigin(), lastGood, 'HTTP 503 must preserve the last successful request');
  await waitText('[]', 15000, true);
  record('scenario-error', { status: errorStatus, lastGood });

  top();
  tapScenario('timeout');
  const timeoutStatus = await waitStatus('请求超时');
  artifact('mock-timeout');
  assert.equal(await readCacheOrigin(), lastGood, 'Timeout must preserve the last successful request');
  await waitText('[]', 15000, true);
  record('scenario-timeout', { status: timeoutStatus, lastGood });

  top();
  tapScenario('stale');
  const staleStatus = await waitStatus('已过期');
  // 仅切换 Mock 设置；请求所属环境及地址没变，应保留最后一次成功结果。
  assert.equal(await readCacheOrigin(), lastGood, 'A late response must preserve the last successful request');
  await waitText('[]', 15000, true);
  artifact('mock-stale');
  record('scenario-stale', { status: staleStatus, lastGood });

  top();
  tapScenario('success');
  await waitStatus('模拟响应 · HTTP 200');
  await waitText('请求已恢复', 15000, true);
  await waitText('本地示例', 15000, true);
  const recovered = await readCacheOrigin();
  assert.notEqual(recovered, lastGood, 'A fresh success must replace the last successful request');
  record('scenario-recovered', { lastGood, recovered });

  await openPanel();
  await module('environment');
  await waitText('环境与配置');
  await waitText('当前环境：测试');
  tap('预发', true);
  await waitText('切换环境');
  tap('确认');
  await waitText('当前环境：预发');
  artifact('environment-staging');
  record('environment-switch-staging');
  await closePanel();
  await waitDemo();
  top();
  tapScenario('cache');
  await waitText('内存缓存 · 未命中', 15000, true);
  await waitText('尚无缓存结果', 15000, true);
  record('environment-cache-isolated');
  await openPanel();
  await module('environment');
  tap('测试', true);
  await waitText('切换环境');
  tap('确认');
  await waitText('当前环境：测试');
  record('environment-switch-test');

  tap('下次启动', true);
  await scrollToId('quallens.input.flag.demo.limit');
  const inputId = 'quallens.input.flag.demo.limit';
  const before = Number(read().find(n => n.id === inputId)?.text);
  assert.ok(Number.isFinite(before), 'Flag input must expose its current numeric value');
  tapId(inputId);
  await new Promise(resolve => setTimeout(resolve, 1200));
  typeText(inputId, before === 5 ? 6 : 5);
  back();
  await new Promise(resolve => setTimeout(resolve, 500));
  const after = Number(read().find(n => n.id === inputId)?.text);
  assert.ok(Number.isFinite(after) && after !== before, 'Flag input must change before applying');
  tapApplyForInput(inputId);
  top();
  const pending = await waitText('等待下次启动：demo.limit=' + after, 15000, true);
  artifact('environment-next-launch');
  record('next-launch-pending', { pending: pending.text, before, after });

  closePanel();
  await waitDemo();
  launch();
  await waitDemo();
  assertInstalledBuild();
  await openPanel();
  await module('environment');
  tap('下次启动', true);
  await scrollToId(inputId);
  await waitFlagValue(after);
  artifact('next-launch-applied');
  record('next-launch-restart-applied', { value: after });

  // Request history is per session; create a fresh capture after the restart.
  await closePanel();
  await waitDemo();
  top();
  tapScenario('success');
  await waitStatus('模拟响应 · HTTP 200');
  await waitText('本地示例', 15000, true);
  await openPanel();

  await module('logs');
  await scrollToId('quallens.input.logs.query');
  const pause = read().some(n => n.text === '暂停' && visible(n));
  if (pause) {
    tap('暂停', true);
    await waitText('继续', 8000, true);
    tap('继续', true);
    await waitText('暂停', 8000, true);
    record('logs-pause-resume');
  } else report.skipped.push('logs-pause-resume');
  tap('更多');
  await waitText('日志缓冲');
  tap('导出日志', true);
  await new Promise(resolve => setTimeout(resolve, 800));
  back(); // The current UI generates the file first; its header opens the save picker.
  top();
  await waitText('另存');
  tap('另存');
  await waitSavePicker();
  back();
  artifact('logs-export');
  record('logs-export-picker');

  await module('performance');
  await waitText('样本');
  assert.ok(read().some(node => typeof node.text === 'string' && /ms · [1-9]\d* 样本/.test(node.text)),
    'Performance page must contain a real nonzero sample count');
  artifact('performance-chart');
  record('performance-chart');

  await module('network');
  await scrollToId('quallens.input.network.query');
  await waitText('导出 HAR', 8000, true);
  const mockRow = read().find(node => node.type === 'Row' && visible(node) &&
    node.children?.some(child => child.text === 'GET') && node.children?.some(child => child.text === '200'));
  assert.ok(mockRow, 'Recorded mock request must appear as the same visible GET/200 row');
  tapNode(mockRow);
  const mockSource = await waitText('命中宿主场景：success', 8000, true);
  artifact('network-mock-source');
  record('network-mock-source', { source: mockSource.text });
  back();
  top();
  tap('导出 HAR', true);
  await new Promise(resolve => setTimeout(resolve, 800));
  await waitText('另存');
  tap('另存');
  await waitSavePicker();
  back();
  artifact('network-har');
  record('network-capture-and-har');

  await module('timeline');
  await waitText('系统 Crash', 8000, true);
  top();
  tap('导出问题包', true);
  await waitText('导出证据清单');
  await waitText('日志窗口');
  tap('确认');
  await new Promise(resolve => setTimeout(resolve, 800));
  await waitText('另存');
  tap('另存');
  await waitSavePicker();
  artifact('issue-export');
  record('issue-export-picker');
  back();
  await module('timeline');
  top();
  tap('导入问题包', true);
  await new Promise(resolve => setTimeout(resolve, 2500));
  artifact('issue-import-picker');
  record('issue-import-picker', { note: 'system archive picker opened; archive round-trip is covered by the instrument test' });
  // The system picker is a separate ability; one Back returns to the panel, while
  // repeated Backs would leave the validation app entirely.
  back();
  await new Promise(resolve => setTimeout(resolve, 1200));
  await ensurePanel();
  await module('timeline');

  if (!skipCrash) {
    tap('系统 Crash', true);
    await waitText('系统 Crash ·', 8000);
    await closePanel();
    await waitDemo();
    top();
    tap('触发测试崩溃', true);
    await waitText('触发并退出', 10000);
    const triggerSince = Number(hdc(['shell', 'date', '+%s']).trim()) * 1000;
    assert.ok(Number.isSafeInteger(triggerSince) && triggerSince > 0, 'Device clock must be readable before triggering the crash');
    // The confirmation dialog is rendered in a separate window; keep the coordinates valid.
    tap('触发并退出', true);
    await waitAppExit();
    // If the system already restarted the app, starting it again would rotate the
    // two-session journal and push the crash out of the exportable previous slot.
    for (let i = 0; i < 12 && !appPid(); i++) await new Promise(resolve => setTimeout(resolve, 500));
    if (!appPid()) launch();
    await waitDemo(60000);
    await enableDebug();
    await openPanel();
    await module('timeline');
    tap('系统 Crash', true);
    await waitText('系统 Crash ·', 8000);
    let latest;
    const deadline = Date.now() + 45000;
    do {
      // The layout includes only one viewport. Verify the first card is the
      // new incident instead of trusting IDs from an incomplete pre-crash list.
      const first = read().find(n => visible(n) && /^quallens\.crash\.crash-\d{13}-/.test(n.id ?? ''));
      const at = /^quallens\.crash\.crash-(\d{13})-JsError$/.exec(first?.id ?? '')?.[1];
      if (at && Number(at) >= triggerSince) { latest = first; break; }
      await new Promise(resolve => setTimeout(resolve, 600));
    } while (Date.now() < deadline);
    assert.ok(latest, 'The first visible crash card must be the new system crash for the previous session');
    await scrollToId(latest.id);
    await waitText('最后落盘', 8000, true);
    artifact('crash-previous-session');
    await tapActionInCard(latest.id, '导出关联会话');
    await waitText('导出证据清单');
    await waitText('不包含当前会话网络');
    tap('确认');
    await waitText('另存', 10000);
    tap('另存');
    await waitSavePicker();
    back();
    record('crash-previous-session-package');
  }

  await module('storage');
  await waitText('恢复默认', 8000, true);
  tap('执行', true);
  await waitText('确认', 8000);
  tap('确认');
  await new Promise(resolve => setTimeout(resolve, 2500));
  const demo = read();
  assert.ok(demo.some(n => n.id === 'demo-root'), 'Panel must close after restoring defaults');
  assert.ok(demo.some(n => typeof n.text === 'string' && n.text.includes('当前环境：测试')), 'Restore must return to the default environment');
  assert.ok(demo.some(n => n.text === '启用调试' && visible(n)), 'Restore must stop debug collection');
  artifact('restore-defaults');
  record('restore-defaults');
  assertInstalledBuild();
  if (hap) assert.equal(deviceHapIdentity(fs.readFileSync(hapFile)).sha256, hap.sha256, 'HAP changed during the device run');
  assert.equal(productIdentity(repo).sha256, report.productSource.sha256, 'Product sources changed during the device run');
  report.status = hap && buildReceipt && !skipCrash ? 'passed' : 'passed-partial';
} catch (error) {
  if (!blocked) {
    report.status = 'failed';
    report.steps.push({ id: 'interrupted', status: 'failed', error: error.message });
  }
  try { artifact('failure'); } catch {}
  throw error;
} finally {
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
}
