import type { TextSnapshot } from '@quallens/contracts';
import type { ArkParser, AstNode } from './parser.js';
import type { QualityAnalysis } from './quality-analysis.js';
import type { QualitySdk } from './quality-sdk.js';

const reactive = new Set(['Local', 'Param', 'Provider', 'Consumer', 'State', 'Prop', 'Link', 'ObjectLink',
  'StorageLink', 'StorageProp', 'Provide', 'Consume']);
const animationMethods = new Set(['animateTo', 'animateToImmediately', 'keyframeAnimateTo']);

/** Local ownership evidence only: no inferred call graph, heap retention or frame duration. */
export function analyzeLifecycleAst(analysis: QualityAnalysis, parser: ArkParser, source: AstNode,
  snapshot: TextSnapshot, sdk: QualitySdk, uiRoot: (n: AstNode) => AstNode, structOf: (n: AstNode) => AstNode,
  local: ReadonlySet<string>, preorder: readonly AstNode[]) {
  const k = parser.SyntaxKind, text = (n: AstNode): string => n?.getText(source) ?? '';
  const decorators = (n: AstNode): string[] => [...(n?.modifiers ?? []), ...(n?.decorators ?? []), ...(n?.illegalDecorators ?? [])]
    .filter(m => m.kind === k.Decorator).map(m => text(m.expression).split('(')[0]);
  const walk = (n: AstNode, fn: (n: AstNode) => void) => {
    const visit = (child: AstNode) => { if (child) { fn(child); parser.forEachChild(child, visit); } };
    visit(n);
  };
  const component = (n: AstNode) => decorators(n).some(d => d === 'Component' || d === 'ComponentV2');
  const field = (owner: AstNode, name: string): AstNode =>
    owner?.members?.find((m: AstNode) => m.kind === k.PropertyDeclaration && text(m.name) === name);
  const thisField = (n: AstNode): string | undefined =>
    n?.kind === k.PropertyAccessExpression && n.expression?.kind === k.ThisKeyword ? text(n.name) : undefined;
  const capturesThis = (n: AstNode): boolean => {
    let captures = false;
    const visit = (child: AstNode) => {
      if (!child || [k.FunctionExpression, k.FunctionDeclaration, k.ClassDeclaration].includes(child.kind)) return;
      if (child.kind === k.ThisKeyword) captures = true;
      parser.forEachChild(child, visit);
    };
    visit(n); return captures;
  };
  const shadowed = (name: string, n: AstNode) => {
    for (let p = n.parent; p; p = p.parent) {
      if (p.parameters?.some((a: AstNode) => text(a.name) === name) ||
        p.statements?.some((s: AstNode) => s.kind === k.VariableStatement &&
          s.declarationList.declarations.some((d: AstNode) => text(d.name) === name))) return true;
    }
    return false;
  };
  const report = (n: AstNode, id: string, title: string, en: string, advice: string, adviceEn: string, sourceName: string,
    dimension: 'page-performance' | 'component-spec' | 'state-granularity' = 'component-spec') =>
    analysis.node(dimension, snapshot, source, n, id, dimension === 'state-granularity' ? 'state' : 'structure',
      title, en, `${advice} 来源：${sourceName}。`, `${adviceEn} Source: ${sourceName}.`,
      'ArkUI V1/V2; local static evidence; runtime and cross-file ownership require review', 0.8);
  const apiSource = 'official/best-practices/bpta-stability-coding-standard-api.md';
  const memorySource = 'hmos-memleak-analysis/references/HarmonyOS_App_MemoryLeak_Specifications_arkts_js_api.md';
  const lifecycleSource = 'hmos-arkui-knowledge-retriever/references/knowledges/01-basics/arkts-page-custom-components-lifecycle.md';
  const animation = (n: AstNode): boolean => {
    if (n.kind !== k.CallExpression) return false;
    const e = n.expression;
    if (e.kind === k.Identifier) {
      const name = text(e);
      return animationMethods.has(name) && !local.has(name) && !shadowed(name, n);
    }
    const receiver = e.expression;
    return e.kind === k.PropertyAccessExpression && animationMethods.has(text(e.name)) &&
      receiver?.kind === k.CallExpression && text(receiver.expression) === 'this.getUIContext' && !receiver.arguments.length;
  };
  const emitter = new Set<string>();
  for (const statement of source.statements ?? []) {
    if (statement.kind !== k.ImportDeclaration) continue;
    const module = statement.moduleSpecifier?.text, clause = statement.importClause;
    if (module === '@ohos.events.emitter' && clause?.name) emitter.add(text(clause.name));
    if (module === '@kit.BasicServicesKit') for (const binding of clause?.namedBindings?.elements ?? [])
      if (text(binding.propertyName ?? binding.name) === 'emitter') emitter.add(text(binding.name));
  }
  // Only expand direct this.method() calls in teardown. Presence is not proof that every control path releases.
  const cleanup = (owner: AstNode, timer?: string): AstNode[] => {
    const seen = new Set<AstNode>(), calls: AstNode[] = [];
    const visit = (n: AstNode) => {
      if (!n || seen.has(n) || [k.ArrowFunction, k.FunctionExpression].includes(n.kind)) return;
      seen.add(n);
      if (timer && n.kind === k.IfStatement) {
        const cond = n.expression;
        if (thisField(cond.left) === timer && ['>=', '!==', '!='].includes(text(cond.operatorToken)) &&
          ['0', '-1', 'undefined'].includes(text(cond.right))) visit(n.thenStatement);
        return;
      }
      if (n.kind === k.CallExpression) {
        calls.push(n);
        const name = thisField(n.expression);
        if (name) {
          const method = owner.members.find((m: AstNode) => m.kind === k.MethodDeclaration && text(m.name) === name);
          if (method && seen.size < 10000) visit(method.body);
        }
      }
      parser.forEachChild(n, visit);
    };
    visit(owner.members.find((m: AstNode) => text(m.name) === 'aboutToDisappear')?.body);
    return calls;
  };
  // 仅接受同一块内紧随常量声明的直接转存，条件赋值或转存前退出均需复核。
  const intervalField = (call: AstNode): string | undefined => {
    const parent = call.parent;
    if (parent?.kind === k.BinaryExpression && parent.right === call && parent.operatorToken.kind === k.EqualsToken)
      return thisField(parent.left);
    if (parent?.kind === k.PropertyDeclaration) return text(parent.name);
    if (parent?.kind !== k.VariableDeclaration || parent.initializer !== call || parent.name.kind !== k.Identifier) return;
    const list = parent.parent, statement = list?.parent, block = statement?.parent;
    if (!block?.statements || list.declarations?.length !== 1 || !/^const\s/.test(text(list))) return;
    const next = block.statements[block.statements.indexOf(statement) + 1]?.expression;
    if (next?.kind === k.BinaryExpression && next.operatorToken.kind === k.EqualsToken &&
      next.right.kind === k.Identifier && text(next.right) === text(parent.name)) return thisField(next.left);
    return;
  };
  const teardown = new Map<AstNode, AstNode[]>(), layoutFields = new Map<AstNode, Set<string>>();
  const teardownCalls = (owner: AstNode): AstNode[] => {
    const existing = teardown.get(owner);
    if (existing) return existing;
    const calls = cleanup(owner);
    teardown.set(owner, calls);
    return calls;
  };
  preorder.forEach(n => {
    if (n.kind === k.CallExpression && n.expression?.kind === k.PropertyAccessExpression &&
      ['width', 'height', 'size', 'padding', 'margin', 'position', 'offset'].includes(text(n.expression.name)) && uiRoot(n)) {
      const owner = structOf(n);
      const fields = layoutFields.get(owner) ?? new Set<string>();
      for (const arg of n.arguments) walk(arg, child => { const name = thisField(child); if (name) fields.add(name); });
      layoutFields.set(owner, fields);
    }
  });
  const eventKey = (n: AstNode, owner: AstNode): string => {
    const initial = thisField(n) ? field(owner, thisField(n)!)?.initializer : undefined;
    if (initial) n = initial;
    if (n?.kind === k.ObjectLiteralExpression) n = n.properties.find((p: AstNode) => text(p.name) === 'eventId')?.initializer;
    return n && [k.StringLiteral, k.NumericLiteral].includes(n.kind) ? `${n.kind}:${n.text}` : '';
  };
  preorder.forEach(n => {
    // 遍历保留原顺序；只有可能命中本规则的语法节点才查询组件归属。
    if (n.kind !== k.MethodDeclaration && n.kind !== k.BinaryExpression &&
      n.kind !== k.PrefixUnaryExpression && n.kind !== k.PostfixUnaryExpression &&
      n.kind !== k.CallExpression && n.kind !== k.EtsComponentExpression) return;
    const owner = structOf(n);
    if (n.kind === k.MethodDeclaration && text(n.name) === 'aboutToDisappear' && component(owner) &&
      n.modifiers?.some((m: AstNode) => m.kind === k.AsyncKeyword))
      report(n.name, 'ARKUI-DISAPPEAR-ASYNC', '销毁生命周期使用 async，闭包可能延长组件存活',
        'Async teardown may extend component lifetime', '将异步业务移到有明确取消和所有权的服务，销毁时同步解除引用。',
        'Move async work to an owner with cancellation and synchronously release references at teardown.', lifecycleSource);
    const assigned = n.kind === k.BinaryExpression && n.operatorToken.kind >= k.FirstAssignment &&
      n.operatorToken.kind <= k.LastAssignment ? n.left : (n.kind === k.PrefixUnaryExpression || n.kind === k.PostfixUnaryExpression) &&
      (n.operator === k.PlusPlusToken || n.operator === k.MinusMinusToken) ? n.operand : undefined;
    const property = thisField(assigned), state = property && decorators(field(owner, property)).some(d => reactive.has(d));
    if (state && component(owner)) {
      let method: AstNode, animated = false, callbackDepth = 0;
      for (let p = n.parent; p && p !== owner; p = p.parent) {
        if (animation(p) && callbackDepth === 1 && p.arguments?.[1]?.kind === k.ArrowFunction) animated = true;
        if ([k.ArrowFunction, k.FunctionExpression].includes(p.kind)) callbackDepth++;
        if (p.kind === k.MethodDeclaration) { method = p; break; }
      }
      if (method && text(method.name) === 'aboutToDisappear' && callbackDepth === 0)
        report(n, 'ARKUI-DISAPPEAR-STATE-WRITE', '销毁生命周期直接修改响应式状态', 'Reactive state changes during teardown',
          '销毁时仅释放资源；将状态变化放在组件仍有效的事件中。', 'Release resources at teardown; change state while the component is live.',
          lifecycleSource, 'state-granularity');
      if (animated && layoutFields.get(owner)?.has(property!))
        report(n, 'ARKUI-ANIMATION-LAYOUT', '动画闭包修改布局属性依赖的状态，可能增加测量与布局',
          'Animation changes state consumed by layout attributes',
          '仅视觉变化时评估 scale/translate；保持布局语义，用同场景 Trace 比较。', 'Consider scale/translate for visual changes, preserve layout semantics and compare Trace.',
          'official/best-practices/bpta-animation-frame.md', 'page-performance');
    }
    if (animation(n) && component(owner)) {
      let method: AstNode;
      for (let p = n.parent; p && p !== owner; p = p.parent) {
        if ([k.ArrowFunction, k.FunctionExpression].includes(p.kind)) break;
        if (p.kind === k.MethodDeclaration) { method = p; break; }
      }
      if (method && ['aboutToAppear', 'aboutToDisappear'].includes(text(method.name)))
        report(n, 'ARKUI-LIFECYCLE-ANIMATION', '创建/销毁生命周期直接调用动画，组件时机不适合',
          'Animation is called during appearance or teardown', '在组件已经创建且仍有效的事件中调用动画。',
          'Animate from an event after component creation and before teardown.', apiSource);
    }
    if (n.kind === k.CallExpression) {
      const callee = n.expression;
      if (callee?.kind === k.Identifier && text(callee) === 'setInterval' && component(owner) &&
        !local.has('setInterval') && !shadowed('setInterval', n) && capturesThis(n.arguments?.[0])) {
        const handle = intervalField(n);
        let statement = n;
        while (statement.parent && !statement.parent.statements) statement = statement.parent;
        const block = statement.parent?.statements ?? [];
        let overwritten = false;
        for (const next of block.slice(block.indexOf(statement) + 1)) {
          const expr = next.expression;
          if (text(expr?.expression) === 'clearInterval' && thisField(expr.arguments?.[0]) === handle &&
            !local.has('clearInterval') && !shadowed('clearInterval', expr)) break;
          const registration = next.declarationList?.declarations?.[0]?.initializer ?? expr?.right;
          if (handle && registration?.kind === k.CallExpression && text(registration.expression) === 'setInterval' &&
            intervalField(registration) === handle) {
            overwritten = true; break;
          }
        }
        if (!handle || overwritten || !cleanup(owner, handle).some(call => text(call.expression) === 'clearInterval' &&
          !local.has('clearInterval') && !shadowed('clearInterval', call) && thisField(call.arguments?.[0]) === handle))
          report(n, 'ARKUI-INTERVAL-NOT-CLEARED', '周期定时器捕获组件，销毁路径未见同句柄清理',
            'A timer captures the component without matching teardown cleanup',
            '保存句柄并在 aboutToDisappear 配对 clearInterval；核对异常分支和重复注册。', 'Retain the handle and clear it at teardown; review exceptions and repeated registration.',
            memorySource, 'page-performance');
      }
      if (emitter.size && callee?.kind === k.PropertyAccessExpression && text(callee.name) === 'on' &&
        emitter.has(text(callee.expression)) && component(owner) && !shadowed(text(callee.expression), n)) {
        const cb = n.arguments?.[1], cbField = thisField(cb), key = eventKey(n.arguments?.[0], owner);
        if (key && capturesThis(cbField ? field(owner, cbField)?.initializer : cb) && !teardownCalls(owner).some(call =>
          text(call.expression) === `${text(n.expression.expression)}.off` && !shadowed(text(n.expression.expression), call) &&
          eventKey(call.arguments?.[0], owner) === key &&
          (call.arguments.length === 1 || !!cbField && thisField(call.arguments[1]) === cbField)))
          report(n, 'ARKUI-EMITTER-NOT-RELEASED', 'Emitter 回调捕获组件，销毁路径未见配对取消订阅',
            'Emitter captures the component without matching unsubscription',
            '按相同 eventId 和回调身份取消订阅，避免新匿名函数无法配对。', 'Unsubscribe with the same event ID and callback identity.',
            memorySource, 'page-performance');
      }
    }
    const root = uiRoot(n);
    if (root !== n || text(root?.expression) !== 'Image' || sdk.supports('Image', 'sourceSize') !== true) return;
    let attr = n;
    const attrs = new Map<string, AstNode>();
    while (attr.parent?.kind === k.PropertyAccessExpression && attr.parent.expression === attr && attr.parent.parent?.kind === k.CallExpression) {
      attr = attr.parent.parent; attrs.set(text(attr.expression.name), attr);
    }
    const image = n.arguments?.[0], literal = image?.kind === k.StringLiteral ? image :
      image?.kind === k.CallExpression && text(image.expression) === '$rawfile' && !local.has('$rawfile') ? image.arguments?.[0] : undefined;
    if (literal?.kind === k.StringLiteral && /\.(?:png|jpe?g|webp|bmp|gif)(?:[?#].*)?$/i.test(literal.text) &&
      !attrs.has('sourceSize') && attrs.get('autoResize')?.arguments?.[0]?.kind !== k.TrueKeyword) {
      const finding = report(n, 'ARKUI-IMAGE-DECODE-SIZE', '位图未明确启用解码缩放，需核对大图内存',
        'Decode resizing is not confirmed for this bitmap source',
        '根据真实尺寸与清晰度评估 sourceSize/autoResize；未读取图片尺寸，不认定已经超限。当前 SDK 属性名为 autoResize。',
        'Review sourceSize/autoResize against actual size and quality; image dimensions and excessive memory are not established.',
        apiSource, 'page-performance');
      if (finding && !attrs.has('autoResize')) {
        const end = n.getEnd();
        finding.fixCapability = 'safe-local';
        finding.fixPlan = { file: snapshot.file, revision: snapshot.revision, contentHash: snapshot.contentHash,
          edits: [{ start: end, end, expectedText: '', newText: '.autoResize(true)' }] };
        finding.suggestion += ' 预览：在图片调用后追加 .autoResize(true)。';
      }
    }
  });
  analysis.missing('page-performance', '资源释放检查仅覆盖当前组件、字面量事件及直接清理方法；配对出现不证明所有分支均释放',
    'Cleanup checks cover local components, literal event IDs and direct teardown calls only; a matching call does not prove all-path cleanup');
}
