import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../../contracts/src/index.ts';
import { crash, scan } from '../../core/src/index.ts';

const root = path.resolve(process.cwd(), 'packages/QualLensDebugKit/validation/acceptance/api20');
const matrix = JSON.parse(await fs.readFile(path.join(root, 'matrix.json'), 'utf8'));

test('API20 matrix declares HarmonyOS 6.0.0+ coverage and every sample has a scenario', async () => {
  assert.equal(matrix.schemaVersion, 'quallens.api20-matrix/1.0');
  assert.equal(matrix.target.compatibleApi, 20);
  assert.equal(matrix.target.targetApi, 26);
  assert.match(matrix.target.os, /6\.0\.0/);
  assert.ok(matrix.samples.length >= 7);
  const ids = new Set(), scenarios = new Set();
  for (const sample of matrix.samples) {
    assert.ok(sample.id && sample.scenario && sample.expect, 'sample identity');
    assert.ok(!ids.has(sample.id), `duplicate sample ${sample.id}`);
    ids.add(sample.id); scenarios.add(sample.scenario);
    if (sample.file) await fs.access(path.join(root, sample.file));
  }
  for (const scenario of matrix.scenarios) assert.ok(scenarios.has(scenario), `scenario ${scenario}`);
  assert.ok(matrix.samples.filter(sample => sample.api === 20).length >= 6);
  assert.equal(matrix.samples.find(sample => sample.id === 'api26-only-declaration')?.api20Supported, false);
});

test('API20 ETS samples parse at both API20 and API26 without false version findings', async () => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-api20-'));
  try {
    for (const sample of matrix.samples.filter(item => item.file?.endsWith('.ets'))) {
      const text = await fs.readFile(path.join(root, sample.file), 'utf8');
      const file = `entry/src/main/ets/api20/${sample.id}.ets`;
      for (const targetApi of [20, 26]) {
        const run = await scan({ projectRoot: work, files: [{ file, text, revision: 'api20', contentHash: contentHash(text) }],
          scanScope: 'current-file', targetApi, maxDepth: 5, maxBuildComponents: 80, configurationHash: `api20-${targetApi}` });
        assert.equal(run.status, 'completed', `${sample.id} API${targetApi} should complete`);
        assert.ok(run.environment.parserVersion, `${sample.id} parser identity`);
        assert.deepEqual(run.errors, [], `${sample.id} API${targetApi} errors`);
        assert.equal(run.findings.filter(finding => finding.ruleId === 'ARKUI-API-VERSION').length, 0,
          `${sample.id} API${targetApi} has no false API version finding`);
      }
    }
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
});

test('API20 crash sample is parsed as facts without claiming a device run', async () => {
  const text = await fs.readFile(path.join(root, 'inputs/api20-crash.log'), 'utf8');
  const run = await crash({ projectRoot: root, text });
  assert.notEqual(run.status, 'failed');
  assert.equal(run.data.facts.errorName, 'TypeError');
  assert.match(run.data.facts.message, /Cannot read property name/);
  assert.ok(run.data.facts.frames.length >= 2);
  assert.match(text, /HarmonyOS 6\.0\.0/);
  assert.ok(matrix.limitations.some(item => /No API20 device/.test(item)));
});
