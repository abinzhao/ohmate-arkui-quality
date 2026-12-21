import path from 'node:path';
import { GovernanceAnalysis } from './model.js';
import type { AstNode } from '../parser.js';
import type { TextSnapshot } from '@quallens/contracts';
import { rootUiCall } from '../quality-sdk.js';

const mvvmSource = 'hmos-arkui-mvvm-pattern/SKILL.md';
const patternSource = 'harmonyos-project-patterns/SKILL.md';
type Layer = 'view' | 'component' | 'viewmodel' | 'model' | 'common' | 'other';
const io = /^@(?:ohos\.net\.http|kit\.NetworkKit:http|ohos\.data\.relationalStore|kit\.ArkData:relationalStore|ohos\.file\.fs|kit\.CoreFileKit:fileIo|ohos\.data\.preferences|kit\.ArkData:preferences|ohos\.request|kit\.BasicServicesKit:request)\./;

function layerOf(file: string): Layer {
  if (/(^|\/)(pages?|views?)\//.test(file)) return 'view';
  if (/(^|\/)(components?|widgets?)\//.test(file)) return 'component';
  if (/(^|\/)(viewmodels?|vms?)\//.test(file)) return 'viewmodel';
  if (/(^|\/)(models?|data|repository|repositories|services?)\//.test(file)) return 'model';
  if (/(^|\/)(common|shared|utils?)\//.test(file)) return 'common';
  return 'other';
}

function resolve(from: string, specifier: string, files: Set<string>): string | undefined {
  if (!specifier.startsWith('.')) return;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier));
  for (const candidate of [base, `${base}.ets`, `${base}.ts`, `${base}/Index.ets`, `${base}/index.ets`])
    if (files.has(candidate)) return candidate;
  return;
}

/** Read-only layering review: imports, render-time IO, AppStorage use and import cycles. */
export function analyzeArchitecture(a: GovernanceAnalysis) {
  const files = new Set(a.sources.map(item => item.snapshot.file));
  const kind = a.parser!.SyntaxKind;
  const astByFile = new Map(a.sources.map(item => [item.snapshot.file, item.ast]));
  const declarationKinds = new Set([kind.ImportDeclaration, kind.ClassDeclaration, kind.FunctionDeclaration,
    kind.InterfaceDeclaration, kind.EnumDeclaration, kind.TypeAliasDeclaration, kind.StructDeclaration,
    kind.ModuleDeclaration].filter((value): value is number => typeof value === 'number'));
  const inventory = new Map<Layer, string[]>();
  const graph = new Map<string, string[]>(), importsAt = new Map<string, Map<string, AstNode>>();
  const cross: (string | number)[][] = [], cycles: string[][] = [];
  const storage = new Map<string, { writes: Map<string, { node: AstNode; snapshot: TextSnapshot }>;
    reads: Set<string>; links: Set<string>; first: { node: AstNode; snapshot: TextSnapshot } }>();
  const recordStorage = (key: string, kind: 'write' | 'read' | 'link', node: AstNode, snapshot: TextSnapshot) => {
    if (!key || key.length > 128) return;
    const entry = storage.get(key) ?? { writes: new Map(), reads: new Set(), links: new Set(), first: { node, snapshot } };
    if (kind === 'write') entry.writes.set(snapshot.file, { node, snapshot });
    else if (kind === 'read') entry.reads.add(snapshot.file);
    else entry.links.add(snapshot.file);
    storage.set(key, entry);
  };
  for (const { snapshot, ast } of a.sources) {
    const k = a.parser!.SyntaxKind, text = (node: AstNode) => node?.getText(ast) ?? '';
    const layer = layerOf(snapshot.file);
    inventory.set(layer, [...(inventory.get(layer) ?? []), snapshot.file]);
    const decorators = (node: AstNode): string[] => [...(node?.modifiers ?? []), ...(node?.decorators ?? []),
      ...(node?.illegalDecorators ?? [])].filter(m => m.kind === k.Decorator).map(m => text(m.expression).split('(')[0]);
    const enclosingStruct = (node: AstNode): AstNode => {
      for (let parent = node.parent; parent; parent = parent.parent) {
        if ([k.FunctionExpression, k.FunctionDeclaration, k.ClassDeclaration].includes(parent.kind)) return;
        if (parent.kind === k.StructDeclaration) return parent;
      }
    };
    const renderScope = (node: AstNode): boolean => {
      for (let parent = node.parent; parent; parent = parent.parent) {
        if ([k.ArrowFunction, k.FunctionExpression].includes(parent.kind)) {
          const call = parent.parent, attribute = call?.expression;
          // 直接挂到 ArkUI 组件事件上的函数在交互时运行；不跳过 ForEach 或立即执行的回调。
          if (call?.kind === k.CallExpression && call.arguments?.includes(parent) &&
            attribute?.kind === k.PropertyAccessExpression && /^on[A-Z]/.test(text(attribute.name))) {
            const component = rootUiCall(attribute.expression, a.parser!);
            if ([k.CallExpression, k.EtsComponentExpression].includes(component?.kind) &&
              component.expression?.kind === k.Identifier && /^[A-Z]/.test(text(component.expression))) return false;
          }
        }
        if (parent.kind === k.MethodDeclaration || parent.kind === k.FunctionDeclaration)
          return text(parent.name) === 'build' && !!enclosingStruct(parent) ||
            decorators(parent).some(d => d === 'Builder' || d === 'LocalBuilder');
      }
      return false;
    };
    const imports = a.imports(ast), edges: string[] = [], at = new Map<string, AstNode>();
    for (const statement of ast.statements ?? []) {
      if (statement.kind !== k.ImportDeclaration || !statement.moduleSpecifier?.text) continue;
      const target = resolve(snapshot.file, statement.moduleSpecifier.text, files);
      const clause = statement.importClause, named = clause?.namedBindings?.elements;
      const typeOnly = clause?.isTypeOnly || (!clause?.name && named?.length && named.every((binding: AstNode) => binding.isTypeOnly));
      if (target && !typeOnly) { edges.push(target); at.set(target, statement); }
      if (['view', 'component'].includes(layer) && /(^|\/)(models?|data|repository|repositories|services?)\//.test(statement.moduleSpecifier.text))
        cross.push([snapshot.file, layerOf(target ?? statement.moduleSpecifier.text), statement.moduleSpecifier.text]);
    }
    graph.set(snapshot.file, edges); importsAt.set(snapshot.file, at);
    let firstIo: AstNode | undefined, appStorageSeen = false;
    a.walk(ast, (node: AstNode) => {
      if (node.kind === k.CallExpression && node.expression?.kind === k.PropertyAccessExpression) {
        const owner = text(node.expression.expression), method = text(node.expression.name);
        if (['AppStorage', 'LocalStorage', 'PersistentStorage'].includes(owner) &&
          ['set', 'setOrCreate', 'get', 'link', 'prop'].includes(method) && !a.shadowed(owner, node)) {
          const key = node.arguments?.[0]?.kind === k.StringLiteral ? node.arguments[0].text : undefined;
          if (key) recordStorage(key, method === 'set' || method === 'setOrCreate' ? 'write' : 'read', node, snapshot);
        }
      }
      if (node.kind === k.Decorator) {
        const match = /^@(?:StorageLink|StorageProp)\(\s*['"]([^'"]+)['"]/.exec(text(node));
        if (match) recordStorage(match[1], 'link', node, snapshot);
      }
      if (node.kind === k.CallExpression && renderScope(node) && io.test(a.api(node, imports) ?? '') && !firstIo) firstIo = node;
      if (!appStorageSeen && node.kind === k.Identifier &&
        ['AppStorage', 'AppStorageV2', 'LocalStorage', 'PersistentStorage'].includes(text(node)) &&
        !a.shadowed(text(node), node) && (!imports.has(text(node)) || imports.get(text(node))?.startsWith('@kit.ArkUI')) &&
        ['view', 'component'].includes(layer)) {
        appStorageSeen = true;
        a.add(snapshot, 'ARCH-APP-STORAGE', `${snapshot.file} 在视图层直接使用 ${text(node)}`,
          '优先由 ViewModel 持有状态；AppStorage 只用于确需跨页面共享的少量状态。', node, 0.6);
      }
    });
    if (firstIo)
      a.add(snapshot, 'ARCH-VIEW-IO', 'build/@Builder 中直接调用网络、数据库或文件 API',
        '把 IO 下沉到 ViewModel/Model，并通过状态或事件回传；静态检查不证明调用频率或阻塞时长。', firstIo, 0.8);
  }
  for (const [file, targets] of graph) for (const target of targets) {
    const targetLayer = layerOf(target);
    if (['view', 'component'].includes(layerOf(file)) && ['model', 'viewmodel'].includes(targetLayer) &&
      !cross.some(row => row[0] === file && row[2] === target))
      cross.push([file, targetLayer, target]);
  }
  // Lazy-import review without a device redundant-file report: only declaration-only
  // local modules are candidates; top-level calls/assignments are explicit side effects.
  const lazyCandidates: (string | number)[][] = [], staticSideEffects: (string | number)[][] = [];
  for (const [file, targets] of graph) {
    if (!['view', 'component'].includes(layerOf(file))) continue;
    for (const target of targets) {
      if (['view', 'component'].includes(layerOf(target))) continue;
      const targetAst = astByFile.get(target);
      const node = importsAt.get(file)?.get(target), snapshot = a.files.find(item => item.file === file);
      if (!targetAst || !node || !snapshot) continue;
      const executable = (targetAst.statements ?? []).filter((statement: AstNode) => !declarationKinds.has(statement.kind));
      const sideEffect = executable.some((statement: AstNode) => statement.kind === kind.ExpressionStatement ||
        statement.kind === kind.VariableStatement && (statement.declarationList?.declarations ?? []).some((item: AstNode) =>
          [kind.CallExpression, kind.NewExpression, kind.AwaitExpression].includes(item.initializer?.kind)));
      if (!executable.length && lazyCandidates.length < 20) {
        lazyCandidates.push([file, target]);
        a.add(snapshot, 'ARCH-LAZY-IMPORT-CANDIDATE', `${target} 只有声明，未见顶层执行；可评估 import lazy`,
          '确认无循环依赖且 SDK 支持 import lazy 后再改为延迟加载；未按真实加载耗时排序，需用启动 Trace 复验。', node, 0.55);
      } else if (sideEffect && staticSideEffects.length < 20) {
        staticSideEffects.push([file, target]);
        a.add(snapshot, 'ARCH-STATIC-IMPORT-SIDE-EFFECT', `${target} 存在顶层执行语句，静态导入会提前运行`,
          '把顶层业务动作迁到显式 init()，或确认延迟加载时机；不要用 import lazy 隐藏必须发生的初始化。', node, 0.65);
      }
    }
  }
  const visit = (file: string, stack: string[], seen: Set<string>) => {
    if (cycles.length >= 50) return;
    if (stack.includes(file)) {
      const cycle = [...stack.slice(stack.indexOf(file)), file];
      const key = [...new Set(cycle)].sort().join('|');
      if (!cycles.some(item => [...new Set(item)].sort().join('|') === key)) cycles.push(cycle);
      return;
    }
    if (seen.has(file)) return;
    seen.add(file);
    for (const next of graph.get(file) ?? []) visit(next, [...stack, file], seen);
  };
  for (const file of graph.keys()) visit(file, [], new Set());
  for (const cycle of cycles) {
    const snapshot = a.files.find(item => item.file === cycle[0]);
    if (!snapshot) continue;
    const node = importsAt.get(cycle[0])?.get(cycle[1]);
    a.add(snapshot, 'ARCH-CIRCULAR-IMPORT', `检测到导入环：${cycle.join(' → ')}`,
      '拆分公共契约或把共享逻辑下沉到 common；导入环会让初始化顺序和可测试性变差。', node, 0.85);
  }
  const moduleOf = (file: string) => file.includes('/src/') ? file.slice(0, file.indexOf('/src/')) : file.split('/')[0] ?? file;
  const moduleGraph = new Map<string, Set<string>>();
  for (const [file, targets] of graph) for (const target of targets) {
    const from = moduleOf(file), to = moduleOf(target);
    if (from === to) continue;
    moduleGraph.set(from, (moduleGraph.get(from) ?? new Set()).add(to));
  }
  const fanOut = new Map<string, number>(), fanIn = new Map<string, number>();
  for (const [from, targets] of moduleGraph) {
    fanOut.set(from, targets.size);
    for (const target of targets) fanIn.set(target, (fanIn.get(target) ?? 0) + 1);
  }
  const moduleRows = [...new Set([...moduleGraph.keys(), ...fanIn.keys()])].sort().map(name =>
    [name, fanIn.get(name) ?? 0, fanOut.get(name) ?? 0, [...(moduleGraph.get(name) ?? [])].sort().join(', ')]);
  if (moduleRows.length) a.section('模块依赖', ['模块', '扇入', '扇出', '依赖模块'], moduleRows.slice(0, 100));
  let spread = 0;
  for (const [key, entry] of storage) {
    if (spread >= 20) break;
    if (entry.writes.size < 2 && entry.links.size < 3) continue;
    spread++;
    a.add(entry.first.snapshot, 'ARCH-APPSTORAGE-SPREAD',
      `AppStorage 键 ${key} 在 ${entry.writes.size} 个文件写入、${entry.links.size} 个文件关联`,
      '把跨页面共享状态收敛到 ViewModel/Repository 的单一入口；AppStorage 只保留确需跨页面共享的少量状态。',
      entry.first.node, 0.6);
  }
  const viewIo = a.result.findings.some(f => f.ruleId === 'ARCH-VIEW-IO');
  const hasVm = (inventory.get('viewmodel')?.length ?? 0) > 0, hasModel = (inventory.get('model')?.length ?? 0) > 0;
  if (viewIo && !hasVm && !hasModel) {
    const snapshot = a.sources.find(item => layerOf(item.snapshot.file) === 'view')?.snapshot ?? a.files[0];
    if (snapshot)
      a.add(snapshot, 'ARCH-LAYER-MISSING', '视图层存在 IO 调用，但工程未见 ViewModel/Model 分层',
        '先建立最小 ViewModel/Model 边界，再迁移页面调用；不要求一次性重构全部页面。', undefined, 0.65);
  }
  const rows = [...inventory].sort(([left], [right]) => left.localeCompare(right))
    .map(([layer, list]) => [layer, list.length, list.slice(0, 3).join(', ')]);
  a.section('分层清单', ['层级', '文件数', '示例'], rows);
  a.section('跨层导入', ['源码', '目标层级', '导入'], cross.slice(0, 200));
  if (cycles.length) a.section('导入环', ['路径'], cycles.map(cycle => [cycle.join(' → ')]));
  if (lazyCandidates.length) a.section('lazy import 候选', ['源码', '目标模块'], lazyCandidates);
  if (staticSideEffects.length) a.section('静态导入副作用', ['源码', '目标模块'], staticSideEffects);
  a.result.details.architecture = { layers: Object.fromEntries([...inventory].map(([layer, list]) => [layer, list.length])),
    crossLayer: cross.length, cycles: cycles.length, lazyCandidates: lazyCandidates.length,
    staticImportSideEffects: staticSideEffects.length,
    modules: { nodes: moduleRows.length, edges: [...moduleGraph.values()].reduce((sum, set) => sum + set.size, 0),
      fanIn: Object.fromEntries(fanIn), fanOut: Object.fromEntries(fanOut) } };
  a.result.details.scopeFiles = [...new Set([...a.result.findings.map(f => f.file), ...cross.map(row => String(row[0])),
    ...cycles.flat()])];
  a.result.notes.push(`依据：${mvvmSource}、${patternSource}；分层按路径推断，不能替代模块职责评审。`);
  a.result.notes.push('导入环只分析相对路径源码导入；HAR/HSP 包导入、动态导入和构建期别名保留为缺口。');
  a.result.notes.push('lazy import 候选只按“目标模块无顶层执行”筛选，未读取设备 redundant file 报告，也不证明启动收益。');
  a.result.notes.push('模块依赖按源码路径前缀聚合，不读取 HAR/HSP 包清单；扇入/扇出用于评审排序，不是架构合格线。');
}
