import type { TextSnapshot } from '@quallens/contracts';
import type { ArkParser, AstNode } from './parser.js';
import type { QualityAnalysis } from './quality-analysis.js';
import type { QualitySdk } from './quality-sdk.js';

const containers = new Set(['List', 'Grid', 'WaterFlow']);
const allowedChildren: Record<string, Set<string>> = {
  List: new Set(['ListItem', 'ListItemGroup', 'ForEach', 'LazyForEach', 'Repeat']),
  Grid: new Set(['GridItem', 'ForEach', 'LazyForEach', 'Repeat']),
  WaterFlow: new Set(['FlowItem', 'ForEach', 'LazyForEach', 'Repeat'])
};

/** ArkUI rendering/list/state checks derived from rendering-control and scrollable-component skills. */
export function analyzeArkuiExtraAst(analysis: QualityAnalysis, parser: ArkParser, source: AstNode,
  snapshot: TextSnapshot, sdk: QualitySdk, uiRoot: (node: AstNode) => AstNode,
  renders: (node: AstNode, callbacks?: boolean) => boolean, structOf: (node: AstNode) => AstNode,
  preorder: readonly AstNode[], shadowed: (name: string, node: AstNode) => boolean) {
  const k = parser.SyntaxKind, text = (node: AstNode): string => node?.getText(source) ?? '';
  const decorators = (node: AstNode): string[] => (node?.modifiers ?? node?.decorators ?? [])
    .filter((m: AstNode) => m.kind === k.Decorator).map((m: AstNode) => text(m.expression).split('(')[0]);
  const report = (dimension: 'page-performance' | 'component-spec' | 'state-granularity', node: AstNode,
    id: string, title: string, titleEn: string, advice: string, adviceEn: string, confidence = 0.9) =>
    analysis.node(dimension, snapshot, source, node, id, dimension === 'state-granularity' ? 'state' : 'structure',
      title, titleEn, `${advice} 来源：HarmonyOS ArkUI skill。`, `${adviceEn} Source: HarmonyOS ArkUI skill.`,
      `ArkUI V1/V2; AST-only; SDK ${sdk.version ?? 'unknown'}`, confidence);
  const directRoots = (container: AstNode): AstNode[] => (container.body?.statements ?? container.statements ?? [])
    .filter((s: AstNode) => s.kind !== k.EmptyStatement)
    .map((s: AstNode) => {
      const expression = s.kind === k.ExpressionStatement ? s.expression : s;
      return uiRoot(expression) ?? expression;
    });
  const ancestor = (node: AstNode, names: Set<string>): AstNode => {
    for (let p = node.parent; p; p = p.parent) {
      if (p.kind === k.EtsComponentExpression && names.has(text(p.expression))) return p;
      if (p.kind === k.StructDeclaration) break;
    }
    return undefined;
  };
  const containerAncestor = (node: AstNode): AstNode => {
    for (let p = node.parent; p; p = p.parent) {
      if (p.kind === k.EtsComponentExpression && containers.has(text(p.expression))) return p;
      if (p.kind === k.MethodDeclaration || p.kind === k.StructDeclaration) break;
    }
    return undefined;
  };
  const enclosingUiRoot = (node: AstNode): AstNode => {
    for (let p = node; p; p = p.parent) {
      const root = uiRoot(p);
      if (root && root === p) return root;
      if (p.kind === k.MethodDeclaration || p.kind === k.StructDeclaration) break;
    }
    return undefined;
  };
  const assignmentTarget = (node: AstNode): AstNode => node.kind === k.BinaryExpression &&
    node.operatorToken?.kind >= k.FirstAssignment && node.operatorToken?.kind <= k.LastAssignment ? node.left :
    [k.PrefixUnaryExpression, k.PostfixUnaryExpression].includes(node.kind) &&
      [k.PlusPlusToken, k.MinusMinusToken].includes(node.operator) ? node.operand : undefined;
  const watcher = new Map<AstNode, AstNode[]>();
  const assignedTo = new Map<AstNode, AstNode>();
  const eventBindings = new Set<string>(), extensionBindings = new Set<string>();
  for (const statement of source.statements ?? []) {
    if (statement.kind !== k.ImportDeclaration) continue;
    const specifier = statement.moduleSpecifier?.text, clause = statement.importClause;
    if (clause?.isTypeOnly) continue;
    if (specifier === '@ohos.hiAppEvent' && clause?.name) eventBindings.add(text(clause.name));
    if (specifier !== '@kit.PerformanceAnalysisKit') continue;
    for (const binding of clause?.namedBindings?.elements ?? []) {
      if (binding.isTypeOnly) continue;
      const name = text(binding.propertyName ?? binding.name);
      if (name === 'hiAppEvent') eventBindings.add(text(binding.name));
      if (name === 'FaultLogExtensionAbility') extensionBindings.add(text(binding.name));
    }
  }
  const eventCall = (call: AstNode): boolean => {
    const receiver = call.expression?.expression, name = receiver?.text;
    return receiver?.kind === k.Identifier && eventBindings.has(name) && !shadowed(name, call);
  };
  const watcherOwner = (call: AstNode): AstNode => {
    for (let node = call.parent; node; node = node.parent) {
      if (node.kind === k.StructDeclaration || node.kind === k.ClassDeclaration) return node;
    }
    return source;
  };
  const isFaultExtension = (owner: AstNode): boolean => owner.kind === k.ClassDeclaration &&
    (owner.heritageClauses ?? []).some((clause: AstNode) => clause.token === k.ExtendsKeyword &&
      clause.types.some((base: AstNode) => base.expression?.kind === k.Identifier &&
        extensionBindings.has(base.expression.text)));
  const methodNamed = (struct: AstNode, name: string): AstNode => (struct?.members ?? [])
    .find((member: AstNode) => member.kind === k.MethodDeclaration && text(member.name) === name);
  const heavyCall = (node: AstNode): AstNode => {
    let found: AstNode;
    const scan = (child: AstNode) => {
      if (!child || found) return;
      if (child.kind === k.CallExpression && child.expression?.kind === k.PropertyAccessExpression) {
        const receiver = text(child.expression.expression), method = text(child.expression.name);
        if (receiver === 'JSON' && ['parse', 'stringify'].includes(method) ||
          /^(?:open|close|read|write|readText|stat|access|listFile|mkdir|unlink|rename|copyFile|fsync)Sync$/.test(method))
          found = child;
      }
      parser.forEachChild(child, scan);
    };
    scan(node);
    return found;
  };
  const nearestComponentName = (node: AstNode): string => {
    for (let p = node; p; p = p.parent) {
      if (p.kind === k.CallExpression) {
        const root = uiRoot(p);
        if (root) return text(root.expression);
      }
      if (p.kind === k.EtsComponentExpression) return text(p.expression);
      if (p.kind === k.MethodDeclaration || p.kind === k.StructDeclaration) break;
    }
    return '';
  };
  const enclosingList = (node: AstNode): boolean => {
    for (let p = node?.parent; p; p = p.parent) {
      if (p.kind === k.EtsComponentExpression && ['List', 'Grid', 'WaterFlow'].includes(text(p.expression))) return true;
      if (p.kind === k.CallExpression && text(p.expression) === 'LazyForEach') return true;
      if (p.kind === k.MethodDeclaration || p.kind === k.StructDeclaration) break;
    }
    return false;
  };
  function visit(node: AstNode) {
    const root = uiRoot(node);
    if (root === node && (node.kind === k.CallExpression || node.kind === k.EtsComponentExpression)) {
      const name = text(node.expression);
      if (name === 'ForEach' && !node.arguments?.[2])
        report('component-spec', node.expression, 'ARKUI-FOREACH-MISSING-KEY', 'ForEach 缺少 key 生成器',
          'ForEach lacks a key generator', '为 ForEach 增加唯一、稳定的第三个 key 参数。',
          'Add a unique, stable third key argument to ForEach.', 0.95);
      if (name === 'LazyForEach' && ancestor(node, new Set(['Scroll'])))
        report('page-performance', node.expression, 'ARKUI-LAZYFOREACH-IN-SCROLL', 'LazyForEach 位于 Scroll 内，懒加载不会生效',
          'LazyForEach under Scroll does not lazy-load', '改用 List/Grid/WaterFlow/Swiper，或明确接受全量创建。',
          'Use List/Grid/WaterFlow/Swiper, or explicitly accept eager creation.', 0.95);
      if (name === 'Repeat') {
        const struct = structOf(node), names = decorators(struct);
        if (names.includes('Component') && !names.includes('ComponentV2'))
          report('component-spec', node.expression, 'ARKUI-REPEAT-V1', 'Repeat 在 V1 组件中使用',
            'Repeat is used in a V1 component', 'Repeat 需要 @ComponentV2；改用 V2 或评估 ForEach。',
            'Repeat requires @ComponentV2; migrate or evaluate ForEach.', 0.95);
      }
    }
    if (node.kind === k.PropertyAccessExpression && ['screenX', 'screenY'].includes(text(node.name)) && enclosingUiRoot(node))
      report('component-spec', node.name, 'ARKUI-DEPRECATED-TOUCH-COORD', `使用了废弃坐标字段 ${text(node.name)}`,
        `Deprecated coordinate field ${text(node.name)}`, '改用 windowX/windowY，并核对坐标语义。',
        'Use windowX/windowY and verify coordinate semantics.', 0.9);
    if (node.kind === k.CallExpression && node.expression?.kind === k.PropertyAccessExpression) {
      const property = text(node.expression.name), receiver = node.expression.expression;
      if (property === 'cachedCount') {
        let cursor = receiver;
        while (cursor?.kind === k.CallExpression && cursor.expression?.kind === k.PropertyAccessExpression) cursor = cursor.expression.expression;
        if (cursor?.kind === k.CallExpression && text(cursor.expression) === 'Repeat')
          report('page-performance', node.expression.name, 'ARKUI-REPEAT-CACHED-COUNT', 'cachedCount 放在 Repeat 链上',
            'cachedCount is applied to the Repeat chain', 'cachedCount 应设在滚动容器上，避免 10505001。',
            'Apply cachedCount to the scroll container, not the Repeat chain; avoids 10505001.', 0.95);
      }
      if (property === 'syncLoad' && node.arguments?.[0]?.kind === k.TrueKeyword &&
        uiRoot(node) && text(uiRoot(node)!.expression) === 'Image')
        report('page-performance', node.expression.name, 'ARKUI-SYNC-LOAD-IMAGE', '网络图片使用 syncLoad(true)',
          'Network image uses syncLoad(true)', '同步加载可能阻塞 UI；改用异步加载并显示占位状态。',
          'Synchronous loading may block the UI; use async loading with a placeholder.', 0.9);
      if (['clip', 'mask'].includes(property) && enclosingUiRoot(node))
        report('component-spec', node.expression.name, 'ARKUI-DEPRECATED-CLIP-MASK', `使用了废弃属性 ${property}`,
          `Deprecated attribute ${property}`, '改用 clipShape/maskShape，并核对形状与命中区域。',
          'Use clipShape/maskShape and verify shape and hit region.', 0.85);
      if (property === 'addWatcher' && eventCall(node)) {
        const owner = watcherOwner(node);
        const list = watcher.get(owner) ?? [];
        list.push(node); watcher.set(owner, list);
      }
    }
    const target = assignmentTarget(node);
    if (target && node.kind === k.BinaryExpression && node.right) assignedTo.set(node.right, target);
    if (target?.kind === k.PropertyAccessExpression && target.expression?.kind === k.ThisKeyword) {
      const struct = structOf(node);
      const field = struct?.members?.find((m: AstNode) => text(m.name) === text(target.name));
      if (field && decorators(field).includes('Param'))
        report('state-granularity', node, 'ARKUI-PARAM-MUTATION', '@Param 字段被直接写入',
          '@Param field is assigned directly', '@Param 是只读输入；通过 @Event 回调或父组件更新。',
          '@Param is read-only; notify the parent through @Event or update the parent state.', 0.95);
    }
    if (node.kind === k.EtsComponentExpression && containers.has(text(node.expression))) {
      const name = text(node.expression), allowed = allowedChildren[name];
      const children = directRoots(node);
      const lazy = children.filter(child => child.kind === k.CallExpression && text(child.expression) === 'LazyForEach');
      if (lazy.length > 1) report('page-performance', lazy[1].expression, 'ARKUI-LAZYFOREACH-MULTI',
        `${name} 内存在多个 LazyForEach`, `${name} contains multiple LazyForEach`,
        '同一容器只保留一个 LazyForEach；合并数据源或拆分容器。', 'Keep one LazyForEach per container; merge data or split the container.', 0.9);
      for (const child of children) {
        if (child.kind !== k.CallExpression && child.kind !== k.EtsComponentExpression) continue;
        const childName = text(child.expression);
        if (!allowed.has(childName) && sdk.declarations.has(`${childName}Attribute`))
          report('component-spec', child.expression, `ARKUI-${name.toUpperCase()}-CHILD`,
            `${name} 的直接子组件 ${childName} 不符合容器约束`, `${name} direct child ${childName} violates the container contract`,
            `改用 ${[...allowed].filter(item => !['ForEach', 'LazyForEach', 'Repeat'].includes(item)).join('/')} 或合法容器包裹。`,
            `Use ${[...allowed].filter(item => !['ForEach', 'LazyForEach', 'Repeat'].includes(item)).join('/')} or a supported wrapper.`, 0.85);
      }
    }
    if (node.kind === k.MethodDeclaration && node.body) {
      const name = text(node.name);
      // Startup sync work is reported once by analyzePerformanceAst; this path only owns reuse.
      if (name === 'aboutToReuse') {
        const heavy = heavyCall(node.body);
        if (heavy) report('page-performance', heavy, 'ARKUI-REUSE-HEAVY-WORK',
          'aboutToReuse 中执行同步 JSON/I/O 工作', 'aboutToReuse performs synchronous JSON/I/O work',
          '把重工作移到数据边界或异步流程，生命周期只做轻量绑定。', 'Move heavy work to a data boundary or async flow; keep the lifecycle lightweight.', 0.85);
      }
      if (decorators(node).includes('Monitor')) {
        const heavy = heavyCall(node.body);
        if (heavy) report('page-performance', heavy, 'ARKUI-MONITOR-SYNC-WORK',
          '@Monitor 回调中执行同步 JSON/I/O 工作', '@Monitor callback performs synchronous JSON/I/O work',
          '监听回调保持轻量，必要时调度到异步任务。', 'Keep monitor callbacks lightweight and schedule heavy work asynchronously.', 0.85);
      }
      if (name === 'aboutToAppear' || name === 'aboutToDisappear' || name === 'build') {
        let begin: AstNode, end: AstNode;
        const scan = (child: AstNode) => {
          if (child.kind === k.CallExpression && child.expression?.kind === k.PropertyAccessExpression) {
            const receiver = text(child.expression.expression), method = text(child.expression.name);
            if (receiver === 'hiTraceChain' && method === 'begin') begin = begin ?? child;
            if (receiver === 'hiTraceChain' && method === 'end') end = end ?? child;
          }
          parser.forEachChild(child, scan);
        };
        scan(node.body);
        if (begin && !end) report('page-performance', begin, 'ARKUI-HITRACE-UNPAIRED',
          'HiTraceChain begin 未见同方法 end', 'HiTraceChain begin has no end in the same method',
          '成对调用 begin/end，异常路径也要结束跟踪。', 'Pair begin/end and end tracing on error paths.', 0.8);
      }
    }
    if (node.kind === k.CallExpression && node.expression?.kind === k.PropertyAccessExpression) {
      const property = text(node.expression.name);
      if (property === 'onVisibleAreaChange' && enclosingList(enclosingUiRoot(node)))
        report('page-performance', node.expression.name, 'ARKUI-ONVISIBLE-LIST',
          '列表项使用 onVisibleAreaChange，每帧可见性计算可能增加开销', 'onVisibleAreaChange on a list item may add per-frame cost',
          '优先使用列表项复用/节点状态或页面级可见性，避免每项每帧计算。', 'Prefer item reuse or page-level visibility; avoid per-item per-frame calculation.', 0.8);
      if (property === 'preventDefault' && nearestComponentName(node) !== 'Hyperlink')
        report('component-spec', node.expression.name, 'ARKUI-PREVENTDEFAULT-UNSUPPORTED',
          '非 Hyperlink 组件调用 preventDefault', 'preventDefault called on a non-Hyperlink component',
          '仅 Hyperlink 明确支持 preventDefault；改用组件支持的事件控制方式。', 'Only Hyperlink explicitly supports preventDefault; use the component-supported event control.', 0.85);
    }
  }
  for (const node of preorder) visit(node);
  for (const [owner, calls] of watcher) {
    const removed = new Set<string>(), conditionalRemoval = new Set<string>();
    const visited = new Set<AstNode>(), conditionalVisited = new Set<AstNode>();
    const thisField = (node: AstNode): string | undefined =>
      node?.kind === k.PropertyAccessExpression && node.expression?.kind === k.ThisKeyword ? text(node.name) : undefined;
    const cleanupAlias = (call: AstNode, arg: AstNode): string | undefined => {
      const statement = call.parent, block = statement?.parent;
      // 只跟踪方法顶层、调用前声明的 const；可变变量、作用域遮蔽与回调保持待核对。
      if (arg?.kind !== k.Identifier || statement?.kind !== k.ExpressionStatement ||
        block?.kind !== k.Block || block.parent?.kind !== k.MethodDeclaration) return undefined;
      for (const prior of block.statements) {
        if (prior === statement) break;
        const list = prior.kind === k.VariableStatement ? prior.declarationList : undefined;
        if (list?.getFirstToken(source)?.kind !== k.ConstKeyword) continue;
        for (const declaration of list.declarations) {
          if (declaration.name?.kind === k.Identifier && text(declaration.name) === text(arg))
            return thisField(declaration.initializer);
        }
      }
      return undefined;
    };
    const identity = (call: AstNode): string | undefined => {
      const receiver = text(call.expression?.expression), arg = call.arguments?.[0];
      // 保留已有的赋值配对；SDK 直接退订仍优先按传入的 watcher 对象识别。
      const field = thisField(arg) ??
        (text(call.expression.name) === 'removeWatcher' ? cleanupAlias(call, arg) : thisField(assignedTo.get(call)));
      return field ? JSON.stringify([receiver, field]) : undefined;
    };
    const inspectCleanup = (method: AstNode, conditional = false) => {
      const seen = conditional ? conditionalVisited : visited;
      if (!method || seen.has(method)) return;
      seen.add(method);
      const scan = (node: AstNode, uncertain: boolean) => {
        if ([k.ArrowFunction, k.FunctionExpression, k.FunctionDeclaration].includes(node.kind)) return;
        if (node.kind === k.Block) {
          for (const statement of node.statements) {
            scan(statement, uncertain);
            if (statement.kind === k.ReturnStatement || statement.kind === k.ThrowStatement) break;
            // 存在分支跳转时不能假定会执行后续语句。
            if (statement.kind !== k.ExpressionStatement && statement.kind !== k.VariableStatement) uncertain = true;
          }
          return;
        }
        const straight = node.kind === k.ExpressionStatement || node.kind === k.CallExpression ||
          node.kind === k.ReturnStatement || node.kind === k.ParenthesizedExpression || node.kind === k.AwaitExpression;
        uncertain ||= !straight;
        const expression = node.expression;
        if (node.kind === k.CallExpression && expression?.kind === k.PropertyAccessExpression) {
          if (text(expression.name) === 'removeWatcher' && eventCall(node)) {
            const key = identity(node);
            if (key) (uncertain ? conditionalRemoval : removed).add(key);
          } else if (expression.expression?.kind === k.ThisKeyword) {
            inspectCleanup(methodNamed(owner, text(expression.name)), uncertain);
          }
        }
        parser.forEachChild(node, (child: AstNode) => scan(child, uncertain));
      };
      if (method.body) scan(method.body, conditional);
    };
    const cleanupMethods = isFaultExtension(owner) ? ['onDisconnect'] : ['aboutToDisappear', 'onPageHide', 'aboutToRecycle'];
    for (const name of cleanupMethods) inspectCleanup(methodNamed(owner, name));
    for (const call of calls) {
      const key = identity(call);
      if (key && removed.has(key)) continue;
      if (key && conditionalRemoval.has(key)) {
        report('page-performance', call.expression.name, 'ARKUI-HIAPP-WATCHER-LEAK', 'hiAppEvent watcher 仅在部分分支可确认退订',
          'hiAppEvent watcher cleanup can only be confirmed in some branches',
          '核对每条成功注册后的退出路径是否退订同一 watcher。', 'Verify that every exit after successful registration removes the same watcher.', 0.6);
        continue;
      }
      report('page-performance', call.expression.name, 'ARKUI-HIAPP-WATCHER-LEAK', 'hiAppEvent watcher 未见 removeWatcher',
        'hiAppEvent watcher has no removeWatcher', '在组件销毁时 removeWatcher 同一 watcher，避免回调保留组件。',
        'Remove the same watcher on component destruction to avoid retaining the component.', key ? 0.85 : 0.6);
    }
  }
}
