import path from 'node:path';
import type { ArkParser, AstNode } from '../parser.js';
import type { PageCandidate } from './page-selection.js';

/** 仅接受同模块绑定到 navDestination 的构建器，以及可静态枚举的入栈名称。 */
export function navigationPages(parser: ArkParser, ast: AstNode, file: string, module: string,
  available: ReadonlyMap<string, unknown>): { pages: PageCandidate[]; missing: string[] } {
  const k = parser.SyntaxKind, text = (n: AstNode): string => n?.getText(ast) ?? '';
  const visit = (node: AstNode, fn: (n: AstNode) => void): void => {
    if (!node) return;
    fn(node); parser.forEachChild(node, child => visit(child, fn));
  };
  const components = new Map<string, string>(), constants = new Map<string, string>();
  for (const s of ast.statements) {
    if (s.kind === k.StructDeclaration) components.set(text(s.name), file);
    if (s.kind === k.VariableStatement && /^const\s/.test(text(s.declarationList)))
      for (const d of s.declarationList.declarations) if (d.initializer?.kind === k.StringLiteral)
        constants.set(text(d.name), d.initializer.text);
    if (s.kind !== k.ImportDeclaration || !s.moduleSpecifier.text.startsWith('.')) continue;
    const target = path.posix.join(path.posix.dirname(file), s.moduleSpecifier.text.replace(/\.ets$/, '') + '.ets');
    if (!target.startsWith(module + '/src/') || !available.has(target)) continue;
    for (const binding of s.importClause?.namedBindings?.elements ?? []) components.set(text(binding.name), target);
    if (s.importClause?.name) components.set(text(s.importClause.name), target);
  }
  const result: PageCandidate[] = [];
  const missing: string[] = [];
  for (const owner of ast.statements.filter((s: AstNode) => s.kind === k.StructDeclaration)) {
    const builders = new Set<string>(), routes = new Set<string>();
    const unresolved: number[] = [];
    visit(owner, n => {
      if (n.kind !== k.CallExpression) return;
      const name = text(n.expression?.name);
      if (name === 'navDestination') builders.add(text(n.arguments[0]).replace(/^this\./, ''));
      if (!['pushPath', 'pushPathByName', 'replacePath', 'replacePathByName'].includes(name)) return;
      const arg = n.arguments[0];
      const value = name.endsWith('ByName') ? arg : arg?.properties?.find((p: AstNode) => text(p.name) === 'name')?.initializer;
      if (value?.kind === k.StringLiteral) { routes.add(value.text); return; }
      if (value?.kind === k.Identifier) {
        for (let p = n.parent; p && p !== owner; p = p.parent) {
          if (p.kind !== k.ArrowFunction || text(p.parameters?.[0]?.name) !== text(value)) continue;
          const loop = p.parent, items = loop.arguments?.[0];
          if (text(loop.expression) === 'ForEach' && items?.kind === k.ArrayLiteralExpression) {
            for (const item of items.elements) if (item.kind === k.StringLiteral) routes.add(item.text);
            if (items.elements.every((item: AstNode) => item.kind === k.StringLiteral)) return;
          }
          unresolved.push(ast.getLineAndCharacterOfPosition(n.getStart(ast)).line + 1);
          return;
        }
        const fixed = constants.get(text(value));
        if (fixed !== undefined) { routes.add(fixed); return; }
      }
      unresolved.push(ast.getLineAndCharacterOfPosition(n.getStart(ast)).line + 1);
    });
    if (builders.size) for (const line of unresolved) missing.push(`动态路由无法静态枚举：${file}:${line}`);
    for (const method of owner.members.filter((m: AstNode) => builders.has(text(m.name)))) {
      const parameter = text(method.parameters?.[0]?.name);
      visit(method.body, branch => {
        if (branch.kind !== k.IfStatement) return;
        let condition = branch.expression;
        while (condition.operatorToken?.kind === k.AmpersandAmpersandToken) condition = condition.left;
        if (condition.operatorToken?.kind !== k.EqualsEqualsEqualsToken || text(condition.left) !== parameter ||
          condition.right?.kind !== k.StringLiteral || !routes.has(condition.right.text)) return;
        let component = '';
        visit(branch.thenStatement, child => {
          if (!component && [k.CallExpression, k.EtsComponentExpression].includes(child.kind) && components.has(text(child.expression)))
            component = text(child.expression);
        });
        result.push({ module, file: components.get(component) ?? file, route: condition.right.text, source: 'destination',
          component: component || undefined, container: 'destination' });
      });
    }
  }
  return { pages: result, missing };
}
