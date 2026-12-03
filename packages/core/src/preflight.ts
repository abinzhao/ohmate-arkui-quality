import { randomUUID } from 'node:crypto';
import { CORE_VERSION, SCHEMA_VERSION, stableHash, type Finding, type QualityRun, type RunStatus } from '@quallens/contracts';
import { projectContext } from './context.js';
import { discoverFiles } from './context.js';
import { resolveQualityScope } from './module-scope.js';
import { scan } from './scan.js';
import { designReview } from './design/design.js';
import { appGallery } from './appgallery/appgallery.js';
import { finalizeTask } from './task-spec.js';
import type { DesignReviewData } from './design/design-types.js';
import type { AppGalleryData } from './appgallery/appgallery-types.js';

export interface PreflightInput {
  projectRoot: string;
  product?: string;
  appanalyzer?: string;
  signal?: AbortSignal;
}

export interface PreflightSection {
  status: RunStatus;
  findings: number;
  gaps: string[];
  /** 该检查的实际覆盖摘要。 */
  detail: string;
}

export interface PreflightData {
  schemaVersion: 'quallens.preflight/1.0';
  sections: {
    code: PreflightSection;
    design: PreflightSection;
    appgallery: PreflightSection & { officialImported?: number; officialDeduped?: number };
    crash: { status: 'no-evidence' | 'available'; findings: number; gaps: string[]; detail: string;
      /** 已导入故障证据时的任务状态；无证据时缺省。 */
      evidenceStatus?: RunStatus };
  };
  /** 三段式结果：官方体检、QualLens 本地结论、待补证据。 */
  report: { official: string[]; local: string[]; pending: string[] };
  summary: string;
}

function rank(status: RunStatus): number {
  return status === 'cancelled' ? 4 : status === 'failed' ? 3 : status === 'incomplete' ? 2 : 1;
}

function mergeFindings(runs: QualityRun[]): Finding[] {
  const seen = new Map<string, Finding>();
  for (const run of runs) for (const finding of run.findings) {
    const key = `${finding.ruleId}|${finding.file}|${finding.range.start}|${finding.range.end}|${finding.message}`;
    const existing = seen.get(key);
    if (!existing) { seen.set(key, finding); continue; }
    // 同一规则同一范围只保留一条；不同来源的规则 ID 不同，仍分别保留。
    if ((finding.severity === 'high' && existing.severity !== 'high') ||
      (finding.severity === existing.severity && finding.confidence > existing.confidence))
      seen.set(key, finding);
  }
  return [...seen.values()];
}

/**
 * 发布前体检：代码、设计、上架、故障证据一页汇总。
 *
 * 故障证据只能从已有日志/问题包导入，本入口不自造故障；缺证进入“待补证据”。
 * 官方 AppAnalyzer 结果只随上架审核导入，不重新运行官方检查。
 */
export async function preflight(input: PreflightInput): Promise<QualityRun> {
  const root = input.projectRoot;
  if (typeof root !== 'string' || !root.trim()) throw Error('INPUT: projectRoot');
  const startedAt = new Date().toISOString();
  const context = await projectContext(root);
  if (context.status === 'not-project') throw Error('PREFLIGHT_PROJECT: 不是 HarmonyOS 工程');
  const product = input.product ? context.products.find(item => item.name === input.product) :
    context.products.length === 1 ? context.products[0] : undefined;
  if (input.product && !product) throw Error('PREFLIGHT_PRODUCT: 未找到产品');
  let moduleScope: Awaited<ReturnType<typeof resolveQualityScope>> | undefined;
  try {
    moduleScope = await resolveQualityScope(root, { product: product?.name, mode: 'product', context,
      signal: input.signal });
  } catch { /* 产品范围解析失败仍执行全工程有界扫描，并把缺口写入结果。 */ }
  const roots = moduleScope?.selectedModules.length ? moduleScope.selectedModules.map(item => item.path) : [''];
  const discovery = await discoverFiles(root, { roots, maxFiles: 5000, maxBytes: 32 * 1024 * 1024 });
  const scanRun = await scan({ projectRoot: root, files: discovery.files, qualityFiles: [],
    scanScope: 'project', targetApi: product?.targetApi ?? null, maxDepth: context.configuration.maxDepth,
    maxBuildComponents: context.configuration.maxBuildComponents, moduleScope,
    selectedModules: moduleScope?.selectedModules.map(module => module.path),
    configurationHash: context.inputHash, signal: input.signal });
  scanRun.missing.push(...discovery.missing, ...context.missing);
  if (discovery.truncated) scanRun.status = 'incomplete';
  const designRun = await designReview({ projectRoot: root, product: product?.name, signal: input.signal });
  const galleryRun = await appGallery({ projectRoot: root, product: product?.name, modelPolicy: 'none',
    appanalyzer: input.appanalyzer, includeDevelopmentModules: false });
  const design = designRun.data as DesignReviewData;
  const gallery = galleryRun.data as AppGalleryData;
  const section = (run: QualityRun, detail: string): PreflightSection => ({
    status: run.status, findings: run.findings.length, gaps: [...new Set(run.missing)], detail });
  const crashSection: PreflightData['sections']['crash'] = {
    status: 'no-evidence', findings: 0,
    gaps: ['发布前体检未提供崩溃日志、问题包或采样；请从“分析故障”导入后再判断故障证据'],
    detail: '未提供故障证据；不以静态结果替代崩溃事实'
  };
  const sections: PreflightData['sections'] = {
    code: section(scanRun, `${scanRun.scope.length} 个源码快照 · ${scanRun.findings.length} 项发现`),
    design: section(designRun, `${design.audit.checkedFiles} 个文件 · ${design.audit.groups.length} 组问题`),
    appgallery: { ...section(galleryRun, `${gallery.checks.length} 项检查 · ${gallery.review?.groups.fix.length ?? 0} 项需整改`),
      ...(gallery.officialAnalyzer ? { officialImported: gallery.officialAnalyzer.summary.total,
        officialDeduped: gallery.officialAnalyzer.summary.deduped } : {}) },
    crash: crashSection
  };
  const statuses = [scanRun.status, designRun.status, galleryRun.status];
  const status: RunStatus = statuses.includes('cancelled') ? 'cancelled' : statuses.includes('failed') ? 'failed' :
    statuses.includes('incomplete') ? 'incomplete' : 'completed';
  const findings = mergeFindings([scanRun, designRun, galleryRun]);
  const evidence = [...new Map([...scanRun.evidence, ...designRun.evidence, ...galleryRun.evidence]
    .map(item => [item.id, item])).values()];
  const official: string[] = [];
  const local: string[] = [];
  const pending: string[] = [];
  if (gallery.officialAnalyzer) official.push(`官方 AppAnalyzer：导入 ${gallery.officialAnalyzer.summary.total} 项检查，` +
    `通过 ${gallery.officialAnalyzer.summary.pass}、未通过 ${gallery.officialAnalyzer.summary.fail}、警告 ${gallery.officialAnalyzer.summary.warn}、` +
    `与本地规则去重 ${gallery.officialAnalyzer.summary.deduped}`);
  else official.push('未导入官方 AppAnalyzer 报告；官方体检项保持待补');
  local.push(`代码：${scanRun.findings.length} 项发现（高 ${scanRun.findings.filter(item => item.severity === 'high').length}）`);
  local.push(`设计：${design.audit.groups.length} 组问题，覆盖 ${design.audit.summary.checkedRules} 条规则`);
  local.push(`上架：${gallery.review?.groups.fix.length ?? 0} 项需整改，${gallery.review?.groups.candidate.length ?? 0} 项候选`);
  pending.push(...new Set([...scanRun.missing, ...designRun.missing, ...galleryRun.missing]));
  pending.push(...crashSection.gaps);
  const data: PreflightData = { schemaVersion: 'quallens.preflight/1.0', sections,
    report: { official, local, pending: [...new Set(pending)].slice(0, 60) },
    summary: `代码 ${scanRun.findings.length} · 设计 ${design.audit.groups.length} 组 · 上架 ${gallery.review?.groups.fix.length ?? 0} 需整改 · 故障证据待补` };
  const inputHash = stableHash({ context: context.inputHash, product: product?.name ?? null,
    scan: scanRun.inputHash, design: designRun.inputHash, gallery: galleryRun.inputHash,
    appanalyzer: input.appanalyzer ?? null, discovery: discovery.files.map(file => [file.file, file.contentHash]) });
  const run: QualityRun = {
    schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'preflight', producer: `core@${CORE_VERSION}`,
    projectId: context.projectId, inputHash,
    scope: [...new Set([...scanRun.scope, ...designRun.scope, ...galleryRun.scope])].slice(0, 5000),
    environment: { coreVersion: CORE_VERSION, contextHash: context.inputHash, product: product?.name ?? null,
      targetApi: product?.targetApi ?? null, compatibleApi: product?.compatibleApi ?? null,
      sections: { code: scanRun.status, design: designRun.status, appgallery: galleryRun.status, crash: crashSection.status } },
    status, startedAt, finishedAt: new Date().toISOString(), findings, evidence,
    missing: [...new Set([...scanRun.missing, ...designRun.missing, ...galleryRun.missing])], errors: [], data
  };
  return finalizeTask(run, { projectRoot: root, product: input.product, appanalyzer: input.appanalyzer });
}
