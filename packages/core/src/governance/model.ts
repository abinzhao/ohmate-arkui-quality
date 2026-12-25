import JSON5 from 'json5';
import { LineIndex, stableHash, type BuildArtifactSnapshot, type Finding, type TextSnapshot } from '@quallens/contracts';
import { discoverParser, type ArkParser, type AstNode } from '../parser.js';
import { validateSnapshots } from '../quality-inputs.js';
import type { AnalysisSection } from '../deep/index.js';
import { qualityRuleSource } from '../quality-rule-sources.js';
import { qualityRuleSeverity } from '../quality-rule-severity.js';

export const governanceOperations = ['impact', 'tests', 'privacy', 'size', 'dependencies', 'accessibility', 'lifecycle', 'power', 'release-config', 'multidevice', 'pc', 'app-config', 'migration', 'architecture', 'web-security', 'napi'] as const;
export type GovernanceOperation = typeof governanceOperations[number];
export const governanceTitles: Record<GovernanceOperation, string> = {
  impact: '变更影响与测试关联', tests: '测试质量', privacy: '隐私与权限', size: '构建与包体',
  dependencies: '依赖与 API', accessibility: '无障碍与本地化', lifecycle: '资源生命周期', power: '功耗与后台',
  'release-config': '发布混淆配置', multidevice: '多设备适配', pc: 'PC/2in1 质量画像', 'app-config': '应用配置', migration: '状态管理迁移', architecture: '架构分层', 'web-security': 'Web 安全',
  napi: 'NAPI 加载副作用'
};
export interface GovernanceAnalysisInput {
  operation: GovernanceOperation; files: TextSnapshot[]; changedFiles?: string[]; requiredLocales?: string[];
  matrixDevice?: string; matrixSource?: string; matrixOffset?: number; matrixLimit?: number;
  report?: unknown; baseline?: unknown; archive?: Buffer; baselineArchive?: Buffer;
  archivePath?: string; baselineArchivePath?: string; artifactIndex?: BuildArtifactSnapshot;
  artifactProduct?: string;
  permissionDefinitions?: unknown; targetApi?: number; compatibleApi?: number; projectRoot?: string; signal?: AbortSignal;
}
export interface GovernanceResult {
  status: 'completed' | 'incomplete'; summary: string; findings: Finding[]; missing: string[];
  notes: string[]; sections: AnalysisSection[]; details: Record<string, unknown>; parserVersion?: string;
}
export function record(value: unknown, label = 'REPORT'): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(`GOVERNANCE_${label}`);
  return value as Record<string, unknown>;
}
export function list(value: unknown, label = 'REPORT', limit = 20000): unknown[] {
  if (!Array.isArray(value) || value.length > limit) throw Error(`GOVERNANCE_${label}`);
  return value;
}
export function string(value: unknown, label = 'REPORT'): string {
  if (typeof value !== 'string' || !value || value.length > 4096) throw Error(`GOVERNANCE_${label}`);
  return value;
}
export function count(value: unknown, label = 'REPORT'): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw Error(`GOVERNANCE_${label}`);
  return value;
}
export class GovernanceAnalysis {
  readonly result: GovernanceResult = { status: 'completed', summary: '', findings: [], missing: [], notes: [], sections: [], details: {} };
  readonly files: TextSnapshot[];
  readonly sources: { snapshot: TextSnapshot; ast: AstNode }[] = [];
  private readonly lines = new Map<string, LineIndex>();
  parser?: ArkParser;
  constructor(readonly input: GovernanceAnalysisInput) {
    if (!governanceOperations.includes(input.operation)) throw Error('GOVERNANCE_OPERATION');
    this.files = validateSnapshots(input.files);
  }
  missing(message: string) {
    if (!this.result.missing.includes(message)) this.result.missing.push(message);
    this.result.status = 'incomplete';
  }
  section(title: string, columns: string[], rows: AnalysisSection['rows']) {
    if (rows.length > 1000) this.missing(`${title} 超过1000行，展示已截断`);
    this.result.sections.push({ title, columns, rows: rows.slice(0, 1000) });
  }
  add(snapshot: TextSnapshot, ruleId: string, message: string, suggestion: string, node?: AstNode, confidence = 0.8) {
    return this.addRange(snapshot, ruleId, message, suggestion, node?.getStart() ?? 0,
      node?.getEnd() ?? snapshot.text.length, confidence);
  }
  addRange(snapshot: TextSnapshot, ruleId: string, message: string, suggestion: string, start: number, end: number,
    confidence = 0.8) {
    if (this.result.findings.length >= 2000) { this.missing('发现数量达到2000上限'); return; }
    const range = { start: Math.max(0, Math.min(start, snapshot.text.length)), end: Math.max(0, Math.min(end, snapshot.text.length)) };
    const ruleSource = qualityRuleSource(ruleId);
    let index = this.lines.get(snapshot.file);
    if (!index) { index = new LineIndex(snapshot.text); this.lines.set(snapshot.file, index); }
    this.result.findings.push({ id: stableHash([ruleId, snapshot.file, range, message]).slice(0, 24), ruleId,
      file: snapshot.file, range, ...index.at(range.start), category: 'structure', severity: qualityRuleSeverity(ruleId), confidence, message, suggestion,
      applicableVersions: '当前工程与已核对 SDK；静态结果需复核', fixCapability: 'manual', status: 'open',
      ...(ruleSource ? { ruleSource } : {}),
      evidence: [`source:${snapshot.file}:${snapshot.contentHash.slice(0, 12)}`] });
  }
  json(file: TextSnapshot): Record<string, unknown> | undefined {
    try { return record(JSON5.parse(file.text)); }
    catch { this.missing(`${file.file}：JSON5结构无法解析`); return; }
  }
  async parse() {
    try { this.parser = discoverParser(); } catch { this.missing('缺少当前工具链 ETS 解析器'); return; }
    this.result.parserVersion = this.parser.sdkVersion;
    for (const warning of this.parser.configWarnings) this.missing(warning);
    for (const snapshot of this.files.filter(f => /\.(ets|ts)$/.test(f.file) && !/\.d\.ts$/.test(f.file))) {
      await new Promise<void>(resolve => setImmediate(resolve)); this.input.signal?.throwIfAborted();
      const ast = this.parser.parse(snapshot.file, snapshot.text);
      if (ast.parseDiagnostics?.length) this.missing(`${snapshot.file}：存在语法错误，未作语义推断`);
      else this.sources.push({ snapshot, ast });
    }
  }
  walk(node: AstNode, visitor: (n: AstNode) => void) {
    if (!node || !this.parser) return;
    const pending = [node]; let seen = 0;
    while (pending.length) {
      if (++seen > 200000) { this.missing('单文件语法树节点达到上限'); break; }
      this.input.signal?.throwIfAborted();
      const n = pending.pop()!; visitor(n); this.parser.forEachChild(n, child => { pending.push(child); });
    }
  }
  /** Import identity is retained; local variables and parameters shadow system namespaces. */
  imports(ast: AstNode): Map<string, string> {
    const result = new Map<string, string>(), k = this.parser!.SyntaxKind;
    for (const s of ast.statements ?? []) if (s.kind === k.ImportDeclaration && s.moduleSpecifier?.text) {
      const c = s.importClause, module = s.moduleSpecifier.text;
      if (c?.name) result.set(c.name.text, module);
      if (c?.namedBindings?.name) result.set(c.namedBindings.name.text, module);
      for (const binding of c?.namedBindings?.elements ?? [])
        result.set(binding.name.text, `${module}:${(binding.propertyName ?? binding.name).text}`);
    }
    return result;
  }
  shadowed(name: string, node: AstNode): boolean {
    const k = this.parser!.SyntaxKind;
    for (let p = node.parent; p; p = p.parent) {
      if (p.parameters?.some((arg: AstNode) => arg.name?.text === name)) return true;
      if (p.statements?.some((s: AstNode) => s.kind === k.VariableStatement ?
        s.declarationList.declarations.some((d: AstNode) => d.name?.text === name) :
        [k.FunctionDeclaration, k.ClassDeclaration, k.StructDeclaration].includes(s.kind) && s.name?.text === name)) return true;
    }
    return false;
  }
  api(node: AstNode, imports: Map<string, string>): string | undefined {
    const k = this.parser!.SyntaxKind, e = node.expression;
    if (e?.kind === k.PropertyAccessExpression && e.expression?.kind === k.Identifier) {
      const name = e.expression.text, origin = imports.get(name);
      return origin && !this.shadowed(name, node) ? `${origin}.${e.name.text}` : undefined;
    }
    if (e?.kind === k.Identifier && !this.shadowed(e.text, node)) return imports.get(e.text);
    return;
  }
  finish() {
    this.result.summary = `${governanceTitles[this.input.operation]}：${this.result.findings.length} 项发现` +
      (this.result.missing.length ? `，${this.result.missing.length} 项待核验` : '，已完成所述范围分析');
    return this.result;
  }
}
