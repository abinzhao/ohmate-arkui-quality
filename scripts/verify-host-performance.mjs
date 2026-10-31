import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { sendHost } from './host-command.mjs';
const exec = promisify(execFile);
const folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation';
const project = path.basename(process.env.OHMATE_HOST_PROJECT ?? '');
assert.match(project, /^project-[a-z0-9-]+$/);
const budgetBytes = await fs.readFile('docs/acceptance/IDE-host/performance-budget.json');
const budget = JSON.parse(budgetBytes), limits = budget.limits;
const prefix = `performance-${Date.now()}`, observations = [], cases = [], samples = [], failedBudgets = [];
let sequence = 0, peakRss = 0;
const p95 = values => values.toSorted((a, b) => a - b)[Math.ceil(values.length * .95) - 1];
function within(name, value) {
  if (value > limits[name]) failedBudgets.push({ name, value, limit: limits[name] });
}
async function host(op, values = {}, target = project) {
  const result = await sendHost({ op, project: target, ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, project: target, result });
  assert.equal(result.status, 'completed', result.error);
  const data = result.data;
  assert.ok((data.workerQueue ?? 0) <= limits.workerQueue);
  assert.ok((data.bridgePending ?? 0) <= limits.bridgePending);
  assert.ok((data.waitingCount ?? 0) <= limits.debounce);
  assert.ok((data.cache ?? 0) <= limits.cacheFiles);
  if (data.bridgePid) {
    const output = await exec('/bin/ps', ['-o', 'rss=', '-p', String(data.bridgePid)]).catch(() => null);
    if (output) peakRss = Math.max(peakRss, Number(output.stdout.trim()) * 1024);
  }
  return result;
}
async function idle(target = project) {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const result = await host('state', {}, target);
    if (result.data.taskDetails && !result.data.taskDetails.some(t => ['queued', 'running'].includes(t.status))) return result.data;
  }
  throw Error('PERFORMANCE_TIMEOUT');
}
const file = 'entry/src/main/ets/pages/Index.ets';
const positive = (await fs.readFile(path.resolve('tests/fixtures/OHMateIdeFixture', file), 'utf8')).replace(/\r\n?/g, '\n');
const negative = positive.replace("        .width('100%')\n        .width('100%')", "        .width('100%')");
let original;
try {
  await idle(); await host('preferences', { automatic: false }); await host('show'); await host('open', { file });
  original = (await host('state')).data.document;
  await host('edit', { file, text: positive });
  const coldStart = performance.now(); await host('scan');
  const cold = await idle(); assert.equal(cold.lastResult.status, 'completed');
  const coldRoundtripMs = performance.now() - coldStart;
  within('coldBridgeRoundtripMs', coldRoundtripMs);
  cases.push('lazy-real-bridge-cold-request-measured');
  for (let n = 0; n < budget.sampleCount; n++) {
    await host('edit', { file, text: n % 2 ? positive : negative });
    const started = performance.now(), dispatched = await host('scan');
    const completed = await idle(), inspection = await host('inspect', { file });
    assert.equal(completed.lastResult.status, 'completed');
    assert.equal(inspection.data.problems, n % 2 ? 1 : 0);
    samples.push({ dispatchMs: dispatched.edtMs, inspectionMs: inspection.edtMs, roundtripMs: performance.now() - started });
  }
  const metrics = {
    dispatchP95Ms: p95(samples.map(s => s.dispatchMs)),
    inspectionP95Ms: p95(samples.map(s => s.inspectionMs)),
    fileRoundtripP95Ms: p95(samples.map(s => s.roundtripMs))
  };
  for (const [name, value] of Object.entries(metrics)) within(name, value);
  await host('edit', { file, text: original }); await host('save');
  cases.push('twenty-real-utf16-positive-negative-inspections-measured');
  const integration = JSON.parse(await fs.readFile(path.join(folder, 'integration-sync-result.json'), 'utf8'));
  assert.equal(integration.status, 'passed');
  const mutations = integration.uiMutationMs.filter(Number.isFinite);
  assert.ok(mutations.length >= 3);
  within('integrationMutationP95Ms', p95(mutations));
  within('integrationMutationMaxMs', Math.max(...mutations));
  cases.push('actual-background-preparation-and-native-mutation-measured');
  await host('hide');
  await host('open-project', {}, 'project-real-large');
  let realState;
  for (let n = 0; n < 120; n++) {
    realState = (await host('state', {}, 'project-real-large')).data;
    if (realState.taskDetails) break;
    if (realState.windows.includes('New Project') && realState.controls.includes('New Window'))
      await host('click', { text: 'New Window' }, 'project-real-large');
    if (realState.controls.includes('Trust Project')) await host('click', { text: 'Trust Project' }, 'project-real-large');
  }
  assert.ok(realState.taskDetails);
  await host('preferences', { automatic: false }, 'project-real-large'); await host('show', {}, 'project-real-large');
  const realSamples = [];
  for (let n = 0; n < 5; n++) {
    const started = performance.now(); await host('scan-project', {}, 'project-real-large');
    const state = await idle('project-real-large');
    assert.ok(['completed', 'incomplete'].includes(state.lastResult.status), state.taskDetails.at(-1).message);
    assert.ok(state.lastResult.evidence.length >= 200);
    realSamples.push({ roundtripMs: performance.now() - started, status: state.lastResult.status,
      files: state.lastResult.evidence.length, missing: state.lastResult.missing });
  }
  const realProjectRoundtripP95Ms = p95(realSamples.map(s => s.roundtripMs));
  within('realProjectRoundtripP95Ms', realProjectRoundtripP95Ms);
  within('ownedBridgePeakRssBytes', peakRss);
  cases.push('five-real-business-source-scans-and-owned-bridge-rss-measured');
  const beforeClose = (await host('gc', {}, 'project-real-large')).data, bridgePid = beforeClose.bridgePid;
  await host('close-project', {}, 'project-real-large');
  await idle();
  assert.throws(() => process.kill(bridgePid, 0), /ESRCH/);
  await host('show');
  const report = { status: failedBudgets.length ? 'failed' : 'passed', cases, observations, samples, metrics, failedBudgets,
    coldRoundtripMs, integrationMutationMs: mutations, integrationMutationP95Ms: p95(mutations),
    realSamples, realProjectRoundtripP95Ms, ownedBridgePeakRssBytes: peakRss,
    wholeHostHeapAfterGcBytes: beforeClose.memoryBytes,
    budgetHash: createHash('sha256').update(budgetBytes).digest('hex'),
    limitations: budget.limitations };
  await fs.writeFile(path.join(folder, 'performance-result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ cases, metrics, coldRoundtripMs, realProjectRoundtripP95Ms, peakRss, failedBudgets }, null, 2));
  if (failedBudgets.length) process.exitCode = 1;
} catch (error) {
  await fs.writeFile(path.join(folder, 'performance-result.json'), JSON.stringify({ status: 'failed', cases, observations, samples, failedBudgets,
    error: String(error), budgetHash: createHash('sha256').update(budgetBytes).digest('hex') }, null, 2));
  throw error;
}
