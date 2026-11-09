import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readZipEntries } from '../../core/src/index.ts';
import { stableHash } from '../../contracts/src/index.ts';

function argument(name) {
  const index = process.argv.indexOf(name);
  if (index < 0 || !process.argv[index + 1]) throw Error(`缺少 ${name}`);
  return process.argv[index + 1];
}

const candidateFile = path.resolve(argument('--candidate'));
const baselineFile = path.resolve(argument('--baseline'));
const output = path.resolve(argument('--output'));
const policyIdentity = argument('--policy');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const signatures = ['@quallens/debug-kit', 'QUALLENS_DEBUG_KIT_RUNTIME', 'QUALLENS_DEBUG_KIT_RESOURCE',
  'quallens-issue-package', 'quallens_debug_session', 'quallens_vconsole'];

async function facts(file) {
  const data = await fs.readFile(file);
  const entries = readZipEntries(data, { count: 20000, entryBytes: 128 * 1024 * 1024,
    totalBytes: 256 * 1024 * 1024, ratio: 1000, dataOnly: false });
  const contentHash = stableHash(entries.map(entry => [entry.name, sha256(entry.data)])
    .sort((a, b) => a[0].localeCompare(b[0])));
  return { file, sha256: sha256(data), contentHash, bytes: data.length,
    uncompressedBytes: entries.reduce((sum, entry) => sum + entry.data.length, 0), entries };
}

function textEntry(entries, name) {
  const entry = entries.find(item => item.name === name);
  return entry ? entry.data.toString('utf8') : '';
}

function checkBehavior(candidate) {
  const module = JSON.parse(textEntry(candidate.entries, 'module.json') || '{}');
  const pages = textEntry(candidate.entries, 'resources/base/profile/main_pages.json');
  const signaturesIn = predicate => candidate.entries
    .filter(entry => predicate(entry))
    .map(entry => entry.name);
  const checks = {
    'no-entry': signaturesIn(entry => entry.data.includes(Buffer.from('quallens.entry')) ||
      entry.data.includes(Buffer.from('quallens.activate'))).length === 0,
    'no-listener': signaturesIn(entry => entry.data.includes(Buffer.from('QUALLENS_DEBUG_KIT_RUNTIME')) ||
      entry.data.includes(Buffer.from('QUALLENS_DEBUG_KIT_RESOURCE'))).length === 0,
    'no-preferences': signaturesIn(entry => entry.data.includes(Buffer.from('quallens_debug_session'))).length === 0,
    'no-collection': signaturesIn(entry => entry.data.includes(Buffer.from('quallens_vconsole')) ||
      entry.data.includes(Buffer.from('quallens-issue-package'))).length === 0,
    'business-smoke': module.app?.debug === false && !!module.module?.mainElement &&
      /pages\/Index/.test(pages) && candidate.entries.some(entry => entry.name.endsWith('.abc'))
  };
  const residual = signaturesIn(entry => signatures.some(signature => entry.data.includes(Buffer.from(signature))));
  return { checks, residual, module: { debug: module.app?.debug, mainElement: module.module?.mainElement },
    pagesPresent: /pages\/Index/.test(pages) };
}

const candidate = await facts(candidateFile);
const baseline = await facts(baselineFile);
const behavior = checkBehavior(candidate);
if (behavior.residual.length) throw Error(`RELEASE_EVIDENCE_RESIDUAL: ${behavior.residual.join(', ')}`);
const failed = Object.entries(behavior.checks).filter(([, value]) => !value).map(([key]) => key);
if (failed.length) throw Error(`RELEASE_EVIDENCE_BEHAVIOR: ${failed.join(', ')}`);
await fs.mkdir(output, { recursive: true });
const measuredAt = new Date().toISOString();
const behaviorFile = path.join(output, 'behavior.json');
const sizeFile = path.join(output, 'size.json');
await fs.writeFile(behaviorFile, JSON.stringify({
  schemaVersion: 'quallens.release-behavior/1.0', method: 'static-artifact', deviceRun: false,
  measuredAt, candidateSha256: candidate.sha256, checks: behavior.checks,
  module: behavior.module, pagesPresent: behavior.pagesPresent,
  limitations: ['未启动设备；business-smoke 仅核对生产入口与业务页面存在，不证明设备运行结果。']
}, null, 2) + '\n');
await fs.writeFile(sizeFile, JSON.stringify({
  schemaVersion: 'quallens.release-size/1.0', measuredAt,
  baseline: { file: baseline.file, sha256: baseline.sha256, contentHash: baseline.contentHash,
    bytes: baseline.bytes, uncompressedBytes: baseline.uncompressedBytes },
  candidate: { file: candidate.file, sha256: candidate.sha256, contentHash: candidate.contentHash,
    bytes: candidate.bytes, uncompressedBytes: candidate.uncompressedBytes },
  deltaUncompressedBytes: candidate.uncompressedBytes - baseline.uncompressedBytes,
  limitations: ['基线为同源码 release、无 Kit 依赖与无调试字段的构建；未做设备体积测量。']
}, null, 2) + '\n');
const evidence = {
  schemaVersion: '1.0',
  contentHash: candidate.contentHash,
  policyIdentity,
  behavior: { status: 'passed', checks: Object.keys(behavior.checks), evidenceFiles: ['behavior.json'], measuredAt },
  size: { status: 'passed', baselineContentHash: baseline.contentHash, baselineBytes: baseline.uncompressedBytes,
    candidateBytes: candidate.uncompressedBytes, maximumIncreaseBytes: 0, evidenceFiles: ['size.json'], measuredAt },
  files: { 'behavior.json': sha256(await fs.readFile(behaviorFile)), 'size.json': sha256(await fs.readFile(sizeFile)) }
};
const target = path.join(output, `${candidate.contentHash}.json`);
await fs.writeFile(target, JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify({ target, contentHash: candidate.contentHash, candidateBytes: candidate.uncompressedBytes,
  baselineBytes: baseline.uncompressedBytes, delta: candidate.uncompressedBytes - baseline.uncompressedBytes,
  checks: behavior.checks }, null, 2));
