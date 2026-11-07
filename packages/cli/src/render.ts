import { redactValue } from '@ohmate/agent-runtime';
import type { Finding } from '@ohmate/contracts';
import type { CliResult } from './io.js';
import { findRun } from './report.js';

const titles: Record<string, string> = {
  doctor: '环境检查', scan: '检查代码', ci: 'CI 质量门禁', diagnose: '统一诊断', analyze: '分析故障',
  'docs catalog': '组件文档目录', 'docs search': '文档检索', 'docs read': '文档正文',
  'report summary': '报告摘要', 'report trend': '质量趋势',
  build: '构建审批', sync: '依赖同步', logs: '设备日志', version: '版本', help: '帮助'
};
function find(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object') return undefined;
  if (Array.isArray(value)) {
    for (const item of value) { const found = find(item, key); if (found !== undefined) return found; }
    return undefined;
  }
  const item = value as Record<string, unknown>;
  if (Object.hasOwn(item, key)) return item[key];
  for (const child of Object.values(item)) {
    const found = find(child, key);
    if (found !== undefined) return found;
  }
  return undefined;
}
function severity(finding: Finding): string {
  return finding.severity === 'high' ? '严重' : finding.severity === 'medium' ? '警告' : '提示';
}
function findings(lines: string[], items: Finding[] | undefined): void {
  if (!items?.length) { lines.push('发现：0 项'); return; }
  lines.push(`发现：${items.length} 项`);
  items.slice(0, 12).forEach((finding, index) => {
    lines.push(`${index + 1}. [${severity(finding)}] ${finding.message}`);
    lines.push(`   ${finding.file} · ${finding.ruleId}${finding.suggestion ? ` · 建议：${finding.suggestion}` : ''}`);
  });
  if (items.length > 12) lines.push(`… 其余 ${items.length - 12} 项见 JSON 报告`);
}
function doctor(lines: string[], data: unknown): boolean {
  const tools = find(data, 'tools');
  if (!tools || typeof tools !== 'object') return false;
  lines.push('本机依赖');
  for (const [name, value] of Object.entries(tools as Record<string, unknown>)) {
    const tool = value as Record<string, unknown>;
    lines.push(`  ${name}  ${String(tool.version ?? '未知')}  ${String(tool.realPath ?? '')}`);
  }
  const missing = find(data, 'missing');
  if (Array.isArray(missing) && missing.length) lines.push(`缺失：${missing.join('；')}`);
  return true;
}
function catalog(lines: string[], data: unknown): boolean {
  const items = find(data, 'items');
  if (!Array.isArray(items) || !items.length) return false;
  lines.push('名称 · 来源 · 范围');
  for (const item of items.slice(0, 20)) {
    const value = item as Record<string, unknown>;
    lines.push(`  ${String(value.name ?? value.id ?? '')} · ${String(value.source ?? value.kind ?? '')} · ${String(value.version ?? '')}`);
  }
  if (items.length > 20) lines.push(`… 其余 ${items.length - 20} 项见 JSON`);
  return true;
}
function coverageLabel(status: string): string {
  return status === 'checked' ? '已覆盖' : status === 'partial' ? '部分' : status === 'skipped' ? '跳过' :
    status === 'failed' ? '失败' : '缺失';
}
/** TTY 人类可读输出；pipe 仍使用稳定 JSON。 */
export function renderText(command: string, result: CliResult, version: string): string {
  const lines: string[] = [`OHMate CLI ${version} · 本地优先`];
  const title = titles[command] ?? command;
  if (result.status === 'failed' || result.status === 'cancelled') {
    lines.push(`${title} · ${result.status === 'cancelled' ? '已取消' : '失败'}`);
    lines.push(`error ${result.code}: ${result.missing[0] ?? '命令失败'}`);
    for (const hint of result.missing.slice(1)) lines.push(`hint: ${hint}`);
    return lines.join('\n') + '\n';
  }
  if (result.status === 'requiresApproval') {
    lines.push(`${title} · 待批准`);
    const request = find(result.data, 'requestId') ?? find(result.data, 'id');
    if (typeof request === 'string') lines.push(`请求 ID：${request} · 需在 TTY 中批准`);
    for (const text of result.missing) lines.push(`  ${text}`);
    const plan = redactValue(result.data);
    lines.push(JSON.stringify(plan, null, 2).slice(0, 4000));
    return lines.join('\n') + '\n';
  }
  lines.push(`${title} · ${result.status === 'completed' ? '完成' : result.status === 'incomplete' ? '不完整' : result.status}`);
  if (result.task) lines.push(`任务：${result.task.slice(0, 8).toUpperCase()}`);
  if (result.coverage) lines.push(`覆盖：${result.coverage.checked}/${result.coverage.total} · 缺失 ${result.coverage.missing}`);
  if (result.summary) lines.push(`结论：${result.summary}`);
  if (result.report) {
    findings(lines, result.findings);
    lines.push(result.verified ? '复验：已复验' : '复验：未复验 · 完成不等于通过');
    const run = findRun(result.data);
    const data = run?.data as Record<string, unknown> | undefined;
    if (result.report.kind === 'diagnosis') {
      const coverage = result.report.coverage;
      if (coverage.length) {
        lines.push('覆盖');
        for (const item of coverage) lines.push(`  ${item.label} · ${coverageLabel(item.status)}`);
      }
    }
    if (result.report.kind === 'crash') {
      const candidates = data?.candidates as { pattern?: { name?: string }; confidence?: number }[] | undefined;
      if (candidates?.length) {
        lines.push('机制候选');
        for (const [index, candidate] of candidates.slice(0, 3).entries())
          lines.push(`  ${index + 1}. ${candidate.pattern?.name ?? '未命名'} · ${Math.round((candidate.confidence ?? 0) * 100)}%`);
      }
      const reproduction = data?.reproduction as Record<string, string> | undefined;
      if (reproduction) {
        lines.push('八字段');
        for (const key of ['environment', 'build', 'session', 'triggerPath', 'expected', 'actual', 'evidence', 'next'])
          lines.push(`  ${key}: ${reproduction[key] || '待补'}`);
      }
    }
    const gaps = result.report.gaps.slice(0, 8);
    if (gaps.length) {
      lines.push('缺口');
      for (const gap of gaps) lines.push(`  - ${gap.text}`);
    }
  } else if (command === 'doctor' && doctor(lines, result.data)) {
    // 环境检查已有分区。
  } else if (command.startsWith('docs ') && catalog(lines, result.data)) {
    // 目录/检索结果。
  } else {
    const data = redactValue(result.data);
    if (data !== null && data !== undefined) lines.push(JSON.stringify(data, null, 2).slice(0, 4000));
  }
  for (const text of result.missing.slice(0, 8)) lines.push(`  - ${text}`);
  return lines.join('\n') + '\n';
}
