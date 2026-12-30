import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { redactSecretsValue, renderCrashComparisonMarkdown } from '@quallens/agent-runtime';
import { baselineKey, redactSecrets, sarif, htmlReport, markdownReport, qualityJunit, type QualityGatePolicy } from '@quallens/core';
import { CRASH_COMPARE_SCHEMA, CRASH_REVIEW_REPORT_SCHEMA, stableHash, type CrashComparisonReport, type QualityRun } from '@quallens/contracts';
import { outcome, type CliResult } from './io.js';
import { findDiagnosis, findRun } from './report.js';

const FILE_LIMIT = 16 * 1024 * 1024;
const STDOUT_LIMIT = 8 * 1024 * 1024;

const pending = '待补';
const inline = (value: string) => '`' + value + '`';
const safeId = (value: unknown): value is string =>
  typeof value === 'string' && /^[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,127}$/u.test(value) && redactSecrets(value) === value;
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const version = (value: unknown) => typeof value === 'string' && /^v?\d+(?:[.-][\da-zA-Z]+){0,6}$/.test(value) ? value : pending;
function draftPath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 1024 && !value.startsWith('-') &&
    /^[\p{L}\p{N} ._@/-]+$/u.test(value) && value.split('/').every(s => s && s === s.trim() && s !== '..' && s !== '.') &&
    redactSecrets(value) === value;
}

type ScanFinding = QualityRun['findings'][number];
interface ActionSummary {
  actionCount?: unknown; rawFindingCount?: unknown;
  groups?: { primaryFindingId: string; findingIds: string[] }[];
}
const recordedCount = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : undefined;

function draftFinding(f: ScanFinding): string {
  const file = draftPath(f.file) ? f.file : '路径待补';
  const rule = typeof f.ruleId === 'string' && /^@?[\w.-]+(?:\/[\w.-]+)*$/.test(f.ruleId) &&
    f.ruleId.length <= 128 && redactSecrets(f.ruleId) === f.ruleId ? f.ruleId : '规则待补';
  const position = positive(f.line) && positive(f.column) ? f.line + ':' + f.column :
    '行列待补' + (Number.isSafeInteger(f.range?.start) && f.range.start >= 0 ? '，UTF-16 偏移 ' + f.range.start : '');
  return inline(rule) + ' · ' + inline(file + ':' + position) + ' · 问题指纹 ' + inline(baselineKey(f));
}

/** Only a complete partition can be handed off as a checklist. Keep all raw rows otherwise. */
function actionRows(summary: ActionSummary | undefined, findings: ScanFinding[]): string[] | undefined {
  if (!Array.isArray(summary?.groups) || summary.groups.length !== summary.actionCount || summary.rawFindingCount !== findings.length) return;
  const remaining = new Map(findings.map(f => [f.id, f]));
  if (remaining.size !== findings.length) return;
  const rows: string[] = [];
  for (const group of summary.groups) {
    if (typeof group?.primaryFindingId !== 'string' || !Array.isArray(group.findingIds) || !group.findingIds.includes(group.primaryFindingId)) return;
    const primary = remaining.get(group.primaryFindingId);
    if (!primary) return;
    rows.push('- [ ] ' + draftFinding(primary));
    for (const id of group.findingIds) {
      const f = remaining.get(id);
      if (!f) return;
      remaining.delete(id);
      if (id !== primary.id) rows.push('  - 同一行动的关联发现：' + draftFinding(f));
    }
  }
  return remaining.size === 0 ? rows : undefined;
}

function scanHandoff(run: QualityRun): string {
  const env = run.environment ?? {};
  const data = run.data as { scanScope?: string; moduleScope?: { mode?: string }; batches?: unknown; actionSummary?: ActionSummary;
    official?: { sources: string[] }; officialSources?: Record<string, { sources: string[] }>;
    qualityDimensions?: { id: string; status: string; checkedFiles?: string[] }[]; baseline?: { file: string } } | undefined;
  const mode = data?.scanScope ?? run.spec?.scope.scanScope;
  const files = run.scope ?? [];
  const product = env.product ?? run.spec?.scope.product;
  const runId = safeId(run.runId) ? run.runId : pending;
  const blocked: string[] = [];
  const args = ['quallens scan'];
  if (env.sourceMode === 'arkui-body') blocked.push('原始 build 片段与解析上下文');
  if (data?.scanScope && run.spec?.scope.scanScope && data.scanScope !== run.spec.scope.scanScope)
    blocked.push('报告与任务合同的范围不一致');
  if (mode === 'current-file' && files.length === 1 && draftPath(files[0]) && /\.(ets|ts)$/.test(files[0]))
    args.push("--file '" + files[0] + "'");
  else if (mode !== 'project' || !files.length || data?.moduleScope?.mode === 'project' || files.some(f => !draftPath(f)))
    blocked.push('原扫描范围及工程相对路径');
  if (safeId(product)) args.push("--product '" + product + "'");
  else blocked.push('原产品');
  const sources = data?.officialSources ? Object.values(data.officialSources).flatMap(s => s.sources) : data?.official?.sources ?? [];
  if (sources.includes('lint') && sources.includes('arkts')) args.push('--official');
  else if (sources.includes('lint') || sources.includes('arkts')) blocked.push('原官方检查项');
  if (sources.includes('codescanner')) args.push('--codescanner');
  if (sources.some(s => !['lint', 'arkts', 'codescanner'].includes(s))) blocked.push('原专项参数（如兼容性源和目标版本）');
  if (data?.batches || env.batches) blocked.push('原 --batch 大小');
  if (data?.baseline) {
    if (draftPath(data.baseline.file)) args.push("--baseline-file '" + data.baseline.file + "'");
    else blocked.push('原基线相对路径');
  }
  args.push('--archive');

  const dimensions = data?.qualityDimensions ?? [];
  const checked = dimensions.filter(d => d.checkedFiles?.length && safeId(d.id)).map(d => d.id);
  const gaps = dimensions.filter(d => d.status === 'partial' || d.status === 'missing');
  const gapIds = gaps.map(d => safeId(d.id) ? d.id : pending);
  const summary = data?.actionSummary;
  const actions = recordedCount(summary?.actionCount), raw = recordedCount(summary?.rawFindingCount);
  const grouped = actionRows(summary, run.findings);
  const rows = grouped ?? run.findings.map(f => '- ' + draftFinding(f));
  return [
    '', '## 本地整改草稿', '', '负责人：待分派；状态：未复验。仅摘录本节分派，原始见证留在本地，是否外发由人决定。',
    '', '### 这次查了什么', '',
    '- 原 runId：' + inline(runId) + '；扫描状态：' + (['completed', 'incomplete', 'failed', 'cancelled'].includes(run.status) ? run.status : pending),
    '- Core ' + version(env.coreVersion) + '；规则集 ' + version(env.rulesVersion) + '；目标 API ' +
      (positive(env.targetApi) ? env.targetApi : pending) + '；产品：' + (safeId(product) ? inline(product) : pending),
    '- 记录的范围：' + (mode === 'current-file' ? '当前文件' : mode === 'project' ? '工程' : pending) +
      '；输入 ' + files.length + ' 项（不是已检查数）；范围指纹：' + inline(stableHash([...files].sort())) + '。',
    '- 有已查文件的维度：' + (checked.length ? checked.join('、') : '未记录') + '。',
    '- 剩余行动：' + (actions ?? '未知') + '；原始发现：' + (raw ?? `未知（已列 ${run.findings.length} 条）`) + '。',
    '', '### 未查什么', '',
    '- 不完整维度：' + (gapIds.length ? gapIds.join('、') : '未列出（不代表全覆盖）') +
      '；报告缺口 ' + (run.missing?.length ?? 0) + ' 项、错误 ' + (run.errors?.length ?? 0) + ' 项。',
    '- 本次静态检查不能证明真机表现或人工验收通过。',
    '', '### 下一步', '', '先复现并核对下列位置，逐项修复或记录不适用理由；缺证项先补证。',
    grouped ? '按勾选项分派整改；关联发现保留各自的规则与指纹。' :
      '归并明细未记录或不完整；以下按原始发现列出位置与指纹，不作为独立整改项。',
    ...(rows.length ? rows : ['- 本次未列出发现；先核对范围与缺口。']),
    '', '### 如何验证', '', '在原工程根使用同一源码基线、配置、产品与 SDK，确认编辑器快照已落盘。',
    ...(blocked.length ? ['待补：' + blocked.join('、') + '。确认前不要用默认工程扫描替代。'] :
      ['', '~~~sh', args.join(' '), '~~~']),
    '', '复验回填：原 runId ' + inline(runId) + ' → 新 runId：____；问题指纹：____；退出码：____；范围或缺口变化：____。',
    '对照新旧范围、版本、指纹与位置；未检出不等于修复通过。真机见证、人工签署：待责任人填写，不自动代办。', ''
  ].join('\n');
}

export async function reportPath(root: string, output: string, directory: boolean): Promise<string> {
  const target = path.resolve(root, output);
  const relative = path.relative(root, target);
  const fail = (message: string): never => { throw Error(`${directory ? 'CLI_ARGUMENT' : 'REPORT_OUTPUT'}: ${message}`); };
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    fail('--output 必须位于工程内且不能是工程根目录');
  const segments = relative.split(path.sep);
  let current = root;
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    const info = await fs.lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') fail('无法检查输出路径');
    });
    if (!info) break;
    if (info.isSymbolicLink()) fail('输出路径不能包含符号链接');
    if (index === segments.length - 1 && !directory) fail('输出文件已存在；请选择新文件');
    if (!info.isDirectory()) fail('输出路径的父级必须是目录');
  }
  return target;
}

export async function writeReportFile(target: string, text: string, replace = false): Promise<void> {
  const folder = path.dirname(target);
  await fs.mkdir(folder, { recursive: true });
  const temporary = path.join(folder, `.quallens-report-${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, text, { mode: 0o600, flag: 'wx' });
    if (replace) await fs.rename(temporary, target);
    else await fs.link(temporary, target); // 同目录发布，不覆盖并发创建的目标。
  } finally { await fs.unlink(temporary).catch(() => undefined); }
}

export function reportDocument(source: unknown, format = 'json', policy?: QualityGatePolicy): string {
  const safe = redactSecretsValue(source);
  if (format === 'junit') return qualityJunit(safe as QualityRun, policy) + '\n';
  if (format === 'markdown' || format === 'md') return markdownReport(safe as QualityRun);
  if (format === 'html') return htmlReport(safe as QualityRun);
  return JSON.stringify(format === 'sarif' ? sarif(safe as QualityRun, []) : safe, null, 2) + '\n';
}

export async function exportReport(result: CliResult, output: string, format: string, target?: string,
  ciRun?: QualityRun, gate?: QualityGatePolicy): Promise<{ result: CliResult; document?: string }> {
  if (result.status === 'cancelled') return { result };
  const candidate = result.data as Partial<CrashComparisonReport> | null;
  const comparison = (candidate?.schemaVersion === CRASH_COMPARE_SCHEMA || candidate?.schemaVersion === CRASH_REVIEW_REPORT_SCHEMA) && Array.isArray(candidate.cases)
    ? candidate as CrashComparisonReport : undefined;
  const run = ciRun ?? findRun(result.data);
  const tool = result.data as { data?: unknown } | null;
  const source = comparison ?? run ?? findDiagnosis(result.data) ?? (format === 'json' ? tool?.data : undefined);
  if (source == null) return { result: outcome({ taskStatus: result.status, taskCode: result.code },
    result.status === 'completed' ? 'failed' : result.status, 'REPORT_OUTPUT', [...result.missing, '本次没有可导出的报告']) };
  try {
    const markdown = format === 'markdown' || format === 'md';
    const document = comparison && markdown ? renderCrashComparisonMarkdown(comparison) : reportDocument(source, format, gate) +
      (markdown && !comparison && run?.taskType === 'scan' ? scanHandoff(run) : '');
    if (Buffer.byteLength(document) > (target ? FILE_LIMIT : STDOUT_LIMIT))
      throw Error('报告超过导出大小上限；请缩小输入范围');
    if (!target) return { result, document };
    await writeReportFile(target, document);
    return { result: outcome({ output, reportFormat: format, ...(comparison ? { reportId: comparison.reportId } : { runId: run?.runId ?? null }) },
      result.status, result.code, result.missing) };
  } catch {
    return { result: outcome({ output, taskStatus: result.status, taskCode: result.code }, 'failed', 'REPORT_OUTPUT',
      [...result.missing, '报告写入失败或超过大小上限；检查路径、权限及报告范围']) };
  }
}
