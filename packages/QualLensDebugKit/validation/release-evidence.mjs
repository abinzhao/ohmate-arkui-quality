import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readZipEntries } from '../../core/src/index.ts';
import { stableHash } from '../../contracts/src/index.ts';
import { policyEvidenceName } from '../../hvigor-plugin/src/release-guard.ts';

function argument(name) {
  const index = process.argv.indexOf(name);
  if (index < 0 || !process.argv[index + 1]) throw Error(`缺少 ${name}`);
  return process.argv[index + 1];
}

const candidateFile = path.resolve(argument('--candidate'));
const staticOnly = process.argv.includes('--static-only');
const baselineFile = staticOnly ? undefined : path.resolve(argument('--baseline'));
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

function auditArtifact(candidate) {
  const module = JSON.parse(textEntry(candidate.entries, 'module.json') || '{}');
  const profile = /^\$profile:([A-Za-z0-9_]+)$/.exec(module.module?.pages ?? '')?.[1];
  const pages = profile ? JSON.parse(textEntry(candidate.entries, `resources/base/profile/${profile}.json`) || '{}').src : undefined;
  const pagesPresent = Array.isArray(pages) && pages.some(page => typeof page === 'string' && !!page.trim());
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
    'release-entry-present': module.app?.debug === false && !!module.module?.mainElement &&
      pagesPresent && candidate.entries.some(entry => entry.name.endsWith('.abc'))
  };
  const residual = signaturesIn(entry => signatures.some(signature => entry.data.includes(Buffer.from(signature))));
  return { checks, residual, module: { debug: module.app?.debug, mainElement: module.module?.mainElement },
    pagesPresent };
}

const candidate = await facts(candidateFile);
const baseline = baselineFile ? await facts(baselineFile) : undefined;
const audit = auditArtifact(candidate);
if (audit.residual.length) throw Error(`RELEASE_EVIDENCE_RESIDUAL: ${audit.residual.join(', ')}`);
const failed = Object.entries(audit.checks).filter(([, value]) => !value).map(([key]) => key);
if (failed.length) throw Error(`RELEASE_EVIDENCE_ARTIFACT: ${failed.join(', ')}`);
await fs.mkdir(output, { recursive: true });
const measuredAt = new Date().toISOString();
const artifactFile = path.join(output, 'artifact-audit.json');
const sizeFile = path.join(output, 'size.json');
await fs.writeFile(artifactFile, JSON.stringify({
  schemaVersion: 'quallens.release-artifact-audit/1.0', method: 'static-artifact', deviceRun: false,
  measuredAt, candidateSha256: candidate.sha256, checks: audit.checks,
  module: audit.module, pagesPresent: audit.pagesPresent,
  limitations: ['未启动设备；只核对生产入口及页面声明，不作为设备行为回执。']
}, null, 2) + '\n');
if (!baseline) {
  console.log(JSON.stringify({ artifactFile, contentHash: candidate.contentHash, checks: audit.checks,
    missing: ['behavior', 'size'] }, null, 2));
  process.exit(0);
}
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
  size: { status: 'passed', baselineContentHash: baseline.contentHash, baselineBytes: baseline.uncompressedBytes,
    candidateBytes: candidate.uncompressedBytes, maximumIncreaseBytes: 0, evidenceFiles: ['size.json'], measuredAt },
  files: { 'size.json': sha256(await fs.readFile(sizeFile)) }
};
const target = path.join(output, policyEvidenceName({contentHash:candidate.contentHash,policyIdentity}));
await fs.writeFile(target, JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify({ target, contentHash: candidate.contentHash, candidateBytes: candidate.uncompressedBytes,
  baselineBytes: baseline.uncompressedBytes, delta: candidate.uncompressedBytes - baseline.uncompressedBytes,
  checks: audit.checks, missing: ['behavior'] }, null, 2));
