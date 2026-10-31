import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sendHost } from './host-command.mjs';

const folder = process.env.OHMATE_HOST_OUTPUT, root = process.env.OHMATE_HOST_PROJECT;
assert.ok(folder && root && path.resolve(root).startsWith(path.resolve(folder) + path.sep));
const english = process.env.OHMATE_UI_ENGLISH === '1';
const project = path.basename(root), observations = [], cases = [];
const prefix = `polish-quality-${Date.now()}`;
let sequence = 0;
async function host(op, values = {}) {
  const result = await sendHost({ op, project, ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, values, result });
  assert.equal(result.status, 'completed', result.error);
  return result.data;
}
async function until(test) {
  for (let n = 0; n < 150; n++) {
    const state = await host('state');
    const trust = state.visibleButtons?.find(b => ['Trust Project', '信任项目'].includes(b.text));
    if (!state.taskDetails && trust) { await host('click', { text: trust.text }); continue; }
    if (test(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('HOST_STATE_TIMEOUT');
}
const idle = () => until(s => s.taskDetails && !s.taskDetails.some(t => ['queued', 'running'].includes(t.status)));
try {
  await until(s => !!s.taskDetails);
  await host('show'); await host('preferences', { automatic: false }); await idle();
  if (english) {
    let state = await host('ui', { page: 'settings' });
    assert.match(state.ui.locale, /^en/);
    assert.deepEqual(state.ui.settingsTabs, ['Models', 'Tools', 'Memory', 'Rules', 'About']);
    assert.ok(state.ui.toolbar.some(a => a.label === 'Settings'));
    await host('click', { name: 'ohmate.settings-close' });
    await host('docs'); await idle();
    state = await until(s => s.lastResult?.taskType === 'docs');
    const html = state.lastResult.data.html;
    assert.match(html, /lang="en"/);
    assert.match(html, /Components|Parameters|Utilities/);
    assert.ok(!/组件与工具文档|参数说明|返回目录/.test(html));
    await host('ui', { page: 'documents' }); await host('state', { screenshot: true });
    cases.push('IDE-English-settings-tabs-toolbar-and-offline-HTML');
  } else {
    const baseString = 'entry/src/main/resources/base/element/string.json';
    const localeFile = 'entry/src/main/resources/en_US/element/string.json';
    const darkFile = 'entry/src/main/resources/dark/element/color.json';
    const manifest = 'oh-package.json5';
    await fs.mkdir(path.dirname(path.join(root, localeFile)), { recursive: true });
    await fs.writeFile(path.join(root, localeFile), '{"string":[]}');
    const originalManifest = await fs.readFile(path.join(root, manifest), 'utf8');
    await fs.writeFile(path.join(root, 'quality-audit.har'), Buffer.alloc(256, 1));
    const base = JSON.parse(await fs.readFile(path.join(root, baseString), 'utf8'));
    await host('open', { file: localeFile });
    await host('edit', { file: localeFile, text: JSON.stringify({ string: [base.string[0]] }) });
    await host('open', { file: darkFile });
    await host('edit', { file: darkFile, text: '{"color":[]}' });
    await host('open', { file: manifest });
    const dependency = JSON.parse(originalManifest);
    dependency.description = prefix;
    dependency.dependencies = { ...dependency.dependencies, '@quality/unpinned': '*', '@quality/archive': 'file:./quality-audit.har' };
    await host('edit', { file: manifest, text: JSON.stringify(dependency) });
    await host('scan-project'); await idle();
    const manifestRun = (await host('state')).lastResult;
    assert.equal(manifestRun.data.qualityInputs.files.find(f => f.file === manifest).origin, 'snapshot');
    // DevEco saves the previous editor when switching files; verify each genuinely unsaved editor separately.
    await host('open', { file: localeFile });
    await host('edit', { file: localeFile, text: JSON.stringify({ string: [{ ...base.string[0], value: base.string[0].value + ` draft ${prefix}` }] }) });
    await host('scan-project'); await idle();
    let state = await until(s => s.lastResult?.taskType === 'scan' && s.ui.findingCount > 0);
    const run = state.lastResult, data = run.data;
    assert.equal(data.scanScope, 'project');
    assert.equal(data.qualityDimensions.length, 9);
    for (const rule of ['RESOURCE-LOCALE-MISSING', 'RESOURCE-DARK-MISSING', 'OHPM-UNPINNED-DEPENDENCY'])
      assert.ok(run.findings.some(f => f.ruleId === rule), rule);
    for (const file of [localeFile]) {
      const identity = data.qualityInputs.files.find(f => f.file === file);
      assert.equal(identity.origin, 'snapshot', file);
      assert.notEqual(identity.revision, 'configuration', file);
    }
    assert.equal(data.qualityDimensions.find(d => d.id === 'ohpm-size').metrics.localArchiveBytes, 256);
    assert.equal(data.qualityDimensions.find(d => d.id === 'ohpm-size').metrics.finalPackageBytes, undefined);
    await host('state', { screenshot: true });
    cases.push('IDE-project-nine-dimensions-unsaved-resource-lock-and-static-archive-evidence');
    const finding = run.findings.find(f => f.ruleId === 'RESOURCE-LOCALE-MISSING');
    await host('ui', { findingIndex: run.findings.indexOf(finding) });
    await host('navigate-key', { index: run.findings.indexOf(finding) });
    await until(s => s.file?.endsWith(finding.file) || s.selectedFile?.endsWith(finding.file));
    cases.push('resource-finding-navigates-to-current-input');
    await host('edit', { file: localeFile, text: JSON.stringify(base) });
    await host('ui', { findingIndex: run.findings.indexOf(finding) });
    await host('navigate-key', { index: run.findings.indexOf(finding) });
    await until(s => /重新扫描|输入已变化/.test(s.ui.error));
    assert.equal((await host('state')).lastResult, null);
    cases.push('resource-edit-invalidates-report-and-rejects-stale-navigation');
    await host('scan-project'); await idle();
    state = await until(s => s.lastResult?.taskType === 'scan');
    assert.notEqual(state.lastResult.inputHash, run.inputHash);
    assert.ok(!state.lastResult.findings.some(f => f.ruleId === 'RESOURCE-LOCALE-MISSING'));
    cases.push('rescan-consumes-new-unsaved-resource-and-changes-input-hash');
  }
  const zipHash = createHash('sha256').update(await fs.readFile('adapters/deveco/build/distributions/ohmate-deveco-plugin-0.1.0.zip')).digest('hex');
  await fs.writeFile(path.join(folder, english ? 'polish-english-result.json' : 'polish-quality-result.json'),
    JSON.stringify({ status: 'passed', zipHash, cases, observations, limitations: [
      'Static HAR bytes are tested with a local binary fixture; no HAP packaging or runtime frame-rate measurement',
      'Host UI verification does not replace screen-reader or minimum-host validation'
    ] }, null, 2));
  console.log(cases.map(value => `${value}: passed`).join('\n'));
} catch (error) {
  await fs.writeFile(path.join(folder, english ? 'polish-english-result.json' : 'polish-quality-result.json'),
    JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
}
