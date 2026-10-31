import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { contentHash, stableHash, CORE_VERSION } from '../packages/contracts/src/index.js';
import { RULE_VERSION } from '../packages/core/src/scan.js';
import { KNOWLEDGE_VERSION, PATTERNS } from '../packages/core/src/crash.js';
import { discoverParser } from '../packages/core/src/parser.js';
import { projectContext } from '../packages/core/src/context.js';
import { excludedEvaluationSources } from './evaluation-artifacts.mjs';
import type { EvaluationCase } from '../packages/core/src/evaluation.js';
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-evaluation-smoke-'));
try {
  const projectRoot = path.resolve('tests/fixtures/OHMateIdeFixture');
  const contextHash = (await projectContext(projectRoot)).inputHash;
  const file = 'entry/src/main/ets/pages/Index.ets';
  const text = (await fs.readFile(path.join(projectRoot, file), 'utf8')).replace(/\r\n?/g, '\n');
  const marker = ".width('100%')";
  const start = text.indexOf(marker, text.indexOf(marker) + marker.length);
  const inputs = [
    { id: 'positive', task: 'scan' as const, payload: { projectRoot, files: [{ file, text, revision: 'fixture', contentHash: contentHash(text) }] },
      expectedFindings: [{ ruleId: 'ARKUI-DUPLICATE-ATTRIBUTE', file, start, end: start + marker.length }] },
    { id: 'bad-input', task: 'scan' as const, payload: { projectRoot, files: [] },
      expectedFindings: [{ ruleId: 'ARKUI-DUPLICATE-ATTRIBUTE', file, start, end: start + marker.length }] },
    { id: 'refused', task: 'crash' as const, payload: { projectRoot, text: 'unsupported log' }, expectedPattern: 'JS-UNDEFINED-READ' }
  ];
  const cases: EvaluationCase[] = [];
  for (const input of inputs) {
    const json = JSON.stringify(input.payload);
    const relative = `${input.id}.json`;
    await fs.writeFile(path.join(temp, relative), json);
    cases.push({ id: input.id, task: input.task, input: relative, inputHash: contentHash(json),
      ...(input.task === 'scan' ? { expectedFindings: input.expectedFindings, contextHash } : { expectedPattern: input.expectedPattern }) });
  }
  const frozen = { schemaVersion: '1.0', split: 'development', frozenAt: new Date().toISOString(), reviewer: '',
    provenance: '内部合成 smoke，只验证执行与分母，不计入独立验收', cases,
    environment: { core: CORE_VERSION, rules: RULE_VERSION, knowledge: KNOWLEDGE_VERSION,
      knowledgeHash: stableHash(PATTERNS), parser: discoverParser().version,
      artifacts: {
        bridgeHash: contentHash(await fs.readFile('build/node/bridge.mjs', 'utf8')),
        knowledgeBundleHash: (await import('node:crypto')).createHash('sha256').update(await fs.readFile('build/node/knowledge.json.gz')).digest('hex'),
        distributionManifestHash: contentHash(await fs.readFile('build/node/manifest.json', 'utf8')),
        nodeVersion: process.versions.node
      } } };
  const hash = stableHash(frozen);
  const manifest = path.join(temp, 'manifest.json');
  await fs.writeFile(manifest, JSON.stringify({ ...frozen, frozenHash: hash }));
  const exit = await new Promise<number>((resolve, reject) => {
    const child = spawn('pnpm', ['evaluate', manifest], { stdio: 'inherit' });
    child.on('error', reject); child.on('exit', code => resolve(code ?? 1));
  });
  assert.equal(exit, 1, '开发集不能通过独立验收门禁');
  const report = JSON.parse(await fs.readFile(path.resolve('build/evaluation', hash, 'result.json'), 'utf8'));
  assert.equal(report.scan.expected, 2); assert.equal(report.scan.detected, 1);
  assert.equal(report.scan.discoveryRate, 0.5); assert.equal(report.crash.total, 1);
  assert.equal(report.crash.correct, 0); assert.equal(report.crash.refused, 1);
  assert.equal(report.cases.length, 3);
  const rejected = async (draft: object, reason: RegExp) => {
    const file = path.join(temp, 'rejected.json');
    await fs.writeFile(file, JSON.stringify({ ...draft, frozenHash: stableHash(draft) }));
    const result = await new Promise<{ code: number; log: string }>((resolve, reject) => {
      const child = spawn('pnpm', ['evaluate', file], { stdio: ['ignore', 'pipe', 'pipe'] });
      let log = '';
      child.stdout.on('data', data => { log += data; });
      child.stderr.on('data', data => { log += data; });
      child.on('error', reject); child.on('exit', code => resolve({ code: code ?? 1, log }));
    });
    assert.equal(result.code, 1); assert.match(result.log, reason);
    await assert.rejects(fs.stat(path.resolve('build/evaluation', stableHash(draft), 'result.json')));
  };
  await rejected({ ...frozen, environment: { ...frozen.environment, artifacts: {
    ...frozen.environment.artifacts, bridgeHash: '0'.repeat(64)
  } } }, /EVALUATION_ARTIFACT_CHANGED/);
  const exclusions = await excludedEvaluationSources(process.cwd());
  const independent = { ...frozen, split: 'independent', reviewer: 'test-only', provenance: 'synthetic rejection test',
    environment: { ...frozen.environment, sourceExclusionsHash: exclusions.hash } };
  await rejected(independent,
    /EVALUATION_CASE_PROVENANCE_REQUIRED/);
  const originalHash = contentHash(await fs.readFile(path.join(projectRoot, file), 'utf8'));
  await rejected({ ...independent, cases: cases.filter(c => c.id !== 'bad-input').map(c => ({ ...c, provenance: {
    partition: 'independent', sourceId: 'internal-fixture', license: 'test-only', reviewer: 'test-only',
    reviewedAt: frozen.frozenAt, truthHash: stableHash(c.task === 'scan' ? c.expectedFindings : c.expectedPattern),
    sourceHashes: [c.task === 'scan' ? contentHash(text) : contentHash('unsupported log'), originalHash]
  } })) }, /EVALUATION_SOURCE_OVERLAP/);
  console.log('发行 Bridge 执行、逐例结果、失败与拒答分母、开发集禁止指标通过：passed');
} finally { await fs.rm(temp, { recursive: true, force: true }); }
