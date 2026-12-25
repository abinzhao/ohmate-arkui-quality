import { randomUUID } from 'node:crypto';
import { contentHash, stableHash, CORE_VERSION, SCHEMA_VERSION, type QualityRun } from '@quallens/contracts';
import { AppGalleryAnalysis } from './appgallery-analysis.js';
import { inventoryAppGallery } from './appgallery-features.js';
import { checkAppGalleryStatic } from './appgallery-static.js';
import { checkAppGalleryHeuristics } from './appgallery-heuristics.js';
import { checkAppGalleryDetectors } from './appgallery-detectors.js';
import { checkAppGalleryDataFlow } from './appgallery-dataflow.js';
import { reviewAppGalleryAi } from './appgallery-ai.js';
import { readAppGallery } from './appgallery-reader.js';
import { importAppAnalyzerReport, mergeAppAnalyzer } from './appgallery-appanalyzer.js';
import { APPGALLERY_RULES, APPGALLERY_RULE_VERSION, APPGALLERY_POLICY_COVERAGE } from './appgallery-rules.js';
import type { AppGalleryAnalysisInput, AppGalleryCheckInput, AppGalleryData } from './appgallery-types.js';

export async function analyzeAppGallery(input: AppGalleryAnalysisInput): Promise<AppGalleryData> {
  const a = new AppGalleryAnalysis(input);
  try {
    input.signal?.throwIfAborted();
    await a.parse(); inventoryAppGallery(a);
    checkAppGalleryStatic(a); checkAppGalleryDetectors(a); checkAppGalleryDataFlow(a); checkAppGalleryHeuristics(a);
    if (input.officialAnalyzer) mergeAppAnalyzer(a.data, input.officialAnalyzer);
    await reviewAppGalleryAi(a);
  } catch (error) {
    if (input.signal?.aborted) a.data.status = 'cancelled';
    else throw error;
  }
  return a.finish();
}
/** 门禁只接受可定位且有证据的静态阻断子检查，AI/关键词/材料声明永不单独阻断。 */
export function appGalleryBlockers(run: Pick<QualityRun, 'findings'>) {
  return run.findings.filter(f => f.compliance?.detector === 'static' && f.compliance.blocking &&
    f.severity === 'high' && f.confidence === 1 && f.evidence.length > 0);
}
/** 导出前只重新读取确定性输入，不再次调用模型；包含新增与删除的文件身份。 */
export async function verifyAppGalleryInputs(run: QualityRun, input: AppGalleryCheckInput): Promise<void> {
  const read = await readAppGallery({ ...input, modelPolicy: 'none', modelTransport: undefined });
  const data = run.data as AppGalleryData;
  const identities = read.reader.identities.map(f => ({ path: f.file, contentHash: f.contentHash, bytes: f.bytes, origin: f.origin, kind: f.kind }));
  const official = input.appanalyzer ? await importAppAnalyzerReport({ projectRoot: input.projectRoot, reportPath: input.appanalyzer })
    .then(result => result.data.report, () => undefined) : undefined;
  if (stableHash(identities) !== stableHash(data.inputs) ||
    read.context.inputHash !== run.environment.configurationHash || (read.permissionHash ?? null) !== (run.environment.permissionHash ?? null) ||
    official?.path !== data.officialAnalyzer?.report.path || official?.contentHash !== data.officialAnalyzer?.report.contentHash)
    throw Error('APPGALLERY_INPUT_CHANGED: 审核输入已变化，请重新检查后导出');
}
export async function appGallery(input: AppGalleryCheckInput): Promise<QualityRun> {
  const startedAt = new Date().toISOString(), policy = input.modelPolicy ?? 'none';
  if (!['none', 'optional', 'required'].includes(policy)) throw Error('APPGALLERY_MODEL_POLICY');
  const referenceDate = input.referenceDate ?? startedAt.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(referenceDate) || !Number.isFinite(Date.parse(referenceDate))) throw Error('APPGALLERY_REFERENCE_DATE');
  const read = await readAppGallery(input);
  let imported: Awaited<ReturnType<typeof importAppAnalyzerReport>> | undefined;
  let importFailure: string | undefined;
  let importError: AppGalleryData['officialImportError'];
  if (input.appanalyzer) {
    try { imported = await importAppAnalyzerReport({ projectRoot: input.projectRoot, reportPath: input.appanalyzer, localFindings: [] }); }
    catch (error) {
      // 官方报告不可读、不合法或越界时保留本地检查结果，缺口可恢复，不把整次审核变成无结果失败。
      const message = error instanceof Error ? error.message : String(error);
      importFailure = `AppAnalyzer 报告导入失败（已保留本地检查结果）：${message}`;
      const ioCode = (error as NodeJS.ErrnoException | undefined)?.code;
      importError = ioCode === 'ENOENT' ? 'not-found' : message.startsWith('APPANALYZER_PATH') ? 'invalid-path' :
        message.startsWith('APPANALYZER_SCHEMA') ? 'invalid-format' :
        message.startsWith('APPANALYZER_SIZE') ? 'size-limit' : 'unreadable';
    }
  }
  const data = await analyzeAppGallery({ ...input, files: read.reader.files, metadata: read.metadata, portfolio: read.portfolio,
    privacyPolicy: read.effective.privacyPolicy, screenshots: read.screenshots, icons: read.icons, targetApi: read.product?.targetApi,
    compatibleApi: read.product?.compatibleApi, product: read.product?.name, referenceDate,
    permissionDefinitions: read.permissionDefinitions, permissionHash: read.permissionHash,
    scanScope: read.scanScope, artifact: read.artifact, officialAnalyzer: imported?.data });
  if (imported) {
    data.evidence.push(...imported.evidence);
    data.summary.officialImported = imported.data.summary.total;
    data.summary.officialDeduped = imported.data.summary.deduped;
    data.missing.push(...imported.data.missing);
  } else if (importFailure) {
    data.missing.push(importFailure);
    data.officialImportError = importError;
  }
  data.inputs = read.reader.identities.map(f => ({ path: f.file, contentHash: f.contentHash, bytes: f.bytes, origin: f.origin, kind: f.kind }));
  // IDE 复用已有导航守卫，必须保留原始 revision/kind/origin，不能只用审核目录的路径摘要。
  data.qualityInputs = { files: read.reader.identities.map(f => ({ ...f })) };
  data.scanScope = read.scanScope;
  data.scanGaps = [...(data.scanGaps ?? []), ...(importFailure ? [importFailure] : []),
    ...(imported && imported.data.status !== 'completed' ? imported.data.missing : []),
    ...read.reader.missing, ...read.context.missing, ...read.context.errors];
  data.missing.push(...read.reader.missing, ...read.context.missing, ...read.context.errors);
  if (!input.signal?.aborted) {
    // 再读取相同边界，新增/删除文件与目录成员均进入输入身份，而非只核对已有文件。
    const check = await readAppGallery({ ...input, modelPolicy: 'none' });
    if (stableHash(read.reader.identities.map(f => [f.file, f.contentHash]).sort()) !==
        stableHash(check.reader.identities.map(f => [f.file, f.contentHash]).sort()) || read.permissionHash !== check.permissionHash) {
      const stale = '分析期间工程、HAP 或 SDK 输入发生变化，结果已过期，请重新检查';
      data.missing.push(stale); data.scanGaps.push(stale);
    }
  }
  data.missing = [...new Set(data.missing)];
  data.scanGaps = [...new Set(data.scanGaps)];
  data.summary.gaps = data.missing.length;
  data.summary.scanGaps = data.scanGaps.length;
  if (data.status !== 'cancelled') data.status = data.scanGaps.length ? 'incomplete' : 'completed';
  const inputHash = stableHash({ inputs: data.inputs, context: read.context.inputHash, product: read.product,
    ...(input.appanalyzer ? { appanalyzer: [input.appanalyzer, data.officialAnalyzer?.report.contentHash ?? null] } : {}),
    sourceVersion: APPGALLERY_RULES.map(r => r.source.textHash), rulesVersion: APPGALLERY_RULE_VERSION,
    policyIndex: APPGALLERY_POLICY_COVERAGE.indexVersion,
    parser: data.parserVersion, permissionHash: read.permissionHash, limits: input.limits, policy, referenceDate,
    ...(policy !== 'none' && input.imageConsent ? { imageConsent: input.imageConsent } : {}),
    model: policy === 'none' ? null : input.modelTransport?.identity ?? null });
  return { schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'appgallery', producer: `core@${CORE_VERSION}`,
    projectId: contentHash(read.root), inputHash, scope: data.inputs.map(i => i.path),
    environment: { coreVersion: CORE_VERSION, rulesVersion: APPGALLERY_RULE_VERSION, targetApi: read.product?.targetApi ?? null,
      compatibleApi: read.product?.compatibleApi ?? null, product: read.product?.name ?? null, parserVersion: data.parserVersion,
      configurationHash: read.context.inputHash, modelPolicy: policy, referenceDate, permissionHash: read.permissionHash },
    status: input.signal?.aborted || data.status === 'cancelled' ? 'cancelled' :
      data.status === 'incomplete' || data.scanGaps.length ? 'incomplete' : 'completed',
    startedAt, finishedAt: new Date().toISOString(), findings: data.findings, evidence: data.evidence,
    missing: data.missing, errors: [], data };
}
