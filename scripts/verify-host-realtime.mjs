import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sendHost } from './host-command.mjs';

const folder = process.env.OHMATE_HOST_OUTPUT, root = process.env.OHMATE_HOST_PROJECT;
assert.ok(folder && root && (await fs.realpath(root)).startsWith(await fs.realpath(folder) + path.sep));
const file = 'entry/src/main/ets/pages/Index.ets';
const disk = await fs.readFile(path.join(root, file));
const original = disk.toString('utf8').replace(/\r\n?/g, '\n');
const duplicate = "        .width('100%')\n        .width('100%')";
assert.ok(original.includes(duplicate), 'Requires the known positive/negative acceptance fixture');
const clean = original.replace(duplicate, "        .width('100%')");
const prefix = `realtime-${Date.now()}`, observations = [], cases = [];
let sequence = 0;
async function host(op, values = {}) {
  const result = await sendHost({ op, project: path.basename(root), ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, result });
  assert.equal(result.status, 'completed', result.error);
  return result.data;
}
async function automatic(text, findings) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const state = await host('state');
    // Automatic scans publish to the current cache, not the manual report pane.
    if (state.document === text && state.selectedFile?.endsWith(file) &&
      state.taskDetails.some(task => task.type === 'scan' && task.status === 'completed' &&
        task.inputEligible === true && task.message === `${findings} 条风险`) &&
      !state.taskDetails.some(task => ['running', 'queued'].includes(task.status))) return state;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw Error('AUTOMATIC_SCAN_TIMEOUT');
}
const output = path.join(folder, `${prefix}-result.json`);
let result = { status: 'failed', cases, observations,
  originalDiskHash: createHash('sha256').update(disk).digest('hex') };
try {
  await host('show');
  await host('open', { file });
  await host('preferences', { automatic: true });
  await host('edit', { file, text: clean });
  await automatic(clean, 0);
  assert.equal((await host('inspect', { file })).problems, 0);
  cases.push('unsaved-document-automatic-clean-analysis');
  await host('edit', { file, text: original });
  await automatic(original, 1);
  assert.equal((await host('inspect', { file })).problems, 1);
  cases.push('automatic-duplicate-highlight-with-current-content-hash');
  const preview = await host('preview', { file });
  assert.equal(preview.before, preview.after);
  await host('fix', { file });
  await automatic(clean, 0);
  assert.equal((await host('inspect', { file })).problems, 0);
  await host('undo');
  await automatic(original, 1);
  assert.equal((await host('inspect', { file })).problems, 1);
  await host('redo');
  await automatic(clean, 0);
  assert.equal((await host('inspect', { file })).problems, 0);
  cases.push('native-safe-fix-undo-redo-trigger-automatic-recheck');
  assert.deepEqual(await fs.readFile(path.join(root, file)), disk, 'No implicit disk save');
  cases.push('original-disk-bytes-unchanged');
  result.status = 'passed';
} catch (error) {
  result.error = error.stack;
  process.exitCode = 1;
} finally {
  try {
    await host('preferences', { automatic: false });
    await host('edit', { file, text: original });
    assert.deepEqual(await fs.readFile(path.join(root, file)), disk);
  } catch (error) {
    result.cleanupError = String(error); result.status = 'failed'; process.exitCode = 1;
  }
  result.limitations = ['Isolated host Document/PSI/Inspection/Undo evidence; not foreground keyboard or IME acceptance.',
    'OHMate checks supplement native ArkTS analysis; this fixture does not prove all official Code Linter rules.'];
  await fs.writeFile(output, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ status: result.status, cases, error: result.error, output }));
}
