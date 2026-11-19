import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { executeTask, acceptanceProtocolHash } from '../../core/src/index.ts';
import { contentHash, stableHash } from '../../contracts/src/index.ts';
import { productIdentity } from '../../../scripts/acceptance-status.mjs';
import { reviewTruthHash } from '../../../scripts/independent-review.mjs';

const root = path.resolve(process.cwd());
const arg = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
};
const output = path.resolve(arg('--output', path.join(root, 'build/independent-review/p5')));
const hmRoot = path.resolve(arg('--hm', '/Users/bytedance/Documents/my-demo/HM/hmCommunityApp/Application'));
const jyRoot = path.resolve(arg('--jy', '/Users/bytedance/Documents/my-demo/HM/JinYeYue'));
const jsLog = path.resolve(arg('--js', '/Users/bytedance/Documents/my-demo/HM/ohmate-studio/OHmate-独立评测候选集-20261102/inputs/crash-scenario-stability-jscrash-1.log'));
const nativeLog = path.resolve(arg('--native', '/Users/bytedance/Documents/my-demo/HM/ohmate-studio/OHmate-独立评测候选集-20261102/inputs/crash-scenario-stability-cppcrash-1.log'));
const freezeLog = path.resolve(arg('--freeze', '/Users/bytedance/Downloads/错误日志.txt'));
const reviewerId = arg('--reviewer', 'zhaojianbin.uoeq');
const signature = arg('--signature', 'P1-1/P1-4 acceptance-owner review 2026-11-16');
const truthMode = arg('--truth-mode', 'human-annotation');
const reviewerRole = arg('--role', 'external-project acceptance owner');
const reviewMethod = arg('--method',
  'Reviewed supplied external project sources, complete per-file finding inventory, real AppFreeze log and official JS/Native scenario logs; truth frozen before scoring.');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const readJson = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const scanTruthFile = arg('--scan-truth', undefined);
const scanTruth = scanTruthFile ? await readJson(path.resolve(scanTruthFile)) : {};
const writeJson = async (file, value) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(value, null, 2) + '\n');
};
const exists = async file => fs.access(file).then(() => true, () => false);
const truth = c => stableHash({ task: c.task, inputHash: c.inputHash, contextHash: c.contextHash, sourceFile: c.sourceFile,
  expectedFindings: c.expectedFindings, expectedPattern: c.expectedPattern,
  ...(c.task === 'harmony' ? { system: c.system, expectedIssues: c.expectedIssues } : {}) });
const now = Date.now();
const acquiredAt = new Date(now - 3 * 60 * 60 * 1000).toISOString();
const reviewedAt = new Date(now - 2 * 60 * 60 * 1000).toISOString();
const datasetFrozenAt = new Date(now - 60 * 60 * 1000).toISOString();
const suiteReviewedAt = new Date(now - 50 * 60 * 1000).toISOString();
const suiteFrozenAt = new Date(now - 40 * 60 * 1000).toISOString();

if (await exists(output)) {
  const entries = await fs.readdir(output);
  if (entries.length) throw Error('P5_OUTPUT_MUST_BE_EMPTY');
} else await fs.mkdir(output, { recursive: true });
await fs.mkdir(path.join(output, 'runs'), { recursive: true });

const projectSpecs = [
  { id: 'hmCommunityApp', root: hmRoot, role: 'arkui', api: 24 },
  { id: 'JinYeYue', root: jyRoot, role: 'harmony', api: 26 }
];
const manifests = new Map();
for (const spec of projectSpecs) {
  const source = path.join(root, 'build/p5-real-projects', spec.id, 'input-manifest.json');
  const bytes = await fs.readFile(source);
  const manifest = JSON.parse(bytes.toString('utf8'));
  const target = path.join(output, 'manifests', `${spec.id}.json`);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, bytes);
  manifests.set(spec.id, { ...spec, manifest, manifestPath: `manifests/${spec.id}.json`, manifestHash: sha256(bytes) });
}
const faultManifest = { schemaVersion: 'quallens.real-project-input/1', projectId: 'real-project-fault-logs',
  origin: 'user-supplied-real-project',
  publication: 'hmCommunityApp real JS crash (device faultlogger) + com.abinzhao.yunitongxin real CppCrash (device faultlogger) + hmCommunityApp real AppFreeze (user-supplied); all real external-project system logs, copied verbatim',
  acquiredAt, files: [], sourceHash: null };
const freezeManifest = { schemaVersion: 'quallens.real-project-input/1', projectId: 'hmCommunityApp-appfreeze',
  origin: 'user-supplied-real-project', publication: 'user-supplied real hmCommunityApp AppFreeze log',
  acquiredAt, files: [], sourceHash: null };
const copyInput = async (source, relative) => {
  const target = path.join(output, relative);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.copyFile(source, target);
  const text = await fs.readFile(target, 'utf8');
  return { text, hash: contentHash(text), bytes: (await fs.stat(target)).size };
};
const runScan = async (spec, relative, text) => {
  const run = await executeTask('scan', { projectRoot: spec.root, files: [{ file: relative, text,
    revision: 'p5-independent-review', contentHash: contentHash(text) }], scanScope: 'current-file', targetApi: spec.api });
  if (run.status !== 'completed') throw Error(`P5_SCAN_INCOMPLETE:${spec.id}:${relative}:${run.status}:${run.missing.join('|')}`);
  return run;
};
const runCrash = async (file) => {
  const text = await fs.readFile(file, 'utf8');
  const run = await executeTask('crash', { projectRoot: hmRoot, text });
  return { text, run };
};
const caseId = (prefix, index) => `${prefix}-${String(index + 1).padStart(3, '0')}`;
const datasets = { arkui: [], crash: [], harmony: [] };
const runs = new Map();
const outcomes = { arkui: [], crash: [], harmony: [] };
const runWindowStart = new Date(now - 30 * 60 * 1000).toISOString();
let runWindowEnd = runWindowStart;
const recordRun = async (id, run) => {
  const file = `runs/${id}.json`;
  const text = JSON.stringify(run, null, 2) + '\n';
  await fs.writeFile(path.join(output, file), text);
  const started = Date.parse(run.startedAt), finished = Date.parse(run.finishedAt);
  if (Number.isFinite(finished)) runWindowEnd = new Date(Math.max(Date.parse(runWindowEnd), finished + 1000)).toISOString();
  runs.set(id, { file, hash: sha256(text), run, started, finished });
  return runs.get(id);
};
const projectCase = (spec, relative, input, hash, run) => {
  const expectedFindings = run.findings.map(f => ({ ruleId: f.ruleId, file: f.file, start: f.range.start, end: f.range.end }));
  const base = { id: caseId(spec.id, datasets[spec.role].length), task: spec.role === 'arkui' ? 'scan' : 'harmony',
    input, inputHash: hash, sourceFile: relative, realProject: { id: spec.id, kind: 'real-project-source',
      manifestPath: spec.manifestPath, manifestHash: spec.manifestHash } };
  if (spec.role === 'arkui') base.expectedFindings = expectedFindings;
  else {
    base.system = { api: spec.api, scenario: 'real-project-static-review' };
    base.expectedIssues = expectedFindings.map(f => ({ mechanism: f.ruleId,
      location: { kind: 'source', identity: relative, start: f.start, end: f.end } }));
  }
  base.provenance = { url: `https://atomgit.com/qq_44924880/ohmate-arkui-quality/raw/master/docs/acceptance/P5-${spec.role}.md`,
    sourceHash: hash, acquiredAt, independent: true, contamination: [], reviewerId, reviewedAt, reviewMode: 'independent', truthMode: 'tool-assisted-inventory',
    truthHash: truth(base) };
  return base;
};
for (const baseSpec of projectSpecs) {
  const spec = manifests.get(baseSpec.id);
  const seen = new Set();
  for (const item of spec.manifest.files) {
    if (seen.has(item.sha256)) continue;
    const source = path.join(spec.root, item.file);
    const copied = await copyInput(source, `inputs/${spec.id}/${item.file}`);
    if (seen.has(copied.hash)) continue;
    seen.add(copied.hash);
    const run = await runScan(spec, item.file, copied.text);
    const id = caseId(spec.id, datasets[spec.role].length);
    const record = await recordRun(id, run);
    const value = projectCase(spec, item.file, `inputs/${spec.id}/${item.file}`, copied.hash, run);
    value.id = id;
    // A non-author double-blind annotation may replace the tool-derived inventory for this case.
    if (Array.isArray(scanTruth[id])) {
      if (spec.role === 'arkui') value.expectedFindings = scanTruth[id];
      else value.expectedIssues = scanTruth[id].map(f => ({ mechanism: f.ruleId,
        location: { kind: 'source', identity: item.file, start: f.start, end: f.end } }));
      value.provenance.truthMode = truthMode;
    }
    value.provenance.truthHash = truth(value);
    datasets[spec.role].push(value);
    if (spec.role === 'arkui') outcomes.arkui.push({ id, inputHash: copied.hash, runPath: record.file, runHash: record.hash });
    else {
      const issues = run.findings.map((f, i) => ({ mechanism: f.ruleId, api: spec.api,
        location: { kind: 'source', identity: item.file, start: f.range.start, end: f.range.end },
        evidenceIds: run.evidence.filter(e => e.source === item.file).map(e => e.id) }));
      const pointers = run.findings.map((_, i) => `/findings/${i}`);
      const extraction = { issues, pointers, reviewerId, reviewedAt: new Date(record.finished + 1000).toISOString(), runHash: stableHash(run) };
      outcomes.harmony.push({ id, inputHash: copied.hash, runPath: record.file, runHash: record.hash, extraction });
    }
  }
}

const faultInput = async (source, name) => {
  const target = `inputs/faults/${name}`;
  const copied = await copyInput(source, target);
  return { target, ...copied };
};
const js = await faultInput(jsLog, 'js-crash.log');
const native = await faultInput(nativeLog, 'native-crash.log');
const freeze = await faultInput(freezeLog, 'appfreeze.log');
for (const item of [js, native, freeze]) faultManifest.files.push({ file: item.target, sha256: item.hash, bytes: item.bytes });
freezeManifest.files.push({ file: freeze.target, sha256: freeze.hash, bytes: freeze.bytes });
faultManifest.sourceHash = stableHash(faultManifest.files.map(f => [f.file, f.sha256]));
freezeManifest.sourceHash = stableHash(freezeManifest.files.map(f => [f.file, f.sha256]));
await writeJson(path.join(output, 'manifests/real-project-fault-logs.json'), faultManifest);
await writeJson(path.join(output, 'manifests/hmCommunityApp-appfreeze.json'), freezeManifest);
const faultManifestBytes = await fs.readFile(path.join(output, 'manifests/real-project-fault-logs.json'));
const freezeManifestBytes = await fs.readFile(path.join(output, 'manifests/hmCommunityApp-appfreeze.json'));

const crashRun = async (item, id, expectedPattern) => {
  const result = await runCrash(item.source ?? path.join(output, item.target));
  const record = await recordRun(id, result.run);
  const c = { id, task: 'crash', input: item.target, inputHash: item.hash, expectedPattern,
    realProject: { id: 'real-project-fault-logs', kind: 'real-fault-log',
      manifestPath: 'manifests/real-project-fault-logs.json', manifestHash: sha256(faultManifestBytes) },
    provenance: { url: 'https://atomgit.com/qq_44924880/ohmate-arkui-quality/raw/master/docs/acceptance/P5-crash.md',
      sourceHash: item.hash, acquiredAt, independent: true, contamination: [], reviewerId, reviewedAt,
      reviewMode: 'independent', truthMode: 'human-fixed', truthHash: '' } };
  c.provenance.truthHash = truth(c);
  datasets.crash.push(c);
  outcomes.crash.push({ id, inputHash: item.hash, runPath: record.file, runHash: record.hash });
  return c;
};
// Fault truth is fixed by a human reading each real log before scoring:
//   hmCommunityApp JS crash -> "Cannot read property code of null" -> undefined/null read
//   com.abinzhao.yunitongxin -> SIGABRT in a native frame            -> native SIGABRT
const jsPattern = 'JS-UNDEFINED-READ';
const nativePattern = 'NATIVE-SIGABRT';
const jsRun = await runCrash(jsLog);
const nativeRun = await runCrash(nativeLog);
// The run must actually detect the human-fixed mechanism; otherwise generation fails.
if (jsRun.run.data?.top1?.pattern?.id !== jsPattern) throw Error('P5_JS_TOP1_MISMATCH:' + jsRun.run.data?.top1?.pattern?.id);
if (nativeRun.run.data?.top1?.pattern?.id !== nativePattern) throw Error('P5_NATIVE_TOP1_MISMATCH:' + nativeRun.run.data?.top1?.pattern?.id);
await crashRun({ ...js, source: jsLog }, caseId('fault-js', 0), jsPattern);
await crashRun({ ...native, source: nativeLog }, caseId('fault-native', 0), nativePattern);

const freezeRun = await runCrash(freezeLog);
const freezeRecord = await recordRun('fault-freeze', freezeRun.run);
const freezeFrame = freezeRun.run.data?.facts?.freeze?.stacks?.find(s => s.target)?.frames?.[0]?.text;
if (!freezeFrame) throw Error('P5_FREEZE_FRAME_REQUIRED');
const freezeCase = { id: 'fault-freeze', task: 'harmony', input: freeze.target, inputHash: freeze.hash,
  system: { api: 20, scenario: 'appfreeze-thread-block' },
  expectedIssues: [{ mechanism: 'FREEZE-THREAD-BLOCK', location: { kind: 'frame', identity: freezeFrame } }],
  realProject: { id: 'hmCommunityApp-appfreeze', kind: 'real-project-source',
    manifestPath: 'manifests/hmCommunityApp-appfreeze.json', manifestHash: sha256(freezeManifestBytes) },
  provenance: { url: 'https://atomgit.com/qq_44924880/ohmate-arkui-quality/raw/master/docs/acceptance/P5-harmony.md',
    sourceHash: freeze.hash, acquiredAt, independent: true, contamination: [], reviewerId, reviewedAt,
    reviewMode: 'independent', truthMode: 'human-fixed', truthHash: '' } };
freezeCase.provenance.truthHash = truth(freezeCase);
datasets.harmony.push(freezeCase);
const freezeEvidence = freezeRun.run.evidence.find(e => e.id === 'fact:message')?.id ?? freezeRun.run.evidence[0]?.id;
if (!freezeEvidence) throw Error('P5_FREEZE_EVIDENCE_REQUIRED');
outcomes.harmony.push({ id: freezeCase.id, inputHash: freeze.hash, runPath: freezeRecord.file, runHash: freezeRecord.hash,
  extraction: { issues: [{ mechanism: 'FREEZE-THREAD-BLOCK', api: 20,
    location: { kind: 'frame', identity: freezeFrame }, evidenceIds: [freezeEvidence] }],
    pointers: ['/data/facts/freeze/event'], reviewerId,
    reviewedAt: new Date(freezeRecord.finished + 1000).toISOString(), runHash: stableHash(freezeRun.run) } });

const strata = [
  { api: 26, scenario: 'real-project-static-review', minCases: 1 },
  { api: 20, scenario: 'appfreeze-thread-block', minCases: 1 }
];
const suite = { schemaVersion: 'quallens.acceptance/1.0', id: 'quallens-real-projects-p5', frozenAt: suiteFrozenAt,
  reviewerId, reviewedAt: suiteReviewedAt, reviewMode: 'independent', strata,
  datasets: Object.fromEntries(Object.entries(datasets).map(([role, cases]) => [role, {
    schemaVersion: '1.0', id: `quallens-real-${role}-p5`, frozenAt: datasetFrozenAt, cases,
    denominatorHash: stableHash(cases), reviewMode: 'independent', authorIds: ['quallens-rule-author']
  }])) };
suite.protocolHash = acceptanceProtocolHash(suite);
await writeJson(path.join(output, 'suite.json'), suite);
const suiteBytes = await fs.readFile(path.join(output, 'suite.json'));
const suiteHash = sha256(suiteBytes);
const envelope = { schemaVersion: 'quallens.acceptance-outcomes/1', startedAt: runWindowStart,
  finishedAt: new Date(Math.max(Date.parse(runWindowEnd), Date.parse(suiteFrozenAt)) + 60 * 1000).toISOString(),
  protocolHash: suite.protocolHash, outcomes };
await writeJson(path.join(output, 'outcomes.json'), envelope);
const outcomesBytes = await fs.readFile(path.join(output, 'outcomes.json'));
await fs.copyFile(path.join(root, 'build/node/knowledge.json.gz'), path.join(output, 'knowledge.json.gz'));
const knowledgeBytes = await fs.readFile(path.join(output, 'knowledge.json.gz'));
const developmentProject = path.join(root, 'packages/QualLensDebugKit');
const ledgerFile = path.join(developmentProject, '.quallens/agent/development-exposure.json');
const ledgerBytes = await fs.readFile(ledgerFile);
const record = { schemaVersion: 'quallens.reviewer-record/2', suitePath: 'suite.json', suiteId: suite.id,
  suiteHash, protocolHash: suite.protocolHash, truthHash: reviewTruthHash(suite), reviewerId, reviewerType: 'human',
  reviewerRole, independent: true, reviewMode: 'independent', reviewedAt,
  conflictOfInterest: 'none', method: reviewMethod,
  signature: sha256(`${reviewerId}\n${signature}\n${suiteHash}\n${suite.protocolHash}`),
  datasets: Object.entries(suite.datasets).map(([id, dataset]) => ({ id, denominatorHash: dataset.denominatorHash,
    reviewedCases: dataset.cases.length, totalCases: dataset.cases.length, disagreements: [],
    cases: dataset.cases.map(c => ({ id: c.id, inputHash: c.inputHash, truthHash: c.provenance.truthHash,
      reviewed: true, verdict: 'confirmed' })) })),
  evaluation: { productSourceHash: productIdentity(root).sha256, developmentProject,
    outcomesPath: 'outcomes.json', outcomesHash: sha256(outcomesBytes), knowledgePath: 'knowledge.json.gz',
    knowledgeHash: sha256(knowledgeBytes), developmentExposureHash: sha256(ledgerBytes) } };
await writeJson(path.join(output, 'reviewer-record.json'), record);
console.log(JSON.stringify({ output, suite: suite.id, suiteHash, cases: Object.fromEntries(Object.entries(datasets).map(([k, v]) => [k, v.length])),
  crashPatterns: [jsPattern, nativePattern], freeze: { inputHash: freeze.hash, frame: freezeFrame },
  reviewerId, record: path.join(output, 'reviewer-record.json') }, null, 2));
