import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sendHost } from './host-command.mjs';
const folder = process.env.OHMATE_HOST_OUTPUT;
const root = process.env.OHMATE_HOST_PROJECT;
assert.ok(folder && root && path.resolve(root).startsWith(path.resolve(folder) + path.sep));
const cases = [], observations = [], mutations = [];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const pluginZipHash = hash(await fs.readFile(new URL('../adapters/deveco/build/distributions/ohmate-deveco-plugin-0.1.0.zip', import.meta.url)));
async function host(op, values = {}) {
  const result = await sendHost({ op, project: path.basename(root), ...values }, folder);
  assert.equal(result.status, 'completed', result.error);
  // 接入计划含HAR，证据只记录状态和内容hash，完整包由发行manifest独立验证。
  observations.push({ op, status: result.status, resultHash: hash(JSON.stringify(result)) });
  return result.data;
}
async function idle() {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const state = await host('state');
    if (state.taskDetails && !state.taskDetails.some(t => ['queued', 'running'].includes(t.status))) return state;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw Error('TASK_TIMEOUT');
}
async function preview(options = {}) {
  await host('integration', options);
  const state = await idle();
  assert.equal(state.taskDetails.at(-1).status, 'completed', state.taskDetails.at(-1).message);
  return state.lastResult.data;
}
async function apply() {
  await host('apply-integration');
  const state = await idle();
  assert.equal(state.taskDetails.at(-1).status, 'completed', state.taskDetails.at(-1).message);
  mutations.push(state.taskDetails.at(-1).uiMutationMs);
}
async function contents(file) {
  await host('open', { file });
  return (await host('state')).document;
}
async function history(op) {
  await host(`${op}-start`);
  const state = await host('state');
  if (/showing=true (Undo|Redo|撤销|重做)(\n|$)/.test(state.windows))
    await host('click', { text: 'OK' });
}
try {
  await idle(); await host('preferences', { automatic: false }); await host('show'); await host('save');
  if (await fs.stat(path.join(root, '.ohmate/recovery.json')).then(() => true, () => false)) {
    await preview({ action: 'recover' }); await apply(); await host('save');
  }
  if (await fs.stat(path.join(root, '.ohmate/integration.json')).then(() => true, () => false)) {
    await preview({ action: 'remove' }); await apply(); await host('save');
  }
  const page = 'entry/src/main/ets/pages/Index.ets';
  const helper = path.join(root, 'entry/src/main/ets/ohmate/DebugKitStartup.ets');
  const files = ['hvigorfile.ts', 'entry/oh-package.json5', page];
  const original = new Map(await Promise.all(files.map(async file => [file, await fs.readFile(path.join(root, file))])));
  await host('open', { file: 'hvigorfile.ts' });
  const plan = await preview({ kitModules: ['entry'] });
  assert.equal(plan.kit.modules[0], 'entry');
  assert.equal(plan.kit.startup.status, 'planned');
  await apply();
  for (const [file, bytes] of original) assert.deepEqual(await fs.readFile(path.join(root, file)), bytes, `${file}不应静默保存`);
  const har = path.join(root, '.ohmate/ohmate-debug-kit.har');
  const harHash = hash(await fs.readFile(har));
  assert.equal(harHash, hash(await fs.readFile(new URL('../build/node/ohmate-debug-kit.har', import.meta.url))));
  assert.ok((await contents('entry/oh-package.json5')).includes('@ohmate/debug-kit'));
  assert.ok((await contents(page)).includes('this.ohmateStartup = session'));
  const helperHash = hash(await fs.readFile(helper));
  await history('undo');
  for (const [file, bytes] of original) assert.equal(await contents(file), bytes.toString().replace(/\r\n?/g, '\n'));
  await assert.rejects(fs.stat(har));
  await assert.rejects(fs.stat(helper));
  await history('redo'); await host('save');
  assert.equal(hash(await fs.readFile(har)), harHash);
  assert.equal(hash(await fs.readFile(helper)), helperHash);
  // Existing JSON5 changes live in an unsaved Document until the explicit save.
  // Snapshot the applied state here, not the pre-transaction disk content.
  const configBytes = await fs.readFile(path.join(root, 'ohmate.config.json5'));
  assert.equal((await preview()).files.length, 0);
  cases.push('native-startup-documents-unsaved-and-har-one-global-undo-redo-repeat');
  await host('open', { file: 'hvigorfile.ts' });
  await preview({ kitModules: [] }); await apply(); await host('save');
  await assert.rejects(fs.stat(har));
  await assert.rejects(fs.stat(helper));
  assert.equal(await contents(page), original.get(page).toString().replace(/\r\n?/g, '\n'));
  assert.ok((await contents('hvigorfile.ts')).includes('ohmateQuality'));
  await history('undo'); await host('save');
  assert.equal(hash(await fs.readFile(har)), harHash);
  assert.equal(hash(await fs.readFile(helper)), helperHash);
  assert.deepEqual(await fs.readFile(path.join(root, 'ohmate.config.json5')), configBytes,
    '删除后撤销必须重建配置文件，不能只更新已失效的Document');
  assert.ok((await contents('entry/oh-package.json5')).includes('@ohmate/debug-kit'));
  cases.push('native-kit-only-removal-and-undo-preserve-quality');
  await preview({ action: 'remove' }); await apply(); await host('save');
  cases.push('native-full-removal');
  let performance;
  if (process.env.OHMATE_KIT_PERFORMANCE === '1') {
    const budgetBytes = await fs.readFile(new URL('../docs/acceptance/IDE-host/performance-budget.json', import.meta.url));
    const budget = JSON.parse(budgetBytes);
    for (let n = 0; n < budget.sampleCount; n++) {
      await preview(n % 2 ? { action: 'remove' } : { kitModules: ['entry'] });
      await apply(); await host('save');
    }
    assert.ok(mutations.length >= budget.sampleCount && mutations.every(Number.isFinite));
    const p95Ms = mutations.toSorted((a, b) => a - b)[Math.ceil(mutations.length * .95) - 1];
    const maxMs = Math.max(...mutations);
    performance = { p95Ms, maxMs, budgetHash: hash(budgetBytes), samples: mutations.length,
      passed: p95Ms <= budget.limits.integrationMutationP95Ms && maxMs <= budget.limits.integrationMutationMaxMs };
    cases.push('native-har-integration-frozen-budget-sampling');
  }
  const exportName = `kit-integration-${Date.now()}.zip`;
  const exported = path.join(folder, exportName);
  await host('bundle', { file: exportName });
  await fs.writeFile(path.join(folder, 'kit-integration-result.json'), JSON.stringify({
    status: performance?.passed === false ? 'failed' : 'passed', cases, observations, mutations, performance, harHash, pluginZipHash, exported }, null, 2));
  if (performance?.passed === false) process.exitCode = 1;
  console.log(cases.join('\n'));
} catch (error) {
  await fs.writeFile(path.join(folder, 'kit-integration-result.json'), JSON.stringify({ status: 'failed', cases, observations, mutations, pluginZipHash, error: String(error) }, null, 2));
  throw error;
}
