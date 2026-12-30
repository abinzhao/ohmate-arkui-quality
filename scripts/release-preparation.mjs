import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { productIdentity, readLocal, sha256 } from './acceptance-status.mjs';

export const PREPARATION_SCHEMA = 'quallens.release-preparation/1';
export const releaseNotes = version => `docs/releases/${version}.md`;
export function releaseScope(version) {
  if (!/^\d+\.\d+\.\d+(?:-rc\.[1-9]\d*)?$/.test(version)) throw Error('RELEASE_VERSION');
  const candidate = version.includes('-rc.');
  return { stage: candidate ? 'candidate' : 'stable', tag: `v${version}`,
    channels: candidate ? ['atomgit', 'gitee', 'github'] : ['atomgit', 'gitee', 'github', 'npm', 'ohpm', 'ide', 'dsh-index'] };
}
export function preparationFile(root, version) {
  if (!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(version)) throw Error('RELEASE_VERSION');
  return path.join(root, 'build', `release-prepared-${version}.json`);
}

export function releaseCandidate(root, version) {
  preparationFile(root, version);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  if (git('status', '--porcelain', '--untracked-files=all')) throw Error('RELEASE_DIRTY: 需要冻结已提交候选');
  if (JSON.parse(readLocal(root, 'package.json')).version !== version) throw Error('RELEASE_VERSION_NOT_FROZEN');
  const source = productIdentity(root), dir = `dist/quallens-${version}`;
  const paths = [releaseNotes(version), 'docs/acceptance/DISTRIBUTION.json',
    ...[`quallens-deveco-plugin-${version}.zip`, `quallens-debug-kit-${version}.har`,
      `quallens-cli-${version}.tgz`, `quallens-dsh-plugin-${version}.tgz`, 'SHA256SUMS',
      'dsh-market-index.json'].map(name => `${dir}/${name}`)];
  return { version, ...releaseScope(version), commit: git('rev-parse', 'HEAD'), productSourceHash: source.sha256, packagingHash: source.packaging.sha256,
    files: Object.fromEntries(paths.map(name => [name, sha256(readLocal(root, name))])) };
}

/** 执行阶段只核对冻结身份；不在发布期间重新构建或重新跑验收。 */
export function assertPreparedRelease(root, version, notesFile) {
  if (notesFile && path.resolve(root, notesFile) !== path.join(root, releaseNotes(version)))
    throw Error('RELEASE_NOTES_NOT_FROZEN');
  let receipt;
  try { receipt = JSON.parse(readLocal(root, path.relative(root, preparationFile(root, version)), 1024 * 1024)); }
  catch { throw Error('RELEASE_PREPARATION_REQUIRED: 先运行 pnpm release:all --prepare'); }
  if (receipt?.schemaVersion !== PREPARATION_SCHEMA || receipt.status !== 'ready' || receipt.check !== 'passed' ||
    receipt.readiness !== 'ready' || receipt.notes !== releaseNotes(version)) throw Error('RELEASE_PREPARATION_REQUIRED');
  const current = releaseCandidate(root, version);
  if (JSON.stringify(receipt.candidate) !== JSON.stringify(current)) throw Error('RELEASE_PREPARATION_STALE');
  const notes = readLocal(root, receipt.notes);
  if (sha256(notes) !== current.files[receipt.notes]) throw Error('RELEASE_PREPARATION_STALE');
  return { ...receipt, publicBody: notes.toString('utf8') };
}
