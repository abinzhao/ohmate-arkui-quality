import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sendHost } from './host-command.mjs';
const folder = process.env.OHMATE_HOST_OUTPUT, root = process.env.OHMATE_HOST_PROJECT;
assert.ok(folder && root && path.resolve(root).startsWith(path.resolve(folder) + path.sep));
const project = path.basename(root), prefix = `ui-polish-${Date.now()}`, observations = [], cases = [];
const skipCompletions = process.env.OHMATE_UI_SKIP_COMPLETIONS === '1';
const completionsOnly = process.env.OHMATE_UI_COMPLETIONS_ONLY === '1';
const resultName = skipCompletions ? 'ui-layout-pages-result.json' : completionsOnly ? 'ui-completion-result.json' : 'ui-result.json';
assert.ok(!(skipCompletions && completionsOnly));
let sequence = 0;
let chinese = true;
async function host(op, values = {}) {
  if (op === 'dialog-values' && !chinese) {
    const titles = { '添加本地模型': 'Add local model', '工程记忆': 'Project memory', '工程规则': 'Project rules' };
    values = { ...values, title: titles[values.title] ?? values.title };
  }
  const result = await sendHost({ op, project, ...values, id: `${prefix}-${++sequence}` }, folder);
  if (process.platform === 'darwin' && ['completion', 'hover-toolbar'].includes(op)) {
    const pid = Number(await fs.readFile(path.join(folder, 'pid'), 'utf8').catch(() => '0'));
    if (Number.isSafeInteger(pid) && pid > 0) {
      // Multiple DevEco instances share a bundle ID; target the explicitly isolated test process.
      await promisify(execFile)('osascript', ['-e',
        `tell application "System Events" to set frontmost of (first process whose unix id is ${pid}) to true`], { timeout: 10000 });
    }
  }
  const { controls, ...data } = result.data ?? {};
  observations.push({ op, values, result: { ...result, data } });
  assert.equal(result.status, 'completed', result.error);
  return result.data;
}
async function until(test) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const state = await host('state');
    const trust = state.visibleButtons?.find(b => ['Trust Project', '信任项目'].includes(b.text));
    if (!state.taskDetails && trust) {
      await host('click', { text: trust.text }); continue;
    }
    if (test(state)) return state;
  }
  throw Error('UI_STATE_TIMEOUT');
}
const idle = () => until(s => s.taskDetails && !s.taskDetails.some(t => ['queued', 'running'].includes(t.status)));
const bounds = (s, name) => s.ui.bounds.find(c => c.name === name);
function contained(s, name) {
  const c = bounds(s, name);
  assert.ok(c && c.width > 0 && c.height > 0, `${name}: missing`);
  assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.width <= s.ui.width + 1 && c.y + c.height <= s.ui.height + 1,
    `${name}: clipped at ${s.ui.width}x${s.ui.height}`);
  assert.ok(c.visibleWidth >= c.width - 1 && c.visibleHeight >= c.height - 1, `${name}: parent clips component`);
}
async function resize(width, height = 760) {
  let state = await host('state');
  if (width > 760) { await host('layout', { frameWidth: width + 720 }); state = await host('state'); }
  for (let n = 0; n < 3; n++) {
    await host('layout', { delta: width - state.ui.width, height }); state = await host('state');
    if (Math.abs(state.ui.width - width) <= 1) break;
  }
  assert.ok(Math.abs(state.ui.width - width) <= 1, `实际宽度 ${state.ui.width}，目标 ${width}`);
  await host('pointer-away');
  return until(s => s.ui.keepHeaderVisible && s.ui.toolbar.length === 4 && s.ui.toolbar.every(a => a.visible));
}
try {
  await until(s => !!s.taskDetails); await host('show'); await until(s => s.ui?.width > 0);
  chinese = (await host('state')).ui.locale.startsWith('zh');
  await host('preferences', { automatic: false }); await idle();
  // A previous run can close history explicitly. Restore its public open state
  // before checking the responsive breakpoint, then return to a fresh draft.
  await host('ui', { page: 'home' }); await host('ui', { page: 'history' }); await host('ui', { page: 'home' });
  for (const width of completionsOnly ? [] : [260, 360, 520, 800, 801, 980, 1200]) {
    await resize(width);
    const s = await host('state', { screenshot: true });
    for (const name of ['ohmate.command', 'ohmate.composer', 'ohmate.execute', 'ohmate.model-choice'])
      contained(s, name);
    assert.equal(bounds(s, 'ohmate.product-choice'), undefined);
    assert.ok(s.ui.toolbar.some(a => a.id === 'ohmate.open-settings' && a.visible));
    assert.equal(bounds(s, 'ohmate.execute').y + bounds(s, 'ohmate.execute').height / 2,
      bounds(s, 'ohmate.model-choice').y + bounds(s, 'ohmate.model-choice').height / 2);
    assert.equal(!!bounds(s, 'ohmate.history-panel'), width > 800);
    assert.equal(bounds(s, 'ohmate.documents'), undefined);
  }
  if (!completionsOnly) cases.push('native-toolbar-single-row-composer-and-260-1200-width-layout');
  await resize(420);
  if (!skipCompletions) {
  await host('completion', { text: '/' });
  await until(s => s.ui.completions.includes('/docs'));
  await host('state', { screenshot: true });
  await host('completion-key', { key: 'down' }); await host('completion-key', { key: 'enter' });
  assert.equal((await host('state')).ui.submission, '/scan current');
  assert.equal((await host('state')).ui.draft, '');
  await host('completion', { text: '/do' }); await until(s => s.ui.completions.includes('/docs'));
  await host('completion-key', { key: 'escape' });
  assert.equal((await host('state')).ui.completions, '');
  await host('completion', { text: '/scan current @QualityCard' });
  await until(s => s.ui.completions.includes('components/QualityCard.ets'));
  await host('state', { screenshot: true }); await host('completion-key', { key: 'enter' });
  await until(s => s.ui.reference.includes('QualityCard.ets'));
  assert.match((await host('state')).ui.submission, /@"entry\/src\/main\/ets\/components\/QualityCard.ets"/);
  await host('click', { name: 'ohmate.remove-reference' });
  assert.equal((await host('state')).ui.reference, '');
  assert.equal((await host('state')).ui.selectedFile, null);
  assert.ok(!(await host('state')).ui.submission.includes('@'));
  await host('reference-clear-race', { file: 'entry/src/main/ets/components/QualityCard.ets' });
  assert.equal((await host('state')).ui.reference, '');
  await host('reference-file', { file: 'entry/src/main/ets/components/QualityCard.ets' });
  await host('ui', { draft: '/scan current @"entry/src/main/ets/components/QualityCard.ets"' });
  await host('ui', { draft: '/scan current' });
  assert.equal((await host('state')).ui.reference, '');
  cases.push('native-slash-at-filter-keyboard-selection-and-dismiss');
  }
  if (!completionsOnly) {
  await host('ui', { page: 'home', draft: '/docs\n' });
  await host('ui', { page: 'history' }); await host('click', { name: 'ohmate.history-back' });
  assert.equal((await host('state')).ui.draft, '/docs\n');
  const cancellation = await host('ui-bound-cancel'); await idle();
  for (const key of ['newTaskKeptActive', 'selectedCancelled', 'otherStillQueued']) assert.equal(cancellation[key], true);
  cases.push('native-draft-history-and-exact-task-cancellation');
  await host('ui', { page: 'home' }); await host('click', { name: 'ohmate.open-documents' });
  assert.equal((await host('state')).ui.page, 'documents');
  contained(await host('state', { screenshot: true }), 'ohmate.document-generate-empty');
  await host('click', { name: 'ohmate.document-generate-empty' }); await idle();
  const docs = await until(s => s.ui.documentCount >= 2);
  assert.equal(docs.ui.page, 'documents');
  await host('ui', { documentSearch: 'QualityCard' });
  assert.equal((await host('state')).ui.documentCount, 1);
  await host('ui', { documentIndex: 0 });
  await until(s => s.ui.documentDetail && s.ui.documentText.includes('QualityCard'));
  const documentLayout = await host('document-layout');
  assert.ok(documentLayout.maxTextRight <= documentLayout.readerWidth, 'document code text clipped');
  assert.match(documentLayout.text, /onPick\(this.title\)/);
  await host('state', { screenshot: true }); await host('click', { name: 'ohmate.document-detail-back' });
  await host('ui', { documentSearch: '' });
  await host('click', { name: 'ohmate.document-preview' });
  await host('export', { format: 'html' });
  assert.match(await fs.readFile(path.join(folder, 'export.html'), 'utf8'), /<nav[\s>]/);
  await host('click', { name: 'ohmate.close-documents' });
  await host('ui', { taskIndex: docs.ui.selectedIndex });
  assert.equal((await host('state')).ui.resultScrolls, 1);
  await host('tab', { text: 'Evidence' }); await host('click', { name: 'ohmate.reader-back' });
  // Report projection runs after the task completes. Caret restoration must target
  // the actual document, not the short "Preparing report" placeholder.
  const reading = await until(s => s.ui.readerText.includes('QualityCard') && s.ui.readerText.length > 120);
  const reportId = reading.ui.reportId;
  await host('ui', { caret: 120, draft: '保留草稿\n第二行' });
  await host('background-context'); await idle();
  assert.equal((await host('state')).ui.reportId, reportId);
  assert.equal((await host('state')).ui.caret, 120);
  await host('ui', { retry: true }); await idle();
  await until(s => s.ui.type === 'docs' && s.ui.reportId !== reportId);
  cases.push('native-docs-empty-generation-search-detail-html-preview-and-reader-return');
  await host('ui', { page: 'documents' });
  await host('preferences', { node: '/missing-ohmate-ui-node', automatic: false });
  const generating = await host('click', { name: 'ohmate.document-regenerate' });
  assert.match(generating.ui.documentStatus, /正在提取|Extracting/);
  await idle();
  assert.match((await host('state')).ui.documentStatus, /生成失败|Generation failed/);
  assert.ok((await host('state')).ui.documentCount >= 2);
  await host('state', { screenshot: true });
  await host('preferences', { automatic: false });
  await host('click', { name: 'ohmate.document-regenerate' }); await idle();
  assert.equal((await host('state')).ui.documentStatus, '');
  await host('click', { name: 'ohmate.close-documents' });
  cases.push('native-docs-visible-progress-failure-retained-catalog-and-recovery');
  for (const width of [260, 620, 1200]) {
    await resize(width); await host('ui', { page: 'settings', settingsSection: 'models' });
    const s = await host('state', { screenshot: true });
    for (const name of ['ohmate.preferences', 'ohmate.settings-close', 'ohmate.settings-model-add']) contained(s, name);
    assert.equal(bounds(s, 'ohmate.settings-save'), undefined);
    assert.equal(s.ui.settingsTabs.length, 5);
    assert.equal(bounds(s, 'ohmate.composer'), undefined);
    assert.equal(bounds(s, 'ohmate.history-panel'), undefined);
    await host('click', { name: 'ohmate.settings-close' });
  }
  await resize(420); await host('ui', { page: 'settings', settingsSection: 'models' });
  const openEditor = async (name, text) => {
    await host('open-dialog', { name, text });
    return until(s => s.visibleButtons.some(b => b.name === 'ohmate.settings-dialog-confirm'));
  };
  await openEditor('ohmate.settings-model-add', '添加');
  await host('dialog-values', { title: '添加本地模型', fields: ['快速模型', 'https://example.org/v1', 'invalid'] });
  await host('click', { name: 'ohmate.settings-dialog-confirm' });
  // DialogWrapper posts its validation label after the button's action returns.
  const invalid = await until(s => /只允许|Use 127\.0\.0\.1 or ::1, without credentials/.test(s.controls));
  assert.equal(invalid.ui.settingsModelCount, 0);
  await host('dialog-values', { title: '添加本地模型', fields: ['快速模型', 'http://127.0.0.1:19090/v1', 'quick'] });
  await host('click', { name: 'ohmate.settings-dialog-confirm' });
  assert.equal((await host('state')).ui.settingsDirty, false);
  assert.match((await host('state')).preferences, /快速模型/);
  await openEditor('ohmate.settings-model-add', '添加');
  await host('dialog-values', { title: '添加本地模型', fields: ['深入模型', 'http://127.0.0.1:19091/v1', 'deep'] });
  await host('click', { name: 'ohmate.settings-dialog-confirm' });
  await host('ui', { settingsSection: 'memory' });
  await openEditor('ohmate.settings-memory-edit', '编辑内容');
  await host('dialog-values', { title: '工程记忆', namedFields: { 'ohmate.settings-memory': '工程使用V2' } });
  await host('click', { name: 'ohmate.settings-dialog-confirm' });
  await host('click', { name: 'ohmate.settings-memory-enabled' });
  await host('ui', { settingsSection: 'rules' });
  await openEditor('ohmate.settings-rules-edit', '编辑内容');
  await host('dialog-values', { title: '工程规则', namedFields: { 'ohmate.settings-rules': '建议附验证步骤' } });
  await host('click', { name: 'ohmate.settings-dialog-confirm' });
  await host('click', { name: 'ohmate.settings-rules-enabled' });
  assert.equal((await host('state')).ui.settingsDirty, false);
  await host('ui', { settingsSection: 'memory' }); await host('state', { screenshot: true });
  assert.match((await host('state')).preferences, /memory=工程使用V2/);
  assert.match((await host('state')).ui.tools, /Node v\d+/);
  await host('click', { name: 'ohmate.settings-close' });
  assert.match((await host('state')).ui.models, /快速模型.*深入模型/);
  await host('combo', { name: 'ohmate.model-choice', index: 2 }); await idle();
  assert.match((await host('state')).preferences, /model=deep/);
  await host('combo', { name: 'ohmate.model-choice', index: 0 }); await idle();
  assert.match((await host('state')).preferences, /endpoint=, model=,/);
  cases.push('native-settings-secondary-page-tools-multi-model-memory-rules-and-switch');
  await host('ui', { page: 'settings', settingsSection: 'memory' });
  await openEditor('ohmate.settings-memory-edit', '编辑内容');
  await host('dialog-values', { title: '工程记忆', namedFields: { 'ohmate.settings-memory': '取消记忆' } });
  await host('click', { name: 'ohmate.settings-dialog-cancel' });
  await host('click', { name: 'ohmate.settings-close' });
  assert.ok(!(await host('state')).preferences.includes('取消记忆'));
  await host('command', { text: '/memory' });
  assert.equal((await host('state')).ui.page, 'settings'); await host('click', { name: 'ohmate.settings-close' });
  await host('command', { text: '/rules' });
  assert.equal((await host('state')).ui.page, 'settings'); await host('click', { name: 'ohmate.settings-close' });
  cases.push('native-settings-dialog-cancel-keeps-saved-content-and-context-command-return');
  await host('ui', { page: 'home' });
  for (const dark of [false, true]) { await host('theme', { dark }); await host('state', { screenshot: true }); }
  for (const scale of [1, 1.5, 2]) {
    await host('ui-scale', { scale }); await resize(Math.round(360 * scale));
    const s = await host('state', { screenshot: true });
    for (const name of ['ohmate.command', 'ohmate.composer', 'ohmate.execute', 'ohmate.model-choice'])
      contained(s, name);
    assert.ok(s.ui.toolbar.some(a => a.id === 'ohmate.open-documents' && a.visible));
    for (const name of ['ohmate.model-choice'])
      assert.ok(bounds(s, name).height >= Math.round(24 * scale), `${name}: does not scale`);
  }
  await host('ui-scale', { scale: 1 }); await resize(420);
  assert.ok((await host('state')).ui.rendererComponents <= 12);
  cases.push('native-light-dark-theme-and-100-200-percent-scaling');
  }
  const zipHash = createHash('sha256').update(await fs.readFile('adapters/deveco/build/distributions/ohmate-deveco-plugin-0.1.0.zip')).digest('hex');
  await fs.writeFile(path.join(folder, resultName), JSON.stringify({ status: 'passed', zipHash, cases, observations,
    scope: skipCompletions ? 'layout-and-pages' : completionsOnly ? 'completions' : 'full',
    limitations: ['实际Swing宿主验收，不替代读屏器或最低宿主测试', '窗口高度受本机显示器限制，坐标记录实际值',
      '本地测试模型仅验证配置和切换，生成质量由独立评测验收'] }, null, 2));
  console.log(cases.map(c => `${c}: passed`).join('\n'));
} catch (error) {
  await fs.writeFile(path.join(folder, resultName), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
}
