import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { sendHost } from './host-command.mjs';
const folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation';
const root = process.env.OHMATE_HOST_PROJECT;
if (!root || !path.resolve(root).startsWith(path.resolve(folder) + path.sep)) throw Error('HOST_PROJECT_REQUIRED');
const project = path.basename(root), file = 'entry/src/main/ets/pages/Index.ets';
const prefix = `edges-${Date.now()}`, observations = [], cases = [];
let sequence = 0;
async function host(op, values = {}, failed = false) {
  const result = await sendHost({ op, project, ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, values, result });
  assert.equal(result.status, failed ? 'failed' : 'completed', result.error);
  return failed ? result : result.data;
}
async function until(test) {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    const state = await host('state');
    if (test(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('HOST_EDGE_TIMEOUT');
}
const idle = type => until(s => s.taskDetails && !s.taskDetails.some(t => ['queued', 'running'].includes(t.status)) &&
  (!type || s.lastResult?.taskType === type));
const original = (await fs.readFile(path.resolve('tests/fixtures/OHMateIdeFixture', file), 'utf8')).replace(/\r\n?/g, '\n');
const high = "@Entry\n@ComponentV2\nstruct Index {\n @Local count: number = 0;\n build() { Column() { Text(this.count.toString()) } }\n update(): void { this.count = this.count; }\n}\n";
async function config(policy) {
  await host('edit', { file: 'ohmate.config.json5', text: `{commitPolicy: "${policy}"}\n` });
  await host('context'); await idle('context');
}
async function scan(text) {
  await host('open', { file }); await host('edit', { file, text });
  await host('scan'); return idle('scan');
}
async function commit(blocked, legacy = false, files = [file]) {
  const r = await host('commit-check', { files, legacy });
  if (legacy) assert.equal(r.decision, blocked ? 'CANCEL' : 'COMMIT');
  else assert.equal((await until(s => s.commit?.status === 'completed')).commit.blocked, blocked);
}
async function confirm() {
  const state = await until(s => s.visibleButtons?.some(b => ['确定', 'OK'].includes(b.text) && b.enabled));
  await host('click', { text: state.visibleButtons.find(b => ['确定', 'OK'].includes(b.text) && b.enabled).text });
}
try {
  await until(s => s.tasks !== undefined);
  await host('preferences', { automatic: false }); await host('show');
  await until(s => s.contentCount === 1);
  await config('advisory'); await scan(high);
  await commit(false); await commit(false, true);
  await config('block'); await scan(high);
  await commit(true); await commit(true, true);
  await scan(original);
  await commit(false); await commit(false, true);
  await host('edit', { file, text: original + '\n// changed before commit\n' });
  await commit(true);
  await idle('scan'); await commit(false);
  await commit(false, false, ['AGENTS.md']);
  cases.push('native-async-and-legacy-commit-advisory-block-stale-and-scope');
  await host('tab', { text: '结果' }); await scan(original); await host('navigate-key');
  assert.ok((await host('state')).selectedFile.endsWith(file));
  await host('preview', { file });
  await host('edit', { file, text: original + '\n// after preview\n' });
  await host('stale-fix', { file });
  assert.equal((await host('state')).document, original + '\n// after preview\n');
  cases.push('keyboard-finding-navigation-and-stale-fix-rejection');
  await host('open', { file: 'hvigorfile.ts' });
  const hvigor = (await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8')).replace(/\r\n?/g, '\n');
  await host('integration');
  assert.equal((await idle('integration')).lastResult.data.files.length, 0);
  await host('edit', { file: 'hvigorfile.ts', text: hvigor.replace('OHMate managed 0.1.0', 'OHMate user changed') });
  await host('integration');
  const conflict = await idle();
  assert.equal(conflict.taskDetails.at(-1).status, 'failed');
  assert.match(conflict.taskDetails.at(-1).message, /CONFLICT/);
  assert.equal((await host('state')).document, hvigor.replace('OHMate managed 0.1.0', 'OHMate user changed'));
  await host('edit', { file: 'hvigorfile.ts', text: hvigor });
  await host('integration', { action: 'remove' }); const oldPlan = (await idle('integration')).lastResult.data;
  await host('edit', { file: 'hvigorfile.ts', text: hvigor + '\n// preview changed\n' });
  assert.match((await host('apply-integration', { plan: oldPlan }, true)).error, /STALE/);
  assert.equal(await fs.stat(path.join(root, '.ohmate/recovery.json')).then(() => true, () => false), false);
  await host('edit', { file: 'hvigorfile.ts', text: hvigor });
  await host('integration', { action: 'remove' }); await idle('integration');
  await host('apply-integration');
  await idle();
  assert.equal(await fs.stat(path.join(root, '.ohmate/integration.json')).then(() => true, () => false), false);
  await host('undo'); await host('redo'); await host('save');
  assert.ok(!(await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8')).includes('ohmateQuality'));
  await host('integration'); const reapply = await idle('integration');
  assert.equal(reapply.lastResult.data.files.length, 3);
  await host('apply-integration'); await idle(); await host('save');
  cases.push('native-repeat-remove-undo-redo-reapply-and-conflict-preservation');
  await scan(high); await host('context'); await idle('context');
  await host('build'); const unsaved = await idle();
  assert.match(unsaved.taskDetails.at(-1).message, /未保存/); assert.equal(unsaved.taskDetails.at(-1).status, 'failed');
  await host('save'); await host('context'); await idle('context');
  await host('build'); const blocked = await idle();
  assert.equal(blocked.taskDetails.at(-1).status, 'failed');
  assert.match(blocked.taskDetails.at(-1).message, /Failed ::ohmateScan/);
  assert.match(blocked.taskDetails.at(-1).message, /QUALITY: completed，1 条风险/);
  assert.ok(!blocked.taskDetails.at(-1).message.includes('CompileArkTS'));
  await scan(original.replace("        .width('100%')\n        .width('100%')", "        .width('100%')"));
  await host('save'); await host('context'); await idle('context');
  await host('build'); await until(s => s.taskDetails.at(-1).status === 'running');
  await host('cancel'); assert.equal((await idle()).taskDetails.at(-1).status, 'cancelled');
  await host('build'); await until(s => s.taskDetails.at(-1).status === 'running');
  await host('edit', { file, text: (await host('state')).document + '\n// changed during build\n' });
  const staleBuild = await idle();
  assert.equal(staleBuild.taskDetails.at(-1).status, 'incomplete', staleBuild.taskDetails.at(-1).message);
  await host('save');
  cases.push('native-build-unsaved-high-risk-cancel-and-input-change');
  await host('crash'); await idle('crash'); await host('tab', { text: 'Evidence', screenshot: true });
  await host('open-dialog', { text: '@ Evidence' });
  await until(s => s.windows.includes('Evidence'));
  await confirm();
  await host('scan'); await idle('scan');
  assert.match((await host('state')).ui.reference, /Evidence 引用已失效/);
  await host('ui', { reference: '移除引用' });
  await host('crash'); await idle('crash');
  await host('open-dialog', { text: 'Crash 源码' }); await until(s => s.windows.includes('Crash 源码'));
  await confirm();
  assert.ok((await host('state')).selectedFile.endsWith(file));
  for (const format of ['json', 'md', 'html']) await host('export', { format });
  const exported = JSON.parse(await fs.readFile(path.join(folder, 'export.json'), 'utf8'));
  assert.equal(exported.taskType, 'crash'); assert.equal(exported.status, 'incomplete');
  cases.push('native-evidence-stale-crash-source-and-report-export');
  await host('settings-values', { node: '', endpoint: 'https://example.com/v1', model: 'invalid', save: true });
  assert.match((await host('state')).ui.settingsError, /只允许/);
  assert.match((await host('state')).preferences, /endpoint=,/);
  await host('settings-values', { node: '', endpoint: '', model: '', save: true });
  await host('click', { name: 'ohmate.settings-back' });
  cases.push('native-settings-page-rejects-remote-model');
  const width = (await host('state')).toolWidth;
  await host('layout', { delta: 360 - width }); await host('state', { screenshot: true });
  const narrow = await host('state');
  assert.ok(narrow.toolWidth <= 400, `tool width ${narrow.toolWidth}`);
  await host('command', { text: '/context' }); await idle('context');
  await host('layout', { delta: width - narrow.toolWidth });
  const before = (await host('state')).subscriptions;
  await host('drop-content');
  assert.equal((await host('state')).subscriptions, before - 1);
  cases.push('native-narrow-command-and-content-subscription-disposal');
  await fs.writeFile(path.join(folder, 'edges-result.json'), JSON.stringify({ status: 'passed', cases, observations,
    limitations: ['Commit使用原生回调，测试范围由接口提供，未实际提交或验VCS提交UI',
      '未配置真实模型；未取得独立集；最低宿主未验', '未覆盖断电和Undo/Redo中途进程崩溃'] }, null, 2));
  console.log(cases.map(c => `${c}: passed`).join('\n'));
} catch (error) {
  await fs.writeFile(path.join(folder, 'edges-result.json'), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
}
