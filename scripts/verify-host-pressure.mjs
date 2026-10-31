import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { sendHost } from './host-command.mjs';
const folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation';
const project = 'project-pressure', file = 'entry/src/main/ets/pages/Index.ets';
const root = path.join(folder, project), observations = [], cases = [];
const prefix = `pressure-${Date.now()}`; let sequence = 0;
async function host(op, values = {}) {
  const result = await sendHost({ op, project, ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, values, result });
  assert.equal(result.status, 'completed', result.error); return result.data;
}
async function until(test) {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    const state = await host('state');
    assert.ok((state.workerQueue ?? 0) <= 16); assert.ok((state.bridgePending ?? 0) <= 16);
    assert.ok((state.waitingCount ?? 0) <= 128);
    if (test(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('PRESSURE_TIMEOUT');
}
const idle = () => until(s => s.taskDetails && !s.taskDetails.some(t => ['queued', 'running'].includes(t.status)));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { if (e.code === 'ESRCH') return false; throw e; } };
try {
  await until(s => s.taskDetails !== undefined);
  await host('preferences', { automatic: false }); await host('show'); await host('open', { file });
  await host('scan-project'); await idle();
  const initial = await host('gc');
  const durations = [];
  for (let n = 0; n < 5; n++) {
    const started = performance.now(); await host('scan-project');
    const result = await idle();
    assert.equal(result.lastResult.status, 'completed');
    assert.ok(result.lastResult.evidence.length >= 503);
    assert.ok(result.cache >= 503 && result.cache <= 5000);
    durations.push(performance.now() - started);
  }
  const projectFiles = (await host('state')).lastResult.evidence.length;
  cases.push('five-real-fixed-project-scans');
  await host('preferences', { automatic: true }); await host('open', { file });
  const count = (await host('state')).taskDetails.length;
  const burst = await host('edit-burst', { file, count: 100 });
  const finished = await until(s => s.cache === 1 && s.taskDetails.length > count &&
    !s.taskDetails.some(t => ['queued', 'running'].includes(t.status)));
  assert.equal(finished.document, burst.after);
  assert.equal((await host('inspect', { file })).problems, 1, '最新自动输入必须有有效Inspection缓存');
  assert.ok(finished.taskDetails.length - count <= 2, '连续编辑必须合并成最新待分析输入');
  assert.equal(finished.waitingCount, 0); assert.equal(finished.runningCount, 0);
  cases.push('hundred-document-edits-coalesced-to-latest-input');
  await host('preferences', { automatic: false });
  for (let n = 0; n < 110; n++) { await host('context'); await idle(); }
  assert.equal((await host('state')).taskDetails.length, 100);
  cases.push('context-and-scan-history-bounded-at-100');
  const beforeClose = await host('gc');
  const bridgePid = beforeClose.bridgePid;
  await host('close-project');
  await until(() => !alive(bridgePid));
  cases.push('pressure-project-close-releases-owned-bridge');
  const sorted = durations.toSorted((a, b) => a - b);
  const report = { status: 'passed', cases, observations,
    projectFiles, projectRoundtripMs: durations, projectP95Ms: sorted.at(-1),
    hostHeapBeforeBytes: initial.memoryBytes, hostHeapAfterGcBytes: beforeClose.memoryBytes,
    burstEdtMs: observations.find(s => s.op === 'edit-burst').result.edtMs,
    limitations: ['固定500辅助方法加3源文件为开发压力输入，未代表真实大型业务工程',
      '时延包含300ms轮询；堆内存是整个宿主，不是插件独占；未冻结产品性能预算',
      '100次编辑在一个EDT测试调用中产生，耗时不等同单次键盘回调', '模型资源未验'] };
  await fs.writeFile(path.join(folder, 'pressure-result.json'), JSON.stringify(report, null, 2));
  console.log(cases.map(c => `${c}: passed`).join('\n'));
  console.log(`${projectFiles}文件工程扫描往返p95 ${report.projectP95Ms.toFixed(1)}ms`);
} catch (error) {
  await fs.writeFile(path.join(folder, 'pressure-result.json'), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
}
