import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import http from 'node:http';
import { sendHost } from './host-command.mjs';

const folder = process.env.OHMATE_HOST_OUTPUT, root = process.env.OHMATE_HOST_PROJECT;
assert.ok(folder && root && path.resolve(root).startsWith(path.resolve(folder) + path.sep));
const prefix = `agent-${Date.now()}`, observations = [], cases = [];
let sequence = 0;
async function host(op, values = {}) {
  const result = await sendHost({ op, project: path.basename(root), ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, values, result });
  assert.equal(result.status, 'completed', result.error);
  return result.data;
}
async function until(test, timeout = 90000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const state = await host('state');
    if (test(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  throw Error('HOST_STATE_TIMEOUT');
}
let pending = false, calls = 0;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', chunk => body += chunk);
  req.on('end', () => {
    if (pending) return;
    const messages = JSON.parse(body).messages;
    calls++;
    const first = calls === 1;
    const decision = first
      ? { type: 'tool', text: '查找官方崩溃资料', tool: 'knowledge.search', arguments: { query: 'THREAD_BLOCK_6S' }, citations: [] }
      : { type: 'final', text: calls === 2 ? '应先检查主线程采样栈，再确认阻塞调用链。[tool-1]' :
        `已保留上轮结论；下一步收集同时间采样栈。历史消息 ${messages.length} 条。`, tool: '', arguments: {}, citations: calls === 2 ? ['tool-1'] : [] };
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(decision) } }] }));
  });
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
try {
  await host('show'); await host('pointer-away');
  await host('preferences', { automatic: false, endpoint: `http://127.0.0.1:${server.address().port}`, model: 'agent-protocol-fixture' });
  await host('ui', { page: 'home', draft: '帮我分析 THREAD_BLOCK_6S，并给出定位步骤', submit: true });
  let state = await until(s => s.ui?.type === 'agent' && s.lastResult?.taskType === 'agent' &&
    !s.taskDetails.some(t => ['queued', 'running'].includes(t.status)));
  assert.equal(state.lastResult.status, 'completed');
  assert.equal(state.lastResult.evidence.length, 1);
  assert.ok(state.ui.conversation.some(p => p.visible && p.text.includes('主线程采样栈')));
  assert.equal(state.ui.draft, '');
  await host('click', { name: 'ohmate.conversation-expand' });
  state = await host('state', { screenshot: true });
  assert.ok(state.ui.conversation.some(p => p.name === 'ohmate.conversation-tools' && p.visible && p.text.includes('knowledge.search')));
  cases.push('native-conversation-tool-events-and-expandable-evidence');
  const firstId = state.lastResult.runId;
  await host('ui', { draft: '继续，下一步如何验证', submit: true });
  state = await until(s => s.lastResult?.runId !== firstId && s.lastResult?.taskType === 'agent');
  assert.equal(state.lastResult.data.history.length, 2);
  assert.ok(state.ui.conversation.some(p => p.text.includes('帮我分析 THREAD_BLOCK_6S')));
  cases.push('multi-turn-history-and-composer-clear');
  for (const width of [260, 420, 800]) {
    await host('layout', { frameWidth: 1600, height: 850 });
    state = await host('state');
    await host('layout', { delta: width - state.ui.width, height: 850 });
    state = await host('state', { screenshot: true });
    assert.ok(state.ui.conversation.some(p => p.visible && p.text.includes('保留上轮结论')));
  }
  cases.push('conversation-widths-260-420-800');
  pending = true;
  await host('ui', { draft: '取消验证', submit: true });
  await until(s => s.ui?.type === 'agent' && s.taskDetails.at(-1)?.status === 'running');
  await host('ui', { cancel: true });
  state = await until(s => s.taskDetails.at(-1)?.status === 'cancelled');
  pending = false;
  await host('ui', { retry: true });
  state = await until(s => s.taskDetails.at(-1)?.status === 'completed');
  assert.ok(state.lastResult.data.prompt.includes('取消验证'));
  cases.push('cancel-and-same-input-retry');
  await host('ui', { page: 'settings', settingsSection: 'models' });
  await host('settings-values', { traeEnabled: true });
  state = await host('state', { screenshot: true });
  assert.match(state.preferences, /traeEnabled=true/);
  assert.match(state.preferences, /activeModelId=trae-cli/);
  await host('click', { name: 'ohmate.settings-trae-test' });
  state = await until(s => s.ui?.type === 'agent' && s.taskDetails.at(-1)?.status === 'completed', 90000);
  assert.match(state.lastResult.data.answer, /OHMate connection OK/);
  cases.push('settings-opt-in-and-real-trae-cli-model-connection');
  await host('state', { screenshot: true });
  await fs.writeFile(path.join(folder, `${prefix}-result.json`), JSON.stringify({ status: 'passed', cases, observations,
    limitations: ['协议fixture验证工具循环，不代表模型推理质量；TRAE连接为真实模型请求。前台IME仍需独立验证。'] }, null, 2));
  console.log(JSON.stringify({ status: 'passed', cases, file: path.join(folder, `${prefix}-result.json`) }));
} catch (error) {
  await fs.writeFile(path.join(folder, `${prefix}-result.json`), JSON.stringify({ status: 'failed', cases, error: error.stack, observations }, null, 2));
  throw error;
} finally { server.closeAllConnections(); server.close(); }
