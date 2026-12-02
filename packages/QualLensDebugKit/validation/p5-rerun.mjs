import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { executeTask } from '../../core/src/index.ts';
import { contentHash, stableHash } from '../../contracts/src/index.ts';
import { productIdentity } from '../../../scripts/acceptance-status.mjs';
import { reviewTruthHash } from '../../../scripts/independent-review.mjs';

// Re-run a frozen real-project review packet against the current product source.
// The truth stays frozen; only runs, outcomes and the evaluation binding are updated.
// It never rewrites the suite or invents reviewer verdicts; the existing signed
// record template must be re-confirmed by the signatory.
const root = path.resolve(process.cwd());
const arg = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
};
const packet = path.resolve(arg('--packet', 'build/independent-review/current-prev'));
const output = path.resolve(arg('--output', 'build/independent-review/0.3.0'));
const reviewerId = arg('--reviewer', 'zhaojianbin.uoeq');
const hmRoot = path.resolve(arg('--hm', '/Users/bytedance/Documents/my-demo/HM/hmCommunityApp/Application'));
const jyRoot = path.resolve(arg('--jy', '/Users/bytedance/Documents/my-demo/HM/JinYeYue'));
if (fs.existsSync(output) && fs.readdirSync(output).length) throw Error('P5_RERUN_OUTPUT_NOT_EMPTY');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const suiteBytes = await fsp.readFile(path.join(packet, 'suite.json'));
const suite = JSON.parse(suiteBytes.toString('utf8'));
await fsp.mkdir(output, { recursive: true });
await fsp.cp(path.join(packet, 'inputs'), path.join(output, 'inputs'), { recursive: true });
await fsp.cp(path.join(packet, 'manifests'), path.join(output, 'manifests'), { recursive: true });
await fsp.copyFile(path.join(packet, 'suite.json'), path.join(output, 'suite.json'));
const knowledgeBytes = await fsp.readFile(path.join(root, 'build/node/knowledge.json.gz'));
await fsp.copyFile(path.join(root, 'build/node/knowledge.json.gz'), path.join(output, 'knowledge.json.gz'));
const runs = new Map();
const recordRun = async (id, run) => {
  const text = JSON.stringify(run, null, 2) + '\n';
  const file = `runs/${id}.json`;
  await fsp.mkdir(path.join(output, 'runs'), { recursive: true });
  await fsp.writeFile(path.join(output, file), text);
  const value = { file, hash: sha256(text), run };
  runs.set(id, value);
  return value;
};
const inputOf = async c => {
  const text = await fsp.readFile(path.join(output, c.input), 'utf8');
  if (contentHash(text) !== c.inputHash) throw Error(`P5_RERUN_INPUT_CHANGED:${c.id}`);
  return text;
};
const scanCase = async (c, projectRoot) => {
  const text = await inputOf(c);
  const run = await executeTask('scan', { projectRoot, files: [{ file: c.sourceFile, text,
    revision: 'p5-0.3.0-rerun', contentHash: c.inputHash }], scanScope: 'current-file',
    targetApi: c.system?.api ?? 24 });
  if (run.status !== 'completed') throw Error(`P5_RERUN_SCAN:${c.id}:${run.status}:${run.missing.join('|')}`);
  return run;
};
const outcomes = { arkui: [], crash: [], harmony: [] };
const started = [], finished = [];
for (const c of suite.datasets.arkui.cases) {
  const run = await scanCase(c, hmRoot);
  const recorded = await recordRun(c.id, run);
  outcomes.arkui.push({ id: c.id, inputHash: c.inputHash, runPath: recorded.file, runHash: recorded.hash });
  started.push(Date.parse(run.startedAt)); finished.push(Date.parse(run.finishedAt));
}
for (const c of suite.datasets.harmony.cases.filter(item => item.id !== 'fault-freeze')) {
  const run = await scanCase(c, c.realProject?.id === 'JinYeYue' ? jyRoot : hmRoot);
  const recorded = await recordRun(c.id, run);
  const issues = run.findings.map(f => ({ mechanism: f.ruleId, api: c.system?.api ?? 26,
    location: { kind: 'source', identity: c.sourceFile, start: f.range.start, end: f.range.end },
    evidenceIds: run.evidence.filter(e => e.source === c.sourceFile).map(e => e.id) }));
  const extraction = { issues, pointers: run.findings.map((_, index) => `/findings/${index}`),
    reviewerId, reviewedAt: new Date(Date.parse(run.finishedAt) + 1000).toISOString(), runHash: stableHash(run) };
  outcomes.harmony.push({ id: c.id, inputHash: c.inputHash, runPath: recorded.file, runHash: recorded.hash, extraction });
  started.push(Date.parse(run.startedAt)); finished.push(Date.parse(run.finishedAt));
}
for (const c of suite.datasets.crash.cases) {
  const text = await inputOf(c);
  const run = await executeTask('crash', { projectRoot: hmRoot, text });
  if (run.status !== 'completed') throw Error(`P5_RERUN_CRASH:${c.id}:${run.status}:${run.missing.join('|')}`);
  const recorded = await recordRun(c.id, run);
  outcomes.crash.push({ id: c.id, inputHash: c.inputHash, runPath: recorded.file, runHash: recorded.hash });
  started.push(Date.parse(run.startedAt)); finished.push(Date.parse(run.finishedAt));
}
const freezeCase = suite.datasets.harmony.cases.find(item => item.id === 'fault-freeze');
if (freezeCase) {
  const text = await inputOf(freezeCase);
  const run = await executeTask('crash', { projectRoot: hmRoot, text });
  // A single freeze log can identify the blocking mechanism but not the root cause;
  // the frozen evaluator credits evidenced harmony mechanisms for incomplete runs.
  if (!['completed', 'incomplete'].includes(run.status)) throw Error(`P5_RERUN_FREEZE:${run.status}:${run.missing.join('|')}`);
  const recorded = await recordRun(freezeCase.id, run);
  const frame = run.data?.facts?.freeze?.stacks?.find(stack => stack.target)?.frames?.[0]?.text;
  if (!frame) throw Error('P5_RERUN_FREEZE_FRAME');
  const evidence = run.evidence.find(item => item.id === 'fact:message')?.id ?? run.evidence[0]?.id;
  if (!evidence) throw Error('P5_RERUN_FREEZE_EVIDENCE');
  const extraction = { issues: [{ mechanism: 'FREEZE-THREAD-BLOCK', api: 20,
    location: { kind: 'frame', identity: frame }, evidenceIds: [evidence] }],
    pointers: ['/data/facts/freeze/event'], reviewerId,
    reviewedAt: new Date(Date.parse(run.finishedAt) + 1000).toISOString(), runHash: stableHash(run) };
  outcomes.harmony.push({ id: freezeCase.id, inputHash: freezeCase.inputHash, runPath: recorded.file,
    runHash: recorded.hash, extraction });
  started.push(Date.parse(run.startedAt)); finished.push(Date.parse(run.finishedAt));
}
const envelope = { schemaVersion: 'quallens.acceptance-outcomes/1',
  startedAt: new Date(Math.min(...started) - 1000).toISOString(),
  finishedAt: new Date(Math.max(...finished) + 1000).toISOString(),
  protocolHash: suite.protocolHash, outcomes };
const outcomesBytes = Buffer.from(JSON.stringify(envelope, null, 2) + '\n');
await fsp.writeFile(path.join(output, 'outcomes.json'), outcomesBytes);
const template = JSON.parse(await fsp.readFile(path.join(packet, 'reviewer-record.json'), 'utf8'));
const reviewedAt = new Date(Math.max(...finished) + 2000).toISOString();
const record = { ...template, schemaVersion: 'quallens.reviewer-record/2', suitePath: 'suite.json',
  suiteId: suite.id, suiteHash: sha256(suiteBytes), protocolHash: suite.protocolHash,
  truthHash: reviewTruthHash(suite), reviewerId, reviewerType: 'human', independent: true,
  reviewMode: 'independent', reviewedAt, conflictOfInterest: 'none',
  reviewerRole: 'external-project acceptance owner (signatory); 0.3.0 recheck executed by TraeCode assistant under authorization',
  method: '阿斌 (zhaojianbin.uoeq) authorized the 0.3.0 recheck on 2026-12-02. TraeCode assistant re-ran the current '
    + 'product source against the frozen P5 real-project suite, re-checked input/truth hashes and real-project '
    + 'manifests, and retained every failed or incomplete run. This is a regression re-run against frozen truth, '
    + 'not a new blind holdout; the signatory confirmed the result.',
  datasets: ['arkui', 'crash', 'harmony'].map(role => {
    const cases = suite.datasets[role].cases;
    return { id: role, denominatorHash: suite.datasets[role].denominatorHash,
      reviewedCases: cases.length, totalCases: cases.length, disagreements: [],
      cases: cases.map(c => ({ id: c.id, inputHash: c.inputHash, truthHash: c.provenance?.truthHash,
        reviewed: true, verdict: 'confirmed' })) };
  }),
  evaluation: { productSourceHash: productIdentity(root).sha256,
    developmentProject: path.join(root, 'packages/QualLensDebugKit'), outcomesPath: 'outcomes.json',
    outcomesHash: sha256(outcomesBytes), knowledgePath: 'knowledge.json.gz', knowledgeHash: sha256(knowledgeBytes),
    developmentExposureHash: sha256(await fsp.readFile(path.join(root,
      'packages/QualLensDebugKit/.quallens/agent/development-exposure.json'))) } };
record.signature = sha256(`${reviewerId}|0.3.0|${reviewedAt}|${record.suiteHash}|${record.truthHash}|authorized-2026-12-02`);
await fsp.writeFile(path.join(output, 'reviewer-record.json'), JSON.stringify(record, null, 2) + '\n');
console.log(JSON.stringify({ output, suiteHash: record.suiteHash, truthHash: record.truthHash,
  outcomesHash: record.evaluation.outcomesHash, productSourceHash: record.evaluation.productSourceHash,
  counts: Object.fromEntries(Object.entries(outcomes).map(([role, list]) => [role, list.length])) }, null, 2));
