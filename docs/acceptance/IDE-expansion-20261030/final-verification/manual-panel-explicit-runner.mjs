import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const project = '/private/tmp/ohmate-device-acceptance-bxi98jxu/packages/OHMateDebugKit';
const output = '/private/tmp/ohmate-memory-20261031';
const result = { status: 'incomplete', cases: [], limitations: ['API26 phone emulator; not foreground desktop keyboard evidence.'] };
const cli = async args => (await exec('devecocli', args, { cwd: project, timeout: 45000, maxBuffer: 8 * 1024 * 1024 })).stdout;
const flatten = nodes => nodes.flatMap(n => [n, ...flatten(n.children ?? [])]);
async function layout(label) {
  const raw = await cli(['ui', 'layout', '--format', 'json', '--mode', 'simplified']);
  const tree = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1));
  await fs.writeFile(path.join(output, `activation-explicit-${label}.json`), JSON.stringify(tree, null, 2));
  return flatten(tree);
}
async function tap(nodes, text) {
  const buttons = nodes.filter(n => n.type === 'Button' && n.text === text && n.clickable);
  assert.equal(buttons.length, 1, 'Expected one existing Demo button: ' + text);
  const [l, t, r, b] = buttons[0].bounds;
  assert.ok(r - l > 20 && b - t >= 100);
  await cli(['ui', 'click', String(Math.round((l + r) / 2)), String(Math.round((t + b) / 2))]);
}
async function sourceHash() {
  const rows = [];
  async function visit(relative) {
    const file = path.join(project, relative), stat = await fs.lstat(file);
    assert.ok(!stat.isSymbolicLink());
    if (stat.isDirectory()) {
      for (const name of (await fs.readdir(file)).sort()) if (name !== '.DS_Store' && !name.startsWith('._')) await visit(path.join(relative, name));
    } else rows.push([relative, createHash('sha256').update(await fs.readFile(file)).digest('hex')]);
  }
  for (const name of ['debugkit/Index.ets', 'debugkit/src', 'entry/src']) await visit(name);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}
try {
  result.sourceHash = await sourceHash();
  result.signedHapHash = createHash('sha256').update(await fs.readFile(path.join(project, 'entry/build/default/outputs/default/entry-default-signed.hap'))).digest('hex');
  let nodes = await layout('before');
  assert.ok(nodes.some(n => n.text === '启用调试'));
  assert.ok(!nodes.some(n => n.id === 'ohmate.entry' || n.id === 'ohmate.close'));
  await tap(nodes, '启用调试');
  nodes = await layout('enabled');
  assert.ok(nodes.some(n => n.text === '停用采集' && n.type === 'Button'));
  assert.ok(nodes.some(n => n.id === 'ohmate.entry'));
  assert.ok(!nodes.some(n => n.id === 'ohmate.close' || n.id === 'ohmate.navigation'));
  result.cases.push('First explicit collection activation leaves native panel uncreated');
  await tap(nodes, '停用采集');
  nodes = await layout('disabled');
  assert.ok(nodes.some(n => n.id === 'demo-count-button'));
  assert.ok(!nodes.some(n => n.id === 'ohmate.entry' || n.id === 'ohmate.close'));
  result.cases.push('Disabling preserves Demo controls and removes overlay entry');
  await tap(nodes, '启用调试');
  nodes = await layout('reenabled');
  assert.ok(nodes.some(n => n.id === 'ohmate.entry'));
  assert.ok(!nodes.some(n => n.id === 'ohmate.close' || n.id === 'ohmate.navigation'));
  result.cases.push('Repeated activation does not open the panel');
  await tap(nodes, '打开面板');
  nodes = await layout('opened');
  assert.ok(nodes.some(n => n.id === 'ohmate.close'));
  assert.ok(nodes.some(n => n.id === 'ohmate.navigation'));
  result.cases.push('Existing Open panel button mounts the native panel');
  await cli(['ui', 'screenshot', '--path', path.join(output, 'activation-explicit-opened.png')]);
  const close = nodes.find(n => n.id === 'ohmate.close');
  const [l, t, r, b] = close.bounds;
  await cli(['ui', 'click', String(Math.round((l + r) / 2)), String(Math.round((t + b) / 2))]);
  nodes = await layout('closed');
  assert.ok(nodes.some(n => n.id === 'demo-counter'));
  assert.ok(!nodes.some(n => n.id === 'ohmate.close'));
  result.cases.push('Closing the native panel preserves the business page');
  await tap(nodes, '停用采集');
  nodes = await layout('stopped');
  assert.ok(nodes.some(n => n.text === '启用调试'));
  assert.ok(!nodes.some(n => n.id === 'ohmate.entry' || n.id === 'ohmate.close'));
  result.status = 'passed';
} catch (error) { result.status = 'failed'; result.error = String(error); process.exitCode = 1; }
finally {
  await fs.writeFile(path.join(output, 'activation-explicit-result.json'), JSON.stringify(result, null, 2));
  console.log(result.status + ': explicit-open');
}
