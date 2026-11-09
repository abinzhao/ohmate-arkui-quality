import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { contentHash, type QualityRun } from '@quallens/contracts';
import { type DocsData, type ArkExample, projectContext, withinRoot, renderDocsOutputs, integrationPlan } from '@quallens/core';
import { applyIntegration } from './integration.js';

export interface CompileGroup { modulePath: string; examples: ArkExample[]; pages: string[] }
/** Repository demo imports the shipped build plugin from its parent; preserve that dependency in isolation. */
export async function copyExampleBuildDependency(root: string, scratch: string): Promise<void> {
  const script = path.join(scratch, 'hvigorfile.ts');
  const text = await fs.readFile(script, 'utf8');
  const imported = /import\s*\{\s*quallensQuality\s*\}\s*from\s*(['"])([^'"]+\/hvigor-plugin\.cjs)\1/.exec(text);
  if (!imported || !imported[2].startsWith('.')) return;
  const source = path.resolve(root, imported[2]);
  if (source.startsWith(path.resolve(root) + path.sep)) return;
  const stat = await fs.lstat(source);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024 * 1024) throw Error('BUILD_DEPENDENCY');
  const bundle = await fs.readFile(source), directory = path.join(scratch, '.quallens-example-build');
  await fs.mkdir(directory);
  await fs.writeFile(path.join(directory, 'hvigor-plugin.cjs'), bundle, { flag: 'wx' });
  // Only the temporary build import changes. User source and the plugin bytes remain untouched.
  await fs.writeFile(script, text.slice(0, imported.index) +
    imported[0].replace(imported[2], './.quallens-example-build/hvigor-plugin.cjs') +
    text.slice(imported.index + imported[0].length));
}
/** 示例本身是 @Entry 页面；临时副本把每个示例登记为页面，确保全部参与真实编译。 */
export function exampleCompilePlan(run: QualityRun): CompileGroup[] {
  if (run.taskType !== 'docs') throw Error('TASK: 只支持文档示例');
  const data = run.data as DocsData, groups = new Map<string, ArkExample[]>();
  for (const example of data.examples.filter(e => e.status !== 'unsupported')) {
    if (path.isAbsolute(example.file) || example.file.split(/[\\/]/).includes('..') ||
      !example.file.includes('/src/main/ets/quallens_examples/')) throw Error('PATH: 示例路径不在模块内');
    const modulePath = example.file.split('/src/main/ets/')[0];
    if (!groups.has(modulePath)) groups.set(modulePath, []);
    groups.get(modulePath)!.push(example);
  }
  return [...groups.entries()].map(([modulePath, examples]) => ({
    modulePath, examples, pages: examples.map(e => `quallens_examples/${path.posix.basename(e.file, '.ets')}`)
  }));
}
/** 构建失败时只把日志点名的示例记为失败；未点名示例无法确认，保持未验证。 */
export function attributeExampleBuild(examples: ArkExample[], exitCode: number, log: string): void {
  for (const example of examples) {
    if (exitCode === 0) { example.status = 'passed'; delete example.reason; continue; }
    const named = log.includes(path.posix.basename(example.file));
    example.status = named ? 'failed' : 'unverified';
    example.reason = named ? '真实 Hvigor 编译报告该示例错误，请查看构建日志' : '同批构建失败但日志未指向该示例；修复构建后重新验证';
  }
}
/** 只在临时副本编译；进程参数为数组，日志有界，取消/超时会终止拥有的构建子进程。 */
export async function verifyExamples(root: string, run: QualityRun, options: {
  product?: string; buildMode?: string; signal?: AbortSignal; command?: string; timeoutMs?: number;
} = {}) {
  const context = await projectContext(root), groups = exampleCompilePlan(run);
  if (context.status !== 'ready') throw Error('CONTEXT: 需要真实完整工程');
  if (!groups.length) throw Error('EXAMPLES: 没有声明支持的示例');
  const product = options.product ?? context.products[0]?.name;
  if (!context.products.some(p => p.name === product)) throw Error('PRODUCT');
  const data = run.data as DocsData;
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-verify-'));
  const scratch = path.join(temp, 'project');
  let log = '', exitCode: number | null = null;
  try {
    await fs.cp(root, scratch, { recursive: true, dereference: false, filter: source =>
      path.relative(root, source).split(path.sep).every(p => !['build', '.git', '.idea', '.hvigor', '.preview'].includes(p)) &&
      (!path.relative(root, source).startsWith('.quallens' + path.sep) ||
        ['hvigor-plugin.cjs', 'integration.json'].includes(path.relative(root, source).split(path.sep)[1])) });
    // 临时副本仅编译示例；移除已验证的受管理接入，避免 verifyExamples 构建递归调用自身。
    if (await fs.stat(path.join(scratch, '.quallens/integration.json')).then(() => true, () => false))
      await applyIntegration(scratch, await integrationPlan(scratch, { product, action: 'remove' }));
    await copyExampleBuildDependency(root, scratch);
    for (const evidence of run.evidence) {
      const source = await withinRoot(scratch, evidence.source);
      if (contentHash(await fs.readFile(source, 'utf8')) !== evidence.contentHash) throw Error('STALE: 提取后源码已变化');
    }
    const targets: string[] = [];
    for (const group of groups) {
      options.signal?.throwIfAborted();
      const module = context.modules.find(m => m.path === group.modulePath);
      const target = module?.targets.find(t => t.products.includes(product!));
      if (!module || !target || module.type !== 'entry') throw Error(`MODULE: ${group.modulePath} 暂无 Entry 示例编译支持`);
      targets.push(`${module.name}@${target.name}`);
      for (const example of group.examples) {
        const file = path.join(scratch, example.file);
        await fs.mkdir(path.dirname(file), { recursive: true });
        await withinRoot(scratch, path.posix.dirname(example.file));
        // 副本可能已含 IDE 预览创建的同名示例；只覆盖临时副本中的普通文件。
        const existing = await fs.lstat(file).catch(() => undefined);
        if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw Error('PATH: 示例路径不是普通文件');
        await fs.writeFile(file, example.text);
      }
      const relativeProfile = `${group.modulePath}/src/main/resources/base/profile/main_pages.json`;
      const profile = await withinRoot(scratch, relativeProfile);
      const pages = JSON.parse(await fs.readFile(profile, 'utf8')) as { src: string[] };
      if (!Array.isArray(pages.src)) throw Error('PAGES: main_pages.json 缺少 src');
      pages.src.push(...group.pages.filter(page => !pages.src.includes(page)));
      await fs.writeFile(profile, JSON.stringify(pages, null, 2));
    }
    exitCode = await new Promise<number>((resolve, reject) => {
      const child = spawn(options.command ?? 'devecocli', ['build', '--product', product!, '--modules', ...targets,
        '--build-mode', options.buildMode ?? 'debug'], { cwd: scratch, env: process.env, stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32' });
      let timedOut = false;
      function stop() {
        if (process.platform !== 'win32' && child.pid) {
          try { process.kill(-child.pid, 'SIGTERM'); } catch { /* 进程组已经退出。 */ }
        } else child.kill('SIGTERM');
        const timer = setTimeout(() => {
          if (process.platform !== 'win32' && child.pid) {
            try { process.kill(-child.pid, 'SIGKILL'); } catch { /* 进程组已经退出。 */ }
          } else if (child.exitCode === null) child.kill('SIGKILL');
        }, 1000); timer.unref();
      }
      const timeout = setTimeout(() => { timedOut = true; stop(); }, options.timeoutMs ?? 120000);
      const abort = () => stop();
      options.signal?.addEventListener('abort', abort, { once: true });
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => {
        if (log.length < 1024 * 1024) log += String(chunk).slice(0, 1024 * 1024 - log.length);
      });
      child.on('error', e => { clearTimeout(timeout); options.signal?.removeEventListener('abort', abort); reject(e); });
      child.on('exit', code => {
        clearTimeout(timeout); options.signal?.removeEventListener('abort', abort);
        if (timedOut) reject(Error('TIMEOUT: 示例编译超时'));
        else if (options.signal?.aborted) reject(Error('CANCELLED: 示例编译取消'));
        else resolve(code ?? 1);
      });
      if (options.signal?.aborted) stop();
    });
    attributeExampleBuild(groups.flatMap(group => group.examples), exitCode, log);
    if (exitCode !== 0) run.status = 'failed';
    run.environment.exampleCompilation = { product, buildMode: options.buildMode ?? 'debug', contextHash: context.inputHash, exitCode };
    renderDocsOutputs(run);
    return { exitCode, log, examples: data.examples, environment: { product, buildMode: options.buildMode ?? 'debug', contextHash: context.inputHash } };
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}
