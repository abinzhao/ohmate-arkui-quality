import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, stableHash, type Evidence, type Finding } from '@quallens/contracts';
import { parseApiLevel } from '../api-version.js';
import type { AppAnalyzerImport, AppAnalyzerImportedCheck, AppGalleryData, AppGalleryDimension, AppGalleryResultItem } from './appgallery-types.js';

/**
 * AppAnalyzer 上架合规检查目录。
 *
 * 官方 AppAnalyzer 的报告格式未在仓库内固化；本目录只定义 QualLens 的
 * 可核对检查项与官方口径的映射。导入器只陈述报告里的事实，不把导入结果
 * 升级为“审核通过”，也不重新运行官方检查。
 */
export interface AppAnalyzerCheckDefinition {
  id: string;
  title: string;
  titleEn: string;
  category: 'quality' | 'privacy' | 'ecosystem';
  severity: 'high' | 'medium' | 'low';
  keyword: RegExp;
  localRuleIds: string[];
  officialBasis: string;
}

export const APPANALYZER_CHECK_CATALOG: AppAnalyzerCheckDefinition[] = [
  { id: 'AA-QE-01', title: '深色模式呈现', titleEn: 'Dark mode appearance', category: 'quality', severity: 'high',
    keyword: /深色|dark\s*mode|darkmode|夜间/i, localRuleIds: ['DESIGN-DARK-COLOR-MISSING', 'RESOURCE-DARK-MISSING'],
    officialBasis: '系统切换深色后界面呈深色风格且无识别性问题' },
  { id: 'AA-QE-02', title: '色彩对比度', titleEn: 'Color contrast', category: 'quality', severity: 'high',
    keyword: /对比度|contrast/i, localRuleIds: ['DESIGN-CONTRAST'], officialBasis: '图标/标题 >3:1，正文 >4.5:1' },
  { id: 'AA-QE-03', title: '字号与大字模式', titleEn: 'Font size and large text', category: 'quality', severity: 'medium',
    keyword: /字号|字体大小|font\s*size|大字体/i, localRuleIds: ['DESIGN-FONT-MINIMUM', 'DESIGN-FONT-SCALE'],
    officialBasis: '手机/折叠/平板推荐 ≥12vp、最小 8vp；PC 推荐 ≥14vp、最小 10vp；智慧屏推荐 ≥16vp、最小 14vp' },
  { id: 'AA-QE-04', title: '状态栏与安全区', titleEn: 'Status bar and safe area', category: 'quality', severity: 'medium',
    keyword: /状态栏|安全区|status\s*bar|safe\s*area|沉浸/i, localRuleIds: ['DESIGN-SAFE-AREA'],
    officialBasis: '状态栏适配、沉浸一体、前景色可读且不遮挡' },
  { id: 'AA-QE-05', title: '应用图标分层结构', titleEn: 'Layered app icon', category: 'quality', severity: 'medium',
    keyword: /图标|icon/i, localRuleIds: ['AG-INFO-07', 'DESIGN-EMOJI-ICON'],
    officialBasis: '前景/背景分层、1024×1024，不自行切圆角或加内边距' },
  { id: 'AA-QE-06', title: '首屏启动性能', titleEn: 'Launch performance', category: 'quality', severity: 'medium',
    keyword: /启动|launch|冷启动|首屏/i, localRuleIds: ['ARKUI-STARTUP-SYNC-WORK'],
    officialBasis: '应用快启与首帧体验；静态线索不证明实测延迟' },
  { id: 'AA-QE-07', title: '列表滚动性能', titleEn: 'List scrolling performance', category: 'quality', severity: 'medium',
    keyword: /滚动|帧率|frame|scroll|jank|卡顿/i, localRuleIds: ['DESIGN-LIST-VIRTUALIZATION', 'ARKUI-EAGER-DYNAMIC-LIST'],
    officialBasis: '长列表虚拟化与帧率体验；静态规则不替代 Trace' },
  { id: 'AA-QE-08', title: '包体与资源体积', titleEn: 'Package and resource size', category: 'quality', severity: 'low',
    keyword: /包体|体积|size|资源/i, localRuleIds: ['OHPM-UNPINNED-DEPENDENCY'],
    officialBasis: '上架包体与资源体积；本地 HAR 字节不是最终包体积' },
  { id: 'AA-PR-01', title: '权限用途 reason', titleEn: 'Permission reason', category: 'privacy', severity: 'high',
    keyword: /权限|permission|reason|用途/i, localRuleIds: ['AG-PR-02', 'CONFIG-PERMISSION-REASON'],
    officialBasis: 'reason 明确场景、完整短句、非空白、多 HAP 一致' },
  { id: 'AA-PR-02', title: '同意前个人信息收集', titleEn: 'Collection before consent', category: 'privacy', severity: 'high',
    keyword: /同意前|consent|启动.*收集|收集.*同意/i, localRuleIds: ['AG-PR-01'],
    officialBasis: '应用及 SDK 只在隐私同意后触发个人信息与权限获取' },
  { id: 'AA-PR-03', title: '隐私标签完整性', titleEn: 'Privacy labels', category: 'privacy', severity: 'high',
    keyword: /隐私标签|privacy\s*label/i, localRuleIds: ['AG-PR-03'], officialBasis: '在 AGC 录入实际收集类型、场景与目的' },
  { id: 'AA-PR-04', title: '隐私政策完整性', titleEn: 'Privacy policy completeness', category: 'privacy', severity: 'high',
    keyword: /隐私政策|privacy\s*policy/i, localRuleIds: ['AG-PR-05', 'AG-PR-06', 'AG-PR-07'],
    officialBasis: '明示类型、目的、方式、范围、静默后台处理与主体身份' },
  { id: 'AA-PR-05', title: '定向推送可关闭', titleEn: 'Targeted push opt-out', category: 'privacy', severity: 'high',
    keyword: /定向推送|个性化推荐|push|推送/i, localRuleIds: [],
    officialBasis: '隐私政策明示、显著区分、可关闭且关闭有效' },
  { id: 'AA-PR-06', title: '账号注销', titleEn: 'Account deletion', category: 'privacy', severity: 'medium',
    keyword: /注销|删除账号|account\s*(?:delete|deletion)/i, localRuleIds: [],
    officialBasis: '账号注销入口与闭环' },
  { id: 'AA-PR-07', title: '剪贴板与设备标识最小化', titleEn: 'Clipboard and device identifiers', category: 'privacy', severity: 'medium',
    keyword: /剪贴板|设备标识|clipboard|device\s*id|oaid/i, localRuleIds: [],
    officialBasis: '最小必要访问剪贴板与设备标识' },
  { id: 'AA-PR-08', title: 'SDK 清单与第三方共享', titleEn: 'SDK list and third-party sharing', category: 'privacy', severity: 'medium',
    keyword: /sdk|第三方|third.?party/i, localRuleIds: ['AG-PR-05'],
    officialBasis: '第三方 SDK 清单与共享说明' },
  { id: 'AA-EC-01', title: 'HarmonyOS 系统介绍与选项', titleEn: 'HarmonyOS ecosystem presentation', category: 'ecosystem', severity: 'medium',
    keyword: /鸿蒙|harmonyos|系统介绍|生态/i, localRuleIds: [],
    officialBasis: '应用内容体现 HarmonyOS 操作系统介绍/选项' },
  { id: 'AA-EC-02', title: '华为账号能力', titleEn: 'Huawei account capability', category: 'ecosystem', severity: 'medium',
    keyword: /华为账号|huawei\s*(?:id|account)/i, localRuleIds: ['AG-FL-03'],
    officialBasis: '第三方登录需提供华为账号；元服务使用华为账号体系' },
  { id: 'AA-EC-03', title: '元服务形态与分类', titleEn: 'Atomic service form and category', category: 'ecosystem', severity: 'medium',
    keyword: /元服务|atomic\s*service|卡片/i, localRuleIds: ['AG-INFO-06'],
    officialBasis: '元服务分类、标签与形态一致' },
  { id: 'AA-EC-04', title: 'HDS 组件与设计语言', titleEn: 'HDS components and design language', category: 'ecosystem', severity: 'low',
    keyword: /hds|设计语言|设计规范/i, localRuleIds: [],
    officialBasis: 'HarmonyOS 7 空间美学与 HDS 组件一致性' },
  { id: 'AA-EC-05', title: 'PC/2in1 窗口适配', titleEn: 'PC and 2in1 window adaptation', category: 'ecosystem', severity: 'medium',
    keyword: /pc|2in1|电脑|窗口|window/i, localRuleIds: ['DESIGN-HARDCODED-BREAKPOINT'],
    officialBasis: '窗口响应式、窗口形态切换、键鼠/悬停/右键' },
  { id: 'AA-EC-06', title: '多设备与折叠适配', titleEn: 'Multi-device and foldable adaptation', category: 'ecosystem', severity: 'medium',
    keyword: /折叠|平板|多设备|foldable|tablet/i, localRuleIds: ['MULTIDEVICE-DEVICE-TYPES'],
    officialBasis: '折叠、平板与多设备布局适配' },
  { id: 'AA-EC-07', title: 'AIGC 显式与隐式标识', titleEn: 'AIGC explicit and implicit labeling', category: 'ecosystem', severity: 'high',
    keyword: /aigc|生成合成|ai\s*生成|算法备案|标识/i, localRuleIds: ['AG-FL-06'],
    officialBasis: '生成合成内容显式标识、文件元数据隐式标识及相关材料' },
  { id: 'AA-EC-08', title: '无障碍与读屏', titleEn: 'Accessibility and screen reader', category: 'ecosystem', severity: 'medium',
    keyword: /无障碍|读屏|accessibility|screen\s*reader/i, localRuleIds: ['A11Y-DARK-REVIEW', 'A11Y-RTL-REVIEW'],
    officialBasis: '读屏语义、焦点与播报；静态属性不证明实际播报' }
];

const MAX_REPORT_BYTES = 16 * 1024 * 1024;
const MAX_CHECKS = 200;

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 4000) : undefined;
}

function normalizeStatus(value: unknown): AppAnalyzerImportedCheck['status'] {
  const raw = typeof value === 'string' ? value.toLowerCase() : '';
  if (/^(?:pass|passed|ok|success|compliant|normal|通过|合格)/.test(raw)) return 'pass';
  if (/^(?:fail|failed|error|violation|non-?compliant|不合规|不通过|失败)/.test(raw)) return 'fail';
  if (/^(?:warn|warning|risk|candidate|可疑|警告)/.test(raw)) return 'warn';
  return 'unknown';
}

function normalizeCategory(value: unknown): AppAnalyzerCheckDefinition['category'] {
  const raw = typeof value === 'string' ? value.toLowerCase() : '';
  if (/privacy|隐私|权限|合规/.test(raw)) return 'privacy';
  if (/ecosystem|生态|适配|系统|pc|多设备|aigc/.test(raw)) return 'ecosystem';
  return 'quality';
}

function rawChecks(report: Record<string, unknown>): Record<string, unknown>[] {
  const values = report.checks ?? report.items ?? report.issues ?? report.problems ?? report.results;
  if (!Array.isArray(values)) return [];
  return values.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
    .slice(0, MAX_CHECKS);
}

function matchDefinition(raw: Record<string, unknown>) {
  const title = [text(raw.title), text(raw.name), text(raw.checkName), text(raw.id), text(raw.checkId)]
    .filter(Boolean).join(' ');
  const description = [text(raw.description), text(raw.message), text(raw.detail), text(raw.reason)]
    .filter(Boolean).join(' ');
  return APPANALYZER_CHECK_CATALOG.find(item => item.keyword.test(title) || item.keyword.test(description));
}

function findingFor(check: AppAnalyzerImportedCheck, reportRef: { id: string; source: string }, file: string): Finding | undefined {
  if (check.status !== 'fail' && check.status !== 'warn') return undefined;
  const severity = check.severity;
  return {
    id: stableHash(['appanalyzer', check.checkId, reportRef.source]).slice(0, 24),
    ruleId: `APPANALYZER-${check.checkId}`,
    category: 'compliance', severity, confidence: check.status === 'fail' ? 1 : 0.7,
    file, range: { start: 0, end: 0 },
    message: `官方 AppAnalyzer 报告：${check.title} · ${check.status === 'fail' ? '未通过' : '警告'}${check.message ? `：${check.message}` : ''}`,
    messageEn: `Official AppAnalyzer report: ${check.title} · ${check.status === 'fail' ? 'failed' : 'warning'}`,
    suggestion: check.suggestion ?? '按官方 AppAnalyzer 报告与当前审核要求整改；QualLens 未重新运行该检查。',
    suggestionEn: 'Fix according to the official AppAnalyzer report; QualLens did not rerun this check.',
    applicableVersions: '官方 AppAnalyzer 报告；版本与报告生成时间另行核对',
    evidence: [reportRef.id], fixCapability: 'manual', status: 'open', provenance: 'official',
    compliance: { clause: 'AppAnalyzer', ruleId: `APPANALYZER-${check.checkId}`, checkId: check.checkId,
      detector: 'metadata', blocking: false, sourceUrl: reportRef.source,
      sourceSection: 'AppAnalyzer 上架合规体检', evidenceBoundary: '导入的官方报告事实；未重新运行，也不构成审核通过' }
  };
}

export interface AppAnalyzerImportInput {
  projectRoot: string;
  reportPath: string;
  localFindings?: Finding[];
}

/**
 * 只读取工程内普通 JSON 报告；拒绝符号链接、越界路径与超限文件。
 * 报告格式按版本化字段探测，无法匹配的检查保留 unknown，不猜测通过。
 */
export async function importAppAnalyzerReport(input: AppAnalyzerImportInput): Promise<{ data: AppAnalyzerImport; evidence: Evidence[] }> {
  if (typeof input.reportPath !== 'string' || path.isAbsolute(input.reportPath) ||
    input.reportPath.split(/[\\/]/).includes('..') || input.reportPath.includes('\0'))
    throw Error('APPANALYZER_PATH: 必须是工程内相对路径');
  const root = await fs.realpath(input.projectRoot);
  const target = path.join(root, input.reportPath);
  const entryStat = await fs.lstat(target);
  if (entryStat.isSymbolicLink()) throw Error('APPANALYZER_PATH: 必须是普通文件，不能是符号链接');
  const actual = await fs.realpath(target);
  if (actual !== root && !actual.startsWith(root + path.sep)) throw Error('APPANALYZER_PATH: 实际路径越界');
  const stat = await fs.lstat(actual);
  if (!stat.isFile() || stat.isSymbolicLink()) throw Error('APPANALYZER_PATH: 必须是普通文件');
  if (stat.size > MAX_REPORT_BYTES) throw Error('APPANALYZER_SIZE');
  const content = await fs.readFile(actual, 'utf8');
  let report: Record<string, unknown>;
  try { report = JSON.parse(content); }
  catch { throw Error('APPANALYZER_SCHEMA: 报告不是合法 JSON'); }
  if (!report || typeof report !== 'object' || Array.isArray(report)) throw Error('APPANALYZER_SCHEMA');
  const schema = text(report.schemaVersion) ?? text(report.reportSchema) ?? text(report.schema) ?? 'unknown';
  const generatedAt = text(report.generatedAt) ?? text(report.createdAt) ?? text(report.time);
  const raw = rawChecks(report);
  const reportHash = contentHash(content);
  const reportRef = { id: `appanalyzer:${input.reportPath}:${reportHash.slice(0, 12)}`, source: input.reportPath };
  const local = input.localFindings ?? [];
  const checks: AppAnalyzerImportedCheck[] = [];
  const findings: Finding[] = [];
  const missing: string[] = [];
  let mapped = 0, deduped = 0;
  for (const [index, item] of raw.entries()) {
    const title = text(item.title) ?? text(item.name) ?? text(item.checkName) ?? text(item.id) ?? `检查项 ${index + 1}`;
    const sourceCheckId = text(item.id) ?? text(item.checkId) ?? text(item.code);
    const status = normalizeStatus(item.status ?? item.result ?? item.conclusion ?? item.outcome);
    const category = normalizeCategory(item.category ?? item.dimension ?? item.type);
    const definition = matchDefinition(item);
    const localRuleIds = definition?.localRuleIds ?? [];
    const checkId = definition ? definition.id : `AA-X-${String(index + 1).padStart(2, '0')}`;
    if (definition) mapped += 1;
    const duplicate = localRuleIds.length && local.some(finding => localRuleIds.includes(finding.ruleId));
    if (duplicate) deduped += 1;
    const check: AppAnalyzerImportedCheck = {
      checkId, sourceCheckId, title, category: definition?.category ?? category, status,
      severity: (text(item.severity) as AppAnalyzerImportedCheck['severity']) ??
        definition?.severity ?? 'medium',
      message: text(item.description) ?? text(item.message) ?? text(item.detail) ?? text(item.reason),
      suggestion: text(item.suggestion) ?? text(item.recommendation),
      evidenceRefs: [reportRef.id], localRuleIds, mapped: !!definition, dedupedWith: duplicate ? localRuleIds : []
    };
    checks.push(check);
    const finding = findingFor(check, reportRef, input.reportPath);
    if (finding) findings.push(finding);
    if (!definition && status === 'fail') missing.push(`未映射的官方检查项：${title}；保留原文，未映射到本地规则`);
  }
  if (!raw.length) missing.push('报告未包含可识别的 checks/issues 列表；导入为空');
  const summary = {
    total: checks.length,
    pass: checks.filter(check => check.status === 'pass').length,
    fail: checks.filter(check => check.status === 'fail').length,
    warn: checks.filter(check => check.status === 'warn').length,
    unknown: checks.filter(check => check.status === 'unknown').length,
    mapped, deduped
  };
  const status: AppAnalyzerImport['status'] = !raw.length ? 'unsupported' :
    missing.length ? 'incomplete' : 'completed';
  const data: AppAnalyzerImport = {
    schemaVersion: 'quallens.appanalyzer-import/1.0', status,
    report: { path: input.reportPath, contentHash: reportHash, bytes: stat.size, schema, generatedAt },
    checks, findings, summary, missing,
    evidenceBoundary: 'AppAnalyzer 导入结果只代表报告中的官方检查事实；QualLens 未重新运行，也不代表审核通过。'
  };
  const evidence: Evidence[] = [{ id: reportRef.id, source: input.reportPath, sourceVersion: String(stat.mtimeMs),
    inputHash: stableHash({ path: input.reportPath, contentHash: reportHash }), contentHash: reportHash,
    createdAt: new Date().toISOString(), environment: { origin: 'workspace', kind: 'appanalyzer-report', schema },
    result: `AppAnalyzer 报告已解析：${checks.length} 项检查；未重新运行`, missing: data.missing }];
  return { data, evidence };
}

/** 官方报告维度到上架规则维度的投影；只用于展示分组。 */
export function appAnalyzerDimension(category: AppAnalyzerImportedCheck['category']): AppGalleryDimension {
  if (category === 'privacy') return 'privacy';
  if (category === 'ecosystem') return 'release';
  return 'app-info';
}

export function appAnalyzerApiHint(report: Record<string, unknown>): number | undefined {
  return parseApiLevel(report.apiLevel ?? report.targetApi ?? report.apiVersion);
}

/** 把官方报告结果并入上架审核数据；重复项只更新 provenance，不产生第二份结论。 */
export function mergeAppAnalyzer(data: AppGalleryData, imported: AppAnalyzerImport): void {
  data.officialAnalyzer = imported;
  const existing = new Set(data.findings.map(finding => finding.id));
  for (const finding of imported.findings) if (!existing.has(finding.id)) {
    data.findings.push(finding);
    existing.add(finding.id);
  }
  for (const check of imported.checks) {
    // 去重必须在本地规则跑完后按当前 checks/findings 计算；导入器先读报告时没有本地结果。
    check.dedupedWith = check.localRuleIds.filter(ruleId =>
      data.checks.some(check => check.ruleId === ruleId) || data.findings.some(finding => finding.ruleId === ruleId));
    if (check.dedupedWith.length) {
      const localFindings = data.findings.filter(finding => check.dedupedWith.includes(finding.ruleId));
      for (const local of localFindings) {
        local.provenance = 'both';
        if (check.evidenceRefs[0] && !local.evidence.includes(check.evidenceRefs[0])) local.evidence.push(check.evidenceRefs[0]);
      }
      // 本地规则存在且给出 compliant，官方却 fail/warn：这不是重复结论，而是冲突。
      // 单独生成候选项供人工核对报告版本、工程身份与规则映射，不能用本地通过覆盖官方事实。
      const localCompliant = data.checks.some(local =>
        check.dedupedWith.includes(local.ruleId) && local.outcome === 'compliant');
      const conflictId = `${check.checkId}:conflict`;
      const exists = data.results.nonCompliant.some(item => item.checkId === conflictId);
      if (!localFindings.length && localCompliant && (check.status === 'fail' || check.status === 'warn') && !exists) {
        data.results.nonCompliant.push({
          ruleId: 'APPANALYZER', checkId: conflictId,
          title: `官方体检 · ${check.title}（本地未发现）`,
          dimension: appAnalyzerDimension(check.category), detector: 'metadata', certainty: 'candidate',
          reason: `官方报告为${check.status === 'fail' ? '未通过' : '警告'}，本地规则 ${check.dedupedWith.join('、')} 未发现对应问题；` +
            '请核对报告归属的工程、构建与 API 版本，以及本地规则映射是否仍适用。',
          suggestion: '先确认官方报告与当前工程一致；若一致，按官方报告整改并保留新报告；若不一致，重新导入当前工程的报告。',
          evidenceRefs: check.evidenceRefs, findingIds: [], sourceUrl: imported.report.path,
          evidenceBoundary: imported.evidenceBoundary, verdict: 'candidate', severity: check.severity, confidence: 0.7,
          impact: '官方结论与本地规则不一致；QualLens 不重新运行官方检查，也不把冲突升级为审核通过。',
          verification: '在官方 AppAnalyzer/AGC 重新检查，或提供与当前工程一致的报告后重新导入。',
          sourceClause: 'AppAnalyzer', requiredEvidence: ['与当前工程一致的官方报告或本地复现证据']
        });
      }
      continue;
    }
    const verdict: AppGalleryResultItem['verdict'] = check.status === 'pass' ? 'pass' :
      check.status === 'fail' ? 'fail' : check.status === 'warn' ? 'candidate' : 'material-gap';
    const item: AppGalleryResultItem = {
      ruleId: 'APPANALYZER', checkId: check.checkId, title: `官方体检 · ${check.title}`,
      dimension: appAnalyzerDimension(check.category), detector: 'metadata',
      certainty: check.status === 'pass' || check.status === 'fail' ? 'confirmed' :
        check.status === 'warn' ? 'candidate' : 'unverified',
      reason: check.message ?? `官方 AppAnalyzer 报告状态：${check.status}`,
      suggestion: check.suggestion ?? '按官方 AppAnalyzer 报告整改；QualLens 未重新运行该检查。',
      evidenceRefs: check.evidenceRefs,
      findingIds: imported.findings.filter(finding => finding.ruleId === `APPANALYZER-${check.checkId}`).map(finding => finding.id),
      sourceUrl: imported.report.path,
      evidenceBoundary: imported.evidenceBoundary,
      verdict, severity: check.severity, confidence: check.status === 'fail' ? 1 : check.status === 'warn' ? 0.7 : 0.5,
      impact: '官方报告中的检查结论；实际整改与复审仍需在 AGC 或官方工具完成。',
      verification: '在官方 AppAnalyzer/AGC 重新检查并保留新报告。',
      sourceClause: 'AppAnalyzer', requiredEvidence: check.status === 'unknown' ? ['官方检查明细'] : []
    };
    if (check.status === 'pass') data.results.compliant.push(item);
    else if (check.status === 'unknown') data.results.missing.push(item);
    else data.results.nonCompliant.push(item);
  }
  imported.summary.deduped = imported.checks.filter(check => check.dedupedWith.length).length;
}
