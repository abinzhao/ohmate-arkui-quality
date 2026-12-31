import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { channel } from 'node:diagnostics_channel';
import { hash } from 'node:crypto';
import { qualityGate, qualityJunit, executeTask, discoverFiles, projectContext, resolveQualityScope, sarif, markdownReport, RULE_VERSION, renderDocsOutputs, attachTaskReport, DOCS_MANIFEST_SCHEMA, withinRoot, type DocsData } from '@quallens/core';
import { CORE_VERSION, SCHEMA_VERSION, stableHash, contentHash, type QualityRun, type TextSnapshot } from '@quallens/contracts';
import { SCAN_AST_SEMANTICS, discoverParser, qualityTaskContext, loadFaultRuleLibrary, renderFaultRulesMarkdown,
  readScanBuildInputs, matchScanBuildSdk, requireProductScanSelection, type ScanBuildInputs } from '@quallens/core';
import { verifyExamples, type recordExampleCompilation } from './examples.js';
import { registerKitPolicy } from './kit-policy.js';
import { registerAppGallery } from './appgallery.js';
const verifiedScanInput = channel('quallens.hvigor.scan-input-verified');
export { verifyExamples, exampleCompilePlan, attributeExampleBuild } from './examples.js';
export { integrationPlan } from '@quallens/core';
export { applyIntegration } from './integration.js';

/** 仅列出已核对的 Hvigor 公开接口；发行包不捆绑或复制 SDK 类型。 */
export interface TaskRegistration {
  name: string; run: () => Promise<void>; dependencies?: string[];
  postDependencies?: string[] | (() => string[]);
}
export interface QualityNode {
  getNodeDir(): { filePath: string };
  registerTask(task: TaskRegistration): void;
  getAllTasks?(): { getName(): string }[];
  getContext?(id: string): BuildContext | undefined;
  subNodes?(callback: (node: QualityNode) => void): void;
  afterNodeEvaluate?(callback: (node: QualityNode) => void): void;
}
interface BuildContext {
  getCurrentProduct(): { getProductName(): string }; getBuildMode(): string;
  targets?(callback: (target: { getTargetName(): string }) => void): void;
}
/** 只继承本次仍能生成相同源码的成功示例。清单、诊断和依赖始终取本次 Core 结果。 */
function restoreDocsReceipt(run: QualityRun, previous: QualityRun, product: string, buildMode: string) {
  const receipt = previous.environment.exampleCompilation as ReturnType<typeof recordExampleCompilation> | undefined;
  if (receipt?.inputHash !== run.inputHash || receipt.product !== product || receipt.buildMode !== buildMode ||
    receipt.exitCode !== 0 || !receipt.examples.length) return;
  const current = new Map((run.data as DocsData).examples.map(example => [example.symbolId, example]));
  const prior = new Map((previous.data as DocsData).examples.map(example => [example.symbolId, example]));
  for (const item of receipt.examples) {
    const sample = current.get(item.symbolId), old = prior.get(item.symbolId);
    if (item.inputHash !== run.inputHash || item.status !== 'passed' || !sample || sample.status !== 'unverified' ||
      old?.status !== 'passed' || sample.text !== old.text) return;
  }
  for (const item of receipt.examples) current.get(item.symbolId)!.status = 'passed';
  run.environment.exampleCompilation = receipt;
}

/** 只回收旧清单登记的详情页；保留站点目录中的其它文件。 */
async function pruneDocsPages(output: string, run: QualityRun) {
  const manifest = await fs.readFile(path.join(output, 'components.json'), 'utf8').then(
    text => { try { return JSON.parse(text); } catch { return undefined; } },
    error => { if (error.code !== 'ENOENT') throw error; });
  if (manifest?.schema !== DOCS_MANIFEST_SCHEMA || manifest.projectId !== run.projectId || !Array.isArray(manifest.symbols)) return;
  const current = new Set((run.data as DocsData).symbols.map(symbol => symbol.id));
  for (const symbol of manifest.symbols) {
    const id = symbol?.id;
    if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id) || current.has(id)) continue;
    const relative = `site/pages/${id}.html`;
    try {
      const file = await withinRoot(output, relative);
      if ((await fs.lstat(file)).isFile()) await fs.unlink(file);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}

/** 热命中也补齐派生报告；按字节核对，避免重写现有有效产物。 */
async function restoreScanOutput(file: string, render: () => string, previousHash?: string): Promise<string> {
  const current = await fs.readFile(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (previousHash && current && hash('sha256', current) === previousHash) return previousHash;
  const expected = Buffer.from(render());
  if (!current?.equals(expected)) await fs.writeFile(file, expected);
  return hash('sha256', expected);
}

interface ScanOutputReceipt { key: string; reportHash: string; outputs: string[]; failure?: string }
/** 仅保留上一次已核验的摘要及门禁结论；每次重读实际文件，按需重建变化的格式。 */
async function reuseScanReport(output: string, projectId: string, snapshots: TextSnapshot[],
  cached: { key: string; hash: string; text: string }, last?: ScanOutputReceipt): Promise<ScanOutputReceipt | undefined> {
  const previous = last?.key === cached.key && last.reportHash === cached.hash ? last : undefined;
  let parsed: QualityRun | undefined;
  const report = (): QualityRun => parsed ??= JSON.parse(cached.text) as QualityRun;
  let failure = previous?.failure;
  if (!previous) {
    try {
      const run = report();
      if (run.status !== 'completed' || run.schemaVersion !== SCHEMA_VERSION ||
        run.taskType !== 'scan' || run.projectId !== projectId) return;
      if (qualityGate(run).status !== 'passed') failure = `QUALITY: ${run.status}，${run.findings.length} 条风险，报告 ${output}`;
    } catch { return; }
  }
  if (verifiedScanInput.hasSubscribers) verifiedScanInput.publish(undefined);
  const outputs = await Promise.all([
    restoreScanOutput(path.join(output, 'scan.md'), () => markdownReport(report()), previous?.outputs[0]),
    restoreScanOutput(path.join(output, 'scan.junit.xml'), () => qualityJunit(report()), previous?.outputs[1]),
    restoreScanOutput(path.join(output, 'scan.sarif'), () => JSON.stringify(sarif(report(), snapshots), null, 2), previous?.outputs[2])
  ]);
  return { key: cached.key, reportHash: cached.hash, outputs, failure };
}

export function quallensQuality(options: {
  required?: boolean; verifyExamples?: boolean; product?: string; buildMode?: string; targetApi?: number;
} = {}) {
  return {
    pluginId: 'io.quallens.quality.build',
    apply(node: QualityNode) {
      const root = node.getNodeDir().filePath;
      let lastScan: ScanOutputReceipt | undefined;
      // 注册在扫描之后以保留已有消费者任务顺序，配置回调仍早于依赖收集。
      let qualityEnabled = true;
      async function execute(type: 'scan' | 'docs', verify = false, symbolIds?: readonly string[]) {
        const scanContext = type === 'scan' ? await qualityTaskContext(root) : undefined;
        const context = scanContext?.context ?? await projectContext(root);
        if (type !== 'scan' && context.status !== 'ready') throw Error('CONTEXT: 非完整 HarmonyOS 工程');
        const buildContext = node.getContext?.('com.ohos.app');
        const productName = buildContext?.getCurrentProduct().getProductName() ?? options.product;
        if (type === 'scan') requireProductScanSelection(context, productName);
        const buildMode = buildContext?.getBuildMode() ?? options.buildMode ?? 'debug';
        const product = productName ? context.products.find(p => p.name === productName) :
          (context.products.length === 1 ? context.products[0] : undefined);
        if (!product) throw Error('PRODUCT: 请明确选择产品');
        if (!context.buildModes.includes(buildMode)) throw Error('BUILD_MODE: 不在真实工程支持范围');
        const moduleScope = type === 'scan' ? await resolveQualityScope(root, { context, product: product.name, mode: 'product' }) : undefined;
        const output = path.join(root, '.quallens/reports', symbolIds ? 'selected-examples' : '');
        const cacheFile = path.join(output, `${type}.cache.json`);
        const reportFile = path.join(output, `${type}.json`);
        // SDK 声明与工程文件独立；两边仍完整读盘，只有全部身份一致才复用。
        const scanReceipt = moduleScope && !moduleScope.unresolvedDependencies.length
          ? fs.readFile(cacheFile, 'utf8').then(async text => {
            const receipt = JSON.parse(text);
            return await matchScanBuildSdk(receipt.sdkInputs) ? receipt : undefined;
          }).catch(() => undefined) : undefined;
        const [snapshots, scanInputs, verifiedReceipt] = await Promise.all([
          discoverFiles(root, moduleScope ? { roots: moduleScope.sourceRoots } : {}),
          moduleScope ? readScanBuildInputs(root, moduleScope, scanContext?.qualityOptions) : undefined,
          scanReceipt
        ]);
        if (type === 'docs') await fs.mkdir(output, { recursive: true });
        const parser = discoverParser();
        const parserFingerprint = type === 'scan' ? await parser.cacheFingerprint?.() : undefined;
        // 文档身份由 Core 计算；其按文件缓存负责热提取，插件不另猜页面表或公共类型依赖。
        const docsRun = type === 'docs' ? await executeTask('docs', {
          projectRoot: root, files: snapshots.files, product: product.name
        }) : undefined;
        const canReuse = docsRun ? !!(docsRun.data as DocsData).configurationInputs?.length &&
          !docsRun.errors.length && !snapshots.missing.length :
          !!(scanInputs?.complete && parserFingerprint &&
          !parser.configWarnings.length && !snapshots.missing.length && !moduleScope?.unresolvedDependencies.length);
        const key = docsRun ? stableHash({ docs: docsRun.inputHash, product: product.name, buildMode,
          core: CORE_VERSION, schema: SCHEMA_VERSION, parser: docsRun.environment.parserVersion, node: process.version
        }) : stableHash({ context: context.inputHash, product: product.name, targetApi: product.targetApi,
          buildMode, targets: context.modules.map(m => m.targets),
          files: snapshots.files.map(f => [f.file, f.contentHash, f.revision]), missing: snapshots.missing,
          core: CORE_VERSION, rules: RULE_VERSION, astSemantics: SCAN_AST_SEMANTICS, schema: SCHEMA_VERSION,
          parser: { languageVersion: parser.version, sdkVersion: parser.sdkVersion, fingerprint: parserFingerprint },
          node: process.version, options,
          moduleScope: moduleScope?.inputHash,
          scanInputs });
        let cachedScan: { key: string; hash: string; text: string } | undefined;
        let observed: ScanBuildInputs | undefined;
        let sdkInputs: ScanBuildInputs['sdk'] | undefined;
        // 每次任务均核对当前输入与报告；不让 Hvigor 跳过 required 判定。
        if (!verify && canReuse) try {
          const cached = docsRun ? JSON.parse(await fs.readFile(cacheFile, 'utf8')) : verifiedReceipt;
          if (cached && (!docsRun || cached.compiled === true) && cached.key === stableHash({ key, sdkInputs: cached.sdkInputs })) {
            const text = await fs.readFile(reportFile, 'utf8');
            if (cached.hash !== contentHash(text)) throw Error('CACHE_REPORT_HASH');
            if (!docsRun) cachedScan = { key: cached.key, hash: cached.hash, text };
            else {
              const previous = JSON.parse(text) as QualityRun;
              if ((previous.status === 'completed' || previous.status === 'incomplete') &&
                previous.inputHash === docsRun.inputHash && previous.schemaVersion === SCHEMA_VERSION &&
                previous.taskType === type && previous.projectId === context.projectId)
                restoreDocsReceipt(docsRun, previous, product.name, buildMode);
            }
          }
        } catch { /* 不存在或损坏的缓存重查。 */ }
        if (cachedScan) {
          lastScan = await reuseScanReport(output, context.projectId, snapshots.files, cachedScan, lastScan);
          if (lastScan) {
            console.log(`QualLens UP-TO-DATE ${type} ${key}`);
            if (options.required !== false && lastScan.failure) throw Error(lastScan.failure);
            return;
          }
        }
        if (type === 'scan') await fs.mkdir(output, { recursive: true });
        const run = docsRun ?? await executeTask(type, { projectRoot: root, files: snapshots.files, product: product.name,
          scanScope: type === 'scan' ? 'project' : undefined, moduleScope,
          selectedModules: moduleScope?.selectedModules.map(module => module.path) },
          type === 'scan' && canReuse ? inputs => { observed = inputs; } : undefined);
        run.environment.buildMode = buildMode;
        run.missing.push(...snapshots.missing);
        if (run.missing.length) run.status = 'incomplete';
        if (docsRun && (snapshots.missing.length || run.environment.exampleCompilation)) {
          renderDocsOutputs(run); attachTaskReport(run);
        }
        // 如果读取期间发生修改，只使用本次结果，不把它登记为先前输入的缓存。
        if (observed && observed.project === scanInputs?.project && observed.exclusion === scanInputs.exclusion &&
          run.environment.contextHash === context.inputHash && run.environment.moduleScopeHash === moduleScope?.inputHash &&
          parserFingerprint === await discoverParser().cacheFingerprint?.()) sdkInputs = observed.sdk;
        if (type === 'docs' && !run.environment.exampleCompilation) {
          for (const name of ['examples.json', 'examples-build.log'])
            await fs.rm(path.join(output, name), { force: true });
        }
        let selectedPassed = false, verificationError: Error | undefined;
        if (verify) {
          try {
            const verified = await verifyExamples(root, run, { product: product.name, buildMode, symbolIds });
            await fs.writeFile(path.join(output, 'examples-build.log'), verified.log);
            await fs.writeFile(path.join(output, 'examples.json'), JSON.stringify(verified, null, 2));
            if (verified.exitCode !== 0) run.status = 'failed';
            selectedPassed = !!symbolIds && verified.exitCode === 0 &&
              verified.environment.examples.length === symbolIds.length &&
              verified.environment.examples.every(example => example.status === 'passed');
          } catch (error) {
            verificationError = error instanceof Error ? error : Error(String(error));
            run.status = 'failed'; run.errors.push(verificationError.message);
            renderDocsOutputs(run); attachTaskReport(run);
          }
        }
        const report = JSON.stringify(run, null, 2);
        await fs.writeFile(reportFile, report);
        await fs.writeFile(cacheFile, JSON.stringify(canReuse && (type === 'docs' ?
          run.status === 'completed' || run.status === 'incomplete' : run.status === 'completed' && sdkInputs) ?
          { key: stableHash({ key, sdkInputs }), hash: contentHash(report), sdkInputs,
            ...(docsRun ? { compiled: !!run.environment.exampleCompilation } : {}) } : {}));
        await fs.writeFile(path.join(output, `${type}.md`), markdownReport(run));
        const gate = qualityGate(run);
        await fs.writeFile(path.join(output, `${type}.junit.xml`), qualityJunit(run));
        if (type === 'scan') await fs.writeFile(path.join(output, 'scan.sarif'), JSON.stringify(sarif(run, snapshots.files), null, 2));
        if (type === 'docs') {
          // 站点与机器清单同源；示例编译结果写回后三者一起更新。旧缓存报告缺少清单时按原结果补渲染。
          const data = run.data as DocsData;
          if (!data.json || !data.markdown) renderDocsOutputs(run);
          await pruneDocsPages(output, run);
          await fs.writeFile(path.join(output, 'components.html'), data.html);
          await fs.writeFile(path.join(output, 'components.md'), data.markdown!);
          await fs.writeFile(path.join(output, 'components.json'), data.json!);
          for (const [relative, text] of Object.entries(data.site ?? {})) {
            if (path.isAbsolute(relative) || relative.split('/').includes('..')) throw Error('DOCS_SITE_PATH');
            const target = path.join(output, 'site', relative);
            await fs.mkdir(path.dirname(target), { recursive: true });
            await fs.writeFile(target, text);
          }
        }
        if (verificationError) throw verificationError;
        if (symbolIds ? !selectedPassed : options.required !== false && gate.status !== 'passed')
          throw Error(`QUALITY: ${run.status}，${run.findings.length} 条风险，报告 ${output}`);
      }
      node.registerTask({ name: 'quallensScan', run: () => execute('scan') });
      node.registerTask({ name: 'quallensDocs', run: () => execute('docs') });
      node.registerTask({ name: 'quallensVerifyExamples', run: () => execute('docs', true) });
      node.registerTask({ name: 'quallensVerifySelectedExamples', run: async () => {
        const raw = process.env.QUALLENS_EXAMPLE_SYMBOLS;
        const ids = raw && raw.length <= 4096 ? raw.split(',').map(id => id.trim()) : [];
        if (!ids.length || ids.length > 128 || ids.some(id => !/^[a-f0-9]{24}$/.test(id)))
          throw Error('EXAMPLE_SYMBOL: QUALLENS_EXAMPLE_SYMBOLS 需要组件文档中的符号 ID（英文逗号分隔）');
        await execute('docs', true, [...new Set(ids)]);
      } });
      node.registerTask({ name: 'quallensFaultRules', run: async () => {
        const library = await loadFaultRuleLibrary(root), output = path.join(root, '.quallens/reports');
        await fs.mkdir(output, { recursive: true });
        await fs.writeFile(path.join(output, 'fault-rules.json'), JSON.stringify(library, null, 2) + '\n');
        await fs.writeFile(path.join(output, 'fault-rules.md'), renderFaultRulesMarkdown(library));
      } });
      const kit = registerKitPolicy(node);
      qualityEnabled = kit.qualityEnabled;
      const reviewEnabled = registerAppGallery(node, options.product);
      // 默认质量门禁只阻断代码扫描；文档与示例验证由 verifyExamples 显式开启，避免文档缺口掩盖源码门禁。
      node.registerTask({ name: 'quallensQuality', dependencies: ['quallensScan', ...(options.verifyExamples ? ['quallensVerifyExamples'] : []),
        ...(reviewEnabled ? ['quallensAppGallery'] : [])],
        // 当前 Hvigor 声明允许函数，但实现只处理数组；挂到编译链最前端的公开根任务。
        postDependencies: options.required === false || !qualityEnabled ? [] : ['PreBuildApp'],
        run: async () => {} });
      // 模块入口不会走 PreBuildApp；在子节点配置结束后挂到实际 target 的 PreBuild。
      if (options.required !== false && qualityEnabled && node.subNodes) {
        const { hvigor } = createRequire(import.meta.url)('@ohos/hvigor') as {
          hvigor: { nodesEvaluated(callback: () => void): void };
        };
        hvigor.nodesEvaluated(() => node.subNodes!(evaluated => {
        const prebuild: string[] = [];
        // Hvigor target 任务延迟注册；公开 context 的 targets 在此刻已可用。
        for (const id of ['com.ohos.hap', 'com.ohos.har', 'com.ohos.hsp'])
          evaluated.getContext?.(id)?.targets?.(target => prebuild.push(`${target.getTargetName()}@PreBuild`));
        if (prebuild.length) evaluated.registerTask({ name: 'quallensQualityGate', dependencies: ['::quallensQuality'],
          postDependencies: prebuild, run: async () => {} });
        }));
      }
    }
  };
}
