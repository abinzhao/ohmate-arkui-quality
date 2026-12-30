import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PREPARATION_SCHEMA, assertPreparedRelease, preparationFile, releaseCandidate, releaseNotes, releaseScope } from './release-preparation.mjs';
import { collectReadiness } from './release-readiness.mjs';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const flag = name => args.includes(`--${name}`);
const value = name => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : undefined;
};
if (flag('help')) {
  console.log(`用法：pnpm release:all --prepare | --apply [--version X.Y.Z]
  [--no-publish] [--publish-targets npm,ohpm,ide,dsh-index]

默认只输出计划。--prepare 要求提交候选、提前生成 dist 和发行回执，通过 pnpm check 及完整发行就绪门禁后写准备回执。
--apply 需要真实 TTY；只发布与准备回执匹配的版本、提交和 dist。`);
  process.exit(0);
}
const apply = flag('apply');
const prepare = flag('prepare');
if (apply && prepare) throw Error('RELEASE_MODE');
if (apply && !process.stdin.isTTY) throw Error('RELEASE_TTY: release:all --apply 需要真实终端');
const current = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const version = value('version') ?? current;
if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) throw Error('RELEASE_VERSION');
const notesFile = path.resolve(root, value('notes-file') ?? releaseNotes(version));
const tag = value('tag') ?? `v${version}`;
const scope = releaseScope(version);
if (tag !== scope.tag) throw Error('RELEASE_TAG_NOT_FROZEN');
if (scope.stage === 'candidate' && flag('publish-targets')) throw Error('RELEASE_RC_CHANNEL');
const noMarket = scope.stage === 'candidate' || flag('no-publish');
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const run = (command, commandArgs) => execFileSync(command, commandArgs, { cwd: root, stdio: 'inherit' });
if (prepare) {
  if (notesFile !== path.join(root, releaseNotes(version))) throw Error('RELEASE_NOTES_NOT_FROZEN');
  const candidate = releaseCandidate(root, version);
  const file = preparationFile(root, version);
  // 准备失败时撤销同版本旧回执，避免继续使用出问题前的状态。
  fs.rmSync(file, { force: true });
  run(pnpm, ['check']);
  const readiness = collectReadiness(version);
  if (readiness.status !== 'ready' || readiness.exitCode !== 0) {
    console.error(JSON.stringify(readiness.checks.map(({ id, status, reason }) => ({ id, status, reason })), null, 2));
    throw Error('RELEASE_PREPARATION_NOT_READY');
  }
  if (JSON.stringify(candidate) !== JSON.stringify(releaseCandidate(root, version))) throw Error('RELEASE_CANDIDATE_CHANGED');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: PREPARATION_SCHEMA, status: 'ready', candidate,
    check: 'passed', readiness: 'ready', checks: readiness.checks.map(({ id, status, reason }) => ({ id, status, reason })),
    notes: releaseNotes(version), preparedAt: new Date().toISOString() }, null, 2) + '\n',
    { flag: 'wx' });
  console.log(JSON.stringify({ status: 'ready', receipt: path.relative(root, file), commit: candidate.commit }));
  process.exit(0);
}
const plan = {
  mode: apply ? 'apply' : 'dry-run',
  version, current, tag, notesFile: path.relative(root, notesFile),
  ...scope,
  publish: noMarket ? 'skipped' : (value('publish-targets') ?? 'npm,ohpm,ide,dsh-index'),
  steps: [
    '核对准备回执、已提交候选和已冻结 dist',
    `创建/确认 tag ${tag}，上传 AtomGit Release`,
    noMarket ? '单独核验三个托管平台的标签、发行标记及附件' : '发布 npm/ohpm/IDE/DSH 并刷新市场索引'
  ]
};
console.log(JSON.stringify(plan, null, 2));
if (!apply) process.exit(0);

assertPreparedRelease(root, version, notesFile);
const releaseArgs = [path.join(root, 'scripts/release-atomgit.mjs'), '--apply', '--tag', tag, '--notes-file', notesFile];
if (noMarket) releaseArgs.push('--no-publish');
const targets = value('publish-targets');
if (targets) releaseArgs.push('--publish-targets', targets);
run(process.execPath, releaseArgs);
console.log(JSON.stringify({ status: 'atomgit-completed', version, tag, notesFile: path.relative(root, notesFile) }, null, 2));
