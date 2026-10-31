import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { contentHash, stableHash } from '../packages/contracts/src/index.js';
import { evaluateOutcomes, type EvaluationCase } from '../packages/core/src/evaluation.js';
import { evaluationArtifacts } from '../scripts/evaluation-artifacts.mjs';

test('冻结分母保留失败、超时、不支持和拒答；重复结果不能增加发现率', () => {
  const cases: EvaluationCase[] = [
    { id: 'positive', task: 'scan', input: 'positive.json', inputHash: 'a'.repeat(64),
      expectedFindings: [{ ruleId: 'R', file: 'a.ets', start: 1, end: 4 }] },
    { id: 'negative', task: 'scan', input: 'negative.json', inputHash: 'b'.repeat(64), expectedFindings: [] },
    { id: 'unsupported', task: 'scan', input: 'unsupported.json', inputHash: 'c'.repeat(64),
      expectedFindings: [{ ruleId: 'R', file: 'b.ets', start: 1, end: 4 }] },
    ...['answered', 'refused', 'timeout'].map(id => ({ id, task: 'crash' as const, input: `${id}.json`,
      inputHash: 'd'.repeat(64), expectedPattern: 'P' }))
  ];
  const finding = { ruleId: 'R', file: 'a.ets', range: { start: 1, end: 4 } };
  const result = evaluateOutcomes(cases, [
    { id: 'positive', status: 'completed', findings: [finding, finding] },
    { id: 'negative', status: 'completed', findings: [{ ...finding, ruleId: 'wrong' }] },
    { id: 'unsupported', status: 'incomplete', findings: [] },
    { id: 'answered', status: 'completed', pattern: 'P', modelStatus: 'completed' },
    { id: 'refused', status: 'incomplete', modelStatus: 'refused' },
    { id: 'timeout', status: 'failed', modelStatus: 'failed' }
  ]);
  assert.equal(result.denominatorHash, stableHash(cases));
  assert.equal(result.scan.expected, 2);
  assert.equal(result.scan.detected, 1);
  assert.equal(result.scan.discoveryRate, 0.5);
  assert.equal(result.scan.falsePositives, 1);
  assert.equal(result.crash.total, 3);
  assert.equal(result.crash.correct, 1);
  assert.equal(result.crash.top1Rate, 1 / 3);
  assert.equal(result.crash.answerCoverage, 1 / 3);
  assert.equal(result.cases.length, 6);
  assert.equal(evaluateOutcomes(cases, []).cases.length, 6);
  assert.throws(() => evaluateOutcomes(cases, [{ id: 'unknown', status: 'completed' }]));
  assert.throws(() => evaluateOutcomes(cases, [{ id: 'positive', status: 'completed' }, { id: 'positive', status: 'completed' }]));
});

test('组织方草案冻结真实发行身份、不覆盖已有文件；开发集真实执行不能计为独立通过', { timeout: 30000 }, async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-evaluation-prepare-'));
  const run = (script: string, ...args: string[]) => new Promise<{ code: number | null; text: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', script, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.on('data', chunk => { text += chunk; });
    child.stderr.on('data', chunk => { text += chunk; });
    child.on('error', reject);
    child.on('exit', code => resolve({ code, text }));
  });
  try {
    const text = '@ComponentV2\nstruct PreparedCase { build() { Text("development") } }\n';
    await fs.writeFile(path.join(folder, 'scan.json'), JSON.stringify({
      projectRoot: process.cwd() + '/tests/fixtures/OHMateIdeFixture', files: [{
        file: 'entry/src/main/ets/pages/Index.ets', text, revision: '1', contentHash: contentHash(text)
      }]
    }));
    await fs.writeFile(path.join(folder, 'crash.json'), JSON.stringify({
      projectRoot: process.cwd(), text: 'Reason:TypeError\nError message:missing fixture frames'
    }));
    const draft = path.join(folder, 'draft.json'), frozen = path.join(folder, 'frozen.json');
    await fs.writeFile(draft, JSON.stringify({ split: 'development', reviewer: '', provenance: 'test fixture only',
      cases: [
        { id: 'prepared-scan', task: 'scan', input: 'scan.json', expectedFindings: [] },
        { id: 'prepared-crash', task: 'crash', input: 'crash.json', expectedPattern: 'JS-UNDEFINED-READ' }
      ] }));
    assert.equal((await run('scripts/prepare-evaluation.mts', draft, frozen)).code, 0);
    const bytes = await fs.readFile(frozen, 'utf8');
    const manifest = JSON.parse(bytes);
    const { frozenHash, ...fields } = manifest;
    assert.equal(frozenHash, stableHash(fields));
    assert.deepEqual(manifest.environment.artifacts, await evaluationArtifacts(process.cwd()));
    assert.equal(manifest.cases[0].inputHash, contentHash(await fs.readFile(path.join(folder, 'scan.json'), 'utf8')));
    assert.match(manifest.cases[0].contextHash, /^[a-f0-9]{64}$/);
    const overwrite = await run('scripts/prepare-evaluation.mts', draft, frozen);
    assert.notEqual(overwrite.code, 0);
    assert.match(overwrite.text, /EEXIST/);
    assert.equal(await fs.readFile(frozen, 'utf8'), bytes);
    const evaluated = await run('scripts/evaluate.mts', frozen);
    assert.equal(evaluated.code, 1, evaluated.text);
    const report = JSON.parse(await fs.readFile(path.join('build/evaluation', frozenHash, 'result.json'), 'utf8'));
    assert.equal(report.split, 'development');
    assert.equal(report.crash.total, 1);
    assert.equal(report.crash.correct, 0);
    assert.equal(report.crash.top1Rate, 0);
    assert.equal(report.cases.length, 2);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
