import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { CORE_VERSION, SCHEMA_VERSION, stableHash, type QualityRun } from '@quallens/contracts';
import { projectContext, requireKnownProduct, requireProductScanSelection } from './context.js';
import { docs, renderDocsOutputs, type DocsInput } from './docs.js';
import { scan, type ScanInput } from './scan.js';
import { crash, type CrashInput } from './crash.js';
import { integrationPlan } from './integration.js';
import { qualityTaskContext } from './quality-task-input.js';
import { resolveQualityScope } from './module-scope.js';
import { validateSnapshots, type QualityOptions } from './quality-inputs.js';
import { deep, type DeepInput } from './deep/index.js';
import { govern, type GovernInput } from './governance/index.js';
import { finalizeTask } from './task-spec.js';
import { appGallery } from './appgallery/appgallery.js';
import type { AppGalleryCheckInput } from './appgallery/appgallery-types.js';
import { designReview } from './design/design.js';
import type { DesignReviewInput } from './design/design-types.js';
import { assets } from './assets/assets.js';
import type { PosterInput } from './assets/assets-types.js';
import { preflight } from './preflight.js';
import type { ScanBuildInputs } from './quality-build-cache.js';

/** 所有消费者共用任务路由与结果形态，缺少消费者功能时明确失败。 */
export async function executeTask(type: string, payload: Record<string, unknown>,
  captureBuildInputs?: (inputs: ScanBuildInputs) => void): Promise<QualityRun> {
  if (typeof payload.projectRoot !== 'string') throw Error('INPUT: projectRoot');
  if (type === 'deep') return finalizeTask(await deep(payload as unknown as DeepInput), payload);
  if (type === 'governance') return finalizeTask(await govern(payload as unknown as GovernInput), payload);
  if (type === 'crash') {
    // Model transport is a consumer capability, never a serialized caller-supplied callback.
    const { modelTransport: _untrusted, ...input } = payload;
    return finalizeTask(await crash(input as unknown as CrashInput), payload);
  }
  if (type === 'appgallery') {
    const { modelTransport: _untrusted, provider: _provider, ...input } = payload;
    return finalizeTask(await appGallery(input as unknown as AppGalleryCheckInput), payload);
  }
  if (type === 'design-review') return finalizeTask(await designReview(payload as unknown as DesignReviewInput), payload);
  if (type === 'assets') return finalizeTask(await assets(payload as unknown as PosterInput), payload);
  if (type === 'preflight') return preflight(payload as unknown as { projectRoot: string; product?: string; appanalyzer?: string; signal?: AbortSignal });
  if (type === 'integration') {
    const plan = await integrationPlan(payload.projectRoot, {
      product: typeof payload.product === 'string' ? payload.product : undefined,
      action: payload.action as 'apply' | 'remove' | 'recover' | undefined,
      kitModules: payload.kitModules as string[] | undefined,
      sourceFiles: payload.sourceFiles as Record<string, string> | undefined,
      configurationFiles: payload.configurationFiles as Record<string, string> | undefined
    });
    const now = new Date().toISOString();
    return finalizeTask({ schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'integration', producer: `core@${CORE_VERSION}`,
      projectId: plan.projectId, inputHash: plan.planHash, scope: plan.files.map(f => f.path),
      environment: { coreVersion: CORE_VERSION, contextHash: plan.contextHash }, status: 'completed',
      startedAt: now, finishedAt: now, findings: [], evidence: [], missing: [], errors: [], data: plan } as QualityRun, payload);
  }
  const qualityFiles = type === 'scan' ? validateSnapshots((payload.qualityFiles ?? []) as ScanInput['files']) : [];
  const configurations = { ...(payload.configurationFiles ?? {}) as Record<string, string> };
  for (const file of qualityFiles) {
    if (Object.hasOwn(configurations, file.file) && configurations[file.file] !== file.text) throw Error('IDENTITY: 配置与质量快照冲突');
    if (['build-profile.json5', 'oh-package.json5', 'hvigorfile.ts', 'AppScope/app.json5', 'quallens.config.json5'].includes(file.file) ||
      /\/src\/main\/module\.json5$/.test(file.file)) configurations[file.file] = file.text;
  }
  const scanContext = type === 'scan' ? await qualityTaskContext(payload.projectRoot, configurations) : undefined;
  const context = scanContext?.context ?? await projectContext(payload.projectRoot,
    (payload.configurationFiles ?? {}) as Record<string, string>);
  if (type === 'scan' || type === 'docs') {
    if (type === 'scan' && payload.scanScope === 'project' && payload.scopeMode === 'product')
      requireProductScanSelection(context, payload.product);
    else requireKnownProduct(context, payload.product);
    const product = typeof payload.product === 'string' ? context.products.find(p => p.name === payload.product) :
      context.products.length === 1 ? context.products[0] : undefined;
    const moduleScope = type === 'scan' && payload.scanScope === 'project' ? await resolveQualityScope(payload.projectRoot, {
      product: typeof payload.product === 'string' ? payload.product : undefined,
      mode: payload.scopeMode === 'project' ? 'project' : 'product',
      context,
      configurationFiles: configurations,
      signal: payload.signal as AbortSignal | undefined
    }) : undefined;
    const run = type === 'scan' ? await scan({ ...payload as unknown as ScanInput,
      targetApi: product?.targetApi ?? null, maxDepth: context.configuration.maxDepth,
      maxBuildComponents: context.configuration.maxBuildComponents,
      moduleScope, selectedModules: moduleScope?.selectedModules.map(module => module.path),
      qualityFiles: payload.scanScope === 'project' ? [...qualityFiles,
        ...(scanContext?.overrides ?? []).filter(override => !qualityFiles.some(file => file.file === override.file))] : qualityFiles,
      qualityOptions: { ...scanContext?.qualityOptions, ...payload.qualityOptions as QualityOptions },
      configurationHash: stableHash({ context: context.inputHash, caller: payload.configurationHash }) }, captureBuildInputs) :
      await docs({ ...payload as unknown as DocsInput, targetApi: product?.targetApi ?? null,
        roots: context.configuration.docsRoots, configurationHash: context.inputHash,
        ...(payload.scanScope === 'current-file' ? { scope: 'current-file' as const } : {}),
        configurationFiles: configurations,
        ...(typeof payload.projectRoot === 'string' && (typeof payload.cacheDirectory !== 'string' || !payload.cacheDirectory)
          ? { cacheDirectory: path.join(payload.projectRoot, '.quallens/cache/docs') } : {}),
        ...{ locale: payload.locale === 'zh-CN' || payload.locale === 'en' ? payload.locale : undefined } });
    run.environment.contextHash = context.inputHash;
    run.environment.product = product?.name ?? null;
    run.environment.targetApi = product?.targetApi ?? null;
    if (moduleScope) run.environment.moduleScopeHash = moduleScope.inputHash;
    run.missing.push(...context.missing, ...(!product?.targetApi ? ['product / target API 未确定'] : []));
    if (moduleScope) {
      if (moduleScope.productRequired) run.missing.push('SCOPE: 多产品工程未选择 product，未证明当前产品范围');
      if (!moduleScope.selectedModules.length) run.missing.push('SCOPE: 没有可扫描的 entry/HAR 模块');
      for (const item of moduleScope.unresolvedDependencies)
        run.missing.push(`SCOPE: ${item.from} 的 ${item.name}=${item.spec} 无法解析（${item.reason}）`);
    }
    run.errors.push(...context.errors);
    if (run.status !== 'cancelled' && (run.missing.length || run.errors.length)) run.status = 'incomplete';
    if (type === 'docs') renderDocsOutputs(run);
    return finalizeTask(run, payload);
  }
  if (type === 'context') {
    const startedAt = new Date().toISOString();
    return finalizeTask({ schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'context', producer: `core@${CORE_VERSION}`,
      projectId: context.projectId, inputHash: context.inputHash, scope: [context.root],
      environment: { coreVersion: CORE_VERSION }, status: context.status === 'ready' ? 'completed' : 'incomplete',
      startedAt, finishedAt: new Date().toISOString(), findings: [], evidence: [], missing: context.missing,
      errors: context.errors, data: context } as QualityRun, payload);
  }
  throw Error(`TASK_UNSUPPORTED: ${type}`);
}
