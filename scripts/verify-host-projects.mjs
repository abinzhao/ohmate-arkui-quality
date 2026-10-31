import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { sendHost } from './host-command.mjs';
const folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation';
const first = path.basename(process.env.OHMATE_HOST_PROJECT ?? '');
if (!first.startsWith('project-')) throw Error('HOST_PROJECT_REQUIRED');
const second = 'project-second';
const observations = [], cases = [];
let sequence = 0;
const prefix = `projects-${Date.now()}`;
async function host(op, project = first, values = {}) {
  const result = await sendHost({ op, project, ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, project, values, result });
  assert.equal(result.status, 'completed', result.error);
  return result.data;
}
async function until(test, project = first) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const state = await host('state', project);
    if (test(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('PROJECT_STATE_TIMEOUT');
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { if (e.code === 'ESRCH') return false; throw e; } };
try {
  const firstPid = (await host('state')).bridgePid;
  assert.ok(firstPid);
  await host('preferences', second, { automatic: false });
  await host('open', second, { file: 'entry/src/main/ets/pages/Index.ets' });
  await host('scan', second);
  const other = await until(s => s.bridge === 'ready' && s.lastResult?.status === 'completed' &&
    !/\b(running|queued)\b/.test(s.tasks), second);
  assert.notEqual(other.bridgePid, firstPid);
  assert.equal((await host('state')).bridgePid, firstPid);
  await host('close-project', second);
  await until(() => !alive(other.bridgePid));
  assert.ok(alive(firstPid));
  cases.push('two-project-bridge-isolation-and-second-project-release');
  await host('close-project');
  await until(() => !alive(firstPid));
  await host('open-project');
  const pending = await until(s => s.tasks !== undefined || s.controls.includes('Trust Project'));
  if (pending.controls.includes('Trust Project')) await host('click', first, { text: 'Trust Project' });
  await until(s => s.tasks !== undefined);
  await until(s => s.controls.includes('Sync project finished'));
  const reopened = await host('state');
  assert.ok(reopened.archives >= 7);
  assert.equal(reopened.cache, 0);
  assert.equal(reopened.bridge, 'stopped');
  assert.match(reopened.preferences, /automatic=false/);
  await host('show'); await host('tab', first, { text: '任务' }); await host('history');
  await until(s => s.controls.includes('历史归档，不能满足当前检查'));
  cases.push('project-close-bridge-release-preferences-and-history-reopen');
  await fs.writeFile(path.join(folder, 'projects-result.json'), JSON.stringify({ status: 'passed', cases, observations }, null, 2));
  console.log(cases.map(c => `${c}: passed`).join('\n'));
} catch (error) {
  await fs.writeFile(path.join(folder, 'projects-result.json'), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
}
