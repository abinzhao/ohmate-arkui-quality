import { redactSecretsValue } from '@quallens/agent-runtime';
import { fixDiffView, terminalText } from './fix-diff.js';
import { CRASH_COMPARE_SCHEMA, CRASH_REVIEW_REPORT_SCHEMA, CRASH_REVIEW_SEND_SCHEMA, type BaselineSummary,
  type CrashComparisonReport, type CrashReviewSendPlan, type Finding } from '@quallens/contracts';
import type { CliResult } from './io.js';
import { findRun } from './report.js';
import type { CrashData, ProjectContext, SKILL_PROVENANCE } from '@quallens/core';

function faultGuidance(lines: string[], data?: Pick<CrashData, 'assurance' | 'location' | 'repairPlan'>) {
  if (!data?.location || !data.repairPlan) return;
  const { observedFrame, triggerSite, sourceReference, callerContext } = data.location;
  const position = (site: NonNullable<CrashData['location']['sourceReference']>) =>
    `${site.file}:${site.line}${site.column ? `:${site.column}` : ''}`;
  lines.push(`结论等级：${data.assurance === 'trigger-located' ? '调用位置有符号证据' :
    data.assurance === 'classified' ? '已识别故障模式' : '故障模式待确认'} · 业务根因待复现`);
  if (observedFrame) lines.push(`报错帧：${observedFrame.raw}`);
  if (sourceReference) lines.push(`故障线程源码参考（仅来自日志）：${position(sourceReference)}`);
  if (callerContext) lines.push(`调用上下文（更早应用帧待还原）：${position(callerContext)}`);
  lines.push(`业务调用线索：${triggerSite ? position(triggerSite) : '待补证'}`);
  const plan = data.repairPlan;
  lines.push(plan.status === 'conditional' ? '修复方案（需核对条件） · 未复验' : '暂不能给出修复方案');
  for (const option of plan.options) lines.push(`  条件：${option.when}`, `  改法：${option.action}`, `  复验：${option.verify}`);
  for (const gap of plan.missing) lines.push(`  待补：${gap}`);
}

const titles: Record<string, string> = {
  status: 'Debug Kit 接入状态',
  doctor: '环境检查', project: '工程上下文', check: '官方静态检查', 'check compat': 'API 兼容性定位', scan: '检查代码', 'fix preview': '修复预览', 'fix apply': '应用修复', 'fix revert': '撤销修复',
  init: '工程接入', ci: 'CI 质量门禁', 'baseline write': '问题基线', baseline: '问题基线', diagnose: '统一诊断', analyze: '分析故障',
  'crash analyze': '崩溃定位', 'crash compare': '崩溃分析对照', 'device capture': '设备抓图', 'design verify': '真机设计校验', 'verify run': '功能验证', 'docs catalog': '组件文档目录', 'docs search': '文档检索', 'docs read': '文档正文', docs: '组件文档',
  'report summary': '报告摘要', 'report trend': '质量趋势', report: '报告',
  build: '构建审批', sync: '依赖同步', logs: '设备日志', version: '版本', help: '帮助', explain: '错误码解释',
  probe: '模型探测', agent: 'Agent 任务', device: '设备', emulator: '模拟器', scaffold: '工程脚手架',
  config: '共享配置', memory: '工程记忆', evolution: '改进候选', runtime: '受管运行时',
  environment: '诊断环境', rules: '故障规则', heavy: '重型分析', deep: '深度分析', govern: '质量治理', appgallery: '上架审核',
  'design preview': '设计审阅', 'design generate': 'UI 设计', 'design brief': 'UI 需求评估', 'design component': 'ArkUI 组件生成',
  preflight: '发布前体检',
  design: '设计审阅', assets: '发布素材', 'skill inspect': 'Skill 审核预检', 'skills list': '技能目录'
};
function titleOf(command: string): string {
  // 子命令未单列时回落到父命令标题，避免终端输出退回原始命令名。
  return titles[command] ?? titles[command.split(' ')[0]] ?? command;
}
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
/** 位置优先：有行列号时输出 file:line:column，编辑器与终端都能直接跳转。 */
function location(finding: Finding): string {
  if (!finding.line) return finding.file;
  return `${finding.file}:${finding.line}${finding.column ? `:${finding.column}` : ''}`;
}
function severityCounts(items: Finding[]): string {
  const count = (value: Finding['severity']) => items.filter(finding => finding.severity === value).length;
  return `严重 ${count('high')} · 警告 ${count('medium')} · 提示 ${count('low')}`;
}
function findings(lines: string[], items: Finding[] | undefined, limit = 20): void {
  if (!items?.length) { lines.push('发现：0 项（只代表已检查范围，不代表没有问题）'); return; }
  lines.push(`发现：${items.length} 项 · ${severityCounts(items)}`);
  items.slice(0, limit).forEach((finding, index) => {
    lines.push(`${index + 1}. [${severity(finding)}] ${finding.message}`);
    lines.push(`   ${location(finding)} · ${finding.ruleId}`);
    if (finding.suggestion) lines.push(`   建议：${finding.suggestion}`);
  });
  if (items.length > limit) lines.push(`… 其余 ${items.length - limit} 项见 --format json`);
}
/** 工具信封是 {toolId, data, missing}；取内层载荷，避免把信封字段当结果。 */
function toolPayload(data: unknown): Record<string, unknown> | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const envelope = data as Record<string, unknown>;
  const payload = typeof envelope.toolId === 'string' ? envelope.data : envelope;
  return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : undefined;
}
function buildAdvice(lines: string[], diagnostic: unknown) {
  if (!diagnostic || typeof diagnostic !== 'object') return;
  const advice = (diagnostic as Record<string, unknown>).guidance as Record<string, unknown> | undefined;
  if (!advice || typeof advice.explanation !== 'string') return;
  lines.push(`离线解释：${terminalText(advice.explanation)}`);
  if (typeof advice.verification === 'string') lines.push(`复验：${terminalText(advice.verification)}`);
  if (typeof advice.appliesTo === 'string') lines.push(`匹配范围：${terminalText(advice.appliesTo)}`);
  if (typeof advice.source === 'string') lines.push(`依据：${terminalText(advice.source)}`);
}
function scanResult(lines: string[], data: unknown): boolean {
  const payload = toolPayload(data);
  const items = payload?.findings;
  if (!Array.isArray(items)) return false;
  findings(lines, items as Finding[]);
  const detail = payload?.data && typeof payload.data === 'object' ? payload.data as Record<string, unknown> : payload;
  const baseline = detail?.baseline as BaselineSummary | undefined;
  if (baseline?.present)
    lines.push(`基线：抑制 ${baseline.suppressed} 条已确认 · 新增 ${baseline.fresh} 条 · 过期 ${baseline.expired} · 失效 ${baseline.stale} · 待重核 ${baseline.needsReview ?? 0}`);
  const excluded = detail?.excluded as { test?: number; configured?: number } | undefined;
  if (excluded && (excluded.test || excluded.configured))
    lines.push(`已排除：测试/夹具 ${excluded.test ?? 0} 条 · 配置 ${excluded.configured ?? 0} 条`);
  const incremental = detail?.incremental as { status?: string; files?: number; hits?: number } | undefined;
  if (incremental?.status && incremental.status !== 'disabled')
    lines.push(`增量：${incremental.status} · 复用 ${incremental.hits ?? 0}/${incremental.files ?? 0} 个文件`);
  return true;
}
function governanceResult(lines: string[], data: unknown): boolean {
  const payload = toolPayload(data);
  const matrix = payload?.matrixPage as { total: number; offset: number; end: number; nextOffset: number | null;
    key: string; basis: string; rows: { page: string; locale: string; theme: string; font: string; input: string }[] } | undefined;
  if (matrix) {
    lines.push(`待验体验矩阵：${matrix.end > matrix.offset ? `${matrix.offset + 1}–${matrix.end}` : '0'} / ${matrix.total} 项`);
    lines.push(matrix.basis);
    for (const row of matrix.rows) lines.push(`  ${row.page} · ${row.locale} · ${row.theme} · ${row.font} · ${row.input} · 待确认`);
    if (matrix.nextOffset !== null) lines.push(`保留原有筛选条件：--offset ${matrix.nextOffset} --page-key ${matrix.key}`);
    return true;
  }
  const page = payload?.findingPage as { total: number; offset: number; end: number; nextOffset: number | null; key: string } | undefined;
  if (!page || !Array.isArray(payload?.findings)) return false;
  const range = page.end > page.offset ? `${page.offset + 1}–${page.end}` : '0';
  lines.push(`本页：${range} / ${page.total} 项`);
  findings(lines, payload.findings as Finding[], 50);
  if (page.nextOffset !== null) lines.push(`保留原有参数，读取下一页：--offset ${page.nextOffset} --page-key ${page.key}`);
  return true;
}
function baselineWriteResult(lines: string[], data: unknown): boolean {
  const payload = toolPayload(data);
  if (!payload || typeof payload.file !== 'string' || typeof payload.entries !== 'number') return false;
  lines.push(`${payload.preview ? '预览基线' : '基线文件'}：${payload.file}`);
  lines.push(`条目：${payload.entries} · 本轮发现：${String(payload.findings ?? 0)} · 扫描状态：${String(payload.scanStatus ?? '未知')}`);
  return true;
}
function ciResult(lines: string[], data: unknown): boolean {
  const payload = toolPayload(data);
  if (!payload || typeof payload.gate !== 'boolean') return false;
  lines.push(`门禁：${payload.gate ? '通过' : '未通过'} · 发现 ${String(payload.findings ?? 0)} 项（严重 ${String(payload.high ?? 0)}）`);
  const baseline = payload.baseline as BaselineSummary | undefined;
  if (baseline?.present)
    lines.push(`基线：抑制 ${baseline.suppressed} 条已确认 · 新增 ${baseline.fresh} 条 · 过期 ${baseline.expired} · 失效 ${baseline.stale} · 待重核 ${baseline.needsReview ?? 0}`);
  if (typeof payload.output === 'string') lines.push(`报告目录：${payload.output}`);
  return true;
}
function reportComparison(lines: string[], data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  const report = data as Record<string, unknown>;
  if (typeof report.available !== 'boolean') return false;
  if (!report.available) {
    lines.push(`无法比较：${String(report.reason)}`);
    return true;
  }
  lines.push(`对比：${String(report.previous)} → ${String(report.runId)}`);
  lines.push(`新增 ${String(report.fresh)} · 仍存在 ${String(report.open)} · 本次未检出 ${String(report.absent)}`);
  lines.push('本次未检出不等于已经复验修复。');
  return true;
}
function checkResult(lines: string[], data: unknown): boolean {
  const items = find(data, 'findings');
  if (!Array.isArray(items)) return false;
  findings(lines, items as Finding[]);
  if (!items.length) lines.push('官方检查未返回诊断；这不等于工程没有风险。');
  return true;
}
function doctor(lines: string[], data: unknown): boolean {
  const tools = find(data, 'tools');
  if (!tools || typeof tools !== 'object') return false;
  lines.push('本机依赖');
  for (const [name, value] of Object.entries(tools as Record<string, unknown>)) {
    const tool = value as Record<string, unknown>;
    lines.push(`  ${name}  ${String(tool.version ?? '未知')}  ${String(tool.realPath ?? '')}`);
  }
  const environment = find(data, 'environment');
  if (environment && typeof environment === 'object') {
    const latest = (environment as Record<string, unknown>).latest as Record<string, unknown> | null | undefined;
    if (latest && typeof latest.version === 'string') lines.push(`推荐稳定版 DevEco CLI：${latest.version}`);
    if ((environment as Record<string, unknown>).updateAvailable === true) lines.push('有可用更新：quallens environment install --apply');
    const error = (environment as Record<string, unknown>).error;
    if (typeof error === 'string' && error) lines.push(`推荐版本检查失败：${error}`);
  }
  const missing = find(data, 'missing');
  if (Array.isArray(missing) && missing.length) lines.push(`缺失：${missing.join('；')}`);
  return true;
}
function skillList(lines: string[], data: unknown): boolean {
  const list = data as (typeof SKILL_PROVENANCE & { skills: { id: string; enabled: boolean }[] }) | null;
  if (!list?.sourceReview?.dispositions || !Array.isArray(list.skills)) return false;
  lines.push(`固定快照：${terminalText(list.sourceRevision)} · 复核日期 ${terminalText(list.sourceReview.reviewedOn)}`);
  const links = Object.entries(list.sourceReview.dispositions);
  lines.push(`失效链接：${links.length} 项`);
  for (const [reference, row] of links) {
    const label = row.status === 'retired' ? '退役' : '替代';
    const conflict = 'conflict' in row && row.conflict === 'path-case' ? ' · 来源路径大小写冲突' : '';
    lines.push(`  [${label}${conflict}] ${terminalText(reference)}`, `    ${terminalText(row.reason)}`);
    if ('replacement' in row) lines.push(`    可查：${terminalText(row.replacement)}`);
  }
  for (const item of list.communityReview.decisions)
    lines.push(`社区对照：${terminalText(item.capability)} · ${terminalText(item.decision)} · ${terminalText(item.target)}`);
  if (list.sourceReview.teamRules.countsAsAutomatic === false) lines.push('团队规则：人工核对，不计入自动检测。');
  lines.push(`技能（${list.skills.length}）：`);
  for (const skill of list.skills) lines.push(`  ${skill.enabled ? '已启用' : '未启用'} · ${terminalText(skill.id)}`);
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
function helpInfo(lines: string[], command: string, data: unknown): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const item = data as Record<string, unknown>;
  if (typeof item.usage !== 'string') return false;
  if (command !== 'help' && item.command !== command) return false;
  lines.push(`用法：${item.usage}`);
  if (typeof item.about === 'string' && item.about) lines.push(item.about);
  if (Array.isArray(item.values) && item.values.length)
    lines.push(`取值选项：${item.values.map(value => `--${String(value)} <值>`).join('、')}`);
  if (Array.isArray(item.flags) && item.flags.length)
    lines.push(`开关：${item.flags.map(value => `--${String(value)}`).join('、')}`);
  if (Array.isArray(item.global) && item.global.length) lines.push(`通用：${item.global.join('、')}`);
  const groups = Array.isArray(item.commandGroups) ? item.commandGroups as { title: string; commands: string[] }[] : undefined;
  if (Array.isArray(item.commands)) {
    lines.push(`命令 ${item.commands.length} 个；quallens <command> --help 或 quallens help <command> 查看单条用法。`);
    if (!groups) lines.push(String(item.commands.join(' ')));
  }
  const about = item.about && typeof item.about === 'object' ? item.about as Record<string, string> : undefined;
  if (Array.isArray(item.common)) {
    lines.push('常用');
    for (const name of item.common as string[]) lines.push(`  ${name}${about?.[name] ? ` · ${about[name]}` : ''}`);
  }
  for (const group of groups ?? []) {
    lines.push(group.title);
    for (const name of group.commands) lines.push(`  ${name}${about?.[name] ? ` · ${about[name]}` : ''}`);
  }
  for (const key of ['approval', 'input', 'runtime', 'formats'])
    if (typeof item[key] === 'string') lines.push(`${key}: ${String(item[key])}`);
  return true;
}
function explainResult(lines: string[], data: unknown): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const item = data as Record<string, unknown>;
  if (typeof item.code !== 'string' || typeof item.title !== 'string') return false;
  lines.push(`错误码：${item.code}${item.family ? ` · 归类 ${String(item.family)}` : ''}`);
  lines.push(`含义：${item.title}`);
  lines.push(`下一步：${String(item.action ?? '')}`);
  if (item.known !== true) lines.push('提示：该码未收录；用 --format json 取得完整错误后再报告。');
  return true;
}
function coverageLabel(status: string): string {
  return status === 'checked' ? '已覆盖' : status === 'partial' ? '部分' : status === 'skipped' ? '跳过' :
    status === 'failed' ? '失败' : '缺失';
}
function crashComparison(lines: string[], value: unknown): boolean {
  const plan = value as CrashReviewSendPlan | null;
  if (plan?.schemaVersion === CRASH_REVIEW_SEND_SCHEMA) {
    lines.push(`外发预览 · 尚未发送：${terminalText(plan.model.origin)} · ${terminalText(plan.model.modelId)}（配置 ${terminalText(plan.model.configId)}）`,
      `样本：${plan.samples} · 数据：${plan.dataCategories.join('、')}`,
      ...plan.payloads.map(item => `  ${terminalText(item.caseId)}：${item.bytes} 字节 · ${item.payloadHash}`),
      `计划哈希：${plan.planHash}`);
    return true;
  }
  const report = value as Partial<CrashComparisonReport> & { output?: string; reportFormat?: string } | null;
  if (!report) return false;
  if (report.output && report.reportId) {
    lines.push(`报告：${terminalText(report.reportId)} · 已导出 ${terminalText(report.output)}`);
    return true;
  }
  if ((report.schemaVersion !== CRASH_COMPARE_SCHEMA && report.schemaVersion !== CRASH_REVIEW_REPORT_SCHEMA) || !report.summary) return false;
  const { samples, accuracy, changes, modelStatuses, timing } = report.summary;
  const elapsed = (time: number | null) => time === null ? '—' : time.toFixed(2);
  const reviewStates = { 'not-requested': '未请求', 'not-configured': '所选模型未配置', 'config-unavailable': '配置不可读',
    'credential-unavailable': '模型未配置 API Key 或当前进程无法读取',
    'no-eligible-input': '无可发送样本', 'approval-required': '待批准', rejected: '已拒绝', stale: '计划已变化',
    cancelled: '已取消', 'budget-exhausted': '已达到时限', approved: '已批准' };
  const reviewStatus = report.schemaVersion === CRASH_REVIEW_REPORT_SCHEMA
    ? report.review?.status ?? (value as { reviewStatus?: keyof typeof reviewStates }).reviewStatus : undefined;
  lines.push(report.reportId ? `报告：${terminalText(report.reportId)} · 样本：${samples}` : `样本：${samples}`,
    ...(reviewStatus ? [`模型复核：${reviewStates[reviewStatus]}`] : []),
    accuracy.samples ? `机制命中：规则 ${accuracy.ruleHits}/${accuracy.samples}${accuracy.modelRate === null
      ? '' : ` · 模型 ${accuracy.modelHits}/${accuracy.samples}`}` : '没有人工标注，不计算命中率。');
  if (reviewStatus !== 'not-requested') lines.push(
    `改对 ${changes.improved} · 改错 ${changes.regressed} · 改判后仍错 ${changes.changedWrong} · 未改判 ${changes.unchanged} · 候选未覆盖 ${changes.notCovered}`,
    `模型：成功 ${modelStatuses.completed} · 超时 ${modelStatuses.timeout} · 不可用 ${modelStatuses.unavailable} · 无效 ${modelStatuses.invalid} · 跳过 ${modelStatuses.skipped} · 取消 ${modelStatuses.cancelled} · 未运行 ${modelStatuses['not-run']}`,
    `模型额外耗时 P50/P95：${elapsed(timing.additional.p50Ms)} / ${elapsed(timing.additional.p95Ms)} ms（n=${timing.additional.samples}）`);
  for (const row of (report.cases ?? []).slice(0, 8)) {
    lines.push(`  ${terminalText(row.caseId)}：${row.rule?.answer?.patternId ?? '—'} → ${row.model.answer?.patternId ?? '—'}（${row.model.status}）`);
  }
  if ((report.cases?.length ?? 0) > 8) lines.push('其余样本使用 --format json 或 --output 查看。');
  return true;
}

/** TTY 人类可读输出；pipe 仍使用稳定 JSON。 */
export function renderText(command: string, result: CliResult, version: string): string {
  const lines: string[] = [`QualLens CLI ${version} · 本地优先`];
  const diff = (result as CliResult & { [fixDiffView]?: string })[fixDiffView];
  if (diff !== undefined) {
    const action = command === 'fix revert' ? '撤销预览' : '修复预览';
    lines.push(`${action} · 尚未写入`);
    const rule = find(result.data, 'ruleId');
    const message = find(result.data, 'message');
    if (typeof rule === 'string') lines.push(`规则：${terminalText(rule)}`);
    if (typeof message === 'string') lines.push(terminalText(message));
    lines.push(...result.missing);
    lines.push(diff || '没有可应用的文本变化。');
    return lines.join('\n') + '\n';
  }
  if (command.startsWith('fix ') && result.data && ['completed', 'incomplete'].includes(result.status)) {
    const file = find(result.data, 'file');
    const backup = find(result.data, 'backup');
    const verification = find(result.data, 'verification') as { status?: string } | undefined;
    const restored = typeof find(result.data, 'restoredHash') === 'string';
    const applied = command === 'fix apply' && typeof find(result.data, 'appliedHash') === 'string';
    lines.push(restored ? '修复已撤销' : applied ? '修复已写入' : '修复复验');
    if (typeof file === 'string') lines.push(`文件：${terminalText(file)}`);
    if (verification) lines.push(verification.status === 'verified' ? '复验：已通过单文件检查' : '复验：未通过或证据不足');
    if (typeof backup === 'string') lines.push(`撤销记录：${terminalText(backup)}`);
    if (applied && typeof file === 'string') lines.push('撤销：运行 quallens fix revert --file <上述文件> --apply');
    lines.push(...result.missing);
    return lines.join('\n') + '\n';
  }
  if (command === 'test run' && result.status !== 'requiresApproval') {
    const labels: Record<string, string> = { completed: '完成', incomplete: '不完整', failed: '失败', cancelled: '已取消' };
    lines.push(`测试执行 · ${labels[result.status] ?? result.status}`);
    const failure = find(result.data, 'error') as { code?: string; message?: string } | undefined;
    if (failure?.code || failure?.message) lines.push(`原因：${failure.code ?? result.code} · ${failure.message ?? ''}`);
    const execution = find(result.data, 'execution') as Record<string, unknown> | undefined;
    if (execution) lines.push(`模块：${String(execution.module)} · ${execution.type === 'instrument' ? '设备测试' : '本地测试'}`);
    const cases = find(result.data, 'cases');
    if (Array.isArray(cases)) {
      const count = (status: string) => cases.filter(item => item.status === status).length;
      lines.push(`用例：${cases.length} · 通过 ${count('passed')} · 失败 ${count('failed')} · 跳过 ${count('skipped')}`);
      for (const item of cases.filter(item => item.status === 'failed').slice(0, 8))
        lines.push(`失败用例：${item.suite ? `${item.suite}#` : ''}${item.name}`);
    }
    const reportPath = find(result.data, 'reportPath');
    if (typeof reportPath === 'string') lines.push(`报告：${reportPath}`);
    const guidance = find(result.data, 'guidance');
    if (Array.isArray(guidance)) for (const item of guidance.slice(0, 4)) {
      if (!item || typeof item !== 'object') continue;
      const title = typeof item.title === 'string' ? item.title : '';
      const detail = typeof item.detail === 'string' ? item.detail : '';
      lines.push(`${item.priority === 'action' ? '建议' : '提示'}：${title}`);
      if (item.priority === 'action' && detail) lines.push(`      ${detail}`);
    }
    for (const gap of result.missing.slice(0, 8)) lines.push(`待处理：${gap}`);
    return lines.join('\n') + '\n';
  }
  const title = titleOf(command);
  const build = (command === 'build' || command === 'sync') && result.status !== 'requiresApproval' ?
    toolPayload(redactSecretsValue(result.data)) : undefined;
  if (build && Array.isArray(build.steps)) {
    const states: Record<string, string> = { completed: '完成', failed: '失败', incomplete: '不完整', cancelled: '已取消' };
    lines.push(`${title} · ${states[result.status] ?? result.status}`);
    const diagnostic = build.firstDiagnostic as { step?: string; code?: string; severity?: string; message?: string;
      location?: { file: string; line: number; column: number }; reportedLocation?: string } | undefined;
    const step = build.steps.at(-1);
    if (step?.status === 'timedOut') lines.push('构建步骤超时');
    if (typeof build.exitCode === 'number') lines.push(`进程退出码：${build.exitCode}`);
    if (diagnostic?.message) {
      const label = [diagnostic.step, diagnostic.severity === 'warning' ? '警告' : '首错', diagnostic.code].filter(Boolean).join(' · ');
      lines.push(`${terminalText(label)}：${terminalText(diagnostic.message)}`);
      const loc = diagnostic.location;
      if (loc) lines.push(`源码：${terminalText(loc.file)}:${loc.line}:${loc.column}`);
      else if (diagnostic.reportedLocation) lines.push(`报告位置（未核验）：${terminalText(diagnostic.reportedLocation)}`);
      buildAdvice(lines, diagnostic);
    } else if (result.status !== 'completed') {
      lines.push('未提取到可定位诊断，请查看构建输出。');
    }
    if (build.diagnosticCoverage === 'partial') lines.push('诊断输出不完整；已保留首错和可用的头尾。');
    const artifacts = (build.artifactReceipt as { artifacts?: { state: string; path: string; bytes: number }[] } | undefined)?.artifacts;
    if (artifacts?.length) {
      lines.push(`工件：本次 ${artifacts.filter(row => row.state === 'current').length} 项，其余为历史或未绑定`);
      for (const row of artifacts.slice(0, 12))
        lines.push(`  - ${row.state === 'current' ? '本次' : '历史或未绑定'} · ${terminalText(row.path)} · ${row.bytes} 字节`);
    }
    for (const gap of result.missing.slice(0, 8)) lines.push(`  - ${terminalText(gap)}`);
    lines.push('各步骤和构建输出：--format json');
    return lines.join('\n') + '\n';
  }
  const view = command === 'report summary' ? toolPayload(redactSecretsValue(result.data)) : undefined;
  if (view?.schemaVersion === 'quallens.scan-rule-view/1' && Array.isArray(view.matches)) {
    lines.push(`规则 ${terminalText(String(view.ruleId))} · 仅查看已有报告 · 原状态 ${terminalText(String(view.originalStatus))}`);
    lines.push(`匹配 ${view.matches.length}/${view.totalFindings} · 原范围 ${view.scopeFiles ?? '未知'} 个文件`);
    if (typeof view.rulesVersion === 'string') lines.push(`规则版本：${terminalText(view.rulesVersion)}`);
    const detail = view.detail as Record<string, unknown> | null;
    for (const [key, title] of [['phase', '求值阶段'], ['example', '命中示例'], ['nearMiss', '不命中示例'], ['boundary', '判定边界']])
      if (typeof detail?.[key] === 'string') lines.push(`${title}：${terminalText(detail[key])}`);
    if (!view.matches.length) lines.push('该报告中没有匹配记录；这不代表规则通过或已覆盖全部工程。');
    for (const finding of (view.matches as Finding[]).slice(0, 20)) {
      lines.push(`[${finding.severity}] ${terminalText(location(finding))} · ${terminalText(finding.message ?? '')}`);
      if (finding.applicableVersions) lines.push(`适用：${terminalText(finding.applicableVersions)}`);
      if (finding.ruleSource) lines.push(`来源：${terminalText([finding.ruleSource.skill, finding.ruleSource.path, finding.ruleSource.section].join(' · '))}`);
      if (finding.suggestion) lines.push(`建议：${terminalText(finding.suggestion)}`);
    }
    for (const gap of result.missing.slice(0, 8)) lines.push(`  - ${terminalText(gap)}`);
    if (view.matches.length > 20) lines.push('其余匹配见 --format json');
    return lines.join('\n') + '\n';
  }
  const importedBuild = command === 'analyze' ? toolPayload(result.data)?.build as Record<string, unknown> | undefined : undefined;
  if (importedBuild?.firstDiagnostic) {
    const diagnostic = importedBuild.firstDiagnostic as Record<string, unknown>;
    lines.push('构建日志已读取 · 历史日志不证明本机进程状态');
    lines.push(`诊断：${terminalText(String(diagnostic.message ?? ''))}`);
    buildAdvice(lines, diagnostic);
    lines.push('完整日志诊断和知识查询结果：--format json');
    return lines.join('\n') + '\n';
  }
  // 门禁失败不是执行失败：先给出阻断项，避免只剩一句 QUALITY_GATE。
  if (command === 'ci' && result.code === 'QUALITY_GATE') {
    const payload = result.data as Record<string, unknown>;
    lines.push(`${title} · 未通过`);
    lines.push(`发现 ${String(payload.findings ?? 0)} 项（严重 ${String(payload.high ?? 0)}）`);
    const failures = payload.failures;
    if (Array.isArray(failures)) for (const item of failures.slice(0, 10)) lines.push(`  阻断：${String(item)}`);
    if (Array.isArray(failures) && failures.length > 10) lines.push(`  … 其余 ${failures.length - 10} 项见 --format json`);
    const baseline = payload.baseline as BaselineSummary | undefined;
    if (baseline?.present)
      lines.push(`基线：抑制 ${baseline.suppressed} 条已确认 · 新增 ${baseline.fresh} 条`);
    if (typeof payload.output === 'string') lines.push(`报告目录：${payload.output}`);
    return lines.join('\n') + '\n';
  }
  // A verification that concluded "failed" is a negative verdict, not a broken
  // command: keep the model's reason, evidence and gaps in text mode too.
  if (command === 'verify run' && result.status !== 'requiresApproval') {
    const data = (result.data && typeof result.data === 'object' ? result.data : {}) as Record<string, unknown>;
    const conclusions: Record<string, string> = { passed: '通过', failed: '未通过',
      unsupported: '工具不支持', 'invalid-plan': '计划不可执行', incomplete: '证据不足' };
    const conclusion = typeof data.conclusion === 'string' ? data.conclusion : 'incomplete';
    lines.push(`功能验证 · ${conclusions[conclusion] ?? conclusion}`);
    if (typeof data.reason === 'string' && data.reason) lines.push(`原因：${data.reason}`);
    if (typeof data.taskId === 'string') lines.push(`校验 ID：${data.taskId}`);
    const device = data.device as { name?: unknown; serial?: unknown; kind?: unknown } | undefined;
    if (device?.name) lines.push(`设备：${String(device.name)}${device.serial ? `（${String(device.serial)}）` : ''}`);
    if (Array.isArray(data.preconditions) && data.preconditions.length)
      lines.push(`环境前置：${data.preconditions.map(String).join('；')}`);
    const screenshots = Array.isArray(data.screenshots) ? data.screenshots : [];
    if (screenshots.length) lines.push(`截图：${screenshots.length} 张`);
    const log = data.log as { file?: unknown; bytes?: unknown } | undefined;
    if (typeof log?.file === 'string') lines.push(`设备日志：${log.file}（${String(log.bytes ?? 0)} 字节）`);
    if (typeof data.artifactsRoot === 'string') lines.push(`证据目录：${data.artifactsRoot}`);
    for (const gap of result.missing.slice(0, 8)) lines.push(`待处理：${gap}`);
    return lines.join('\n') + '\n';
  }
  if (result.status === 'failed' || result.status === 'cancelled') {
    lines.push(`${title} · ${result.status === 'cancelled' ? '已取消' : '失败'}`);
    // 抛出点已经带上错误码时不再重复前缀，避免 error PROJECT_PATH: Error: PROJECT_PATH: …
    const detail = (result.missing[0] ?? '命令失败').replace(/^Error:\s*/, '');
    const prefix = `${result.code}: `;
    lines.push(`error ${detail.startsWith(prefix) ? detail : `${prefix}${detail}`}`);
    for (const hint of result.missing.slice(1)) lines.push(`hint: ${hint}`);
    return lines.join('\n') + '\n';
  }
  if (result.status === 'requiresApproval') {
    lines.push(`${title} · 待批准`);
    const request = find(result.data, 'requestId') ?? find(result.data, 'id');
    if (typeof request === 'string') lines.push(`请求 ID：${request} · 需在 TTY 中批准`);
    for (const text of result.missing) lines.push(`  ${text}`);
    const plan = redactSecretsValue(result.data), planText = JSON.stringify(plan, null, 2);
    lines.push(planText.length > 4000 ? `${planText.slice(0, 4000)}\n… 已截断，使用 --format json 查看完整计划` : planText);
    return lines.join('\n') + '\n';
  }
  lines.push(`${title} · ${result.status === 'completed' ? '完成' : result.status === 'incomplete' ? '不完整' : result.status}`);
  if (result.task) lines.push(`任务：${result.task.slice(0, 8).toUpperCase()}`);
  if (result.coverage) lines.push(`覆盖：${result.coverage.checked}/${result.coverage.total} · 缺失 ${result.coverage.missing}`);
  if (result.summary) lines.push(`结论：${result.summary}`);
  // 报告分支已经渲染缺口；再打印 result.missing 会让同一列表出现两遍。
  let gapsShown = false;
  if (result.report) {
    const run = findRun(result.data);
    const data = run?.data as Record<string, unknown> | undefined;
    const triage = data?.triage as { priorityFindingIds?: { blocking?: string[] } } | undefined;
    if (result.report.kind === 'preflight' && triage) {
      lines.push('任务状态不代表审核结论。');
      const report = data?.report as Record<string, unknown> | undefined;
      for (const section of ['official', 'local']) {
        const entries = report?.[section];
        if (Array.isArray(entries)) lines.push(...entries.map(item => terminalText(String(item))));
      }
      const blocking = new Set(triage.priorityFindingIds?.blocking ?? []);
      const high = result.findings?.filter(item => item.severity === 'high' || blocking.has(item.id)) ?? [];
      if (high.length) { lines.push('高风险与阻断候选'); findings(lines, high, 20); }
      lines.push('完整候选、分层与原始来源可用 JSON 报告核对。');
    } else {
      findings(lines, result.findings);
    }
    const baseline = data?.baseline as BaselineSummary | undefined;
    if (baseline?.present)
      lines.push(`基线：抑制 ${baseline.suppressed} 条已确认 · 新增 ${baseline.fresh} 条 · 过期 ${baseline.expired} · 失效 ${baseline.stale} · 待重核 ${baseline.needsReview ?? 0}`);
    const reading = result.report.reading;
    if (reading) {
      const scope = { 'current-file': '当前文件', project: '工程', changed: '变更文件', unknown: '未知' };
      const coverage = { complete: '完整', partial: '部分', unknown: '未知' };
      const verification = { verified: '已复验', 'not-run': '未复验', partial: '部分', stale: '已过期', unknown: '未知' };
      lines.push(`范围：${scope[reading.scope]} · 检查覆盖：${coverage[reading.coverage]} · 复验：${verification[reading.verification]}`);
    } else lines.push(result.verified ? '复验：已复验' : '复验：未复验 · 完成不等于通过');
    if (result.report.kind === 'appgallery') {
      const summary = data?.summary as Record<string, number> | undefined;
      if (summary) lines.push(summary.triggeredRules === undefined ?
        `阻断：${summary.blockers} · 高风险：${summary.high} · 待人工：${summary.manual} · 缺口：${summary.gaps}` :
        `符合项：${summary.compliant} · 不符合项（含候选）：${summary.nonCompliant} · 缺失项：${summary.missing} · 已触发规则：${summary.triggeredRules}`);
      lines.push('本检查不替代华为审核；静态线索、材料声明与运行行为分别核验。');
    }
    if (result.report.kind === 'diagnosis') {
      const coverage = result.report.coverage;
      if (coverage.length) {
        lines.push('覆盖');
        for (const item of coverage) lines.push(`  ${item.label} · ${coverageLabel(item.status)}`);
      }
      const summary = find(result.data, 'coverage');
      const rows = Array.isArray(summary) ? summary : [];
      faultGuidance(lines, rows.find(item => item?.id === 'crash')?.summary);
    }
    if (result.report.kind === 'crash') {
      faultGuidance(lines, data as CrashData | undefined);
      const candidates = data?.candidates as CrashData['candidates'] | undefined;
      if (candidates?.length) {
        lines.push('可能机制');
        for (const [index, candidate] of candidates.slice(0, 3).entries())
          lines.push(`  ${index + 1}. ${candidate.pattern.name} · 规则证据 ${candidate.evidenceCompleteness.matched}/${candidate.evidenceCompleteness.required}`);
      }
      const reproduction = data?.reproduction as Record<string, string> | undefined;
      if (reproduction) {
        lines.push('八字段');
        for (const key of ['environment', 'build', 'session', 'triggerPath', 'expected', 'actual', 'evidence', 'next'])
          lines.push(`  ${key}: ${reproduction[key] || '待补'}`);
      }
    }
    gapsShown = true;
    const gaps = result.report.gaps.slice(0, 8);
    if (gaps.length) {
      lines.push('缺口');
      for (const gap of gaps) lines.push(`  - ${gap.text}`);
      if (result.report.gaps.length > gaps.length)
        lines.push(`  … 其余 ${result.report.gaps.length - gaps.length} 项见 JSON 报告`);
    }
  } else if (helpInfo(lines, command, result.data)) {
    // 帮助正文已展开。
  } else if (command === 'design component' && toolPayload(result.data)?.previewHash) {
    const payload = toolPayload(result.data)!;
    lines.push(`预览指纹：${String(payload.previewHash)}`, '目标 SDK 编译：待验证');
    if (typeof payload.source === 'string') lines.push(`组件（新文件）：\n${payload.source}`);
    if (typeof payload.example === 'string') lines.push(`示例（新文件）：\n${payload.example}`);
    if (typeof payload.root === 'string') lines.push(`暂存目录：${payload.root}`);
  } else if (command === 'design preview' && toolPayload(result.data)?.taskType === 'design-review') {
    const payload = toolPayload(result.data)!;
    lines.push(`任务 ID：${String(payload.runId)} · ${String(payload.summary)}`);
    const groups = find(payload.audit, 'groups');
    if (Array.isArray(groups)) for (const group of groups.slice(0, 6)) {
      if (typeof group?.basisText === 'string') lines.push(`  ${terminalText(group.title)}：原始发现 ${group.count} 处 · 整改行动 ${group.actionCount} 项`,
        `    ${terminalText(group.basisText)}`);
    }
    const comparison = find(payload.audit, 'comparison');
    if (comparison && typeof comparison === 'object') reportComparison(lines, { ...comparison, runId: payload.runId });
  } else if (command === 'scan' && scanResult(lines, result.data)) {
    gapsShown = true;
    if (result.missing.length) {
      lines.push('缺口');
      for (const text of result.missing.slice(0, 8)) lines.push(`  - ${text}`);
      if (result.missing.length > 8) lines.push(`  … 其余 ${result.missing.length - 8} 项见 --format json`);
    }
  } else if (command.startsWith('govern ') && governanceResult(lines, result.data)) {
    // 当前发现页已展开；检查缺口仍由通用层单独列出。
  } else if (command === 'ci' && ciResult(lines, result.data)) {
    gapsShown = true;
  } else if (command === 'baseline write' && baselineWriteResult(lines, result.data)) {
    gapsShown = true;
  } else if (command === 'report compare' && reportComparison(lines, result.data)) {
    // 对比与缺口已展开。
  } else if (command === 'crash compare' && crashComparison(lines, result.data)) {
    // 输出有界摘要；完整记录可通过 JSON 或导出读取。
  } else if (command === 'explain' && explainResult(lines, result.data)) {
    // 错误码解释已展开。
  } else if (command === 'check' && checkResult(lines, result.data)) {
    // 官方静态检查已按 Finding 渲染。
  } else if (command === 'status') {
    const context = result.data as ProjectContext;
    for (const product of context.products) lines.push(`${product.name} · target API ${product.targetApi ?? '未知'} · compatible API ${product.compatibleApi ?? '未知'}`);
    for (const row of context.debugKitSupport ?? []) lines.push(`${row.range}：${row.zh}`);
  } else if (command === 'doctor' && doctor(lines, result.data)) {
    // 环境检查已有分区。
  } else if (command === 'skills list' && skillList(lines, result.data)) {
    // 显示离线快照中实际记录的链接处置和技能开关。
  } else if (command.startsWith('docs ') && catalog(lines, result.data)) {
    // 目录/检索结果。
  } else {
    const data = redactSecretsValue(result.data);
    if (data !== null && data !== undefined) {
      const text = JSON.stringify(data, null, 2);
      lines.push(text.length > 4000 ? `${text.slice(0, 4000)}\n… 已截断，使用 --format json 查看完整内容` : text);
    }
  }
  if (!gapsShown) for (const text of result.missing.slice(0, 8)) lines.push(`  - ${text}`);
  return lines.join('\n') + '\n';
}
