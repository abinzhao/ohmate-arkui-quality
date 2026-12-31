import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import packageMeta from '../package.json' with { type: 'json' };
import { productIdentity } from './acceptance-status.mjs';
import { entries as suiteEntries, sdkEntries } from './test-entries.mjs';

// C-REL 冻结前准备检查：只读汇总本地已有证据与缺口。
// 不构建、不升版本、不发布，不访问网络、真实宿主或设备，认证人员或独立准确率。
export const RELEASE_READINESS_SCHEMA = 'quallens.release-readiness/1';
export const DEFAULT_TARGET_VERSION = packageMeta.version;
const root = path.resolve(import.meta.dirname, '..');
const VERSION = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/;
const HASH = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const CHECK_META = {
  'source-version': { title: '版本单一源与目标冻结', requirements: ['REL-05'] },
  'release-consistency': { title: '四件套、发行回执与发行说明一致性', requirements: ['REL-03', 'REL-05'] },
  'performance-receipts': { title: 'REL-01 发行性能清单与 12 类正式收据', requirements: ['REL-01', 'REL-02', 'REL-03'] },
  'acceptance-matrix': { title: '当前验收矩阵与 P0/课题出口', requirements: ['REL-03'] },
  'host-device-matrix': { title: '能力矩阵宿主与设备层级', requirements: ['REL-02'] },
  'host-evidence': { title: '宿主与模型证据绑定当前产物', requirements: ['REL-02'] },
  'ci-receipts': { title: '两条 CI 分线真实回执', requirements: ['REL-04'] },
  'independent-review': { title: '非作者独立复核与双门限', requirements: ['REL-06'] }
};
const bound = (value, max = 500) => typeof value === 'string' ? value.slice(0, max) : '';

export function overallStatus(checks) {
  if (!Array.isArray(checks) || !checks.length || checks.some(check => !['ready', 'pending', 'failed'].includes(check?.status)))
    throw Error('READINESS_CHECKS_INVALID');
  if (checks.some(check => check.status === 'failed')) return { status: 'failed', exitCode: 1 };
  if (checks.some(check => check.status === 'pending')) return { status: 'pending', exitCode: 2 };
  return { status: 'ready', exitCode: 0 };
}

export function classifySourceVersion({ version, target, lockstepOk, lockstepOutput = '' }) {
  if (typeof version !== 'string' || !VERSION.test(version)) return { status: 'failed', reason: 'PACKAGE_VERSION_INVALID' };
  if (typeof target !== 'string' || !VERSION.test(target)) return { status: 'failed', reason: 'TARGET_VERSION_INVALID' };
  if (!lockstepOk) return { status: 'failed', reason: 'VERSION_LOCKSTEP_FAILED',
    details: { current: version, target, output: bound(lockstepOutput, 1000) } };
  if (version !== target) return { status: 'pending', reason: 'VERSION_NOT_FROZEN',
    details: { current: version, target }, action: `冻结时统一更新版本单一源到 ${target}` };
  return { status: 'ready', reason: 'VERSION_LOCKSTEP', details: { version } };
}

const REFRESH_CODES = new Set(['RECEIPT_SOURCE', 'P4_SOURCE_STALE', 'MATRIX_SOURCE_STALE', 'ACCEPTANCE_STATUS_FAILED',
  'P4_MISSING', 'MATRIX_MISSING', 'RECEIPT_MISSING', 'RECEIPT_VERSION', 'REL01_PERFORMANCE:2', 'REL01_PERFORMANCE:0']);
// 干净检出还没有 dist 与校验清单时属于可重新构建的缺证；只有清单失配等冲突才算失败。
const refreshCode = code => REFRESH_CODES.has(code) || /^(?:RECEIPT_ARTIFACT|MATRIX_ARTIFACT_MISSING|MATRIX_ARTIFACT_STALE|DIST_MISSING|DIST_CHECKSUMS_MISSING|DIST_SUMS_MISSING)/.test(code);

export function classifyReleaseCheck({ result, targetVersion, currentVersion, notesReady, acceptanceReady }) {
  if (!result || !['passed', 'failed'].includes(result.status) || !Array.isArray(result.errors))
    return { status: 'failed', reason: 'RELEASE_CHECK_INVALID' };
  const errors = result.errors.filter(code => typeof code === 'string');
  // 干净检出没有 dist 时，提交回执与本地空产物集的条目数差异同样属于待重建缺证。
  const missingDist = errors.some(code => code.startsWith('DIST_MISSING'));
  const hard = errors.filter(code => !refreshCode(code) && !(missingDist && code === 'RECEIPT_FILES'));
  if (hard.length) return { status: 'failed', reason: 'RELEASE_CHECK_FAILED', details: { errors: hard } };
  const missingDocs = [];
  if (!notesReady) missingDocs.push(`docs/releases/${targetVersion}.md`);
  if (!acceptanceReady) missingDocs.push(`docs/acceptance/${targetVersion}.md`);
  if (errors.length || result.status !== 'passed' || currentVersion !== targetVersion || missingDocs.length) {
    const reason = currentVersion !== targetVersion ? 'RELEASE_NOT_FROZEN'
      : missingDocs.length && !errors.length && result.status === 'passed' ? 'RELEASE_DOCS_MISSING' : 'RELEASE_REFRESH_REQUIRED';
    return { status: 'pending', reason, details: {
      version: result.version ?? currentVersion, target: targetVersion, errors,
      ...(missingDocs.length ? { missingDocs } : {}) } };
  }
  return { status: 'ready', reason: 'RELEASE_CONSISTENT',
    details: { version: result.version, artifacts: Array.isArray(result.artifacts) ? result.artifacts.length : 0 } };
}

export function classifyPerformanceGate({ manifestExists, openItems = [], exitCode, stdout = '', stderr = '' }) {
  if (!manifestExists) return { status: 'pending', reason: 'PERFORMANCE_MANIFEST_MISSING',
    action: '为该目标版本建立 release-performance 清单并装配 12 类正式收据' };
  const orders = Object.fromEntries(Array.from(stdout.matchAll(/^REL01_ORDER_RESULT: (forward|reverse) ([012])$/gm),
    ([, order, code]) => [order, Number(code)]));
  // 清单中的注记来自采集当时；通过完整复算后，只显示当前仍未关闭的项。
  const detail = { orders, openItems: exitCode !== 0 && Array.isArray(openItems) ? openItems.map(item => bound(item, 300)).slice(0, 8) : [],
    output: bound(String(stderr).trim().split('\n')[0] ?? '', 300) };
  if (exitCode === 0) return { status: 'ready', reason: 'REL01_PERFORMANCE_PASSED', details: detail };
  if (exitCode === 1) return { status: 'failed', reason: 'REL01_PERFORMANCE_FAILED', details: detail };
  if (exitCode === 2) return { status: 'pending', reason: 'REL01_RECEIPTS_INCOMPLETE', details: detail,
    action: '装配其余正式收据后复算 REL-01' };
  return { status: 'failed', reason: 'PERFORMANCE_GATE_ERROR', details: { ...detail, exitCode } };
}

export function classifyAcceptanceReport(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report) || report.schemaVersion !== 'quallens.acceptance-status/1' ||
    !report.exits || !Array.isArray(report.errors) || !Array.isArray(report.capabilities))
    return {
      acceptance: { status: 'failed', reason: 'ACCEPTANCE_REPORT_INVALID' },
      hostDevice: { status: 'failed', reason: 'ACCEPTANCE_REPORT_INVALID' }
    };
  const errors = report.errors.filter(item => typeof item === 'string');
  const staleCodes = new Set(['PRODUCT_SOURCE_CHANGED', 'SAVED_MATRIX_STALE_OR_MISSING']);
  const stale = errors.filter(code => staleCodes.has(code));
  const hard = errors.filter(code => !staleCodes.has(code));
  const capabilities = report.capabilities;
  const missingHost = capabilities.filter(item => item?.levels?.host !== 'verified').map(item => item.id);
  const missingDevice = capabilities.filter(item => item?.levels?.device !== 'verified').map(item => item.id);
  const missingLogic = capabilities.filter(item => item?.levels?.logic !== 'verified').map(item => item.id);
  const topic4 = report.topic4?.requirements?.filter(item => item.status !== 'verified').map(item => item.id) ?? [];
  let acceptance;
  if (!capabilities.length) acceptance = { status: 'failed', reason: 'CAPABILITY_MATRIX_EMPTY' };
  else if (hard.length) acceptance = { status: 'failed', reason: 'MATRIX_INVALID', details: { errors: hard } };
  else if (stale.length) acceptance = { status: 'pending', reason: 'MATRIX_REFRESH_REQUIRED',
    details: { errors: stale }, action: '冻结候选后刷新 P4/capabilities/STATUS 并绑定当前源码' };
  else if (!report.matrixValid || report.exits.capabilityMatrix !== 'passed')
    acceptance = { status: 'failed', reason: 'MATRIX_NOT_PASSED', details: { exits: report.exits } };
  else if (report.exits.overall === 'passed') acceptance = { status: 'ready', reason: 'ACCEPTANCE_GATE_PASSED' };
  else acceptance = { status: 'pending', reason: 'ACCEPTANCE_GATE_INCOMPLETE', details: {
    exits: report.exits, topic4Pending: topic4, missingLogic: missingLogic.slice(0, 15),
    missingHost: missingHost.slice(0, 15), missingDevice: missingDevice.slice(0, 15) } };
  let hostDevice;
  if (!capabilities.length) hostDevice = { status: 'failed', reason: 'CAPABILITY_MATRIX_EMPTY' };
  else if (hard.length) hostDevice = { status: 'failed', reason: 'MATRIX_INVALID', details: { errors: hard } };
  else if (stale.length) hostDevice = { status: 'pending', reason: 'HOST_DEVICE_MATRIX_STALE', details: { errors: stale } };
  else if (missingHost.length || missingDevice.length) hostDevice = { status: 'pending', reason: 'HOST_DEVICE_MATRIX_INCOMPLETE',
    details: { total: capabilities.length, hostVerified: capabilities.length - missingHost.length,
      deviceVerified: capabilities.length - missingDevice.length, missingHost, missingDevice } };
  else hostDevice = { status: 'ready', reason: 'HOST_DEVICE_MATRIX_VERIFIED', details: { total: capabilities.length } };
  return { acceptance, hostDevice };
}

export function classifyHostEvidence({ exitCode, stdout = '', stderr = '' }) {
  const host = /^host:\s*(.*)$/m.exec(stdout)?.[1] ?? '';
  const live = /^live:\s*(.*)$/m.exec(stdout)?.[1] ?? '';
  const details = { host: bound(host, 400), live: bound(live, 400) };
  if (exitCode === 0) return { status: 'ready', reason: 'HOST_AND_LIVE_EVIDENCE_VERIFIED', details };
  if (exitCode === 2) return { status: 'pending', reason: 'HOST_OR_LIVE_EVIDENCE_UNVERIFIED', details,
    action: '在目标候选的四件套上重跑隔离宿主/真实模型取证并刷新证据包' };
  return { status: 'failed', reason: 'EVIDENCE_GATE_ERROR', details: { ...details, stderr: bound(stderr, 400), exitCode } };
}

function receiptLaneIssue(value, lane) {
  if (value.status !== 'passed') return `CI_RECEIPT_STATUS:${value.status}`;
  if (!value.full || value.full.entries !== suiteEntries.length || value.full.failed !== 0) return 'CI_RECEIPT_SUITE_MISMATCH';
  if (lane === 'portable') {
    if (value.full.skippedSuites !== sdkEntries.size) return 'CI_RECEIPT_PORTABLE_SKIPS';
    if (value.sdk?.status !== 'not-requested') return 'CI_RECEIPT_PORTABLE_SDK_FIELD';
  } else {
    if (value.full.skippedSuites !== 0) return 'CI_RECEIPT_SDK_SKIPS';
    if (value.sdk?.status !== 'verified-environment' || value.sdk?.verification !== 'passed') return 'CI_RECEIPT_SDK_FIELD';
  }
  if (!value.regression || value.regression.failed !== 0) return 'CI_RECEIPT_REGRESSION';
  return null;
}

export function assessCiReceipts({ receipts, currentSource, head }) {
  if (!currentSource || !HASH.test(currentSource.sha256) || !Number.isSafeInteger(currentSource.files))
    return { status: 'failed', reason: 'CI_SOURCE_IDENTITY_INVALID' };
  if (typeof head !== 'string' || !COMMIT.test(head))
    return { status: 'failed', reason: 'CI_HEAD_UNKNOWN' };
  const lanes = ['portable', 'sdk'];
  const valid = [], malformed = [];
  for (const item of receipts) {
    if (item.error) { malformed.push(`${bound(item.file, 120)}: ${bound(item.error, 120)}`); continue; }
    const value = item.value;
    if (!value || value.schemaVersion !== 'quallens.ci-evidence/1' || typeof value.status !== 'string' ||
      !lanes.includes(value.lane) || typeof value.commit !== 'string' || !COMMIT.test(value.commit) ||
      !value.productSource || !HASH.test(value.productSource.sha256) ||
      !Number.isSafeInteger(value.productSource.files) || value.productSource.files < 0) {
      malformed.push(`${bound(item.file, 120)}: schema`);
      continue;
    }
    valid.push({ file: item.file, value });
  }
  const laneReport = {};
  let failed = malformed.length > 0;
  for (const lane of lanes) {
    const candidates = valid.filter(item => item.value.lane === lane);
    const good = candidates.find(item => receiptLaneIssue(item.value, lane) === null &&
      item.value.commit === head && item.value.productSource.sha256 === currentSource.sha256 &&
      item.value.productSource.files === currentSource.files);
    if (good) { laneReport[lane] = { status: 'ready', file: good.file }; continue; }
    if (candidates.length) {
      failed = true;
      const first = candidates[0];
      const issue = receiptLaneIssue(first.value, lane) ??
        (first.value.commit !== head ? 'CI_RECEIPT_COMMIT_MISMATCH' :
          'CI_RECEIPT_SOURCE_MISMATCH');
      laneReport[lane] = { status: 'failed', files: candidates.map(item => item.file), issue };
    } else laneReport[lane] = { status: 'pending', issue: 'CI_RECEIPT_MISSING' };
  }
  if (failed) return { status: 'failed', reason: 'CI_RECEIPT_INVALID_OR_STALE', details: { lanes: laneReport, malformed } };
  const missing = lanes.filter(lane => laneReport[lane].status === 'pending');
  if (missing.length) return { status: 'pending', reason: 'CI_LANES_MISSING',
    details: { missing, lanes: laneReport },
    action: '推送当前候选并在两条 CI 作业实际运行后归档回执' };
  return { status: 'ready', reason: 'CI_LANES_VERIFIED', details: { lanes: laneReport } };
}

export function classifyIndependent({ recordPath, recordExists, report, error }) {
  if (!recordPath) return { status: 'pending', reason: 'REVIEW_RECORD_NOT_PROVIDED',
    action: '按 pnpm review:prepare 生成候选包并取得非作者签署记录后传入 --review-record' };
  if (!recordExists) return { status: 'pending', reason: 'REVIEW_RECORD_MISSING',
    details: { recordPath }, action: '取得非作者人工复核签署后运行 pnpm review:audit 并传入 --review-record' };
  if (error || !report || report.schemaVersion !== 'quallens.acceptance-status/1' || !report.independent)
    return { status: 'failed', reason: 'INDEPENDENT_REVIEW_INVALID', details: { error: bound(error ?? 'invalid report', 300) } };
  const independent = report.independent;
  if (independent.status === 'passed') return { status: 'ready', reason: 'INDEPENDENT_REVIEW_PASSED',
    details: { recordPath, gates: independent.gates ?? null, recordHash: independent.recordHash ?? null } };
  if (independent.status === 'failed') return { status: 'failed', reason: 'INDEPENDENT_REVIEW_FAILED',
    details: { issues: Array.isArray(independent.issues) ? independent.issues.slice(0, 12) : [] } };
  return { status: 'pending', reason: 'INDEPENDENT_REVIEW_UNVERIFIED',
    details: { issues: Array.isArray(independent.issues) ? independent.issues.slice(0, 12) : [] } };
}

function check(id, result) {
  return { id, ...CHECK_META[id], status: result.status, reason: result.reason,
    ...(result.details ? { details: result.details } : {}), ...(result.action ? { action: result.action } : {}) };
}

function spawnJson(script, args, options = {}) {
  const run = spawnSync(process.execPath, [path.join(root, script), ...args], {
    cwd: root, encoding: 'utf8', timeout: options.timeout ?? 120000, maxBuffer: 8 * 1024 * 1024
  });
  if (run.error) return { error: String(run.error.message ?? run.error) };
  try { return { value: JSON.parse(run.stdout), status: run.status, stderr: run.stderr }; }
  catch { return { error: bound(run.stderr || run.stdout || `exit ${run.status}`, 500), status: run.status }; }
}

function readCiEvidence(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true }).slice(0, 64);
  for (const entry of entries) {
    if (entry.isFile() && entry.name === 'result.json') files.push(path.join(dir, entry.name));
    else if (entry.isDirectory() && !entry.isSymbolicLink()) {
      const nested = path.join(dir, entry.name, 'result.json');
      if (fs.existsSync(nested)) files.push(nested);
    }
  }
  return files.slice(0, 64).map(file => {
    try {
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 4 * 1024 * 1024) throw Error('CI_RECEIPT_FILE');
      return { file: path.relative(root, file), value: JSON.parse(fs.readFileSync(file, 'utf8')) };
    } catch (error) { return { file: path.relative(root, file), error: String(error.message ?? error) }; }
  });
}

export function collectReadiness(targetVersion = DEFAULT_TARGET_VERSION, options = {}) {
  if (typeof targetVersion !== 'string' || !VERSION.test(targetVersion)) throw Error('TARGET_VERSION_INVALID');
  const source = productIdentity(root);
  let meta;
  try { meta = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); }
  catch { return { schemaVersion: RELEASE_READINESS_SCHEMA, generatedAt: new Date().toISOString(),
    targetVersion, currentVersion: null, source, status: 'failed', exitCode: 1,
    summary: { ready: 0, pending: 0, failed: 1 }, checks: [check('source-version',
      { status: 'failed', reason: 'PACKAGE_JSON_INVALID' })], boundary: '只读准备检查；不代表外部验收。' }; }
  const currentVersion = meta.version;
  const versionRun = spawnSync(process.execPath, [path.join(root, 'scripts/version-bump.mjs'),
    '--version', currentVersion, '--check'], { cwd: root, encoding: 'utf8', timeout: 60000 });
  const checks = [];
  checks.push(check('source-version', classifySourceVersion({ version: currentVersion, target: targetVersion,
    lockstepOk: versionRun.status === 0, lockstepOutput: `${versionRun.stderr ?? ''}${versionRun.stdout ?? ''}` })));

  const recordOption = options.reviewRecord ? path.resolve(options.reviewRecord) : undefined;
  const releaseRun = spawnJson('scripts/release-check.mjs', recordOption ? ['--json', '--review-record', recordOption] : ['--json']);
  const notesFile = path.join(root, 'docs/releases', `${targetVersion}.md`);
  const acceptanceFile = path.join(root, 'docs/acceptance', `${targetVersion}.md`);
  const textReady = file => { try {
    const stat = fs.lstatSync(file);
    return stat.isFile() && !stat.isSymbolicLink() && stat.size > 0;
  } catch { return false; } };
  const releaseResult = releaseRun.error ? { status: 'failed', errors: ['RELEASE_CHECK_INVALID'] } : releaseRun.value;
  checks.push(check('release-consistency', classifyReleaseCheck({
    result: releaseResult, targetVersion, currentVersion,
    notesReady: textReady(notesFile), acceptanceReady: textReady(acceptanceFile)
  })));

  const manifestFile = path.join(root, 'docs/internals', `iteration-${targetVersion}-release-performance.json`);
  if (!fs.existsSync(manifestFile)) {
    checks.push(check('performance-receipts', classifyPerformanceGate({ manifestExists: false })));
  } else {
    let openItems = [];
    try { openItems = JSON.parse(fs.readFileSync(manifestFile, 'utf8')).openItems ?? []; } catch { /* 由门禁报告错误 */ }
    const gateRun = spawnSync(process.execPath, [path.join(root, 'scripts/performance-gate.mjs'), '--release', manifestFile, '--require-both-orders'],
      { cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
    checks.push(check('performance-receipts', classifyPerformanceGate({
      manifestExists: true, openItems, exitCode: gateRun.error ? 3 : gateRun.status, stdout: gateRun.stdout ?? '',
      stderr: `${gateRun.stderr ?? ''}${gateRun.error ? `\n${gateRun.error.message}` : ''}`
    })));
  }

  const matrixRun = spawnJson('scripts/acceptance-status.mjs', recordOption ?
    ['--json', '--record', recordOption, '--require-current-document'] : ['--json']);
  const matrixClass = classifyAcceptanceReport(matrixRun.error ? null : matrixRun.value);
  checks.push(check('acceptance-matrix', matrixClass.acceptance));
  checks.push(check('host-device-matrix', matrixClass.hostDevice));

  // 矩阵可登记独立目录中的原件；仍由六项宿主校验器检查包身份、状态及相对附件。
  const matrixReport = matrixRun.value;
  const hostRecord = matrixRun.status === 0 && matrixReport?.matrixValid && matrixReport.productSource?.sha256 === source.sha256
    ? matrixReport.evidence?.find(row => row.id === 'p3-host-verification' && row.level === 'host' &&
      row.status === 'verified' && row.productSourceHash === source.sha256) : undefined;
  const hostFile = hostRecord?.files.find(file => file.checks?.some(check => check.pointer === '/hostTools/status' && check.equals === 'passed'));
  const hostArgs = hostFile ? ['--host-record', hostFile.path, '--host-sha256', hostFile.sha256] : [];
  const evidenceRun = spawnSync(process.execPath, [path.join(root, 'scripts/check-evidence.mjs'),
    '--plugin', path.join(root, 'dist', `quallens-${currentVersion}`, `quallens-deveco-plugin-${currentVersion}.zip`),
    ...hostArgs, '--require-host-evidence', '--require-live'], { cwd: root, encoding: 'utf8', timeout: 60000 });
  checks.push(check('host-evidence', classifyHostEvidence({
    exitCode: evidenceRun.error ? 3 : evidenceRun.status, stdout: evidenceRun.stdout ?? '',
    stderr: `${evidenceRun.stderr ?? ''}${evidenceRun.error ? `\n${evidenceRun.error.message}` : ''}`
  })));

  let head = '';
  try { head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(); } catch { /* 由评估器报告 */ }
  const ciDir = path.resolve(options.ciEvidence ?? path.join(root, '.ci/evidence'));
  checks.push(check('ci-receipts', assessCiReceipts({ receipts: readCiEvidence(ciDir), currentSource: source, head })));

  const canonicalRecord = path.join(root, 'build/independent-review/current/reviewer-record.json');
  const recordPath = recordOption ?? (fs.existsSync(canonicalRecord) ? canonicalRecord : undefined);
  if (!recordPath) checks.push(check('independent-review', classifyIndependent({ recordPath: undefined })));
  else if (!fs.existsSync(recordPath)) checks.push(check('independent-review', classifyIndependent({
    recordPath, recordExists: false })));
  else {
    checks.push(check('independent-review', classifyIndependent({ recordPath,
      recordExists: true, report: matrixRun.error ? null : matrixRun.value, error: matrixRun.error })));
  }

  const overall = overallStatus(checks);
  return {
    schemaVersion: RELEASE_READINESS_SCHEMA, generatedAt: new Date().toISOString(),
    targetVersion, currentVersion, source,
    status: overall.status, exitCode: overall.exitCode,
    summary: { ready: checks.filter(item => item.status === 'ready').length,
      pending: checks.filter(item => item.status === 'pending').length,
      failed: checks.filter(item => item.status === 'failed').length },
    checks,
    boundary: '只读 C-REL 冻结前准备检查；不访问网络、宿主或设备。签名以配置的外部公钥核验，人员身份由组织确认。'
  };
}

function rendered(report) {
  const lines = [`C-REL 冻结准备检查 · 目标 ${report.targetVersion} · 当前 ${report.currentVersion ?? 'unknown'} · ${report.status}`,
    `源码身份：${report.source.sha256}（${report.source.files} 份文件）`];
  for (const item of report.checks) {
    lines.push(`[${item.status.toUpperCase()}] ${item.id} (${item.requirements.join('/')}) · ${item.title}: ${item.reason}` +
      (item.action ? ` → ${item.action}` : ''));
  }
  lines.push(`汇总：ready ${report.summary.ready} · pending ${report.summary.pending} · failed ${report.summary.failed}`,
    `边界：${report.boundary}`);
  return `${lines.join('\n')}\n`;
}

function main() {
  const args = process.argv.slice(2), options = {};
  let json = false;
  for (let index = 0; index < args.length; index++) {
    const flag = args[index], value = args[index + 1];
    if (flag === '--json') continue;
    if (!['--version', '--ci-evidence', '--review-record'].includes(flag) || !value || value.startsWith('--')) {
      console.error(`用法：pnpm release:readiness [--json] [--version ${DEFAULT_TARGET_VERSION}] [--ci-evidence <目录>] [--review-record <记录>]`);
      process.exit(1);
    }
    if (flag === '--version') options.targetVersion = value;
    if (flag === '--ci-evidence') options.ciEvidence = value;
    if (flag === '--review-record') options.reviewRecord = value;
    index++;
  }
  json = args.includes('--json');
  options.targetVersion ??= DEFAULT_TARGET_VERSION;
  try {
    const report = collectReadiness(options.targetVersion, options);
    if (json) console.log(JSON.stringify(report, null, 2));
    else process.stdout.write(rendered(report));
    process.exitCode = report.exitCode;
  } catch (error) {
    console.error(`READINESS_ERROR: ${bound(error.message ?? String(error), 500)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.basename(process.argv[1]) === 'release-readiness.mjs' &&
    path.resolve(process.argv[1]) === import.meta.filename) main();
