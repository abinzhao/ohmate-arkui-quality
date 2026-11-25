import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runDeveco } from './cli-path.mjs';
import assert from 'node:assert/strict';

if (process.argv.includes('--help')) {
  console.log(`Usage: node packages/QualLensDebugKit/validation/device.mjs --live-device --output <directory>
  [--operations | --associations [--previous-crash]]
  --associations   Traverse existing same-Trace samples in the foreground validation HAP; no send or replay.
  --previous-crash Require a prepared previous-session crash with saved events; no crash is triggered.`);
  process.exit(0);
}
if (!process.argv.includes('--live-device')) throw Error('Use --live-device with the validation HAP already in the foreground');
const project = path.resolve('packages/QualLensDebugKit');
const output = process.argv[process.argv.indexOf('--output') + 1];
if (!process.argv.includes('--output') || !fs.statSync(output).isDirectory()) throw Error('An existing --output directory is required');
const operations = process.argv.includes('--operations');
const associations = process.argv.includes('--associations');
const previousCrash = process.argv.includes('--previous-crash');
assert.ok(!(operations && associations) && (!previousCrash || associations), 'Invalid device validation mode');
const reportFile = path.join(output, associations ? 'device-associations.json' :
  operations ? 'device-operations.json' : 'device-smoke.json');
const env = { ...process.env, DEVECO_CLI_DISABLE_UPDATE: 'all', DEVECO_CLI_DISABLE_TELEMETRY: '1' };
const cli = args => runDeveco(args, { cwd: project, env, encoding: 'utf8', timeout: 30000 });
const devices = cli(['device', 'list']);
const targets = [...devices.matchAll(/(\S+)\s+(?:device|emulator)\s+\w+/g)];
assert.equal(targets.length, 1, 'Exactly one connected device or emulator is required');
const serial = targets[0]?.[1];
if (!serial) throw Error('Cannot identify the device');
const studio = process.env.DEVECO_HOME ?? (process.platform === 'darwin' ? '/Applications/DevEco-Studio.app/Contents' : '');
const sdk = process.env.DEVECO_SDK_HOME ?? (studio ? path.join(studio, 'sdk') : '');
const hdc = path.join(sdk, 'default/openharmony/toolchains', `hdc${process.platform === 'win32' ? '.exe' : ''}`);
const input = args => execFileSync(hdc, ['-t', serial, 'shell', 'uitest', 'uiInput', ...args], { encoding: 'utf8', timeout: 15000 });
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
function locate(value, scroll = false) {
  return locateWhere(n => n.id === value || n.text === value, value, scroll);
}
function locateWhere(matches, label, scroll = false) {
  for (let attempt = 0; attempt < (scroll ? 9 : 2); attempt++) {
    const node = read().find(n => matches(n) && visible(n));
    if (node) return node;
    if (scroll) input(['swipe', String(Math.round(width * .72)), String(Math.round(height * .8)),
      String(Math.round(width * .72)), String(Math.round(height * .38)), '1800']);
  }
  throw Error('Visible node missing: ' + label);
}
function tap(value, scroll = false) {
  tapNode(locate(value, scroll));
}
function tapNode(n) {
  input(['click', String(Math.round((n.bounds[0] + n.bounds[2]) / 2)), String(Math.round((n.bounds[1] + n.bounds[3]) / 2))]);
}
function back() {
  const n = read().find(n => n.id === 'quallens.page.back' && visible(n));
  if (n) input(['click', String(Math.round((n.bounds[0]+n.bounds[2])/2)), String(Math.round((n.bounds[1]+n.bounds[3])/2))]);
  else input(['keyEvent', 'Back']);
}
function top() {
  // Bounded content scroll; never targets another app or changes device settings.
  for (let i = 0; i < 3; i++) input(['swipe', String(Math.round(width * .8)), String(Math.round(height * .4)),
    String(Math.round(width * .8)), String(Math.round(height * .84)), '2000']);
}
const report = { schemaVersion: 1, createdAt: new Date().toISOString(), bundle: 'io.quallens.quality.validation',
  scope: associations ? 'Read-only UI traversal of prepared local samples; not a theme/font/API compatibility matrix' :
    'Actual device/emulator UI navigation and bounded sample interactions; not full device/API20 or independent acceptance',
  steps: [] };
function record(id) {
  report.steps.push({ id, status: 'passed' });
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
  console.log('PASS ' + id);
}
function screenshot(name) {
  // ArkUI 页面切换与系统截图缓冲存在一帧级延迟；先等待稳定帧，避免证据图落到上一模块。
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700);
  cli(['ui', 'screenshot', '--device', serial, '--path',
    path.join(output, (associations ? 'associations-' : operations ? 'operations-' : '') + name + '.png')]);
}
function verifyAssociations() {
  assert.ok(read().some(n => n.id === 'demo-root'), 'Open the unique validation HAP with prepared samples first');
  tap('打开面板');
  for (let i = 0; i < 4 && !read().some(n => n.id?.startsWith('quallens.module.')); i++) back();
  top();
  tap('quallens.module.network', true);
  // Use the latest prepared request, then use the exact row identities for the round trip.
  const request = locateWhere(n => n.id?.startsWith('quallens.request.'), 'prepared request', true);
  tapNode(request);
  tap('quallens.related.logs', true);
  const log = locateWhere(n => n.id?.startsWith('quallens.related.event.'), 'retained same-Trace log');
  tapNode(log);
  locate('日志详情');
  input(['keyEvent', 'Back']);
  locate(log.id);
  back();
  locate('quallens.related.logs', true);
  record('request-to-trace-logs-and-back');
  back();
  back();
  top();
  tap('quallens.module.logs', true);
  tap(log.id.replace('quallens.related.event.', 'quallens.event.'), true);
  tap('quallens.related.requests', true);
  tap(request.id.replace('quallens.request.', 'quallens.related.request.'), true);
  locate('请求详情');
  assert.ok(!read().some(n => n.text === '编辑并重放' && visible(n)), 'Associated request detail must be read-only');
  back();
  locate('同 Trace 请求');
  back();
  locate('quallens.related.requests');
  record('log-to-trace-requests-and-back');

  if (previousCrash) {
    back();
    back();
    top();
    tap('quallens.module.timeline', true);
    tap('系统 Crash', true);
    tap('查看堆栈', true);
    tap('quallens.related.crash', true);
    locate('轨迹有限 · 时间相关');
    locateWhere(n => n.text?.startsWith('上一会话 · 仅落盘片段') &&
      n.text.includes('实际事件覆盖') && n.text.includes('缓冲区窗口') && n.text.includes('最后落盘'), 'previous-session coverage');
    tapNode(locateWhere(n => n.id?.startsWith('quallens.related.event.'), 'saved previous-session event', true));
    locate('轨迹详情');
    back();
    locate('崩溃前轨迹');
    back();
    locate('quallens.related.crash', true);
    record('previous-session-crash-trail-and-back');
  } else {
    report.steps.push({ id: 'previous-session-crash-trail-and-back', status: 'skipped', reason: 'No prepared crash requested' });
  }
  tap('quallens.close');
}
function smoke() {
  assert.ok(read().some(n => n.id === 'demo-root'), 'Open the unique validation HAP home first');
  const enabledByRun = read().some(n => n.text === '启用调试');
  if (enabledByRun) tap('启用调试');
  if (operations) {
    tap('network', true);
    locate('network · 200', true);
    record('real-loopback-request');
    top();
  }
  tap('打开面板');
  const full = read().find(n => n.id === 'quallens.fullscreen' && visible(n));
  if (full && full.bounds[1] > height * .25) tap('quallens.fullscreen');
  for (let i = 0; i < 4 && !read().some(n => n.id?.startsWith('quallens.module.')); i++) back();
  top();
  // Let the panel open transition and the floating entry hide animation settle.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200);
  screenshot('debug-home');
  for (const [module, expected] of [
    ['network', '构造请求'], ['logs', 'quallens.input.logs.query'], ['performance', '系统事件'], ['timeline', '系统 Crash'],
    ['overview', '本次调试会话'], ['data', '本地资源'], ['web', '尚未注册 ArkWeb。宿主需转发页面和 SPA 导航边界。'],
    ['environment', '环境与配置'], ['design', '窗口尺寸'], ['storage', '全部'], ['plugins', '宿主演示模块']
  ]) {
    tap('quallens.module.' + module, true);
    if (module === 'plugins') {
      assert.ok(read().some(n => n.text?.includes('demo.')), 'Demo extension must be registered');
    } else locate(expected, true);
    if (module === 'design') {
      locate('组件快照', true);
      locate('布局溢出', true);
      locate('安全区偏差', true);
      top();
      tap('刷新');
      locate('断点变化', true);
      record('design-layout-evidence');
      record('design-breakpoint-evidence');
    }
    record('module-' + module);
    screenshot('module-' + module);
    if (module === 'network') {
      tap('构造请求', true); locate('适配器 ID');
      back(); locate('构造请求'); record('request-editor-back');
      if (operations) {
        tap('http://127.0.0.1:18765/items', true);
        tap('编辑并重放', true);
        tap('确认并发送', true);
        tap('确认');
        const detail = read().map(n => n.text).find(t => t?.startsWith('{') && t.includes('"response"'));
        assert.ok(detail, 'Real request detail must be displayed');
        const request = JSON.parse(detail);
        assert.equal(request.response.status, 200);
        assert.equal(request.source, 'network');
        record('real-request-replay');
        back(); top();
      }
    }
    if (module === 'performance') screenshot('debug-performance');
    if (operations && module === 'performance') {
      tap('记录 Heap 概要', true);
      locate('快照详情', true);
      const detail = read().map(n => n.text).find(t => t?.startsWith('{') && t.includes('"raw"'));
      assert.ok(detail, 'Heap capture detail must be displayed');
      assert.equal(JSON.parse(detail).error, '');
      record('heap-summary-capture');
      back();
    }
    if (operations && module === 'data') {
      tap('查看', true);
      locate('counter · number', true);
      tap('选择此记录', true);
      tap('修改', true); tap('确认');
      locate('操作完成；脱敏备份可另存，不含已移除的敏感值');
      back(); top(); record('owned-v2-record-confirm-backup');
    }
    if (operations && module === 'timeline') {
      tap('导出问题包', true);
      locate('问题包已生成，可另存到选定位置');
      record('issue-archive-export');
    }
    if (operations && module === 'plugins') {
      tap('打开', true);
      assert.ok(read().some(n => n.text?.includes('已采集请求：')), 'Real plugin content must be displayed');
      back(); record('runtime-plugin-open-close');
    }
    back();
    top();
    locate('quallens.module.network', true);
  }
  // Export last so the in-app "save file" banner does not cover module screenshots.
  tap('quallens.module.overview', true);
  locate('本次调试会话', true);
  tap('导出信息', true);
  locate('另存');
  record('device-export');
  tap('quallens.close');
  if (!operations) {
  tap('FaultLab', true);
  locate('lab-section-performance');
  tap('lab-work-cpu', true);
  top();
  assert.ok(read().some(n => n.text?.includes('cpu:')), 'CPU workload must publish its measured result');
  record('lab-bounded-cpu');
  screenshot('fault-lab');
  tap('lab-section-components', true);
  tap('lab-example-resource', true);
  tap('lab-animation-play', true);
  screenshot('resource-lab');
  top();
  tap('lab-example-lifecycle', true);
  tap('lab-lifecycle-start', true);
  // Layout inspection itself observes the real runtime; no fixed sleep is needed.
  for (let i = 0; i < 4; i++) {
    const text = read().find(n => n.id === 'lab-lifecycle-count')?.text ?? '';
    if (/已收到 [1-6] 次事件/.test(text)) break;
    if (i === 3) throw Error('Lifecycle subscriber produced no event');
  }
  tap('lab-lifecycle-stop', true);
  record('lab-event-start-stop');
  screenshot('lifecycle-lab');
  top();
  tap('lab-section-crashes', true);
  tap('lab-crash-json', true);
  locate('触发并退出'); tap('取消');
  record('crash-confirmation-cancel');
  back();
  }
  top();
  if (enabledByRun) tap('停用采集', true);
  record('returned-to-demo');
}
try {
  if (associations) verifyAssociations();
  else smoke();
} catch (error) {
  report.steps.push({ id: 'interrupted', status: 'failed', error: error.message });
  try { screenshot('device-failure'); } catch {}
  throw error;
} finally {
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
}
