import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { stableHash, type Finding } from '@quallens/contracts';
import type { ProcessResult } from '../process/runner.js';
import type { ToolchainResolver, ToolchainSnapshot } from '../discovery/resolver.js';

export type DevecoDiagnosticSource = 'lint' | 'arkts' | 'compat' | 'codescanner';
export interface DevecoDiagnostic {
  file: string;
  line: number;
  column: number;
  severity: 'high' | 'medium' | 'low';
  rule: string;
  message: string;
  suggestion: string;
  source: DevecoDiagnosticSource;
}
export interface DevecoCheckResult {
  result: ProcessResult;
  diagnostics: DevecoDiagnostic[];
}

const ARKTS_LINE = /^(.*?):(\d+):(\d+) - (error|warning): (.*?)(?: \(([^)]+)\))?$/;

function safeRelative(root: string, file: string): string {
  const relative = path.isAbsolute(file) ? path.relative(root, file) : file;
  return relative.replaceAll('\\', '/');
}

function severity(value: string): DevecoDiagnostic['severity'] {
  const normalized = value.toLowerCase();
  return normalized === 'error' || normalized === 'fatal' ? 'high' : normalized === 'warning' || normalized === 'warn' ? 'medium' : 'low';
}

export function offsetAt(text: string, line: number, column: number): number {
  const lines = text.split('\n');
  let offset = 0;
  for (let index = 0; index < Math.max(0, Math.min(line - 1, lines.length)); index += 1)
    offset += lines[index]!.length + 1;
  return Math.max(0, Math.min(text.length, offset + Math.max(0, column - 1)));
}

export function parseLintReport(text: string, root: string): DevecoDiagnostic[] {
  let report: { issues?: Array<Record<string, unknown>> };
  try { report = JSON.parse(text.replace(/^\uFEFF/, '')) as typeof report; } catch { throw Error('DEVECO_LINT_JSON'); }
  if (!Array.isArray(report.issues)) throw Error('DEVECO_LINT_JSON');
  return report.issues.map((issue, index) => {
    const line = Number(issue.line), column = Number(issue.column);
    return {
    file: safeRelative(root, String(issue.file ?? '')),
    line: Number.isInteger(line) && line > 0 ? line : 1,
    column: Number.isInteger(column) && column > 0 ? column : 1,
    severity: severity(String(issue.severity ?? 'warning')),
    rule: `DEVECO-LINT-${String(issue.rule ?? `ISSUE-${index + 1}`).slice(0, 120)}`,
    message: String(issue.message ?? 'DevEco Code Linter issue').slice(0, 2000),
    suggestion: '按 DevEco Code Linter 的诊断修复；先核对规则来源和当前 SDK 约束。',
    source: 'lint' as const
  }; }).filter(item => item.file);
}

export function parseArktsReport(text: string, root: string): DevecoDiagnostic[] {
  const seen = new Set<string>();
  const diagnostics: DevecoDiagnostic[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const match = ARKTS_LINE.exec(raw.replace(/\x1b\[[0-9;]*m/g, '').trim());
    if (!match) continue;
    const [, file, line, column, level, message, rule] = match;
    if (!file || !line || !column) continue;
    const diagnostic: DevecoDiagnostic = {
      file: safeRelative(root, file), line: Number(line), column: Number(column), severity: severity(level!),
      rule: `DEVECO-ARKTS-${(rule ?? 'CHECK').slice(0, 120)}`, message: (message ?? 'ArkTS check issue').slice(0, 2000),
      suggestion: '按 ArkTS 检查器的文件、行号和列号定位；修复后重新运行 check arkts。', source: 'arkts'
    };
    const key = `${diagnostic.file}:${diagnostic.line}:${diagnostic.column}:${diagnostic.rule}:${diagnostic.message}`;
    if (seen.has(key)) continue;
    seen.add(key); diagnostics.push(diagnostic);
  }
  return diagnostics;
}

/** 官方 compat 报告把文档链接包成 Excel 公式；只保留可读标题，避免把 =HYPERLINK 带进报告。 */
export function compatTitle(value: unknown): string {
  const raw = String(value ?? '').trim();
  const formula = /^=HYPERLINK\("(?:[^"]*)",\s*"?(.*?)"?\)$/i.exec(raw);
  const text = (formula?.[1] ?? raw).replace(/""/g, '"');
  return text || 'API compatibility change';
}
/** One upgrade can return thousands of records; the tool result budget must stay bounded. */
export const COMPAT_RECORD_LIMIT = 500;

function compatReport(text: string, root: string): { diagnostics: DevecoDiagnostic[]; recordCount: number } {
  let value: { records?: Array<Record<string, unknown>>; count?: number };
  try { value = JSON.parse(text.replace(/^\uFEFF/, '')) as typeof value; } catch { throw Error('DEVECO_COMPAT_JSON'); }
  if (!Array.isArray(value?.records) || value.records.some(record => !record || typeof record !== 'object' || Array.isArray(record)) ||
    (value.count !== undefined && (!Number.isSafeInteger(value.count) || value.count < value.records.length)))
    throw Error('DEVECO_COMPAT_JSON');
  const diagnostics = value.records.slice(0, COMPAT_RECORD_LIMIT).map((record, index): DevecoDiagnostic => {
    const location = String(record.codeLocation ?? '');
    const match = /^(.*?):(\d+)(?::(\d+))?$/.exec(location);
    const file = safeRelative(root, match?.[1] ?? String(record.apiDefinition ?? `compat-${index + 1}`));
    const title = compatTitle(record.title ?? record.apiDefinition);
    const type = String(record.changeType ?? 'change');
    return {
      file, line: match ? Number(match[2]) : 1, column: match?.[3] ? Number(match[3]) : 1,
      severity: (/删除|移除|废弃|下线|remove|deprecat|break/i.test(type) ? 'high' : 'medium') as DevecoDiagnostic['severity'],
      rule: `DEVECO-COMPAT-${String(record.changeId ?? `CHANGE-${index + 1}`).slice(0, 120)}`,
      message: `${title} (${type})`.slice(0, 2000),
      suggestion: `核对受影响版本 ${String(record.affectedVersions ?? 'unknown')} 与当前源码调用；必要时按目标 SDK 替换或增加兼容分支。`,
      source: 'compat' as const
    };
  }).filter(item => item.file);
  return { diagnostics, recordCount: value.count ?? value.records.length };
}

export function parseCompatReport(text: string, root: string): DevecoDiagnostic[] {
  return compatReport(text, root).diagnostics;
}

async function readText(root: string, file: string): Promise<string> {
  try {
    const relative = safeRelative(root, file);
    if (!relative || relative.startsWith('../') || path.isAbsolute(relative)) return '';
    const target = path.join(root, relative);
    const stat = await fs.lstat(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 512 * 1024) return '';
    if (!(await fs.realpath(target)).startsWith(await fs.realpath(root) + path.sep)) return '';
    return await fs.readFile(target, 'utf8');
  } catch { return ''; }
}

export async function diagnosticsToFindings(root: string, diagnostics: DevecoDiagnostic[], toolchainVersion: string,
  toolLabel = 'DevEco CLI'): Promise<Finding[]> {
  const cache = new Map<string, string>(), findings: Finding[] = [];
  for (const diagnostic of diagnostics) {
    let text = cache.get(diagnostic.file);
    if (text === undefined) { text = await readText(root, diagnostic.file); cache.set(diagnostic.file, text); }
    const start = text ? offsetAt(text, diagnostic.line, diagnostic.column) : 0;
    findings.push({
      id: stableHash([diagnostic.source, diagnostic.rule, diagnostic.file, diagnostic.line, diagnostic.column, diagnostic.message]).slice(0, 24),
      ruleId: diagnostic.rule, category: 'structure', severity: diagnostic.severity, confidence: 1,
      file: diagnostic.file, range: { start, end: text ? Math.min(text.length, start + 1) : 0 },
      message: diagnostic.message, evidence: [], applicableVersions: `${toolLabel} ${toolchainVersion}`,
      suggestion: diagnostic.suggestion, fixCapability: 'manual', status: 'open'
    });
  }
  return findings;
}

export async function devecoLint(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, root: string,
  target: string | undefined, signal: AbortSignal): Promise<DevecoCheckResult> {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-deveco-lint-'));
  try {
    const report = path.join(temporary, 'report.json');
    const result = await resolver.cli(snapshot, ['check', 'lint', target ?? '.', '--format', 'json', '--output-path', report],
      root, signal, { timeoutMs: 120000, outputLimit: 256 * 1024 });
    let text = '';
    try { text = await fs.readFile(report, 'utf8'); } catch { text = result.stdout; }
    if (!text.trim()) return { result, diagnostics: [] };
    return { result, diagnostics: parseLintReport(text, root) };
  } finally { await fs.rm(temporary, { recursive: true, force: true }).catch(() => undefined); }
}

export async function devecoArkts(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, root: string,
  files: string[], signal: AbortSignal): Promise<DevecoCheckResult> {
  const result = await resolver.cli(snapshot, ['check', 'arkts', ...files, '--project', root], root, signal,
    { timeoutMs: 120000, outputLimit: 256 * 1024 });
  return { result, diagnostics: parseArktsReport(`${result.stdout}\n${result.stderr}`, root) };
}

export async function devecoCompat(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, root: string,
  sourceVersion: string, targetVersion: string, signal: AbortSignal): Promise<DevecoCheckResult & {
    recordCount: number | null; report: 'parsed' | 'missing' | 'invalid';
  }> {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-deveco-compat-'));
  try {
    const report = path.join(temporary, 'compat.json');
    const result = await resolver.cli(snapshot, ['check', 'compat', '--source-version', sourceVersion,
      '--target-version', targetVersion, '--format', 'json', '--output-path', report], root, signal,
      { timeoutMs: 120000, outputLimit: 512 * 1024 });
    let text = '';
    try { text = await fs.readFile(report, 'utf8'); } catch {
      const start = result.stdout.indexOf('{'), end = result.stdout.lastIndexOf('}');
      text = start >= 0 && end > start ? result.stdout.slice(start, end + 1) : '';
    }
    if (!text.trim()) return { result, diagnostics: [], recordCount: null, report: 'missing' };
    try { return { result, ...compatReport(text, root), report: 'parsed' }; }
    catch { return { result, diagnostics: [], recordCount: null, report: 'invalid' }; }
  } finally { await fs.rm(temporary, { recursive: true, force: true }).catch(() => undefined); }
}

/** `check compat versions` prints JSON followed by an update notice, so slice the outer object only. */
export function parseCompatVersions(text: string): string[] {
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw Error('DEVECO_COMPAT_VERSIONS_JSON');
  let value: { versions?: unknown };
  try { value = JSON.parse(text.slice(start, end + 1)); } catch { throw Error('DEVECO_COMPAT_VERSIONS_JSON'); }
  if (!Array.isArray(value.versions)) throw Error('DEVECO_COMPAT_VERSIONS_JSON');
  return value.versions.map(item => String(item)).filter(item => item && item.length <= 120).slice(0, 500);
}

export async function devecoCompatVersions(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, root: string,
  signal: AbortSignal): Promise<{ result: ProcessResult; versions: string[] }> {
  const result = await resolver.cli(snapshot, ['check', 'compat', 'versions', '--format', 'json'], root, signal,
    { timeoutMs: 60000, outputLimit: 128 * 1024 });
  if (result.status !== 'completed') return { result, versions: [] };
  try { return { result, versions: parseCompatVersions(result.stdout) }; }
  catch { return { result, versions: [] }; }
}
