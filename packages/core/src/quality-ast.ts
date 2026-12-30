import type { TextSnapshot } from '@quallens/contracts';
import { scanChildWalker, type ArkParser, type AstNode } from './parser.js';
import { QualityAnalysis } from './quality-analysis.js';
import { type QualityLimits } from './quality-inputs.js';
import { type QualitySdk, isLocalSourceName, rootUiCall } from './quality-sdk.js';
import { analyzePerformanceAst } from './quality-performance.js';
import { analyzeLifecycleAst } from './quality-lifecycle.js';
import { analyzeLeakAst } from './quality-leaks.js';
import { analyzeArktsContract } from './quality-arkts.js';
import { analyzeArkuiExtraAst } from './quality-arkui-extra.js';
import { parseApiLevel } from './api-version.js';
import { analyzeConcurrencyAst } from './quality-concurrency.js';
import { sourceBindingLookup } from './quality-arguments.js';
import type { ApiDeprecationCatalog } from './quality-deprecated.js';

const reactive = new Set(['State', 'Local', 'Param', 'Prop', 'Link', 'ObjectLink', 'Provide', 'Consume', 'Provider', 'Consumer', 'StorageLink', 'StorageProp']);
const v1 = new Set(['State', 'Prop', 'Link', 'ObjectLink', 'Provide', 'Consume', 'StorageLink', 'StorageProp', 'Watch']);
const performanceSource = 'harmonyos-ui-dev-debug-tuning/text/17-rendering-list-performance.md';
const stateSource = 'harmonyos-ui-dev-debug-tuning/text/07-high-performance.md';
const SMALL_EAGER_LIST_LIMIT = 8;
const frequentCallbacks = new Set(['onScroll', 'onDidScroll', 'onWillScroll', 'onScrollIndex', 'onScrollFrameBegin',
  'onTouch', 'onAreaChange', 'onSizeChange']);
export function analyzeQualityAst(analysis: QualityAnalysis, parser: ArkParser, source: AstNode, snapshot: TextSnapshot,
  sdk: QualitySdk, limits: QualityLimits, targetApi: number | null, linkParents: boolean, catalog: ApiDeprecationCatalog) {
  const k = parser.SyntaxKind, text = (node: AstNode) => node?.getText(source) ?? '';
  const local = new Set<string>(), preorder: AstNode[] = [source];
  // 共享本文件的访问顺序与局部声明；大工程的无文档注释 AST 同时建立父节点关系。
  let parent = source, componentCandidates = 0;
  const children = scanChildWalker(parser, collect);
  function collect(node: AstNode) {
    preorder.push(node);
    if (linkParents) node.parent = parent;
    if (node.kind === k.CallExpression || node.kind === k.EtsComponentExpression) componentCandidates++;
    if (isLocalSourceName(node.kind, k) && node.name) local.add(text(node.name));
    const owner = parent;
    parent = node;
    children(node);
    parent = owner;
  }
  children(source);
  let bindings: ReturnType<typeof sourceBindingLookup> | undefined;
  const binding = (name: string, site: AstNode) => (bindings ??= sourceBindingLookup(parser, source, preorder))(name, site);
  const fileBindings = new Set<string>();
  for (const statement of source.statements ?? []) {
    if (statement.kind !== k.ImportDeclaration) continue;
    const module = statement.moduleSpecifier?.text;
    const clause = statement.importClause;
    if (module === '@ohos.file.fs' && clause?.name) fileBindings.add(text(clause.name));
    if (module === '@kit.CoreFileKit') for (const binding of clause?.namedBindings?.elements ?? [])
      if (text(binding.propertyName ?? binding.name) === 'fileIo') fileBindings.add(text(binding.name));
  }
  const decorators = (node: AstNode): string[] => (node?.modifiers ?? node?.decorators ?? [])
    .filter((m: AstNode) => m.kind === k.Decorator).map((m: AstNode) => text(m.expression).split('(')[0]);
  const structOf = (node: AstNode): AstNode => {
    for (let p = node.parent; p; p = p.parent) {
      if (p.kind === k.FunctionExpression || p.kind === k.FunctionDeclaration || p.kind === k.ClassDeclaration) return;
      if (p.kind === k.StructDeclaration) return p;
    }
  };
  const renders = (node: AstNode, allowCallback = false): boolean => {
    for (let p = node.parent; p; p = p.parent) {
      if (!allowCallback && (p.kind === k.ArrowFunction || p.kind === k.FunctionExpression)) return false;
      if (p.kind === k.MethodDeclaration || p.kind === k.FunctionDeclaration)
        return text(p.name) === 'build' && !!structOf(p) || decorators(p).some(d => d === 'Builder' || d === 'LocalBuilder');
    }
    return false;
  };
  const uiRoot = (node: AstNode): AstNode => {
    // 多个规则遍历所有节点；非调用节点不需要做链式组件判定。
    if (node?.kind !== k.CallExpression && node?.kind !== k.EtsComponentExpression) return;
    const root = rootUiCall(node, parser);
    if (!root || (root.kind !== k.EtsComponentExpression && root.kind !== k.CallExpression) ||
      root.expression?.kind !== k.Identifier) return;
    const name = text(root.expression);
    if (!local.has(name) && sdk.declarations.has(`${name}Attribute`) && renders(node, true)) return root;
  };
  const report = analysis.node.bind(analysis);
  const literalLength = (node: AstNode): number | undefined =>
    node?.kind === k.ArrayLiteralExpression && !node.elements.some((element: AstNode) => element.kind === k.SpreadElement)
      ? node.elements.length : undefined;
  // A const binding does not freeze an array. Trust a private file constant only
  // when every other occurrence is a direct data argument to the SDK component.
  const fixedLists = new Map<string, { name: AstNode; length: number }>();
  for (const statement of source.statements ?? []) {
    if (statement.kind !== k.VariableStatement || statement.modifiers?.length ||
      statement.declarationList.getFirstToken(source)?.kind !== k.ConstKeyword) continue;
    for (const declaration of statement.declarationList.declarations) {
      const length = literalLength(declaration.initializer);
      if (declaration.name.kind === k.Identifier && length !== undefined)
        fixedLists.set(text(declaration.name), { name: declaration.name, length });
    }
  }
  if (fixedLists.size) {
    const checkUse = (node: AstNode) => {
      if (node.kind === k.Identifier) {
        const name = text(node), binding = fixedLists.get(name), call = node.parent;
        if (binding && node !== binding.name &&
          !(call?.arguments?.[0] === node && text(call.expression) === 'ForEach' && uiRoot(call) === call)) fixedLists.delete(name);
      }
      if (fixedLists.size) parser.forEachChild(node, checkUse);
    };
    checkUse(source);
  }
  const shadowed = (name: string, node: AstNode): boolean => {
    for (let p = node.parent; p; p = p.parent) {
      if (p.parameters?.some((parameter: AstNode) => text(parameter.name) === name)) return true;
      if (p.statements?.some((statement: AstNode) =>
        statement.kind === k.VariableStatement &&
        statement.declarationList.declarations.some((d: AstNode) => text(d.name) === name))) return true;
    }
    return false;
  };
  const arrayNameShadowed = local.has('Array') || (source.statements ?? []).some((s: AstNode) =>
    text(s.name) === 'Array' || s.importClause?.namedBindings?.name?.text === 'Array');
  const arrayFromLength = (data: AstNode): number | undefined => {
    const callee = data?.expression, argument = data?.arguments?.[0];
    if (arrayNameShadowed || data.kind !== k.CallExpression || data.questionDotToken || data.arguments.length !== 1 ||
      callee?.kind !== k.PropertyAccessExpression || callee.questionDotToken || callee.expression?.kind !== k.Identifier ||
      callee.expression.text !== 'Array' || callee.name?.text !== 'from' || shadowed('Array', data) ||
      argument?.kind !== k.ObjectLiteralExpression || argument.properties.length !== 1) return;
    const property = argument.properties[0];
    if (property.kind !== k.PropertyAssignment || property.name?.kind !== k.Identifier || property.name.text !== 'length' ||
      property.initializer?.kind !== k.NumericLiteral) return;
    const count = Number(property.initializer.text);
    if (Number.isSafeInteger(count) && count >= 0 && count < 2 ** 32) return count;
  };
  const typedArray = (receiver: AstNode, site: AstNode): boolean => {
    if (receiver?.kind === k.ArrayLiteralExpression) return true;
    if (receiver?.kind !== k.PropertyAccessExpression || receiver.expression?.kind !== k.ThisKeyword) return false;
    const field = structOf(site)?.members?.find((m: AstNode) =>
      m.kind === k.PropertyDeclaration && text(m.name) === text(receiver.name));
    return field?.type?.kind === k.ArrayType || (!arrayNameShadowed && field?.type?.kind === k.TypeReference &&
      text(field.type.typeName) === 'Array' && field.type.typeArguments?.length === 1);
  };
  const reportedKeys = new Set<AstNode>();
  const listKey = (site: AstNode): AstNode => {
    for (let p = site.parent; p; p = p.parent) {
      if (p.kind === k.ArrowFunction || p.kind === k.FunctionExpression) {
        const call = p.parent;
        if (call?.arguments?.[2] !== p || !renders(call)) return undefined;
        const name = text(call.expression);
        return (name === 'ForEach' || name === 'LazyForEach') && uiRoot(call) === call &&
          !shadowed(name, call) ? p : undefined;
      }
      if (p.kind === k.MethodDeclaration || p.kind === k.FunctionDeclaration || p.kind === k.ClassDeclaration) return undefined;
    }
  };
  const frequentCallback = (node: AstNode): AstNode => {
    for (let p = node.parent; p; p = p.parent) {
      if ([k.ArrowFunction, k.FunctionExpression].includes(p.kind)) {
        const call = p.parent, root = uiRoot(call);
        return root && call.kind === k.CallExpression && call.expression?.kind === k.PropertyAccessExpression &&
          call.arguments?.[0] === p && frequentCallbacks.has(text(call.expression.name)) &&
          sdk.supports(text(root.expression), text(call.expression.name)) === true ? call : undefined;
      }
      if ([k.MethodDeclaration, k.FunctionDeclaration].includes(p.kind)) return undefined;
    }
  };
  const sdkEvidence = (finding: ReturnType<typeof report>, declarationFile: string) => {
    const snapshot = sdk.files.find(file => file.file === declarationFile);
    if (finding && snapshot) finding.evidence.push(`source:SDK/ets/component/${declarationFile}:${snapshot.contentHash.slice(0, 12)}`);
  };
  const consumers = new Map<AstNode, Map<string, Set<number>>>();
  for (const id of ['nesting', 'state-granularity', 'page-performance', 'component-spec', 'color-modes'] as const)
    analysis.checked(id, snapshot.file);
  if (sdk.declarations.has('CommonMethod')) analysis.checked('common-attributes', snapshot.file);
  analysis.missing('common-attributes', '仅核对已读取 SDK 的通用属性声明支持；参数重载、自定义扩展与运行时生效需编译/真机验证',
    'Only common attribute support in the loaded SDK was checked; overloads, extensions and runtime effects require compilation or device testing');
  if (targetApi === null) analysis.missing('common-attributes', '目标 API 未确定，未判定版本兼容性',
    'Target API is unknown; version compatibility was not evaluated');
  analysis.missing('state-granularity', '仅统计直接 SDK 组件构造消费；自定义组件、跨文件依赖及生成器回调未展开',
    'Only direct SDK component constructor consumers were counted; custom components, cross-file dependencies and generator callbacks were not expanded');
  function visit(node: AstNode) {
    if (node.kind === k.CallExpression && node.expression?.kind === k.PropertyAccessExpression) {
      const receiver = text(node.expression.expression), method = text(node.expression.name);
      const jsonWork = receiver === 'JSON' && ['parse', 'stringify'].includes(method) &&
        !local.has('JSON') && !shadowed('JSON', node);
      const syncIo = fileBindings.has(receiver) && !shadowed(receiver, node) &&
        /^(?:open|close|read|write|readText|stat|access|listFile|mkdir|unlink|rename|copyFile|fsync)Sync$/.test(method);
      if ((method === 'sort' || method === 'toSorted') && renders(node) && typedArray(node.expression.expression, node))
        report('page-performance', snapshot, source, node, 'ARKUI-RENDER-ARRAY-SORT', 'structure',
          method === 'sort' ? '渲染求值原地排序数组' : '渲染求值复制并排序数组',
          method === 'sort' ? 'Render evaluation sorts an array in place' : 'Render evaluation copies and sorts an array',
          '在数据变化时更新排序结果；核对原地修改的语义，用 Trace 确认耗时。',
          'Update the sorted result at the data boundary; check mutation semantics and measure cost with Trace.',
          'Direct array call; compiler API availability and runtime cost are separate', 0.9);
      if (((receiver === 'Math' && method === 'random') || (receiver === 'Date' && method === 'now')) &&
        !local.has(receiver) && !shadowed(receiver, node)) {
        const key = listKey(node);
        if (key && !reportedKeys.has(key)) {
          reportedKeys.add(key);
          report('page-performance', snapshot, source, node, 'ARKUI-LIST-UNSTABLE-KEY', 'structure',
            '列表键直接读取随机数或当前时间，刷新之间无法保证稳定',
            'The list key reads randomness or the current time and may change across updates',
            '使用数据已有的稳定唯一标识；需要生成标识时，在数据进入列表之前生成并保存。',
            'Use a stable unique data identifier, or generate and persist it before rendering the list.',
            'SDK ForEach/LazyForEach key callback; direct built-in calls only', 0.9);
        }
      }
      if (jsonWork && method === 'parse' && renders(node))
        report('page-performance', snapshot, source, node, 'ARKUI-RENDER-JSON-PARSE', 'structure',
          '渲染求值直接解析 JSON，重复更新可能放大解析成本', 'Render evaluation parses JSON on repeated updates',
          '在数据到达时解析并保存类型明确的结果，用 Trace 核对实际成本。来源：official/best-practices/bpta-high-performance-json-parsing.md。',
          'Parse at the data boundary and keep a typed result; verify cost with Trace. Source: official/best-practices/bpta-high-performance-json-parsing.md.',
          'ArkUI V1/V2; static call site, no measured duration', 0.85);
      if (jsonWork && method === 'stringify' && renders(node))
        report('page-performance', snapshot, source, node, 'ARKUI-RENDER-SERIALIZATION', 'structure',
          '渲染求值直接序列化对象，状态更新可能重复执行同步工作',
          'Render evaluation serializes an object directly; state updates may repeat synchronous work',
          `将序列化移至明确的数据更新边界并缓存结果；用 Trace 核对耗时与输入规模。来源：${stateSource}。`,
          `Serialize at an explicit data update boundary and cache the result; verify duration and input size with Trace. Source: ${stateSource}.`,
          'ArkUI V1/V2; static risk, no duration measurement', 0.85);
      if (syncIo && renders(node))
        report('page-performance', snapshot, source, node, 'ARKUI-RENDER-SYNC-IO', 'structure',
          '渲染求值直接调用同步文件 API，可能阻塞 UI 线程',
          'Render evaluation calls a synchronous file API, which may block the UI thread',
          `将 I/O 移至异步业务流程，用状态呈现完成结果；用 Trace 核对实际阻塞。来源：${stateSource}。`,
          `Move I/O to an asynchronous business flow and display its result through state; verify blocking with Trace. Source: ${stateSource}.`,
          'Core File Kit / @ohos.file.fs; static render call, runtime verification required', 0.9);
      if ((jsonWork || syncIo) && frequentCallback(node))
        report('page-performance', snapshot, source, node, 'ARKUI-HIGH-FREQUENCY-SYNC-WORK', 'structure',
          '高频 UI 回调直接执行同步工作，可能增加主线程负担',
          'A frequent UI callback performs synchronous work on the main thread',
          '核对输入规模与触发频率，将必要工作移至数据边界或合适的异步流程。来源：official/best-practices/bpta-time-optimization-of-the-main-thread.md。',
          'Check input size and frequency; move necessary work to a data boundary or suitable asynchronous flow. Source: official/best-practices/bpta-time-optimization-of-the-main-thread.md.',
          'SDK-verified UI callback; direct calls only, not measured jank', 0.85);
    }
    if (node.kind === k.PropertyDeclaration && decorators(node).some(d => v1.has(d)) &&
      decorators(structOf(node)).includes('ComponentV2'))
      report('component-spec', snapshot, source, node.name, 'ARKUI-V2-V1-DECORATOR', 'state',
        'ComponentV2 字段使用 V1 状态装饰器', 'A ComponentV2 field uses a V1 state decorator',
        '核对 V2 状态管理约束，不自动迁移；来源：arkts-state-management-v2 的 V1/V2 边界。',
        'Review the V1/V2 state boundary; migration is not automatic. Source: arkts-state-management-v2.',
        'ArkUI ComponentV2 / API 12+', 1);
    if (node.kind === k.PropertyAccessExpression && node.expression?.kind === k.ThisKeyword && renders(node)) {
      const struct = structOf(node), propertyName = text(node.name);
      const property = struct?.members?.find((m: AstNode) => m.kind === k.PropertyDeclaration && text(m.name) === propertyName);
      if (property && decorators(property).some(d => reactive.has(d))) {
        for (let p = node.parent; p && p !== struct; p = p.parent) {
          const root = uiRoot(p);
          if (root && (p.kind === k.CallExpression || p.kind === k.EtsComponentExpression)) {
            const fields = consumers.get(struct) ?? new Map<string, Set<number>>();
            const sites = fields.get(propertyName) ?? new Set<number>();
            sites.add(root.getStart(source)); fields.set(propertyName, sites); consumers.set(struct, fields);
            break;
          }
        }
      }
    }
    const assigned = node.kind === k.BinaryExpression && node.operatorToken?.kind >= k.FirstAssignment &&
      node.operatorToken?.kind <= k.LastAssignment ? node.left :
      [k.PrefixUnaryExpression, k.PostfixUnaryExpression].includes(node.kind) &&
        [k.PlusPlusToken, k.MinusMinusToken].includes(node.operator) ? node.operand : undefined;
    if ((assigned?.kind === k.PropertyAccessExpression || assigned?.kind === k.ElementAccessExpression) && renders(node)) {
      let member = assigned;
      while ((member.kind === k.PropertyAccessExpression || member.kind === k.ElementAccessExpression) &&
        member.expression?.kind !== k.ThisKeyword) member = member.expression;
      const struct = structOf(node);
      const direct = member === assigned && member.kind === k.PropertyAccessExpression;
      const name = member.kind === k.PropertyAccessExpression ? text(member.name) :
        member.kind === k.ElementAccessExpression && member.argumentExpression?.kind === k.StringLiteral ? member.argumentExpression.text : '';
      const field = member.expression?.kind === k.ThisKeyword && name && struct?.members?.find((m: AstNode) =>
        m.kind === k.PropertyDeclaration && text(m.name) === name && decorators(m).some(d => reactive.has(d)));
      const finding = field && report('state-granularity', snapshot, source, node, 'ARKUI-STATE-RENDER-WRITE', 'state',
        direct ? 'build 求值期间直接修改响应式状态' : 'build 求值期间修改响应式字段的成员或索引',
        direct ? 'Reactive state is written directly during build evaluation' : 'Build evaluation writes a member or index rooted in reactive state',
        `将状态更新移至明确的事件或业务流程，检查重复更新；来源：${stateSource}。`,
        `Move updates to an explicit event or business flow and inspect repeated updates. Source: ${stateSource}.`,
        'ArkUI V1/V2; static render evaluation', direct ? 0.95 : 0.9);
      // 是否触发深层观测取决于状态模型；保留原规则 ID，但新范围不进入默认门禁。
      if (finding && !direct) finding.severity = 'low';
    }
    const root = uiRoot(node);
    if (root && node.kind === k.CallExpression && node.expression?.kind === k.PropertyAccessExpression) {
      const name = text(root.expression), property = text(node.expression.name);
      const callback = node.arguments?.[0];
      if (frequentCallbacks.has(property) && sdk.supports(name, property) === true &&
        [k.ArrowFunction, k.FunctionExpression].includes(callback?.kind) &&
        callback.body?.kind === k.Block && callback.body.statements.length === 0)
        report('page-performance', snapshot, source, callback, 'ARKUI-EMPTY-HIGH-FREQUENCY-CALLBACK', 'structure',
          '高频事件注册了空回调，可能产生无效通知', 'A frequent event has an empty callback',
          '若无需观测请移除注册；若用于特殊触发需人工确认。来源：official/best-practices/bpta-ui-component-performance-optimization.md。',
          'Remove unused observation; confirm intentional trigger behavior manually. Source: official/best-practices/bpta-ui-component-performance-optimization.md.',
          'SDK-verified callback; static registration risk', 0.8);
      if (name === 'Web' && property === 'fileAccess' && sdk.supports(name, property) === true &&
        callback?.kind === k.TrueKeyword)
        report('component-spec', snapshot, source, node, 'ARKWEB-FILE-ACCESS', 'attribute',
          'ArkWeb 显式允许文件访问，需要核对页面信任边界', 'ArkWeb explicitly enables file access; review page trust boundaries',
          '无本地文件需求时设为 false；有需求时检查加载来源、路径与 JS 桥权限。来源：official/best-practices/bpta-arkweb-component-security.md。',
          'Disable when local files are unnecessary; otherwise review origins, paths and bridge privileges. Source: official/best-practices/bpta-arkweb-component-security.md.',
          'ArkWeb; configuration review, not proof of exploitability', 0.75);
      const common = sdk.declarations.get('CommonMethod');
      const memberVersion = sdk.memberVersion(name, property);
      const memberApi = memberVersion ? parseApiLevel(memberVersion.since) : undefined;
      if (memberVersion && targetApi !== null && memberApi !== undefined && memberApi > targetApi &&
        !['systemMaterial', 'menuSystemMaterial'].includes(property)) {
        const finding = report('common-attributes', snapshot, source, node.expression.name, 'ARKUI-SDK-MEMBER-VERSION', 'attribute',
          `${name}.${property} 需要 API ${memberVersion.since}+，当前 target API ${targetApi}`,
          `${name}.${property} requires API ${memberVersion.since}+; target API is ${targetApi}`,
          `核对编译 SDK 与兼容策略；来源：SDK ets/component/${memberVersion.file} @since ${memberVersion.since}。`,
          `Review the compile SDK and compatibility strategy. Source: SDK ets/component/${memberVersion.file} @since ${memberVersion.since}.`,
          `SDK ${sdk.version ?? 'unknown'}; @since ${memberVersion.since}`);
        sdkEvidence(finding, memberVersion.file);
      }
      if (common?.methods.has(property) && sdk.supports(name, property) === false) {
        const declaration = sdk.declarations.get(`${name}Attribute`)!;
        const finding = report('common-attributes', snapshot, source, node.expression.name, 'ARKUI-UNSUPPORTED-COMMON-ATTRIBUTE', 'attribute',
          `${name} 不支持通用属性/事件 ${property}`, `${name} does not support the common attribute/event ${property}`,
          `移到支持该属性的子组件；来源：SDK ets/component/${declaration.file} 的 ${declaration.name}（未继承 CommonMethod）。`,
          `Apply it to a supported child component. Source: SDK ets/component/${declaration.file}, ${declaration.name} (no CommonMethod inheritance).`,
          `SDK ${sdk.version ?? 'unknown'}; ${name} @since ${declaration.since ?? 'unknown'}`);
        sdkEvidence(finding, declaration.file);
        sdkEvidence(finding, 'common.d.ts');
      }
      if (['fontColor', 'backgroundColor', 'borderColor', 'fillColor'].includes(property) &&
        node.arguments?.[0]?.kind === k.StringLiteral && /^#[0-9a-f]{3,8}$/i.test(node.arguments[0].text))
        report('color-modes', snapshot, source, node.arguments[0], 'ARKUI-HARDCODED-COLOR', 'attribute',
          '组件使用固定颜色字面量，需检查深浅色适配', 'A fixed color literal requires a color-mode review',
          '优先使用系统或可切换颜色资源；品牌/不变色可以保留，需真机核对对比度。来源：harmonyos-arkui-theme/text/03-app-color-mode-and-theme-switching.md。',
          'Prefer system or mode-aware color resources. Intentional invariant colors can remain; verify device contrast. Source: harmonyos-arkui-theme/text/03-app-color-mode-and-theme-switching.md.',
          'ArkUI resources; static risk, no contrast measurement', 0.75);
    }
    if (root === node && ['ForEach', 'LazyForEach'].includes(text(root.expression))) {
      const name = text(root.expression), key = node.arguments?.[2];
      const declaration = sdk.declarations.get(`${name}Attribute`)!;
      const versions = `SDK ${sdk.version ?? 'unknown'}; ${name} @since ${declaration.since ?? 'unknown'}`;
      const result = key?.kind === k.ArrowFunction ? (key.body?.kind === k.Block ?
        key.body.statements?.length === 1 && key.body.statements[0].kind === k.ReturnStatement ? key.body.statements[0].expression : undefined
        : key.body) : undefined;
      if (result && [k.StringLiteral, k.NumericLiteral, k.TrueKeyword, k.FalseKeyword].includes(result.kind))
        report('component-spec', snapshot, source, result, 'ARKUI-ITERATION-CONSTANT-KEY', 'structure',
          `${name} 的键生成器返回固定字面量，多个项目将重复 key`, `${name} returns a constant key, causing duplicate keys for multiple items`,
          '使用每项唯一、稳定的业务标识；来源：harmonyos-ui-rendering-control/text/02-foreach.md。',
          'Use a stable, unique business identifier per item. Source: harmonyos-ui-rendering-control/text/02-foreach.md.', versions);
      const indexName = key?.parameters?.[1]?.name;
      if (result && indexName && (text(result) === text(indexName) ||
        result.kind === k.CallExpression && result.expression?.kind === k.PropertyAccessExpression &&
        text(result.expression.expression) === text(indexName) && text(result.expression.name) === 'toString'))
        report('component-spec', snapshot, source, result, 'ARKUI-ITERATION-INDEX-KEY', 'structure',
          `${name} 仅用数组索引生成 key，增删或重排时可能关联错误`, `${name} uses only an array index as key; insertions or reordering may associate the wrong item`,
          '优先采用稳定业务 ID；不可变顺序可人工确认。来源：harmonyos-ui-rendering-control/text/02-foreach.md。',
          'Prefer a stable business ID; an invariant order can be reviewed manually. Source: harmonyos-ui-rendering-control/text/02-foreach.md.', versions, 0.85);
      if (key) {
        function inspectKey(child: AstNode) {
          if (child.kind === k.CallExpression && child.expression?.kind === k.PropertyAccessExpression &&
            text(child.expression.expression) === 'JSON' && text(child.expression.name) === 'stringify')
            report('page-performance', snapshot, source, child, 'ARKUI-KEY-SERIALIZATION', 'structure',
              '键生成器执行 JSON.stringify，可能增加高频求值成本', 'JSON.stringify in a key generator may increase repeated evaluation cost',
              `先核对列表规模与键求值频率，用 Trace 对比稳定业务 ID 的收益。来源：${performanceSource}。`,
              `Check list size and key frequency, then compare a stable business ID with Trace. Source: ${performanceSource}.`, versions, 0.85);
          parser.forEachChild(child, inspectKey);
        }
        inspectKey(key);
      }
      if (name === 'ForEach' && node.arguments?.[0]) {
        const data = node.arguments[0];
        const length = literalLength(data) ?? (data.kind === k.Identifier ? fixedLists.get(text(data))?.length : arrayFromLength(data));
        for (let p = node.parent; p; p = p.parent) {
          if (uiRoot(p) === p && ['List', 'Grid', 'WaterFlow', 'Swiper'].includes(text(p.expression))) {
            if (length !== undefined && length <= SMALL_EAGER_LIST_LIMIT) break;
            const finding = report('page-performance', snapshot, source, node.expression, 'ARKUI-EAGER-DYNAMIC-LIST', 'structure',
              length === undefined ? 'ForEach 全量创建；数据规模未知，需核对实际列表长度' : `ForEach 静态可见全量创建 ${length} 项，超过 ${SMALL_EAGER_LIST_LIMIT} 项审查阈值`,
              length === undefined ? 'ForEach creates all items; dataset size is unknown' : `ForEach creates ${length} statically known items, above the review threshold of ${SMALL_EAGER_LIST_LIMIT}`,
              `小列表可保留；核对列表规模，用 Trace 测量首帧耗时，再评估 LazyForEach/Repeat。来源：${performanceSource}。`,
              `Keep small lists eager. Check item count and measure first-frame time with Trace before considering LazyForEach/Repeat. Source: ${performanceSource}.`,
              `${versions}; static review policy, no measured runtime cost`, length === undefined ? 0.7 : 0.9);
            if (finding && length === undefined) finding.severity = 'low';
            break;
          }
          if (p.kind === k.MethodDeclaration) break;
        }
      }
    }
    if (node.kind === k.EtsComponentExpression && !local.has(text(node.expression)) &&
      ['WithTheme', 'TabContent'].includes(text(node.expression))) {
      const children = node.body?.statements ?? node.statements ?? [];
      const direct = children.filter((s: AstNode) => {
        const child = s.kind === k.ExpressionStatement ? s.expression : s;
        return child?.kind === k.EtsComponentExpression || child?.kind === k.CallExpression && uiRoot(child);
      });
      if (direct.length > 1) report('component-spec', snapshot, source, node.expression, 'ARKUI-SINGLE-CHILD', 'structure',
        `${text(node.expression)} 仅支持一个直接子组件，当前有 ${direct.length} 个`,
        `${text(node.expression)} supports one direct child; ${direct.length} were found`,
        '用合法容器包裹子组件；来源：SDK with_theme.d.ts / tab_content.d.ts 与本地组件指南。',
        'Wrap the children in a supported container. Source: SDK with_theme.d.ts / tab_content.d.ts and local component guides.',
        `SDK ${sdk.version ?? 'unknown'}; ${text(node.expression)} declaration contract`);
    }
  }
  for (const node of preorder) visit(node);
  analyzePerformanceAst(analysis, parser, source, snapshot, sdk, uiRoot, renders, structOf, local, preorder);
  analyzeLifecycleAst(analysis, parser, source, snapshot, sdk, uiRoot, structOf, local, preorder);
  analyzeLeakAst(analysis, parser, source, snapshot, sdk, structOf, local, preorder);
  analyzeArktsContract(analysis, parser, source, snapshot, targetApi, preorder, binding, catalog);
  analyzeArkuiExtraAst(analysis, parser, source, snapshot, sdk, uiRoot, structOf, preorder, binding, sdkEvidence);
  let maximum = analysis.dimension('state-granularity').metrics.maxObservedConsumers as number ?? 0;
  for (const [struct, fields] of consumers) for (const [name, sites] of fields) {
    maximum = Math.max(maximum, sites.size);
    if (sites.size > limits.maxStateConsumers) {
      const field = struct.members.find((m: AstNode) => text(m.name) === name);
      report('state-granularity', snapshot, source, field.name, 'ARKUI-STATE-FANOUT', 'state',
        `${name} 被 ${sites.size} 个独立组件构造消费，超过审查阈值 ${limits.maxStateConsumers}`,
        `${name} is consumed by ${sites.size} distinct component constructors, above the review threshold ${limits.maxStateConsumers}`,
        `静态消费点数量不等于实际刷新次数；先用 Trace 核对更新频率与范围再拆分。阈值不是 SDK 上限。来源：${stateSource}。`,
        `Static consumer counts are not refresh counts; check update frequency and scope with Trace before splitting state. The threshold is not an SDK limit. Source: ${stateSource}.`,
        'ArkUI V1/V2; static direct consumer sites', 0.8);
    }
  }
  analysis.dimension('state-granularity').metrics.maxObservedConsumers = maximum;
  analyzeConcurrencyAst(analysis, parser, source, snapshot, preorder);
  return { local, preorder, componentCandidates };
}
