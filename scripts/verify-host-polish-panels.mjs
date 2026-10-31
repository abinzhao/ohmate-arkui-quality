import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sendHost } from './host-command.mjs';

const folder = process.env.OHMATE_HOST_OUTPUT, root = process.env.OHMATE_HOST_PROJECT;
assert.ok(folder && root && path.resolve(root).startsWith(path.resolve(folder) + path.sep));
const project = path.basename(root), prefix = `polish-panels-${Date.now()}`, observations = [], cases = [];
let sequence = 0;
let chinese = true;
async function host(op, values = {}) {
  const result = await sendHost({ op, project, ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, values, result });
  assert.equal(result.status, 'completed', result.error);
  return result.data;
}
async function until(test) {
  for (let n = 0; n < 150; n++) {
    const state = await host('state');
    if (test(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('PANEL_STATE_TIMEOUT');
}
const idle = () => until(s => !s.taskDetails.some(t => ['queued', 'running'].includes(t.status)));
function contained(state, name) {
  const c = state.ui.bounds.find(c => c.name === name);
  assert.ok(c && c.width > 0 && c.height > 0, name);
  assert.ok(c.x >= 0 && c.x + c.width <= state.ui.width + 1, `${name}: outside panel`);
  assert.ok(c.visibleWidth >= c.width - 1 && c.visibleHeight >= c.height - 1, `${name}: clipped`);
  return c;
}
async function resize(width) {
  const scale = (await host('state')).ui.scale;
  await host('layout', { frameWidth: Math.max(1400, width + Math.round(900 * scale)) });
  let state = await host('state');
  for (let n = 0; n < 3; n++) {
    await host('layout', { delta: width - state.ui.width, height: 760 }); state = await host('state');
    if (Math.abs(state.ui.width - width) <= 1) return state;
  }
  assert.fail(`Width ${state.ui.width}, expected ${width}`);
}
async function dialog(name, text, title, values, cancel = false) {
  await host('open-dialog', { name, text });
  await until(s => s.visibleButtons.some(b => b.name === 'ohmate.settings-dialog-confirm'));
  const titles = { '添加本地模型': 'Add local model', '工程记忆': 'Project memory' };
  await host('dialog-values', { title: chinese ? title : titles[title] ?? title, ...values });
  return host('click', { name: cancel ? 'ohmate.settings-dialog-cancel' : 'ohmate.settings-dialog-confirm' });
}
try {
  await host('show'); await host('preferences', { automatic: false }); await idle(); await host('ui', { page: 'home' });
  chinese = (await host('state')).ui.locale.startsWith('zh');
  for (const width of [260, 360, 520, 800, 801, 980, 1200]) {
    await resize(width); await host('pointer-away');
    const state = await host('state');
    contained(state, 'ohmate.command');
    const model = contained(state, 'ohmate.model-choice'), send = contained(state, 'ohmate.execute');
    assert.equal(model.y + model.height / 2, send.y + send.height / 2);
    assert.ok(!state.ui.bounds.some(c => c.name === 'ohmate.product-choice'));
    assert.equal(state.ui.toolbar.length, 4);
    assert.equal(state.ui.keepHeaderVisible, true);
    assert.ok(state.ui.toolbar.every(action => action.visible));
    await host('state', { screenshot: true });
  }
  cases.push('Swing-260-1200-layout-native-action-registration-and-single-row-composer');
  await resize(420);
  await host('reference-file', { file: 'entry/src/main/ets/components/QualityCard.ets' });
  await until(s => s.ui.selectedFile?.endsWith('QualityCard.ets'));
  await host('click', { name: 'ohmate.remove-reference' });
  assert.equal((await host('state')).ui.reference, '');
  await host('reference-clear-race', { file: 'entry/src/main/ets/components/QualityCard.ets' });
  assert.equal((await host('state')).ui.selectedFile, null);
  cases.push('reference-chip-removal-and-late-load-rejection');
  for (const width of [260, 620, 1200]) {
    await resize(width); await host('ui', { page: 'settings', settingsSection: 'models' });
    const state = await host('state', { screenshot: true });
    assert.equal(state.ui.settingsTabs.length, 5);
    for (const name of ['ohmate.preferences', 'ohmate.settings-close', 'ohmate.settings-model-add']) contained(state, name);
    assert.ok(!state.ui.bounds.some(c => c.name === 'ohmate.settings-save'));
    await host('click', { name: 'ohmate.settings-close' });
  }
  await resize(420); await host('ui', { page: 'settings', settingsSection: 'models' });
  await dialog('ohmate.settings-model-add', '添加', '添加本地模型',
    { fields: ['验证模型', 'http://127.0.0.1:19090/v1', 'audit'] });
  assert.equal((await host('state')).ui.settingsModelCount, 1);
  await dialog('ohmate.settings-model-add', '添加', '添加本地模型',
    { fields: ['取消模型', 'http://127.0.0.1:19091/v1', 'cancel'] }, true);
  assert.equal((await host('state')).ui.settingsModelCount, 1);
  assert.equal((await host('state')).ui.settingsDirty, false);
  assert.match((await host('state')).preferences, /验证模型/);
  await host('ui', { settingsSection: 'memory' });
  await dialog('ohmate.settings-memory-edit', '编辑内容', '工程记忆',
    { namedFields: { 'ohmate.settings-memory': '本地界面验证' } });
  assert.equal((await host('state')).ui.settingsDirty, false);
  assert.match((await host('state')).preferences, /本地界面验证/);
  await host('state', { screenshot: true }); await host('click', { name: 'ohmate.settings-close' });
  cases.push('five-settings-tabs-real-dialog-confirm-auto-save-and-cancel');
  await host('docs'); await idle();
  await host('ui', { page: 'documents', documentSearch: 'QualityCard' });
  await until(s => s.ui.documentCount === 1);
  await host('ui', { documentIndex: 0 });
  await until(s => s.ui.documentDetail);
  const detail = await host('document-layout');
  assert.ok(!detail.text.includes('margin-bottom'));
  assert.ok(detail.maxTextRight <= detail.readerWidth + 1);
  await host('state', { screenshot: true });
  await host('click', { name: 'ohmate.document-detail-back' }); await host('click', { name: 'ohmate.close-documents' });
  assert.equal((await host('state')).ui.resultScrolls, 1);
  cases.push('compact-document-report-rendering-without-CSS-text-and-single-scroll');
  for (const dark of [false, true]) { await host('theme', { dark }); await host('state', { screenshot: true }); }
  await host('ui', { page: 'home' });
  for (const scale of [1, 1.5, 2]) {
    await host('ui-scale', { scale }); const state = await resize(Math.round(360 * scale));
    for (const name of ['ohmate.command', 'ohmate.model-choice', 'ohmate.execute']) contained(state, name);
    await host('state', { screenshot: true });
  }
  await host('ui-scale', { scale: 1 }); await resize(420);
  cases.push('light-dark-and-100-200-percent-Swing-layout');
  const zipHash = createHash('sha256').update(await fs.readFile('adapters/deveco/build/distributions/ohmate-deveco-plugin-0.1.0.zip')).digest('hex');
  await fs.writeFile(path.join(folder, 'polish-panels-result.json'), JSON.stringify({ status: 'passed', zipHash, cases, observations,
    scope: 'native Swing panel operations and layout',
    limitations: ['程序操作真实Swing面板；不代替前台键盘、鼠标或读屏验证',
      'Native title actions are registered; foreground toolbar clicks are outside this script'] }, null, 2));
  console.log(cases.map(c => `${c}: passed`).join('\n'));
} catch (error) {
  await fs.writeFile(path.join(folder, 'polish-panels-result.json'), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
}
