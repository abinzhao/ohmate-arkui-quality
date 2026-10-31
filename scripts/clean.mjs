import fs from 'node:fs/promises';
import path from 'node:path';

// 只清理由本仓库构建/测试工具拥有的目录；不跟随链接，不遍历用户工程。
export async function listCleanTargets(root, { dependencies = false, dist = false } = {}) {
  const targets = [];
  async function ordinary(relative) {
    let current = root;
    for (const part of relative.split('/')) {
      current = path.join(current, part);
      try { if ((await fs.lstat(current)).isSymbolicLink()) return false; }
      catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    }
    return true;
  }
  async function add(relative) { if (await ordinary(relative)) targets.push(relative); }
  for (const name of ['build', 'coverage', '.DS_Store']) await add(name);
  if (dependencies) await add('node_modules');
  if (dist) await add('dist');
  for (const name of ['build', '.gradle', '.kotlin', '.DS_Store']) await add(`adapters/deveco/${name}`);
  const generated = new Set(['build', '.hvigor', '.preview', '.test', '.DS_Store', 'BuildProfile.ets']);
  if (dependencies) generated.add('oh_modules');
  async function walk(relative) {
    if (!await ordinary(relative)) return;
    for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const candidate = `${relative}/${entry.name}`;
      if (generated.has(entry.name)) targets.push(candidate);
      else if (entry.isDirectory() && !['.git', '.idea', '.ohmate', 'node_modules', 'oh_modules'].includes(entry.name))
        await walk(candidate);
    }
  }
  for (const project of ['packages/OHMateDebugKit', 'tests/fixtures/OHMateIdeFixture']) {
    await walk(project);
    await add(`${project}/.ohmate/reports`);
  }
  return targets.sort();
}

export async function cleanRepository(root, options = {}) {
  const targets = await listCleanTargets(root, options);
  if (!options.dryRun) for (const relative of targets) {
    // 删除前重新确认，避免目标在盘点后被替换为目录链接。
    if ((await listCleanTargets(root, options)).includes(relative))
      await fs.rm(path.join(root, relative), { recursive: true, force: true });
  }
  return targets;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const flags = process.argv.slice(2);
  if (flags.some(flag => !['--dry-run', '--dependencies', '--dist'].includes(flag)))
    throw Error('用法：pnpm clean [--dry-run] [--dependencies] [--dist]');
  const targets = await cleanRepository(path.resolve(import.meta.dirname, '..'), {
    dryRun: flags.includes('--dry-run'), dependencies: flags.includes('--dependencies'), dist: flags.includes('--dist')
  });
  console.log(`${flags.includes('--dry-run') ? '待清理' : '已清理'} ${targets.length} 个生成路径\n${targets.join('\n')}`);
}
