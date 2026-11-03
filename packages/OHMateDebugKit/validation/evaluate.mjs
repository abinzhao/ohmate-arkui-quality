import fs from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { contentHash, stableHash } from '../../contracts/src/index.ts';
import { auditDataset, evaluateOutcomes, truthHash, validateEvaluationCases } from '../../core/src/evaluation.ts';
import { KnowledgeIndex } from '../../core/src/knowledge.ts';
import { readDevelopmentExposure } from '../../agent-runtime/src/index.ts';

const [datasetFile, outcomeFile, knowledgeFile, developmentProject] = process.argv.slice(2);
if (!datasetFile) throw Error('Usage: run.mjs evaluate.mjs DATASET [OUTCOMES|-] [KNOWLEDGE_GZIP] [DEVELOPMENT_PROJECT]');
const readJson = async file => {
  if ((await fs.stat(file)).size > 32 * 1024 * 1024) throw Error('EVALUATION_FILE_LIMIT');
  return JSON.parse(await fs.readFile(file, 'utf8'));
};
const dataset = await readJson(datasetFile);
const base = await fs.realpath(path.dirname(path.resolve(datasetFile)));
let totalBytes = 0;
for (const c of dataset.cases) {
  if (typeof c.input !== 'string' || path.isAbsolute(c.input)) throw Error('EVALUATION_INPUT_PATH');
  const input = await fs.realpath(path.resolve(base, c.input));
  if (!input.startsWith(base + path.sep) || !(await fs.stat(input)).isFile()) throw Error('EVALUATION_INPUT_PATH');
  const size = (await fs.stat(input)).size;
  totalBytes += size;
  if (size > 8 * 1024 * 1024 || totalBytes > 32 * 1024 * 1024) throw Error('EVALUATION_INPUT_SIZE');
  const text = await fs.readFile(input, 'utf8');
  if (contentHash(text) !== c.inputHash) throw Error(`EVALUATION_INPUT_HASH: ${c.id}`);
  if (c.task === 'scan' && Array.isArray(c.expectedFindings) &&
    c.expectedFindings.some(f => f.file !== (c.sourceFile ?? c.input) || f.end > text.length))
    throw Error(`EVALUATION_SOURCE_RANGE: ${c.id}`);
  if (c.annotation?.sourceFile) {
    const evidencePath = await fs.realpath(path.resolve(base, c.annotation.sourceFile));
    if (!evidencePath.startsWith(base + path.sep)) throw Error('EVALUATION_SOURCE_PATH');
    const source = await readJson(evidencePath);
    if (source.textHash !== c.provenance?.sourceHash || contentHash(source.text) !== source.textHash ||
      source.url !== c.provenance.url ||
      source.text.slice(c.annotation.sourceOffset, c.annotation.sourceOffset + c.annotation.sourceLength) !== text)
      throw Error(`EVALUATION_SOURCE_HASH: ${c.id}`);
  }
}
let knowledge = [];
if (knowledgeFile) {
  const buffer = await fs.readFile(knowledgeFile);
  if (buffer.length > 24 * 1024 * 1024) throw Error('KNOWLEDGE_SIZE');
  const corpus = JSON.parse(gunzipSync(buffer, { maxOutputLength: 100 * 1024 * 1024 }).toString('utf8'));
  new KnowledgeIndex(corpus);
  knowledge = corpus.sources;
  if (!Array.isArray(knowledge)) throw Error('KNOWLEDGE_SCHEMA');
}
const freeze = outcomeFile === '--freeze';
if (freeze) {
  validateEvaluationCases(dataset.cases);
  // Review identity/time must already be supplied. This operation only seals the reviewed bytes.
  for (const c of dataset.cases) if (c.provenance) c.provenance.truthHash = truthHash(c);
  dataset.frozenAt = new Date().toISOString();
  dataset.denominatorHash = stableHash(dataset.cases);
}
const envelope = outcomeFile && outcomeFile !== '-' && !freeze ? await readJson(outcomeFile) : undefined;
// The operator selects the actual development project; outcomes cannot replace or clear its exposure ledger.
let exposure = null, exposureError = '';
try { if (developmentProject) exposure = await readDevelopmentExposure(await fs.realpath(developmentProject)); }
catch (error) { exposureError = String(error); }
const audit = auditDataset(dataset, {
  evaluatedAt: envelope?.startedAt ?? new Date().toISOString(),
  knowledgeHashes: knowledge.map(item => item.hash), knowledgeUrls: knowledge.flatMap(item => item.url ? [item.url] : []),
  developmentHashes: [...(envelope?.developmentHashes ?? []), ...(exposure?.hashes ?? [])], authorIds: dataset.authorIds ?? []
});
if (!exposure) { audit.eligible = false; audit.blockers.push(exposureError ? 'DEVELOPMENT_EXPOSURE_CORRUPT' : 'DEVELOPMENT_PROJECT_NOT_CHECKED'); }
if (!knowledgeFile) { audit.eligible = false; audit.blockers.push('KNOWLEDGE_BUNDLE_NOT_CHECKED'); }
if (freeze && audit.eligible) {
  await fs.writeFile(path.resolve(datasetFile) + '.frozen.json', JSON.stringify(dataset, null, 2) + '\n', { flag: 'wx' });
}
let metrics = null;
if (audit.eligible && envelope) {
  if (envelope.denominatorHash !== stableHash(dataset.cases) || !Array.isArray(envelope.outcomes) ||
    envelope.outcomes.some(result => result.inputHash !== dataset.cases.find(c => c.id === result.id)?.inputHash))
    throw Error('EVALUATION_RUN_IDENTITY');
  metrics = evaluateOutcomes(dataset.cases, envelope.outcomes);
}
console.log(JSON.stringify({ datasetId: dataset.id, inputBytesVerified: totalBytes, audit,
  exposure: exposure ? { scope: exposure.scope, hash: exposure.hash, count: exposure.hashes.length } : null,
  metrics, double80: audit.eligible && metrics?.scan.discoveryRate >= .8 && metrics?.crash.top1Rate >= .8,
  status: !audit.eligible ? 'blocked-qualification' : !metrics ? 'awaiting-outcomes' : 'scored',
  note: 'Metadata audit cannot authenticate reviewers or prove that the supplied development project has an unaltered complete history. Retain external review, ledger snapshot and source-independence evidence.' }, null, 2));
process.exitCode = audit.eligible ? 0 : 2;
