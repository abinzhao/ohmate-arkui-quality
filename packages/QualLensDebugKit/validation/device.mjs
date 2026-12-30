import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runDeveco } from './cli-path.mjs';
import assert from 'node:assert/strict';

if (process.argv.includes('--help')) {
  console.log(`Usage: node packages/QualLensDebugKit/validation/device.mjs --live-device --output <directory>
  [--device <serial>] [--native-layout]
  [--operations | --owned-v2 | --prepare-crash | --crash-trail-only | --associations [--prepare-associations] [--previous-crash] | --responsive]
  --responsive     Exercise Web and extension views at 1.75×; restore the demo display on exit.
  --associations   Traverse existing same-Trace samples; --prepare-associations first sends a local mock request.
  --prepare-crash  Confirm the validation Demo's expected JS crash after its local fixture request.
  --crash-trail-only  Verify only the prior crash trail using the same prepared output directory.
  --previous-crash Require a prepared previous-session crash with saved events; no crash is triggered.`);
  process.exit(0);
}
if (!process.argv.includes('--live-device')) throw Error('Use --live-device with the validation HAP already in the foreground');
const project = path.resolve('packages/QualLensDebugKit');
const output = process.argv[process.argv.indexOf('--output') + 1];
if (!process.argv.includes('--output') || !fs.statSync(output).isDirectory()) throw Error('An existing --output directory is required');
const operations = process.argv.includes('--operations');
const ownedV2 = process.argv.includes('--owned-v2');
const prepareCrash = process.argv.includes('--prepare-crash');
const crashTrailOnly = process.argv.includes('--crash-trail-only');
const associations = process.argv.includes('--associations');
const prepareAssociations = process.argv.includes('--prepare-associations');
const previousCrash = process.argv.includes('--previous-crash');
const responsive = process.argv.includes('--responsive');
const nativeLayout = process.argv.includes('--native-layout');
assert.ok([operations, ownedV2, prepareCrash, crashTrailOnly, associations, responsive].filter(Boolean).length <= 1 &&
  ((!previousCrash && !prepareAssociations) || associations), 'Invalid device validation mode');
const reportFile = path.join(output, crashTrailOnly ? 'device-crash-trail.json' : associations ? 'device-associations.json' :
  ownedV2 ? 'device-owned-v2.json' : prepareCrash ? 'device-prepare-crash.json' :
    operations ? 'device-operations.json' : responsive ? 'device-responsive.json' : 'device-smoke.json');
const env = { ...process.env, DEVECO_CLI_DISABLE_UPDATE: 'all', DEVECO_CLI_DISABLE_TELEMETRY: '1' };
const cli = args => runDeveco(args, { cwd: project, env, encoding: 'utf8', timeout: 30000 });
const studio = process.env.DEVECO_HOME ?? (process.platform === 'darwin' ? '/Applications/DevEco-Studio.app/Contents' : '');
const sdk = process.env.DEVECO_SDK_HOME ?? (studio ? path.join(studio, 'sdk') : '');
const hdc = path.join(sdk, 'default/openharmony/toolchains', `hdc${process.platform === 'win32' ? '.exe' : ''}`);
const targets = nativeLayout
  ? execFileSync(hdc, ['list', 'targets'], { encoding: 'utf8', timeout: 15000 }).trim().split(/\r?\n/)
    .filter(line => line && line !== '[Empty]').map(serial => ({ serial }))
  : (() => {
    const devices = cli(['device', 'list', '--format', 'json']);
    return JSON.parse(devices.slice(devices.indexOf('['), devices.lastIndexOf(']') + 1));
  })();
assert.ok(Array.isArray(targets), 'Expected a device list');
const deviceIndex = process.argv.indexOf('--device');
const selected = deviceIndex < 0 ? undefined : process.argv[deviceIndex + 1];
if (deviceIndex >= 0) assert.ok(selected && !selected.startsWith('--'), '--device requires a connected serial');
const candidates = selected ? targets.filter(target => target.serial === selected) : targets;
assert.equal(candidates.length, 1, 'Select one connected device or emulator using --device <serial>');
const serial = candidates[0]?.serial;
if (!serial) throw Error('Cannot identify the device');
const onDevice = args => execFileSync(hdc, ['-t', serial, ...args], { encoding: 'utf8', timeout: 15000 });
const input = args => execFileSync(hdc, ['-t', serial, 'shell', 'uitest', 'uiInput', ...args], { encoding: 'utf8', timeout: 15000 });
const flatten = nodes => nodes.flatMap(n => [n, ...flatten(n.children ?? [])]);
const layoutPath = `/data/local/tmp/quallens-validation-${process.pid}.json`;
let captureIndex = 0;
function observeDevice(readOnce) {
  try { return readOnce(); }
  catch {
    // An observation is safe to repeat; do not automatically replay taps or commands that write app data.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    return readOnce();
  }
}
function normalizeNode(node) {
  const attrs = node.attributes ?? {};
  const coordinates = attrs.bounds?.match(/-?\d+/g)?.map(Number);
  return { id: attrs.id || attrs.key, text: attrs.text, type: attrs.type,
    bounds: coordinates?.length === 4 ? coordinates : undefined, children: (node.children ?? []).map(normalizeNode) };
}
let tree = [], width = 0, height = 0;
function read() {
  if (nativeLayout) {
    tree = observeDevice(() => {
      const response = onDevice(['shell', 'uitest', 'dumpLayout', '-p', layoutPath]);
      assert.ok(response.includes(`saved to:${layoutPath}`), 'HDC did not save a fresh layout');
      return [normalizeNode(JSON.parse(onDevice(['shell', 'cat', layoutPath])))];
    });
  } else {
    const raw = cli(['ui', 'layout', '--device', serial, '--format', 'json']);
    tree = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1));
  }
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
function awaitNode(value, requireVisible = true) {
  for (let i = 0; i < 12; i++) {
    const node = read().find(n => (n.id === value || n.text === value) && (!requireVisible || visible(n)));
    if (node) return node;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
  }
  throw Error('Node missing after transition: ' + value);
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
  apiLevel: Number(inputApiLevel()) || null,
  layoutSource: nativeLayout ? 'hdc-uitest' : 'devecocli',
  scope: associations ? (prepareAssociations ? 'Local demo mock request and read-only same-Trace traversal' :
    'Read-only UI traversal of prepared local samples; not a theme/font/API compatibility matrix') :
    'Actual device/emulator UI navigation and bounded sample interactions; not full device/API20 or independent acceptance',
  steps: [] };
function inputApiLevel() {
  return execFileSync(hdc, ['-t', serial, 'shell', 'param', 'get', 'const.ohos.apiversion'],
    { encoding: 'utf8', timeout: 15000 }).trim();
}
function record(id) {
  report.steps.push({ id, status: 'passed' });
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
  console.log('PASS ' + id);
}
function screenshot(name) {
  // ArkUI 页面切换与系统截图缓冲存在一帧级延迟；先等待稳定帧，避免证据图落到上一模块。
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700);
  const file = path.join(output, (associations ? 'associations-' : operations ? 'operations-' : '') + name + '.png');
  if (nativeLayout) {
    observeDevice(() => {
      const screenshotPath = `/data/local/tmp/quallens-validation-${process.pid}-${++captureIndex}.png`;
      try {
        const response = onDevice(['shell', 'uitest', 'screenCap', '-p', screenshotPath]);
        assert.ok(response.includes(screenshotPath), 'HDC did not save a fresh screenshot');
        onDevice(['file', 'recv', screenshotPath, file]);
        assert.ok(fs.statSync(file).size > 0, 'Native screenshot is empty');
      } finally {
        try { onDevice(['shell', 'rm', '-f', screenshotPath]); } catch { console.warn('Screenshot cleanup failed'); }
      }
    });
  } else cli(['ui', 'screenshot', '--device', serial, '--path', file]);
}
function seedDemoRequest() {
  assert.ok(read().some(n => n.id === 'demo-root'), 'Open the unique validation HAP first');
  if (read().some(n => n.id === 'quallens.close' && visible(n))) tap('quallens.close');
  top();
  if (read().some(n => n.text === '启用调试' && visible(n))) tap('启用调试');
  tap('demo-request-success', true);
  // The request buttons sit below the header status. Search upward first, then
  // wait for the asynchronous request rather than scrolling farther down.
  top();
  const completed = awaitNode('模拟响应 · HTTP 200');
  assert.equal(completed.id, 'demo-status');
  record('prepared-local-mock-request');
  top();
}
function verifyAssociations() {
  assert.ok(read().some(n => n.id === 'demo-root'), 'Open the unique validation HAP with prepared samples first');
  if (prepareAssociations) seedDemoRequest();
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
    verifyPreviousCrashTrail();
  } else {
    report.steps.push({ id: 'previous-session-crash-trail-and-back', status: 'skipped', reason: 'No prepared crash requested' });
  }
  tap('quallens.close');
}
function verifyPreviousCrashTrail() {
  tap('quallens.module.timeline', true);
  tap('系统 Crash', true);
  const preparation = path.join(output, 'device-prepare-crash.json');
  const prepared = fs.existsSync(preparation) ? JSON.parse(fs.readFileSync(preparation, 'utf8')) : undefined;
  const window = prepared?.crashWindow;
  assert.ok(Number.isSafeInteger(window?.start) && Number.isSafeInteger(window?.end),
    'A device-prepare-crash.json with a device time window is required in the output directory');
  const card = locateWhere(node => {
    const match = /^quallens\.crash\.crash-(\d+)-JsError$/.exec(node.id ?? '');
    if (!match) return false;
    const timestamp = Number(match[1]);
    return timestamp >= window.start && timestamp <= window.end &&
      flatten([node]).some(child => child.text === '查看堆栈' && visible(child));
  }, 'system JsError card in the prepared crash window', true);
  tapNode(flatten([card]).find(child => child.text === '查看堆栈' && visible(child)));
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
}
function verifyOwnedV2() {
  tap('本地资源');
  tap('demo.v2', true);
  tap('counter', true);
  tap('编辑');
  tap('保存修改', true); tap('确认');
  locate('操作完成；脱敏备份可另存，不含已移除的敏感值');
  back(); top(); record('owned-v2-record-confirm-backup');
}
function smoke() {
  assert.ok(read().some(n => n.id === 'demo-root'), 'Open the unique validation HAP home first');
  const enabledByRun = read().some(n => n.text === '启用调试' && visible(n));
  if (enabledByRun) tap('启用调试');
  if (operations) {
    tap('demo-request-network', true);
    locate('真实回环 · HTTP 200', true);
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
    if (module === 'overview') {
      const version = JSON.parse(fs.readFileSync(path.join(project, 'debugkit/oh-package.json5'), 'utf8')).version;
      locateWhere(n => n.text?.startsWith(`QualLens ${version} · `), 'current Debug Kit package version');
      record('overview-kit-package-version');
    }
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
        const original = locateWhere(n => n.id?.startsWith('quallens.request.') &&
          flatten([n]).some(child => child.text === '/items'), 'recorded loopback request', true);
        tapNode(original);
        tap('编辑并重放', true);
        tap('确认并发送', true);
        tap('确认');
        awaitNode('http://127.0.0.1:18765/items');
        locate('200');
        locate('响应体', true);
        tap('展开2层', true);
        locateWhere(n => n.text?.includes('可重放请求'), 'loopback response body', true);
        back(); top();
        locateWhere(n => n.id?.startsWith('quallens.request.') && n.id !== original.id &&
          flatten([n]).some(child => child.text === '/items'), 'new loopback replay record', true);
        record('real-request-replay');
      }
    }
    if (module === 'performance') screenshot('debug-performance');
    if (operations && module === 'performance') {
      tap('记录内存概要', true);
      tap('原始', true);
      const detail = read().map(n => n.text).find(t => t?.startsWith('{') && t.includes('"raw"'));
      assert.ok(detail, 'Heap capture detail must be displayed');
      assert.equal(JSON.parse(detail).error, '');
      record('heap-summary-capture');
      input(['keyEvent', 'Back']);
      locate('系统事件');
    }
    if (operations && module === 'data') verifyOwnedV2();
    if (module === 'data') {
      tap('组件结构');
      tap('快速');
      tap('读取');
      locateWhere(n => /^[1-9]\d* \/ 256 节点 · fast 模式/.test(n.text ?? ''), 'populated component tree', true);
      record('data-component-tree');
    }
    if (operations && module === 'timeline') {
      tap('导出问题包', true);
      awaitNode('导出证据清单');
      tap('确认');
      awaitNode('另存');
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
  tap('demo-route-FaultLab', true);
  locate('lab-section-performance');
  tap('lab-work-cpu', true);
  top();
  // 结果卡展示本地化名称和实测耗时，旧内部标识已不再出现在界面。
  locateWhere(n => /^(?:CPU 短时负载|Short CPU load) · \d+(?:\.\d+)? ms$/.test(n.text ?? ''),
    'measured CPU workload duration');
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
  awaitNode('demo-root', false);
  assert.ok(!read().some(n => n.id === 'quallens.close' && visible(n)), 'The demo must be visible without the debug panel');
  if (enabledByRun) {
    if (!read().some(n => n.text === '停用采集' && visible(n))) top();
    tap('停用采集', true);
  }
  record('returned-to-demo');
}
function verifyResponsivePanels() {
  assert.ok(read().some(n => n.id === 'demo-root'), 'Open the unique validation HAP home first');
  // The underlying demo root is still in the tree while the panel is covering it.
  if (read().some(n => n.id === 'quallens.close' && visible(n))) tap('quallens.close');
  top();
  const enabledByRun = read().some(n => n.text === '启用调试');
  if (enabledByRun) tap('启用调试');
  const openPanelHome = () => {
    tapNode(awaitNode('quallens.entry'));
    locate('quallens.navigation');
    for (let i = 0; i < 4 && read().some(n => n.id === 'quallens.page.back' && visible(n)); i++) back();
    top();
    locate('quallens.home');
  };
  let enlarged = false, openedWeb = false;
  try {
    tap('字体 1.75×', true);
    enlarged = true;
    openPanelHome();
    tap('quallens.extension.demo.custom', true);
    locate('自定义 UI 已挂载', true);
    tap('刷新', true);
    locate('自定义 UI 已挂载', true);
    screenshot('extension-custom-large');
    record('custom-extension-refresh-at-175-percent');
    back();
    tap('quallens.extension.demo.retry', true);
    const state = locateWhere(n => n.text === '重试' || n.text?.startsWith('扩展已恢复：'), 'extension failed or already recovered', true);
    if (state.text === '重试') {
      tapNode(state);
      locateWhere(n => n.text?.startsWith('扩展已恢复：'), 'recovered extension', true);
      record('extension-explicit-retry');
    } else {
      report.steps.push({ id: 'extension-explicit-retry', status: 'skipped', reason: 'Fixture has already persisted its first failure' });
    }
    screenshot('extension-fields-large');
    record('schema-extension-fields-at-175-percent');
    tap('quallens.close');
    tap('demo-route-WebDemo', true);
    openedWeb = true;
    openPanelHome();
    tap('quallens.module.web', true);
    if (!read().some(n => n.text === '详情' && visible(n))) {
      const toggles = read().filter(n => n.type === 'Toggle' && visible(n));
      assert.equal(toggles.length, 2, 'Expected separate vConsole and registered page toggles');
      tapNode(toggles[1]);
    }
    tap('详情', true);
    const tabs = ['控制台', 'DOM', '存储', '网络', '概览'];
    for (const tab of tabs) {
      let button;
      for (let i = 0; i < 14; i++) {
        button = read().find(n => n.text?.replace(/^✓ /, '').split(' · ')[0] === tab && visible(n));
        if (button) break;
        // DOM and storage can be much longer than the empty/error view.
        input(['swipe', String(Math.round(width * .8)), String(Math.round(height * .28)),
          String(Math.round(width * .8)), String(Math.round(height * .85)), '1900']);
      }
      assert.ok(button, `Web tab not visible after scrolling to header: ${tab}`);
      tapNode(button);
      locateWhere(n => n.text === '✓ ' + tab || n.text?.startsWith('✓ ' + tab + ' · '), 'selected ' + tab);
      if (tab === 'DOM') {
        tap('读取 DOM', true);
        locateWhere(n => /^p#storage$/i.test(n.text ?? ''), 'fixture DOM (P#storage); Chromium error page is not valid', true);
        record('web-fixture-dom-loaded');
        screenshot('web-dom-large');
      }
      if (tab === '存储') {
        tap('localStorage', true);
        locate('demo.greeting', true);
        locate('Hello QualLens');
        locate('demo.token', true);
        locate('[redacted]', true);
        const overlay = read().find(n => n.id === 'quallens.overlay');
        assert.ok(overlay, 'Debug Kit overlay must be present');
        const panel = flatten([overlay]);
        assert.ok(panel.some(row => row.children?.some(n => n.text === 'demo.token') &&
          row.children?.some(n => n.text === '[redacted]')), 'The demo.token row must show the masked value');
        // The fixture deliberately prints its synthetic value in the host Web page behind the overlay.
        assert.ok(!panel.some(n => n.text?.includes('fixture-token-should-redact')), 'Sensitive fixture value must not appear in the storage panel');
        screenshot('web-storage-large');
        tap('sessionStorage', true);
        locate('demo.session', true);
        locate('active');
        record('web-local-masked-and-session-storage');
      }
    }
    record('web-tabs-dom-and-masking-at-175-percent');
    tap('页面快照', true);
    locate('页面截图可能包含敏感信息，仅在本地调试使用。');
    tap('取消');
    assert.ok(!read().some(n => n.text === '放大页面快照'), 'Cancelled snapshot must not create a preview');
    tap('页面快照', true);
    tap('确认');
    tap('放大页面快照', true);
    locate('Web 页面快照');
    screenshot('web-snapshot-large');
    tap('关闭快照', true);
    locate('放大页面快照', true);
    record('web-snapshot-cancel-confirm-enlarge-close');
  } finally {
    if (enlarged) {
      try {
        if (read().some(n => n.id === 'quallens.close' && visible(n))) tap('quallens.close');
        if (openedWeb) {
          input(['keyEvent', 'Back']);
          awaitNode('demo-root', false);
        }
        tap('恢复显示', true);
        record('restore-validation-display');
        if (enabledByRun) tap('停用采集', true);
      } catch (error) {
        report.steps.push({ id: 'restore-validation-display', status: 'failed', error: error.message });
        console.warn('Could not restore validation display: ' + error.message);
      }
    }
  }
}
try {
  if (associations) verifyAssociations();
  else if (crashTrailOnly) {
    assert.ok(read().some(n => n.id === 'demo-root'), 'Keep the reopened validation HAP in the foreground');
    if (!read().some(n => n.id === 'quallens.close' && visible(n))) tap('打开面板', true);
    awaitNode('quallens.navigation');
    for (let i = 0; i < 4 && read().some(n => n.id === 'quallens.page.back' && visible(n)); i++) back();
    top();
    awaitNode('quallens.home');
    verifyPreviousCrashTrail();
    tap('quallens.close');
  }
  else if (prepareCrash) {
    seedDemoRequest();
    const before = onDevice(['shell', 'pidof', report.bundle]).trim();
    assert.match(before, /^\d+$/, 'Expected one running validation Demo process');
    tap('触发测试崩溃', true);
    awaitNode('触发并退出');
    const start = Number(onDevice(['shell', 'date', '+%s']).trim()) * 1000;
    assert.ok(Number.isSafeInteger(start) && start > 0, 'Expected device wall clock');
    tap('触发并退出');
    let exited = false;
    for (let i = 0; i < 20; i++) {
      const running = onDevice(['shell', `pidof ${report.bundle} || true`]).trim().split(/\s+/);
      if (!running.includes(before)) { exited = true; break; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
    }
    assert.ok(exited, 'Expected validation Demo process did not exit');
    const end = Number(onDevice(['shell', 'date', '+%s']).trim()) * 1000 + 999;
    assert.ok(Number.isSafeInteger(end) && end >= start, 'Expected valid crash time window');
    report.crashWindow = { start, end };
    record('expected-demo-crash-exited');
  }
  else if (ownedV2) {
    assert.ok(read().some(n => n.id === 'demo-root'), 'Open the unique validation HAP home first');
    if (read().some(n => n.text === '启用调试' && visible(n))) tap('启用调试');
    tap('打开面板', true);
    awaitNode('quallens.navigation');
    for (let i = 0; i < 4 && read().some(n => n.id === 'quallens.page.back' && visible(n)); i++) back();
    top();
    awaitNode('quallens.home');
    tap('quallens.module.data', true);
    verifyOwnedV2();
    tap('quallens.close');
  }
  else if (responsive) verifyResponsivePanels();
  else smoke();
} catch (error) {
  report.steps.push({ id: 'interrupted', status: 'failed', error: error.message });
  try { screenshot('device-failure'); } catch {}
  throw error;
} finally {
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
  if (nativeLayout) {
    try { onDevice(['shell', 'rm', '-f', layoutPath]); } catch { console.warn('Native evidence cleanup failed'); }
  }
}
