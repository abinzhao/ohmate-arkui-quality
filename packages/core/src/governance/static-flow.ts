import path from 'node:path';
import type { AstNode } from '../parser.js';
import { GovernanceAnalysis } from './model.js';

export interface FlowSite { file: string; line: number; column: number }
export interface FlowOrigin { node: AstNode; api: string; site: FlowSite; path: FlowSite[] }
type Value = FlowOrigin[];
type Context = { parameters: Map<AstNode, Value>; stack: AstNode[]; path: FlowSite[] };
export interface FlowCall {
  node: AstNode; api?: string; site: FlowSite; args: Value[]; receiver: Value;
}

/** Bounded, call-site-specific value propagation, not execution or a control-flow proof. */
export class StaticFlow {
  private readonly k;
  private steps = 0;
  private readonly mutations = new Set<AstNode>();
  private readonly reportedMutations = new Set<AstNode>();
  private mutationsIndexed = false;
  private visitor: (call: FlowCall) => void = () => {};
  constructor(private readonly a: GovernanceAnalysis, private readonly source: (api: string) => boolean) {
    this.k = a.parser!.SyntaxKind;
  }
  site(n: AstNode): FlowSite {
    const ast = n.getSourceFile();
    const position = ast.getLineAndCharacterOfPosition(n.getStart());
    return { file: ast.fileName, line: position.line + 1, column: position.character + 1 };
  }
  private isFunction(n: AstNode): boolean {
    return !!n && [this.k.FunctionDeclaration, this.k.FunctionExpression, this.k.ArrowFunction,
      this.k.MethodDeclaration, this.k.GetAccessor, this.k.SetAccessor].includes(n.kind);
  }
  private binding(name: string, n: AstNode): AstNode {
    for (let p = n.parent; p; p = p.parent) {
      const parameter = p.parameters?.find((v: AstNode) => v.name?.text === name);
      if (parameter) return parameter;
      for (const s of p.statements ?? []) {
        if (s.kind === this.k.VariableStatement) {
          const d = s.declarationList.declarations.find((v: AstNode) => v.name?.text === name);
          if (d) return d;
        }
        if ([this.k.FunctionDeclaration, this.k.ClassDeclaration, this.k.StructDeclaration].includes(s.kind) && s.name?.text === name) return s;
      }
    }
  }
  private mutated(binding: AstNode): boolean {
    if (!this.mutationsIndexed) {
      this.mutationsIndexed = true;
      // Index once per analysis; repeated value lookups must not rescan each source.
      for (const { ast } of this.a.sources) this.a.walk(ast, n => {
        let target: AstNode;
        if (n.kind === this.k.BinaryExpression && n.operatorToken.kind >= this.k.FirstAssignment &&
          n.operatorToken.kind <= this.k.LastAssignment) target = n.left;
        if ([this.k.PrefixUnaryExpression, this.k.PostfixUnaryExpression].includes(n.kind) &&
          [this.k.PlusPlusToken, this.k.MinusMinusToken].includes(n.operator)) target = n.operand;
        if (n.kind === this.k.DeleteExpression) target = n.expression;
        const memberWrite = [this.k.PropertyAccessExpression, this.k.ElementAccessExpression].includes(target?.kind);
        while (target && [this.k.PropertyAccessExpression, this.k.ElementAccessExpression].includes(target.kind)) target = target.expression;
        if (target?.kind !== this.k.Identifier) return;
        let declaration = this.binding(target.text, target);
        const seen = new Set<AstNode>();
        while (declaration && !seen.has(declaration) && seen.size < 64) {
          seen.add(declaration); this.mutations.add(declaration);
          // A member write through a constant alias also invalidates the original object.
          const alias = declaration.initializer;
          if (!memberWrite || declaration.kind !== this.k.VariableDeclaration ||
            !declaration.parent.getText().startsWith('const ') || alias?.kind !== this.k.Identifier) break;
          declaration = this.binding(alias.text, alias);
        }
      });
    }
    const changed = this.mutations.has(binding);
    if (changed && !this.reportedMutations.has(binding)) {
      this.reportedMutations.add(binding);
      this.a.missing(`${this.site(binding).file}：重赋值或成员修改的绑定未传播，需核对实际分支`);
    }
    return changed;
  }
  private target(call: AstNode): AstNode {
    const e = call.expression;
    if (e.kind !== this.k.Identifier) return;
    const binding = this.binding(e.text, call);
    if (binding) {
      if (binding.kind === this.k.FunctionDeclaration && !this.mutated(binding)) return binding;
      if (binding.kind === this.k.VariableDeclaration && binding.parent.getText().startsWith('const ') &&
        binding.getEnd() < call.getStart() && !this.mutated(binding) && this.isFunction(binding.initializer)) return binding.initializer;
      return;
    }
    const ast = call.getSourceFile();
    const declaration = ast.statements.find((s: AstNode) => s.kind === this.k.ImportDeclaration &&
      (s.importClause?.name?.text === e.text || s.importClause?.namedBindings?.elements?.some((b: AstNode) => b.name.text === e.text)));
    const spec = declaration?.moduleSpecifier?.text;
    if (typeof spec !== 'string' || !spec.startsWith('.')) return;
    const stem = path.posix.normalize(path.posix.join(path.posix.dirname(ast.fileName), spec));
    const matches = this.a.sources.filter(s => [stem, stem + '.ts', stem + '.ets', stem + '/index.ts', stem + '/Index.ets'].includes(s.snapshot.file));
    if (matches.length !== 1) {
      this.a.missing(`${ast.fileName}：辅助函数导入 ${spec} 缺失或有歧义`); return;
    }
    const bindingImport = declaration.importClause.namedBindings?.elements?.find((b: AstNode) => b.name.text === e.text);
    const name = bindingImport ? (bindingImport.propertyName ?? bindingImport.name).text : 'default';
    const candidates: AstNode[] = [];
    for (const s of matches[0].ast.statements) {
      if (!s.modifiers?.some((m: AstNode) => m.kind === this.k.ExportKeyword)) continue;
      if (s.kind === this.k.FunctionDeclaration &&
        (name === 'default' ? s.modifiers.some((m: AstNode) => m.kind === this.k.DefaultKeyword) : s.name?.text === name) &&
        !this.mutated(s)) candidates.push(s);
      if (s.kind === this.k.VariableStatement && s.declarationList.getText().startsWith('const ')) {
        for (const d of s.declarationList.declarations) if (d.name?.text === name && this.isFunction(d.initializer) && !this.mutated(d))
          candidates.push(d.initializer);
      }
    }
    if (candidates.length !== 1) this.a.missing(`${ast.fileName}：${spec} 的导出辅助函数 ${name} 未展开`);
    return candidates.length === 1 ? candidates[0] : undefined;
  }
  private budget(): boolean {
    this.a.input.signal?.throwIfAborted();
    if (++this.steps <= 50000) return true;
    this.a.missing('跨函数数据流达到50000步上限'); return false;
  }
  private value(n: AstNode, context: Context, seen = new Set<AstNode>()): Value {
    if (!n || !this.budget() || seen.has(n) || seen.size >= 64) return [];
    const next = new Set(seen).add(n), k = this.k;
    if (n.kind === k.Identifier) {
      const binding = this.binding(n.text, n);
      if (!binding || this.mutated(binding)) return [];
      if (context.parameters.has(binding)) return context.parameters.get(binding)!;
      if (binding.kind === k.VariableDeclaration && binding.parent.getText().startsWith('const ') && binding.getEnd() < n.getStart())
        return this.value(binding.initializer, context, next);
      return [];
    }
    if ([k.AwaitExpression, k.ParenthesizedExpression, k.AsExpression, k.NonNullExpression, k.PropertyAccessExpression].includes(n.kind))
      return this.value(n.expression, context, next);
    if (n.kind === k.ObjectLiteralExpression) return n.properties.flatMap((p: AstNode) =>
      p.kind === k.PropertyAssignment ? this.value(p.initializer, context, next) :
        p.kind === k.ShorthandPropertyAssignment ? this.value(p.name, context, next) : []);
    if (n.kind === k.ArrayLiteralExpression) return n.elements.flatMap((e: AstNode) => this.value(e, context, next));
    if (n.kind !== k.CallExpression) return [];
    const imports = this.a.imports(n.getSourceFile());
    const expr = n.expression.getText();
    const api = this.a.api(n, imports) ?? (['setTimeout', 'setInterval'].includes(expr) && !this.a.shadowed(expr, n) ? expr : undefined);
    const args = n.arguments.map((arg: AstNode) => this.value(arg, context, next));
    const receiver = n.expression.kind === k.PropertyAccessExpression ? this.value(n.expression.expression, context, next) : [];
    this.visitor({ node: n, api, args, receiver, site: this.site(n) });
    if (api && this.source(api)) return [{ node: n, api, site: this.site(n), path: [...context.path] }];
    if (expr === 'JSON.stringify' && !imports.has('JSON') && !this.a.shadowed('JSON', n)) return args[0] ?? [];
    const target = this.target(n);
    if (!target?.body) return [];
    if (context.stack.includes(target) || context.stack.length >= 16) {
      this.a.missing(`${this.site(n).file}：递归或超过16层的辅助调用未展开`); return [];
    }
    const site = this.site(n), parameters = new Map(context.parameters);
    target.parameters.forEach((parameter: AstNode, index: number) => {
      parameters.set(parameter, (args[index] ?? []).map((origin: FlowOrigin) => ({ ...origin, path: [...origin.path, site] })));
    });
    const child = { parameters, stack: [...context.stack, target], path: [...context.path, site] };
    return target.body.kind === k.Block ? this.body(target.body, child) : this.value(target.body, child);
  }
  private body(n: AstNode, context: Context): Value {
    if (!n || this.isFunction(n) || !this.budget()) return [];
    if (n.kind === this.k.CallExpression) { this.value(n, context); return []; }
    if (n.kind === this.k.ReturnStatement) return this.value(n.expression, context);
    const returned: Value = [];
    this.a.parser!.forEachChild(n, child => { returned.push(...this.body(child, context)); });
    return returned;
  }
  calls(visitor: (call: FlowCall) => void) {
    this.visitor = visitor;
    for (const { ast } of this.a.sources) {
      this.body(ast, { parameters: new Map(), stack: [], path: [] });
      this.a.walk(ast, n => {
        if (this.isFunction(n) && n.body) {
          const context = { parameters: new Map<AstNode, Value>(), stack: [n], path: [] };
          if (n.body.kind === this.k.Block) this.body(n.body, context);
          else this.value(n.body, context);
        }
      });
    }
  }
}
