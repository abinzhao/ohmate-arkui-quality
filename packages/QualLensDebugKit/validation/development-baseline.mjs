import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateOutcomes, truthHash } from '../../core/src/evaluation.ts';
import { stableHash } from '../../contracts/src/index.ts';

const [cliPath, outputPath] = process.argv.slice(2);
if (!cliPath || !outputPath) throw Error('Usage: pnpm test development-baseline.mjs CLI NEW_OUTPUT_DIR');
const cli = path.resolve(cliPath);
const output = path.resolve(outputPath);
const project = path.resolve('packages/QualLensDebugKit');
const dataset = path.join(project, 'validation/acceptance/dataset');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const suiteBytes = await fs.readFile(path.join(dataset, 'suite.self-review.json'));
const suite = JSON.parse(suiteBytes);
if (suite.reviewMode !== 'developer-self-review') throw Error('Expected developer truth only');

const historicalDenominator = {};
for (const [role, entry] of Object.entries(suite.datasets)) {
  // b376774 renamed the URLs and reviewer IDs without replacing the original frozen hashes.
  const originalCases = entry.cases.map(c => ({
    ...c, provenance: { ...c.provenance,
      url: c.provenance?.url?.replace(/^https:\/\/quallens\.local\//, 'https://ohmate.local/'),
      reviewerId: c.provenance?.reviewerId === 'quallens-developer-reviewer'
        ? 'ohmate-developer-reviewer' : c.provenance?.reviewerId }
  }));
  if (entry.denominatorHash !== stableHash(originalCases) ||
      entry.cases.some(c => c.provenance?.independent !== false || c.provenance.truthHash !== truthHash(c))) {
    throw Error(`Changed developer truth: ${entry.id}`);
  }
  historicalDenominator[role] = entry.denominatorHash;
}

await fs.mkdir(output);
const staging = await fs.mkdtemp(path.join(project, 'entry/src/main/ets/quallens-development-baseline-'));
const cases = {};
let unavailable = 0;
try {
  for (const [role, entry] of Object.entries(suite.datasets)) {
    const outcomes = [];
    const execution = [];
    for (const c of entry.cases) {
      if (!/^[a-z0-9_-]+$/.test(c.id) || c.input !== `inputs/${c.id}.${role === 'crash' ? 'log' : 'ets'}`) {
        throw Error(`Unexpected input path: ${c.id}`);
      }
      const input = path.join(dataset, c.input);
      let bytes = await fs.readFile(input).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
      });
      // The same rename changed marker length and shifted the frozen source offsets.
      const restoredMarker = role !== 'crash' && !!bytes && digest(bytes) !== c.inputHash;
      if (restoredMarker) bytes = Buffer.from(bytes.toString('utf8').replace(/\/\*QUALLENS:/g, '/*OHMATE:'));
      if (!bytes || digest(bytes) !== c.inputHash) {
        unavailable++;
        execution.push({ id: c.id, missing: bytes ? 'input-hash-mismatch' : 'input-missing' });
        continue;
      }
      const staged = path.join(staging, `${c.id}.ets`);
      const exported = path.join(staging, `${c.id}.json`);
      const relative = path.relative(project, staged);
      if (role !== 'crash') await fs.writeFile(staged, bytes, { flag: 'wx' });
      const command = role === 'crash'
        ? ['analyze', '--kind', 'crash', '--input', input, '--no-model']
        : ['scan', '--file', relative, '--output', path.relative(project, exported), '--report-format', 'json'];
      const child = spawnSync(cli, [...command, '--project', project, '--format', 'json'],
        { encoding: 'utf8', timeout: 15000, maxBuffer: 8 * 1024 * 1024 });
      let report;
      try { report = JSON.parse(child.stdout); } catch {}
      if (role !== 'crash') await fs.unlink(staged);
      if (child.stdout) await fs.writeFile(path.join(output, `${c.id}.json`), child.stdout, { flag: 'wx' });
      const exportBytes = role === 'crash' ? undefined : await fs.readFile(exported).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
      });
      if (exportBytes) await fs.writeFile(path.join(output, `${c.id}.run.json`), exportBytes, { flag: 'wx' });
      const run = exportBytes ? JSON.parse(exportBytes) : report?.data?.data;
      execution.push({ id: c.id, exit: child.status, status: report?.status, code: report?.code,
        producer: run?.producer, api: run?.environment?.targetApi, missing: report?.missing, restoredMarker,
        stderrBytes: Buffer.byteLength(child.stderr ?? '') });
      if (child.error || run?.producer !== 'core@0.2.6' || !['completed', 'incomplete'].includes(run.status) ||
          (role !== 'crash' && (!run.scope?.includes(relative) || run.environment?.targetApi !== 26))) {
        unavailable++;
        continue;
      }
      const outcome = { id: c.id, status: run.status };
      const findings = (run.findings ?? []).filter(f => f.file === relative);
      if (role === 'arkui') {
        outcome.findings = findings.map(f => ({ ruleId: f.ruleId, file: c.sourceFile, range: f.range }));
      } else if (role === 'harmony') {
        const knownEvidence = new Set((run.evidence ?? []).map(e => e.id));
        outcome.issues = findings.map(f => ({ mechanism: f.ruleId, api: run.environment.targetApi,
          location: { kind: 'source', identity: c.sourceFile, start: f.range.start, end: f.range.end },
          evidenceIds: (f.evidence ?? []).filter(id => knownEvidence.has(id)) }));
      } else {
        const crash = run.data;
        outcome.pattern = crash?.top1?.pattern?.id;
        outcome.top1Source = crash?.top1Source;
        outcome.modelStatus = crash?.ai?.status;
        outcome.evidenceIds = crash?.top1?.evidenceIds;
      }
      outcomes.push(outcome);
    }
    cases[role] = { execution, metrics: evaluateOutcomes(entry.cases, outcomes) };
  }
  const summary = { mode: 'developer-self-review', independent: false, distribution: '0.2.6',
    ruleset: 'distribution-default', suiteSha256: digest(suiteBytes), historicalDenominator, unavailable, cases };
  await fs.writeFile(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ output, unavailable, arkui: cases.arkui.metrics.scan,
    harmony: cases.harmony.metrics.harmony, crash: cases.crash.metrics.crash }, null, 2));
  if (unavailable) process.exitCode = 2;
} finally {
  for (const file of await fs.readdir(staging)) await fs.unlink(path.join(staging, file));
  await fs.rmdir(staging);
}
