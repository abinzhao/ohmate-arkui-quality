import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import http from 'node:http';
import { sendHost } from './host-command.mjs';
const folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation';
const root = process.env.OHMATE_HOST_PROJECT;
if (!root || !path.resolve(root).startsWith(path.resolve(folder) + path.sep)) throw Error('HOST_PROJECT_REQUIRED');
const name = path.basename(root);
const second = 'project-second';
const file = 'entry/src/main/ets/pages/Index.ets';
const observations = [], cases = [];
const prefix = `lifecycle-${Date.now()}`;
let sequence = 0;
async function host(op, values = {}, project = name) {
  const result = await sendHost({ op, ...values, project, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, project, values, result });
  assert.equal(result.status, 'completed', JSON.stringify(result).slice(0, 500));
  return result.data;
}
async function until(predicate, project = name) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const state = await host('state', {}, project);
    if (predicate(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('HOST_STATE_TIMEOUT');
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { if (e.code === 'ESRCH') return false; throw e; } };
let received = false;
// 延迟协议响应仅用于取消/进程故障测试，不计算模型质量或产品验收指标。
const server = http.createServer((req, res) => {
  req.resume(); received = true;
  const timer = setTimeout(() => { res.writeHead(200); res.end('{"choices":[]}'); }, 10000);
  res.on('close', () => clearTimeout(timer));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const endpoint = `http://127.0.0.1:${server.address().port}/v1`;
try {
  await host('preferences', { automatic: false });
  await host('show'); await until(s => s.contentCount === 1);
  await host('tab', { text: '结果' }); await host('open', { file });
  const original = (await fs.readFile(path.join(root, file), 'utf8')).replace(/\r\n?/g, '\n');
  await host('ui', { reference: '@ 文件' });
  await host('edit', { file, text: original + '\n// reference changed\n' });
  const before = (await host('state')).tasks;
  await host('command', { text: '/scan current' });
  const stale = await host('state');
  assert.match(stale.ui.error, /引用文件已变化/); assert.equal(stale.tasks, before);
  await host('ui', { reference: '移除引用' });
  await host('command', { text: '/unknown' });
  const unknown = await host('state');
  assert.match(unknown.ui.error, /支持 \/scan \[current\|project\]/);
  assert.equal(unknown.tasks, before, '未知命令只能显示已声明命令，不能创建任务');
  await host('edit', { file, text: original }); await host('save');
  cases.push('native-file-reference-stale-remove-and-unknown-command');
  await host('preferences', { automatic: false, endpoint, model: 'lifecycle-protocol-fixture' });
  await host('crash');
  await until(s => received && s.tasks.split('\n').at(-1).includes('running'));
  await host('cancel');
  const cancelled = await until(s => s.tasks.split('\n').at(-1).includes('cancelled'));
  assert.ok(cancelled.tasks.includes('验收 Crash · cancelled'));
  await host('scan');
  await until(s => s.lastResult?.taskType === 'scan' && !/\b(running|queued)\b/.test(s.tasks));
  assert.equal((await host('state')).lastResult.taskType, 'scan');
  cases.push('running-crash-cancellation-and-no-late-publication');
  received = false;
  await host('crash');
  await until(s => received && s.tasks.split('\n').at(-1).includes('running'));
  const killed = (await host('state')).bridgePid;
  await host('bridge-crash');
  await until(s => s.bridge === 'failed' && s.tasks.split('\n').at(-1).includes('failed'));
  assert.equal(alive(killed), false);
  await host('preferences', { automatic: false });
  await host('retry');
  const retried = await until(s => s.bridge === 'ready' && s.lastResult?.taskType === 'scan' && !/\b(running|queued)\b/.test(s.tasks));
  assert.notEqual(retried.bridgePid, killed);
  cases.push('bridge-exit-fails-task-and-explicit-retry');
  const timings = [];
  for (let i = 0; i < 20; i++) {
    const started = performance.now();
    const prior = (await host('state')).lastResult?.runId;
    await host('scan');
    await until(s => s.lastResult?.runId !== prior && s.lastResult?.status === 'completed' && !/\b(running|queued)\b/.test(s.tasks));
    timings.push(performance.now() - started);
    await host('inspect', { file });
  }
  const p95 = timings.toSorted((a, b) => a - b)[Math.ceil(timings.length * .95) - 1];
  cases.push('twenty-real-bridge-file-scans');
  await host('theme', { dark: false, screenshot: true });
  await host('theme', { dark: true, screenshot: true });
  await host('hide'); await host('show');
  cases.push('native-light-dark-and-toolwindow-reopen');
  const firstPid = (await host('state')).bridgePid;
  await fs.cp(path.resolve('tests/fixtures/OHMateIdeFixture'), path.join(folder, second), { recursive: true,
    filter: source => !source.split(path.sep).some(p => ['.idea', 'build'].includes(p)) });
  await host('open-project', {}, second);
  await until(s => s.windows.includes('MyDialog') || s.tasks !== undefined, second);
  let pending = await host('state', {}, second);
  if (pending.controls.includes("Where would you like to open")) {
    await host('click', { text: 'New Window' }, second);
    await until(s => s.windows.includes('MyDialog') || s.tasks !== undefined, second);
    pending = await host('state', {}, second);
  }
  if (pending.controls.includes('Trust Project')) await host('click', { text: 'Trust Project' }, second);
  await until(s => s.tasks !== undefined, second);
  await host('preferences', { automatic: false }, second); await host('open', { file }, second);
  await host('scan', {}, second);
  const other = await until(s => s.bridge === 'ready' && s.lastResult?.status === 'completed' && !/\b(running|queued)\b/.test(s.tasks), second);
  assert.notEqual(other.bridgePid, firstPid);
  assert.equal((await host('state')).bridgePid, firstPid);
  assert.ok(alive(firstPid));
  await host('close-project', {}, second);
  await until(() => !alive(other.bridgePid));
  assert.ok(alive(firstPid));
  cases.push('two-project-bridge-isolation-and-second-project-release');
  await host('close-project');
  await until(() => !alive(firstPid));
  await host('open-project');
  await until(s => s.tasks !== undefined);
  await until(s => s.archives >= 7);
  const reopened = await host('state');
  assert.ok(reopened.archives >= 7);
  assert.equal(reopened.cache, 0);
  assert.equal(reopened.bridge, 'stopped');
  assert.match(reopened.preferences, /automatic=false/);
  await host('show'); await host('tab', { text: '任务' }); await host('history');
  await until(s => s.ui?.status.includes('历史归档，仅供阅读'));
  cases.push('project-close-bridge-release-preferences-and-history-reopen');
  const report = { status: 'passed', cases, timingsMs: timings, scanRoundtripP95Ms: p95, observations,
    limitations: ['扫描时延包含300ms验收轮询和Swing状态采集，不是纯Core耗时',
      '主题截图需人工视觉复核', '延迟HTTP服务器仅验协议生命周期，真实模型未验', '最低宿主和独立集未验'] };
  await fs.writeFile(path.join(folder, 'lifecycle-result.json'), JSON.stringify(report, null, 2));
  console.log(cases.map(c => `${c}: passed`).join('\n'));
  console.log(`20 次文件扫描宿主往返 p95: ${p95.toFixed(1)}ms`);
} catch (error) {
  await fs.writeFile(path.join(folder, 'lifecycle-result.json'), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
} finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
