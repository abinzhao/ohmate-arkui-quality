import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { sendHost } from './host-command.mjs';
const folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation';
const project = 'project-recovery', root = path.join(folder, project);
const prefix = `commit-ui-${Date.now()}`, observations = [], cases = [];
let sequence = 0;
async function host(op, values = {}) {
  const result = await sendHost({ op, project, ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, values, result });
  assert.equal(result.status, 'completed', result.error);
  return result.data;
}
async function until(test) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const state = await host('state');
    if (test(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('COMMIT_UI_TIMEOUT');
}
const idle = () => until(s => s.taskDetails && !s.taskDetails.some(t => ['running', 'queued'].includes(t.status)));
const file = 'entry/src/main/ets/pages/Index.ets';
const original = (await fs.readFile(path.join(root, file), 'utf8')).replace(/\r\n?/g, '\n');
const high = '@Entry\n@ComponentV2\nstruct Index {\n @Local count: number = 0;\n build() { Column() { Text(this.count.toString()) } }\n update(): void { this.count = this.count; }\n}\n';
function noCommit() {
  const result = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: root });
  assert.equal(result.status, 128, '专用检查执行器不得创建任何Git提交');
}
async function config(policy) {
  const target = path.join(root, 'ohmate.config.json5');
  await fs.writeFile(target, `{commitPolicy: "${policy}"}\n`);
  await host('open', { file: 'ohmate.config.json5' });
  await host('edit', { file: 'ohmate.config.json5', text: `{commitPolicy: "${policy}"}\n` });
  await host('context'); await idle();
}
async function check() {
  const result = await host('native-commit-checks', { select: true });
  assert.match(result.contextKeys, /ChangesViewCommitWorkflowHandler/);
  assert.match(result.includedAfter, /Index\.ets/);
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const state = await host('state');
    if (state.windows.includes('Line Separators Warning')) {
      await host('click', { text: 'Commit As Is' }); continue;
    }
    if (state.windows.includes('Commit Check Failed')) {
      await host('state', { screenshot: true });
      await host('click', { text: 'Cancel' });
      noCommit(); return state;
    }
    if (!state.controls.includes('Running commit checks') && state.controls.includes('Commit enabled=true')) {
      noCommit(); return state;
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('COMMIT_CHECK_TIMEOUT');
}
const decoded = text => text.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)));
const failurePanel = state => decoded(state.controls.match(/FailuresDescriptionPanel: ([\s\S]*?)(?:\nLabel: By|\n: Commit)/)?.[1] ?? '');
try {
  noCommit(); await host('preferences', { automatic: false }); await host('show'); await host('commit-ui');
  await config('advisory'); await host('open', { file }); await host('edit', { file, text: high });
  let state = await check(); await idle();
  assert.ok(!failurePanel(state).includes('OHMate：'));
  state = await host('state');
  assert.ok(state.taskDetails.some(t => t.type === 'scan' && t.status === 'completed'));
  cases.push('native-selected-range-advisory-starts-current-scan-without-block');
  await config('block'); await host('open', { file }); await host('edit', { file, text: high });
  await host('scan'); await idle();
  state = await check();
  assert.match(decoded(state.controls), /OHMate：存在高风险/);
  assert.ok(state.windows.includes('Commit Check Failed'));
  await host('state', { screenshot: true });
  cases.push('native-selected-range-block-policy-high-risk-failure-visible');
  await host('edit', { file, text: original.replace("        .width('100%')\n        .width('100%')", "        .width('100%')") });
  await host('scan'); await idle();
  state = await check();
  assert.ok(!failurePanel(state).includes('OHMate：'), failurePanel(state));
  cases.push('native-current-clean-range-checks-pass-no-git-commit');
  await host('edit', { file, text: original }); await host('save'); await config('advisory'); await host('save');
  await fs.writeFile(path.join(folder, 'commit-ui-result.json'), JSON.stringify({ status: 'passed', cases, observations,
    limitations: ['仅执行真实Vcs.RunCommitChecks.Executor；未实际提交或推送',
      '宿主换行警告沿检查执行器继续并保持配置，不执行Fix and Commit'] }, null, 2));
  console.log(cases.map(c => `${c}: passed`).join('\n'));
} catch (error) {
  await fs.writeFile(path.join(folder, 'commit-ui-result.json'), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
}
