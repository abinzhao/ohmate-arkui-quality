import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { sendHost } from './host-command.mjs';
const folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation';
const root = process.env.OHMATE_HOST_PROJECT;
assert.ok(root && path.resolve(root).startsWith(path.resolve(folder) + path.sep));
const project = path.basename(root), prefix = `checks-failure-${Date.now()}`, observations = [], cases = [];
let sequence = 0;
async function host(op, values = {}) {
  const result = await sendHost({ op, project, ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, values, result });
  assert.equal(result.status, 'completed', result.error); return result.data;
}
async function until(test) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const state = await host('state');
    if (!state.taskDetails && state.controls?.includes('Trust Project')) {
      await host('click', { text: 'Trust Project' }); continue;
    }
    if (test(state)) return state;
  }
  throw Error('COMMIT_FAILURE_TIMEOUT');
}
const idle = () => until(s => s.taskDetails && !s.taskDetails.some(t => ['running', 'queued'].includes(t.status)));
const file = 'entry/src/main/ets/pages/Index.ets';
async function commit(blocked, legacy = false) {
  const start = await host('commit-check', { files: [file], legacy });
  if (legacy) assert.equal(start.decision, blocked ? 'CANCEL' : 'COMMIT');
  else assert.equal((await until(s => s.commit?.status === 'completed')).commit.blocked, blocked);
}
const source = (await fs.readFile(path.join(root, file), 'utf8')).replace(/\r\n?/g, '\n');
const config = (await fs.readFile(path.join(root, 'ohmate.config.json5'), 'utf8')).replace(/\r\n?/g, '\n');
try {
  await idle(); await host('preferences', { automatic: false }); await host('show');
  await host('open', { file: 'ohmate.config.json5' }); await host('edit', { file: 'ohmate.config.json5', text: '{commitPolicy:"block"}\n' });
  await host('context'); await idle();
  await host('open', { file }); await host('edit', { file, text: '@Entry\n@ComponentV2\nstruct Index { build() { Column( }\n' });
  await host('scan'); const incomplete = await idle();
  assert.equal(incomplete.lastResult.status, 'incomplete');
  await commit(true); await commit(true, true); await idle();
  cases.push('invalid-arkts-incomplete-blocks-async-and-legacy-commit');
  await host('preferences', { node: path.join(folder, 'does-not-exist/node'), automatic: false });
  await commit(true);
  const failed = await host('state');
  assert.match(failed.commit.message, /无法确定提交策略/);
  assert.equal(failed.bridge, 'failed');
  cases.push('missing-node-bridge-failure-visible-and-no-false-commit-pass');
  // 版本查询真实执行；仅把真正Bridge进程启动延迟2秒，稳定验证原生协程取消。
  const wrapper = path.join(folder, 'delayed-real-node.sh');
  assert.ok(!process.execPath.includes("'"));
  await fs.writeFile(wrapper, `#!/bin/sh\nif [ "$1" != "--version" ]; then /bin/sleep 2; fi\nexec '${process.execPath}' "$@"\n`, { mode: 0o700 });
  await host('preferences', { node: wrapper, automatic: false });
  await host('commit-check', { files: [file] });
  await until(s => s.commit?.status === 'running' && s.bridgePending > 0);
  await host('commit-cancel');
  const cancelled = await until(s => s.commit?.status === 'cancelled');
  assert.equal(cancelled.bridgePending, 0);
  // 迟到启动及后续请求不能把取消检查改成通过。
  await host('preferences', { automatic: false });
  await host('open', { file }); await host('edit', { file, text: source });
  await host('context'); await idle(); await host('scan'); await idle();
  assert.equal((await host('state')).commit.status, 'cancelled');
  cases.push('real-bridge-pending-async-commit-cancel-and-no-late-pass');
  await commit(false); await commit(false, true);
  const healthy = await host('state');
  assert.match(healthy.preferences, /endpoint=,/);
  cases.push('retry-normal-input-commits-without-model-or-source-save');
  await host('open', { file: 'ohmate.config.json5' }); await host('edit', { file: 'ohmate.config.json5', text: config });
  await host('open', { file }); await host('edit', { file, text: source }); await host('save');
  await fs.writeFile(path.join(folder, 'check-failures-result.json'), JSON.stringify({ status: 'passed', cases, observations,
    limitations: ['提交异常调用真实CommitCheck与legacy扩展；正常advisory/block的真实面板另见commit-ui-result.json',
      '测试未执行Git提交；2秒延迟只用于制造真实Bridge请求待处理窗口，不代替分析进程'] }, null, 2));
  console.log(cases.map(c => `${c}: passed`).join('\n'));
} catch (error) {
  await fs.writeFile(path.join(folder, 'check-failures-result.json'), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
}
