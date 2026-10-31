import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { sendHost } from './host-command.mjs';
const folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation';
const project = 'project-pressure', observations = [], cases = [];
const prefix = `scheduler-${Date.now()}`; let sequence = 0;
async function host(op, values = {}) {
  const result = await sendHost({ op, project, ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, values, result });
  assert.equal(result.status, 'completed', result.error); return result.data;
}
async function idle() {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const state = await host('state');
    assert.ok(state.workerQueue <= 16 && state.bridgePending <= 16 && state.waitingCount <= 128);
    if (!state.taskDetails.some(t => ['queued', 'running'].includes(t.status))) return state;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('SCHEDULER_TIMEOUT');
}
try {
  await host('preferences', { automatic: false }); await idle();
  const before = await host('state'), previous = before.lastResult?.runId;
  const discover = await host('discover-cancel');
  assert.equal(discover.visibleDuringDiscovery, true, '工程发现必须立即建立可取消任务');
  assert.equal(discover.cancelled, true);
  const after = await idle();
  assert.equal(after.lastResult?.runId, previous, '取消的发现任务不能发布迟到结果');
  assert.equal(after.taskDetails.at(-1).status, 'cancelled');
  cases.push('discovery-visible-and-cancelled-before-worker-start');
  const queue = await host('queue-cancel');
  assert.equal(queue.queuePeak, 16); assert.equal(queue.rejected, 14); assert.equal(queue.cancelled, 16);
  const released = await idle();
  assert.equal(released.workerQueue, 0); assert.equal(released.bridgePending, 0);
  assert.equal(released.lastResult?.runId, previous);
  cases.push('queue-limit-rejection-and-cancelled-work-release');
  await host('scan-project'); const finished = await idle();
  assert.equal(finished.lastResult.status, 'completed');
  assert.ok(finished.lastResult.evidence.length >= 503);
  assert.equal(finished.runningCount, 0);
  cases.push('project-scan-retry-completes-after-cancellation');
  await host('cancel');
  assert.equal((await idle()).lastResult.runId, finished.lastResult.runId);
  cases.push('cancellation-after-terminal-does-not-rewrite-completion');
  await fs.writeFile(path.join(folder, 'scheduler-result.json'), JSON.stringify({ status: 'passed', cases, observations,
    limitations: ['队列测试暂时占用真实项目worker以稳定覆盖发现前和排队阶段；未伪造Bridge结果'] }, null, 2));
  console.log(cases.map(c => `${c}: passed`).join('\n'));
} catch (error) {
  await fs.writeFile(path.join(folder, 'scheduler-result.json'), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
}
