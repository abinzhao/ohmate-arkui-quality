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
export function markdownReport(run: QualityRun): string {
  return `# QualLens ${run.taskType}\n\n状态：${run.status}\n\n输入：${run.inputHash}\n\n` +
    run.findings.map(f => `- ${f.ruleId} · ${f.file}:${f.range.start} · ${f.message}\n  ${f.suggestion}`).join('\n') +
    `\n\n缺失：\n${run.missing.join('\n') || '无'}\n\n错误：\n${run.errors.join('\n') || '无'}\n`;
}
