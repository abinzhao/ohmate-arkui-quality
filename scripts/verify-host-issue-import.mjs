import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sendHost } from './host-command.mjs';

const folder = process.env.OHMATE_HOST_OUTPUT, root = process.env.OHMATE_HOST_PROJECT;
assert.ok(folder && root && path.resolve(root).startsWith(path.resolve(folder) + path.sep));
const kind = process.env.OHMATE_ISSUE_KIND ?? 'js';
assert.ok(['js', 'native'].includes(kind));
const prefix = `issue-import-${kind}-${Date.now()}`, observations = [], cases = [];
const repo = path.resolve(import.meta.dirname, '..');
const source = path.join(repo, 'docs/acceptance/IDE-expansion-20261030/runtime-device',
  kind === 'native' ? 'native-crash-issue.zip' : 'crash-issue.zip');
const marker = kind === 'native' ? '即将触发 OHMATE_DEMO_EXPECTED_NATIVE_CRASH' : '即将触发 OHMATE_DEMO_EXPECTED_JS_CRASH';
const bytes = await fs.readFile(source), hash = data => createHash('sha256').update(data).digest('hex');
await fs.copyFile(source, path.join(folder, 'crash-issue.zip'));
let sequence = 0;
async function host(op, values = {}) {
  const response = await sendHost({ op, project: path.basename(root), ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, values, response });
  assert.equal(response.status, 'completed', response.error);
  return response.data;
}
async function until(predicate) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const state = await host('state');
    if (predicate(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  throw Error('ISSUE_HOST_TIMEOUT');
}
try {
  await until(s => Array.isArray(s.taskDetails));
  await host('show'); await host('preferences', { automatic: false });
  await host('crash-issue');
  const state = await until(s => s.lastResult?.data?.issue &&
    !s.taskDetails.some(t => ['queued', 'running'].includes(t.status)));
  const report = state.lastResult;
  assert.equal(report.data.facts.family, kind);
  if (kind === 'native') {
    assert.equal(report.data.facts.signal, 'SIGABRT');
    assert.equal(report.data.facts.signalCode, 'SI_TKILL');
    assert.ok(!report.missing.some(item => item.includes('结构化堆栈缺失') || item.includes('si_code 缺失')));
  } else assert.equal(report.data.facts.message, 'OHMATE_DEMO_EXPECTED_JS_CRASH');
  assert.equal(report.data.facts.sessionId, report.data.issue.session);
  assert.ok(report.evidence.every(e => e.contentHash === hash(bytes)));
  assert.ok(report.data.facts.frames.some(f => f.file === 'entry/src/main/ets/DemoSession.ets' &&
    f.line === (kind === 'native' ? 219 : 214)));
  assert.ok(report.missing.some(item => item.includes('历史Crash仅包含')));
  cases.push('real-device-archive-through-native-service-and-bundled-bridge');
  await host('tab', { text: '阅读' });
  const reading = await until(s => s.ui?.readerText.includes(marker));
  for (const text of [report.data.issue.session, 'crashes.json', report.data.issue.flushedAt]) {
    assert.ok(reading.ui.readerText.includes(text), text);
  }
  await host('state', { screenshot: true });
  cases.push('native-reader-session-attachments-and-pre-crash-timeline');
  for (const format of ['json', 'md', 'html']) {
    await host('export', { format });
    const file = await fs.readFile(path.join(folder, `export.${format}`), 'utf8');
    assert.ok(file.includes(report.data.issue.session));
    assert.ok(file.includes(marker));
    await fs.copyFile(path.join(folder, `export.${format}`), path.join(folder, `${prefix}.${format}`));
  }
  assert.equal(hash(await fs.readFile(source)), hash(bytes));
  cases.push('native-json-markdown-html-export-preserves-correlated-data');
  const zip = await fs.readFile(path.join(repo, 'adapters/deveco/build/distributions/ohmate-deveco-plugin-0.1.0.zip'));
  const result = { status: 'passed', cases, observations, issueHash: hash(bytes), pluginZipHash: hash(zip),
    limitations: ['原生Swing/服务/Bridge链路；非前台文件选择器和鼠标键盘验收', '规则候选不等于已验证根因或独立80%指标'] };
  await fs.writeFile(path.join(folder, `${prefix}-result.json`), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ status: result.status, cases, result: path.join(folder, `${prefix}-result.json`) }));
} catch (error) {
  await fs.writeFile(path.join(folder, `${prefix}-result.json`),
    JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
}
