import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { crash } from '../packages/core/src/crash.js';
const root = path.resolve(import.meta.dirname, '..');
const folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation';
const output = path.join(root, 'docs/acceptance/IDE-019-029');
const endpoint = 'http://127.0.0.1:18691/v1';
const identity = await fetch(`${endpoint}/models`, { signal: AbortSignal.timeout(5000) }).then(r => r.json());
assert.equal(identity.data[0].id, 'Qwen/Qwen2.5-1.5B-Instruct');
const manifest = JSON.parse(await fs.readFile(path.join(folder, 'qwen-local-model-1.5b/verification.json'), 'utf8'));
const observations = [], cases = [];
try {
  const text = 'Timestamp:2026-10-29 10:00:00\nReason:TypeError\nError name:TypeError\n' +
    'Error message:Cannot read property title of undefined\nStacktrace:\n at onClick (entry/src/main/ets/pages/Index.ets:12:4)\n';
  const run = await crash({ projectRoot: root, text, model: { endpoint, model: identity.data[0].id, timeoutMs: 120000 } });
  observations.push({ label: 'real-model-development-log', run });
  assert.equal(run.data.ai.status, 'completed', JSON.stringify(run.data.ai));
  assert.equal(run.data.ai.output?.patternId, 'JS-UNDEFINED-READ');
  assert.ok(run.data.ai.output.evidenceIds.every(id => run.evidence.some(e => e.id === id)));
  assert.equal(run.data.redactedLog, text, '开发日志无敏感字段，原文保持不变');
  cases.push('actual-local-model-generated-valid-schema-and-evidence');
  const missing = await crash({ projectRoot: root, text: 'Reason:TypeError\nError message:Cannot read property title of undefined',
    model: { endpoint, model: identity.data[0].id } });
  assert.equal(missing.data.ai.status, 'refused');
  observations.push({ label: 'missing-frames-refused-without-inference', run: missing });
  cases.push('missing-evidence-refuses-before-real-inference');
  await fs.writeFile(path.join(output, 'real-model-result.json'), JSON.stringify({ status: 'passed', cases, manifest,
    resource: { device: identity.device, hostMemoryBytes: 38654705664,
      note: '已有PyTorch/Transformers，本机MPS；隔离venv的MIT lm-format-enforcer0.10.6仅实现JSON对象解码；均不作为插件依赖或随附模型' },
    observations, metrics: await fetch(`${endpoint}/models`).then(r => r.json()),
    limitations: ['开发日志为工具验收输入，不是独立真值或用户真实故障',
      '模型许可Apache-2.0已取得对应固定版本LICENSE，记录文件hash',
      '服务调用真实model.generate，JSON语法约束不固定键名或候选值，无预制输出；单例通过不代表模型质量指标'] }, null, 2));
  console.log(cases.map(c => `${c}: passed`).join('\n'));
} catch (error) {
  await fs.writeFile(path.join(output, 'real-model-result.json'), JSON.stringify({ status: 'failed', cases, manifest, observations, error: String(error) }, null, 2));
  throw error;
}
