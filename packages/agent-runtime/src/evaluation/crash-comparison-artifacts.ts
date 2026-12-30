import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { CRASH_COMPARE_SCHEMA, CRASH_REVIEW_REPORT_SCHEMA, CRASH_REVIEW_SEND_SCHEMA,
  contentHash, stableHash, type CrashComparisonReport, type CrashComparisonTiming } from '@quallens/contracts';
import { CRASH_COMPARE_MAX_CASES, summarizeCrashComparison } from './crash-comparison.js';

const MAX = 8 * 1024 * 1024;
const VALID_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

async function directory(projectRoot: string, create: boolean): Promise<string> {
  let folder = await fs.realpath(projectRoot);
  for (const name of ['.quallens', 'crash-comparisons']) {
    folder = path.join(folder, name);
    if (create) await fs.mkdir(folder, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    const stat = await fs.lstat(folder);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('CRASH_COMPARE_REPORT_PATH: 报告目录不可用');
  }
  return folder;
}

export function crashComparisonSummary(report: CrashComparisonReport) {
  return { schemaVersion: report.schemaVersion, reportId: report.reportId, status: report.status, summary: report.summary,
    ...(report.schemaVersion === CRASH_REVIEW_REPORT_SCHEMA ? { reviewStatus: report.review.status } : {}) };
}

function knownSchema(report: CrashComparisonReport): boolean {
  if (report.schemaVersion === CRASH_COMPARE_SCHEMA) return true;
  if (report.schemaVersion !== CRASH_REVIEW_REPORT_SCHEMA || !report.review) return false;
  if (!report.review.plan) return report.review.plan === null;
  const { planHash, ...scope } = report.review.plan;
  return scope.schemaVersion === CRASH_REVIEW_SEND_SCHEMA && scope.projectId === report.projectId &&
    scope.model.configHash === report.model?.configHash && stableHash(scope) === planHash;
}

export async function saveCrashComparisonReport(projectRoot: string, report: CrashComparisonReport): Promise<void> {
  if (!knownSchema(report) || !VALID_ID.test(report.reportId) ||
    report.projectId !== contentHash(await fs.realpath(projectRoot))) throw Error('CRASH_COMPARE_REPORT: 报告身份无效');
  const encoded = JSON.stringify({ contentHash: contentHash(JSON.stringify(report)), report }) + '\n';
  if (Buffer.byteLength(encoded) > MAX) throw Error('CRASH_COMPARE_REPORT: 报告超过大小上限');
  const folder = await directory(projectRoot, true);
  const temporary = path.join(folder, `.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, encoded, { mode: 0o600, flag: 'wx' });
    if (await directory(projectRoot, false) !== folder) throw Error('CRASH_COMPARE_REPORT_PATH: 报告目录变化');
    await fs.link(temporary, path.join(folder, `${report.reportId}.json`));
  } finally { await fs.unlink(temporary).catch(() => undefined); }
}

export async function readCrashComparisonSummary(projectRoot: string, id: string) {
  if (!VALID_ID.test(id)) throw Error('CRASH_COMPARE_REPORT: 无效的报告 ID');
  let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
  try {
    const folder = await directory(projectRoot, false), source = path.join(folder, `${id}.json`);
    handle = await fs.open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX) throw Error('size');
    const bytes = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const { bytesRead } = await handle.read(bytes, used, bytes.length - used, used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (used !== stat.size || await directory(projectRoot, false) !== folder) throw Error('changed');
    const { contentHash: digest, report } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used))) as
      { contentHash: string; report: CrashComparisonReport };
    if (!knownSchema(report) || report.reportId !== id ||
      !['completed', 'incomplete', 'cancelled'].includes(report.status) ||
      report.projectId !== contentHash(await fs.realpath(projectRoot)) || digest !== contentHash(JSON.stringify(report)) ||
      !Array.isArray(report.cases) || !report.cases.length || report.cases.length > CRASH_COMPARE_MAX_CASES ||
      report.cases.some(row => !['ready', 'invalid', 'duplicate', 'not-run'].includes(row.inputStatus) ||
        !['completed', 'timeout', 'unavailable', 'invalid', 'skipped', 'cancelled', 'not-run'].includes(row.model.status)))
      throw Error('identity');
    const summary = summarizeCrashComparison(report.cases,
      report.schemaVersion === CRASH_COMPARE_SCHEMA || report.review.status !== 'not-requested',
      report.summary.coverage !== undefined ? false : report.summary.netGain === undefined ? true : 'historical-net');
    if (stableHash(summary) !== stableHash(report.summary)) throw Error('summary');
    return { ...crashComparisonSummary(report), summary };
  } catch { throw Error('CRASH_COMPARE_REPORT: 当前工程没有可校验的对照报告'); }
  finally { await handle?.close(); }
}

function cell(value: string | number | null | undefined): string {
  return value == null ? '—' : String(value).replace(/[\x00-\x1f\x7f]/g, ' ')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replace(/[\\|`*_!\[\]()]/g, '\\$&');
}
const two = (value: number | null) => value === null ? '—' : value.toFixed(2);
const quantiles = (value: CrashComparisonTiming) => `${two(value.p50Ms)} / ${two(value.p95Ms)} ms（n=${value.samples}）`;
const basis = { 'matched-map': '符号还原', 'project-path': '工程调用线索',
  'source-reference': '日志源码参考', 'observed-frame': '日志栈帧' };

export function renderCrashComparisonMarkdown(report: CrashComparisonReport): string {
  const { accuracy, changes, timing, modelStatuses, coverage } = report.summary;
  const labeled = report.cases.filter(row => row.truth && row.inputStatus !== 'duplicate');
  const withEvidence = (side: 'rule' | 'model') => labeled.filter(row => {
    const ids = row[side]?.answer?.evidenceIds;
    return ids?.length && ids.every(id => row.evidence.some(e => e.id === id));
  }).length;
  const abstained = report.cases.filter(row => row.model.reason === 'abstained').length;
  const reviewStates = { 'not-requested': '未请求模型复核', 'not-configured': '所选模型未配置',
    'config-unavailable': '本机模型设置不可读', 'credential-unavailable': '模型未配置 API Key 或当前进程无法读取',
    'no-eligible-input': '没有可发送的样本', 'approval-required': '待批准',
    rejected: '未批准发送', stale: '确认计划或输入已变化', cancelled: '已取消',
    'budget-exhausted': '批次已达到时间上限', approved: '已批准复核' };
  const lines = [report.schemaVersion === CRASH_COMPARE_SCHEMA ? '# 崩溃规则 / 本机模型对照' : '# 崩溃规则 / 大模型复核', '',
    `报告：${cell(report.reportId)} · 状态：${cell(report.status)} · 样本：${report.cases.length}`,
    ...(report.model ? [`模型：${cell(report.model.modelId)}（实际版本：${cell(report.model.actualVersion ?? '未知')}；提供方：${cell(report.model.provider ?? '未记录')}；上下文窗：${cell(report.model.contextTokens ?? '未知')}）`] : []),
    ...(report.schemaVersion === CRASH_REVIEW_REPORT_SCHEMA ? [`外发状态：${reviewStates[report.review.status]}`] : []),
    `Core：${cell(report.coreVersion)} · 规则：${cell(report.rulesHash)} · 知识：${cell(report.knowledgeHash)}`, '',
    accuracy.samples ? `人工标注机制命中：规则 ${accuracy.ruleHits}/${accuracy.samples}，${accuracy.modelRate === null
      ? '模型未评测' : `模型 ${accuracy.modelHits}/${accuracy.samples}`}`
      : '没有人工标注，仅比较两组结果。',
    ...(coverage ? [`全部样本 ${report.summary.samples}：实际发送 ${coverage.all.sent}；同身份配对 ${coverage.all.paired}；有效作答 ${coverage.all.answered}。`,
      `冻结标注 ${accuracy.samples}：实际发送 ${coverage.labeled.sent}；同身份配对 ${coverage.labeled.paired}；有效作答 ${coverage.labeled.answered}；配对中发送候选未覆盖真值 ${coverage.sentCandidateMisses}。`] : []),
    ...(labeled.length ? [`可核对引用：规则 ${withEvidence('rule')}/${labeled.length}，模型 ${accuracy.modelRate === null ? '未评测' : (coverage?.labeled.answered ?? withEvidence('model')) + '/' + labeled.length}。引用存在不代表业务根因正确。`] : []),
    `改对 ${changes.improved} · 改错 ${changes.regressed} · 改判后仍错 ${changes.changedWrong} · 未改判 ${changes.unchanged} · 规则候选未覆盖 ${changes.notCovered} · 未参与改判比较 ${changes.unscored}`,
    ...(report.summary.netGain == null ? [] : [`净增命中：${report.summary.netGain}（${coverage ? '仅比较实际发送、输入身份一致的标注样本；已发失败或弃权不计模型命中' : '历史口径：模型首选命中减规则首选命中'}）`]),
    `模型复核：成功 ${modelStatuses.completed - abstained}${abstained ? ` · 弃权 ${abstained}` : ''} · 超时 ${modelStatuses.timeout} · 不可用 ${modelStatuses.unavailable} · 无效 ${modelStatuses.invalid} · 跳过 ${modelStatuses.skipped} · 取消 ${modelStatuses.cancelled} · 未运行 ${modelStatuses['not-run']}`,
    `P50/P95：规则 ${quantiles(timing.rule)}；增强组（含共享规则阶段）${quantiles(timing.enhanced)}；模型额外耗时 ${quantiles(timing.additional)}`, '',
    '| 样本 | 规则首选 | 模型首选 | 模型状态 | 位置与依据 | 标注机制 | 人工修复位置 | 规则 / 模型额外耗时（ms） |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const row of report.cases) {
    const site = row.rule?.location, repair = row.truth?.repairLocation;
    const reference = site ? `${basis[site.basis]}${site.file ? ` · ${cell(`${site.file}:${site.line ?? '?'}`)}` : ''}` : '—';
    lines.push(`| ${cell(row.caseId)} | ${cell(row.rule?.answer?.patternId)} | ${cell(row.model.answer?.patternId)} | ${cell(row.model.status)}${row.model.reason ? `（${cell(row.model.reason)}）` : ''} | ${reference} | ${cell(row.truth?.expectedPattern)} | ${repair ? cell(`${repair.file}:${repair.line}`) : '—'} | ${two(row.rule?.elapsedMs ?? null)} / ${two(row.model.elapsedMs)} |`);
  }
  lines.push('', '命中率只评价首选故障机制；规则兜底不计为模型命中。修复位置与复测依据由人工标注，不能替代独立验收。');
  for (const row of report.cases) if (row.evidence.length || row.truth?.verification || row.model.verification) {
    lines.push('', `## ${cell(row.caseId)}：证据`);
    const payload = report.schemaVersion === CRASH_REVIEW_REPORT_SCHEMA
      ? report.review.plan?.payloads.find(item => item.caseId === row.caseId) : undefined;
    if (payload?.evidenceIds) {
      const attempted = row.model.attempts > 0;
      lines.push(`- ${attempted ? '请求所用' : '待发范围（未请求）'}的脱敏证据编号：${cell(payload.evidenceIds.join('、'))}`);
    }
    if (row.model.sentCandidateIds?.length) lines.push(`- 实际发送的候选：${cell(row.model.sentCandidateIds.join('、'))}`);
    if (row.model.answer) lines.push(`- ${coverage ? '模型通过校验的引用' : '旧报告记录的引用'}：${cell(row.model.answer.evidenceIds.join('、'))}`);
    const delta = row.evidenceDelta;
    if (delta && delta.status !== 'incomparable') {
      lines.push(`- 同一输入的引用差异：沿用 ${cell(delta.retained.join('、') || '无')}；模型新增引用 ${cell(delta.added.join('、') || '无')}；仅离线引用 ${cell(delta.ruleOnly.join('、') || '无')}`);
    }
    for (const item of row.evidence) lines.push(`- ${cell(item.id)}：${cell(item.text)}`);
    if (row.truth?.verification) lines.push(`- 人工复测依据：${cell(row.truth.verification)}`);
    const measured = row.model.measurement;
    if (measured) lines.push(`- 首个响应正文字节：${two(measured.firstResponseMs)} ms；计费用量（输入 / 输出 token）：${cell(measured.inputTokens)} / ${cell(measured.outputTokens)}；金额以供应商账单为准。`);
    if (row.model.verification) {
      lines.push(`- 机制说明：${cell(row.model.verification.mechanismExplanation)}`);
      for (const item of row.model.verification.missingEvidence) lines.push(`- 判断限制：${cell(item)}`);
      for (const item of row.model.verification.steps) lines.push(`- 本地验证建议：${cell(item)}`);
    }
  }
  return lines.join('\n') + '\n';
}
