import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = name => args.includes(`--${name}`);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const evidenceDir = path.resolve(option('evidence', path.join(root, 'packages/QualLensDebugKit/validation/evidence')));
const pluginPath = path.resolve(option('plugin', path.join(root, `adapters/deveco/build/distributions/quallens-deveco-plugin-${version}.zip`)));
const harPath = path.resolve(option('har', path.join(root, `dist/quallens-${version}/quallens-debug-kit-${version}.har`)));
const cliPath = path.resolve(option('cli', path.join(root, `dist/quallens-${version}/quallens-cli-${version}.tgz`)));
const hostFile = flag('write-template') ? path.join(evidenceDir, 'host-acceptance.json') :
  path.resolve(option('host-record', path.join(evidenceDir, 'host-acceptance.json')));
const liveFile = path.join(evidenceDir, 'live-providers.json');
export const HOST_EVIDENCE_SCHEMA = 'quallens.host-evidence/2';
export const HOST_ITEMS = ['stream-refresh', 'approval-during-stream', 'cancel-stops-delta',
  'result-replaces-delta', 'protocol-2.1-rejects-old', 'presentation-matrix'];
const hash = file => {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
  } catch { return null; }
};
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const evidenceFile = entry => {
  const file = path.isAbsolute(entry) ? entry : path.resolve(path.dirname(hostFile), entry);
  try { return fs.statSync(file).isFile() && fs.statSync(file).size > 0 ? file : null; } catch { return null; }
};
const relative = file => {
  const value = path.relative(root, file);
  return value.startsWith('..') || path.isAbsolute(value) ? file : value;
};
function writeTemplate() {
  fs.mkdirSync(evidenceDir, { recursive: true });
  const host = {
    schemaVersion: HOST_EVIDENCE_SCHEMA, generatedAt: new Date().toISOString(),
    package: { pluginZip: { path: relative(pluginPath), sha256: hash(pluginPath) },
      debugKitHar: { path: relative(harPath), sha256: hash(harPath) },
      cliTgz: { path: relative(cliPath), sha256: hash(cliPath) } },
    host: { version: '', configuration: '', project: '' },
    items: HOST_ITEMS.map((id, index) => ({ id, order: index + 1, status: 'unverified',
      evidence: [], reason: '未在隔离 DevEco 执行' }))
  };
  const live = { schemaVersion: 'quallens.live-evidence/1', generatedAt: new Date().toISOString(),
    runs: ['deepseek'].map(provider => ({ provider, status: 'skipped', executedAt: null,
      durationMs: null, errorCode: null, usageObserved: false, reason: '未配置凭据' })) };
  for (const [file, data] of [[hostFile, host], [liveFile, live]]) {
    if (fs.existsSync(file) && !flag('force')) {
      console.log(`keep ${path.relative(root, file)} (use --force to overwrite)`);
      continue;
    }
    fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
    console.log(`wrote ${path.relative(root, file)}`);
  }
}
function checkHost() {
  const expectedHash = option('host-sha256');
  let data;
  try {
    const bytes = fs.readFileSync(hostFile);
    if (flag('host-sha256') && (typeof expectedHash !== 'string' || !/^[a-f0-9]{64}$/.test(expectedHash) ||
      createHash('sha256').update(bytes).digest('hex') !== expectedHash))
      return ['registered host receipt changed', ['registered host receipt changed']];
    data = JSON.parse(bytes.toString('utf8'));
  } catch { /* 缺失或不可读的登记原件保持未验证。 */ }
  if (!data || data.schemaVersion !== HOST_EVIDENCE_SCHEMA)
    return ['missing or invalid host evidence', ['missing or invalid host evidence']];
  const issues = [];
  if (typeof data.host?.version !== 'string' || !data.host.version.trim()) issues.push('host version is empty');
  const currentPlugin = hash(pluginPath), currentHar = hash(harPath), currentCli = hash(cliPath);
  if (!currentPlugin || !currentHar || !currentCli) issues.push('current package artifacts are missing');
  if (data.package?.pluginZip?.sha256 !== currentPlugin) issues.push('plugin ZIP hash does not match the current build');
  if (data.package?.debugKitHar?.sha256 !== currentHar) issues.push('Debug Kit HAR hash does not match the current build');
  if (data.package?.cliTgz?.sha256 !== currentCli) issues.push('CLI TGZ hash does not match the current build');
  const items = Array.isArray(data.items) ? data.items : [];
  for (const id of HOST_ITEMS) {
    const item = items.find(entry => entry?.id === id);
    if (!item) { issues.push(`${id}: missing`); continue; }
    if (item.status !== 'verified') { issues.push(`${id}: ${item.status ?? 'unverified'}`); continue; }
    if (item.verification !== 'current-package-rerun')
      issues.push(`${id}: ${item.verification ?? 'missing verification provenance'}`);
    if (typeof item.verifiedAt !== 'string' || !Number.isFinite(Date.parse(item.verifiedAt)))
      issues.push(`${id}: verifiedAt is missing or invalid`);
    const files = Array.isArray(item.evidence) ? item.evidence.filter(evidenceFile) : [];
    if (!files.length) issues.push(`${id}: no readable evidence file`);
  }
  return [issues.length ? issues.join('; ') : '', issues];
}
function checkLive() {
  const data = readJson(liveFile);
  if (!data || data.schemaVersion !== 'quallens.live-evidence/1')
    return ['missing or invalid live evidence', ['missing or invalid live evidence']];
  const runs = Array.isArray(data.runs) ? data.runs : [], issues = [];
  let successes = 0;
  for (const provider of ['deepseek']) {
    const run = runs.find(entry => entry?.provider === provider);
    if (!run) { issues.push(`${provider}: missing`); continue; }
    if (run.status === 'success') {
      if (typeof run.executedAt !== 'string' || !run.executedAt) issues.push(`${provider}: executedAt is empty`);
      else successes++;
    } else if (run.status === 'skipped') {
      if (typeof run.reason !== 'string' || !run.reason.trim()) issues.push(`${provider}: skipped without reason`);
    } else {
      issues.push(`${provider}: ${run.status ?? 'unverified'}${run.errorCode ? ` (${run.errorCode})` : ''}`);
    }
  }
  if (!successes) issues.push('no live provider succeeded');
  if (successes && (!data.pluginSha256 || data.pluginSha256 !== hash(pluginPath)))
    issues.push('live provider receipt does not match the current plugin ZIP');
  return [issues.length ? issues.join('; ') : '', issues];
}
if (flag('write-template')) {
  writeTemplate();
  process.exit(0);
}
const [hostReason, hostIssues] = checkHost();
const [liveReason, liveIssues] = checkLive();
console.log(`host: ${hostReason ? 'unverified' : 'verified'}${hostReason ? ` (${hostReason})` : ''}`);
console.log(`live: ${liveReason ? 'unverified' : 'verified'}${liveReason ? ` (${liveReason})` : ''}`);
console.log(`evidence: ${path.relative(root, evidenceDir)}`);
let failed = false;
if (flag('require-host-evidence') && hostIssues.length) { failed = true; console.error('HOST_EVIDENCE_REQUIRED'); }
if (flag('require-live') && liveIssues.length) { failed = true; console.error('LIVE_EVIDENCE_REQUIRED'); }
if (failed) process.exit(2);
