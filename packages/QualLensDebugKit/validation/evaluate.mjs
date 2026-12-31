import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, stableHash } from '../../contracts/src/index.ts';
import { auditDataset, evaluateOutcomes, validateEvaluationCases, evaluateAcceptance, outcomeFromRun } from '../../core/src/evaluation.ts';
import { KnowledgeIndex } from '../../core/src/knowledge.ts';
import { readDevelopmentExposure } from '../../agent-runtime/src/index.ts';
import { reviewedCrashObservation } from './business-root-review.mjs';

const [datasetFile, outcomeFile, knowledgeFile, developmentProject] = process.argv.slice(2);
if (!datasetFile) throw Error('Usage: run.mjs evaluate.mjs DATASET [OUTCOMES|-] [KNOWLEDGE_PACK] [DEVELOPMENT_PROJECT]');
const readJson = async file => {
  if ((await fs.stat(file)).size > 32 * 1024 * 1024) throw Error('EVALUATION_FILE_LIMIT');
  return JSON.parse(await fs.readFile(file, 'utf8'));
};
const dataset = await readJson(datasetFile);
const suite = dataset.schemaVersion === 'quallens.acceptance/1.0';
const roles = ['arkui', 'crash', 'harmony'];
const datasets = suite ? roles.map(role => dataset.datasets?.[role]).filter(Boolean) : [dataset];
const base = await fs.realpath(path.dirname(path.resolve(datasetFile)));
const within = async (base, file) => {
  if (typeof file !== 'string' || !file || path.isAbsolute(file)) throw Error('EVALUATION_INPUT_PATH');
  const target = await fs.realpath(path.resolve(base, file));
  if (!target.startsWith(base + path.sep) || !(await fs.stat(target)).isFile()) throw Error('EVALUATION_INPUT_PATH');
  return target;
};
let totalBytes = 0;
for (const entry of datasets) {
validateEvaluationCases(entry.cases);
for (const c of entry.cases) {
  const input = await within(base, c.input);
  const size = (await fs.stat(input)).size;
  totalBytes += size;
  if (size > 8 * 1024 * 1024 || totalBytes > 32 * 1024 * 1024) throw Error('EVALUATION_INPUT_SIZE');
  const text = await fs.readFile(input, 'utf8');
  if (contentHash(text) !== c.inputHash) throw Error(`EVALUATION_INPUT_HASH: ${c.id}`);
  if (c.task === 'scan' && Array.isArray(c.expectedFindings) &&
    c.expectedFindings.some(f => f.file !== (c.sourceFile ?? c.input) || f.end > text.length))
    throw Error(`EVALUATION_SOURCE_RANGE: ${c.id}`);
  if (c.annotation?.sourceFile) {
    const evidencePath = await within(base, c.annotation.sourceFile);
    const source = await readJson(evidencePath);
    if (source.textHash !== c.provenance?.sourceHash || contentHash(source.text) !== source.textHash ||
      source.url !== c.provenance.url ||
      source.text.slice(c.annotation.sourceOffset, c.annotation.sourceOffset + c.annotation.sourceLength) !== text)
      throw Error(`EVALUATION_SOURCE_HASH: ${c.id}`);
  }
}
}
const knowledgeHashes = [], knowledgeUrls = [];
if (knowledgeFile) {
  // 发行知识包可为索引或旧 gzip；去重审计只枚举目录，不解压所有原文。
  const knowledge = await KnowledgeIndex.load(knowledgeFile);
  for (let offset = 0; ; offset += 100) {
    const { items, total } = knowledge.catalog(offset, 100);
    for (const item of items) {
      knowledgeHashes.push(item.sourceHash);
      if (item.url) knowledgeUrls.push(item.url);
    }
    if (offset + items.length >= total) break;
  }
}
const freeze = outcomeFile === '--freeze';
if (freeze) {
  // Never rewrite reviewed truth hashes: edits after review must be rejected.
  for (const entry of datasets) {
    entry.frozenAt ??= new Date().toISOString();
    entry.denominatorHash = stableHash(entry.cases);
  }
  dataset.frozenAt ??= new Date().toISOString();
}
const envelope = outcomeFile && outcomeFile !== '-' && !freeze ? await readJson(outcomeFile) : undefined;
const runStarted = Date.parse(envelope?.startedAt ?? '');
const runFinished = Date.parse(envelope?.finishedAt ?? '');
if (suite && envelope && (!Number.isFinite(runStarted) || !Number.isFinite(runFinished) ||
  runStarted < Date.parse(dataset.frozenAt ?? '') || runFinished < runStarted || runFinished > Date.now()))
  throw Error('EVALUATION_RUN_WINDOW');
// The operator selects the actual development project; outcomes cannot replace or clear its exposure ledger.
let exposure = null, exposureError = '';
try { if (developmentProject) exposure = await readDevelopmentExposure(await fs.realpath(developmentProject)); }
catch (error) { exposureError = String(error); }
// `startedAt` bounds stale run artifacts; human extraction happens after each run.
// Keep the evaluation time separate so a reviewed extraction can be later than the
// run window without being rejected as future-dated.
const context = {
  evaluatedAt: envelope?.finishedAt ?? new Date().toISOString(),
  knowledgeHashes, knowledgeUrls,
  developmentHashes: [...(envelope?.developmentHashes ?? []), ...(exposure?.hashes ?? [])],
  authorIds: [...new Set([...(dataset.authorIds ?? []), ...datasets.flatMap(d => d.authorIds ?? [])])]
};
const preliminary = suite ? evaluateAcceptance(dataset, undefined, context) : null;
const audit = preliminary?.audit ?? auditDataset(dataset, context);
if (!exposure) { audit.eligible = false; audit.blockers.push(exposureError ? 'DEVELOPMENT_EXPOSURE_CORRUPT' : 'DEVELOPMENT_PROJECT_NOT_CHECKED'); }
if (!knowledgeFile) { audit.eligible = false; audit.blockers.push('KNOWLEDGE_BUNDLE_NOT_CHECKED'); }
if (freeze && audit.eligible) {
  await fs.writeFile(path.resolve(datasetFile) + '.frozen.json', JSON.stringify(dataset, null, 2) + '\n', { flag: 'wx' });
}
let metrics = null;
let report = preliminary;
if (audit.eligible && envelope) {
  const outcomeBase = await fs.realpath(path.dirname(path.resolve(outcomeFile)));
  let artifactBytes = 0;
  const readOutcomes = async (entry, outcomes) => {
    if (!Array.isArray(outcomes) || outcomes.length > entry.cases.length) throw Error('EVALUATION_OUTCOMES');
    const seen = new Set();
    return Promise.all(outcomes.map(async result => {
      const c = entry.cases.find(c => c.id === result?.id);
      if (!c || seen.has(c.id) || result.inputHash !== c.inputHash) throw Error('EVALUATION_RUN_IDENTITY');
      seen.add(c.id);
      if (!result.runPath) {
        if (!['failed', 'cancelled', 'queued', 'running', 'incomplete'].includes(result.status) ||
          ['pattern', 'findings', 'issues', 'extraction', 'businessReadout'].some(key => result[key] !== undefined))
          throw Error('EVALUATION_RUN_ARTIFACT');
        return { id: c.id, status: result.status };
      }
      const artifact = await within(outcomeBase, result.runPath), size = (await fs.stat(artifact)).size;
      artifactBytes += size;
      if (size > 32 * 1024 * 1024 || artifactBytes > 128 * 1024 * 1024) throw Error('EVALUATION_RUN_SIZE');
      const text = await fs.readFile(artifact, 'utf8');
      if (contentHash(text) !== result.runHash) throw Error('EVALUATION_RUN_HASH');
      const run = JSON.parse(text), started = Date.parse(run.startedAt), finished = Date.parse(run.finishedAt);
      if (!Number.isFinite(started) || !Number.isFinite(finished) || started < runStarted ||
        finished < started || finished > (suite ? runFinished : Date.now())) throw Error('EVALUATION_RUN_TIME');
      const reviewContext = { ...context, runHash: result.runHash,
        reviewerIds: [c.provenance?.reviewerId, suite ? dataset.reviewerId : undefined],
        evaluatedAt: new Date().toISOString() };
      const outcome = outcomeFromRun(c, run, result.extraction, reviewContext);
      const business = reviewedCrashObservation(run, result.businessReadout, reviewContext);
      return { ...outcome, ...(business ? { business } : {}),
        runPath: result.runPath, runHash: result.runHash, durationMs: finished - started };
    }));
  };
  if (suite) {
    if (envelope.protocolHash !== dataset.protocolHash || !envelope.outcomes ||
      Object.keys(envelope.outcomes).some(key => !roles.includes(key))) throw Error('EVALUATION_RUN_IDENTITY');
    const outcomes = Object.fromEntries(await Promise.all(roles.map(async role =>
      [role, await readOutcomes(dataset.datasets[role], envelope.outcomes[role] ?? [])])));
    report = evaluateAcceptance(dataset, outcomes, context);
    metrics = report.metrics;
  } else {
    if (envelope.denominatorHash !== stableHash(dataset.cases)) throw Error('EVALUATION_RUN_IDENTITY');
    metrics = evaluateOutcomes(dataset.cases, await readOutcomes(dataset, envelope.outcomes));
  }
}
console.log(JSON.stringify({ datasetId: dataset.id, inputBytesVerified: totalBytes, audit,
  exposure: exposure ? { scope: exposure.scope, hash: exposure.hash, count: exposure.hashes.length } : null,
  metrics, gates: audit.eligible && report ? report.gates : { double80: null, double90: null },
  status: !audit.eligible ? 'blocked-qualification' : report?.status ?? (!metrics ? 'awaiting-outcomes' : 'scored-single-dataset'),
  note: 'Metadata, artifact hashes and pointers cannot authenticate reviewers, the semantic correctness of manual report extraction, or a complete development history. Retain external blind review, ledger snapshot and source-independence evidence. Single datasets never establish double80.' }, null, 2));
process.exitCode = !audit.eligible ? 2 : report?.status === 'failed-threshold' ? 3 : 0;
