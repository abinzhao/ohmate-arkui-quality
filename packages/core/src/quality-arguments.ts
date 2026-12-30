import type { ArkParser, AstNode } from './parser.js';

/** Look up declarations by lexical identity, including a later declaration shadowing an outer name. */
export function sourceBindingLookup(parser: ArkParser, source: AstNode, preorder: readonly AstNode[]) {
  const k = parser.SyntaxKind;
  const scopes = new Set([k.Block, k.ModuleBlock, k.CaseBlock, k.CatchClause, k.ForStatement, k.ForOfStatement, k.ForInStatement]);
  const functions = new Set([k.FunctionDeclaration, k.FunctionExpression, k.ArrowFunction, k.MethodDeclaration,
    k.Constructor, k.GetAccessor, k.SetAccessor]);
  const entries = new Map<AstNode, Map<string, AstNode | null>>();
  function bind(scope: AstNode, name: AstNode, declaration: AstNode) {
    if (name?.kind !== k.Identifier) {
      for (const element of name?.elements ?? []) bind(scope, element.name, declaration);
      return;
    }
    let map = entries.get(scope);
    if (!map) entries.set(scope, map = new Map());
    map.set(name.text, map.has(name.text) ? null : declaration);
  }
  function scope(node: AstNode, block: boolean) {
    for (let p = node.parent; p; p = p.parent)
      if (p === source || functions.has(p.kind) || (block && scopes.has(p.kind))) return p;
    return source;
  }
  for (const n of preorder) {
    switch (n.kind) {
      case k.TypeParameter: case k.Parameter: bind(n.parent, n.name, n); break;
      case k.VariableDeclaration:
        bind(scope(n, n.parent.getFirstToken(source)?.kind !== k.VarKeyword), n.name, n); break;
      case k.ClassDeclaration: case k.FunctionDeclaration: case k.StructDeclaration: case k.EnumDeclaration:
      case k.InterfaceDeclaration: case k.TypeAliasDeclaration: case k.ModuleDeclaration:
        bind(scope(n, true), n.name, n); break;
      case k.ClassExpression: case k.FunctionExpression: bind(n, n.name, n); break;
      case k.ImportClause:
        bind(source, n.name, n);
        bind(source, n.namedBindings?.name, n.namedBindings);
        for (const item of n.namedBindings?.elements ?? []) bind(source, item.name, item);
        break;
    }
  }
  return (name: string, site: AstNode): AstNode | null | undefined => {
    for (let p = site; p; p = p.parent) {
      const map = entries.get(p);
      if (map?.has(name)) return map.get(name);
    }
  };
}

export function simpleTypeNames(node: AstNode, k: ArkParser['SyntaxKind'],
  isGlobal: (name: string, site: AstNode) => boolean, depth = 0): string[] | undefined {
  if (!node || depth > 8) return;
  if (node.kind === k.BooleanKeyword) return ['boolean'];
  if (node.kind === k.UndefinedKeyword) return ['undefined'];
  if (node.kind === k.ParenthesizedType) return simpleTypeNames(node.type, k, isGlobal, depth + 1);
  if (node.kind === k.UnionType) {
    const types: string[] = [];
    for (const member of node.types) {
      const names = simpleTypeNames(member, k, isGlobal, depth + 1);
      if (!names) return;
      types.push(...names);
    }
    return types;
  }
  if (node.kind !== k.TypeReference || node.typeName.kind !== k.Identifier || !isGlobal(node.typeName.text, node)) return;
  if (node.typeName.text === 'Optional' && node.typeArguments?.length === 1) {
    const names = simpleTypeNames(node.typeArguments[0], k, isGlobal, depth + 1);
    return names && [...names, 'undefined'];
  }
  if (!node.typeArguments?.length) return [node.typeName.text];
}

export function attributeArgumentTypes(node: AstNode, parser: ArkParser, source: AstNode,
  binding: ReturnType<typeof sourceBindingLookup>, structOf: (node: AstNode) => AstNode, depth = 0): string[] | undefined {
  if (!node || depth > 8) return;
  const k = parser.SyntaxKind, isGlobal = (name: string, site: AstNode) => binding(name, site) === undefined;
  if (node.kind === k.ParenthesizedExpression) return attributeArgumentTypes(node.expression, parser, source, binding, structOf, depth + 1);
  if (node.kind === k.TrueKeyword || node.kind === k.FalseKeyword || node.kind === k.PrefixUnaryExpression && node.operator === k.ExclamationToken)
    return ['boolean'];
  if (node.kind === k.NewExpression && node.expression.kind === k.Identifier && isGlobal(node.expression.text, node)) {
    const name = node.expression.text;
    if (['Circle', 'Ellipse', 'Rect', 'Path'].includes(name)) return [name + 'Attribute'];
    if (name === 'ProgressMask') return [name];
  }
  let declaration: AstNode;
  if (node.kind === k.Identifier) {
    declaration = binding(node.text, node);
    if (declaration === undefined && node.text === 'undefined') return ['undefined'];
    if (!declaration || declaration.name?.kind !== k.Identifier ||
      ![k.Parameter, k.VariableDeclaration].includes(declaration.kind)) return;
  } else if (node.kind === k.PropertyAccessExpression && node.expression.kind === k.ThisKeyword) {
    declaration = structOf(node)?.members.find((m: AstNode) => m.kind === k.PropertyDeclaration && m.name?.text === node.name.text);
  }
  if (declaration?.type) {
    const names = simpleTypeNames(declaration.type, k, isGlobal);
    return names && declaration.questionToken ? [...names, 'undefined'] : names;
  }
  if (declaration && [k.TrueKeyword, k.FalseKeyword].includes(declaration.initializer?.kind)) return ['boolean'];
  if (declaration?.kind === k.VariableDeclaration && declaration.parent.getFirstToken(source)?.kind === k.ConstKeyword &&
    declaration.end <= node.pos) return attributeArgumentTypes(declaration.initializer, parser, source, binding, structOf, depth + 1);
}
