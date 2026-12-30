import type { TextSnapshot } from '@quallens/contracts';
import type { ArkParser, AstNode } from './parser.js';
import type { QualityAnalysis } from './quality-analysis.js';
import type { sourceBindingLookup } from './quality-arguments.js';
import type { ApiDeprecationCatalog } from './quality-deprecated.js';

const unsupportedUtility = new Set(['Pick', 'Omit', 'Exclude', 'Extract', 'NonNullable', 'ReturnType',
  'InstanceType', 'Parameters', 'ConstructorParameters', 'ThisType', 'Uppercase', 'Lowercase',
  'Capitalize', 'Uncapitalize']);

/** AST-only ArkTS contract checks. Type inference, overload resolution and cross-file semantics stay out. */
export function analyzeArktsContract(analysis: QualityAnalysis, parser: ArkParser, source: AstNode,
  snapshot: TextSnapshot, targetApi: number | null, preorder: readonly AstNode[],
  binding: ReturnType<typeof sourceBindingLookup>, catalog: ApiDeprecationCatalog) {
  const k = parser.SyntaxKind, text = (node: AstNode): string => node?.getText(source) ?? '';
  const decorators = (node: AstNode): string[] => (node?.modifiers ?? node?.decorators ?? [])
    .filter((m: AstNode) => m.kind === k.Decorator).map((m: AstNode) => text(m.expression).split('(')[0]);
  const hasModifier = (node: AstNode, kind: number | undefined): boolean =>
    kind !== undefined && (node?.modifiers ?? []).some((m: AstNode) => m.kind === kind);
  const report = (node: AstNode, id: string, title: string, titleEn: string, advice: string, adviceEn: string,
    confidence = 1) => analysis.node('arkts-contract', snapshot, source, node, id, 'structure', title, titleEn,
      `${advice} 来源：arkts-grammar-standards。`, `${adviceEn} Source: arkts-grammar-standards.`,
      `ArkTSLinter 1.1; AST-only; target API ${targetApi ?? 'unknown'}`, confidence);
  const seen = new Set<string>();
  const once = (node: AstNode, id: string, run: () => void) => {
    const key = `${id}:${node?.getStart(source)}`;
    if (seen.has(key)) return;
    seen.add(key);
    run();
  };
  const functionLike = new Set([k.FunctionDeclaration, k.MethodDeclaration, k.Constructor,
    k.ArrowFunction, k.FunctionExpression, k.GetAccessor, k.SetAccessor].filter((kind: number | undefined) => kind !== undefined));
  const nearestFunction = (node: AstNode): AstNode => {
    for (let p = node.parent; p; p = p.parent) if (functionLike.has(p.kind)) return p;
    return undefined;
  };
  const sdkVoidOverride = (node: AstNode): string | undefined => {
    if (node.kind !== k.MethodDeclaration || hasModifier(node, k.StaticKeyword)) return;
    const base = node.parent.heritageClauses?.find((c: AstNode) => c.token === k.ExtendsKeyword)?.types[0]?.expression;
    if (base?.kind !== k.Identifier) return;
    const decl = binding(base.text, base), named = decl?.kind === k.ImportSpecifier;
    const clause = named ? decl.parent.parent : decl;
    if (clause?.kind !== k.ImportClause || clause.isTypeOnly || decl.isTypeOnly) return;
    const spec = clause.parent.moduleSpecifier.text, imported = named && (decl.propertyName ?? decl.name).text;
    const module = named ? catalog.kitBindings.get(spec)?.get(imported) : spec;
    const actual = module && catalog.defaultVoidCallbacks.get(module);
    if (actual && (!named || actual.name === imported) && actual.methods.has(node.name.text))
      return `${actual.name}.${node.name.text}`;
  };
  analysis.checked('arkts-contract', snapshot.file);
  analysis.missing('arkts-contract', '仅做 AST 可判定的语法契约检查；类型推断、重载解析和跨文件语义未验证',
    'Only AST-decidable syntax contracts were checked; type inference, overload resolution and cross-file semantics were not verified');

  function visit(node: AstNode) {
    if (node.kind === k.AnyKeyword || node.kind === k.UnknownKeyword) once(node, 'ARKTS-NO-ANY-UNKNOWN', () => report(node,
      'ARKTS-NO-ANY-UNKNOWN', '显式使用 any/unknown', 'Explicit any/unknown type',
      '改用具体类型、联合类型或 Object；避免双重断言。', 'Use a concrete type, union or Object; avoid double assertions.'));
    if (node.kind === k.ObjectBindingPattern || node.kind === k.ArrayBindingPattern) once(node, 'ARKTS-NO-DESTRUCTURING', () => report(node,
      'ARKTS-NO-DESTRUCTURING', '使用了解构声明', 'Destructuring declaration',
      '改为逐字段赋值，保持显式类型和可读性。', 'Assign fields explicitly to keep types and intent clear.'));
    if (node.kind === k.FunctionExpression) once(node, 'ARKTS-NO-FUNC-EXPRESSION', () => report(node,
      'ARKTS-NO-FUNC-EXPRESSION', '函数表达式作为值使用', 'Function expression used as a value',
      '改用箭头函数；需要 this 时显式绑定。', 'Use an arrow function; bind this explicitly when needed.'));
    if (node.kind === k.FunctionDeclaration && nearestFunction(node)?.kind === k.FunctionDeclaration ||
      node.kind === k.FunctionDeclaration && nearestFunction(node)?.kind === k.MethodDeclaration ||
      node.kind === k.FunctionDeclaration && nearestFunction(node)?.kind === k.Constructor)
      once(node, 'ARKTS-NO-NESTED-FUNC', () => report(node.name ?? node, 'ARKTS-NO-NESTED-FUNC',
        '函数内声明了嵌套函数', 'Nested function declaration',
        '把函数提升到模块或类作用域，必要时用箭头函数。', 'Move the function to module or class scope; use an arrow function when appropriate.'));
    if ((node.kind === k.FunctionDeclaration || node.kind === k.MethodDeclaration) &&
      hasModifier(node, k.AsyncKeyword) && !node.type)
      once(node, 'ARKTS-ASYNC-RETURN-TYPE', () => {
        const callback = sdkVoidOverride(node);
        report(node.name ?? node, 'ARKTS-ASYNC-RETURN-TYPE',
          '建议明确 async 返回类型；缺少标注本身不证明签名错误', 'Consider an explicit async return type; omission is not a signature error',
          callback ? `${callback} 的 SDK 声明为 void。无需异步时可改为同步 void；确需异步时显式标注 Promise<T> 并核对回调契约。` :
            '按实际返回值标注 Promise<T> 或 Promise<void>；覆写须核对基类签名。签名不兼容以编译器诊断为准。',
          callback ? `The SDK declares ${callback} as void. Use synchronous void if no async work is needed; otherwise annotate Promise<T> and verify the callback contract.` :
            'Annotate Promise<T> or Promise<void> for the actual return value and check the base signature. Incompatibility requires compiler evidence.');
      });
    if (node.kind === k.Constructor) for (const parameter of node.parameters ?? []) {
      if ((parameter.modifiers ?? []).some((m: AstNode) => [k.PublicKeyword, k.PrivateKeyword, k.ProtectedKeyword, k.ReadonlyKeyword].includes(m.kind)))
        once(parameter, 'ARKTS-CTOR-PROP-DECL', () => report(parameter, 'ARKTS-CTOR-PROP-DECL',
          '构造函数使用了参数属性声明', 'Constructor parameter property',
          '改为显式字段声明并在构造函数中赋值。', 'Declare the field explicitly and assign it in the constructor.'));
    }
    if (node.kind === k.IndexSignature) once(node, 'ARKTS-INDEX-SIGNATURE', () => report(node,
      'ARKTS-INDEX-SIGNATURE', '使用了索引签名', 'Index signature declaration',
      '改用 Record<K, V> 或具名接口。', 'Use Record<K, V> or a named interface.'));
    if (node.kind === k.IntersectionType) once(node, 'ARKTS-INTERSECTION-TYPE', () => report(node,
      'ARKTS-INTERSECTION-TYPE', '使用了交叉类型', 'Intersection type',
      '改用接口继承组合类型。', 'Use interface inheritance instead.'));
    if (node.kind === k.TypeReference) {
      const name = text(node.typeName);
      if (unsupportedUtility.has(name)) once(node, 'ARKTS-UNSUPPORTED-UTILITY-TYPE', () => report(node.typeName,
        'ARKTS-UNSUPPORTED-UTILITY-TYPE', `使用了不支持的 TypeScript 工具类型 ${name}`,
        `Unsupported TypeScript utility type ${name}`,
        '仅使用 Partial、Required、Readonly、Record；其余改写为具名类型。',
        'Use only Partial, Required, Readonly and Record; rewrite the rest as named types.'));
    }
    if (node.kind === k.StructDeclaration) {
      const names = decorators(node), component = names.includes('Component') || names.includes('ComponentV2');
      if (component && !(node.members ?? []).some((m: AstNode) => m.kind === k.MethodDeclaration && text(m.name) === 'build'))
        once(node, 'ARKTS-COMPONENT-BUILD', () => report(node.name ?? node, 'ARKTS-COMPONENT-BUILD',
          '组件 struct 缺少 build 方法', 'Component struct lacks build()',
          '为 @Component/@ComponentV2 struct 添加 build 方法。', 'Add build() to the @Component/@ComponentV2 struct.'));
      if (names.includes('Entry') && !component)
        once(node, 'ARKTS-ENTRY-DECORATOR', () => report(node.name ?? node, 'ARKTS-ENTRY-DECORATOR',
          '@Entry 未与 @Component 组合', '@Entry is not combined with @Component',
          '入口页面应同时使用 @Entry 与 @Component/@ComponentV2。', 'Entry pages should use @Entry with @Component/@ComponentV2.'));
    }
    if (node.kind === k.ThisKeyword) {
      const fn = nearestFunction(node);
      if (fn && (fn.kind === k.FunctionDeclaration ||
        fn.kind === k.MethodDeclaration && hasModifier(fn, k.StaticKeyword)))
        once(node, 'ARKTS-STATIC-THIS', () => report(node, 'ARKTS-STATIC-THIS',
          '静态或独立函数中使用了 this', 'this used in a static or standalone function',
          '改用类名访问静态成员，或把需要的值作为参数传入。', 'Use the class name for static members or pass the value as a parameter.'));
    }
  }
  for (const node of preorder) visit(node);
}
