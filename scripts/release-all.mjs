import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// One command for the full release chain:
// version (optional) -> check -> build four products -> receipt -> AtomGit tag/release -> npm/ohpm/IDE/DSH publish.
const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const flag = name => args.includes(`--${name}`);
const value = name => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : undefined;
};
if (flag('help')) {
  console.log(`用法：pnpm release:all --apply [--version X.Y.Z] [--notes-file <文件>] [--tag vX.Y.Z]
  [--reuse-dist] [--no-publish] [--publish-targets npm,ohpm,ide,dsh-index]

默认只输出计划。--apply 需要真实 TTY。
前置验证（pnpm check、release:check、release:readiness、acceptance:gate、CI/宿主/设备/性能/独立复核）已在发布准备阶段完成，发布执行阶段不再重复。
--version 会先执行版本统一并提交；--notes-file 默认 docs/releases/<version>.md。
--reuse-dist 跳过 build:dist 与 release:receipt，直接使用当前 dist 与回执。
随后执行 release:atomgit --apply（创建 tag、上传 Release 并发布四个产物）。`);
  process.exit(0);
}
const apply = flag('apply');
if (apply && !process.stdin.isTTY) throw Error('RELEASE_TTY: release:all --apply 需要真实终端');
const current = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const version = value('version') ?? current;
if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) throw Error('RELEASE_VERSION');
const notesFile = path.resolve(root, value('notes-file') ?? `docs/releases/${version}.md`);
const tag = value('tag') ?? `v${version}`;
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const git = (...command) => execFileSync('git', command, { cwd: root, encoding: 'utf8' }).trim();
const run = (command, commandArgs) => execFileSync(command, commandArgs, { cwd: root, stdio: 'inherit' });
const plan = {
  mode: apply ? 'apply' : 'dry-run',
  version, current, tag, notesFile: path.relative(root, notesFile),
  publish: flag('no-publish') ? 'skipped' : (value('publish-targets') ?? 'npm,ohpm,ide,dsh-index'),
  steps: [
    version !== current ? `统一版本 ${current} -> ${version} 并提交` : '使用当前版本',
    flag('reuse-dist') ? '复用当前 dist 与发行回执' : 'pnpm build:dist + pnpm release:receipt 并提交回执',
    `创建/确认 tag ${tag}，构建并上传 AtomGit Release`,
    flag('no-publish') ? '跳过平台发布' : '发布 npm/ohpm/IDE/DSH 并刷新市场索引'
  ]
};
console.log(JSON.stringify(plan, null, 2));
if (!apply) process.exit(0);

if (!fs.existsSync(notesFile)) throw Error(`RELEASE_NOTES: 缺少 ${path.relative(root, notesFile)}`);
const dirty = git('status', '--porcelain');
if (dirty) throw Error('RELEASE_DIRTY: 发布前工作区必须干净；请先提交当前改动');
if (version !== current) {
  run(process.execPath, [path.join(root, 'scripts/version-bump.mjs'), '--version', version]);
  run('git', ['add', '-A']);
  run('git', ['commit', '-m', `release: ${version}`]);
}
// 前置验证只在发布准备阶段执行，发布执行阶段直接构建/复用产物并全量发布。
if (!flag('reuse-dist')) {
  run(pnpm, ['build:dist']);
  run(pnpm, ['release:receipt']);
  if (git('status', '--porcelain')) {
    run('git', ['add', '-A']);
    run('git', ['commit', '-m', `release: ${version} distribution receipt`]);
  }
}
const releaseArgs = [path.join(root, 'scripts/release-atomgit.mjs'), '--apply', '--skip-build', '--tag', tag, '--notes-file', notesFile];
if (flag('no-publish')) releaseArgs.push('--no-publish');
const targets = value('publish-targets');
if (targets) releaseArgs.push('--publish-targets', targets);
run(process.execPath, releaseArgs);
// publish-dist updates the tracked DSH index; keep the release commit chain clean.
if (git('status', '--porcelain', '--', 'docs/dsh-market-index.json')) {
  run('git', ['add', 'docs/dsh-market-index.json']);
  run('git', ['commit', '-m', `release: ${version} DSH market index`]);
}
console.log(JSON.stringify({ status: 'completed', version, tag, notesFile: path.relative(root, notesFile) }, null, 2));
