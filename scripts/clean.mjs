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
  for (const name of ['build', 'coverage', '.DS_Store', 'tests', 'demo', 'demos', 'fixtures',
    'acceptance', 'evidence', '.acceptance', '.evidence', '.tech-proposal',
    'adapters/deveco/src/test']) await add(name);
  for (const entry of await fs.readdir(root, { withFileTypes: true }))
    if (entry.isFile() && /\.(?:md|har|hap|hsp|app|abc|zip|tgz|tar|gz|log|sarif|junit\.xml|rawheap|heapsnapshot|htrace|cpuprofile|class)$/.test(entry.name) &&
      !['AGENTS.md', 'README.md', 'CONTRIBUTING.md', 'QualLens技术方案.md', 'QualLens里程碑计划.md', 'QualLens产品设计.md', 'QualLens验收报告.md',
        'LICENSE.md', 'NOTICE.md'].includes(entry.name))
      await add(entry.name);
  const scripts = (await fs.readdir(path.join(root, 'scripts'))).map(name => `scripts/${name}`);
  const ignored = spawnSync('git', ['check-ignore', '--no-index', '-z', '--stdin'], {
    cwd: root, input: scripts.length ? scripts.join('\0') + '\0' : '', encoding: 'utf8'
  });
  if (![0, 1].includes(ignored.status)) throw Error(ignored.stderr || '无法检查临时脚本');
  for (const relative of ignored.stdout.split('\0').filter(Boolean)) await add(relative);
  if (dependencies) await add('node_modules');
  if (dist) await add('dist');
  for (const name of ['build', '.gradle', '.kotlin', '.DS_Store']) await add(`adapters/deveco/${name}`);
  // .idea contains user workspace/configuration state, not just rebuildable caches.
  const generated = new Set([
    'build', '.cache', '.hvigor', '.preview', '.test', '.DS_Store', 'BuildProfile.ets', '__pycache__'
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
  for (const project of ['packages/QualLensDebugKit']) {
    await walk(project);
    await add(`${project}/.quallens/reports`);
  }
  // 根目录清理已覆盖其嵌套路径，避免重复删除。
  return targets.filter(target => !targets.some(parent => target.startsWith(`${parent}/`))).sort();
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
  if (flags.some(flag => !['--dry-run', '--dependencies', '--dist', '--keep-dist'].includes(flag)) ||
    flags.includes('--dist') && flags.includes('--keep-dist'))
    throw Error('用法：pnpm clean [--dry-run] [--dependencies] [--keep-dist]');
  const targets = await cleanRepository(path.resolve(import.meta.dirname, '..'), {
    dryRun: flags.includes('--dry-run'), dependencies: flags.includes('--dependencies'), dist: !flags.includes('--keep-dist')
  });
  console.log(`${flags.includes('--dry-run') ? '待清理' : '已清理'} ${targets.length} 个生成路径\n${targets.join('\n')}`);
}
