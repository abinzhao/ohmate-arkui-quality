import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const project = '/private/tmp/ohmate-device-acceptance-bxi98jxu/packages/OHMateDebugKit';
const output = '/private/tmp/ohmate-memory-20261031';
const cli = async args => (await exec('devecocli', [...args, '--device', '127.0.0.1:5555'], { cwd: project, timeout: 45000, maxBuffer: 8 * 1024 * 1024 })).stdout;
const flatten = nodes => nodes.flatMap(n => [n, ...flatten(n.children ?? [])]);
async function layout() {
  const text = await cli(['ui', 'layout', '--format', 'json', '--mode', 'simplified']);
  return flatten(JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)));
}
const before = await layout();
assert.ok(before.some(n => n.id === 'demo-counter'));
assert.ok(!before.some(n => n.id === 'ohmate.close'), 'Persisted collection activation must not automatically open a panel after restart');
let nodes = before;
const button = nodes.find(n => n.type === 'Button' && n.text === '停用采集' && n.clickable);
if (button) {
  const [l, t, r, b] = button.bounds;
  assert.ok(r - l > 20 && b - t >= 100);
  await cli(['ui', 'click', String(Math.round((l + r) / 2)), String(Math.round((t + b) / 2))]);
  nodes = await layout();
}
assert.ok(nodes.some(n => n.type === 'Button' && n.text === '启用调试'));
assert.ok(!nodes.some(n => n.id === 'ohmate.entry' || n.id === 'ohmate.close'));
assert.ok(nodes.some(n => n.text === '当前环境：local'));
assert.ok(nodes[0].bounds[2] < nodes[0].bounds[3]);
await fs.writeFile(output + '/activation-demo-cleanup.json', JSON.stringify({
  status: 'passed', scope: 'Debug Demo after official reinstall/run',
  checks: ['business-page-visible', 'persisted-collection-does-not-auto-open-panel', 'local', 'portrait', 'collection-disabled', 'no-overlay-entry-or-panel'],
  bounds: nodes[0].bounds, normalUserIdeRestarted: false
}, null, 2));
console.log('Debug Demo restored: local, portrait, collection disabled.');
