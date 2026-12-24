import path from 'node:path';
import type { Finding, TextSnapshot } from '@quallens/contracts';
import type { ArkParser, AstNode } from './parser.js';
import type { QualityAnalysis } from './quality-analysis.js';
import { type QualitySdk, sourceNames } from './quality-sdk.js';
import { parseApiLevel } from './api-version.js';

const MAX_SITES = 256;
const MAX_DEPTH = 6;
const MAX_STEPS = 50_000;
const MAX_PATHS = 4;
const MAX_SYMBOL = 256;
type Stage = 'render' | 'list-item' | 'list-key';
type Work = 'parse' | 'stringify' | 'loop' | 'timer';
type SymbolRef = { local: string } | { spec: string; imported: string };
interface Site {
  owner: string | null; stage: Stage; start: number; end: number;
  work?: Work; target?: SymbolRef;
}
export interface RenderFacts { sites: Site[]; exports: [string, string][]; limited: boolean }
type Range = { start: number; end: number };
type Location = Range & { file: string };
export interface RenderEvidence { stage: Stage; path: Location[] }

/** 只保留已读文件中的可定位事实；不保存 AST、实参或源码。 */
export function collectRenderFacts(parser: ArkParser, source: AstNode, sdk: QualitySdk, targetApi: number | null): RenderFacts | undefined {
  const k = parser.SyntaxKind, text = source.text as string;
  if (!/\b(?:build|Builder|LocalBuilder|JSON|setInterval|setTimeout|for|while|do|function)\b/.test(text) || !sdk.declarations.size) return;
  const fact: RenderFacts = { sites: [], exports: [], limited: false };
  const { local } = sourceNames(parser, source);
  const declarationMap = new Map<AstNode, Map<string, AstNode | null>>();
  const scopeKinds = new Set([k.Block, k.CaseBlock, k.CatchClause, k.ForStatement, k.ForOfStatement, k.ForInStatement, k.ModuleBlock]);
  const functions = new Set([k.FunctionDeclaration, k.MethodDeclaration, k.ArrowFunction, k.FunctionExpression,
    k.ClassDeclaration, k.ClassExpression, k.GetAccessor, k.SetAccessor, k.Constructor]);
  const loops = new Set([k.ForStatement, k.ForOfStatement, k.ForInStatement, k.WhileStatement, k.DoStatement]);
  const safeSdk = (parseApiLevel(sdk.api) ?? 0) >= 20 && targetApi !== null && targetApi >= 20;
  const decorated = (n: AstNode, names: readonly string[]) => (n.modifiers ?? n.decorators ?? []).some((m: AstNode) =>
    m.kind === k.Decorator && names.includes((m.expression.expression ?? m.expression).text));
  const isConst = (n: AstNode) => n.parent?.kind === k.VariableDeclarationList && n.parent.getFirstToken(source)?.kind === k.ConstKeyword;
  const synchronous = (n: AstNode) => n?.body && !n.asteriskToken &&
    !n.modifiers?.some((m: AstNode) => m.kind === k.AsyncKeyword);
  function scope(n: AstNode, block: boolean): AstNode {
    for (let p = n.parent; p; p = p.parent)
      if (p === source || functions.has(p.kind) || block && scopeKinds.has(p.kind)) return p;
    return source;
  }
  function bind(container: AstNode, name: AstNode, value: AstNode) {
    if (name?.kind === k.Identifier) {
      const entries = declarationMap.get(container) ?? new Map<string, AstNode | null>();
      declarationMap.set(container, entries);
      entries.set(name.text, entries.has(name.text) ? null : value);
    } else for (const member of name?.elements ?? []) bind(container, member.name, value);
  }
  function collectDeclarations(n: AstNode) {
    if (n.kind === k.Parameter) bind(n.parent, n.name, n);
    else if (n.kind === k.VariableDeclaration) bind(scope(n, n.parent.getFirstToken(source)?.kind !== k.VarKeyword), n.name, n);
    else if ([k.FunctionDeclaration, k.ClassDeclaration, k.StructDeclaration, k.EnumDeclaration, k.ModuleDeclaration].includes(n.kind))
      bind(scope(n, true), n.name, n);
    else if ([k.FunctionExpression, k.ClassExpression].includes(n.kind)) bind(n, n.name, n);
    else if (n.kind === k.ImportDeclaration) {
      const clause = n.importClause;
      if (clause?.name) bind(source, clause.name, clause);
      if (clause?.namedBindings?.name) bind(source, clause.namedBindings.name, clause.namedBindings);
      for (const item of clause?.namedBindings?.elements ?? []) bind(source, item.name, item);
    }
    parser.forEachChild(n, collectDeclarations);
  }
  collectDeclarations(source);
  function binding(name: string, use: AstNode): AstNode | null | undefined {
    for (let p = use; p; p = p.parent) {
      const entries = declarationMap.get(p);
      if (entries?.has(name)) return entries.get(name);
    }
  }
  const owner = (node: AstNode): string => String(node.getStart(source));
  const unwrap = (node: AstNode): AstNode => {
    while (node?.kind === k.ParenthesizedExpression) node = node.expression;
    return node;
  };
  function resolve(expression: AstNode, use: AstNode, left: number, asAlias = false): SymbolRef | 'json' | undefined {
    if (!expression || left < 1) return;
    const e = unwrap(expression);
    if (e.kind === k.Identifier && e.text.length <= MAX_SYMBOL) {
      const value = binding(e.text, e);
      if (value === undefined && e.text === 'JSON') return 'json';
      if (value?.kind === k.FunctionDeclaration && value.parent === source && synchronous(value) &&
        (!asAlias || !changedSymbols.has(value))) return { local: owner(value) };
      if (value?.kind === k.VariableDeclaration && value.name.kind === k.Identifier && isConst(value) &&
        value.getStart(source) < use.getStart(source))
        return resolve(value.initializer, value, left - 1, true);
      if (value?.kind === k.ImportSpecifier) {
        const clause = value.parent?.parent, spec = clause?.parent?.moduleSpecifier?.text;
        const imported = (value.propertyName ?? value.name).text;
        if (!value.isTypeOnly && !clause?.isTypeOnly && typeof spec === 'string' &&
          spec.length <= MAX_SYMBOL && imported.length <= MAX_SYMBOL && /^\.\.?\//.test(spec)) return { spec, imported };
      }
    }
    if (!asAlias && e.kind === k.PropertyAccessExpression && !e.questionDotToken && e.expression?.kind === k.ThisKeyword) {
      const region = enclosingMethod(e);
      if (region?.parent?.kind !== k.StructDeclaration) return;
      const candidates = region.parent.members.filter((m: AstNode) => m.name?.text === e.name.text);
      if (candidates.length === 1 && candidates[0].kind === k.MethodDeclaration && synchronous(candidates[0]) &&
        !changedSymbols.has(candidates[0])) return { local: owner(candidates[0]) };
    }
  }
  function enclosingMethod(node: AstNode) {
    for (let p = node.parent; p; p = p.parent) {
      if (p.kind === k.MethodDeclaration) return p;
      if (functions.has(p.kind) && !listStage(p)) return;
    }
  }
  function listStage(n: AstNode): Stage | undefined {
    if (n.kind !== k.ArrowFunction && n.kind !== k.FunctionExpression || !synchronous(n)) return;
    const parent = n.parent, args = parent?.arguments, name = parent?.expression;
    if (name?.kind !== k.Identifier || !['ForEach', 'LazyForEach'].includes(name.text) ||
      local.has(name.text) || binding(name.text, name) !== undefined || !sdk.declarations.has(name.text + 'Attribute')) return;
    if (args?.[1] === n) return 'list-item';
    if (args?.[2] === n) return 'list-key';
  }
  const changedSymbols = new Set<AstNode>();
  function trackWrites(n: AstNode) {
    const op = n.operatorToken?.kind;
    if (n.kind === k.BinaryExpression && op >= k.FirstAssignment && op <= k.LastAssignment) {
      const e = unwrap(n.left);
      if (e?.kind === k.Identifier) {
        const target = binding(e.text, e);
        if (target?.kind === k.FunctionDeclaration) changedSymbols.add(target);
      } else if (e?.kind === k.PropertyAccessExpression && e.expression?.kind === k.ThisKeyword) {
        const region = enclosingMethod(e);
        for (const m of region?.parent?.members ?? []) if (m.name?.text === e.name.text) changedSymbols.add(m);
      }
    }
    parser.forEachChild(n, trackWrites);
  }
  trackWrites(source);
  function context(node: AstNode): Pick<Site, 'owner' | 'stage'> & { loops: number } | undefined {
    let stage: Stage = 'render', count = 0;
    for (let child = node, p = node.parent; p; child = p, p = p.parent) {
      if (functions.has(p.kind)) {
        const list = listStage(p);
        if (list) { stage = list; continue; }
        if (!synchronous(p) || ![k.FunctionDeclaration, k.MethodDeclaration].includes(p.kind)) return;
        const member = p.kind === k.MethodDeclaration && p.parent?.kind === k.StructDeclaration;
        if (!member && p.parent !== source || changedSymbols.has(p)) return;
        const root = member && p.name?.text === 'build' && decorated(p.parent, ['Component', 'ComponentV2', 'Entry']) ||
          decorated(p, ['Builder', 'LocalBuilder']) && binding((p.modifiers ?? p.decorators ?? [])
            .find((m: AstNode) => m.kind === k.Decorator && ['Builder', 'LocalBuilder'].includes((m.expression.expression ?? m.expression).text))
            ?.expression?.text ?? 'Builder', p) === undefined;
        return { owner: root ? null : owner(p), stage, loops: count };
      }
      if (loops.has(p.kind)) {
        if (p.statement === child) count++;
      } else if (p.kind === k.IfStatement && p.expression !== child ||
        (p.kind === k.ConditionalExpression && p.condition !== child) || [k.CaseClause, k.DefaultClause, k.TryStatement].includes(p.kind) ||
        p.kind === k.BinaryExpression && p.right === child && [k.AmpersandAmpersandToken, k.BarBarToken, k.QuestionQuestionToken].includes(p.operatorToken?.kind)) return;
    }
  }
  for (const n of source.statements ?? []) {
    if (fact.exports.length >= MAX_SITES) { fact.limited = true; break; }
    if (n.kind === k.FunctionDeclaration && synchronous(n) && !changedSymbols.has(n) &&
      n.name?.kind === k.Identifier && n.name.text.length <= MAX_SYMBOL && binding(n.name.text, n) === n &&
      n.modifiers?.some((m: AstNode) => m.kind === k.ExportKeyword)) {
      fact.exports.push([n.modifiers.some((m: AstNode) => m.kind === k.DefaultKeyword) ? 'default' : n.name.text, owner(n)]);
    }
  }
  function walk(n: AstNode) {
    if (fact.sites.length >= MAX_SITES) { fact.limited = true; return; }
    if (n.kind === k.CallExpression && !n.questionDotToken || safeSdk && loops.has(n.kind)) {
      const region = context(n);
      if (region) {
        const { owner, stage } = region;
        const location = { owner, stage, start: n.getStart(source), end: n.end };
        let work: Work | undefined;
        let target: SymbolRef | 'json' | undefined;
        if (loops.has(n.kind)) { if (region.loops > 0) work = 'loop'; }
        else if (n.expression?.kind === k.PropertyAccessExpression && !n.expression.questionDotToken &&
          ['parse', 'stringify'].includes(n.expression.name.text) && resolve(n.expression.expression, n, MAX_DEPTH) === 'json')
          work = n.expression.name.text;
        else if (safeSdk && n.expression?.kind === k.Identifier && ['setTimeout', 'setInterval'].includes(n.expression.text) &&
          binding(n.expression.text, n) === undefined) work = 'timer';
        else target = resolve(n.expression, n, MAX_DEPTH);
        if (work || target && target !== 'json')
          fact.sites.push({ ...location, ...(work ? { work } : { target: target as SymbolRef }) });
      }
    }
    parser.forEachChild(n, walk);
  }
  walk(source);
  return fact.sites.length || fact.exports.length || fact.limited ? fact : undefined;
}

const workRules = {
  parse: ['ARKUI-RENDER-JSON-PARSE', '同步渲染路径解析 JSON', 'A synchronous render path parses JSON'],
  stringify: ['ARKUI-RENDER-SERIALIZATION', '同步渲染路径序列化 JSON', 'A synchronous render path serializes JSON'],
  loop: ['ARKUI-RENDER-NESTED-LOOP', '同步渲染路径存在嵌套循环', 'A synchronous render path contains nested loops'],
  timer: ['ARKUI-RENDER-TIMER-REGISTRATION', '同步渲染路径注册定时器', 'A synchronous render path registers a timer']
} as const;

export function validRenderFacts(value: RenderFacts): boolean {
  const symbol = (x: unknown) => typeof x === 'string' && x.length > 0 && x.length <= MAX_SYMBOL;
  return !!value && typeof value.limited === 'boolean' && Array.isArray(value.exports) && value.exports.length <= MAX_SITES &&
    value.exports.every(item => Array.isArray(item) && item.length === 2 && item.every(symbol)) &&
    Array.isArray(value.sites) && value.sites.length <= MAX_SITES && value.sites.every(s => !!s &&
      (s.owner === null || symbol(s.owner)) && ['render', 'list-item', 'list-key'].includes(s.stage) &&
      Number.isSafeInteger(s.start) && s.start >= 0 && Number.isSafeInteger(s.end) && s.end > s.start &&
      (s.work ? Object.hasOwn(workRules, s.work) && !s.target :
        !!s.target && typeof s.target === 'object' && ('local' in s.target ? symbol(s.target.local) : symbol(s.target.spec) &&
          /^\.\.?\//.test(s.target.spec) && symbol(s.target.imported))));
}

/** 每轮从当前快照装配图；未读、语法失败或有歧义的目标不能继承上轮的结论。 */
export function analyzeRenderPaths(quality: QualityAnalysis, files: readonly TextSnapshot[],
  all: ReadonlyMap<string, { render?: RenderFacts }>, cross: boolean, existing: readonly Finding[] = quality.run.findings,
  signal?: AbortSignal) {
  const snapshots = new Map(files.map(s => [s.file, s]));
  const modules = new Map<string, string | null>();
  const owners = new Map<string, Map<string | null, Site[]>>();
  let limited = false, steps = 0;
  for (const { file } of files) {
    for (const key of new Set([file, file.replace(/\.(?:ets|ts)$/, '')]))
      modules.set(key, modules.has(key) ? null : file);
    const facts = all.get(file)?.render;
    if (!facts) continue;
    limited ||= facts.limited;
    const sites = new Map<string | null, Site[]>();
    for (const site of facts.sites) {
      const bucket = sites.get(site.owner) ?? [];
      bucket.push(site);
      sites.set(site.owner, bucket);
    }
    owners.set(file, sites);
  }
  const key = (file: string, start: number, ruleId: string) => `${file}: ${start}: ${ruleId}`;
  const known = new Map(existing.map(f => [key(f.file, f.range.start, f.ruleId), f]));
  function walk(file: string, sites: Site[], inherited: Stage, pathSoFar: Location[], visited: Set<string>) {
    const snapshot = snapshots.get(file)!;
    for (const site of sites) {
      if (steps++ >= MAX_STEPS) { limited = true; return; }
      if (steps % 256 === 0) signal?.throwIfAborted();
      if (site.end > snapshot.text.length) continue;
      const stage = site.stage === 'render' ? inherited : site.stage;
      const location = { file, start: site.start, end: site.end };
      if (site.target) {
        let targetFile = file, target: string | undefined;
        if ('local' in site.target) target = site.target.local;
        else if (cross) {
          const candidate = modules.get(path.posix.join(path.posix.dirname(file), site.target.spec));
          if (!candidate) continue;
          targetFile = candidate;
          const imported = site.target.imported;
          const entries = all.get(candidate)?.render?.exports.filter(e => e[0] === imported) ?? [];
          if (entries.length === 1) target = entries[0][1];
        }
        if (target === undefined) continue;
        const marker = JSON.stringify([targetFile, target, stage]);
        if (visited.has(marker)) continue;
        if (pathSoFar.length >= MAX_DEPTH) { limited = true; continue; }
        const next = owners.get(targetFile)?.get(target);
        if (next) {
          visited.add(marker);
          walk(targetFile, next, stage, [...pathSoFar, location], visited);
          visited.delete(marker);
        }
      } else if (site.work) {
        const [ruleId, message, messageEn] = workRules[site.work];
        const id = key(file, site.start, ruleId);
        let finding = known.get(id);
        if (!finding) {
          finding = quality.add('page-performance', snapshot, location, ruleId, 'structure', message, messageEn,
            '核对调用路径和输入规模，用 Trace 测量实际耗时；可在数据更新或生命周期阶段处理时，移出渲染求值。',
            'Check the call path and input size with Trace; move work to the data or lifecycle boundary where appropriate.',
            'ArkUI static observation; synchronous binding, no measured duration', 0.8);
          if (!finding) continue;
          known.set(id, finding);
        }
        const entry = { stage, path: [...pathSoFar, location] };
        const evidence = finding.renderEvidence ??= [];
        if (evidence.length >= MAX_PATHS || evidence.some(item => JSON.stringify(item) === JSON.stringify(entry))) continue;
        evidence.push(entry);
        for (const item of entry.path) {
          const source = snapshots.get(item.file)!;
          const evidenceId = `source:${item.file}:${source.contentHash.slice(0, 12)}`;
          if (!finding.evidence.includes(evidenceId)) finding.evidence.push(evidenceId);
        }
      }
    }
  }
  for (const [file, nodes] of owners) {
    if (steps >= MAX_STEPS) { limited = true; break; }
    walk(file, nodes.get(null) ?? [], 'render', [], new Set());
  }
  if (limited) quality.missing('page-performance', '同步渲染路径达到静态分析预算，未追踪全部工作点',
    'The static render path budget was reached; some work sites were not traced');
}
