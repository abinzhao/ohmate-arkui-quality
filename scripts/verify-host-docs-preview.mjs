import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sendHost } from './host-command.mjs';

const folder = process.env.OHMATE_HOST_OUTPUT, root = process.env.OHMATE_HOST_PROJECT;
assert.ok(folder && root && path.resolve(root).startsWith(path.resolve(folder) + path.sep));
const prefix = `docs-preview-${Date.now()}`, observations = [], cases = [];
let previewCapture;
let sequence = 0;
async function host(op, values = {}) {
  const result = await sendHost({ op, project: path.basename(root), ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, values, result });
  assert.equal(result.status, 'completed', result.error);
  return result.data;
}
async function until(test, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const state = await host('state');
    if (test(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  throw Error('HOST_STATE_TIMEOUT');
}
try {
  await host('show');
  await host('pointer-away');
  await host('preferences', { automatic: false });
  await host('docs');
  await until(s => !s.taskDetails.some(t => ['queued', 'running'].includes(t.status)));
  await host('ui', { page: 'documents' });
  await host('combo', { name: 'ohmate.document-kind', index: 0 });
  await host('ui', { documentSearch: '' });
  let state = await until(s => s.ui.documentCount > 0);
  const all = state.ui.documentCount;
  await host('combo', { name: 'ohmate.document-kind', index: 1 });
  state = await host('state', { screenshot: true });
  const components = state.ui.documentCount;
  assert.ok(components > 0 && components < all);
  await host('combo', { name: 'ohmate.document-kind', index: 2 });
  state = await host('state', { screenshot: true });
  assert.equal(state.ui.documentCount, all - components);
  await host('ui', { documentSearch: 'no-such-contract' });
  assert.equal((await host('state')).ui.documentCount, 0);
  await host('ui', { documentSearch: '' });
  assert.equal((await host('state')).ui.documentCount, all - components);
  cases.push('catalog-kind-search-composition-and-empty-recovery');
  await host('combo', { name: 'ohmate.document-kind', index: 1 });
  await host('ui', { documentSearch: 'QualityCard', documentIndex: 0 });
  state = await host('state', { screenshot: true });
  assert.ok(state.ui.documentDetail);
  assert.ok(state.visibleButtons.some(b => b.name === 'ohmate.component-preview' && b.enabled));
  const layout = await host('document-layout');
  assert.ok(layout.maxTextRight <= layout.readerWidth + 2);
  await host('click', { name: 'ohmate.component-preview' });
  state = await until(s => s.ui.documentStatus && !/Checking source|正在核对源码/.test(s.ui.documentStatus), 135000);
  await host('state', { screenshot: true });
  assert.match(state.ui.documentStatus, /Native preview loaded|原生预览已加载/);
  assert.match(state.selectedFile, /\/ohmate_examples\/OHMate_[a-f0-9]+\.ets$/);
  assert.match(state.document, /@Preview\n@ComponentV2/);
  cases.push('native-previewer-finished-with-real-component-example');
  const surface = await host('preview-surface');
  assert.equal(surface.browsers, 1);
  const captured = path.join(folder, `preview-surface-${prefix}-${sequence}`);
  const captureDeadline = Date.now() + 15000;
  let png;
  while (Date.now() < captureDeadline) {
    const error = await fs.readFile(`${captured}.error.txt`, 'utf8').catch(e => {
      if (e.code === 'ENOENT') return null; throw e;
    });
    assert.equal(error, null, error ?? '');
    png = await fs.readFile(`${captured}.png`).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
    if (png) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.ok(png?.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')), 'Native Preview PNG unavailable');
  const domResult = JSON.parse(await fs.readFile(`${captured}.dom.json`, 'utf8'));
  assert.ok(!domResult.exceptionDetails, 'Native Preview DOM evaluation failed');
  const dom = JSON.parse(domResult.result.value);
  assert.equal(dom.readyState, 'complete');
  const visibleText = dom.text;
  assert.match(visibleText, /ohmate_examples\/OHMate_[a-f0-9]+/);
  assert.ok(dom.canvases.some(canvas => canvas.width > 0 && canvas.height > 0), 'Native render canvas absent');
  previewCapture = { file: `${captured}.png`, hash: createHash('sha256').update(png).digest('hex'),
    width: png.readUInt32BE(16), height: png.readUInt32BE(20), api: surface.captureApi,
    source: state.document, selectedFile: state.selectedFile, dom,
    limitation: 'Native browser capture; actual component pixels still require visual review. Not a desktop focus or device-behavior test.' };
  assert.ok(previewCapture.width > 100 && previewCapture.height > 100);
  cases.push('native-preview-browser-png-and-matching-example-path');
  await host('show');
  await host('ui', { page: 'home' });
  await host('composer-choice', { command: '/docs' });
  await host('ui', { draft: '检查组件文档' });
  for (const width of [260, 420, 800]) {
    await host('layout', { frameWidth: 1600, height: 850 });
    state = await host('state');
    await host('layout', { delta: width - state.ui.width, height: 850 });
    state = await host('state', { screenshot: true });
    const input = state.ui.bounds.find(b => b.name === 'ohmate.command');
    const tags = state.ui.bounds.find(b => b.name === 'ohmate.selected-tags');
    assert.ok(input && tags && input.x > tags.x && Math.abs(input.y - tags.y) < 12);
    assert.ok(input.visibleWidth >= input.width - 1 && input.width >= 60);
    assert.equal(state.ui.submission, '/docs 检查组件文档');
  }
  cases.push('inline-command-and-text-layout-260-800');
  await fs.writeFile(path.join(folder, `${prefix}-result.json`), JSON.stringify({ status: 'passed', cases, previewCapture, observations }, null, 2));
  console.log(JSON.stringify({ status: 'passed', cases, result: path.join(folder, `${prefix}-result.json`) }));
} catch (error) {
  await fs.writeFile(path.join(folder, `${prefix}-result.json`), JSON.stringify({ status: 'failed', cases, previewCapture, error: error.stack, observations }, null, 2));
  throw error;
}
