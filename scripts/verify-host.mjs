import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { sendHost } from './host-command.mjs';
const folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation';
const root = process.env.OHMATE_HOST_PROJECT ?? path.join(folder, 'project');
const prefix = `verify-${Date.now()}`;
const observations = [];
let sequence = 0;
async function host(op, values = {}) {
  const result = await sendHost({ op, project: path.basename(root), ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, values, result });
  assert.equal(result.status, 'completed', JSON.stringify(result));
  return result.data;
}
async function idle(expectedType) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const data = await host('state');
    if (!/\b(running|queued)\b/.test(data.tasks ?? '') && /\bfailed\b/.test((data.tasks ?? '').split('\n').at(-1) ?? ''))
      throw Error(`HOST_TASK_FAILED: ${(data.tasks ?? '').split('\n').at(-1)}`);
    if (!/\b(running|queued)\b/.test(data.tasks ?? '') && (!expectedType || data.lastResult?.taskType === expectedType)) return data;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw Error('TASK_TIMEOUT');
}
const file = 'entry/src/main/ets/pages/Index.ets';
// IntelliJ Document 原生使用 LF；磁盘 fixture 的 CRLF 不直接传入 setText。
const original = (await fs.readFile(path.resolve('tests/fixtures/OHMateIdeFixture', file), 'utf8')).replace(/\r\n?/g, '\n');
const cases = [];
try {
  await host('show'); await host('tab', { text: '结果' }); await host('open', { file });
  await host('edit', { file, text: original });
  await idle();
  await host('scan');
  const scanned = await idle('scan');
  assert.equal(scanned.lastResult.status, 'completed');
  assert.equal(scanned.lastResult.findings.length, 1);
  const inspection = await host('inspect', { file, screenshot: true });
  assert.equal(inspection.problems, 1);
  cases.push('utf16-positive-and-negative-inspection');
  await host('navigate'); cases.push('finding-navigation');
  const preview = await host('preview', { file });
  assert.match(preview.previewClass, /CustomDiff/);
  assert.equal(preview.before, preview.after);
  const applied = await host('fix', { file });
  assert.notEqual(applied.before, applied.after);
  assert.ok(applied.cache < preview.cache, '当前文件缓存必须失效，其他已打开文件可保留缓存');
  await host('scan'); await idle('scan'); assert.equal((await host('inspect', { file })).problems, 0);
  await host('undo'); await host('scan'); await idle('scan');
  assert.equal((await host('inspect', { file })).problems, 1);
  await host('redo'); await host('scan'); await idle('scan');
  assert.equal((await host('inspect', { file })).problems, 0);
  cases.push('preview-fix-undo-redo-recheck');
  await host('command', { text: '/docs' });
  const documented = await idle('docs');
  assert.equal(documented.lastResult.status, 'completed');
  assert.equal(documented.lastResult.data.examples.length, 4);
  await host('export', { format: 'html' }); await idle();
  assert.equal(await fs.readFile(path.join(folder, 'export.html'), 'utf8'), documented.lastResult.data.html);
  await host('tab', { text: '阅读', screenshot: true });
  cases.push('docs-command-four-examples-html-export');
  await host('command', { text: '/context' });
  assert.equal((await idle('context')).lastResult.data.status, 'ready');
  await host('open', { file: 'hvigorfile.ts' });
  const hvigor = await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8');
  await host('command', { text: '/integration' });
  const plan = await idle('integration');
  assert.equal(plan.lastResult.status, 'completed');
  assert.equal(plan.lastResult.data.kit.available, false);
  await host('apply-integration');
  await idle();
  assert.equal(await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8'), hvigor, '不能静默保存工程源码');
  assert.ok((await host('state')).document.includes('ohmateQuality'));
  await host('undo');
  assert.equal((await host('state')).document, hvigor.replace(/\r\n?/g, '\n'));
  assert.equal(await fs.stat(path.join(root, '.ohmate/integration.json')).then(() => true, () => false), false);
  assert.equal(await fs.stat(path.join(root, '.ohmate/hvigor-plugin.cjs')).then(() => true, () => false), false);
  await host('redo'); await host('save');
  assert.match(await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8'), /ohmateQuality/);
  cases.push('integration-preview-apply-no-save-undo-redo');
  await host('context'); await idle('context');
  await host('build');
  const built = await idle();
  assert.ok(built.tasks.includes('Hvigor 构建与质量检查 · completed'), built.tasks);
  cases.push('native-build-with-required-quality');
  await fs.writeFile(path.join(folder, 'crash.log'), 'Timestamp:2026-10-29 10:00:00\nReason:TypeError\n' +
    'Error name:TypeError\nError message:Cannot read property title of undefined\nStacktrace:\n' +
    ' at onClick (entry/src/main/ets/pages/Index.ets:12:4)\n');
  await host('crash');
  const crash = await idle('crash');
  assert.equal(crash.lastResult.data.top1.pattern.id, 'JS-UNDEFINED-READ');
  assert.equal(crash.lastResult.data.ai.status, 'not-configured');
  assert.equal(crash.lastResult.status, 'incomplete');
  await host('tab', { text: '阅读', screenshot: true });
  cases.push('crash-facts-pattern-missing-model-visible');
  console.log(cases.map(c => `${c}: passed`).join('\n'));
  await fs.writeFile(path.join(folder, 'host-result.json'), JSON.stringify({ status: 'passed',
    cases, observations, limitations: ['真实本地模型未配置', '最低宿主未测试', '独立集指标未验', '双项目及卸载矩阵未验'] }, null, 2));
} catch (error) {
  await fs.writeFile(path.join(folder, 'host-result.json'), JSON.stringify({ status: 'failed', cases,
    error: String(error), observations }, null, 2));
  throw error;
}
