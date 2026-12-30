import type { TextSnapshot } from '@quallens/contracts';
import { scanChildWalker, type ArkParser, type AstNode } from './parser.js';
import type { QualityAnalysis } from './quality-analysis.js';
import { rootUiCall, type QualitySdk } from './quality-sdk.js';

const checkedComponents = new Set(['Row', 'Stack', 'GridItem', 'WaterFlow', 'List', 'Grid', 'Tabs', 'Swiper']);
const noAttributes: ReadonlyMap<string, AstNode> = new Map();
const widthStyle = new Set(['width']);
const imageStyle = new Set(['objectFit', 'width', 'height']);
const textStyle = new Set(['fontSize', 'fontColor', 'fontWeight', 'fontFamily', 'textAlign', 'maxLines', 'textOverflow']);
const colorStyle = new Set(['width', 'height', 'backgroundColor', 'borderRadius', 'alignItems', 'justifyContent']);

/** Conservative local structure checks. Every suggestion requires visual/Trace validation, never an automatic rewrite. */
export function analyzePerformanceAst(analysis: QualityAnalysis, parser: ArkParser, source: AstNode,
  snapshot: TextSnapshot, sdk: QualitySdk, uiRoot: (node: AstNode) => AstNode,
  renders: (node: AstNode, callbacks?: boolean) => boolean, structOf: (node: AstNode) => AstNode,
  local: ReadonlySet<string>, preorder: readonly AstNode[]) {
  const k = parser.SyntaxKind, text = (n: AstNode): string => n?.getText(source) ?? '';
  const decorators = (n: AstNode): string[] => (n?.modifiers ?? n?.decorators ?? [])
    .filter((m: AstNode) => m.kind === k.Decorator).map((m: AstNode) => text(m.expression).split('(')[0]);
  const components = new Set<string>((source.statements ?? [])
    .filter((n: AstNode) => n.kind === k.StructDeclaration && decorators(n).some(d => ['Component', 'ComponentV2'].includes(d)))
    .map((n: AstNode) => text(n.name)));
  const chain = (root: AstNode): ReadonlyMap<string, AstNode> => {
    let result: Map<string, AstNode> | undefined;
    let n = root;
    while (n?.parent?.kind === k.PropertyAccessExpression && n.parent.expression === n && n.parent.parent?.kind === k.CallExpression) {
      n = n.parent.parent;
      (result ??= new Map()).set(text(n.expression.name), n);
    }
    return result ?? noAttributes;
  };
  const children = (n: AstNode): AstNode[] => (n?.body?.statements ?? n?.statements ?? [])
    .filter((s: AstNode) => s.kind !== k.EmptyStatement)
    .map((s: AstNode) => rootUiCall(s.kind === k.ExpressionStatement ? s.expression : s, parser));
  const all = (n: AstNode, inspect: (n: AstNode) => void) => {
    if (!n) return;
    // 同一次深度遍历复用回调，避免在每个节点为同一个检查再分配闭包。
    const walk = scanChildWalker(parser, visit);
    function visit(child: AstNode) { inspect(child); walk(child); }
    visit(n);
  };
  const ancestor = (n: AstNode, name: string): AstNode => {
    for (let p = n.parent; p; p = p.parent) {
      if (p.kind === k.MethodDeclaration || p.kind === k.StructDeclaration) break;
      if (uiRoot(p) === p && text(p.expression) === name) return p;
    }
  };
  const report = (node: AstNode, id: string, title: string, titleEn: string, advice: string, adviceEn: string, article: string) =>
    analysis.node('page-performance', snapshot, source, node, id, 'structure', title, titleEn,
      `${advice} 来源：official/best-practices/${article}.md。`,
      `${adviceEn} Source: official/best-practices/${article}.md.`,
      'ArkUI; local static opportunity, not measured latency; manual review required', 0.7);
  const nesting = 'bpta-component-nesting-optimization', latency = 'bpta-application-latency-optimization-cases';
  const fieldCreatedWith = (node: AstNode, receiver: AstNode, constructor: string): boolean => {
    if (receiver?.kind !== k.PropertyAccessExpression || receiver.expression?.kind !== k.ThisKeyword || local.has(constructor)) return false;
    const field = structOf(node)?.members?.find((m: AstNode) => m.kind === k.PropertyDeclaration && text(m.name) === text(receiver.name));
    return field?.initializer?.kind === k.NewExpression && text(field.initializer.expression) === constructor;
  };
  const teardownCalls = (owner: AstNode): AstNode[] => {
    const calls: AstNode[] = [];
    for (const method of owner.members?.filter((m: AstNode) => m.kind === k.MethodDeclaration &&
      ['aboutToDisappear', 'onPageHide', 'onDisappear'].includes(text(m.name))) ?? [])
      all(method.body, child => { if (child.kind === k.CallExpression) calls.push(child); });
    return calls;
  };
  const hasCall = (calls: AstNode[], name: string) =>
    calls.some(call => text(call.expression) === name || text(call.expression).endsWith(`.${name}`));
  const jumps = new Map<AstNode, Set<string>>();
  const pans = new Map<AstNode, Set<string>>();
  preorder.forEach(node => {
    if (node.kind === k.CallExpression && node.expression?.kind === k.PropertyAccessExpression &&
      text(node.expression.name) === 'scrollToIndex' && fieldCreatedWith(node, node.expression.expression, 'Scroller')) {
      const owner = structOf(node), set = jumps.get(owner) ?? new Set<string>();
      set.add(text(node.expression.expression)); jumps.set(owner, set);
    }
    if (node.kind === k.CallExpression && text(node.expression) === 'PanGesture' && !local.has('PanGesture') && renders(node, true)) {
      const owner = structOf(node), set = pans.get(owner) ?? new Set<string>();
      set.add(text(node.arguments?.[0])); pans.set(owner, set);
    }
  });
  const harmless = (attributes: ReadonlyMap<string, AstNode>, allowed: Set<string>) => {
    for (const name of attributes.keys()) if (!allowed.has(name)) return false;
    return true;
  };
  const hasHeight = (n: AstNode) => {
    const attrs = chain(n);
    return attrs.has('height') || attrs.has('size') || attrs.has('constraintSize') || attrs.has('aspectRatio');
  };
  const heightStatus = (n: AstNode, seen = new Set<AstNode>()): boolean | undefined => {
    if (seen.has(n) || seen.size >= 16) return undefined;
    const next = new Set(seen).add(n);
    if (hasHeight(n)) return true;
    if (components.has(text(n.expression))) {
      const component = source.statements.find((s: AstNode) => s.kind === k.StructDeclaration && text(s.name) === text(n.expression));
      const build = component.members.find((m: AstNode) => m.kind === k.MethodDeclaration && text(m.name) === 'build');
      const roots = children(build);
      return roots.length === 1 ? heightStatus(roots[0], next) : undefined;
    }
    if (uiRoot(n) !== n) return undefined;
    const heights = children(n).map(child => heightStatus(child, next));
    if (heights.includes(true)) return true;
    return heights.includes(undefined) ? undefined : false;
  };
  preorder.forEach(node => {
    // ETS inserts an empty synthetic constructor even when the source has only build().
    const members = node.members?.filter((m: AstNode) => m.kind !== k.Constructor || m.pos >= 0 && m.end > m.pos);
    if (node.kind === k.StructDeclaration && components.has(text(node.name))) {
      for (const member of node.members ?? []) {
        if (member.kind !== k.PropertyDeclaration) continue;
        const names = decorators(member), typeText = text(member.type).replace(/\s+/g, '');
        if (!typeText) continue;
        const objectLike = /\[\]|<|\{/.test(typeText);
        const classLike = /^[A-Z]/.test(typeText) && !/^(?:Resource|ResourceStr|Color|Length|Date)$/.test(typeText);
        if (names.includes('Prop') && (objectLike || classLike))
          report(member.name ?? member, 'ARKUI-PROP-OBJECT-COPY', '对象型 @Prop 可能产生深拷贝与父子同步开销',
            'An object-typed @Prop may copy data and add parent/child synchronization',
            '核对是否需要双向同步；只读大对象可评估 @Param 或由父组件持有身份，避免每轮复制。',
            'Review whether two-way synchronization is required; read-only payloads may use @Param or a parent-owned identity.',
            'hmos-arkui-performance-analysis/references/component/data-transfer.md');
        if (names.includes('Param') && objectLike)
          report(member.name ?? member, 'ARKUI-PARAM-LARGE-PAYLOAD', '对象或数组型 @Param 载荷较大时需核对传递成本',
            'An object/array @Param payload may be expensive to pass',
            '声明类型不能证明载荷规模；先核对实际大小、变更频率与渲染 Trace，再决定是否拆分或保持稳定对象身份。',
            'Type alone does not establish payload size; check actual size, update frequency and a rendering Trace before changing the input contract.',
            'hmos-arkui-performance-analysis/references/component/data-transfer.md');
      }
      let builderNode: AstNode | undefined;
      all(node, child => { if (!builderNode && child.kind === k.NewExpression && text(child.expression) === 'BuilderNode') builderNode = child; });
      if (builderNode && !hasCall(teardownCalls(node), 'dispose'))
        report(builderNode, 'ARKUI-BUILDERNODE-NOT-DISPOSED', 'BuilderNode 创建后未见销毁路径',
          'A BuilderNode has no dispose() on teardown',
          '持有 BuilderNode 的组件应在销毁时调用 dispose，并核对 disposeTree 与异步回调；当前只核对本地直接调用。',
          'Dispose BuilderNode at teardown and review disposeTree and async callbacks; only direct local calls were checked.',
          'hmos-arkui-performance-analysis/references/component/buildernode-and-global-reuse.md');
      if (decorators(node).includes('Entry')) for (const method of node.members ?? []) {
        if (method.kind !== k.MethodDeclaration || !['aboutToAppear', 'onPageShow'].includes(text(method.name))) continue;
        all(method.body, child => {
          if (child.kind !== k.CallExpression) return;
          const call = text(child.expression);
          if (call === 'JSON.parse' || call === 'JSON.stringify' || /(?:^|\.)fs\.[\w.]*Sync$/.test(call) ||
            /(?:^|\.)(?:readText|read|write|open|stat|access|listFile|mkdir|unlink|rename|copyFile)Sync$/.test(call))
            report(child, 'ARKUI-STARTUP-SYNC-WORK', '启动生命周期内出现同步解析或同步 I/O',
              'Synchronous parsing or I/O appears in a startup lifecycle',
              '评估移到异步任务或在首帧后分批执行；同步调用会占用启动主线程，需用同场景启动 Trace 验证。',
              'Move work to async or after the first frame; synchronous calls occupy the startup main thread and need trace verification.',
              'hmos-arkui-performance-analysis/references/startup/lifecycle-work.md');
        });
      }
    }
    if (node.kind === k.StructDeclaration && components.has(text(node.name)) &&
      decorators(node).every(d => ['Component', 'ComponentV2'].includes(d)) &&
      members?.length === 1 && text(members[0].name) === 'build' && members[0].body?.statements?.length) {
      report(node.modifiers?.find((m: AstNode) => m.kind === k.Decorator) ?? node.name,
        'ARKUI-STATELESS-COMPONENT', '无字段和生命周期的组件可评估 Builder', 'A stateless component may be a Builder candidate',
        '若无需独立组件身份、复用或跨模块公共契约，可比较 Builder 的节点成本；不要改动需要组件语义的入口。',
        'Compare Builder cost only if component identity, reuse and public contracts are unnecessary.', nesting);
    }
    if (node.kind === k.CallExpression && node.expression?.kind === k.PropertyAccessExpression && renders(node, true)) {
      const base = rootUiCall(node, parser), property = text(node.expression.name);
      if (components.has(text(base?.expression)) && sdk.declarations.get('CommonMethod')?.methods.has(property) &&
        ['width', 'height', 'size', 'backgroundColor', 'border', 'borderRadius', 'padding', 'margin', 'opacity'].includes(property) &&
        node.expression.expression === base)
        report(node, 'ARKUI-CUSTOM-COMPONENT-ATTRIBUTE', '自定义组件外部通用属性可能增加包装节点',
          'External common attributes on a custom component may add wrapper nodes',
          '评估将属性通过参数或 AttributeModifier 传入内部根组件；核对事件、布局与可见范围保持一致。',
          'Consider passing attributes to the internal root; preserve layout, events and visibility.', nesting);
    }
    const root = uiRoot(node);
    const name = root === node ? text(root.expression) : '';
    if (checkedComponents.has(name)) {
      const attrs = chain(root), direct = name === 'Row' || name === 'Stack' ? children(root) : undefined;
      if (name === 'Row' && !root.arguments?.length && direct?.length === 1 && uiRoot(direct[0]) === direct[0] &&
        harmless(attrs, widthStyle))
        report(root.expression, 'ARKUI-REDUNDANT-CONTAINER', '单子项 Row 可检查是否承担必要布局职责',
          'Review whether a single-child Row owns necessary layout behavior',
          '无额外对齐、事件或尺寸职责时可减少一层容器；移除前核对宽度、焦点与无障碍。',
          'Reduce a container only after checking width, alignment, focus and accessibility.', nesting);
      if (name === 'Stack' && !root.arguments?.length && attrs.size === 0 && direct?.length === 2 && direct.every(c => uiRoot(c) === c)) {
        const front = chain(direct[0]), back = chain(direct[1]);
        if (text(direct[0].expression) === 'Image' && text(direct[1].expression) === 'Text' &&
          harmless(front, imageStyle) && harmless(back, textStyle))
          report(root.expression, 'ARKUI-TEXT-OVERLAY-CONTAINER', '纯文本叠层可评估 overlay 减少容器',
            'A text overlay may avoid a Stack container',
            '核对叠层尺寸、对齐、触摸和读屏语义后评估 overlay；这不是自动等价替换。',
            'Evaluate overlay after checking sizing, alignment, hit testing and accessibility.', nesting);
        if (direct.every(c => ['Column', 'Row'].includes(text(c.expression)) && !children(c).length && !c.arguments?.length) &&
          harmless(front, colorStyle) && harmless(back, colorStyle) && front.has('backgroundColor') && back.has('backgroundColor') &&
          ['width', 'height', 'borderRadius'].every(p =>
            text(front.get(p)?.arguments?.[0]) === text(back.get(p)?.arguments?.[0])))
          report(root.expression, 'ARKUI-COLOR-LAYER-NODES', '同尺寸空容器仅用于颜色叠加，可减少绘制节点',
            'Same-size empty color layers may be combined',
            '评估 ColorMetrics.blendColor，保持透明度、颜色模式、圆角和层叠顺序一致。',
            'Evaluate ColorMetrics.blendColor while preserving opacity, color modes and layer order.', nesting);
      }
      if (name === 'GridItem') {
        const grid = ancestor(root, 'Grid'), lazy = ancestor(root, 'LazyForEach');
        if (grid && lazy && chain(grid).has('columnsTemplate') && !chain(grid).has('rowsTemplate') &&
          heightStatus(root) === false)
          report(root.expression, 'ARKUI-GRIDITEM-UNBOUNDED', '懒加载 GridItem 未见明确主轴尺寸约束',
            'A lazy GridItem has no explicit main-axis size constraint',
            '核对内容测量能否稳定提供高度；按业务设置高度、比例或约束，用布局 Trace 验证按需加载；不推断实际全量加载。',
            'Verify content measurement and stable item sizing with a layout trace; eager loading is not established.',
            'bpta-lazyforeach-optimization');
        if (grid && lazy && heightStatus(root) === undefined)
          analysis.missing('page-performance', 'GridItem 子组件尺寸未能在当前文件解析；不据此认定无高度约束',
            'GridItem child sizing could not be resolved locally; missing height constraints are not established');
        if (grid && (grid.arguments?.length ?? 0) === 1 && jumps.get(structOf(grid))?.has(text(grid.arguments[0])) &&
          ['columnStart', 'rowStart'].some(p => attrs.has(p) && sdk.supports('GridItem', p) === true))
          report(attrs.get('columnStart') ?? attrs.get('rowStart'), 'ARKUI-GRID-INDEX-TRAVERSAL',
            '不规则 Grid 单项定位与索引跳转并用，可能需要遍历布局', 'Irregular Grid spans with index jumps may require layout traversal',
            '评估 GridLayoutOptions 的 irregularIndexes 和尺寸描述，并测量远距离跳转；不以外部 Grid 高度替代单项约束。',
            'Evaluate GridLayoutOptions and measure long-distance jumps.', 'bpta-improve_grid_performance');
      }
      if (name === 'WaterFlow' && attrs.has('onReachEnd') && sdk.supports(name, 'onReachEnd') === true &&
        !['onScrollIndex', 'onDidScroll', 'onWillScroll'].some(p => attrs.has(p))) {
        const callback = attrs.get('onReachEnd')?.arguments?.[0];
        if ([k.ArrowFunction, k.FunctionExpression].includes(callback?.kind) &&
          (callback.body?.kind !== k.Block || callback.body.statements.length > 0))
          report(attrs.get('onReachEnd'), 'ARKUI-WATERFLOW-LATE-LOAD', '瀑布流仅见触底回调，可核对数据预加载时机',
            'WaterFlow has end-only work; review data preloading timing',
            '若这里请求下一页，应提前按可见索引预取并防止重复请求；已有外部预取或仅统计时可保留。',
            'If this loads the next page, prefetch by visible index and deduplicate; external prefetch or telemetry may be intentional.',
            'bpta-waterflow-performance-optimization');
      }
      if (attrs.has('cachedCount') && ['List', 'Grid', 'WaterFlow'].includes(name) && sdk.supports(name, 'cachedCount') !== false) {
        const cached = attrs.get('cachedCount')?.arguments?.[0];
        if (cached?.kind === k.NumericLiteral && Number(cached.text) > 10)
          report(attrs.get('cachedCount'), 'ARKUI-CACHED-COUNT-HIGH', '滚动容器缓存条数超过 10 项审查阈值',
            'Scroll container cachedCount exceeds the 10-item review threshold',
            '10 项是内部审查策略，不是 SDK 上限；结合条目内存、可见范围和真机滑动 Trace 选择缓存数。',
            '10 is a review policy, not an SDK limit; check item memory, viewport and device scroll traces.',
            'hmos-arkui-performance-analysis/references/scroll/component-reuse.md');
      }
      if (attrs.has('animationDuration') && ['Tabs', 'Swiper'].includes(name) && sdk.supports(name, 'animationDuration') === true) {
        const duration = attrs.get('animationDuration')?.arguments?.[0];
        if (duration?.kind === k.NumericLiteral && Number(duration.text) > 500)
          report(attrs.get('animationDuration'), 'ARKUI-LONG-TRANSITION', '切换动画超过 500ms 审查阈值，可能增加完成时延',
            'A transition exceeds the 500ms review threshold and may delay completion',
            '500ms 是内部审查策略，不是 SDK 限制；结合交互意图、减少动态效果设置和真机时延选择时长。',
            '500ms is a review policy, not an SDK limit; check interaction intent, reduced motion and device latency.', latency);
      }
    }
    if (node.kind === k.CallExpression && node.expression?.kind === k.PropertyAccessExpression &&
      text(node.expression.name) === 'setDistance' && sdk.declarations.get('PanGestureOptions')?.methods.has('setDistance') &&
      fieldCreatedWith(node, node.expression.expression, 'PanGestureOptions') &&
      pans.get(structOf(node))?.has(text(node.expression.expression)) &&
      node.arguments?.[0]?.kind === k.NumericLiteral && Number(node.arguments[0].text) > 32)
      report(node, 'ARKUI-GESTURE-DISTANCE', '拖动识别距离超过 32vp 审查阈值，可能延后响应',
        'Pan recognition distance exceeds the 32vp review threshold',
        '32vp 是内部审查策略，不是 SDK 上限；依据输入方式、误触容忍和缩放核对手势起始距离。',
        '32vp is a review policy, not an SDK limit; verify input devices, accidental touches and scaling.', latency);
  });
  // Startup profile: only an @Entry page is a cold-start candidate. Static imports of
  // heavy subsystems are opportunities to evaluate lazy import, never measured latency.
  const entryPage = (source.statements ?? []).some((statement: AstNode) =>
    statement.kind === k.StructDeclaration && decorators(statement).includes('Entry'));
  const heavyKits = new Set(['@kit.NetworkKit', '@kit.MediaKit', '@kit.CameraKit', '@kit.ArkWeb', '@kit.MediaLibraryKit',
    '@kit.MapKit', '@kit.LocationKit', '@kit.PushKit', '@ohos.web.webview', '@ohos.net.http']);
  if (entryPage) for (const statement of source.statements ?? []) {
    if (statement.kind !== k.ImportDeclaration) continue;
    const module = statement.moduleSpecifier?.text;
    if (!heavyKits.has(module)) continue;
    report(statement.moduleSpecifier ?? statement, 'ARKUI-STARTUP-HEAVY-IMPORT', '首页静态导入重模块，可评估 lazy import 延迟加载',
      'An entry page statically imports a heavy subsystem; evaluate lazy import',
      `核对 ${module} 是否首页首帧必需；非必需时评估 lazy import 或交互时动态 import，并用同场景启动 Trace 验证收益。静态规则不代表实测延迟。`,
      `Check whether ${module} is required for the first frame; if not, evaluate lazy import or dynamic import on interaction and verify with a startup trace. A static rule is not measured latency.`,
      'bpta-application-cold-start-optimization');
  }
  const web = sdk.declarations.has('WebAttribute');
  if (!entryPage || !web || !snapshot.text.includes('Web')) return;
  const reachable = new Set<AstNode>(), localComponents = new Map<string, AstNode>();
  for (const s of source.statements) if (s.kind === k.StructDeclaration) localComponents.set(text(s.name), s);
  const visitMethod = (method: AstNode, owner: AstNode): void => {
    if (!method || reachable.has(method)) return;
    reachable.add(method);
    const visit = (node: AstNode): void => {
      if (!node || [k.ArrowFunction, k.FunctionExpression].includes(node.kind)) return;
      if ([k.EtsComponentExpression, k.CallExpression].includes(node.kind)) {
        const expr = node.expression, child = localComponents.get(text(expr));
        if (child) visitMethod(child.members.find((m: AstNode) => text(m.name) === 'build'), child);
        if (expr?.expression?.kind === k.ThisKeyword)
          visitMethod(owner.members.find((m: AstNode) => text(m.name) === text(expr.name) && decorators(m).includes('Builder')), owner);
      }
      parser.forEachChild(node, visit);
    };
    visit(method.body);
  };
  for (const owner of localComponents.values()) if (decorators(owner).includes('Entry'))
    visitMethod(owner.members.find((m: AstNode) => text(m.name) === 'build'), owner);
  const renderMethod = (n: AstNode): AstNode => {
    for (let p = n.parent; p; p = p.parent) {
      if ([k.ArrowFunction, k.FunctionExpression].includes(p.kind)) return;
      if (p.kind === k.MethodDeclaration) return p;
    }
  };
  const controllers = new Set<string>();
  for (const statement of source.statements) {
    if (statement.kind !== k.ImportDeclaration) continue;
    const clause = statement.importClause;
    if (statement.moduleSpecifier?.text === '@ohos.web.webview' && clause?.name)
      controllers.add(text(clause.name) + '.WebviewController');
    if (statement.moduleSpecifier?.text === '@kit.ArkWeb') for (const binding of clause?.namedBindings?.elements ?? [])
      if (text(binding.propertyName ?? binding.name) === 'webview') controllers.add(text(binding.name) + '.WebviewController');
  }
  const staticPreload = new Set(['prepareForPageLoad', 'prefetchResource', 'initializeWebEngine']);
  const preloaded = new Map<AstNode, Set<string>>(), webNodes: AstNode[] = [];
  preorder.forEach(node => {
    if (node.kind !== k.EtsComponentExpression && node.kind !== k.CallExpression) return;
    const method = renderMethod(node), owner = structOf(node);
    if (reachable.has(method) && text(node.expression) === 'Web' && (node.kind === k.EtsComponentExpression || uiRoot(node) === node)) {
      webNodes.push(node); return;
    }
    if (node.expression?.kind !== k.PropertyAccessExpression || (!reachable.has(method) &&
      !['aboutToAppear', 'onPageShow'].includes(text(method?.name)))) return;
    const name = text(node.expression.name), receiver = node.expression.expression;
    let target: string;
    if (staticPreload.has(name) && controllers.has(text(receiver))) target = '*';
    else if (['prefetchPage', 'prepareForPageLoad'].includes(name) &&
      [...controllers].some(type => fieldCreatedWith(node, receiver, type))) target = text(receiver);
    else return;
    const targets = preloaded.get(owner) ?? new Set<string>();
    targets.add(target); preloaded.set(owner, targets);
  });
  for (const webNode of webNodes) {
    const config = webNode.arguments?.[0], binding = config?.properties?.find((p: AstNode) => text(p.name) === 'controller');
    const targets = preloaded.get(structOf(webNode));
    if (targets?.has('*') || targets?.has(text(binding?.initializer ?? binding?.name))) continue;
    report(webNode, 'ARKUI-STARTUP-WEB-PRELOAD', '首页 Web 未见预连接/预加载调用',
      'An entry page uses Web without a preconnect or preload call',
      '高命中率页面可评估 WebviewController.prepareForPageLoad 预连接、prefetchPage 预下载或预渲染；在首帧后执行并用启动/跳转 Trace 验证，未使用 Web 的页面可忽略。',
      'For high-hit pages, evaluate prepareForPageLoad preconnect, prefetchPage preload or prerender after the first frame, and verify with a startup/navigation trace; ignore pages that do not use Web.',
      'bpta-preloading-resources');
  }
}
