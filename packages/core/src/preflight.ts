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

type PreflightSource = 'code' | 'design' | 'appgallery';
type PreflightPriority = 'blocking' | 'actionable' | 'manual';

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
  triage: {
    raw: number; unique: number; duplicates: number; pendingEvidence: number;
    byPriority: Record<PreflightPriority, number>;
    priorityFindingIds: Record<PreflightPriority, string[]>;
    officialAnalyzer: 'imported' | 'not-imported';
    review: 'not-evaluated';
    duplicatesByFinding: { findingId: string; merged: { id: string; source: PreflightSource }[] }[];
    officialLinks: { checkId: string; status: string; localRuleIds: string[]; findingIds: string[] }[];
  };
  summary: string;
}

export function mergeFindings(runs: { source: PreflightSource; run: Pick<QualityRun, 'findings' | 'evidence'> }[]) {
  type Group = { finding: Finding; sources: { id: string; source: PreflightSource }[] };
  const seen = new Map<string, Group>();
  const entries: Group[] = [];
  const severity = { high: 3, medium: 2, low: 1 };
  for (const { source, run } of runs) {
    const snapshots = new Map<string, Set<string>>();
    for (const evidence of run.evidence) {
      if (!/^[a-f0-9]{64}$/.test(evidence.contentHash)) continue;
      const hashes = snapshots.get(evidence.source) ?? new Set<string>();
      hashes.add(evidence.contentHash);
      snapshots.set(evidence.source, hashes);
    }
    for (const finding of run.findings) {
      // 同一位置必须来自同一份完整源码。官检、带场景或缺证的记录不沿用静态身份。
      const hashes = snapshots.get(finding.file);
      const hash = hashes?.size === 1 ? hashes.values().next().value : undefined;
      const ref = hash ? `source:${finding.file}:${hash.slice(0, 12)}` : undefined;
      const staticSite = ref && finding.provenance !== 'official' && finding.provenance !== 'both' &&
        finding.range.start >= 0 && finding.range.end > finding.range.start &&
        finding.evidence.length > 0 && finding.evidence.every(item => item === ref);
      const key = staticSite ? JSON.stringify([finding.ruleId, finding.file, hash,
        finding.range.start, finding.range.end, finding.message]) : undefined;
      const existing = key ? seen.get(key) : undefined;
      if (!existing) {
        const group = { finding, sources: [{ id: finding.id, source }] };
        entries.push(group);
        if (key) seen.set(key, group);
        continue;
      }
      existing.sources.push({ id: finding.id, source });
      const prior = existing.finding;
      const best = severity[finding.severity] > severity[prior.severity] ||
        (finding.severity === prior.severity && finding.confidence > prior.confidence) ? finding : prior;
      existing.finding = { ...best, evidence: [...new Set([...prior.evidence, ...finding.evidence])] };
    }
  }
  return {
    findings: entries.map(item => item.finding),
    duplicates: entries.filter(item => item.sources.length > 1)
      .map(item => ({ findingId: item.finding.id, merged: item.sources }))
  };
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
  const merged = mergeFindings([{ run: scanRun, source: 'code' }, { run: designRun, source: 'design' },
    { run: galleryRun, source: 'appgallery' }]);
  const findings = merged.findings;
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
  const pendingEvidence = [...new Set(pending)];
  const priorityFindingIds: Record<PreflightPriority, string[]> = { blocking: [], actionable: [], manual: [] };
  const fixIds = new Set(gallery.review?.groups.fix.flatMap(item => item.findingIds) ?? []);
  for (const group of merged.duplicates) {
    if (group.merged.some(item => item.source === 'appgallery' && fixIds.has(item.id))) fixIds.add(group.findingId);
  }
  const officialFailures = new Set(gallery.officialAnalyzer?.checks.filter(item => item.severity === 'high' && item.status === 'fail')
    .map(item => 'APPANALYZER-' + item.checkId) ?? []);
  for (const item of findings) {
    const confirmed = fixIds.has(item.id) || officialFailures.has(item.ruleId) ||
      (item.fixCapability === 'safe-local' && item.confidence === 1);
    priorityFindingIds[item.severity === 'high' && confirmed ? 'blocking' : confirmed ? 'actionable' : 'manual'].push(item.id);
  }
  const byPriority = { blocking: priorityFindingIds.blocking.length, actionable: priorityFindingIds.actionable.length,
    manual: priorityFindingIds.manual.length };
  const officialLinks = gallery.officialAnalyzer?.checks.filter(check => check.mapped).map(check => ({
    checkId: check.checkId, status: check.status, localRuleIds: check.localRuleIds,
    findingIds: findings.filter(item => item.ruleId === 'APPANALYZER-' + check.checkId).map(item => item.id)
  })) ?? [];
  const raw = scanRun.findings.length + designRun.findings.length + galleryRun.findings.length;
  const triage: PreflightData['triage'] = { raw, unique: findings.length, duplicates: raw - findings.length,
    pendingEvidence: pendingEvidence.length, byPriority, priorityFindingIds, officialAnalyzer: gallery.officialAnalyzer ? 'imported' : 'not-imported',
    review: 'not-evaluated', duplicatesByFinding: merged.duplicates, officialLinks };
  local.push(`候选 ${raw} 项、合并后 ${findings.length} 项；阻断候选 ${byPriority.blocking}、可行动 ${byPriority.actionable}、人工复核 ${byPriority.manual}，待补证据 ${pendingEvidence.length}。`);
  const data: PreflightData = { schemaVersion: 'quallens.preflight/1.0', sections,
    report: { official, local, pending: pendingEvidence.slice(0, 60) }, triage,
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
