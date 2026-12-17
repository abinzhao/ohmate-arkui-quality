import { type QualityRun, type TextSnapshot } from '@quallens/contracts';

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
/** SARIF 使用原始文本 UTF-16 行列；没有源码时保留 offset，不伪造行号。 */
export function sarif(run: QualityRun, snapshots: TextSnapshot[]) {
  const positions = (file: string, offset: number, line?: number, column?: number) => {
    const source = snapshots.find(s => s.file === file)?.text;
    if (source === undefined) return { charOffset: offset,
      ...(Number.isSafeInteger(line) && line! > 0 ? { startLine: line,
        ...(Number.isSafeInteger(column) && column! > 0 ? { startColumn: column } : {}) } : {}) };
    const prefix = source.slice(0, offset);
    return { charOffset: offset, startLine: prefix.split('\n').length, startColumn: offset - prefix.lastIndexOf('\n') };
  };
  return { version: '2.1.0', $schema: 'https://json.schemastore.org/sarif-2.1.0.json', runs: [{
    tool: { driver: { name: 'QualLens', version: String(run.environment.coreVersion),
      rules: [...new Map(run.findings.map(f => [f.ruleId, { id: f.ruleId, shortDescription: { text: f.message } }])).values()] } },
    columnKind: 'utf16CodeUnits',
    invocations: [{ executionSuccessful: run.status === 'completed',
      toolExecutionNotifications: [...run.errors, ...run.missing].map(text => ({ level: 'error', message: { text } })) }],
    results: run.findings.map(f => ({ ruleId: f.ruleId, level: f.severity === 'high' ? 'error' : 'warning',
      message: { text: `${f.message}\n${f.suggestion}` },
      locations: [{ physicalLocation: { artifactLocation: { uri: f.file.split('/').map(encodeURIComponent).join('/') },
        region: { ...positions(f.file, f.range.start, f.line, f.column), charLength: f.range.end - f.range.start } } }],
      partialFingerprints: { quallensFindingId: f.id }, properties: { evidence: f.evidence, inputHash: run.inputHash,
        ...(f.provenance ? { provenance: f.provenance } : {}),
        ...(f.ruleSource ? { ruleSource: f.ruleSource } : {}),
        ...(f.compliance ? { compliance: f.compliance, confidence: f.confidence } : {}) } })),
    properties: { runId: run.runId, inputHash: run.inputHash, status: run.status, environment: run.environment }
  }] };
}
export interface ReportSummary {
  taskType: string;
  status: string;
  conclusion: string;
  inputHash: string;
  total: number;
  high: number;
  medium: number;
  low: number;
  gaps: string[];
  errors: string[];
  primary?: { file: string; line?: number; column?: number; ruleId: string; message: string; location: string };
}
function locationOf(finding: QualityRun['findings'][number]): string {
  return `${finding.file}${finding.line ? `:${finding.line}${finding.column ? `:${finding.column}` : ''}` : ''}`;
}
/** HTML/Markdown/TTY/JSON 共用同一结论、首要位置与缺口，避免各格式口径漂移。 */
export function reportSummary(run: QualityRun): ReportSummary {
  const findings = run.findings ?? [];
  const high = findings.filter(item => item.severity === 'high').length;
  const medium = findings.filter(item => item.severity === 'medium').length;
  const low = findings.filter(item => item.severity === 'low').length;
  const primaryFinding = findings[0];
  const primary = primaryFinding ? {
    file: primaryFinding.file, ...(primaryFinding.line ? { line: primaryFinding.line } : {}),
    ...(primaryFinding.column ? { column: primaryFinding.column } : {}),
    ruleId: primaryFinding.ruleId, message: primaryFinding.message, location: locationOf(primaryFinding)
  } : undefined;
  const gaps = [...(run.missing ?? []), ...(run.errors ?? [])];
  const total = findings.length;
  let conclusion: string;
  if (run.status === 'completed') {
    conclusion = total
      ? `发现 ${total} 项问题（严重 ${high}）；首要位置 ${primary!.location} · ${primary!.ruleId}`
      : '当前检查范围未发现可定位问题；覆盖与缺口见下';
  } else if (run.status === 'incomplete') {
    conclusion = `结果不完整，${gaps.length ? `存在 ${gaps.length} 项缺口` : '存在未覆盖范围'}；已列出 ${total} 项发现` +
      (primary ? `，首要位置 ${primary.location} · ${primary.ruleId}` : '');
  } else if (run.status === 'cancelled') conclusion = '任务已取消，未生成完整结论';
  else if (run.status === 'failed') conclusion = `任务失败${(run.errors ?? [])[0] ? `：${(run.errors ?? [])[0]}` : ''}`;
  else conclusion = `任务状态：${run.status}`;
  return { taskType: run.taskType, status: run.status, conclusion, inputHash: run.inputHash,
    total, high, medium, low, gaps, errors: run.errors ?? [], ...(primary ? { primary } : {}) };
}
function inlineCode(value: string): string {
  return value.includes('`') ? `\`\` ${value} \`\`` : `\`${value}\``;
}
function markdownInline(value: string): string {
  return String(value).replace(/\r?\n/g, ' ').replace(/([\\`*_{}\[\]<>])/g, '\\$1');
}
function severityLabel(value: string): string {
  return value === 'high' ? '严重' : value === 'medium' ? '警告' : '提示';
}
export function markdownReport(run: QualityRun): string {
  const summary = reportSummary(run);
  const lines: string[] = [
    `# QualLens ${summary.taskType} 报告`, '',
    `状态：${summary.status}`, '',
    `输入：${summary.inputHash}`, '',
    `结论：${summary.conclusion}`, '',
    '## 概览', '',
    `- 发现：${summary.total} 项（严重 ${summary.high} · 警告 ${summary.medium} · 提示 ${summary.low}）`,
    `- 缺口与错误：${summary.gaps.length} 项`,
    ...(summary.primary ? [`- 首要位置：${summary.primary.location} · ${summary.primary.ruleId}`] : []),
    '', '## 发现', ''
  ];
  if (!run.findings.length) lines.push('- 当前范围未发现可定位问题。');
  else run.findings.forEach((finding, index) => {
    lines.push(`### ${index + 1}. [${severityLabel(finding.severity)}] ${markdownInline(finding.message)}`, '',
      `- 位置：${inlineCode(locationOf(finding))}`,
      `- 规则：${finding.ruleId}`,
      `- 建议：${markdownInline(finding.suggestion ?? '')}`, '');
  });
  lines.push('', '## 缺口与错误', '');
  if (summary.gaps.length) lines.push('缺失：', ...run.missing.map(item => `- ${markdownInline(item)}`),
    '', '错误：', ...(run.errors.length ? run.errors.map(item => `- ${markdownInline(item)}`) : ['- 无']));
  else lines.push('缺失：无', '', '错误：无');
  lines.push('', '## 边界', '', '本报告只描述当前输入与已检查范围；完成不等于复验通过，静态线索不替代真机、读屏、实测或人工复核。', '');
  return lines.join('\n');
}
export function htmlReport(run: QualityRun): string {
  const summary = reportSummary(run);
  const rows = run.findings.map((finding, index) => `<tr>
<td>${index + 1}</td><td><span class="badge ${escapeHtml(finding.severity)}">${escapeHtml(severityLabel(finding.severity))}</span></td>
<td><code>${escapeHtml(finding.ruleId)}</code></td>
<td><code class="path">${escapeHtml(locationOf(finding))}</code></td>
<td>${escapeHtml(finding.message)}${finding.suggestion ? `<div class="suggestion">建议：${escapeHtml(finding.suggestion)}</div>` : ''}</td></tr>`).join('');
  const gaps = summary.gaps.length ? `<ul>${summary.gaps.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : '<p>无</p>';
  const css = `*{box-sizing:border-box}html{color-scheme:light dark}body{margin:0;background:#f4f7fb;color:#172033;font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",sans-serif}main{max-width:1120px;margin:0 auto;padding:24px}.card{background:#fff;border:1px solid #d7e0eb;border-radius:12px;padding:18px;margin:0 0 16px;min-width:0}h1{font-size:22px;line-height:1.3;margin:0 0 8px;overflow-wrap:anywhere}h2{font-size:16px;margin:0 0 10px}.meta{color:#4d5c70;margin:4px 0;overflow-wrap:anywhere}.conclusion{font-weight:650;overflow-wrap:anywhere}.metrics{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.metric{border:1px solid #d7e0eb;border-radius:8px;padding:6px 10px}.table-wrap{width:100%;max-width:100%;overflow-x:auto;overflow-y:hidden;-webkit-overflow-scrolling:touch}table{border-collapse:collapse;width:100%;min-width:640px}th,td{padding:8px 10px;border-bottom:1px solid #e2e8f2;text-align:left;vertical-align:top;overflow-wrap:anywhere;word-break:break-word}th{color:#4d5c70;font-weight:600}code,.path{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere;word-break:break-word}.path{word-break:break-all}pre{max-width:100%;overflow-x:auto;white-space:pre;border:1px solid #d7e0eb;border-radius:8px;padding:10px;background:#f6f8fc}.badge{display:inline-block;padding:2px 7px;border-radius:999px;background:#eef2f8}.badge.high{background:#fdecef;color:#a81f30}.badge.medium{background:#fff5df;color:#7a4800}.badge.low{background:#ebf2ff;color:#2559c9}.suggestion{color:#4d5c70;margin-top:4px;overflow-wrap:anywhere}ul{margin:0;padding-left:20px}li{overflow-wrap:anywhere}@media (max-width:420px){main{padding:12px}.card{padding:12px;border-radius:10px}h1{font-size:18px}body{font-size:13px}th,td{padding:6px}table{min-width:560px}.metrics{gap:6px}.metric{padding:4px 8px}}@media (max-width:300px){main{padding:8px}.card{padding:10px;border-radius:8px}body{font-size:12px}h1{font-size:16px}th,td{padding:4px}}`;
  const findingsBlock = run.findings.length
    ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>级别</th><th>规则</th><th>位置</th><th>问题与建议</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : '<p>当前范围未发现可定位问题。</p>';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>QualLens ${escapeHtml(summary.taskType)} 报告</title><style>${css}</style></head><body><main>
<section class="card"><h1>QualLens ${escapeHtml(summary.taskType)} 报告</h1>
<p class="meta">状态：${escapeHtml(summary.status)} · 输入：${escapeHtml(summary.inputHash)}</p>
<p class="conclusion">结论：${escapeHtml(summary.conclusion)}</p>
<div class="metrics"><span class="metric">发现 ${summary.total}</span><span class="metric">严重 ${summary.high}</span><span class="metric">警告 ${summary.medium}</span><span class="metric">提示 ${summary.low}</span><span class="metric">缺口与错误 ${summary.gaps.length}</span></div></section>
<section class="card"><h2>发现（${summary.total}）</h2>${findingsBlock}</section>
<section class="card"><h2>缺口与错误（${summary.gaps.length}）</h2>${gaps}</section>
<section class="card"><h2>边界</h2><p class="meta">本报告只描述当前输入与已检查范围；完成不等于复验通过，静态线索不替代真机、读屏、实测或人工复核。</p></section>
</main></body></html>\n`;
}
