import path from 'node:path';
import type { TextSnapshot } from '@quallens/contracts';
import { discoverParser, type ArkParser, type AstNode } from './parser.js';
import type { QualityAnalysis } from './quality-analysis.js';
import type { RenderFacts } from './render-paths.js';

/**
 * 工程级轻量跨文件符号/类型/状态消费者索引。
 * 源码仅取自调用者提供的快照，不沿导入路径读盘，不执行用户代码。
 */
export interface CrossFileExport {
  name: string; file: string; kind: 'component' | 'class' | 'function' | 'type';
  requiredParams: string[];
  stateFields: { name: string; decorator: string }[];
}
export interface CrossFileStateConsumer {
  typeName: string; declaredIn: string; consumer: string; fields: string[];
}
export interface CrossFileIndex {
  files: string[];
  exports: Map<string, CrossFileExport>;
  imports: Map<string, Map<string, CrossFileExport>>;
  stateConsumers: CrossFileStateConsumer[];
  findings: { file: string; ruleId: string; start: number; end: number; message: string; messageEn: string;
    suggestion: string; suggestionEn: string; confidence: number; evidence: { file: string; symbol: string } }[];
}

type ExportFact = CrossFileExport & { isDefault?: boolean; exportNames?: string[] };

/** 分批和缓存只保留文件摘要，不保存 AST、实参值或源码。 */
export interface CrossFileFacts {
  exports: ExportFact[];
  bindings: { spec: string; local: string; imported: string; typeOnly: boolean }[];
  calls: { local: string; start: number; end: number; keys: string[] }[];
  identifiers?: string[];
  render?: RenderFacts;
}
const STATE_DECORATORS = new Set(['State', 'Local', 'Param', 'Prop', 'Link', 'ObjectLink', 'Provide', 'Consume', 'Trace', 'Track']);

export function crossFileFacts(parser: ArkParser, source: AstNode, file: string, stateReads = false): CrossFileFacts | undefined {
  const k = parser.SyntaxKind;
  const facts: CrossFileFacts = { exports: [], bindings: [], calls: [] };
  const decorators = (node: AstNode): string[] => (node.modifiers ?? node.decorators ?? [])
    .filter((m: AstNode) => m.kind === k.Decorator)
    .map((m: AstNode) => m.expression.kind === k.CallExpression ? m.expression.expression : m.expression)
    .filter((expr: AstNode) => expr.kind === k.Identifier).map((expr: AstNode) => expr.text);
  // 导出列表可先于声明；只收集本模块的值绑定，不把转导出或纯类型当作组件。
  const listed = new Map<string, Set<string>>();
  for (const stmt of source.statements) {
    if (stmt.kind !== k.ExportDeclaration || stmt.moduleSpecifier || stmt.isTypeOnly || stmt.exportClause?.kind !== k.NamedExports) continue;
    for (const item of stmt.exportClause.elements) {
      const local = item.propertyName ?? item.name;
      if (item.isTypeOnly || local.kind !== k.Identifier) continue;
      if (!listed.has(local.text)) listed.set(local.text, new Set());
      listed.get(local.text)!.add(item.name.text);
    }
  }
  for (const stmt of source.statements) {
    if (stmt.kind === k.ImportDeclaration) {
      const clause = stmt.importClause, spec = stmt.moduleSpecifier?.text;
      if (!clause || typeof spec !== 'string' || !/^\.\.?(?:\/|$)/.test(spec)) continue;
      const bind = (local: string, imported: string, typeOnly = false) =>
        facts.bindings.push({ spec, local, imported, typeOnly: Boolean(clause.isTypeOnly || typeOnly) });
      if (clause.name) bind(clause.name.text, 'default');
      if (clause.namedBindings?.name) bind(clause.namedBindings.name.text, '*');
      for (const item of clause.namedBindings?.elements ?? [])
        bind(item.name.text, (item.propertyName ?? item.name).text, item.isTypeOnly);
      continue;
    }
    if (stmt.name?.kind !== k.Identifier) continue;
    const publicNames = listed.get(stmt.name.text);
    const direct = stmt.modifiers?.some((m: AstNode) => m.kind === k.ExportKeyword);
    if ((!direct && !publicNames) ||
      ![k.StructDeclaration, k.ClassDeclaration, k.FunctionDeclaration, k.InterfaceDeclaration, k.TypeAliasDeclaration].includes(stmt.kind)) continue;
    const component = stmt.kind === k.StructDeclaration && decorators(stmt).some(d => ['ComponentV2', 'Component', 'Entry'].includes(d));
    if (!stateReads && !component) continue;
    const stateFields: CrossFileExport['stateFields'] = [], requiredParams: string[] = [];
    for (const member of stmt.members ?? []) {
      if (member.kind !== k.PropertyDeclaration || member.name?.kind !== k.Identifier) continue;
      const ds = decorators(member), name = member.name.text;
      if (ds.includes('Require') && (ds.includes('Param') || ds.includes('Prop'))) requiredParams.push(name);
      const decorator = stateReads && ds.find(d => STATE_DECORATORS.has(d));
      if (decorator) stateFields.push({ name, decorator });
    }
    if (!stateReads && !requiredParams.length) continue;
    const isDefault = direct && stmt.modifiers.some((m: AstNode) => m.kind === k.DefaultKeyword);
    if (direct) publicNames?.add(isDefault ? 'default' : stmt.name.text);
    facts.exports.push({ file, name: stmt.name.text, kind: component ? 'component' : stmt.kind === k.ClassDeclaration ? 'class' :
      stmt.kind === k.FunctionDeclaration ? 'function' : 'type', stateFields, requiredParams,
      ...(isDefault ? { isDefault: true } : {}), ...(publicNames ? { exportNames: [...publicNames] } : {}) });
  }
  if (!facts.bindings.length) return facts.exports.length ? facts : undefined;

  const imports = new Map(facts.bindings.filter(b => !b.typeOnly).map(b => [b.local, b]));
  const identifiers = stateReads ? new Set<string>() : undefined;
  const shadows = new Map<AstNode, Set<string>>();
  const candidates: { node: AstNode; name: AstNode; local: string; root: string }[] = [];
  function scope(node: AstNode, block: boolean): AstNode {
    for (let p = node.parent; p; p = p.parent) {
      if (p === source || p.parameters || p.kind === k.ModuleBlock ||
        block && [k.Block, k.CaseBlock, k.CatchClause, k.ForStatement, k.ForOfStatement, k.ForInStatement].includes(p.kind)) return p;
    }
  }
  function mask(name: AstNode, container: AstNode) {
    if (name?.kind === k.Identifier && imports.has(name.text)) {
      if (!shadows.has(container)) shadows.set(container, new Set());
      shadows.get(container)!.add(name.text);
    } else for (const element of name?.elements ?? []) mask(element.name, container);
  }
  function walk(n: AstNode) {
    if (identifiers && n.kind === k.Identifier) identifiers.add(n.text);
    if (n.kind === k.Parameter) mask(n.name, n.parent);
    else if (n.kind === k.VariableDeclaration)
      mask(n.name, scope(n, n.parent.kind !== k.VariableDeclarationList || n.parent.getFirstToken(source)?.kind !== k.VarKeyword));
    else if ([k.FunctionDeclaration, k.ClassDeclaration, k.StructDeclaration, k.EnumDeclaration, k.ModuleDeclaration].includes(n.kind))
      mask(n.name, scope(n, true));
    else if (n.kind === k.FunctionExpression || n.kind === k.ClassExpression) mask(n.name, n);
    if (n.kind === k.CallExpression || n.kind === k.EtsComponentExpression) {
      const e = n.expression;
      if (e?.kind === k.Identifier && imports.has(e.text) && imports.get(e.text)!.imported !== '*')
        candidates.push({ node: n, name: e, local: e.text, root: e.text });
      else if (e?.kind === k.PropertyAccessExpression && e.expression?.kind === k.Identifier &&
        imports.get(e.expression.text)?.imported === '*')
        candidates.push({ node: n, name: e, local: e.expression.text + '.' + e.name.text, root: e.expression.text });
    }
    parser.forEachChild(n, walk);
  }
  if (imports.size || identifiers) walk(source);
  function staticKeys(object: AstNode, keys: string[]): boolean {
    if (object.kind !== k.ObjectLiteralExpression) return false;
    for (const prop of object.properties) {
      if (prop.kind === k.SpreadAssignment) {
        if (!staticKeys(prop.expression, keys)) return false;
      } else {
        const name = prop.name;
        if (name?.kind === k.ComputedPropertyName) {
          if (![k.StringLiteral, k.NumericLiteral].includes(name.expression.kind)) return false;
          keys.push(name.expression.text);
        } else if (name && [k.Identifier, k.StringLiteral, k.NumericLiteral].includes(name.kind)) keys.push(name.text);
        else return false;
      }
    }
    return true;
  }
  // 后声明的局部变量也可能遮蔽先出现的调用，因此遍历完声明再核对绑定。
  for (const { node, name, local, root } of candidates) {
    let owner = node.parent;
    while (owner && !shadows.get(owner)?.has(root)) owner = owner.parent;
    if (owner) continue;
    const keys: string[] = [], args = node.arguments;
    if (!args || args.length > 1 || args.length && !staticKeys(args[0], keys)) continue;
    facts.calls.push({ local, start: name.getStart(source), end: name.end, keys });
  }
  if (identifiers) facts.identifiers = [...identifiers];
  if (!stateReads && !facts.calls.length) {
    if (!facts.exports.length) return;
    facts.bindings = [];
  }
  return facts;
}

type FactsByFile = ReadonlyMap<string, CrossFileFacts>;
export function parseCrossFileFacts(files: TextSnapshot[], stateReads = false): FactsByFile {
  const parser = discoverParser(), result = new Map<string, CrossFileFacts>();
  for (const snapshot of files) {
    const file = snapshot.file.replace(/\\/g, '/'), source = parser.parse(file, snapshot.text);
    if (source.parseDiagnostics.length) continue;
    const facts = crossFileFacts(parser, source, file, stateReads);
    if (facts) result.set(file, facts);
  }
  return result;
}

function namesOf(target: ExportFact): string[] {
  if (target.exportNames === undefined) return [target.isDefault ? 'default' : target.name];
  return Array.isArray(target.exportNames) && target.exportNames.every(n => typeof n === 'string') ? target.exportNames : [];
}

/** 仅解析能在输入快照中唯一定位到源文件的显式相对导入。 */
export function buildCrossFileIndex(files: TextSnapshot[], facts: FactsByFile = parseCrossFileFacts(files, true)): CrossFileIndex {
  const paths = files.map(s => s.file.replace(/\\/g, '/'));
  const modules = new Map<string, string | null>();
  const exports = new Map<string, CrossFileExport>();
  for (const file of paths) {
    const stem = file.replace(/\.(?:ets|ts)$/, '');
    const keys = new Set([file, stem]);
    if (/\/(?:Index|index)$/.test(stem)) keys.add(path.posix.dirname(stem));
    for (const key of keys) modules.set(key, modules.has(key) ? null : file);
    for (const target of facts.get(file)?.exports ?? []) {
      if (target.isDefault) exports.set(file + ':' + target.name, target);
      for (const name of namesOf(target)) exports.set(file + ':' + name, target);
    }
  }
  const imports = new Map<string, Map<string, CrossFileExport>>(), stateConsumers: CrossFileStateConsumer[] = [];
  const findings: CrossFileIndex['findings'] = [];
  for (const file of paths) {
    const localTargets = new Map<string, CrossFileExport>();
    imports.set(file, localTargets);
    const summary = facts.get(file);
    if (!summary?.bindings.length) continue;
    for (const { spec, local, imported, typeOnly } of summary.bindings) {
      const targetFile = modules.get(path.posix.join(path.posix.dirname(file), spec));
      if (!targetFile) continue;
      for (const target of facts.get(targetFile)?.exports ?? []) {
        const names = namesOf(target);
        if (imported !== '*' && !names.includes(imported)) continue;
        if (!typeOnly) {
          if (imported === '*') for (const name of names) localTargets.set(local + '.' + name, target);
          else localTargets.set(local, target);
        }
        if (summary.identifiers && target.stateFields.length) {
          const fields = target.stateFields.map(field => field.name).filter(field => summary.identifiers!.includes(field));
          if (fields.length) stateConsumers.push({ typeName: target.name, declaredIn: targetFile, consumer: file, fields });
        }
      }
    }
    for (const { local, keys, start, end } of summary.calls) {
      const target = localTargets.get(local);
      if (target?.kind !== 'component') continue;
      const missing = target.requiredParams.filter(param => !keys.includes(param));
      if (!missing.length) continue;
      findings.push({ file, ruleId: 'ARKUI-CROSS-FILE-REQUIRED-PARAM', start, end,
        message: `${local}({...}) 缺少跨文件组件 ${target.name} 声明的必填参数：${missing.join('、')}`,
        messageEn: `${local}({...}) is missing required parameters declared by ${target.name}: ${missing.join(', ')}`,
        suggestion: `在调用处补齐 ${missing.join('、')}，或与 ${target.file} 的 @Require @Param 契约对齐；当前仅报告可静态确定的缺失字段。`,
        suggestionEn: `Pass ${missing.join(', ')} at the call site or align the @Require @Param contract in ${target.file}; only statically certain omissions are reported.`,
        confidence: 0.9, evidence: { file: target.file, symbol: target.name } });
    }
  }
  return { files: paths, exports, imports, stateConsumers, findings };
}

/** 仅向已有 QualityRun 追加可静态确定的跨文件契约发现；未知/动态参数保守不报。 */
export function analyzeCrossFile(quality: QualityAnalysis, files: TextSnapshot[],
  include?: (finding: CrossFileIndex['findings'][number]) => boolean, facts?: FactsByFile): CrossFileIndex {
  const index = buildCrossFileIndex(files, facts);
  const snapshots = new Map(files.map(snapshot => [snapshot.file.replace(/\\/g, '/'), snapshot]));
  for (const finding of index.findings) {
    if (include && !include(finding)) continue;
    const snapshot = snapshots.get(finding.file);
    if (!snapshot) continue;
    quality.add('component-spec', snapshot, { start: finding.start, end: finding.end }, finding.ruleId,
      'structure', finding.message, finding.messageEn, finding.suggestion, finding.suggestionEn,
      `Cross-file symbols; required params from ${finding.evidence.file}:${finding.evidence.symbol}; static call arguments only`,
      finding.confidence);
  }
  return index;
}
