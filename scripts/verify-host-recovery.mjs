import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { sendHost } from './host-command.mjs';
const phase = process.argv[2];
assert.ok(['interrupt', 'observe', 'recover'].includes(phase), '指定interrupt、observe或recover');
const folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation';
const project = 'project-recovery', root = path.join(folder, project), observations = [], cases = [];
const prefix = `recovery-${Date.now()}`; let sequence = 0;
async function host(op, values = {}) {
  const result = await sendHost({ op, project, ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, values, result });
  assert.equal(result.status, 'completed', result.error); return result.data;
}
async function idle() {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const state = await host('state');
    if (state.taskDetails && !state.taskDetails.some(t => ['queued', 'running'].includes(t.status))) return state;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('RECOVERY_TIMEOUT');
}
const file = path.join(root, 'hvigorfile.ts'), journal = path.join(root, '.ohmate/recovery.json');
try {
  if (phase !== 'observe') {
    await idle(); await host('preferences', { automatic: false }); await host('show');
    await host('open', { file: 'hvigorfile.ts' });
  }
  if (phase === 'observe') {
    const exit = JSON.parse(await fs.readFile(path.join(folder, 'integration-process-exit.json'), 'utf8'));
    assert.throws(() => process.kill(exit.pid, 0), /ESRCH/);
    const pending = JSON.parse(await fs.readFile(journal, 'utf8'));
    assert.equal(await fs.readFile(path.join(root, '.ohmate/hvigor-plugin.cjs'), 'utf8'),
      pending.files.find(f => f.path === '.ohmate/hvigor-plugin.cjs').newText);
    await assert.rejects(fs.stat(path.join(root, '.ohmate/integration.json')), /ENOENT/);
    assert.equal(await fs.readFile(file, 'utf8'), await fs.readFile(path.join(folder, 'recovery-original.txt'), 'utf8'));
    cases.push('actual-process-exit-and-persisted-partial-transaction-observed');
  }
  if (phase === 'interrupt') {
    const original = await fs.readFile(file, 'utf8');
    await fs.writeFile(path.join(folder, 'recovery-original.txt'), original);
    await host('context'); await idle(); await host('integration'); const preview = await idle();
    assert.equal(preview.lastResult.status, 'completed');
    await host('arm-integration-exit');
    const request = sendHost({ op: 'apply-integration', project, id: `${prefix}-exit` }, folder).catch(error => String(error));
    const deadline = Date.now() + 20000;
    let marker;
    while (Date.now() < deadline) {
      marker = await fs.readFile(path.join(folder, 'integration-process-exit.json'), 'utf8').catch(() => null);
      if (marker) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(marker, '真实进程必须在包写入后中断');
    const exit = JSON.parse(marker);
    const exitDeadline = Date.now() + 5000;
    while (Date.now() < exitDeadline) {
      try { process.kill(exit.pid, 0); } catch { break; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.throws(() => process.kill(exit.pid, 0), /ESRCH/);
    const pending = JSON.parse(await fs.readFile(journal, 'utf8'));
    assert.equal(await fs.readFile(path.join(root, '.ohmate/hvigor-plugin.cjs'), 'utf8'),
      pending.files.find(f => f.path === '.ohmate/hvigor-plugin.cjs').newText);
    await assert.rejects(fs.stat(path.join(root, '.ohmate/integration.json')), /ENOENT/);
    assert.equal(await fs.readFile(file, 'utf8'), original, '未保存源码不会因中断落盘');
    const response = await request; assert.equal(typeof response, 'string'); assert.match(response, /HOST_TIMEOUT/);
    cases.push('actual-process-exit-between-managed-package-and-record');
  } else if (phase === 'recover') {
    const original = await fs.readFile(path.join(folder, 'recovery-original.txt'), 'utf8');
    assert.ok(await fs.stat(journal));
    await host('integration'); let state = await idle();
    assert.equal(state.taskDetails.at(-1).status, 'failed');
    assert.match(state.taskDetails.at(-1).message, /RECOVERY/);
    await host('integration', { action: 'recover' }); state = await idle();
    assert.equal(state.lastResult.status, 'completed');
    await host('apply-integration');
    await idle();
    await assert.rejects(fs.stat(journal), /ENOENT/);
    await assert.rejects(fs.stat(path.join(root, '.ohmate/hvigor-plugin.cjs')), /ENOENT/);
    assert.equal(await fs.readFile(file, 'utf8'), original);
    cases.push('reopen-refuses-new-integration-until-real-journal-restored');
    await host('integration'); await idle(); await host('apply-integration'); await idle(); await host('save');
    await host('context'); await idle(); await host('build'); state = await idle();
    assert.equal(state.taskDetails.at(-1).status, 'completed');
    assert.ok(await fs.stat(path.join(root, '.ohmate/integration.json')));
    await host('state', { screenshot: true });
    cases.push('reapply-after-recovery-and-real-hvigor-build');
  }
  await fs.writeFile(path.join(folder, `recovery-${phase}-result.json`), JSON.stringify({ status: 'passed', cases, observations,
    limitations: ['测试只终止明确隔离宿主；真实进程退出不代表物理断电磁盘耐久性测试'] }, null, 2));
  console.log(cases.map(c => `${c}: passed`).join('\n'));
} catch (error) {
  await fs.writeFile(path.join(folder, `recovery-${phase}-result.json`), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
}
