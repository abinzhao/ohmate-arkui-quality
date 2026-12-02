import type { TextSnapshot } from '@quallens/contracts';
import type { ArkParser, AstNode } from './parser.js';
import type { QualityAnalysis } from './quality-analysis.js';
import type { QualitySdk } from './quality-sdk.js';
import { sourceNames } from './quality-sdk.js';

/**
 * Local lifecycle ownership checks. A matching cleanup call is not proof that
 * every control path releases, and a missing one is a lead rather than a
 * confirmed leak. NAPI reference pairing is handled separately for C/C++.
 */
export function analyzeLeakAst(analysis: QualityAnalysis, parser: ArkParser, source: AstNode,
  snapshot: TextSnapshot, sdk: QualitySdk, structOf: (n: AstNode) => AstNode) {
  const k = parser.SyntaxKind, text = (n: AstNode): string => n?.getText(source) ?? '';
  const { local } = sourceNames(parser, source);
  const decorators = (n: AstNode): string[] => [...(n?.modifiers ?? []), ...(n?.decorators ?? []), ...(n?.illegalDecorators ?? [])]
    .filter(m => m.kind === k.Decorator).map(m => text(m.expression).split('(')[0]);
  const component = (n: AstNode) => decorators(n).some(d => d === 'Component' || d === 'ComponentV2' || d === 'Entry');
  const thisField = (n: AstNode): string | undefined =>
    n?.kind === k.PropertyAccessExpression && n.expression?.kind === k.ThisKeyword ? text(n.name) : undefined;
  const stringLiteral = (n: AstNode): string | undefined =>
    n?.kind === k.StringLiteral ? n.text : undefined;
  const capturesThis = (n: AstNode): boolean => {
    let captures = false;
    const visit = (child: AstNode) => {
      if (!child || [k.FunctionDeclaration, k.ClassDeclaration].includes(child.kind)) return;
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
  const field = (owner: AstNode, name: string): AstNode =>
    owner?.members?.find((m: AstNode) => m.kind === k.PropertyDeclaration && text(m.name) === name);
  const fieldCallback = (owner: AstNode, n: AstNode): AstNode => {
    const name = thisField(n);
    return name ? field(owner, name)?.initializer : n;
  };
  const report = (n: AstNode, id: string, title: string, en: string, advice: string, adviceEn: string,
    sourceName: string, confidence = 0.7) =>
    analysis.node('leak-lifecycle', snapshot, source, n, id, 'structure', title, en,
      `${advice} 来源：${sourceName}。`, `${adviceEn} Source: ${sourceName}.`,
      'ArkUI V1/V2; local static evidence; a missing cleanup call is a lead, not a confirmed leak', confidence);
  const memorySource = 'hmos-memleak-analysis/references/HarmonyOS_App_MemoryLeak_Specifications_arkts_js_api.md';
  // Direct and one-level this.method() teardown calls, same bounded policy as lifecycle rules.
  const teardownCalls = (owner: AstNode): AstNode[] => {
    const seen = new Set<AstNode>(), calls: AstNode[] = [];
    const visit = (n: AstNode) => {
      if (!n || seen.has(n) || [k.ArrowFunction, k.FunctionExpression].includes(n.kind)) return;
      seen.add(n);
      if (n.kind === k.CallExpression) {
        calls.push(n);
        const name = thisField(n.expression);
        if (name) {
          const method = owner.members?.find((m: AstNode) => m.kind === k.MethodDeclaration && text(m.name) === name);
          if (method && seen.size < 10000) visit(method.body);
        }
      }
      parser.forEachChild(n, visit);
    };
    for (const name of ['aboutToDisappear', 'onPageHide', 'onDisappear'])
      for (const method of owner.members?.filter((m: AstNode) => m.kind === k.MethodDeclaration && text(m.name) === name) ?? [])
        visit(method.body);
    return calls;
  };
  const walk = (n: AstNode, fn: (n: AstNode) => void) => {
    if (!n) return;
    fn(n); parser.forEachChild(n, child => walk(child, fn));
  };
  const teardown = new Map<AstNode, AstNode[]>();
  for (const statement of source.statements ?? [])
    if (statement.kind === k.StructDeclaration && component(statement)) teardown.set(statement, teardownCalls(statement));
  const appStorageDeletes = new Set<string>();
  walk(source, child => {
    if (child.kind === k.CallExpression && child.expression?.kind === k.PropertyAccessExpression &&
      text(child.expression.expression) === 'AppStorage' && text(child.expression.name) === 'delete') {
      const key = stringLiteral(child.arguments?.[0]);
      if (key) appStorageDeletes.add(key);
    }
  });
  analysis.checked('leak-lifecycle', snapshot.file);
  analysis.missing('leak-lifecycle', '仅检查当前文件内直接出现的监听、定时器和 AppStorage 写入；跨文件复用、动态事件名与所有分支释放未验证',
    'Only direct listeners, timers and AppStorage writes in this file were checked; cross-file reuse, dynamic event names and all-path release were not verified');
  walk(source, n => {
    const owner = structOf(n);
    if (!owner || !component(owner)) return;
    const calls = teardown.get(owner) ?? [];
    if (n.kind === k.CallExpression && n.expression?.kind === k.PropertyAccessExpression) {
      const method = text(n.expression.name), receiver = text(n.expression.expression);
      if (method === 'on' && /eventHub|event_hub|listener|observer|subscription/i.test(receiver) &&
        !/emitter/i.test(receiver) && !shadowed(receiver, n)) {
        const event = stringLiteral(n.arguments?.[0]), callback = n.arguments?.[1];
        if (event && callback && capturesThis(fieldCallback(owner, callback)) &&
          !calls.some(call => text(call.expression) === `${receiver}.off` &&
            stringLiteral(call.arguments?.[0]) === event)) {
          report(n, 'ARKUI-LISTENER-NOT-OFF', '事件监听在销毁路径未见同事件注销',
            'An event listener has no matching off() on teardown',
            '核对 this 捕获的监听是否在 aboutToDisappear/onPageHide 用相同事件名与回调身份注销；重复注册也会累积引用。',
            'Verify teardown unsubscribes the same event and callback identity; repeated registration also retains references.',
            memorySource);
        }
      }
    }
    if (n.kind === k.CallExpression && text(n.expression) === 'setTimeout' &&
      !local.has('setTimeout') && !shadowed('setTimeout', n) && capturesThis(n.arguments?.[0])) {
      const handle = n.parent?.kind === k.BinaryExpression ? thisField(n.parent.left) :
        n.parent?.kind === k.PropertyDeclaration ? text(n.parent.name) : undefined;
      if (!handle || !calls.some(call => text(call.expression) === 'clearTimeout' &&
        !local.has('clearTimeout') && !shadowed('clearTimeout', call) && thisField(call.arguments?.[0]) === handle)) {
        report(n, 'ARKUI-TIMEOUT-NOT-CLEARED', '延时任务捕获组件，销毁路径未见同句柄取消',
          'A delayed task captures the component without matching cancellation',
          '保存 setTimeout 句柄并在销毁路径 clearTimeout；异步回调执行前核对组件是否仍有效。',
          'Retain the setTimeout handle and clear it at teardown; check component liveness before the callback runs.',
          memorySource);
      }
    }
    if (n.kind === k.CallExpression && n.expression?.kind === k.PropertyAccessExpression &&
      text(n.expression.expression) === 'AppStorage' && ['setOrCreate', 'set'].includes(text(n.expression.name)) &&
      !shadowed('AppStorage', n)) {
      const key = stringLiteral(n.arguments?.[0]);
      if (!key || appStorageDeletes.has(key)) return;
      report(n, 'ARKUI-APPSTORAGE-NO-DELETE', 'AppStorage 写入未在同一文件看到删除',
        'An AppStorage entry has no delete() in this file',
        '确认该键是否为长生命周期状态；仅页面或会话使用的大对象应在结束路径 AppStorage.delete，避免全局持有。',
        'Confirm the key is long-lived; page/session objects should be deleted to avoid global retention.',
        memorySource, 0.6);
    }
  });
}
