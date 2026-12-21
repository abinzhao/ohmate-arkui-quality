import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// 只清理由本仓库构建/测试工具拥有的目录；不跟随链接，不遍历用户工程。
export async function listCleanTargets(root, { dependencies = false, dist = true } = {}) {
  const targets = [];
  const trackedResult = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
  if (trackedResult.status !== 0) throw Error(trackedResult.stderr || '无法读取 Git 跟踪范围');
  const tracked = trackedResult.stdout.split('\0').filter(Boolean);
  function hasTrackedContent(relative) {
    return tracked.some(file => file === relative || file.startsWith(`${relative}/`));
  }
  async function ordinary(relative) {
    let current = root;
    for (const part of relative.split('/')) {
      current = path.join(current, part);
      try { if ((await fs.lstat(current)).isSymbolicLink()) return false; }
      catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    }
    return true;
  }
  async function add(relative) {
    if (!hasTrackedContent(relative) && await ordinary(relative)) targets.push(relative);
  }
  // 只按明确的构建目录登记，不以未跟踪、被忽略或文件后缀推断产物归属。
  // 一次性脚本、测试目录与报告可能包含用户输入，须由创建者逐项清理。
  for (const name of ['build', 'coverage', '.DS_Store']) await add(name);
  if (dependencies) await add('node_modules');
  if (dist) await add('dist');
  for (const name of ['build', '.gradle', '.kotlin', '.DS_Store']) await add(`adapters/deveco/${name}`);
  // .idea contains user workspace/configuration state, not just rebuildable caches.
  const generated = new Set([
    'build', '.cache', '.hvigor', '.preview', '.test', '.DS_Store', 'BuildProfile.ets', '__pycache__',
    // DevEco C++ 构建的 CMake 生成目录；预览/构建会重建，不属于工程输入。
    '.cxx'
  ]);
  if (dependencies) generated.add('oh_modules');
  async function walk(relative) {
    if (!await ordinary(relative)) return;
    for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const candidate = `${relative}/${entry.name}`;
      if (generated.has(entry.name)) await add(candidate);
      else if (entry.isDirectory() && !['.git', '.idea', '.quallens', 'node_modules', 'oh_modules'].includes(entry.name))
        await walk(candidate);
    }
  }
  for (const project of ['packages/QualLensDebugKit']) await walk(project);
  // 根目录清理已覆盖其嵌套路径，避免重复删除。
  return targets.filter(target => !targets.some(parent => target.startsWith(`${parent}/`))).sort();
}

export async function cleanRepository(root, options = {}) {
  const targets = await listCleanTargets(root, options);
  if (options.dryRun) return targets;
  const identities = await Promise.all(targets.map(relative => fs.lstat(path.join(root, relative))));
  for (const [index, relative] of targets.entries()) {
    // 删除前重新确认归属和目标身份，不能把跳过的保护目标报告为已清理。
    const current = await fs.lstat(path.join(root, relative)).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    const original = identities[index];
    if (!current || current.isSymbolicLink() || current.dev !== original.dev || current.ino !== original.ino ||
      current.mtimeMs !== original.mtimeMs || !(await listCleanTargets(root, options)).includes(relative))
      throw Error(`CLEAN_TARGET_CHANGED: ${relative}`);
    await fs.rm(path.join(root, relative), { recursive: true, force: true });
  }
  return targets;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const flags = process.argv.slice(2);
  if (flags.some(flag => !['--dry-run', '--dependencies', '--dist', '--keep-dist'].includes(flag)) ||
    flags.includes('--dist') && flags.includes('--keep-dist'))
    throw Error('用法：pnpm clean [--dry-run] [--dependencies] [--keep-dist]');
  const targets = await cleanRepository(path.resolve(import.meta.dirname, '..'), {
    dryRun: flags.includes('--dry-run'), dependencies: flags.includes('--dependencies'), dist: !flags.includes('--keep-dist')
  });
  console.log(`${flags.includes('--dry-run') ? '待清理' : '已清理'} ${targets.length} 个生成路径\n${targets.join('\n')}`);
}
