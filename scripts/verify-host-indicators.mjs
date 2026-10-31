import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { sendHost } from './host-command.mjs';
const folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation';
const project = 'project-pressure', file = 'entry/src/main/ets/pages/Index.ets';
const root = path.join(folder, project), observations = [], cases = [];
const prefix = `indicators-${Date.now()}`; let sequence = 0;
async function host(op, values = {}) {
  const result = await sendHost({ op, project, ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, values, result });
  assert.equal(result.status, 'completed', result.error); return result.data;
}
async function until(test) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const state = await host('state');
    if (test(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('INDICATORS_TIMEOUT');
}
const idle = () => until(s => !s.taskDetails.some(t => ['queued', 'running'].includes(t.status)));
const profile = path.join(root, 'build-profile.json5');
const original = await fs.readFile(profile, 'utf8');
try {
  await host('preferences', { automatic: false }); await host('show'); await host('open', { file });
  await host('scan'); const scan = await idle();
  const text = scan.document;
  assert.match((await host('project-marker', { file })).location, /OHMate: 1 条风险/);
  assert.match((await host('project-marker', { file: 'entry' })).location, /OHMate: 1 条风险/);
  await host('edit', { file, text: text + '\n// invalidate marker\n' });
  assert.equal((await host('project-marker', { file })).location, null);
  assert.equal((await host('project-marker', { file: 'entry' })).location, null);
  await host('edit', { file, text }); await host('scan'); await idle();
  assert.match((await host('project-marker', { file })).location, /OHMate: 1 条风险/);
  cases.push('file-and-module-current-marker-invalidates-and-refreshes');
  await fs.writeFile(profile, original.replace('"products": [', '"products": [{"name":"alternate","compatibleSdkVersion":"26.0.0",' +
    '"targetSdkVersion":"26.0.0","runtimeOS":"HarmonyOS"},').replace('"applyToProducts": [', '"applyToProducts": ["alternate",'));
  await host('open', { file: 'build-profile.json5' }); await host('context'); await idle();
  await host('open-dialog', { text: '产品' });
  await until(s => s.windows.includes('OHMate 产品'));
  await host('dialog-values', { title: 'OHMate 产品', choice: 'alternate' });
  await host('click', { text: '确定' });
  const selected = await idle();
  assert.match(selected.preferences, /product=alternate/); assert.equal(selected.cache, 0);
  assert.ok(selected.projectContext.products.some(p => p.name === 'alternate'));
  await host('open', { file }); await host('scan'); const alternate = await idle();
  assert.equal(alternate.lastResult.environment.product, 'alternate');
  const runId = alternate.lastResult.runId;
  await host('select-product', { product: 'default' }); const reset = await idle();
  assert.equal(reset.cache, 0); assert.match(reset.preferences, /product=default/);
  await host('scan'); const next = await idle();
  assert.equal(next.lastResult.environment.product, 'default'); assert.notEqual(next.lastResult.runId, runId);
  await host('state', { screenshot: true });
  cases.push('native-product-dialog-invalidates-cache-and-rebuilds-input-identity');
  await fs.writeFile(path.join(folder, 'indicators-result.json'), JSON.stringify({ status: 'passed', cases, observations,
    limitations: ['装饰器直接使用真实PsiFileNode/PsiDirectoryNode；工程树虚拟异步展开另存观察，不等同全树截图验收'] }, null, 2));
  console.log(cases.map(c => `${c}: passed`).join('\n'));
} catch (error) {
  await fs.writeFile(path.join(folder, 'indicators-result.json'), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
} finally {
  await fs.writeFile(profile, original);
  await host('open', { file: 'build-profile.json5' });
}
