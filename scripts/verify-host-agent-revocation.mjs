import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { sendHost } from './host-command.mjs';

const folder = process.env.OHMATE_HOST_OUTPUT, root = process.env.OHMATE_HOST_PROJECT;
assert.ok(folder && root && path.resolve(root).startsWith(path.resolve(folder) + path.sep));
const prefix = `agent-revocation-${Date.now()}`, cases = [], observations = [];
const cli = path.join(folder, `${prefix}-cli`), journal = `${cli}.jsonl`;
let sequence = 0;
async function host(op, values = {}) {
  const result = await sendHost({ op, project: path.basename(root), ...values, id: `${prefix}-${++sequence}` }, folder);
  assert.equal(result.status, 'completed', result.error);
  const data = result.data;
  observations.push({ op, tasks: data.taskDetails, preferences: data.preferences, at: Date.now() });
  return data;
}
async function until(test, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const state = await host('state');
    if (await test(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('HOST_STATE_TIMEOUT');
}
async function starts() {
  return (await fs.readFile(journal, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(JSON.parse);
}
await fs.writeFile(cli, `#!${process.execPath}
const fs = require('node:fs');
process.stdin.resume();
process.stdin.on('end', () => {
  fs.appendFileSync(${JSON.stringify(journal)}, JSON.stringify({pid:process.pid, at:Date.now()})+'\\n');
  setInterval(() => {}, 1000);
});
`);
await fs.chmod(cli, 0o700);
try {
  await host('show');
  await host('preferences', { automatic: false });
  await host('ui', { page: 'settings', settingsSection: 'models' });
  await host('open-dialog', { name: 'ohmate.settings-trae-edit', text: '配置 CLI' });
  let state = await until(s => s.visibleButtons.some(b => b.name === 'ohmate.settings-dialog-confirm'));
  const title = state.ui.locale.startsWith('zh') ? 'TRAE CLI 测试通道' : 'TRAE CLI test provider';
  await host('dialog-values', { title, fields: [cli, 'revocation-protocol-fixture'] });
  await host('click', { name: 'ohmate.settings-dialog-confirm' });
  await host('settings-values', { traeEnabled: true });
  await host('click', { name: 'ohmate.settings-trae-test' });
  await until(async () => (await starts()).length === 1);
  const pid = (await starts())[0].pid;
  await host('settings-values', { traeEnabled: false });
  state = await until(s => s.taskDetails.at(-1)?.status === 'cancelled');
  await until(() => { try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } });
  assert.match(state.preferences, /traeEnabled=false/);
  cases.push('opt-out-cancels-running-cli-process');
  await host('ui', { page: 'result', taskIndex: state.taskDetails.length - 1, retry: true });
  state = await until(async s => ['failed', 'completed'].includes(s.taskDetails.at(-1)?.status) || (await starts()).length > 1);
  assert.equal((await starts()).length, 1, '关闭通道后重试旧连接测试不得启动CLI');
  assert.equal(state.taskDetails.at(-1).status, 'failed');
  assert.match(state.taskDetails.at(-1).message, /TRAE_DISABLED/);
  cases.push('retry-rechecks-current-opt-in-before-start');
  await host('ui', { page: 'settings', settingsSection: 'models' });
  await host('settings-values', { traeEnabled: true });
  await host('click', { name: 'ohmate.settings-trae-test' });
  await until(async () => (await starts()).length === 2);
  await host('settings-values', { traeEnabled: false });
  await until(s => s.taskDetails.at(-1)?.status === 'cancelled');
  cases.push('explicit-reenable-allows-new-request');
  await fs.writeFile(path.join(folder, `${prefix}-result.json`), JSON.stringify({ status: 'passed', cases, observations,
    limitations: ['本地CLI协议fixture用于进程取消与设置撤销，不代表真实模型质量。'] }, null, 2));
  console.log(JSON.stringify({ status: 'passed', cases, result: path.join(folder, `${prefix}-result.json`) }));
} catch (error) {
  await fs.writeFile(path.join(folder, `${prefix}-result.json`), JSON.stringify({ status: 'failed', cases,
    error: String(error), observations }, null, 2));
  throw error;
} finally {
  await host('cancel').catch(() => {});
  await host('preferences', { automatic: false }).catch(() => {});
}
