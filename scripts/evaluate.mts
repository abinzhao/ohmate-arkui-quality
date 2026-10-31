import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { CORE_VERSION, contentHash, stableHash, validateMessage } from '../packages/contracts/src/index.js';
import { evaluateOutcomes, type EvaluationCase, type EvaluationOutcome } from '../packages/core/src/evaluation.js';
import { discoverParser } from '../packages/core/src/parser.js';
import { RULE_VERSION } from '../packages/core/src/scan.js';
import { KNOWLEDGE_VERSION, PATTERNS } from '../packages/core/src/crash.js';
import { projectContext } from '../packages/core/src/context.js';
import { evaluationArtifacts, excludedEvaluationSources, evaluationModelIdentity,
  type EvaluationArtifacts, type EvaluationModel } from './evaluation-artifacts.mjs';

const filename = process.argv[2];
if (!filename) throw Error('EVALUATION_INPUT_REQUIRED: pnpm evaluate <frozen-manifest.json>；独立集尚未提供，不生成指标');
const manifestPath = path.resolve(filename);
const base = await fs.realpath(path.dirname(manifestPath));
const stat = await fs.lstat(manifestPath);
if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2 * 1024 * 1024) throw Error('EVALUATION_MANIFEST_SIZE');
const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as {
  schemaVersion: string; split: string; frozenAt: string; reviewer: string; provenance: string;
  frozenHash: string; cases: EvaluationCase[]; environment: { core: string; rules: string; knowledge: string; knowledgeHash: string;
    parser: string; artifacts: EvaluationArtifacts; sourceExclusionsHash?: string; model?: EvaluationModel }; timeoutMs?: number;
};
const { frozenHash, ...frozen } = manifest;
if (manifest.schemaVersion !== '1.0' || !['development', 'independent'].includes(manifest.split) ||
  !Number.isFinite(Date.parse(manifest.frozenAt)) || !Array.isArray(manifest.cases) || !manifest.cases.length || manifest.cases.length > 10000 ||
  stableHash(frozen) !== frozenHash) throw Error('EVALUATION_FROZEN_HASH');
if (manifest.split === 'independent' && (!manifest.reviewer?.trim() || !manifest.provenance?.trim()))
  throw Error('EVALUATION_PROVENANCE_REQUIRED');
const environment = manifest.environment;
if (environment.core !== CORE_VERSION || environment.rules !== RULE_VERSION || environment.knowledge !== KNOWLEDGE_VERSION ||
  environment.knowledgeHash !== stableHash(PATTERNS) || environment.parser !== discoverParser().version)
  throw Error('EVALUATION_ENVIRONMENT_CHANGED');
const bridge = path.resolve('build/node/bridge.mjs');
if (!(await fs.stat(bridge)).isFile()) throw Error('EVALUATION_BUILD_REQUIRED');
const checkArtifacts = async () => {
  if (stableHash(environment.artifacts) !== stableHash(await evaluationArtifacts(process.cwd())))
    throw Error('EVALUATION_ARTIFACT_CHANGED');
};
await checkArtifacts();
const excluded = manifest.split === 'independent' ? await excludedEvaluationSources(process.cwd()) : undefined;
if (excluded && environment.sourceExclusionsHash !== excluded.hash) throw Error('EVALUATION_EXCLUSIONS_CHANGED');
const inputs = new Map<string, Record<string, unknown>>();
// 全部输入在第一例运行前核对；运行失败依旧进入逐例结果。
for (const c of manifest.cases) {
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(c.id) || !['scan', 'crash'].includes(c.task) ||
    path.isAbsolute(c.input) || c.input.split(/[\\/]/).includes('..')) throw Error('EVALUATION_CASE_PATH');
  const candidate = path.resolve(base, c.input);
  const actual = await fs.realpath(candidate);
  const inputStat = await fs.lstat(candidate);
  if (!actual.startsWith(base + path.sep) || inputStat.isSymbolicLink() || !inputStat.isFile() ||
    inputStat.size > 4 * 1024 * 1024) throw Error('EVALUATION_INPUT_PATH');
  const text = await fs.readFile(candidate, 'utf8');
  if (contentHash(text) !== c.inputHash) throw Error('EVALUATION_INPUT_CHANGED');
  const payload = JSON.parse(text);
  if (c.task === 'scan' && !Array.isArray(c.expectedFindings) || c.task === 'crash' && typeof c.expectedPattern !== 'string')
    throw Error('EVALUATION_TRUTH');
  if (payload.model || payload.importPath) throw Error('EVALUATION_INLINE_INPUT_ONLY');
  if (manifest.split === 'independent') {
    const provenance = (c as EvaluationCase & { provenance?: {
      partition: string; sourceId: string; license: string; reviewer: string; reviewedAt: string;
      sourceHashes: string[]; truthHash: string;
    } }).provenance;
    if (!provenance || provenance.partition !== 'independent' || !provenance.sourceId?.trim() ||
      !provenance.license?.trim() || provenance.reviewer !== manifest.reviewer ||
      !Number.isFinite(Date.parse(provenance.reviewedAt)) || Date.parse(provenance.reviewedAt) > Date.parse(manifest.frozenAt) ||
      !Array.isArray(provenance.sourceHashes) || !provenance.sourceHashes.length ||
      provenance.sourceHashes.some(hash => !/^[a-f0-9]{64}$/.test(hash)) ||
      provenance.truthHash !== stableHash(c.task === 'scan' ? c.expectedFindings : c.expectedPattern))
      throw Error('EVALUATION_CASE_PROVENANCE_REQUIRED');
    const originals: string[] = c.task === 'scan'
      ? (payload.files ?? []).map((file: { text: string }) => contentHash(file.text)) : [contentHash(payload.text ?? '')];
    if (!originals.length || originals.some(hash => !provenance.sourceHashes.includes(hash)))
      throw Error('EVALUATION_SOURCE_HASH');
    if (excluded!.ids.has(provenance.sourceId) || [...originals, c.inputHash, ...provenance.sourceHashes]
      .some(hash => excluded!.hashes.has(hash))) throw Error('EVALUATION_SOURCE_OVERLAP');
  }
  if (c.task === 'scan' && (!c.contextHash || c.contextHash !==
      (await projectContext(payload.projectRoot, payload.configurationFiles)).inputHash))
    throw Error('EVALUATION_CONTEXT_CHANGED');
  inputs.set(c.id, { ...payload, ...(c.task === 'crash' && environment.model ? {
    model: { endpoint: environment.model.endpoint, model: environment.model.model }
  } : {}) });
}
const checkModel = async () => {
  if (!manifest.cases.some(c => c.task === 'crash') || manifest.split !== 'independent') return;
  if (!environment.model?.identityHash) throw Error('EVALUATION_MODEL_IDENTITY_REQUIRED');
  if (environment.model.identityHash !== await evaluationModelIdentity(environment.model))
    throw Error('EVALUATION_MODEL_CHANGED');
};
await checkModel();
evaluateOutcomes(manifest.cases, []);
const output = path.resolve('build/evaluation', frozenHash);
await fs.mkdir(output, { recursive: true });
await fs.writeFile(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
const outcomes: EvaluationOutcome[] = [];
for (const c of manifest.cases) {
  await checkArtifacts();
  if (c.task === 'crash') await checkModel();
  const start = performance.now();
  const outcome: EvaluationOutcome = { id: c.id, status: 'failed' };
  try {
    const run = await new Promise<any>((resolve, reject) => {
      const child = spawn(process.execPath, [bridge], { stdio: ['pipe', 'pipe', 'ignore'] });
      let buffer = '', settled = false;
      const finish = (error?: Error, run?: unknown) => {
        if (settled) return;
        settled = true; clearTimeout(timer); child.kill();
        if (error) reject(error); else resolve(run);
      };
      const timer = setTimeout(() => finish(Error('EVALUATION_TIMEOUT')),
        Math.max(100, Math.min(120000, manifest.timeoutMs ?? 60000)));
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        if (settled) return;
        buffer += chunk;
        if (Buffer.byteLength(buffer) > 8 * 1024 * 1024) { finish(Error('PROTOCOL_SIZE')); return; }
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
          try {
            const message = validateMessage(line);
            if (message.messageType === 'hello') child.stdin.write(JSON.stringify({ schemaVersion: '1.0',
              requestId: c.id, messageType: 'request', taskType: c.task, payload: inputs.get(c.id) }) + '\n');
            if (message.requestId !== c.id) continue;
            if (message.messageType === 'result') finish(undefined, message.result);
            if (message.messageType === 'error') finish(Error(message.error?.message ?? 'PROTOCOL_ERROR'));
          } catch (error) { finish(error as Error); }
        }
      });
      child.on('error', error => finish(error));
      child.stdin.on('error', error => finish(error));
      child.on('exit', code => finish(Error(`EVALUATION_BRIDGE_EXIT ${code}`)));
    });
    if (c.task === 'scan' && run.environment?.contextHash !== c.contextHash)
      throw Error('EVALUATION_CONTEXT_CHANGED_DURING_RUN');
    const runPath = `${c.id}.json`;
    await fs.writeFile(path.join(output, runPath), JSON.stringify(run, null, 2));
    Object.assign(outcome, { status: run.status, findings: run.findings,
      pattern: run.data?.ai?.output?.patternId, modelStatus: run.data?.ai?.status, runPath });
  } catch (e) { outcome.error = e instanceof Error ? e.message : String(e); }
  outcome.durationMs = performance.now() - start; outcomes.push(outcome);
  await checkArtifacts();
  if (c.task === 'crash') await checkModel();
}
const report = { split: manifest.split, frozenHash, inputSource: manifest.provenance, environment,
  ...(excluded ? { sourceExclusionsHash: excluded.hash, provenanceReview: '组织方仍需核验合法性、人员独立性及近似重复来源；自动检查仅覆盖已知来源和原始内容哈希' } : {}),
  ...evaluateOutcomes(manifest.cases, outcomes), thresholds: { scan: 0.8, crash: 0.8 } };
await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ split: report.split, scan: report.scan, crash: report.crash, output }, null, 2));
if (report.split !== 'independent' || (report.scan.discoveryRate ?? 0) < 0.8 || (report.crash.top1Rate ?? 0) < 0.8)
  process.exitCode = 1;
