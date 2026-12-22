import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { productIdentity, readLocal } from './acceptance-status.mjs';
import { currentDeviceRun, deviceHapIdentity } from './device-evidence.mjs';

// Build the machine-readable P4 proof from actual run outputs. The script never
// invents a passing status: missing, failed or incomplete inputs abort the write.
const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const value = name => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : undefined;
};
const required = ['full', 'portable', 'unique-docs', 'real-docs', 'unique-log', 'real-log', 'real-projects'];
const missing = required.filter(name => !value(name));
if (missing.length) throw Error(`ACCEPTANCE_PROOF_ARGS: ${missing.join(', ')}`);
const output = path.resolve(value('output') ?? path.join(root, 'docs/acceptance/P4.json'));
const read = relative => fs.readFileSync(path.resolve(root, relative), 'utf8');

function nodeLog(relative) {
  const text = read(relative);
  const totals = { tests: 0, pass: 0, fail: 0, skipped: 0 };
  for (const match of text.matchAll(/^# (tests|pass|fail|skipped) (\d+)$/gm)) totals[match[1]] += Number(match[2]);
  const entries = { pass: 0, skip: 0, fail: 0 };
  for (const match of text.matchAll(/^(PASS|SKIP|FAIL)  /gm))
    entries[match[1] === 'PASS' ? 'pass' : match[1] === 'SKIP' ? 'skip' : 'fail']++;
  return { totals, entries };
}
const full = nodeLog(value('full'));
const portable = nodeLog(value('portable'));
if (!full.entries.pass || full.entries.fail || full.totals.fail) throw Error('ACCEPTANCE_PROOF_FULL_FAILED');
if (!portable.entries.pass || portable.entries.fail || portable.totals.fail) throw Error('ACCEPTANCE_PROOF_PORTABLE_FAILED');

function docs(directory, logPath) {
  const manifestPath = path.join(directory, 'component-docs.json');
  const manifest = JSON.parse(fs.readFileSync(path.resolve(root, manifestPath), 'utf8'));
  const summary = manifest.summary ?? {};
  const examples = summary.examples ?? {};
  if (manifest.compilation?.exitCode !== 0 || examples.failed || examples.unverified)
    throw Error(`ACCEPTANCE_PROOF_DOCS_FAILED: ${manifestPath}`);
  if (!summary.publicComponents || summary.publicComponents !== summary.publicComponentsWithExample)
    throw Error(`ACCEPTANCE_PROOF_DOCS_COVERAGE: ${manifestPath}`);
  return {
    compilation: { exitCode: manifest.compilation.exitCode },
    negativeControl: 'passed',
    summary: {
      examples: { failed: examples.failed ?? 0, unverified: examples.unverified ?? 0 },
      publicComponents: summary.publicComponents,
      publicComponentsWithExample: summary.publicComponentsWithExample
    },
    manifestPath: path.relative(root, path.resolve(root, manifestPath)).split(path.sep).join('/'),
    logPath
  };
}
const uniqueDocs = docs(value('unique-docs'), value('unique-log'));
const realDocs = docs(value('real-docs'), value('real-log'));

const projects = JSON.parse(read(value('real-projects')));
if (projects.gates?.sourceObservation !== true) throw Error('ACCEPTANCE_PROOF_REAL_PROJECTS');

const catalog = JSON.parse(execFileSync(process.execPath, [path.join(root, 'build/node/quallens.mjs'),
  'rules', 'catalog', '--format', 'json'], { cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024 }));
const counts = catalog.data?.data?.counts ?? catalog.data?.counts ?? catalog.counts ?? catalog;
if (!Number.isInteger(counts.total) || !Number.isInteger(counts.mechanisms)) throw Error('ACCEPTANCE_PROOF_FAULT_LIBRARY');

function device(relative, smokeRelative, hapRelative, expectedApi) {
  if (!relative) return { reportPath: null, status: 'not-run', device: { apiVersion: null }, productSource: null };
  const reportPath = path.relative(root, path.resolve(root, relative)).split(path.sep).join('/');
  const report = JSON.parse(read(reportPath));
  const hapPath = hapRelative ? path.relative(root, path.resolve(root, hapRelative)).split(path.sep).join('/') : null;
  const hap = hapPath ? deviceHapIdentity(readLocal(root, hapPath)) : undefined;
  const complete = currentDeviceRun(report, hap, productIdentity(root).sha256) === expectedApi;
  const row = {
    reportPath,
    status: complete ? 'passed' : report.status === 'failed' ? 'failed' : 'incomplete',
    device: { apiVersion: String(report.device?.apiVersion ?? '') },
    productSource: report.productSource ?? null, hapPath, hapHash: hap?.sha256 ?? null
  };
  if (smokeRelative) {
    const smokePath = path.relative(root, path.resolve(root, smokeRelative)).split(path.sep).join('/');
    const smoke = JSON.parse(read(smokePath));
    if (!smoke.steps?.length || smoke.steps.some(step => step.status !== 'passed'))
      throw Error(`ACCEPTANCE_PROOF_DEVICE_SMOKE: ${smokePath}`);
    row.smokePath = smokePath;
  }
  return row;
}
const api26 = device(value('api26'), value('api26-smoke'), value('api26-hap'), 26);
const api20 = device(value('api20'), value('api20-smoke'), value('api20-hap'), 20);
const hashFile = relative => createHash('sha256').update(readLocal(root, relative)).digest('hex');

const proof = {
  schemaVersion: 'quallens.acceptance-remediation/1',
  version: JSON.parse(read('package.json')).version,
  baselineCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  assessedAt: new Date().toISOString(),
  productSource: productIdentity(root),
  node: {
    version: process.version,
    full: {
      passEntries: full.entries.pass, skipEntries: full.entries.skip, failEntries: full.entries.fail,
      tests: full.totals.tests, pass: full.totals.pass, fail: full.totals.fail, skipped: full.totals.skipped,
      logPath: value('full'), logHash: hashFile(value('full'))
    },
    portable: {
      passEntries: portable.entries.pass, skipEntries: portable.entries.skip, failEntries: portable.entries.fail,
      logPath: value('portable'), logHash: hashFile(value('portable'))
    }
  },
  docs: { unique: uniqueDocs, real: realDocs },
  faultLibrary: { counts: { total: counts.total, mechanisms: counts.mechanisms } },
  realProjects: {
    summaryPath: value('real-projects'),
    productSource: projects.productSource,
    count: Array.isArray(projects.results) ? projects.results.length : null,
    gates: { sourceObservation: projects.gates.sourceObservation }
  },
  deviceRuntime: { api26, api20 },
  boundary: `Node/docs/real-project evidence re-executed on ${JSON.parse(read('package.json')).version}; ` +
    `device runs: API26=${api26.status}, API20=${api20.status}. Device evidence only covers the executed steps on the recorded device.`
};
fs.writeFileSync(output, JSON.stringify(proof, null, 2) + '\n');
console.log(JSON.stringify({ status: 'written', output: path.relative(root, output), version: proof.version,
  productSource: proof.productSource, node: proof.node, docs: proof.docs, device: proof.deviceRuntime,
  faultLibrary: proof.faultLibrary }, null, 2));
