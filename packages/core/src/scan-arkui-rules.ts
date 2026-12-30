import { LineIndex, stableHash, type Finding, type TextSnapshot } from '@quallens/contracts';
import type { ArkParser, AstNode } from './parser.js';
import type { QualityAnalysis } from './quality-analysis.js';
import type { ScanInput } from './scan.js';
import { qualityRuleMetadata } from './quality-rule-registry.js';
import type { QualitySdk } from './quality-sdk.js';

const components = new Set(['Column', 'Row', 'Stack', 'Flex', 'Text', 'Button', 'Image', 'List', 'ListItem',
  'Grid', 'GridItem', 'Scroll', 'Swiper', 'Tabs', 'TabContent', 'Navigation', 'NavDestination',
  'TextInput', 'TextArea', 'Toggle', 'Checkbox', 'Progress', 'LoadingProgress', 'Blank', 'Divider', 'Select', 'Slider']);
/** HarmonyOS 7 / API 26 新增容器；旧编译目标没有对应声明。 */
const api26Containers = new Set(['LazyColumnLayout', 'LazyVWaterFlowLayout']);
/** API 26 新增生命周期装饰器。 */
const api26Decorators = new Set(['ComponentActive', 'ComponentInactive']);
const reactive = new Set(['State', 'Local', 'Param', 'Prop', 'Link', 'ObjectLink', 'Provide', 'Consume']);
/** Attributes whose literal argument can be repeated without changing the effective value. */
const duplicateLiteralAttributes = new Set(['width', 'height', 'opacity', 'padding', 'margin', 'borderRadius',
  'fontSize', 'fontColor', 'backgroundColor', 'visibility', 'align', 'layoutWeight', 'aspectRatio', 'zIndex']);
const materialAttributes = ['backgroundColor', 'borderColor', 'borderWidth', 'shadow'];

const englishRules: Record<string, [string, string]> = {
  'ARKUI-NESTING-DEPTH': ['Component nesting exceeds the configured review depth.',
    'Review layout responsibilities and reusable boundaries; static nesting does not prove runtime jank.'],
  'ARKUI-BUILD-COMPLEXITY': ['The build method exceeds the configured component-constructor review budget.',
    'Review build responsibilities and reusable boundaries; the static count is not a frame-rate measurement.'],
  'ARKUI-API-VERSION': ['This material API requires compile SDK API 26.0.0 or later.',
    'Upgrade the compile SDK or use a supported API. A runtime guard cannot supply missing compile declarations. Source: SDK common.d.ts / select.d.ts @since 26.0.0.'],
  'ARKUI-SDK-DECLARATION-VERSION': ['The actual SDK declaration for this member requires a newer SDK platform patch than the current compile SDK provides.',
    'Upgrade the compile SDK to the declaration @since version or remove the call. Runtime API-level checks cannot supply a missing compile declaration; API 26.0.0 and 26.0.1 share level 26 but differ in member declarations.'],
  'ARKUI-MATERIAL-TABCONTENT': ['TabContent does not support directly applying immersive material.',
    'Apply material to a supported bottom tab bar; review barOverlap, orientation and BarPosition.End. Source: immersive material component adaptation guide.'],
  'ARKUI-API26-CONTAINER': ['This lazy container requires compile SDK API 26.0.0 or later.',
    'Raise the compile/target SDK to API 26 or use List/WaterFlow with lazy data sources. Source: SDK ets/component/common.d.ts and ArkUI API 26 container declarations.'],
  'ARKUI-API26-DECORATOR': ['@ComponentActive/@ComponentInactive require compile SDK API 26.0.0 or later.',
    'Raise the compile SDK to API 26 or remove the lifecycle decorator; a runtime version check cannot supply missing declarations. Source: ArkUI API 26 lifecycle decorator declarations.'],
  'ARKUI-SYSTEM-MATERIAL-CONFLICT': ['systemMaterial already drives background color, border and shadow; the same component also sets one of those attributes.',
    'Keep one source of truth: use systemMaterial alone, or remove the duplicated backgroundColor/borderColor/borderWidth/shadow. Source: SDK common.d.ts systemMaterial note and immersive material best practice.'],
  'ARKUI-DUPLICATE-ATTRIBUTE': ['The same literal attribute is set twice consecutively.',
    'Remove the second redundant literal assignment while preserving the effective value.'],
  'ARKUI-STATE-SELF-ASSIGN': ['Reactive state is assigned to itself; the update may be redundant.',
    'Review the update intent and avoid ineffective notifications. State migration is not automatic.'],
  'ARKUI-STATE-COPY-ONLY': ['Consumed reactive state is replaced only by a shallow copy; update scope may expand.',
    'Review object identity and iteration effects before replacing the whole value; member updates are not substituted automatically.']
};

/** 扫描只消费原始快照并返回结果/编辑计划，不写用户源码。 */
export function analyzeScanArkUi(quality: QualityAnalysis, parser: ArkParser, file: AstNode, snapshot: TextSnapshot,
  evidenceId: string, input: Pick<ScanInput, 'targetApi' | 'maxDepth' | 'maxBuildComponents'>, sdk?: QualitySdk,
  componentCandidates = Infinity): void {
  const { run } = quality, k = parser.SyntaxKind;
  const maxBuildComponents = input.maxBuildComponents ?? 80;
  const childWalker = (visitor: (node: AstNode) => void) =>
    parser.childWalker?.(visitor) ?? ((node: AstNode) => parser.forEachChild(node, visitor));
  let lines: LineIndex | undefined;
  const text = (n: AstNode) => n?.getText(file) ?? '';
  const decorators = (n: AstNode): string[] => (n.modifiers ?? n.decorators ?? [])
    .filter((m: AstNode) => m.kind === k.Decorator)
    .map((m: AstNode) => text(m.expression).split('(')[0]);
  const enclosingStruct = (n: AstNode): AstNode => {
    for (let p = n.parent; p; p = p.parent) {
      if (p.kind === k.FunctionExpression || p.kind === k.FunctionDeclaration || p.kind === k.ClassDeclaration)
        return undefined;
      if (p.kind === k.StructDeclaration) return p;
    }
  };
  const renderScope = (n: AstNode): boolean => {
    for (let p = n.parent; p; p = p.parent)
      if (p.kind === k.MethodDeclaration || p.kind === k.FunctionDeclaration)
        return text(p.name) === 'build' && !!enclosingStruct(p) || decorators(p).some(d => d === 'Builder' || d === 'LocalBuilder');
    return false;
  };
  const rootCall = (n: AstNode): AstNode => {
    if (n?.kind === k.CallExpression && n.expression?.kind === k.PropertyAccessExpression) return rootCall(n.expression.expression);
    return n;
  };
  const uiRoot = (n: AstNode): boolean => {
    const root = rootCall(n);
    return root && (root.kind === k.EtsComponentExpression || root.kind === k.CallExpression) &&
      root.expression?.kind === k.Identifier && components.has(text(root.expression)) && renderScope(n);
  };
  const consumed = (struct: AstNode, property: string): boolean => {
    let found = false;
    const children = childWalker(inspect);
    function inspect(n: AstNode) {
      if (found) return;
      if (n.kind === k.PropertyAccessExpression && n.expression?.kind === k.ThisKeyword &&
        text(n.name) === property && renderScope(n)) found = true;
      if (!found) children(n);
    }
    if (struct) inspect(struct);
    return found;
  };
  function finding(ruleId: string, category: Finding['category'], n: AstNode, message: string, suggestion: string,
    start = n.getStart(file), end = n.getEnd()): Finding | undefined {
    if (!quality.capacity(category === 'state' ? 'state-granularity' : category === 'attribute' ? 'common-attributes' : 'nesting',
      snapshot.file)) return;
    const { severity, confidence } = qualityRuleMetadata(ruleId);
    const f: Finding = { id: stableHash([ruleId, snapshot.file, start, end]).slice(0, 24), ruleId, category,
      severity, confidence, file: snapshot.file, semanticAnchor: quality.semanticAnchor(n, file),
      range: { start, end }, ...(lines ??= new LineIndex(snapshot.text)).at(start), message, messageEn: englishRules[ruleId]?.[0], evidence: [evidenceId],
      applicableVersions: category === 'state' ? 'ArkUI V1/V2; static state update risk' : 'ArkUI ETS AST; internal static review policy',
      suggestion, suggestionEn: englishRules[ruleId]?.[1], fixCapability: 'manual', status: 'open' };
    if (ruleId === 'ARKUI-API-VERSION') f.applicableVersions = 'SDK ets/component/common.d.ts / select.d.ts @since 26.0.0';
    run.findings.push(f);
    return f;
  }
  // systemMaterial 已接管背景色、边框与阴影；同节点再设置这些属性属于 API 26 行为变更下的重复来源。
  const materialConflict = (root: AstNode) => {
    let upper = root;
    let material: AstNode;
    let flags = 0;
    while (upper.parent?.kind === k.PropertyAccessExpression && upper.parent.expression === upper &&
      upper.parent.parent?.kind === k.CallExpression) {
      upper = upper.parent.parent;
      const name = text(upper.expression?.name);
      if (name === 'systemMaterial') material = upper.expression?.name ?? upper;
      else {
        const index = materialAttributes.indexOf(name);
        if (index !== -1) flags |= 1 << index;
      }
    }
    if (material && flags) {
      const conflicts = materialAttributes.filter((_, index) => flags & (1 << index));
      finding('ARKUI-SYSTEM-MATERIAL-CONFLICT', 'attribute', material,
        `systemMaterial 已接管背景、边框与阴影，同一组件仍设置 ${conflicts.join('、')}`,
        '保留单一来源：只使用 systemMaterial，或移除重复的 backgroundColor/borderColor/borderWidth/shadow。来源：SDK common.d.ts systemMaterial 说明与沉浸光感最佳实践。');
    }
  };
  let depth = 0, deepest = 0;
  const maxDepth = input.maxDepth ?? 5;
  const visit = (n: AstNode): void => {
    const parentDepth = depth, siblingDeepest = deepest;
    const component = n.kind === k.EtsComponentExpression && renderScope(n);
    const nextDepth = component ? depth + 1 : depth;
    if (component && api26Containers.has(text(n.expression)) && input.targetApi !== null && (input.targetApi ?? 20) < 26)
      finding('ARKUI-API26-CONTAINER', 'structure', n.expression,
        `${text(n.expression)} 需要编译目标 API 26.0.0+，当前 API ${input.targetApi ?? 20}`,
        '升级编译/目标 SDK 到 API 26，或改用 List/WaterFlow 配合懒加载数据源；运行时版本判断不能提供旧编译 SDK 缺少的声明。来源：SDK ets/component API 26 容器声明。');
    if (n.kind === k.StructDeclaration && input.targetApi !== null && (input.targetApi ?? 20) < 26)
      for (const modifier of (n.modifiers ?? n.decorators ?? []) as AstNode[]) {
        if (modifier.kind !== k.Decorator) continue;
        const name = text(modifier.expression).split('(')[0];
        if (api26Decorators.has(name))
          finding('ARKUI-API26-DECORATOR', 'structure', modifier,
            `@${name} 需要编译目标 API 26.0.0+，当前 API ${input.targetApi ?? 20}`,
            '升级编译 SDK 到 API 26，或移除该生命周期装饰器；运行时版本判断不能提供旧编译 SDK 缺少的声明。来源：ArkUI API 26 生命周期装饰器声明。');
      }
    if (component || n.kind === k.CallExpression && rootCall(n) === n && uiRoot(n)) materialConflict(n);
    if (n.kind === k.CallExpression && n.expression?.kind === k.PropertyAccessExpression && uiRoot(n)) {
      const property = text(n.expression.name);
      const componentName = text(rootCall(n).expression);
      // API Level 相同不代表编译声明齐全：26.0.0 与 26.0.1 都是 API 26，
      // 必须对照实际 SDK 声明 @since 与当前 SDK platformVersion，未知版本不判违规。
      if (input.targetApi !== null && sdk) {
        const declaration = sdk.memberVersion(componentName, property);
        if (declaration && /^\d+\.\d+\.\d+$/.test(declaration.since) &&
          sdk.memberCompatible(componentName, property) === false) {
          const f = finding('ARKUI-SDK-DECLARATION-VERSION', 'attribute', n.expression.name,
            `${property} 的实际 SDK 声明要求 @since ${declaration.since}，当前编译 SDK 为 ${sdk.platformVersion ?? 'unknown'}；API Level 相同仍缺少该编译声明`,
            `升级编译 SDK 到 ${declaration.since} 或移除该调用；运行时 API Level 判断与降级分支不能替代缺失的编译声明。来源：SDK ets/component/${declaration.file} @since ${declaration.since}。`);
          if (f) f.applicableVersions = `SDK ets/component/${declaration.file} @since ${declaration.since}; compile SDK ${sdk.platformVersion}`;
        }
      }
      if (['systemMaterial', 'menuSystemMaterial'].includes(property)) {
        if (input.targetApi !== null && (input.targetApi ?? 20) < 26)
          finding('ARKUI-API-VERSION', 'attribute', n.expression.name,
            `${property} 需要编译目标 API 26.0.0+，当前 API ${input.targetApi ?? 20}`,
            '升级目标 SDK 或采用当前 SDK 支持的接口；运行时版本判断不能提供旧编译 SDK 缺少的声明。来源：SDK ets/component/common.d.ts 与 select.d.ts @since 26.0.0。');
        else if (input.targetApi !== null && componentName === 'TabContent' && property === 'systemMaterial')
          finding('ARKUI-MATERIAL-TABCONTENT', 'attribute', n.expression.name,
            'TabContent 不支持直接设置沉浸光感',
            '将材质配置放在符合条件的 Tabs 底部 TabBar；检查 barOverlap、方向与 BarPosition.End。来源：官方沉浸光感组件适配指南。');
      }
      const previous = n.expression.expression;
      if (duplicateLiteralAttributes.has(property) && previous?.kind === k.CallExpression &&
        previous.expression?.kind === k.PropertyAccessExpression && text(previous.expression.name) === property &&
        n.arguments?.length === 1 && previous.arguments?.length === 1 &&
        [k.StringLiteral, k.NumericLiteral, k.TrueKeyword, k.FalseKeyword].includes(n.arguments[0].kind) &&
        text(n.arguments[0]) === text(previous.arguments[0])) {
        const start = previous.getEnd();
        const end = n.getEnd();
        // 包含注释时不自动删，避免删掉用户说明。
        if (!/\/[/*]/.test(snapshot.text.slice(start, end))) {
          finding('ARKUI-DUPLICATE-ATTRIBUTE', 'attribute', n,
            `连续重复设置相同 ${property} 属性`, '移除后一处重复字面量设置，保留有效值。', n.expression.name.getStart(file) - 1, end);
        }
      }
    }
    // 全文件的调用节点是任何 build 内组件数的上界。
    if (componentCandidates > maxBuildComponents && n.kind === k.MethodDeclaration && text(n.name) === 'build' && enclosingStruct(n)) {
      let count = 0;
      const children = childWalker(countComponents);
      function countComponents(child: AstNode) {
        if (child.kind === k.EtsComponentExpression || child.kind === k.CallExpression && uiRoot(child) &&
          child.expression?.kind === k.Identifier) count++;
        children(child);
      }
      countComponents(n);
      if (count > maxBuildComponents)
        finding('ARKUI-BUILD-COMPLEXITY', 'structure', n.name, `build 包含 ${count} 个组件构造，超过配置 ${maxBuildComponents}`,
          '检查 build 职责与可复用组件边界；该静态计数用于审查，不直接证明帧率或运行性能。');
    }
    if (n.kind === k.BinaryExpression && n.operatorToken?.kind === k.EqualsToken &&
      n.left?.kind === k.PropertyAccessExpression && n.left.expression?.kind === k.ThisKeyword) {
      const struct = enclosingStruct(n);
      const property = struct?.members?.find((m: AstNode) => m.kind === k.PropertyDeclaration && text(m.name) === text(n.left.name));
      if (property && decorators(property).some(d => reactive.has(d))) {
        if (text(n.left) === text(n.right)) {
          const f = finding('ARKUI-STATE-SELF-ASSIGN', 'state', n, '响应式状态被赋回自身，可能产生无效更新', '核对更新意图，避免无效通知；不自动进行状态管理迁移。');
          let expr = n;
          while (expr.parent?.kind === k.ParenthesizedExpression) expr = expr.parent;
          const stmt = expr.parent;
          if (f && stmt?.kind === k.ExpressionStatement && stmt.expression === expr && stmt.parent?.kind === k.Block) {
            const siblings = stmt.parent.statements, i = siblings.indexOf(stmt);
            const prev = siblings[i - 1], next = siblings[i + 1];
            // 删除分号不能把两条相邻语句拼成调用、索引或运算，也不能启用新的指令序言。
            const joins = prev && next && snapshot.text[prev.end - 1] !== ';' &&
              '([`/+-<.'.includes(snapshot.text[next.getStart(file)]);
            const directive = next?.kind === k.ExpressionStatement && next.expression.kind === k.StringLiteral;
            const start = stmt.getStart(file), end = stmt.end, expectedText = snapshot.text.slice(start, end);
            if (i >= 0 && !joins && !directive && !/\/[/*]/.test(expectedText)) {
              f.fixCapability = 'safe-local';
              f.fixPlan = { file: snapshot.file, revision: snapshot.revision, contentHash: snapshot.contentHash,
                edits: [{ start, end, expectedText, newText: '' }] };
              f.suggestion += ' 预览：删除该无效赋值，不修改其它语句。';
            }
          }
        }
        const elements = n.right?.kind === k.ArrayLiteralExpression ? n.right.elements :
          n.right?.kind === k.ObjectLiteralExpression ? n.right.properties : [];
        if (elements?.length === 1 && [k.SpreadElement, k.SpreadAssignment].includes(elements[0].kind) &&
          text(elements[0].expression) === text(n.left) && consumed(struct, text(n.left.name))) {
          const f = finding('ARKUI-STATE-COPY-ONLY', 'state', n, '已消费的响应式状态仅整体浅复制，可能扩大更新范围',
            '核对是否需要新的对象身份或迭代副作用；没有实际值变化时审查整体替换的必要性，不自动改为成员更新。');
          if (f) f.confidence = 0.85;
        }
      }
    }
    // 同步按原顺序走子树；每次返回只向父层上报当前分支最深值。
    depth = deepest = nextDepth;
    visitChildren(n);
    if (component && nextDepth === maxDepth + 1) {
      const f = finding('ARKUI-NESTING-DEPTH', 'structure', n.expression,
        `此分支组件嵌套最深 ${deepest} 层，超过配置 ${maxDepth} 层`, '检查布局职责与可复用组件边界；此项是静态结构线索，不代表已发生卡顿。');
      if (f) {
        f.messageEn = `This branch reaches ${deepest} component levels, above the configured review threshold of ${maxDepth}.`;
        if (deepest === nextDepth) f.severity = 'low';
      }
    }
    depth = parentDepth;
    deepest = Math.max(siblingDeepest, deepest);
  };
  const visitChildren = childWalker(visit);
  visit(file);
}
