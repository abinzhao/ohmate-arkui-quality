import { createHash } from 'node:crypto';
import { readZipEntries } from './zip-archive.mjs';

export const DEMO_BUNDLE = 'io.quallens.quality.validation';
const buildId = /ql-build-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;
export const deviceSwitchSteps = ['installed-hap-identity', 'launch-and-enable', 'scenario-success',
  'environment-switch-staging', 'next-launch-restart-applied', 'network-capture-and-har',
  'issue-export-picker', 'crash-previous-session-package', 'restore-defaults'];
export const DEVICE_CANDIDATE_SCHEMA = 'quallens.device-candidate/1';

/** DevEco 同步本地包时会增删记账字段，只允许恢复语义未变的原锁字节。 */
export function sameFixtureOhpmLock(before, after) {
  function withoutBookkeeping(bytes) {
    const lock = JSON.parse(bytes.toString('utf8'));
    if (![2, 3].includes(lock?.lockfileVersion) || !lock.packages ||
      typeof lock.packages !== 'object' || Array.isArray(lock.packages)) throw Error('OHPM_LOCK_SHAPE');
    for (const pkg of Object.values(lock.packages)) {
      if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) throw Error('OHPM_LOCK_PACKAGE');
      if (pkg.registryType === 'local' && typeof pkg.maskedByOverrideDependencyMap === 'boolean')
        delete pkg.maskedByOverrideDependencyMap;
    }
    return JSON.stringify(lock);
  }
  try { return withoutBookkeeping(before) === withoutBookkeeping(after); }
  catch { return false; }
}

export function deviceHapIdentity(bytes) {
  const entries = readZipEntries(bytes);
  const module = JSON.parse(entries.find(entry => entry.name === 'module.json').data);
  if (module.app?.bundleName !== DEMO_BUNDLE || module.app?.debug !== true ||
    typeof module.app.versionName !== 'string') throw Error('DEVICE_DEMO_HAP_REQUIRED');
  const ids = new Set(entries.filter(entry => entry.name.endsWith('.abc'))
    .flatMap(entry => entry.data.toString('latin1').match(buildId) ?? []));
  if (ids.size !== 1) throw Error('DEVICE_HAP_BUILD_ID_REQUIRED');
  return { sha256: createHash('sha256').update(bytes).digest('hex'), buildId: [...ids][0], version: module.app.versionName };
}

export function currentDeviceRun(report, hap, sourceHash) {
  if (!report || !hap || report.status !== 'passed' || report.bundle !== DEMO_BUNDLE ||
    !currentDeviceBuild(report.buildReceipt, hap, sourceHash) ||
    report.productSource?.sha256 !== sourceHash || report.hap?.sha256 !== hap.sha256 ||
    report.hap.buildId !== hap.buildId || report.hap.version !== hap.version ||
    report.applicationBuildObserved !== hap.buildId ||
    !Array.isArray(report.skipped) || report.skipped.length || !Array.isArray(report.steps) ||
    !deviceSwitchSteps.every(id => report.steps.some(step => step?.id === id && step.status === 'passed'))) return undefined;
  const api = /^([1-9]\d{0,2})(?:\.\d+)*$/.exec(String(report.device?.apiVersion ?? ''));
  return api ? Number(api[1]) : undefined;
}

export function currentDeviceBuild(receipt, hap, sourceHash) {
  return receipt?.schemaVersion === DEVICE_CANDIDATE_SCHEMA && receipt?.sourceHash === sourceHash &&
    receipt?.hap?.sha256 === hap.sha256 && receipt.hap.buildId === hap.buildId && receipt.hap.version === hap.version;
}
