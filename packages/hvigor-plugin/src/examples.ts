import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { contentHash, type QualityRun } from '@quallens/contracts';
import { type DocsData, type ArkExample, declaredPageProfile, discoverFiles, discoverParser, projectContext, withinRoot, renderDocsOutputs,
  attachTaskReport, integrationPlan } from '@quallens/core';
import { applyIntegration } from './integration.js';
import { spawnDeveco, stopProcessTree } from './process.js';

export interface CompileGroup { modulePath: string; examples: ArkExample[]; pages: string[] }
const unverifiedSdk = { status: 'unverified' as const };

export async function examplePageRegistration(root: string, group: Pick<CompileGroup, 'modulePath' | 'pages'>) {
  const main = group.modulePath + '/src/main';
  async function read(relative: string): Promise<string> {
    const source = await withinRoot(root, relative);
    const stat = await fs.lstat(source);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw Error('PAGES_INPUT');
    return fs.readFile(source, 'utf8');
  }
  try {
    const profile = declaredPageProfile(await read(main + '/module.json5'));
    if (!profile) throw Error('module.json5 未声明有效的 pages 资源');
    const relative = main + '/resources/base/profile/' + profile + '.json';
    const pages = JSON.parse(await read(relative)) as { src?: unknown };
    if (!Array.isArray(pages.src) || pages.src.some(route => typeof route !== 'string'))
      throw Error(profile + '.json 缺少有效的 src 数组');
    return { relative, text: JSON.stringify({ ...pages, src: [...new Set([...pages.src, ...group.pages])] }, null, 2) };
  } catch (error) {
    throw Error('PAGES: 无法确定或读取 ' + group.modulePath + ' 实际声明的页面表', { cause: error });
  }
}

/** Only use compiler-observed fields; the requested API and parser identity are independent. */
export function exampleCompilerSdk(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return unverifiedSdk;
  const { sdkInfo, compileSdkVersion, compatibleSdkVersion, etsLoaderVersion, etsLoaderReleaseType } =
    value as Record<string, unknown>;
  const sdk = typeof sdkInfo === 'string' ?
    /^(?:true|false):([1-9]\d{0,2}):(\d+(?:\.\d+){2,3}):([A-Za-z][A-Za-z0-9_-]{0,31})$/.exec(sdkInfo) : null;
  if (!sdk || typeof compileSdkVersion !== 'number' || compileSdkVersion !== Number(sdk[1]) ||
    typeof compatibleSdkVersion !== 'number' || !Number.isInteger(compatibleSdkVersion) ||
    compatibleSdkVersion <= 0 || compatibleSdkVersion > compileSdkVersion ||
    typeof etsLoaderVersion !== 'string' || !/^\d+(?:\.\d+){2,3}$/.test(etsLoaderVersion) ||
    typeof etsLoaderReleaseType !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(etsLoaderReleaseType)) return unverifiedSdk;
  return { status: 'observed' as const, compileApi: compileSdkVersion, compatibleApi: compatibleSdkVersion,
    version: sdk[2], releaseType: sdk[3], loaderVersion: etsLoaderVersion, loaderReleaseType: etsLoaderReleaseType };
}

async function readExampleCompilerSdk(root: string, buildMode: string) {
  try {
    // This cache directory is excluded from the project copy. The file can only
    // belong to the isolated build above; never reuse a live project's cache.
    const file = await withinRoot(root, '.hvigor/cache/project-config.json');
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) return unverifiedSdk;
    const metadata = JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown> | null;
    if (!metadata || typeof metadata.projectTopDir !== 'string' ||
      typeof metadata.buildMode !== 'string' || metadata.buildMode.toLowerCase() !== buildMode.toLowerCase() ||
      await fs.realpath(metadata.projectTopDir) !== await fs.realpath(root)) return unverifiedSdk;
    return exampleCompilerSdk(metadata);
  } catch { return unverifiedSdk; }
}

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
export function exampleCompilePlan(run: QualityRun, symbolIds?: readonly string[]): CompileGroup[] {
  if (run.taskType !== 'docs') throw Error('TASK: 只支持文档示例');
  const data = run.data as DocsData, groups = new Map<string, ArkExample[]>();
  const selection = symbolIds ? new Set(symbolIds) : undefined;
  if (selection && (!selection.size || [...selection].some(id => !data.examples.some(e => e.symbolId === id))))
    throw Error('EXAMPLE_SYMBOL: 请选择当前报告里的示例');
  if (selection && data.examples.some(example => selection.has(example.symbolId) && example.status === 'unsupported'))
    throw Error('EXAMPLE_SYMBOL: 选中的契约暂无可编译示例');
  for (const example of data.examples.filter(e => e.status !== 'unsupported' && (!selection || selection.has(e.symbolId)))) {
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
export function attributeExampleBuild(examples: ArkExample[], exitCode: number, log: string) {
  const errorLines = log.replace(/\u001b\[[0-9;]*m/g, '').split(/\r?\n/)
    .filter(line => /\b(?:ERROR|Error Message|error TS\d+)\b/.test(line)).map(line => line.replace(/\\/g, '/'));
  const firstErrors: { symbolId: string; file: string; line: number; column: number }[] = [];
  for (const example of examples) {
    if (exitCode === 0) { example.status = 'passed'; delete example.reason; continue; }
    const named = errorLines.find(line => line.includes(`/${example.file}:`) || line.includes(` ${example.file}:`));
    const location = named?.slice(named.indexOf(`${example.file}:`) + example.file.length).match(/^:(\d+):(\d+)\b/);
    if (location && Number(location[1]) > 0 && Number(location[2]) > 0) firstErrors.push({
      symbolId: example.symbolId, file: example.file, line: Number(location[1]), column: Number(location[2])
    });
    example.status = named ? 'failed' : 'unverified';
    example.reason = named ? '真实 Hvigor 编译报告该示例错误，请查看构建日志' : '同批构建失败但日志未指向该示例；修复构建后重新验证';
  }
  return firstErrors;
}
/** 记录实际编译结果，并让文档输出使用同一份示例状态。 */
export function recordExampleCompilation(run: QualityRun, tested: ArkExample[], compilation: {
  product?: string; buildMode?: string; targetApi?: number | null; contextHash?: string; parserVersion?: string;
  inputs?: { file: string; target: string; pageProfile?: string; compilerObserved?: boolean }[];
  exitCode: number; targets?: string[]; sdk?: ReturnType<typeof exampleCompilerSdk>;
}, log: string) {
  const firstErrors = attributeExampleBuild(tested, compilation.exitCode, log);
  if (compilation.exitCode !== 0) run.status = 'failed';
  const receipt = { ...compilation, inputHash: run.inputHash,
    examples: tested.map(example => ({ symbolId: example.symbolId, inputHash: example.inputHash,
      exampleHash: contentHash(example.text), status: example.status })),
    firstErrors };
  run.environment.exampleCompilation = receipt;
  renderDocsOutputs(run);
  attachTaskReport(run);
  return receipt;
}
/** 只在临时副本编译；进程参数为数组，日志有界，取消/超时会终止拥有的构建子进程。 */
export async function verifyExamples(root: string, run: QualityRun, options: {
  product?: string; buildMode?: string; signal?: AbortSignal; command?: string; timeoutMs?: number; symbolIds?: readonly string[];
} = {}) {
  const context = await projectContext(root), groups = exampleCompilePlan(run, options.symbolIds);
  if (context.status !== 'ready') throw Error('CONTEXT: 需要真实完整工程');
  if (!groups.length) throw Error('EXAMPLES: 没有声明支持的示例');
  if (groups.some(group => group.examples.some(example => example.inputHash !== run.inputHash)))
    throw Error('STALE: 所选示例不属于当前文档输入');
  if (run.environment.contextHash && run.environment.contextHash !== context.inputHash)
    throw Error('STALE: 工程配置已变化，请重新生成文档');
  const parserVersion = discoverParser().sdkVersion;
  if (run.environment.parserVersion && run.environment.parserVersion !== parserVersion)
    throw Error('STALE: ArkTS 解析器已变化，请重新生成文档');
  const sources = new Map(run.evidence.map(evidence => [evidence.source, evidence.contentHash]));
  const data = run.data as DocsData;
  if (!data.configurationInputs?.length) throw Error('STALE: 缺少文档配置身份，请重新生成文档');
  const configuration = data.configurationInputs;
  async function checkInputs(directory: string) {
    options.signal?.throwIfAborted();
    const current = await discoverFiles(directory);
    if (current.truncated || current.files.length !== sources.size ||
      current.files.some(file => sources.get(file.file) !== file.contentHash))
      throw Error('STALE: 提取后源码已变化，请重新生成文档');
    for (const [file, expected] of configuration) {
      options.signal?.throwIfAborted();
      let hash: string | null = null;
      try {
        const source = await withinRoot(directory, file), stat = await fs.stat(source);
        if (!stat.isFile() || stat.size > 1024 * 1024) throw Error('CONFIG_SIZE');
        hash = contentHash(await fs.readFile(source, 'utf8'));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw Error(`STALE: 无法核对文档配置 ${file}`);
      }
      if (hash !== expected) throw Error(`STALE: 文档配置已变化 ${file}，请重新生成文档`);
    }
  }
  await checkInputs(root);
  const product = options.product ?? context.products[0]?.name;
  const selectedProduct = context.products.find(p => p.name === product);
  if (!selectedProduct) throw Error('PRODUCT');
  const temp = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'quallens-verify-'));
  const scratch = path.join(temp, 'project');
  let log = '', exitCode: number | null = null;
  try {
    await fs.cp(root, scratch, { recursive: true, dereference: false, filter: source =>
      path.relative(root, source).split(path.sep).every(p => !['build', '.git', '.idea', '.hvigor', '.preview'].includes(p)) &&
      (!path.relative(root, source).startsWith('.quallens' + path.sep) ||
        ['hvigor-plugin.cjs', 'integration.json'].includes(path.relative(root, source).split(path.sep)[1])) });
    // 先校验副本仍符合提取时的输入；后续构建准备会有意改写副本的 Hvigor 入口。
    await checkInputs(scratch);
    if ((await projectContext(scratch)).inputHash !== context.inputHash)
      throw Error('STALE: 编译副本与提取时的工程配置不同');
    // 临时副本仅编译示例；移除已验证的受管理接入，避免 verifyExamples 构建递归调用自身。
    if (await fs.stat(path.join(scratch, '.quallens/integration.json')).then(() => true, () => false))
      await applyIntegration(scratch, await integrationPlan(scratch, { product, action: 'remove' }));
    await copyExampleBuildDependency(root, scratch);
    const targets: string[] = [];
    const inputs: { file: string; target: string; pageProfile?: string; compilerObserved?: boolean }[] = [];
    const entries: { modulePath: string; moduleName: string; target: string; inputFiles: string[] }[] = [];
    for (const group of groups) {
      options.signal?.throwIfAborted();
      const module = context.modules.find(m => m.path === group.modulePath);
      // Hvigor allows HAR modules to omit the root target mapping and use their default target.
      // Explicit mappings for other products are never bypassed.
      const target = module?.targets.find(t => t.products.includes(product!))?.name ??
        (module?.type === 'har' && module.targets.length === 0 ? 'default' : undefined);
      if (!module || !target || !['entry', 'har'].includes(module.type))
        throw Error(`MODULE: ${group.modulePath} 暂不支持编译示例`);
      targets.push(`${module.name}@${target}`);
      for (const example of group.examples) {
        const file = path.join(scratch, example.file);
        await fs.mkdir(path.dirname(file), { recursive: true });
        await withinRoot(scratch, path.posix.dirname(example.file));
        // 副本可能已含 IDE 预览创建的同名示例；只覆盖临时副本中的普通文件。
        const existing = await fs.lstat(file).catch(() => undefined);
        if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw Error('PATH: 示例路径不是普通文件');
        await fs.writeFile(file, example.text);
      }
      // HAR 直接编译源码，不使用 Entry 的页面注册表。
      if (module.type === 'har') {
        for (const example of group.examples) inputs.push({ file: example.file, target: `${module.name}@${target}` });
        continue;
      }
      const registration = await examplePageRegistration(scratch, group);
      await fs.writeFile(await withinRoot(scratch, registration.relative), registration.text);
      const inputFiles = group.examples.map(example => example.file);
      entries.push({ modulePath: group.modulePath, moduleName: module.name, target, inputFiles });
      for (const file of inputFiles) inputs.push({ file, target: `${module.name}@${target}`, pageProfile: registration.relative });
    }
    exitCode = await new Promise<number>((resolve, reject) => {
      const child = spawnDeveco(options.command ?? 'devecocli', ['build', '--product', product!, '--modules', ...targets,
        '--build-mode', options.buildMode ?? 'debug'], { cwd: scratch,
        env: { ...process.env, DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all' },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32', windowsHide: process.platform === 'win32' });
      let timedOut = false;
      function stop() {
        stopProcessTree(child);
        const timer = setTimeout(() => {
          if (child.exitCode === null) stopProcessTree(child, true);
        }, 1000); timer.unref();
      }
      const timeout = setTimeout(() => { timedOut = true; stop(); }, options.timeoutMs ?? 120000);
      const abort = () => stop();
      options.signal?.addEventListener('abort', abort, { once: true });
      for (const stream of [child.stdout!, child.stderr!]) stream.on('data', chunk => {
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
    if (exitCode === 0) for (const entry of entries) {
      // loader.json 的 compileEntry 不含路由页面；使用本次编译实际生成的页面源码映射。
      const relative = `${entry.modulePath}/build/${product}/intermediates/source_map/${entry.target}/sourceMaps.map`;
      const mapped = await withinRoot(scratch, relative).then(async file => {
        const stat = await fs.lstat(file);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 * 1024) return undefined;
        return JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, { sources?: unknown[]; mappings?: string }>;
      }).catch(() => undefined);
      const observed = new Set<string>();
      for (const item of Object.values(mapped ?? {})) if (typeof item?.mappings === 'string' && item.mappings &&
        Array.isArray(item.sources)) for (const source of item.sources) if (typeof source === 'string')
          observed.add(path.posix.normalize(source.replace(/\\/g, '/')));
      const missing = entry.inputFiles.filter(file => !observed.has(file));
      if (missing.length)
        throw Error(`EXAMPLE_COMPILE_ENTRY_UNVERIFIED: ${entry.moduleName}@${entry.target}（${missing.length}/${entry.inputFiles.length} 未出现在编译输入）`);
      for (const item of inputs) if (item.target === `${entry.moduleName}@${entry.target}`) item.compilerObserved = true;
    }
    const sdk = await readExampleCompilerSdk(scratch, options.buildMode ?? 'debug');
    // 构建结果属于副本；签发前重新核对工作区，避免迟到结果盖过新输入。
    await checkInputs(root);
    const currentContext = await projectContext(root);
    if (currentContext.status !== 'ready' || currentContext.inputHash !== context.inputHash)
      throw Error('STALE: 工程配置已变化，请重新生成文档');
    if (discoverParser().sdkVersion !== parserVersion)
      throw Error('STALE: ArkTS 解析器已变化，请重新生成文档');
    options.signal?.throwIfAborted();
    const tested = groups.flatMap(group => group.examples);
    const receipt = recordExampleCompilation(run, tested, {
      product, buildMode: options.buildMode ?? 'debug', targetApi: selectedProduct.targetApi,
      contextHash: context.inputHash, parserVersion, exitCode, targets, sdk, inputs
    }, log);
    return { exitCode, log, examples: data.examples, environment: receipt };
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}
