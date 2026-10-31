import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { sendHost } from './host-command.mjs';
const folder = process.env.OHMATE_HOST_OUTPUT, root = process.env.OHMATE_HOST_PROJECT;
assert.ok(folder && root && path.resolve(root).startsWith(path.resolve(folder) + path.sep));
const prefix = `preview-edges-${Date.now()}`, cases = [], observations = [];
const filesOnly = process.env.OHMATE_PREVIEW_FILES_ONLY === '1';
let sequence = 0;
async function host(op, values = {}) {
  const result = await sendHost({ op, project: path.basename(root), ...values, id: `${prefix}-${++sequence}` }, folder);
  assert.equal(result.status, 'completed', result.error);
  const state = result.data;
  observations.push({ op, selectedFile: state.selectedFile, status: state.ui?.documentStatus,
    tasks: state.taskDetails?.slice(-2), response: `${prefix}-${sequence}` });
  return state;
}
async function until(test, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const state = await host('state');
    if (test(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('PREVIEW_EDGE_TIMEOUT');
}
async function docs() {
  await host('docs');
  await until(s => !s.taskDetails.some(t => ['queued', 'running'].includes(t.status)));
  await host('ui', { page: 'documents', documentSearch: 'QualityCard', documentIndex: 0 });
  const state = await until(s => s.ui.documentDetail);
  assert.ok(state.lastResult.scope.every(file => !file.split('/').includes('.preview')),
    'Preview编译缓存不能出现在文档源码范围');
  return state;
}
async function history(op) {
  await host(`${op}-start`, { global: true });
  const state = await host('state');
  if (/showing=true (Undo|Redo|撤销|重做)(\n|$)/.test(state.windows))
    await host('click', { text: 'OK' });
}
try {
  await host('show'); await host('preferences', { automatic: false }); await host('save');
  let state = await docs();
  const symbol = state.lastResult.data.symbols.find(s => s.name === 'QualityCard');
  assert.ok(symbol);
  const relative = state.lastResult.data.examples.find(e => e.symbolId === symbol.id).file;
  const file = path.join(root, relative);
  const original = await fs.readFile(file).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
  const backup = path.join(folder, `${prefix}-existing.ets`);
  if (original) await fs.writeFile(backup, original);
  await host('reset-preview-fixture', { file: relative });
  const clickPreview = () => host('open-dialog', { text: '', name: 'ohmate.component-preview' });
  try {
    await docs();
    await clickPreview();
    if (filesOnly) {
      state = await until(s => s.selectedFile?.endsWith(relative));
      await clickPreview();
      await until(s => /Native preview cancelled|原生预览已取消/.test(s.ui?.documentStatus ?? ''));
    } else {
      state = await until(s => /Native preview loaded|原生预览已加载/.test(s.ui?.documentStatus ?? ''), 135000);
    }
    const generated = await fs.readFile(file);
    assert.match(generated.toString(), /@Preview\n@ComponentV2/);
    await host('open', { file: relative });
    await history('undo');
    await assert.rejects(fs.stat(file));
    await history('redo');
    assert.deepEqual(await fs.readFile(file), generated);
    cases.push('generated-example-global-undo-redo');
    await fs.writeFile(file, generated.toString() + '\n// preserve externally edited example\n');
    await docs();
    await clickPreview();
    await until(s => /CONFLICT/.test(s.ui?.documentStatus ?? ''));
    assert.ok((await fs.readFile(file, 'utf8')).includes('preserve externally'));
    cases.push('conflicting-generated-example-preserved');
    await fs.writeFile(file, generated);
    await docs();
    await clickPreview();
    state = await host('state');
    assert.match(state.ui.documentStatus, /Checking source|正在核对源码/);
    await clickPreview();
    state = await until(s => /Native preview cancelled|原生预览已取消/.test(s.ui?.documentStatus ?? ''));
    await host('state', { screenshot: true });
    assert.ok(!/loaded|已加载/.test(state.ui.documentStatus));
    cases.push('native-preview-cancel-terminal');
  } finally {
    if (original) await fs.copyFile(backup, file);
  }
  await fs.writeFile(path.join(folder, `${prefix}-result.json`), JSON.stringify({ status: 'passed', cases, observations,
    rendered: !filesOnly, limitations: filesOnly ? ['仅示例事务、冲突与取消；没有验证原生渲染完成。'] : [] }, null, 2));
  console.log(JSON.stringify({ status: 'passed', cases, result: path.join(folder, `${prefix}-result.json`) }));
} catch (error) {
  await fs.writeFile(path.join(folder, `${prefix}-result.json`), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
}
