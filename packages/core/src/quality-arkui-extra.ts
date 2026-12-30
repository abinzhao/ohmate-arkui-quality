import type { TextSnapshot } from '@quallens/contracts';
import type { ArkParser, AstNode } from './parser.js';
import type { QualityAnalysis } from './quality-analysis.js';
import type { QualitySdk } from './quality-sdk.js';
import { attributeArgumentTypes, type sourceBindingLookup } from './quality-arguments.js';

const containers = new Set(['List', 'Grid', 'WaterFlow']);
const allowedChildren: Record<string, Set<string>> = {
  List: new Set(['ListItem', 'ListItemGroup', 'ForEach', 'LazyForEach', 'Repeat']),
  Grid: new Set(['GridItem', 'ForEach', 'LazyForEach', 'Repeat']),
  WaterFlow: new Set(['FlowItem', 'ForEach', 'LazyForEach', 'Repeat'])
};

/** ArkUI rendering/list/state checks derived from rendering-control and scrollable-component skills. */
export function analyzeArkuiExtraAst(analysis: QualityAnalysis, parser: ArkParser, source: AstNode,
  snapshot: TextSnapshot, sdk: QualitySdk, uiRoot: (node: AstNode) => AstNode,
  structOf: (node: AstNode) => AstNode, preorder: readonly AstNode[], binding: ReturnType<typeof sourceBindingLookup>,
  sdkEvidence: (finding: ReturnType<QualityAnalysis['node']>, file: string) => void) {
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
  const eventBindings = new Set<AstNode>(), extensionBindings = new Set<AstNode>();
  for (const statement of source.statements ?? []) {
    if (statement.kind !== k.ImportDeclaration) continue;
    const specifier = statement.moduleSpecifier?.text, clause = statement.importClause;
    if (clause?.isTypeOnly) continue;
    if (specifier === '@ohos.hiviewdfx.hiAppEvent' && clause?.name) eventBindings.add(clause);
    if (specifier !== '@kit.PerformanceAnalysisKit') continue;
    for (const binding of clause?.namedBindings?.elements ?? []) {
      if (binding.isTypeOnly) continue;
      const name = text(binding.propertyName ?? binding.name);
      if (name === 'hiAppEvent') eventBindings.add(binding);
      if (name === 'FaultLogExtensionAbility') extensionBindings.add(binding);
    }
  }
  const eventCall = (call: AstNode): boolean => {
    const receiver = call.expression?.expression, name = receiver?.text;
    return receiver?.kind === k.Identifier && eventBindings.has(binding(name, call));
  };
  const watcherOwner = (call: AstNode): AstNode => {
    for (let node = call.parent; node; node = node.parent) {
      if ([k.StructDeclaration, k.ClassDeclaration, k.ClassExpression].includes(node.kind)) return node;
    }
    return source;
  };
  const isFaultExtension = (owner: AstNode): boolean => owner.kind === k.ClassDeclaration &&
    (owner.heritageClauses ?? []).some((clause: AstNode) => clause.token === k.ExtendsKeyword &&
      clause.types.some((base: AstNode) => base.expression?.kind === k.Identifier &&
        extensionBindings.has(binding(base.expression.text, base))));
  const methodNamed = (struct: AstNode, name: string): AstNode => (struct?.members ?? [])
    .find((member: AstNode) => member.kind === k.MethodDeclaration && member.body && text(member.name) === name);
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
      if (property === 'syncLoad' && node.arguments?.[0]?.kind === k.TrueKeyword) {
        const image = uiRoot(node), arg = image?.arguments?.[0];
        if (image?.expression?.text === 'Image' && binding('Image', image) === undefined && sdk.supports('Image', property)) {
          const name = arg?.expression?.text;
          const literal = arg?.kind === k.StringLiteral || arg?.kind === k.NoSubstitutionTemplateLiteral ? arg.text as string : '';
          const remote = /^https?:\/\//i.test(literal) && URL.canParse(literal);
          const media = name === '$r' && arg.arguments?.[0]?.kind === k.StringLiteral &&
            /^(?:app|sys)\.media\./.test(arg.arguments[0].text);
          const local = arg?.kind === k.CallExpression && (media || name === '$rawfile') && binding(name, arg) === undefined ||
            /^(?:file:\/\/|resource:\/\/|\.{1,2}\/|\/(?!\/))/i.test(literal);
          const finding = report('page-performance', node.expression.name, 'ARKUI-SYNC-LOAD-IMAGE',
            remote ? '远程图片 URL 设置了 syncLoad(true)' : local ? '本地图片设置了 syncLoad(true)' : '图片来源未确定，需核查 syncLoad(true)',
            remote ? 'Remote image URL requests syncLoad(true)' : local ? 'Local image requests syncLoad(true)' : 'Review syncLoad(true) for an unresolved image source',
            local ? '小型本地图可保留同步加载；核对图片尺寸及 UI 线程 Trace 后再决定。' :
              '核对实际来源、大小、缓存和 UI 线程 Trace，再决定是否改用异步加载；此处未测量耗时。',
            local ? 'Small local images may load synchronously; check dimensions and a UI thread Trace before changing this.' :
              'Check the source, size, cache and UI thread Trace before switching to async loading; no duration was measured.', remote ? 0.9 : 0.7);
          if (finding && !remote) finding.severity = 'low';
        }
      }
      if (property === 'clip' || property === 'mask') {
        const root = uiRoot(node);
        const overloads = root && binding(root.expression.text, root) === undefined ?
          sdk.valueOverloads(root.expression.text, property) : undefined;
        if (overloads?.signatures.some(signature => signature.deprecated)) {
          const types = node.arguments.length === 1 && attributeArgumentTypes(node.arguments[0], parser, source, binding, structOf);
          const matches = (signature: typeof overloads.signatures[number]) => types && types.every(t => signature.types?.includes(t));
          if (!overloads.signatures.some(s => !s.deprecated && matches(s))) {
            const legacy = overloads.signatures.some(s => s.deprecated && matches(s)) &&
              !overloads.signatures.some(s => !s.deprecated && !s.types);
            const finding = legacy ? report('component-spec', node.expression.name, 'ARKUI-DEPRECATED-CLIP-MASK',
              `${property} 实参匹配 SDK 已废弃重载`, `${property} argument matches a deprecated SDK overload`,
              `对照 ${property}Shape 的形状类型与越界命中语义后再迁移，不要批量替换。`,
              `Review ${property}Shape types and out-of-bounds hit testing before migrating; do not bulk replace.`) :
              report('component-spec', node.expression.name, 'ARKUI-CLIP-MASK-TYPE-REVIEW',
                `${property} 重载需类型解析`, `${property} overload needs type resolution`,
                '对照实参的编译器类型与当前 SDK 签名；未确认废弃，不建议替换。',
                'Check the compiler argument type against this SDK; deprecation is not confirmed and replacement is not advised.', 0.6);
            sdkEvidence(finding, overloads.file);
          }
        }
      }
      if (property === 'addWatcher' && eventCall(node)) {
        const owner = watcherOwner(node);
        const list = watcher.get(owner) ?? [];
        list.push(node); watcher.set(owner, list);
      }
    }
    const target = assignmentTarget(node);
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
  if (!watcher.size) return;
  const thisField = (n: AstNode): string | undefined =>
    n?.kind === k.PropertyAccessExpression && n.expression.kind === k.ThisKeyword ? n.name.text : undefined;
  const accessorReads = new Map<AstNode, Map<string, boolean>>();
  const mayReadAccessor = (owner: AstNode, name: string): boolean => {
    let fields = accessorReads.get(owner);
    if (!fields) accessorReads.set(owner, fields = new Map());
    const cached = fields.get(name);
    if (cached !== undefined) return cached;
    let uncertain = true;
    const seen = new Set<AstNode>();
    for (let type = owner; type && !seen.has(type);) {
      seen.add(type);
      const member = type.members?.find((m: AstNode) => m.name?.text === name &&
        [k.PropertyDeclaration, k.GetAccessor, k.SetAccessor].includes(m.kind) &&
        !m.modifiers?.some((mod: AstNode) => mod.kind === k.StaticKeyword));
      if (member) { uncertain = member.kind !== k.PropertyDeclaration; break; }
      const clause = type.heritageClauses?.find((c: AstNode) => c.token === k.ExtendsKeyword);
      const base = clause?.types[0]?.expression;
      // SDK 为 struct 合成零长度的 CustomComponent 基类；这不是源码声明的继承。
      if (!base || (type.kind === k.StructDeclaration && clause.pos === clause.end)) { uncertain = false; break; }
      type = base.kind === k.Identifier ? binding(base.text, base) : undefined;
      if (type?.kind !== k.ClassDeclaration) break;
    }
    fields.set(name, uncertain);
    return uncertain;
  };
  const blockOf = (n: AstNode): AstNode => {
    for (let p = n.parent; p; p = p.parent) {
      if (p.kind === k.Block) return p;
      if ([k.ArrowFunction, k.FunctionExpression, k.FunctionDeclaration, k.MethodDeclaration].includes(p.kind)) return;
    }
  };
  // A const keeps the registration object's identity, unlike the package holder returned by addWatcher.
  const origin = (n: AstNode, depth = 0, aliases?: AstNode[]): string | AstNode | undefined => {
    while (n?.kind === k.ParenthesizedExpression || n?.kind === k.NonNullExpression) n = n.expression;
    const field = thisField(n);
    // getter 的这一次读取可由 const 保存，不能和下一次求值视为同一对象。
    if (field !== undefined) return mayReadAccessor(watcherOwner(n), field) ? n : field;
    if (n?.kind !== k.Identifier || depth > 8) return;
    const d = binding(n.text, n);
    if (d?.kind !== k.VariableDeclaration || d.name.kind !== k.Identifier || d.end > n.pos ||
      d.parent.getFirstToken(source)?.kind !== k.ConstKeyword) return;
    aliases?.push(d);
    return origin(d.initializer, depth + 1, aliases) ?? d;
  };
  const captures = new Map<AstNode, Map<AstNode, { field: string; assignment: AstNode } | null>>();
  const writes = new Map<AstNode, Map<string, AstNode[]>>();
  for (const n of preorder) {
    const field = thisField(assignmentTarget(n));
    if (!field) continue;
    const owner = watcherOwner(n);
    if (!watcher.has(owner)) continue;
    const byField = writes.get(owner) ?? new Map<string, AstNode[]>();
    const list = byField.get(field) ?? [];
    list.push(n); byField.set(field, list); writes.set(owner, byField);
    if (n.operatorToken?.kind !== k.EqualsToken || n.parent.kind !== k.ExpressionStatement || n.parent.parent.kind !== k.Block) continue;
    const value = origin(n.right);
    if (!value || typeof value === 'string') continue;
    const block = n.parent.parent, entries = captures.get(block) ?? new Map();
    entries.set(value, entries.has(value) ? null : { field, assignment: n });
    captures.set(block, entries);
  }
  for (const [owner, calls] of watcher) {
    const removed = new Map<string, AstNode>(), conditionalRemoval = new Set<string>();
    const visited = new Set<AstNode>(), conditionalVisited = new Set<AstNode>();
    const identity = (call: AstNode): string | undefined => {
      const value = origin(call.arguments?.[0]);
      return typeof value === 'string' ? value : captures.get(blockOf(call))?.get(value)?.field ?? thisField(value);
    };
    const inspectCleanup = (method: AstNode, conditional = false) => {
      const seen = conditional ? conditionalVisited : visited;
      if (!method || seen.has(method)) return;
      seen.add(method);
      const scan = (node: AstNode, uncertain: boolean) => {
        if ([k.ArrowFunction, k.FunctionExpression, k.FunctionDeclaration, k.MethodDeclaration,
          k.ClassDeclaration, k.ClassExpression, k.StructDeclaration].includes(node.kind)) return;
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
            if (key) {
              if (uncertain) conditionalRemoval.add(key);
              else if (!removed.has(key)) removed.set(key, node);
            }
          } else if (expression.expression?.kind === k.ThisKeyword) {
            inspectCleanup(methodNamed(owner, text(expression.name)), uncertain);
          }
        }
        parser.forEachChild(node, (child: AstNode) => scan(child, uncertain));
      };
      if (method.body) scan(method.body, conditional);
    };
    const service = owner.kind === k.ClassDeclaration && !isFaultExtension(owner) &&
      methodNamed(owner, 'start') && methodNamed(owner, 'stop');
    const cleanupMethods = isFaultExtension(owner) ? ['onDisconnect'] : service ? ['stop'] :
      ['aboutToDisappear', 'onPageHide', 'aboutToRecycle'];
    for (const name of cleanupMethods) inspectCleanup(methodNamed(owner, name));
    // A service can also disable a subscription outside stop(). This is evidence of an attempt, never of all-path cleanup.
    if (service) for (const member of owner.members) if (member.kind === k.MethodDeclaration) inspectCleanup(member, true);
    for (const call of calls) {
      const key = identity(call);
      const aliases: AstNode[] = [];
      const value = origin(call.arguments?.[0], 0, aliases), block = blockOf(call);
      const removal = key && removed.get(key);
      // If the field is saved after registration, only an immediately following assignment is straight-line proof.
      const capture = captures.get(block)?.get(value);
      let delayedSave = false;
      if (removal && capture && call.end <= capture.assignment.pos) {
        let statement = call;
        while (statement.parent !== block) statement = statement.parent;
        delayedSave = statement !== call.parent || block.statements[block.statements.indexOf(statement) + 1] !== capture.assignment.parent;
      }
      const capturedAt = aliases.at(-1)?.end ?? call.pos;
      const replaced = key && writes.get(owner)?.get(key)?.some(n =>
        !(blockOf(n) === block && (n.end <= capturedAt || origin(n.right) === value)) &&
        !(removal && blockOf(n) === blockOf(removal) && removal.end <= n.pos));
      if (removal && !replaced && !delayedSave && !mayReadAccessor(owner, key!)) continue;
      if (key && (conditionalRemoval.has(key) || removed.has(key))) {
        const finding = report('page-performance', call.expression.name, 'ARKUI-HIAPP-WATCHER-LEAK',
          'hiAppEvent watcher 已见对应退订线索，分支或异常路径待核对',
          'A matching watcher cleanup was found; branch and error paths need review',
          '核对字段是否仍指向注册对象、退出路径是否执行，以及退订异常后能否重试；未证明运行时泄漏。',
          'Verify field identity, exit paths and retry after failure; a runtime leak was not established.', 0.6);
        if (finding) finding.severity = 'low';
        continue;
      }
      report('page-performance', call.expression.name, 'ARKUI-HIAPP-WATCHER-LEAK', 'hiAppEvent watcher 未见同对象 removeWatcher',
        'No removal of the registered watcher was identified', '在服务停止或组件销毁时退订传给 addWatcher 的同一对象；未证明运行时泄漏。',
        'Remove the object passed to addWatcher on stop or teardown; a runtime leak was not established.', key ? 0.85 : 0.6);
    }
  }
}
