import type { QualityRun } from '@quallens/contracts';
import type { AppGalleryData, AppGalleryResultItem } from './appgallery-types.js';

const line = (text: string) => text.replace(/[\r\n]/g, ' ').replace(/[\\`*_[\]<>]/g, '\\$&');
const itemText = (item: AppGalleryResultItem, checklist = false) => [
  `### ${checklist ? '[ ] ' : ''}${item.checkId} ${line(item.title)}`,
  `判定：${verdict(item.verdict)} · 严重度：${item.severity ?? '未声明'} · 置信度：${item.confidence ?? '未声明'}`,
  `问题说明 / 匹配说明：${line(item.reason)}`,
  `影响：${line(item.impact ?? item.evidenceBoundary)}`,
  `整改建议：${line(item.suggestion)}`,
  `验证方式：${line(item.verification ?? '按规则重新检查并复核工程证据')}`,
  `证据：${item.evidenceRefs.map(line).join('、') || '无可定位证据'}`,
  `依据：${line(item.sourceClause ?? '')} ${item.sourceUrl}`,
  `边界：${line(item.evidenceBoundary)}`,
  ...(item.requiredEvidence?.length ? [`还需证据：${item.requiredEvidence.map(line).join('；')}`] : [])
].join('\n\n');
const verdict = (value: AppGalleryResultItem['verdict']) => ({
  fail: '确定不符合', candidate: '候选，需人工确认', manual: '待人工/设备核验', 'material-gap': '材料或证据缺口',
  pass: '所列校验点通过', 'not-applicable': '不适用', unsupported: '当前无法检测'
}[value ?? 'material-gap']);

function scope(data: AppGalleryData) {
  const value = data.scanScope;
  if (!value) return '未记录扫描范围。';
  return `产品：${value.product ?? '未确定'}；模块：${value.modules.join('、') || '无'}；读取 ${value.files} 个文件 / ${value.bytes} 字节；` +
    `构建产物：${value.artifact ?? value.artifactIssue ?? '未提供'}${value.artifactHash ? ' · SHA-256 ' + value.artifactHash : ''}；排除模块：${value.excludedModules.map(item => `${item.path}（${item.reason}）`).join('、') || '无'}。`;
}

export function appGalleryMarkdown(run: QualityRun): string {
  const data = run.data as unknown as AppGalleryData;
  const groups = data.review?.groups;
  const summary = data.summary;
  const official = data.officialAnalyzer;
  const officialStatus = official ? (
    (official.status === 'unsupported' ? '已导入，当前无法识别' : official.status === 'incomplete' ? '已导入，存在证据缺口' : '已导入') +
    ' · ' + line(official.report.path) + ' · SHA-256 ' + official.report.contentHash +
    ' · ' + official.summary.total + ' 项，归并 ' + official.summary.deduped + ' 项；未重新运行。'
  ) : '未导入可读取的官方报告。';
  const sections: [string, AppGalleryResultItem[]][] = groups ? [
    ['需整改（不符合项）', groups.fix], ['待确认', groups.candidate], ['材料缺口（缺失项）', groups.materialGap],
    ['待人工/设备核验', groups.manual], ['已通过（符合项）', groups.pass], ['不适用', groups.notApplicable], ['当前无法检测', groups.unsupported]
  ] : [['不符合项', data.results?.nonCompliant ?? []],
    ['缺失项', data.results?.missing ?? []], ['符合项', data.results?.compliant ?? []]];
  return `# QualLens 上架审核报告\n\n${data.disclaimer}\n\n输入：${run.inputHash}\n\n` +
    `## 执行摘要\n\n任务：${run.status}；检查结论：${data.review?.state ?? '未分组'}；静态阻断 ${summary.blockers ?? 0}，` +
    `确定不符合 ${summary.confirmed ?? 0}，候选 ${summary.candidates ?? 0}，` +
    `材料缺口 ${summary.materialGaps ?? 0}，待人工 ${summary.manual}，已通过 ${summary.passed ?? summary.compliant}。\n\n` +
    `AppAnalyzer：${officialStatus}\n\n` +
    `扫描范围：${scope(data)}\n\n自动检查完成不代表可以提审，人工/设备/商店材料仍需分别确认。\n\n` +
    sections.map(([title, items]) => `## ${title}（${items.length}）\n\n` +
      (items.length ? items.map(item => itemText(item)).join('\n\n') : '当前没有此类已触发项。')).join('\n\n') +
    `\n\n## 覆盖与限制\n\n${run.missing.map(item => `- ${line(item)}`).join('\n') || '- 无已记录输入缺口'}\n\n` +
    (!data.results ? `\n\n## 历史检查记录\n\n${data.checks.map(check => `### ${check.checkId} ${line(check.label)}\n\n判定：${check.status}\n\n问题说明：${line(check.missing.join('；') || check.reason || '需用当前项目重新检查')}\n\n整改建议：${line(check.suggestion ?? '重新检查当前项目')}`).join('\n\n')}` : '') +
    `\n\nAI 复核：${data.ai.status}${data.ai.vision ? `；视觉：${data.ai.vision.status}（完整复核 ${data.ai.vision.reviewed} 张）` : ''}\n\n## 政策覆盖\n\n` +
    (data.policyCoverage ? (data.policyCoverage.guideUpdatedAt
      ? `官方来源已对照 ${data.policyCoverage.verifiedRuleCount}/${data.policyCoverage.totalRules} 条本地规则；仅核验每条所列范围，来源有已核对的更新时间时单独标出。\n\n`
      : `主政策原文及版本未核验；本地定位索引 ${data.policyCoverage.indexVersion}。\n\n`) +
      `政策未覆盖（全章）：${data.policyCoverage.outsideCoverage.join('、')}。\n\n${data.policyCoverage.beforeSubmission}\n\n` +
      `${data.policyCoverage.overview}\n\n${data.policyCoverage.guide}\n\n论坛解释辅证（离线快照）：\n` +
      [...new Map(data.capabilities?.flatMap(c => c.forumSource ? [[c.forumSource.slug, c.forumSource] as const] : [])).values()]
        .map(s => `- ${s.url} · ${s.acquiredAt} · ${s.textHash}`).join('\n') : '历史报告未记录主政策映射；不得从当前目录回填。') + '\n';
}

export function appGalleryChecklist(run: QualityRun): string {
  const data = run.data as unknown as AppGalleryData;
  const groups = data.review?.groups;
  const actionable = groups ? [...groups.fix, ...groups.candidate, ...groups.manual, ...groups.materialGap] :
    [...(data.results?.nonCompliant ?? []), ...(data.results?.missing ?? [])];
  const legacy = !data.results ? `## 历史检查记录\n\n${data.checks.map(check =>
    `- [ ] ${check.checkId} ${line(check.label)} · ${check.status}\n  问题说明：${line(check.missing.join('；') || check.reason || '需用当前项目重新检查')}\n  整改建议：${line(check.suggestion ?? '重新检查当前项目')}`
  ).join('\n')}` : '';
  return `# QualLens 上架审核整改清单\n\n输入：${run.inputHash}\n\n${data.disclaimer}\n\n` +
    `扫描范围：${scope(data)}\n\n分类：不符合项 ${groups?.fix.length ?? data.results?.nonCompliant.length ?? 0} · ` +
    `待确认 ${groups?.candidate.length ?? 0} · 材料缺口（缺失项） ${groups?.materialGap.length ?? data.results?.missing.length ?? 0} · ` +
    `符合项 ${groups?.pass.length ?? data.results?.compliant.length ?? 0}。\n\n` +
    (legacy || (actionable.length ? actionable.map(item => itemText(item, true)).join('\n\n') : '当前没有待处理项。')) + '\n';
}
