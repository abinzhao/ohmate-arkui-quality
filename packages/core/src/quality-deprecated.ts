import path from 'node:path';
import type { TextSnapshot } from '@quallens/contracts';
import type { ArkParser, AstNode } from './parser.js';
import { parseApiLevel } from './api-version.js';
import type { QualityAnalysis } from './quality-analysis.js';
import { QualityReader, qualityLimits } from './quality-inputs.js';
import { firstStudioRoot } from './studio.js';
import { observedSdkFiles, type ScanSdkFile } from './quality-sdk.js';

export interface DeprecatedSymbol { name: string; since: string; useinstead?: string; file: string; }
export interface ApiDeprecationCatalog {
  modules: Map<string, Map<string, DeprecatedSymbol>>;
  /** Kit module -> imported binding -> source @ohos module. */
  kitBindings: Map<string, Map<string, string>>;
  /** Void-only callback signatures on the default SDK class. Other overloads are not inferred. */
  defaultVoidCallbacks: Map<string, { name: string; methods: Set<string> }>;
  missing: string[];
  /** Kit modules without a declaration; recorded as a metric, not a hard gap. */
  unresolved: string[];
  root: string;
}

/** SDK `ets` root; the same discovery order as the component declaration loader. */
export function sdkEtsRoot(): string {
  return process.env.DEVECO_SDK_HOME ? path.join(process.env.DEVECO_SDK_HOME, 'default/openharmony/ets') :
    path.join(firstStudioRoot(), 'sdk/default/openharmony/ets');
}

function deprecated(node: AstNode, source: AstNode, file: string): DeprecatedSymbol | undefined {
  const doc = node.jsDoc?.[0]?.getText(source) ?? '';
  const since = /@deprecated\s+since\s+([0-9]+(?:\.[0-9]+)*)/.exec(doc)?.[1];
  if (!since) return;
  const useinstead = /@useinstead\s+([^\n*]+)/.exec(doc)?.[1]?.trim();
  return { name: node.name?.text ?? '', since, ...(useinstead ? { useinstead } : {}), file };
}

function collect(parser: ArkParser, source: AstNode, file: string): Map<string, DeprecatedSymbol> {
  const k = parser.SyntaxKind, result = new Map<string, DeprecatedSymbol>();
  const visit = (node: AstNode) => {
    if (!node) return;
    if (node.kind === k.ModuleDeclaration) {
      for (const statement of node.body?.statements ?? []) visit(statement);
      return;
    }
    if ([k.FunctionDeclaration, k.ClassDeclaration, k.InterfaceDeclaration, k.EnumDeclaration,
      k.TypeAliasDeclaration].includes(node.kind) && node.name) {
      const info = deprecated(node, source, file);
      if (info) result.set(node.name.text, info);
      return;
    }
    if (node.kind === k.VariableStatement) {
      const info = deprecated(node, source, file);
      if (info) for (const declaration of node.declarationList?.declarations ?? [])
        if (declaration.name?.text) result.set(declaration.name.text, info);
    }
  };
  for (const statement of source.statements ?? []) visit(statement);
  return result;
}

function moduleOf(specifier: string): string | undefined {
  if (/^@ohos\.[a-zA-Z0-9_.]+$/.test(specifier)) return specifier;
  return;
}

export interface ImportSummary { specifier: string; bindings: string[] }

/** Serializable import projection, so an incremental scan can rebuild the catalog without caching ASTs. */
export function importSummaries(parser: ArkParser, sources: AstNode[]): ImportSummary[] {
  const summaries: ImportSummary[] = [];
  for (const source of sources) for (const statement of source.statements ?? []) {
    if (statement.kind !== parser.SyntaxKind.ImportDeclaration) continue;
    const specifier = statement.moduleSpecifier?.text;
    if (!specifier) continue;
    const bindings: string[] = [];
    if (statement.importClause?.name) bindings.push(statement.importClause.name.text);
    for (const binding of statement.importClause?.namedBindings?.elements ?? [])
      bindings.push((binding.propertyName ?? binding.name).text);
    summaries.push({ specifier, bindings });
  }
  return summaries;
}

/** Read only the SDK declarations that the project actually imports. */
export async function loadApiDeprecations(parser: ArkParser, sources: AstNode[], signal?: AbortSignal): Promise<ApiDeprecationCatalog> {
  return loadApiDeprecationsForImports(parser, importSummaries(parser, sources), signal);
}

interface DeclarationProjection {
  bindings?: Map<string, string>;
  symbols?: Map<string, DeprecatedSymbol>;
  callbacks?: { name: string; methods: Set<string> };
  invalid?: boolean;
}
// 仅缓存从声明提取的小型索引；文件仍通过有界读取器核验内容，避免驻留 SDK AST。
const projectionsByParser = new WeakMap<object, Map<string, DeclarationProjection>>();
function projectDeclaration(root: string, parser: ArkParser, source: TextSnapshot,
  compute: (ast: AstNode) => DeclarationProjection): DeclarationProjection {
  const key = JSON.stringify([root, parser.sdkVersion, parser.version, source.file, source.contentHash]);
  let projections = projectionsByParser.get(parser.SyntaxKind);
  if (!projections) { projections = new Map(); projectionsByParser.set(parser.SyntaxKind, projections); }
  const prior = projections.get(key);
  if (prior) { projections.delete(key); projections.set(key, prior); return prior; }
  const ast = parser.parse(source.file, source.text);
  const value: DeclarationProjection = ast.parseDiagnostics.length ? { invalid: true } : compute(ast);
  if (projections.size >= 128) projections.delete(projections.keys().next().value!);
  projections.set(key, value);
  return value;
}

/** Same catalog semantics as `loadApiDeprecations`, sourced from cached or freshly parsed imports. */
export async function loadApiDeprecationsForImports(parser: ArkParser, imports: ImportSummary[], signal?: AbortSignal,
  observed?: { api?: ScanSdkFile[] }): Promise<ApiDeprecationCatalog> {
  const root = sdkEtsRoot();
  const catalog: ApiDeprecationCatalog = { modules: new Map(), kitBindings: new Map(), defaultVoidCallbacks: new Map(),
    missing: [], unresolved: [], root };
  const wanted = new Set<string>(), kits = new Set<string>(), kitUses = new Map<string, Set<string>>();
  for (const { specifier, bindings } of imports) {
    if (moduleOf(specifier)) wanted.add(specifier);
    else if (specifier.startsWith('@kit.')) {
      kits.add(specifier);
      const used = kitUses.get(specifier) ?? new Set<string>();
      for (const binding of bindings) used.add(binding);
      kitUses.set(specifier, used);
    }
  }
  if (!wanted.size && !kits.size) { if (observed) observed.api = []; return catalog; }
  const reader = new QualityReader(root, qualityLimits({ maxFiles: 80, maxBytes: 12 * 1024 * 1024 }), [], signal);
  if (!await reader.init()) { catalog.missing.push('未找到 SDK ets 目录，无法核对废弃 API'); return catalog; }
  const read = async (relative: string) => {
    await reader.read(relative);
    return reader.files.find(file => file.file === relative);
  };
  for (const kit of [...kits].sort()) {
    const snapshot = await read(`kits/${kit}.d.ts`);
    if (!snapshot) { catalog.unresolved.push(kit); continue; }
    const { bindings } = projectDeclaration(root, parser, snapshot, ast => {
      const bindings = new Map<string, string>();
      for (const statement of ast.statements ?? []) {
        if (statement.kind !== parser.SyntaxKind.ImportDeclaration) continue;
        const module = statement.moduleSpecifier?.text, clause = statement.importClause;
        if (!module || !moduleOf(module)) continue;
        if (clause?.name) bindings.set(clause.name.text, module);
        for (const binding of clause?.namedBindings?.elements ?? []) bindings.set(binding.name.text, module);
      }
      return { bindings };
    });
    if (!bindings) { catalog.unresolved.push(snapshot.file + ' 无法解析'); continue; }
    catalog.kitBindings.set(kit, bindings);
    const used = kitUses.get(kit) ?? new Set<string>();
    for (const [binding, module] of bindings) if (used.has(binding)) wanted.add(module);
  }
  for (const module of [...wanted].sort()) {
    if (catalog.modules.has(module)) continue;
    const snapshot = await read(`api/${module}.d.ts`) ?? await read(`api/${module}.d.ets`);
    if (!snapshot) { catalog.missing.push(`SDK 缺少 ${module} 声明`); continue; }
    const projection = projectDeclaration(root, parser, snapshot, ast => moduleProjection(parser, ast, snapshot.file));
    if (projection.invalid) { catalog.unresolved.push(snapshot.file + ' 无法解析'); continue; }
    if (projection.symbols?.size) catalog.modules.set(module, projection.symbols);
    if (projection.callbacks) catalog.defaultVoidCallbacks.set(module, projection.callbacks);
  }
  if (observed && !reader.missing.length) observed.api = observedSdkFiles(reader);
  return catalog;
}

function moduleProjection(parser: ArkParser, ast: AstNode, file: string): DeclarationProjection {
    const symbols = collect(parser, ast, file), k = parser.SyntaxKind;
    const exported = ast.statements.find((s: AstNode) => s.kind === k.ExportAssignment && !s.isExportEquals)?.expression;
    const base = ast.statements.find((s: AstNode) => s.kind === k.ClassDeclaration && s.name &&
      (exported?.kind === k.Identifier && exported.text === s.name.text || s.modifiers?.some((m: AstNode) => m.kind === k.DefaultKeyword)));
    if (base) {
      const methods = new Set<string>(), other = new Set<string>();
      for (const member of base.members) if (member.kind === k.MethodDeclaration && member.name.kind === k.Identifier &&
        !member.modifiers?.some((m: AstNode) => m.kind === k.StaticKeyword || m.kind === k.PrivateKeyword)) {
        (member.type?.kind === k.VoidKeyword ? methods : other).add(member.name.text);
      }
      for (const name of other) methods.delete(name);
      if (methods.size) return { symbols, callbacks: { name: base.name.text, methods } };
    }
    return { symbols };
}

interface Binding { module: string; imported?: string; namespace: boolean; }

function bindings(parser: ArkParser, source: AstNode, catalog: ApiDeprecationCatalog): Map<string, Binding> {
  const result = new Map<string, Binding>(), k = parser.SyntaxKind;
  for (const statement of source.statements ?? []) {
    if (statement.kind !== k.ImportDeclaration) continue;
    const specifier = statement.moduleSpecifier?.text, clause = statement.importClause;
    if (!specifier || !clause) continue;
    if (moduleOf(specifier)) {
      if (clause.name) result.set(clause.name.text, { module: specifier, namespace: true });
      for (const binding of clause.namedBindings?.elements ?? [])
        result.set(binding.name.text, { module: specifier, imported: (binding.propertyName ?? binding.name).text, namespace: false });
      continue;
    }
    const kit = catalog.kitBindings.get(specifier);
    if (!kit) continue;
    if (clause.name) {
      const module = kit.get(clause.name.text);
      if (module) result.set(clause.name.text, { module, namespace: true });
    }
    for (const binding of clause.namedBindings?.elements ?? []) {
      const imported = (binding.propertyName ?? binding.name).text;
      const module = kit.get(imported);
      if (module) result.set(binding.name.text, { module, imported, namespace: false });
    }
  }
  return result;
}

/**
 * Match deprecated SDK declarations against imported bindings. Only the
 * imported symbol is checked; method deprecations on interface members and
 * re-export chains beyond one kit hop stay as gaps rather than guesses.
 */
export function analyzeDeprecatedApi(analysis: QualityAnalysis, parser: ArkParser, source: AstNode,
  snapshot: TextSnapshot, catalog: ApiDeprecationCatalog, sdkVersion?: string | null, targetApi: number | null = null) {
  const k = parser.SyntaxKind, text = (node: AstNode): string => node?.getText(source) ?? '';
  const imports = bindings(parser, source, catalog);
  if (!imports.size) { analysis.checked('api-deprecation', snapshot.file); return; }
  // 目标 API 低于声明废弃版本时，接口在编译目标上仍然有效；单独成规则，避免把“未来废弃”写成现行问题。
  const target = targetApi ?? 20;
  const report = (node: AstNode, symbol: DeprecatedSymbol, label: string) => {
    const since = parseApiLevel(symbol.since);
    const ahead = since !== undefined && since > target;
    const ruleId = ahead ? 'ARKTS-DEPRECATED-API-AHEAD' : 'ARKTS-DEPRECATED-API';
    const replacement = symbol.useinstead ? `到 ${symbol.useinstead}` : '到替代接口';
    const message = ahead
      ? `使用在 API ${symbol.since} 起废弃的接口 ${label}；当前目标 API 为 ${target}，升级前不构成现行废弃`
      : `使用已废弃的 API ${label}（@deprecated since ${symbol.since}）`;
    const messageEn = ahead
      ? `API ${label} is deprecated since API ${symbol.since}; the current target API is ${target}, so this is not yet an active deprecation`
      : `Deprecated API ${label} is used (@deprecated since ${symbol.since})`;
    const suggestion = ahead
      ? `记录迁移计划：目标 API 升到 ${symbol.since} 前需完成替换${symbol.useinstead ? `（替代：${symbol.useinstead}）` : ''}；用 DevEco 6387 复核。来源：SDK ${symbol.file}。`
      : `按 SDK 声明迁移${replacement}；用 DevEco 6387 复核。来源：SDK ${symbol.file}。`;
    const suggestionEn = ahead
      ? `Plan the migration before raising the target API to ${symbol.since}${symbol.useinstead ? ` (replacement: ${symbol.useinstead})` : ''}; verify with DevEco 6387. Source: SDK ${symbol.file}.`
      : `Migrate to ${symbol.useinstead ?? 'the replacement'} per the SDK declaration; verify with DevEco 6387. Source: SDK ${symbol.file}.`;
    analysis.node('api-deprecation', snapshot, source, node, ruleId, 'compliance', message, messageEn, suggestion, suggestionEn,
      `SDK ${sdkVersion ?? 'unknown'}; @deprecated since ${symbol.since}; target API ${target}`, ahead ? 0.6 : 0.9);
  };
  const shadowed = (name: string, node: AstNode): boolean => {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (parent.parameters?.some((parameter: AstNode) => text(parameter.name) === name)) return true;
      if (parent.statements?.some((statement: AstNode) => statement.kind === k.VariableStatement &&
        statement.declarationList.declarations.some((declaration: AstNode) => text(declaration.name) === name))) return true;
    }
    return false;
  };
  const reported = new Set<AstNode>();
  const importName = (node: AstNode): boolean => {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (parent.kind === k.ImportDeclaration) return true;
      if (parent.kind === k.Statement) return false;
    }
    return false;
  };
  // 非计算属性名和声明名不引用外层导入；对象简写则确实读取对应绑定。
  const reference = (node: AstNode): boolean => {
    const parent = node.parent;
    return !(parent?.name === node && parent.kind !== k.ShorthandPropertyAssignment) &&
      !(parent?.kind === k.BindingElement && parent.propertyName === node);
  };
  const visit = (node: AstNode) => {
    if (node.kind === k.PropertyAccessExpression && node.expression?.kind === k.Identifier) {
      const binding = imports.get(text(node.expression));
      if (binding?.namespace && !shadowed(text(node.expression), node)) {
        const member = text(node.name), symbols = catalog.modules.get(binding.module);
        const symbol = symbols?.get(member);
        if (symbol && !reported.has(node.name)) {
          reported.add(node.name);
          const label = `${binding.module}:${member}`;
          report(node.name, symbol, label);
        }
      }
    }
    if (node.kind === k.Identifier && reference(node) && !importName(node) && !shadowed(text(node), node)) {
      const binding = imports.get(text(node));
      if (binding && !binding.namespace && binding.imported) {
        const symbol = catalog.modules.get(binding.module)?.get(binding.imported);
        if (symbol && !reported.has(node)) {
          reported.add(node);
          const label = `${binding.module}:${binding.imported}`;
          report(node, symbol, label);
        }
      }
    }
    parser.forEachChild(node, visit);
  };
  visit(source);
  analysis.checked('api-deprecation', snapshot.file);
}
