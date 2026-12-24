import type { TextSnapshot } from '@quallens/contracts';
import type { ArkParser, AstNode } from './parser.js';
import type { QualityAnalysis } from './quality-analysis.js';

const workerSource = 'arkts-concurrency-taskpool-worker-skill/text/03-worker-rules.md';
const taskpoolSource = 'arkts-concurrency-taskpool-worker-skill/text/02-taskpool-rules.md';
const boundarySource = 'arkts-concurrency-taskpool-worker-skill/text/07-boundaries.md';

/**
 * Conservative AST-only concurrency review.
 *
 * These rules describe source-level ownership and thread-boundary risks. They
 * do not prove that a task is actually long-running, that a worker is still
 * alive, or that a loop creates unbounded concurrency at runtime.
 */
export function analyzeConcurrencyAst(analysis: QualityAnalysis, parser: ArkParser, source: AstNode, snapshot: TextSnapshot,
  all: readonly AstNode[]) {
  const k = parser.SyntaxKind, text = (node: AstNode): string => node?.getText(source) ?? '';
  const decorators = (node: AstNode): string[] => [...(node?.modifiers ?? []), ...(node?.decorators ?? []),
    ...(node?.illegalDecorators ?? [])].filter(m => m.kind === k.Decorator).map(m => text(m.expression).split('(')[0]);
  const report = (node: AstNode, id: string, title: string, titleEn: string, advice: string, adviceEn: string,
    sourceName: string, confidence = 0.75) =>
    analysis.node('concurrency', snapshot, source, node, id, 'structure', title, titleEn,
      `${advice} 来源：${sourceName}。`, `${adviceEn} Source: ${sourceName}.`,
      'ArkTS concurrency; AST-only; runtime scheduling and cross-file ownership require review', confidence);

  // Worker construction and termination in the same file. A missing terminate()
  // is a candidate because teardown may live in another module.
  const workers: { node: AstNode; binding?: AstNode }[] = [];
  let locals: Map<AstNode, Map<string, AstNode>> | undefined;
  function indexLocals() {
    const scopes = new Set([k.Block, k.SourceFile, k.ModuleBlock, k.CaseBlock, k.ForStatement, k.ForInStatement, k.ForOfStatement]);
    const index = new Map<AstNode, Map<string, AstNode>>();
    for (const node of all) {
      if ((node.kind !== k.VariableDeclaration && node.kind !== k.Parameter && node.kind !== k.BindingElement) ||
        node.name?.kind !== k.Identifier) continue;
      let scope = node.parent;
      // 参数属于函数而非函数外的块；其余局部声明使用最近的词法作用域。
      if (node.kind !== k.Parameter) while (scope && !scopes.has(scope.kind) && scope.kind !== k.Parameter) scope = scope.parent;
      if (scope?.kind === k.Parameter) scope = scope.parent;
      if (!scope) continue;
      const declarations = index.get(scope) ?? new Map<string, AstNode>();
      declarations.set(text(node.name), node);
      index.set(scope, declarations);
    }
    return index;
  }
  const fieldOf = (receiver: AstNode): AstNode => {
    for (let owner = receiver.parent; owner; owner = owner.parent) {
      if ([k.FunctionDeclaration, k.FunctionExpression].includes(owner.kind)) return;
      if ([k.StructDeclaration, k.ClassDeclaration, k.ClassExpression].includes(owner.kind))
        return owner.members?.find((member: AstNode) =>
          member.kind === k.PropertyDeclaration && text(member.name) === text(receiver.name));
    }
  };
  const bindingOf = (receiver: AstNode): AstNode => {
    if (receiver?.kind === k.PropertyAccessExpression && receiver.expression?.kind === k.ThisKeyword) return fieldOf(receiver);
    if (receiver?.kind !== k.Identifier) return;
    const declarations = locals ??= indexLocals();
    const name = text(receiver);
    for (let scope = receiver.parent; scope; scope = scope.parent) {
      const declaration = declarations.get(scope)?.get(name);
      if (declaration) return declaration;
    }
  };
  for (const node of all) {
    if (node.kind === k.NewExpression) {
      const expression = node.expression;
      const created = expression?.kind === k.PropertyAccessExpression ? text(expression.name) : text(expression);
      if (!['ThreadWorker', 'Worker'].includes(created)) continue;
      const parent = node.parent;
      const binding = [k.PropertyDeclaration, k.VariableDeclaration].includes(parent?.kind) && parent.initializer === node ? parent :
        parent?.kind === k.BinaryExpression && parent.operatorToken?.kind === k.EqualsToken && parent.right === node ?
          bindingOf(parent.left) : undefined;
      workers.push({ node, binding });
    }
  }
  // 只有当前文件创建过 Worker，终止调用及其局部绑定才影响诊断。
  const terminated = workers.length ? new Set<AstNode>() : undefined;
  if (terminated) for (const node of all) {
    if (node.kind === k.CallExpression && node.expression?.kind === k.PropertyAccessExpression &&
      text(node.expression.name) === 'terminate') {
      const binding = bindingOf(node.expression.expression);
      if (binding) terminated.add(binding);
    }
  }
  for (const worker of workers) {
    if (worker.binding && terminated?.has(worker.binding)) continue;
    report(worker.node, 'ARKUI-WORKER-NOT-TERMINATED',
      '创建 Worker 后未见 terminate() 调用', 'Worker is created without a visible terminate() call',
      '在页面销毁或任务结束时终止 Worker；静态扫描不能证明所有分支都会执行清理',
      'Terminate the worker on page destruction or task completion; static analysis cannot prove every branch cleans up.',
      workerSource, 0.7);
  }

  // A worker entry file must not import or declare UI state. The marker is
  // workerPort / postMessage together with a component or build() in the file.
  const workerPort = all.find(node => node.kind === k.Identifier && text(node) === 'workerPort');
  if (workerPort && all.some(node => (node.kind === k.StructDeclaration &&
    decorators(node).some(d => d === 'Component' || d === 'ComponentV2')) ||
    (node.kind === k.MethodDeclaration && text(node.name) === 'build')))
    report(workerPort, 'ARKUI-WORKER-UI-CODE',
      'Worker 文件同时包含 workerPort 与 UI 组件/状态代码', 'A worker file also declares workerPort and UI component code',
      '将 Worker 入口拆成纯并发文件，避免间接引入 UI 状态装饰器或状态变量',
      'Split the worker entry into a pure concurrency file; avoid importing UI state decorators or state variables.',
      boundarySource, 0.8);

  // @Concurrent functions cannot capture the component instance.
  for (const node of all) {
    if (node.kind !== k.FunctionDeclaration || !decorators(node).includes('Concurrent')) continue;
    let captures = false;
    const visit = (child: AstNode) => {
      if (!child || [k.FunctionExpression, k.FunctionDeclaration, k.ClassDeclaration, k.StructDeclaration].includes(child.kind)) return;
      if (child.kind === k.ThisKeyword) captures = true;
      parser.forEachChild(child, visit);
    };
    visit(node.body);
    if (captures)
      report(node.name ?? node, 'ARKUI-CONCURRENT-THIS',
        '@Concurrent 函数捕获了 this', '@Concurrent function captures this',
        '把需要的值作为参数传入；并发函数不能依赖组件实例或 UI 状态',
        'Pass required values as parameters; a concurrent function must not depend on the component instance or UI state.',
        taskpoolSource, 0.9);
  }

  // TaskPool dispatch inside a loop or list renderer is a candidate for
  // unbounded task creation. The rule does not estimate the actual task count.
  const taskpoolBindings = new Set<string>();
  for (const statement of source.statements ?? []) {
    if (statement.kind !== k.ImportDeclaration) continue;
    const module = statement.moduleSpecifier?.text, clause = statement.importClause;
    if (module === '@ohos.taskpool' && clause?.name) taskpoolBindings.add(text(clause.name));
    if (module === '@kit.ArkTS') for (const binding of clause?.namedBindings?.elements ?? [])
      if (text(binding.propertyName ?? binding.name) === 'taskpool') taskpoolBindings.add(text(binding.name));
  }
  const loop = (node: AstNode): boolean => {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if ([k.ForStatement, k.ForInStatement, k.ForOfStatement, k.WhileStatement, k.DoStatement].includes(parent.kind)) return true;
      if (parent.kind === k.CallExpression && parent.expression?.kind === k.Identifier &&
        ['ForEach', 'LazyForEach', 'Repeat'].includes(text(parent.expression))) return true;
      if ([k.FunctionDeclaration, k.MethodDeclaration, k.ArrowFunction, k.FunctionExpression, k.StructDeclaration].includes(parent.kind)) {
        // The arrow callback of a list renderer is itself the loop body.
        const owner = parent.parent;
        if (parent.kind === k.ArrowFunction && owner?.kind === k.CallExpression &&
          owner.expression?.kind === k.Identifier && ['ForEach', 'LazyForEach', 'Repeat'].includes(text(owner.expression))) return true;
        return false;
      }
    }
    return false;
  };
  if (taskpoolBindings.size) for (const node of all) {
    if (node.kind !== k.CallExpression || node.expression?.kind !== k.PropertyAccessExpression) continue;
    const receiver = node.expression.expression, method = text(node.expression.name);
    if (method !== 'execute' || receiver?.kind !== k.Identifier || !taskpoolBindings.has(text(receiver))) continue;
    if (!loop(node)) continue;
    report(node, 'ARKUI-TASKPOOL-IN-LOOP',
      '循环或列表渲染中直接派发 TaskPool 任务', 'TaskPool dispatch occurs inside a loop or list renderer',
      '限制并发数量或改为批量任务；静态规则不能证明实际任务数与线程池容量',
      'Bound concurrency or dispatch a batched task; static analysis cannot prove the actual task count or pool capacity.',
      taskpoolSource, 0.65);
  }

  analysis.checked('concurrency', snapshot.file);
}
