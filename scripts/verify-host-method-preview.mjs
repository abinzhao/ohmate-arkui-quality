import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sendHost } from './host-command.mjs';

const folder = process.env.OHMATE_HOST_OUTPUT, root = process.env.OHMATE_HOST_PROJECT;
assert.ok(folder && root && path.resolve(root).startsWith(path.resolve(folder) + path.sep));
const prefix = `method-preview-${Date.now()}`, observations = [];
let sequence = 0, capture;
async function host(op, values = {}) {
  const id = `${prefix}-${++sequence}`;
  const result = await sendHost({ op, project: path.basename(root), ...values, id }, folder);
  observations.push({ op, values, result });
  assert.equal(result.status, 'completed', result.error);
  return { id, ...result.data };
}
async function until(test, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const state = await host('state');
    if (test(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  throw Error('METHOD_PREVIEW_TIMEOUT');
}
async function screenshot(label, expectedPath) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const surface = await host('preview-surface');
    assert.equal(surface.browsers, 1);
    const base = path.join(folder, `preview-surface-${surface.id}`);
    await new Promise(resolve => setTimeout(resolve, 300));
    const png = await fs.readFile(`${base}.png`).catch(error => { if (error.code === 'ENOENT') return; throw error; });
    const raw = await fs.readFile(`${base}.dom.json`, 'utf8').catch(error => { if (error.code === 'ENOENT') return; throw error; });
    if (!png || !raw) continue;
    const evaluated = JSON.parse(raw);
    assert.ok(!evaluated.exceptionDetails);
    const dom = JSON.parse(evaluated.result.value);
    // Preview FINISHED can precede the browser repaint; never capture the previous component.
    if (dom.readyState !== 'complete' || !dom.text.includes(expectedPath)) continue;
    assert.ok(png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')));
    return { label, filename: `${base}.png`, width: png.readUInt32BE(16), height: png.readUInt32BE(20),
      sha256: createHash('sha256').update(png).digest('hex'), api: surface.captureApi, dom };
  }
  throw Error('METHOD_PREVIEW_PATH_NOT_RENDERED');
}
try {
  await host('show');
  await host('preferences', { automatic: false });
  await host('docs');
  await until(state => !state.taskDetails.some(task => ['queued', 'running'].includes(task.status)));
  await host('ui', { page: 'documents' });
  await host('combo', { name: 'ohmate.document-kind', index: 2 });
  await host('ui', { documentSearch: 'completionRatio' });
  await until(state => state.ui.documentCount === 1);
  await host('ui', { documentIndex: 0 });
  await until(state => state.ui.documentDetail && state.visibleButtons.some(button =>
    button.name === 'ohmate.component-preview' && button.enabled));
  await host('click', { name: 'ohmate.component-preview' });
  const state = await until(state => /Native preview loaded|原生预览已加载/.test(state.ui.documentStatus), 135000);
  assert.match(state.document, /@Entry\n@ComponentV2/);
  assert.match(state.document, /\.onClick\(/);
  assert.match(state.document, /Subject\(1, 1\)/);
  assert.ok(!state.document.includes('@Preview'));
  const expectedPath = state.selectedFile.slice(state.selectedFile.lastIndexOf('/ohmate_examples/')).replace(/\.ets$/, '');
  capture = { source: state.document, selectedFile: state.selectedFile, before: await screenshot('before-click', expectedPath) };
  // Coordinates come from visual review of this native browser capture, not desktop focus.
  const x = Number(process.env.OHMATE_PREVIEW_CLICK_X), y = Number(process.env.OHMATE_PREVIEW_CLICK_Y);
  if (Number.isFinite(x) && Number.isFinite(y)) {
    await host('preview-click', { x, y });
    await new Promise(resolve => setTimeout(resolve, 500));
    capture.after = await screenshot('after-click', expectedPath);
  }
  const result = { status: 'native-loaded', capture, observations,
    limitation: 'Native Preview FINISHED and real JCEF pixels; method result requires visual review. Not an IME or device test.' };
  const output = path.join(folder, `${prefix}-result.json`);
  await fs.writeFile(output, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ status: result.status, output, capture }));
} catch (error) {
  await fs.writeFile(path.join(folder, `${prefix}-result.json`), JSON.stringify({
    status: 'failed', capture, observations, error: error.stack
  }, null, 2));
  throw error;
}
