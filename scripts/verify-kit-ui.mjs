import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const exec = promisify(execFile);
const repo = path.resolve(import.meta.dirname, '..');
const project = await fs.realpath(process.env.OHMATE_DEVICE_PROJECT ?? path.join(repo, 'packages/OHMateDebugKit'));
const studio = process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
const hdc = path.join(studio, 'sdk/default/openharmony/toolchains/hdc');
const suite = process.argv[2] ?? 'network';
const device = process.env.OHMATE_DEVICE;
const binaryConsumer = process.env.OHMATE_BINARY_CONSUMER === 'true';
let serial;
const output = path.join(repo, 'build/kit-ui-verification', `${Date.now()}-${suite}`);
await fs.mkdir(output, { recursive: true });
let sequence = 0;
const result = { status: 'incomplete', suite, cases: [], limitations: ['开发Demo设备验证，不计入官方独立指标'] };
const runnerSource = await fs.readFile(new URL(import.meta.url));
result.runnerHash = createHash('sha256').update(runnerSource).digest('hex');
await fs.writeFile(path.join(output, 'verification-script.mjs'), runnerSource);
const record = async (name, data) => fs.writeFile(path.join(output, `${String(++sequence).padStart(3, '0')}-${name}`), data);
const run = async (command, args) => {
  if (command === hdc && serial) args = ['-t', serial, ...args];
  const value = await exec(command, args, { cwd: project, timeout: 45000, maxBuffer: 8 * 1024 * 1024 });
  return value.stdout;
};
const cli = args => {
  if (device && ['ui', 'run'].includes(args[0]) && !args.includes('--device')) args = [...args, '--device', device];
  return run('devecocli', args);
};
const parse = text => JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
const flatten = tree => tree.flatMap(node => [node, ...flatten(node.children ?? [])]);
const contains = (node, match) => (typeof match === 'string' ? node.text === match || node.id === match : match(node)) ||
  (node.children ?? []).some(child => contains(child, match));
async function layout() {
  const tree = parse(await cli(['ui', 'layout', '--format', 'json', '--mode', 'simplified']));
  await record('layout.json', JSON.stringify(tree, null, 2));
  return flatten(tree);
}
async function screenshot(name) {
  await cli(['ui', 'screenshot', '--path', path.join(output, `${name}.png`)]);
}
async function tap(match, index) {
  const nodes = await layout();
  const overlay = nodes.find(node => node.id === 'ohmate.overlay');
  const panelNodes = overlay ? flatten([overlay]) : [];
  const scope = panelNodes.some(node => node.id === 'ohmate.close') &&
    panelNodes.some(node => node.clickable && contains(node, match)) ? panelNodes : nodes;
  const all = scope.filter(node => node.clickable && contains(node, match) &&
    !(node.children ?? []).some(child => flatten([child]).some(item => item.clickable && contains(item, match))));
  if (index === undefined) assert.equal(all.length, 1, `点击目标不唯一：${String(match)} (${all.length})`);
  const target = all[index ?? 0];
  assert.ok(target, `未找到点击目标：${String(match)}`);
  const [x1, y1, x2, y2] = target.bounds;
  assert.ok(x2 - x1 > 4 && y2 - y1 > 4, '拒绝点击不可见目标');
  await cli(['ui', 'click', String(Math.round((x1 + x2) / 2)), String(Math.round((y1 + y2) / 2))]);
}
async function back() { await run(hdc, ['shell', 'uitest', 'uiInput', 'keyEvent', 'Back']); }
async function scroll(direction, panel = true) {
  const nodes = await layout();
  const root = nodes.find(node => node.id === (panel ? 'ohmate.navigation' : 'demo-root'));
  assert.ok(root, '滚动区域不在当前页面');
  // Exclude the HDS title bar; short large-font destinations otherwise overshoot full touch targets.
  const scroller = panel ? flatten([root]).find(node => node.type === 'Scroll' &&
    node.bounds[3] > node.bounds[1]) : undefined;
  const [left, top, right, bottom] = (scroller ?? root).bounds;
  const x = Math.round(left + (right - left) * 0.78);
  const a = Math.round(top + (bottom - top) * 0.25), b = Math.round(top + (bottom - top) * 0.82);
  const speed = scroller ? Math.min(1700, Math.max(100, Math.round((bottom - top) * 0.5))) : 1700;
  await cli(['ui', 'swipe', String(x), String(direction === 'down' ? b : a),
    String(x), String(direction === 'down' ? a : b), '--speed', String(speed)]);
}
async function reveal(match, { panel = true, direction = 'down' } = {}) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const nodes = await layout(), overlay = nodes.find(node => node.id === 'ohmate.overlay');
    const scope = panel && overlay ? flatten([overlay]) : nodes;
    const found = scope.filter(node => (node.clickable && contains(node, match)) ||
      (typeof match === 'string' ? node.id === match || node.text === match : match(node)));
    // Require the full touch target height, not a clipped one-pixel child at the scroll edge.
    if (found.some(node => node.bounds[3] - node.bounds[1] >=
      (['Button', 'Toggle'].includes(node.type) ? 100 : 10))) return;
    await scroll(direction, panel);
  }
  throw new Error(`滚动后仍未找到目标：${String(match)}`);
}
async function expectText(text, name) {
  const nodes = await layout();
  assert.ok(nodes.some(node => typeof text === 'string' ? node.text === text : text.test(node.text ?? '')),
    `未观察到 ${name ?? text}`);
  if (name) { result.cases.push(name); console.log(`PASS ${name}`); }
  return nodes;
}
async function open() {
  let nodes = await layout();
  if (!nodes.some(node => node.id === 'ohmate.entry' || node.id === 'ohmate.close')) {
    const enable = nodes.find(node => node.type === 'Button' && ['启用调试', 'Enable debug'].includes(node.text));
    if (enable) { await tap(enable.text); nodes = await layout(); }
  }
  if (!nodes.some(node => node.id === 'ohmate.close')) await tap('ohmate.entry');
  const current = await layout(), navigation = current.find(node => node.id === 'ohmate.navigation');
  assert.ok(navigation, '面板未打开');
  if (navigation.bounds[1] > current[0].bounds[3] * 0.4) await tap('ohmate.fullscreen');
}
async function home() {
  await open();
  for (let attempt = 0; attempt < 6; attempt++) {
    if ((await layout()).some(node => node.id?.startsWith('ohmate.module.') ||
      node.text === '在应用中，检查每一步')) return;
    await back();
  }
  throw new Error('面板无法返回首页');
}
async function navigate(id) {
  await home();
  const match = `ohmate.module.${id}`;
  const nodes = await layout();
  if (!nodes.some(node => node.id === match && node.bounds[3] - node.bounds[1] >= 100)) {
    await reveal(match, { direction: nodes.some(node => node.text === '在应用中，检查每一步') ? 'down' :
      ['overview', 'environment', 'network', 'data'].includes(id) ? 'up' : 'down' });
  }
  await tap(match);
}
async function close() { if ((await layout()).some(node => node.id === 'ohmate.close')) await tap('ohmate.close'); }
async function textInput(placeholder, value) {
  const nodes = await layout();
  const label = nodes.find(node => node.type === 'Text' && node.text === placeholder);
  const node = nodes.find(node => node.type === 'TextInput' && (node.text === placeholder || node.id === placeholder)) ??
    nodes.filter(node => node.type === 'TextInput' && label && node.bounds[1] >= label.bounds[3])
      .sort((a, b) => a.bounds[1] - b.bounds[1])[0];
  assert.ok(node, `输入框不可见：${placeholder}`);
  const [x1, y1, x2, y2] = node.bounds;
  await cli(['ui', 'text', value, String(Math.round((x1 + x2) / 2)), String(Math.round((y1 + y2) / 2))]);
  // Native uitest inputText completes its own keyboard interaction. An unconditional
  // extra Back would navigate the panel; inspect the resulting UI instead.
  await layout();
}
async function toggle(label) {
  const nodes = await layout(), heading = nodes.find(node => node.type === 'Text' && node.text === label);
  assert.ok(heading, `开关标题不可见：${label}`);
  const choices = nodes.filter(node => node.type === 'Toggle' && node.bounds[1] <= heading.bounds[3] &&
    node.bounds[3] >= heading.bounds[1]);
  assert.equal(choices.length, 1, `无法唯一定位开关：${label}`);
  const bounds = choices[0].bounds;
  await cli(['ui', 'click', String(Math.round((bounds[0] + bounds[2]) / 2)), String(Math.round((bounds[1] + bounds[3]) / 2))]);
}
async function sourceHash(root) {
  const hash = createHash('sha256');
  const visit = async relative => {
    const file = path.join(root, relative), stat = await fs.lstat(file);
    assert.ok(!stat.isSymbolicLink(), `符号链接不属于测试源码：${relative}`);
    if (stat.isDirectory()) {
      for (const name of (await fs.readdir(file)).sort()) {
        // Finder metadata is not a build input and is not copied into the signed project.
        if (name !== '.DS_Store' && !name.startsWith('._')) await visit(path.join(relative, name));
      }
    }
    else { hash.update(relative); hash.update('\0'); hash.update(await fs.readFile(file)); }
  };
  for (const relative of binaryConsumer ? ['entry/src'] : ['debugkit/Index.ets', 'debugkit/src', 'entry/src']) await visit(relative);
  return hash.digest('hex');
}
async function network() {
  await navigate('environment');
  await reveal('本机服务', { direction: 'up' }); await tap('本机服务');
  await expectText(/apiBaseUrl = http:\/\/127.0.0.1:18765/, 'F2: 环境切换更新有效地址');
  await close();
  for (const [scenario, expected] of [['network', 'network · 200'], ['success', 'mock · 200'],
    ['empty', 'mock · 200'], ['error', 'mock · 503'], ['timeout', 'NETWORK_TIMEOUT']]) {
    await reveal(scenario, { panel: false }); await tap(scenario);
    await reveal('demo-status', { panel: false, direction: 'up' });
    await expectText(expected, `F3: ${scenario} 请求实际状态`);
  }
  await navigate('network');
  await reveal('导出 HAR', { direction: 'up' }); await tap('导出 HAR');
  await expectText('文件已生成，可另存到选定位置', 'F3: HAR 导出完成');
  const harPath = path.join(output, 'network.har');
  await run(hdc, ['file', 'recv', '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/last-network.har', harPath]);
  const entries = JSON.parse(await fs.readFile(harPath, 'utf8')).log.entries;
  for (const source of ['network', 'mock']) assert.ok(entries.some(entry => entry._source === source));
  assert.ok(entries.some(entry => entry._originalError === 'NETWORK_TIMEOUT'));
  assert.ok(entries.some(entry => entry.response.content.text === '[]'));
  for (const entry of entries) {
    for (const header of [...entry.request.headers, ...entry.response.headers]) {
      assert.equal(typeof header.name, 'string', 'HAR 1.2 header 必须使用 name/value');
      assert.equal(typeof header.value, 'string');
    }
  }
  result.cases.push('F3: 设备 HAR 文件结构及请求来源');
  await screenshot('network-export');
}

async function storage() {
  await navigate('data'); await reveal('resources', { direction: 'up' }); await tap('resources');
  await tap('preferences'); await reveal('查看'); await tap('查看');
  await expectText('greeting · string', 'F4: 原生 Preferences 可读取');
  await reveal('记录 Key'); await textInput('记录 Key', 'visitCount');
  await reveal('新值（保持原类型）'); await textInput('新值（保持原类型）', '42');
  await reveal('修改'); await tap('修改');
  await expectText('确认存储操作', 'F10: 修改前必须确认');
  await tap('取消');
  assert.ok(!(await layout()).some(node => node.text === '操作完成'));
  await tap('修改'); await tap('确认');
  await expectText('操作完成；脱敏备份可另存，不含已移除的敏感值', 'F10: 备份完成后受控修改');
  await reveal('查询 / 刷新', { direction: 'up' }); await tap('查询 / 刷新');
  await expectText('42', 'F4: Preferences 修改后平台读回');
  await screenshot('preferences-mutated');
  await tap('返回资源'); await tap('database'); await reveal('查看'); await tap('查看');
  await expectText(/"name":"title".*"type":"TEXT"/, 'F4: 原生数据库 schema');
  await expectText(/本地记录/, 'F4: 原生数据库内容');
  await tap('返回资源'); await tap('appstorage-v2'); await reveal('查看'); await tap('查看');
  await reveal('记录 Key'); await textInput('记录 Key', 'counter');
  await reveal('新值（保持原类型）'); await textInput('新值（保持原类型）', '7');
  await reveal('修改'); await tap('修改'); await tap('确认');
  await close(); await reveal('demo-counter', { panel: false, direction: 'up' });
  const counter = (await layout()).find(node => node.id === 'demo-counter');
  assert.equal(counter?.text, '7', 'AppStorageV2修改必须到达真实业务UI');
  result.cases.push('F4: V2 映射修改驱动真实业务计数');
  await screenshot('mapped-state');
  await open(); await back(); await reveal('states', { direction: 'up' }); await tap('states');
  await expectText('7', 'F4: 状态检查与业务UI一致');
}
async function fallback() {
  await navigate('network'); await reveal('demo.items:success'); await tap('demo.items:success');
  await navigate('environment');
  const flag = node => node.text?.startsWith('mock.fallback =');
  await reveal(flag, { direction: 'up' });
  const current = (await layout()).find(flag);
  assert.ok(current, '必须观察到当前回退值，不能把未显示当作false');
  const enabled = current.text.startsWith('mock.fallback = true');
  if (!enabled) { await reveal('网络失败回退Mock'); await toggle('网络失败回退Mock'); }
  await reveal(flag, { direction: 'up' }); await expectText(/^mock.fallback = true/, 'F3: 回退配置已实际启用');
  await reveal('断网验证', { direction: 'up' }); await tap('断网验证'); await close();
  await reveal('network', { panel: false }); await tap('network');
  await reveal('demo-status', { panel: false, direction: 'up' });
  await expectText('fallback · 200', 'F3: 真实连接失败回退到已选择Mock');
  await navigate('environment'); await reveal('网络失败回退Mock'); await toggle('网络失败回退Mock');
  await reveal(flag, { direction: 'up' }); await expectText(/^mock.fallback = false/, 'F3: 回退配置已实际关闭');
  await close(); await reveal('network', { panel: false }); await tap('network');
  await reveal('demo-status', { panel: false, direction: 'up' });
  await expectText('NETWORK_OFFLINE', 'F3: 回退关闭后保留真实连接错误');
  await navigate('environment'); await reveal('本机服务', { direction: 'up' }); await tap('本机服务');
  await navigate('network'); await reveal('导出 HAR', { direction: 'up' }); await tap('导出 HAR');
  const harPath = path.join(output, 'fallback.har');
  await run(hdc, ['file', 'recv', '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/last-network.har', harPath]);
  const entries = JSON.parse(await fs.readFile(harPath, 'utf8')).log.entries;
  assert.ok(entries.some(entry => entry._source === 'fallback' && entry._originalError === 'NETWORK_OFFLINE' &&
    entry.response.status === 200), '回退记录必须同时保留原始错误和Mock响应');
  result.cases.push('F3: 回退HAR保留原始网络错误');
}
async function plugins() {
  await navigate('plugins');
  await expectText('Demo 请求概览', 'F11: 宿主扩展显示');
  await tap('打开', 0);
  await expectText(/环境：local/, 'F11: 授权扩展读取配置');
  await expectText(/已采集请求：/, 'F11: 授权扩展读取网络记录');
  await tap('关闭模块');
  await reveal('异常隔离演示');
  if ((await layout()).some(node => node.text?.startsWith('demo.failure · failed'))) {
    await reveal('重试初始化'); await tap('重试初始化');
    await expectText(/demo.failure · ready/, 'F11: 失败扩展显式重试初始化');
  }
  const opens = (await layout()).filter(node => node.type === 'Button' && node.text === '打开');
  await tap('打开', opens.length - 1);
  await expectText(/DEMO_EXPECTED_PLUGIN_FAILURE/, 'F11: 故障扩展显示真实错误');
  await expectText(/demo.failure · failed/, 'F11: 故障扩展进入失败状态');
  await screenshot('plugin-failure');
  await back();
  await expectText(/DEMO_EXPECTED_PLUGIN_FAILURE/, 'F11: 关闭失败扩展保留原始错误');
  await navigate('overview');
  await expectText('本次调试会话', 'F11: 故障后主面板仍可用');
}
async function diagnostics() {
  await open(); await close();
  await reveal('demo-count-button', { panel: false, direction: 'up' }); await tap('demo-count-button');
  const count = (await layout()).find(node => node.id === 'demo-counter')?.text;
  await navigate('performance');
  await reveal('性能与内存', { direction: 'up' }); await screenshot('performance-chart');
  await reveal('记录 Heap 概要'); await tap('记录 Heap 概要');
  await reveal('快照详情'); await expectText(/summary-json/, 'F6: 原生VM Heap概要');
  await navigate('timeline');
  await reveal('导出问题包', { direction: 'up' }); await tap('导出问题包');
  await expectText('问题包已生成，可另存到选定位置', 'F8: 原生问题包导出');
  const zip = path.join(output, 'last-issue.zip');
  await run(hdc, ['file', 'recv', '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/last-issue.zip', zip]);
  const json = async name => JSON.parse(await run('/usr/bin/unzip', ['-p', zip, name]));
  const session = await json('session.json');
  assert.ok(session.events.some(event => event.kind === 'mark' && event.text === `点击计数=${count}`));
  assert.ok(session.flushedAt > session.identity.startedAt);
  const samples = await json('performance.json');
  assert.ok(samples.length > 0 && samples.some(sample => sample.pssBytes > 0 && sample.heapBytes > 0));
  const snapshots = await json('snapshots.json');
  assert.ok(snapshots.some(snapshot => snapshot.format === 'summary-json' && !snapshot.raw));
  const info = await json('device.json');
  assert.ok(info.fields.length > 5);
  const entries = (await run('/usr/bin/unzip', ['-Z1', zip])).trim().split('\n');
  assert.ok(!entries.some(name => name.endsWith('.heapsnapshot')), '普通问题包不得附原始Heap');
  result.cases.push('F6/F8/F9: 独立ZIP读取实际指标、标记、会话及设备信息');
  await screenshot('issue-export');
}
async function storageRead() {
  await navigate('data'); await reveal('resources', { direction: 'up' }); await tap('resources');
  for (const [kind, expected] of [['preferences', 'greeting · string'],
    ['database', /"name":"title".*"type":"TEXT"/], ['appstorage-v2', 'counter · number'], ['cache', /sample.txt/]]) {
    await reveal(kind, { direction: 'up' }); await tap(kind); await reveal('查看'); await tap('查看');
    await expectText(expected, `F4: ${kind} 原生资源读取`);
    await tap('返回资源');
  }
  await tap('states'); await expectText(/点击计数.*V2/, 'F4: V2 状态登记');
  await tap('components'); await tap('读取组件树');
  await expectText(/Navigation #/, 'F4: 原生挂树节点');
  await screenshot('component-tree');
}
async function storageClear() {
  await navigate('storage'); await reveal('cache', { direction: 'up' }); await tap('cache');
  await reveal('查看'); await tap('查看'); await expectText(/sample.txt/, 'F10: 注册缓存文件可读取');
  await reveal('清空资源'); await tap('清空资源'); await expectText('确认存储操作', 'F10: 清理确认');
  await tap('取消'); await reveal('查询 / 刷新', { direction: 'up' }); await tap('查询 / 刷新');
  await expectText(/sample.txt/, 'F10: 取消清理保留缓存');
  await reveal('清空资源'); await tap('清空资源'); await tap('确认');
  await expectText('操作完成；脱敏备份可另存，不含已移除的敏感值', 'F10: 缓存清理完成');
  await reveal('查询 / 刷新', { direction: 'up' }); await tap('查询 / 刷新');
  await expectText('没有匹配记录', 'F10: 实际缓存已清空');
  const backup = path.join(output, 'cache-backup.txt');
  await run(hdc, ['file', 'recv', '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/last-backup.txt', backup]);
  const text = await fs.readFile(backup, 'utf8');
  assert.match(text, /sample.txt/); assert.match(text, /Demo cache/);
  result.cases.push('F10: 清理前备份实际落盘且包含原数据');
  await screenshot('cache-cleared');
}
async function replay() {
  await navigate('environment'); await reveal('本机服务', { direction: 'up' }); await tap('本机服务');
  await close(); await reveal('network', { panel: false }); await tap('network');
  await navigate('network');
  const request = node => node.type === 'Button' &&
    (node.children ?? []).some(child => contains(child, item => /^GET · 200 ·/.test(item.text ?? '')));
  await reveal(request); await tap(request, 0);
  await expectText('请求详情', 'F3: 请求记录可打开详情');
  await reveal('编辑并重放'); await tap('编辑并重放');
  await reveal('确认并发送'); await tap('确认并发送');
  await expectText('发送请求', 'F3: 重放前显式确认');
  await tap('取消'); await tap('确认并发送'); await tap('确认');
  await reveal('请求详情', { direction: 'up' }); await expectText('请求详情', 'F3: 重放后显示新记录');
  await tap('返回列表'); await reveal('导出 HAR', { direction: 'up' }); await tap('导出 HAR');
  const file = path.join(output, 'replay.har');
  await run(hdc, ['file', 'recv', '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/last-network.har', file]);
  const entries = JSON.parse(await fs.readFile(file, 'utf8')).log.entries;
  const repeated = entries.at(-1);
  assert.equal(repeated.response.status, 200); assert.ok(repeated._parentId);
  assert.ok(entries.some(entry => entry._id === repeated._parentId));
  assert.equal(entries.filter(entry => entry._parentId === repeated._parentId).length, 1,
    '取消确认不得产生额外重放请求');
  assert.equal(repeated._source, 'network');
  result.cases.push('F3: 设备重放记录关联原请求且真实HTTP成功');
}

async function web() {
  await close();
  if ((await layout()).some(node => node.type === 'Web')) await back();
  await reveal('WebDemo', { panel: false }); await tap('WebDemo');
  await expectText('本机 Web 演示', 'F7: ArkWeb实际加载本地HTTP页面');
  await navigate('web');
  await expectText('本机演示页面', 'F7: 宿主Web实例已登记');
  await toggle('本机演示页面');
  await expectText('mounted', 'F7: 真实ArkWeb注入成功');
  await screenshot('web-mounted');
  await close();
  await expectText('vConsole', 'F7: 页面出现vConsole入口');
  await tap('请求本地数据');
  await expectText(/本机真实 HTTP 响应/, 'F7: 页面请求保持可用');
  if (suite === 'web-tabs') {
    await tap('vConsole');
    const contents = [];
    for (const name of ['Log', 'System', 'Network', 'Element']) {
      await tap(node => node.type === 'link' && node.text === name);
      await screenshot('vconsole-' + name.toLowerCase());
      const nodes = await layout();
      assert.ok(nodes.some(node => node.text === name));
      const body = nodes.map(node => node.text ?? '').join('\n');
      if (name === 'Log') assert.match(body, /demo web request/);
      if (name === 'Network') assert.match(body, /items/);
      contents.push(body);
    }
    assert.equal(new Set(contents).size, 4, '四个页签应展示不同的实际内容');
    assert.ok(!(await layout()).some(node => node.text === 'Storage'), '未授权Storage插件不应出现');
    await tap('Hide');
    result.cases.push('F7: vConsole四个页签实际可切换且不暴露Storage');
  }
  await navigate('logs'); await reveal('导出日志'); await tap('导出日志');
  const logFile = path.join(output, 'web-logs.txt');
  await run(hdc, ['file', 'recv', '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/last-logs.txt', logFile]);
  const text = await fs.readFile(logFile, 'utf8');
  assert.match(text, /web\/demo\.web/); assert.match(text, /demo-web/); assert.match(text, /demo web request/);
  result.cases.push('F7: 页面console经原生消息端口关联来源及Trace');
  await navigate('web'); await toggle('本机演示页面');
  await expectText('stopped', 'F7: 关闭后撤销注入');
  await close();
  assert.ok(!(await layout()).some(node => node.text === 'vConsole'), '关闭后vConsole不应残留');
  result.cases.push('F7: 页面vConsole实际移除');
  await back();
  await navigate('web');
  await expectText('尚未注册 ArkWeb。宿主需转发页面和 SPA 导航边界。', 'F7: 离开Web页注销实例');
}

async function heap() {
  await navigate('performance'); await reveal('采集原始 Heap'); await tap('采集原始 Heap');
  await expectText(/系统同步采集可能短暂阻塞应用/, 'F6: 原始Heap采集前确认');
  await tap('取消');
  await tap('采集原始 Heap'); await tap('确认');
  await reveal('快照详情');
  await expectText(/"format": "heapsnapshot"/, 'F6: 系统生成原始Heap快照');
  await screenshot('heap-captured');
  await navigate('timeline'); await reveal('附原始 Heap 导出'); await tap('附原始 Heap 导出');
  await expectText('导出原始 Heap', 'F6: 原始Heap导出独立确认');
  await tap('确认');
  await expectText('问题包已生成，可另存到选定位置', 'F6: 原始Heap归档完成');
  const zip = path.join(output, 'raw-heap-issue.zip');
  await run(hdc, ['file', 'recv', '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/last-issue.zip', zip]);
  const names = (await run('/usr/bin/unzip', ['-Z1', zip])).trim().split('\n');
  const name = names.find(name => name.endsWith('.heapsnapshot'));
  assert.ok(name, '确认后问题包必须含原始Heap');
  const raw = JSON.parse(await run('/usr/bin/unzip', ['-p', zip, name]));
  assert.ok(raw.snapshot && Array.isArray(raw.nodes) && Array.isArray(raw.edges) && Array.isArray(raw.strings));
  assert.ok(raw.snapshot.node_count > 0 && raw.snapshot.edge_count > 0);
  result.cases.push('F6: 原始Heap具有实际节点与边结构，非概要冒充');
  result.limitations.push('标准Heap结构已核对；DevEco Profiler界面导入需要另验');
}

async function picker() {
  await home(); await close(); await reveal('demo-count-button', { panel: false, direction: 'up' });
  await tap('demo-count-button');
  const count = (await layout()).find(node => node.id === 'demo-counter')?.text;
  assert.ok(count);
  await navigate('timeline'); await reveal('导入问题包', { direction: 'up' });
  if ((await layout()).some(node => node.text === '返回当前会话')) await tap('返回当前会话');
  await tap('导出问题包'); await expectText('问题包已生成，可另存到选定位置');
  const original = path.join(output, 'picker-source.zip');
  await run(hdc, ['file', 'recv',
    '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/last-issue.zip', original]);
  await tap('另存文件'); await tap('left_icon');
  await expectText('已取消保存', 'F8: 取消系统另存保留原问题包');
  await tap('另存文件'); await tap('Documents');
  await expectText('将文件保存至 "Documents"', 'F8: 系统Picker选择本机目录');
  const filename = (await layout()).find(node => node.type === 'TextInput' && node.text?.endsWith('.zip'))?.text;
  assert.ok(filename);
  await tap('dialog_confirm');
  await expectText('已保存到选定位置', 'F8: 系统Picker写出问题包');
  await reveal('导入问题包', { direction: 'up' }); await tap('导入问题包');
  if ((await layout()).some(node => node.text === '知道了')) await tap('知道了');
  await tap('浏览'); await tap('我的手机'); await tap('Documents'); await tap(filename);
  await expectText('已校验：只读回放', 'F8: 系统Picker读回且校验问题包');
  await expectText('只读回放');
  assert.ok(!(await layout()).some(node => node.text === '记录标记' || node.text === '导出问题包'));
  result.cases.push('F8: 只读回放不展示当前会话写入操作');
  await tap('mark'); await reveal(`点击计数=${count}`);
  await expectText(`点击计数=${count}`, 'F8: 只读回放包含本次导出的实际标记');
  await screenshot('picker-replay');
  await reveal('导入问题包', { direction: 'up' });
  await tap('导入问题包');
  for (let attempt = 0; attempt < 4 && (await layout()).some(node => node.type === 'SheetPage'); attempt++) await back();
  assert.ok(!(await layout()).some(node => node.type === 'SheetPage'), '取消后系统选择器必须关闭');
  await expectText('只读回放', 'F8: 取消导入保留已打开回放');
  await tap('返回当前会话'); await expectText('当前轨迹', 'F8: 可返回当前采集会话');
  result.savedName = filename;
  result.limitations.push('公开文档目录不对HDC开放；系统Picker读回后由产品执行CRC/SHA校验，并在UI核对本次标记');
}

async function lifecycle() {
  await home(); await close(); await reveal('DetailDemo', { panel: false }); await tap('DetailDemo');
  await expectText('观察组件与返回行为', 'F1: 详情业务页可达');
  await open(); await back();
  assert.ok(!(await layout()).some(node => node.id === 'ohmate.close'), '返回应先关闭面板');
  await expectText('观察组件与返回行为', 'F1: 关闭面板保留业务页');
  await back(); await reveal('PrivateDemo', { panel: false }); await tap('PrivateDemo');
  await expectText('此页隐藏调试入口', 'F1: 隐藏名单页面可达');
  assert.ok(!(await layout()).some(node => node.id === 'ohmate.entry'), '私密页面不得展示入口');
  result.cases.push('F1: 隐藏页面实际撤下入口');
  await back();
  assert.ok((await layout()).some(node => node.id === 'ohmate.entry'), '返回普通页必须恢复入口');
  result.cases.push('F1: 返回普通页面恢复入口');
  await reveal('停用采集', { panel: false, direction: 'up' }); await tap('停用采集');
  await expectText('启用调试', 'F1/F12: 总开关停用');
  assert.ok(!(await layout()).some(node => node.id === 'ohmate.entry'), '停用不得残留入口');
  await reveal('触发测试崩溃', { panel: false }); await tap('触发测试崩溃');
  assert.ok(!(await layout()).some(node => node.text === '触发测试崩溃？'),
    '停采保留测试控件但不得触发崩溃确认');
  result.cases.push('F1: 首次启用后停采保留测试控件且崩溃入口受总开关约束');
  await reveal('启用调试', { panel: false, direction: 'up' });
  await tap('启用调试');
  // Reopening preserves the previous scroll position; the lifecycle label is at the top.
  await home(); await reveal(node => /running/.test(node.text ?? ''), { direction: 'up' });
  await expectText(/running/, 'F1/F12: 重新启用恢复运行');
  await close();
  await record('restart.log', await cli(['run', '--module', 'entry', '--product', 'default',
    '--build-mode', 'debug', '--skip-build']));
  await expectText('停用采集', 'F1/F12: 进程重启恢复启用设置');
  assert.ok((await layout()).some(node => node.id === 'ohmate.entry'));
  await screenshot('lifecycle-restored');
}

async function crash() {
  await home(); await close(); await reveal('触发测试崩溃', { panel: false }); await tap('触发测试崩溃');
  await expectText('触发测试崩溃？', 'F8: 真实崩溃前明确确认');
  await tap('取消');
  assert.ok((await layout()).some(node => node.id === 'demo-root'));
  result.cases.push('F8: 取消不终止Demo');
  await tap('触发测试崩溃'); await tap('触发并退出');
  const directory = '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/';
  const before = path.join(output, 'before-crash.json');
  await run(hdc, ['file', 'recv', directory + 'current.json', before]);
  const prior = JSON.parse(await fs.readFile(before, 'utf8'));
  assert.ok(prior.events.some(event => event.kind === 'mark' && event.text === '即将触发 OHMATE_DEMO_EXPECTED_JS_CRASH'));
  assert.ok(!(await layout()).some(node => node.id === 'demo-root'), '预期未捕获异常应由系统终止Demo');
  result.cases.push('F8: 标记已落盘且未捕获异常实际终止进程');
  await record('restart.log', await cli(['run', '--module', 'entry', '--product', 'default',
    '--build-mode', 'debug', '--skip-build']));
  await navigate('timeline');
  await reveal('系统 Crash');
  await reveal(node => node.id?.startsWith('ohmate.crash.'));
  const file = path.join(output, 'crashes.json');
  await run(hdc, ['file', 'recv', directory + 'crashes.json', file]);
  const cases = JSON.parse(await fs.readFile(file, 'utf8'));
  const fault = cases.find(item => item.session === prior.identity.session);
  assert.ok(fault, '真实事件必须关联已崩溃会话');
  assert.equal(fault.type, 'JsError'); assert.equal(fault.build, prior.identity.build);
  assert.equal(fault.lastFlushedAt, prior.flushedAt);
  assert.match(fault.stack, /OHMATE_DEMO_EXPECTED_JS_CRASH/);
  result.cases.push('F8: 重启后收到真实系统Crash');
  result.cases.push('F8: 系统事件按session/build/time关联上一会话');
  await reveal(node => node.id === 'ohmate.crash.' + fault.id && flatten([node]).some(child =>
    child.clickable && child.text === '查看堆栈' && child.bounds[3] - child.bounds[1] >= 100));
  const row = (await layout()).find(node => node.id === 'ohmate.crash.' + fault.id);
  const detail = flatten([row]).find(node => node.clickable && node.text === '查看堆栈');
  assert.ok(detail);
  await cli(['ui', 'click', String(Math.round((detail.bounds[0] + detail.bounds[2]) / 2)),
    String(Math.round((detail.bounds[1] + detail.bounds[3]) / 2))]);
  await expectText('Crash 详情', 'F8: 长堆栈通过独立详情展开');
  await expectText(/OHMATE_DEMO_EXPECTED_JS_CRASH/);
  await tap('导出关联会话');
  await expectText('问题包已生成，可另存到选定位置');
  const zip = path.join(output, 'crash-issue.zip');
  await run(hdc, ['file', 'recv', directory + 'last-issue.zip', zip]);
  const archived = JSON.parse(await run('/usr/bin/unzip', ['-p', zip, 'session.json']));
  assert.equal(archived.identity.session, prior.identity.session);
  assert.ok(archived.events.some(event => event.text === '即将触发 OHMATE_DEMO_EXPECTED_JS_CRASH'));
  const names = (await run('/usr/bin/unzip', ['-Z1', zip])).trim().split('\n');
  assert.ok(!names.includes('performance.json') && !names.includes('network.har'), '历史Crash不得混入当前会话采集');
  result.cases.push('F8: 关联导出包含崩溃前轨迹且不混当前会话');
  await screenshot('crash-associated');
}

async function nativeCrash() {
  const bundle = 'io.ohmate.debug.demo';
  const directory = `/data/app/el2/100/base/${bundle}/haps/entry/files/ohmate_entry/`;
  await home(); await close();
  await reveal('demo-count-button', { panel: false, direction: 'up' }); await tap('demo-count-button');
  const count = (await layout()).find(node => node.id === 'demo-counter')?.text;
  await reveal('触发 Native Crash', { panel: false }); await tap('触发 Native Crash');
  await expectText('触发 Native Crash？'); await tap('取消');
  assert.ok((await layout()).some(node => node.id === 'demo-root'), '取消后Demo必须继续运行');
  result.cases.push('F8: 取消Native Crash确认后应用继续运行');
  await tap('触发 Native Crash'); await tap('触发并退出');
  let nodes = await layout();
  for (let i = 0; i < 6 && nodes.some(node => node.id === 'demo-root'); i++) nodes = await layout();
  assert.ok(!nodes.some(node => node.id === 'demo-root'), '系统未终止测试进程');
  const before = path.join(output, 'before-native-crash.json');
  await run(hdc, ['file', 'recv', directory + 'current.json', before]);
  const prior = JSON.parse(await fs.readFile(before, 'utf8'));
  assert.ok(prior.events.some(event => event.kind === 'mark' && event.text === `点击计数=${count}`));
  assert.ok(prior.events.some(event => event.text === '即将触发 OHMATE_DEMO_EXPECTED_NATIVE_CRASH'));
  result.cases.push('F8: 受控SIGABRT实际终止Demo且前置业务标记落盘');
  await record('native-restart.log', await cli(['run', '--module', 'entry', '--product', 'default',
    '--build-mode', 'debug', '--skip-build']));
  await navigate('timeline'); await reveal('系统 Crash');
  const file = path.join(output, 'native-crashes.json');
  let fault;
  for (let i = 0; i < 8 && !fault; i++) {
    await layout();
    await run(hdc, ['file', 'recv', directory + 'crashes.json', file]);
    fault = JSON.parse(await fs.readFile(file, 'utf8')).find(item => item.session === prior.identity.session);
  }
  assert.ok(fault, '重启后未收到同会话系统事件');
  assert.equal(fault.type, 'NativeCrash');
  assert.equal(fault.build, prior.identity.build);
  assert.equal(fault.lastFlushedAt, prior.flushedAt);
  assert.match(fault.stack, /SIGABRT/);
  assert.ok(!fault.missing.includes('结构化堆栈缺失'), '原生frames已存在时不应误报缺失');
  assert.match(fault.stack, /DemoSession\.ets/);
  result.cases.push('F8: 系统NativeCrash包含真实SIGABRT且关联session/build/落盘时间');
  await reveal(node => node.id === 'ohmate.crash.' + fault.id && flatten([node]).some(child =>
    child.clickable && child.text === '查看堆栈' && child.bounds[3] - child.bounds[1] >= 100));
  const row = (await layout()).find(node => node.id === 'ohmate.crash.' + fault.id);
  const detail = flatten([row]).find(node => node.clickable && node.text === '查看堆栈');
  assert.ok(detail);
  const [x1, y1, x2, y2] = detail.bounds;
  await cli(['ui', 'click', String(Math.round((x1 + x2) / 2)), String(Math.round((y1 + y2) / 2))]);
  await expectText('Crash 详情');
  await tap('导出关联会话');
  await expectText('问题包已生成，可另存到选定位置');
  const zip = path.join(output, 'native-crash-issue.zip');
  await run(hdc, ['file', 'recv', directory + 'last-issue.zip', zip]);
  const archived = JSON.parse(await run('/usr/bin/unzip', ['-p', zip, 'session.json']));
  assert.equal(archived.identity.session, prior.identity.session);
  const faults = JSON.parse(await run('/usr/bin/unzip', ['-p', zip, 'crashes.json']));
  assert.equal(faults.length, 1); assert.equal(faults[0].id, fault.id);
  result.cases.push('F8: NativeCrash真实问题包只关联所选上一会话');
  result.limitations.push('SIGABRT由Demo内显式确认的process.abort触发；用于验证系统采集链路，不代表业务缺陷或独立故障评测');
  await screenshot('native-crash-associated');
}

async function presentation() {
  await navigate('environment'); await reveal('本机服务', { direction: 'up' }); await tap('本机服务');
  await close(); await reveal('network', { panel: false }); await tap('network');
  await reveal(node => /本机真实 HTTP 响应/.test(node.text ?? ''), { panel: false });
  await expectText(/本机真实 HTTP 响应/, 'F2: 环境切换前Demo存在实际请求缓存');
  await navigate('environment'); await reveal('light'); await tap('light');
  await screenshot('presentation-light');
  await tap('dark'); await screenshot('presentation-dark');
  const colors = await run('python3', ['-c',
    'from PIL import Image\nimport sys,json\nvalues={}\nfor mode in ["light","dark"]:\n i=Image.open(sys.argv[1]+"/presentation-"+mode+".png").convert("RGB")\n values[mode]=i.getpixel((round(i.width*.5),round(i.height*.065)))\nassert sum(values["light"])/3>180, values\nassert sum(values["dark"])/3<100, values\nprint(json.dumps(values))',
    output]);
  await record('theme-background.json', colors);
  result.cases.push('F2: 浮层标题背景实际随深浅色更新');
  await reveal('en'); await tap('en'); await close(); await reveal('See every step', { panel: false, direction: 'up' });
  await expectText('See every step', 'F2: 语言切换即时更新业务V2文案');
  await reveal('No cached result', { panel: false });
  await expectText('No cached result', 'F2: 配置事务重置业务缓存');
  await record('restart.log', await cli(['run', '--module', 'entry', '--product', 'default',
    '--build-mode', 'debug', '--skip-build']));
  await expectText('See every step', 'F2: 重启恢复语言设置');
  await navigate('environment'); await reveal('zh-CN'); await tap('zh-CN'); await tap('light'); await close();
  await reveal('可观察的每一步', { panel: false, direction: 'up' });
  await expectText('可观察的每一步', 'F2: 切回中文恢复业务文案');
  await screenshot('presentation-restored');
}

async function entryInteraction() {
  await home(); await close();
  const nodes = await layout(), entry = nodes.find(node => node.id === 'ohmate.entry');
  const root = nodes.find(node => node.id === 'ohmate.overlay');
  assert.ok(entry && root);
  const center = node => [Math.round((node.bounds[0] + node.bounds[2]) / 2),
    Math.round((node.bounds[1] + node.bounds[3]) / 2)];
  const start = center(entry);
  await cli(['ui', 'swipe', ...start.map(String), String(root.bounds[0] + 120),
    String(Math.min(root.bounds[3] - 180, start[1] + 360)), '--speed', '800']);
  const moved = (await layout()).find(node => node.id === 'ohmate.entry');
  assert.ok(moved && moved.bounds[0] < root.bounds[0] + 80, '拖动后应吸附左侧边缘');
  assert.ok(moved.bounds[1] >= root.bounds[1] && moved.bounds[3] <= root.bounds[3]);
  result.cases.push('F1: 入口实际拖动吸附且保持在安全区');
  await cli(['ui', 'longclick', ...center(moved).map(String)]);
  await expectText('·', 'F1: 长按收起入口');
  await tap('ohmate.entry'); await expectText('O', 'F1: 点击展开入口');
  assert.ok(!(await layout()).some(node => node.id === 'ohmate.close'));
  await tap('ohmate.entry'); await expectText('调试中心', 'F1: 再次点击打开面板');
  const pid = (await run(hdc, ['shell', 'pidof', 'io.ohmate.debug.demo'])).trim();
  await run(hdc, ['shell', 'uitest', 'uiInput', 'keyEvent', 'Home']);
  assert.ok(!(await layout()).some(node => node.id === 'ohmate.entry' || node.id === 'ohmate.close'));
  result.cases.push('F1/F11: 进入后台不残留浮层');
  await run(hdc, ['shell', 'aa', 'start', '-a', 'EntryAbility', '-b', 'io.ohmate.debug.demo']);
  assert.equal((await run(hdc, ['shell', 'pidof', 'io.ohmate.debug.demo'])).trim(), pid, '验证须恢复同一进程');
  const restored = await layout();
  assert.ok(restored.some(node => node.id === 'ohmate.entry'));
  assert.ok(!restored.some(node => node.id === 'ohmate.close'), '后台关闭面板，前台只恢复入口');
  result.cases.push('F1/F11: 同进程返回前台恢复入口，面板保持关闭');
  await open(); await navigate('plugins'); await reveal('Demo 请求概览', { direction: 'up' });
  await tap('打开', 0); await expectText(/已采集请求：/, 'F11: 后台恢复后扩展使用新上下文');
  await screenshot('entry-resumed');
}

async function storageDelete() {
  await home(); await close(); await reveal('demo-count-button', { panel: false, direction: 'up' });
  await tap('demo-count-button');
  await navigate('storage');
  for (const [kind, key] of [['appstorage-v2', 'counter'], ['database', '1'], ['preferences', 'greeting']]) {
    await reveal(kind, { direction: 'up' }); await tap(kind); await reveal('查看'); await tap('查看');
    await reveal(node => node.type === 'Text' && node.text?.startsWith(key + ' · '), { direction: 'up' });
    await reveal('选择此记录'); await tap('选择此记录', 0);
    await reveal('删除记录'); await tap('删除记录'); await tap('取消');
    await tap('删除记录'); await tap('确认');
    await expectText('操作完成；脱敏备份可另存，不含已移除的敏感值', `F10: ${kind} 单条删除及备份`);
    const file = path.join(output, kind + '-backup.txt');
    await run(hdc, ['file', 'recv',
      '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/last-backup.txt', file]);
    assert.ok((await fs.readFile(file, 'utf8')).includes(key));
    await reveal('查询 / 刷新', { direction: 'up' }); await tap('查询 / 刷新');
    if (kind === 'appstorage-v2') await expectText('0', 'F4: V2映射删除重置共享计数');
    else if (kind === 'database') await expectText('没有匹配记录', 'F4: 数据库单条删除读回');
    else {
      assert.ok(!(await layout()).some(node => node.text === 'greeting · string'));
      await expectText('visitCount · number', 'F4: 删除单个Preferences键保留其它值');
    }
    if (kind === 'preferences') {
      await reveal('删除文件'); await tap('删除文件'); await tap('确认');
      await expectText('操作完成；脱敏备份可另存，不含已移除的敏感值', 'F10: 删除已授权Preferences文件');
    } else {
      await reveal('返回资源', { direction: 'up' }); await tap('返回资源');
    }
  }
  await close(); await reveal('demo-counter', { panel: false, direction: 'up' });
  await expectText('0', 'F4: 业务UI显示V2资源删除后的同一值');
  await record('restart.log', await cli(['run', '--module', 'entry', '--product', 'default',
    '--build-mode', 'debug', '--skip-build']));
  await navigate('storage'); await reveal('preferences', { direction: 'up' }); await tap('preferences');
  await reveal('查看'); await tap('查看'); await expectText('greeting · string', 'F10: Demo重启可重新创建测试资源');
  await screenshot('storage-recreated');
}

async function logs() {
  await home(); await close(); await reveal('demo-count-button', { panel: false, direction: 'up' });
  const count = Number((await layout()).find(node => node.id === 'demo-counter')?.text);
  assert.ok(Number.isSafeInteger(count));
  await tap('demo-count-button');
  await navigate('logs'); await reveal(`Demo counter: ${count + 1}`);
  await expectText(`Demo counter: ${count + 1}`, 'F5: 真实console日志到达面板');
  await reveal('暂停阅读', { direction: 'up' }); await tap('暂停阅读');
  await expectText(/视图暂停，仍在采集/, 'F5: 暂停只冻结阅读');
  await close(); await reveal('demo-count-button', { panel: false, direction: 'up' }); await tap('demo-count-button');
  await open();
  assert.ok(!(await layout()).some(node => node.text === `Demo counter: ${count + 2}`), '暂停期间视图不应更新');
  await reveal('导出日志', { direction: 'up' }); await tap('导出日志');
  await expectText('文件已生成，可另存到选定位置');
  const file = path.join(output, 'paused-logs.txt');
  await run(hdc, ['file', 'recv',
    '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/last-logs.txt', file]);
  assert.match(await fs.readFile(file, 'utf8'), new RegExp(`Demo counter: ${count + 2}`));
  result.cases.push('F5: 暂停期间新日志仍被采集并实际导出');
  await tap('恢复实时'); await reveal(`Demo counter: ${count + 2}`);
  await expectText(`Demo counter: ${count + 2}`, 'F5: 恢复实时显示暂停期间的新日志');
  await reveal('error', { direction: 'up' }); await tap('error', 0);
  await reveal('没有匹配的日志');
  await expectText('没有匹配的日志', 'F5: 级别过滤显示真实空结果');
  await reveal('info', { direction: 'up' }); await tap('info', 0);
  await reveal('清空日志'); await tap('清空日志'); await tap('取消');
  await reveal(`Demo counter: ${count + 2}`);
  await expectText(`Demo counter: ${count + 2}`, 'F5: 取消清空保留日志');
  await reveal('清空日志', { direction: 'up' }); await tap('清空日志'); await tap('确认');
  await reveal('没有匹配的日志');
  await expectText('没有匹配的日志', 'F5: 确认清空后显示空日志');
  await screenshot('logs-cleared');
}

async function infoTiming() {
  await home(); await close(); await reveal('DetailDemo', { panel: false }); await tap('DetailDemo');
  await expectText('观察组件与返回行为', 'F6: 业务详情页实际就绪');
  await back();
  // First activation must supply the snapshot without a manual refresh masking initialization defects.
  await navigate('overview'); await tap('导出信息');
  await expectText('文件已生成，可另存到选定位置');
  const infoFile = path.join(output, 'device-info.txt');
  await run(hdc, ['file', 'recv',
    '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/last-device.txt', infoFile]);
  const text = await fs.readFile(infoFile, 'utf8');
  assert.match(text, /包名: io\.ohmate\.debug\.demo \[BundleInfo\]/);
  // onDeviceTest legitimately installs debugkit_test alongside entry.
  const modules = text.match(/^HAP模块: (.+) \[BundleInfo\]$/m)?.[1].split(', ');
  assert.ok(modules?.includes('entry')); assert.match(text, /屏幕: \d+ × \d+ px/);
  assert.ok(!text.includes('设备与应用信息尚未采集'));
  assert.match(text, /未声明 GET_NETWORK_INFO 授权/);
  assert.ok(text.includes('环境变量 LANG:') || text.includes('LANG') && text.includes('未'));
  result.cases.push('F9: 首次启用自动取得设备信息，身份、屏幕及权限缺失保持来源');
  await close(); await open();
  await expectText('导出信息', 'F1/F9: 关闭再打开保留设备信息页与面板导航');
  const refreshedAfter = Date.now();
  await tap('刷新');
  await navigate('performance'); await reveal(node => /首屏构建帧 · \d+ms/.test(node.text ?? ''));
  await expectText(/首屏构建帧 · \d+ms/, 'F6: 真实首帧耗时与起止定义');
  await reveal(node => /详情页构建 · \d+ms/.test(node.text ?? ''));
  await expectText(/详情页构建 · \d+ms/, 'F6: 真实详情页构建耗时');
  await screenshot('page-timings');
  await navigate('timeline'); await reveal('导出问题包', { direction: 'up' }); await tap('导出问题包');
  await expectText('问题包已生成，可另存到选定位置');
  const zip = path.join(output, 'timings-issue.zip');
  await run(hdc, ['file', 'recv',
    '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/last-issue.zip', zip]);
  const timings = JSON.parse(await run('/usr/bin/unzip', ['-p', zip, 'timings.json']));
  const refreshed = JSON.parse(await run('/usr/bin/unzip', ['-p', zip, 'device.json']));
  assert.ok(refreshed.timestamp >= refreshedAfter && refreshed.fields.some(field =>
    field.label === '包名' && field.value === 'io.ohmate.debug.demo'));
  result.cases.push('F9: 显式刷新取得新时间戳并导出真实设备信息');
  for (const name of ['首屏构建帧', '详情页构建']) {
    const timing = timings.find(item => item.name === name);
    assert.ok(timing && Number.isFinite(timing.durationMs) && timing.durationMs >= 0 && timing.start && timing.end);
  }
  result.cases.push('F6/F8: 设备问题包保留真实耗时及测量边界');
}

async function components() {
  await home(); await close(); await reveal('demo-count-button', { panel: false, direction: 'up' }); await tap('demo-count-button');
  const count = (await layout()).find(node => node.id === 'demo-counter')?.text;
  await navigate('data'); await reveal('states', { direction: 'up' }); await tap('states');
  await expectText(count, 'F4: 真实V2状态变化同步到检查面板');
  await expectText(/更新 [1-9]\d* · 布局 \d+ · 绘制 \d+/, 'F4: 状态与布局绘制计数分开');
  await tap('components'); await tap('读取组件树');
  await reveal('高亮'); await tap('高亮', 0);
  const nodes = await layout();
  assert.ok(!nodes.some(node => node.id === 'ohmate.close'), '选择高亮应关闭面板');
  const root = nodes.find(node => node.id === 'demo-root');
  assert.ok(root);
  await screenshot('component-highlight');
  const pixels = JSON.parse(await run('python3', ['-c',
    'import json,sys;from PIL import Image;im=Image.open(sys.argv[1]).convert("RGB"); p=[(x,y) for x in range(0,8) for y in range(im.height) if max(abs(a-b) for a,b in zip(im.getpixel((x,y)),(56,122,245)))<6]; print(json.dumps({"top":min(y for x,y in p),"bottom":max(y for x,y in p)}))',
    path.join(output, 'component-highlight.png')]));
  await record('highlight-pixels.json', JSON.stringify({ root: root.bounds, actual: pixels }, null, 2));
  assert.ok(Math.abs(pixels.top - root.bounds[1]) <= 3,
    `高亮框应对齐实际业务根：${pixels.top} vs ${root.bounds[1]}`);
  result.cases.push('F4: 高亮实测像素对齐注册根节点');
  await open(); await reveal('结束观测', { direction: 'up' }); await tap('结束观测'); await close();
  await screenshot('component-highlight-cleared');
}

async function componentObservation() {
  await navigate('data'); await reveal('components', { direction: 'up' });
  await tap('components'); await tap('读取组件树');
  async function cardAction(label) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const nodes = await layout(), overlay = nodes.find(node => node.id === 'ohmate.overlay');
      const scope = flatten([overlay]);
      // Simplified Inspector layout flattens nonsemantic Columns. The containing Scroll
      // includes several records, so bind the action to the target description's row.
      const description = scope.find(node => node.text?.startsWith('demo-counter\n位置 '));
      const nextHeading = description && scope.filter(node => node.text?.startsWith('· ') &&
        node.bounds[1] > description.bounds[3]).sort((a, b) => a.bounds[1] - b.bounds[1])[0];
      const button = description && scope.filter(node => node.type === 'Button' && node.text === label &&
        node.bounds[1] >= description.bounds[3] && (!nextHeading || node.bounds[3] < nextHeading.bounds[1]))
        .sort((a, b) => a.bounds[1] - b.bounds[1])[0];
      if (button && button.bounds[3] - button.bounds[1] >= 100) {
        const [x1, y1, x2, y2] = button.bounds;
        await cli(['ui', 'click', String(Math.round((x1 + x2) / 2)), String(Math.round((y1 + y2) / 2))]);
        return;
      }
      await scroll('down');
    }
    throw Error(`真实计数组件操作不可达：${label}`);
  }
  async function counts() {
    await reveal('states', { direction: 'up' }); await tap('states');
    const nodes = await layout();
    const text = nodes.find(node => node.text?.includes('组件 demo-counter\n'))?.text;
    const match = text?.match(/更新 (\d+) · 布局 (\d+) · 绘制 (\d+)/);
    assert.ok(match, '状态计数不可读');
    return { updates: Number(match[1]), layouts: Number(match[2]), draws: Number(match[3]) };
  }
  await cardAction('观测刷新');
  await close(); await reveal('demo-count-button', { panel: false, direction: 'up' });
  await tap('demo-count-button');
  await open();
  const observed = await counts();
  await record('observer-counts.json', JSON.stringify(observed));
  assert.ok(observed.layouts > 0 && observed.draws > 0,
    `设备真实订阅应收到layout/draw回调：${JSON.stringify(observed)}`);
  result.cases.push('F4: 真实计数Text更新触发布局与绘制订阅');
  await tap('components'); await tap('读取组件树'); await cardAction('停止');
  const stopped = await counts();
  await close(); await tap('demo-count-button'); await open();
  const after = await counts();
  assert.ok(after.updates > stopped.updates, '业务状态仍应继续更新');
  assert.equal(after.layouts, stopped.layouts, '取消订阅后布局计数仍增长');
  assert.equal(after.draws, stopped.draws, '取消订阅后绘制计数仍增长');
  await record('observer-stopped.json', JSON.stringify({ stopped, after }, null, 2));
  result.cases.push('F4: 停止观测后回调解除且业务状态仍更新');
  await screenshot('component-observer-stopped');
  await tap('components'); await tap('结束观测'); await close();
}

async function tableReset() {
  await navigate('storage'); await reveal('database', { direction: 'up' }); await tap('database');
  await reveal('查看'); await tap('查看'); await expectText('1 · row', 'F10: 清表前真实测试记录存在');
  await reveal('清空资源'); await tap('清空资源'); await tap('取消');
  await reveal('查询 / 刷新', { direction: 'up' }); await tap('查询 / 刷新');
  await expectText('1 · row', 'F10: 取消清表保留记录');
  await reveal('清空资源'); await tap('清空资源'); await tap('确认');
  await expectText('操作完成；脱敏备份可另存，不含已移除的敏感值');
  await reveal('查询 / 刷新', { direction: 'up' }); await tap('查询 / 刷新');
  await expectText('没有匹配记录', 'F10: 清表后真实数据库为空');
  const backup = path.join(output, 'table-backup.txt');
  await run(hdc, ['file', 'recv',
    '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/last-backup.txt', backup]);
  assert.match(await fs.readFile(backup, 'utf8'), /本地记录/);
  result.cases.push('F10: 整表清理前备份真实落盘');
  await navigate('environment'); await tap('断网验证');
  await expectText(/apiBaseUrl = http:\/\/127.0.0.1:18766/, 'F2: 重置前环境已切换');
  await navigate('storage'); await reveal('恢复默认'); await tap('恢复默认'); await tap('取消');
  assert.ok((await layout()).some(node => node.id === 'ohmate.close'));
  await tap('恢复默认'); await tap('确认');
  const nodes = await layout();
  assert.ok(!nodes.some(node => node.id === 'ohmate.entry' || node.id === 'ohmate.close'));
  await reveal('当前环境：local', { panel: false, direction: 'up' });
  await expectText('启用调试', 'F10: 重置后关闭入口与采集');
  await expectText('当前环境：local', 'F10: 宿主环境恢复默认');
  await screenshot('reset-defaults');
  await tap('启用调试');
  await navigate('storage'); await reveal('database', { direction: 'up' }); await tap('database');
  await reveal('查看'); await tap('查看');
  await expectText('没有匹配记录', 'F10: 调试态重置不会重新写入业务数据库');
}

async function displayAdaptation() {
  await home(); await close(); await reveal('字体 1×', { panel: false }); await tap('字体 1×');
  await open();
  const titleHeight = async () => {
    const overlay = (await layout()).find(node => node.id === 'ohmate.overlay');
    const title = flatten([overlay]).find(node => node.type === 'Text' && node.text === '调试中心');
    assert.ok(title); return title.bounds[3] - title.bounds[1];
  };
  const normal = await titleHeight();
  await close(); await reveal('字体 1.75×', { panel: false }); await tap('字体 1.75×');
  await open();
  const large = await titleHeight();
  await record('font-heights.json', JSON.stringify({ normal, large }, null, 2));
  assert.ok(large > normal * 1.4, `浮层字体未随配置放大：${normal} -> ${large}`);
  await screenshot('large-font');
  result.cases.push('F1/F2: 大字体配置更新到实际浮层文字');
  await navigate('environment'); await reveal('断网验证', { direction: 'up' }); await tap('断网验证');
  await expectText(/apiBaseUrl = http:\/\/127.0.0.1:18766/, 'F1: 大字体下操作仍可达');
  await tap('本机服务');
  await close(); await reveal('横屏', { panel: false }); await tap('横屏');
  let nodes = await layout();
  for (let attempt = 0; attempt < 4 && nodes[0].bounds[2] < nodes[0].bounds[3]; attempt++) nodes = await layout();
  assert.ok(nodes[0].bounds[2] > nodes[0].bounds[3], '实际窗口未横向，不能以API成功替代');
  await open();
  nodes = await layout();
  const overlay = nodes.find(node => node.id === 'ohmate.overlay');
  assert.ok(overlay);
  for (const id of ['ohmate.close', 'ohmate.fullscreen', 'ohmate.navigation']) {
    const node = nodes.find(item => item.id === id);
    assert.ok(node && node.bounds[0] >= overlay.bounds[0] && node.bounds[1] >= overlay.bounds[1] &&
      node.bounds[2] <= overlay.bounds[2] && node.bounds[3] <= overlay.bounds[3] &&
      node.bounds[3] - node.bounds[1] > 0, `横屏大字体控件越界：${id}`);
  }
  await screenshot('landscape-large-font');
  result.cases.push('F1: 横屏大字体下浮层与导航位于当前窗口内');
  // The overview opens at its heading; at large font the refresh row is below the viewport.
  await home(); await navigate('overview'); await reveal('刷新'); await tap('刷新');
  await reveal('本次调试会话', { direction: 'up' });
  await expectText('本次调试会话', 'F1: 横屏大字体模块导航可用');
  await close(); await reveal('恢复显示', { panel: false }); await tap('恢复显示');
  nodes = await layout();
  for (let attempt = 0; attempt < 4 && nodes[0].bounds[2] > nodes[0].bounds[3]; attempt++) nodes = await layout();
  assert.ok(nodes[0].bounds[2] < nodes[0].bounds[3], '未恢复原竖屏窗口');
  await open();
  assert.equal(await titleHeight(), normal, '字体恢复原值');
  await screenshot('display-restored');
  result.cases.push('F1/F2: 恢复原窗口方向与字体比例');
}

async function environmentRecovery() {
  await navigate('environment');
  await reveal('本机服务', { direction: 'up' }); await tap('本机服务');
  await close();
  await reveal('network', { panel: false }); await tap('network');
  await reveal('demo-status', { panel: false, direction: 'up' });
  await expectText('network · 200', 'F2: 本机环境实际HTTP成功');
  await reveal(node => node.text?.includes('本机真实 HTTP 响应'), { panel: false });
  await expectText(/本机真实 HTTP 响应/, 'F2: 业务组件读取当前环境并写入缓存');
  await navigate('environment');
  await reveal('断网验证', { direction: 'up' }); await tap('断网验证');
  await expectText(/apiBaseUrl = http:\/\/127.0.0.1:18766/, 'F2: 环境切换后有效配置一致');
  await close();
  await reveal('尚无缓存结果', { panel: false });
  await expectText('尚无缓存结果', 'F2: 环境事务清除旧业务缓存');
  await run(hdc, ['shell', 'aa', 'force-stop', 'io.ohmate.debug.demo']);
  await record('environment-restart.log', await cli(['run', '--module', 'entry', '--product', 'default',
    '--build-mode', 'debug', '--skip-build']));
  await expectText('当前环境：offline', 'F2: 进程重启从Preferences恢复环境');
  await navigate('environment');
  await reveal(node => node.text?.startsWith('mock.fallback ='), { direction: 'up' });
  if ((await layout()).some(node => node.text?.startsWith('mock.fallback = true'))) {
    await reveal('网络失败回退Mock'); await toggle('网络失败回退Mock');
  }
  await reveal(node => node.text?.startsWith('mock.fallback ='), { direction: 'up' });
  await expectText(/^mock.fallback = false/, 'F2: 故障验证使用真实网络而非回退');
  await close(); await reveal('network', { panel: false }); await tap('network');
  await reveal('demo-status', { panel: false, direction: 'up' });
  await expectText(/NETWORK_OFFLINE/, 'F2: 恢复后的业务请求使用18766故障地址');
  await screenshot('environment-restored');
  await navigate('environment'); await reveal('本机服务', { direction: 'up' }); await tap('本机服务');
  await close(); await reveal('停用采集', { panel: false, direction: 'up' }); await tap('停用采集');
  await expectText('启用调试', 'F2: 验证结束恢复本机环境与停采');
}

async function faultLab() {
  const directory = '/data/app/el2/100/base/io.ohmate.debug.demo/haps/entry/files/ohmate_entry/';
  const truth = {
    partition: 'development-device', frozenAt: new Date().toISOString(),
    cases: [['json', 'JS-JSON'], ['uri', 'JS-URI'], ['array-length', 'JS-ARRAY-LENGTH'],
      ['date', 'JS-TIME'], ['fraction', 'JS-FRACTION'], ['regex', 'JS-REGEX-REPEAT'],
      ['view', 'JS-VIEW-SIZE'], ['missing', 'JS-UNDEFINED-READ'], ['circular', 'JS-CIRCULAR-JSON']],
    limitation: '内部受控异常，非独立来源；保持事前真值，不据分析结果改写'
  };
  const truthBytes = JSON.stringify(truth, null, 2);
  await fs.writeFile(path.join(output, 'device-truth.json'), truthBytes, { flag: 'wx' });
  result.truthHash = createHash('sha256').update(truthBytes).digest('hex');
  const enterLab = async () => {
    await open(); await close();
    await reveal('FaultLab', { panel: false }); await tap('FaultLab');
    await expectText(/开发故障实验|Development fault lab/);
  };
  const show = async id => {
    for (let i = 0; i < 12; i++) {
      const nodes = await layout();
      if (nodes.some(node => node.id === id && node.bounds[3] - node.bounds[1] >= 80)) return;
      const area = nodes.find(node => node.id === 'lab-scroll');
      assert.ok(area, '实验页滚动区域缺失');
      const [l, t, r, b] = area.bounds;
      await cli(['ui', 'swipe', String(Math.round(l + (r - l) * .8)), String(Math.round(t + (b - t) * .8)),
        String(Math.round(l + (r - l) * .8)), String(Math.round(t + (b - t) * .3)), '--speed', '700']);
    }
    throw Error('实验按钮不可见：' + id);
  };
  await enterLab();
  for (const id of ['cpu', 'allocation', 'serialization', 'logging', 'state', 'retention']) {
    await show('lab-work-' + id); await tap('lab-work-' + id);
    let observed = false;
    for (let i = 0; i < 12 && !observed; i++) observed = (await layout()).some(node => node.text?.startsWith(id + ': '));
    assert.ok(observed, '性能实验未完成：' + id);
    result.cases.push('development: 有界性能工作完成 ' + id);
  }
  await show('lab-show-risks'); await tap('lab-show-risks');
  await screenshot('lab-risks');
  await show('lab-stop'); await tap('lab-stop');
  await show('lab-work-state'); await tap('lab-work-state'); await tap('lab-stop');
  const tick = (await layout()).find(node => node.id === 'lab-tick')?.text;
  await layout(); await layout();
  assert.equal((await layout()).find(node => node.id === 'lab-tick')?.text, tick, '停止后状态继续变化');
  result.cases.push('development: 停止取消状态定时工作');
  await show('lab-work-state'); await tap('lab-work-state'); await back();
  await reveal('停用采集', { panel: false, direction: 'up' }); await tap('停用采集');
  await reveal('FaultLab', { panel: false }); await tap('FaultLab');
  assert.ok((await layout()).filter(node => node.id?.startsWith('lab-work-')).every(node => !node.enabled));
  result.cases.push('development: 离页与停采后实验按钮禁用');
  await back(); await reveal('启用调试', { panel: false, direction: 'up' }); await tap('启用调试');
  await navigate('timeline'); await reveal('导出问题包', { direction: 'up' }); await tap('导出问题包');
  await expectText('问题包已生成，可另存到选定位置');
  const performanceZip = path.join(output, 'lab-performance.zip');
  await run(hdc, ['file', 'recv', directory + 'last-issue.zip', performanceZip]);
  const timings = JSON.parse(await run('/usr/bin/unzip', ['-p', performanceZip, 'timings.json']));
  for (const id of ['cpu', 'allocation', 'serialization', 'logging', 'state', 'retention']) {
    assert.ok(timings.some(item => item.name === 'development lab ' + id && item.durationMs >= 0),
      '归档缺少真实计时：' + id);
  }
  result.cases.push('development: 六类工作计时从设备问题包读回');
  result.faults = [];
  for (const [id, expectedPattern] of truth.cases) {
    await enterLab(); await show('lab-crash-' + id); await tap('lab-crash-' + id);
    await expectText('触发测试崩溃？'); await tap('取消');
    assert.ok((await layout()).some(node => node.id === 'lab-scroll'), '取消异常确认退出了Demo');
    await tap('lab-crash-' + id); await tap('触发并退出');
    let pid = '';
    for (let i = 0; i < 15; i++) {
      pid = (await run(hdc, ['shell', 'pidof', 'io.ohmate.debug.demo'])).trim();
      if (!pid) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.equal(pid, '', '预期未捕获异常没有终止进程：' + id);
    const priorPath = path.join(output, id + '-before.json');
    await run(hdc, ['file', 'recv', directory + 'current.json', priorPath]);
    const prior = JSON.parse(await fs.readFile(priorPath, 'utf8'));
    assert.ok(prior.events.some(event => event.text === 'development fault lab: ' + id), '缺少事前落盘标记');
    await run(hdc, ['shell', 'aa', 'start', '-a', 'EntryAbility', '-b', 'io.ohmate.debug.demo']);
    let fault;
    for (let i = 0; i < 12 && !fault; i++) {
      await layout();
      const faultsPath = path.join(output, id + '-system-crashes.json');
      await run(hdc, ['file', 'recv', directory + 'crashes.json', faultsPath]);
      fault = JSON.parse(await fs.readFile(faultsPath, 'utf8')).find(item => item.session === prior.identity.session);
    }
    assert.ok(fault, '未收到本次会话的真实系统Crash：' + id);
    assert.equal(fault.type, 'JsError'); assert.match(fault.stack, /FaultCases\.ets/);
    assert.equal(fault.lastFlushedAt, prior.flushedAt);
    await fs.writeFile(path.join(output, id + '-fault.json'), JSON.stringify(fault, null, 2));
    await fs.writeFile(path.join(output, id + '-faultlog.txt'), fault.stack);
    result.faults.push({ id, expectedPattern, session: prior.identity.session, type: fault.type,
      missing: fault.missing, file: id + '-faultlog.txt' });
    result.cases.push('development: 真实系统Crash关联会话 ' + id);
  }
  assert.equal(await fs.readFile(path.join(output, 'device-truth.json'), 'utf8'), truthBytes);
  await open(); await close(); await reveal('停用采集', { panel: false, direction: 'up' }); await tap('停用采集');
  result.limitations.push('受控工作完成与计时已验证；不能据此宣称动态性能发现率或独立双80%');
}

try {
  if (binaryConsumer) {
    assert.equal(await fs.stat(path.join(project, 'debugkit')).then(() => true, () => false), false,
      '二进制消费者不得存在Kit源码模块');
    result.harHash = createHash('sha256').update(await fs.readFile(path.join(project, '.ohmate/ohmate-debug-kit.har'))).digest('hex');
    assert.equal(result.harHash, createHash('sha256').update(await fs.readFile(path.join(repo, 'build/node/ohmate-debug-kit.har'))).digest('hex'));
    result.cases.push('only-current-bundled-har-without-kit-source-module');
  }
  result.sourceHash = await sourceHash(project);
  assert.equal(result.sourceHash, await sourceHash(path.join(repo, 'packages/OHMateDebugKit')), '签名副本源码与仓库不一致');
  const artifact = path.join(project, 'entry/build/default/outputs/default/entry-default-signed.hap');
  result.builtHapHash = createHash('sha256').update(await fs.readFile(artifact)).digest('hex');
  result.limitations.push('记录本机签名HAP哈希；设备安装目录不可读，安装身份另以官方run日志核对');
  const devices = parse(await cli(['device', 'list', '--format', 'json']));
  const selected = device ? devices.filter(item => item.name === device) : devices;
  assert.equal(selected.length, 1, '必须明确选择唯一设备');
  if (!device) assert.equal(selected[0].kind, 'emulator', '物理设备须由授权执行显式选择');
  serial = selected[0].serial;
  assert.ok(serial, '设备未返回HDC标识');
  result.device = { name: selected[0].name, kind: selected[0].kind };
  if (suite === 'network') await network();
  else if (suite === 'fallback') await fallback();
  else if (suite === 'storage') await storage();
  else if (suite === 'storage-read') await storageRead();
  else if (suite === 'storage-clear') await storageClear();
  else if (suite === 'plugins') await plugins();
  else if (suite === 'diagnostics') await diagnostics();
  else if (suite === 'replay') await replay();
  else if (suite === 'web') await web();
  else if (suite === 'web-tabs') await web();
  else if (suite === 'heap') await heap();
  else if (suite === 'picker') await picker();
  else if (suite === 'lifecycle') await lifecycle();
  else if (suite === 'crash') await crash();
  else if (suite === 'native-crash') await nativeCrash();
  else if (suite === 'presentation') await presentation();
  else if (suite === 'entry-interaction') await entryInteraction();
  else if (suite === 'storage-delete') await storageDelete();
  else if (suite === 'logs') await logs();
  else if (suite === 'info-timing') await infoTiming();
  else if (suite === 'components') await components();
  else if (suite === 'component-observation') await componentObservation();
  else if (suite === 'table-reset') await tableReset();
  else if (suite === 'display') await displayAdaptation();
  else if (suite === 'environment-recovery') await environmentRecovery();
  else if (suite === 'fault-lab') await faultLab();
  else if (suite === 'cleanup') {
    await close(); await reveal('停用采集', { panel: false, direction: 'up' }); await tap('停用采集');
    await expectText('启用调试', '本次手机验证结束后停用采集');
    assert.ok(!(await layout()).some(node => node.id === 'ohmate.entry' || node.id === 'ohmate.close'));
  }
  else throw new Error(`未知验收范围：${suite}`);
  assert.equal(await sourceHash(project), result.sourceHash, '运行中源码改变');
  result.status = 'passed';
} catch (error) {
  result.status = 'failed'; result.error = String(error); process.exitCode = 1;
  console.error(error);
  await screenshot('failure').catch(() => {});
} finally {
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
  console.log(`${result.status}: ${output}`);
}
