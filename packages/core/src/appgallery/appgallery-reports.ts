import type { QualityRun } from '@quallens/contracts';
import { APPGALLERY_RULES, appGalleryRule } from './appgallery-rules.js';
import type { AppGalleryData, AppGalleryResultItem } from './appgallery-types.js';

const line = (text: string) => text.replace(/[\r\n]/g, ' ').replace(/[\\`*_[\]<>]/g, '\\$&');
export function appGalleryMarkdown(run: QualityRun): string {
  const data = run.data as unknown as AppGalleryData;
  return `# QualLens 上架预检报告\n\n${data.disclaimer}\n\n输入：${run.inputHash}\n\n` +
    '判定依据：当前项目实际代码、配置与已提供材料。符合项仅代表所列校验点匹配；候选和人工项不证明审核通过。\n\n' +
    sections(data) + '\n\n已触发规则覆盖\n\n' +
    data.dimensions.map(d => `- ${d.title}：${d.metrics.total ? d.status : '未触发'}；候选/问题 ${d.metrics.risks} / 已执行 ${d.metrics.checked}/${d.metrics.total}`).join('\n') +
    `\n\n输入读取与复核限制\n\n${run.missing.map(m => `- ${line(m)}`).join('\n') || '无已记录输入缺口'}\n` +
    `\n\nAI 复核：${data.ai.status}\n\n来源\n\n` +
    [...new Map(APPGALLERY_RULES.filter(r => data.checks.some(c => c.ruleId === r.id)).map(r => [r.source.url, r.source])).values()]
      .map(s => `- ${s.url} · ${s.acquiredAt} · ${s.textHash}`).join('\n') + '\n';
}
export function appGalleryChecklist(run: QualityRun): string {
  const data = run.data as unknown as AppGalleryData;
  return `# QualLens 上架审核待复核清单\n\n输入：${run.inputHash}\n\n${data.disclaimer}\n\n` +
    sections(data, true) + '\n';
}
function sections(data: AppGalleryData, checklist = false) {
  if (!data.results) return '## 历史检查记录\n\n旧报告未记录三类判定，不能据“已检查”补造符合结论。\n\n' +
    data.checks.map(check => `- ${check.checkId} ${line(check.label)} · ${check.status}\n  证据：${check.evidenceRefs.map(line).join('、') || '未记录'}\n` +
      `  问题说明：${check.missing.map(line).join('；') || '需用当前项目重新检查'}\n  整改建议：${line(appGalleryRule(check.ruleId).suggestion)}`).join('\n');
  return ([['符合项', data.results?.compliant ?? []], ['不符合项', data.results?.nonCompliant ?? []],
    ['缺失项', data.results?.missing ?? []]] as [string, AppGalleryResultItem[]][]).map(([title, items]) =>
    `## ${title}（${items.length}）\n\n` + (items.map(item =>
      `### ${checklist ? '[ ] ' : ''}${item.checkId} ${line(item.title)}\n\n` +
      `判定：${item.certainty === 'candidate' ? '候选，需人工确认' : item.certainty === 'unverified' ? '待核验' : '本地事实已确认'}\n\n` +
      `问题说明 / 匹配说明：${line(item.reason)}\n\n整改建议：${line(item.suggestion)}\n\n` +
      `证据：${item.evidenceRefs.map(line).join('、') || '无可用证据'}\n\n依据：${item.sourceUrl}\n\n边界：${line(item.evidenceBoundary)}`
    ).join('\n\n') || '当前项目未发现此类已触发项。')).join('\n\n');
}
