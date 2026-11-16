import { GovernanceAnalysis } from './model.js';
import type { AstNode } from '../parser.js';

const source = 'hmos-arkui-statemgt-migration/SKILL.md';
const v1Decorators = new Set(['Component', 'State', 'Prop', 'Link', 'Observed', 'ObjectLink', 'Provide', 'Consume',
  'Watch', 'StorageLink', 'StorageProp']);
const v2Decorators = new Set(['ComponentV2', 'Local', 'Param', 'Event', 'Provider', 'Consumer', 'Monitor', 'Computed',
  'ObservedV2', 'Trace']);
const v1StateApis = ['AppStorage', 'LocalStorage', 'PersistentStorage', 'Environment'];
const v1RenderApis = ['ForEach', 'LazyForEach'];
const mapping: Record<string, string> = {
  Component: '@ComponentV2', State: '@Local', Prop: '@Param', Link: '@Param + @Event',
  Observed: '@ObservedV2', ObjectLink: '@Param + @ObservedV2', Provide: '@Provider', Consume: '@Consumer',
  Watch: '@Monitor', StorageLink: 'AppStorageV2 / PersistenceV2', StorageProp: 'AppStorageV2',
  AppStorage: 'AppStorageV2', LocalStorage: 'AppStorageV2', PersistentStorage: 'PersistenceV2',
  Environment: '@Env / UIContext', ForEach: 'Repeat', LazyForEach: 'Repeat + virtualScroll'
};

/** Read-only V1 -> V2 readiness inventory. No decorator is rewritten. */
export function analyzeMigration(a: GovernanceAnalysis) {
  const rows: (string | number)[][] = [];
  const suggestions = new Map<string, number>();
  const v1Files: string[] = [], stateFiles: string[] = [], renderFiles: string[] = [], mixedFiles: string[] = [];
  for (const { snapshot, ast } of a.sources) {
    const k = a.parser!.SyntaxKind, text = (node: AstNode) => node?.getText(ast) ?? '';
    const decorators = (node: AstNode): string[] => [...(node?.modifiers ?? []), ...(node?.decorators ?? []),
      ...(node?.illegalDecorators ?? [])].filter(m => m.kind === k.Decorator).map(m => text(m.expression).split('(')[0]);
    const imports = a.imports(ast), owners = new Map<AstNode, { v1: boolean; v2: boolean }>();
    const builtin = (name: string, node: AstNode) => !a.shadowed(name, node) && (!imports.has(name) || imports.get(name)?.startsWith('@kit.ArkUI'));
    const v1 = new Set<string>(), v2 = new Set<string>(), state = new Set<string>(), render = new Set<string>();
    a.walk(ast, (node: AstNode) => {
      for (const decorator of decorators(node)) {
        if (v1Decorators.has(decorator)) v1.add(decorator);
        if (v2Decorators.has(decorator)) v2.add(decorator);
        let owner = node;
        while (owner && ![k.StructDeclaration, k.ClassDeclaration].includes(owner.kind)) owner = owner.parent;
        if (owner) {
          const flags = owners.get(owner) ?? { v1: false, v2: false };
          flags.v1 ||= v1Decorators.has(decorator); flags.v2 ||= v2Decorators.has(decorator); owners.set(owner, flags);
        }
      }
      if (node.kind === k.CallExpression && node.expression?.kind === k.PropertyAccessExpression && node.expression.expression?.kind === k.Identifier) {
        const name = text(node.expression.expression);
        if (v1StateApis.includes(name) && builtin(name, node)) state.add(name);
      }
      if ([k.CallExpression, k.EtsComponentExpression].includes(node.kind) && node.expression?.kind === k.Identifier) {
        const name = text(node.expression);
        if (v1RenderApis.includes(name) && builtin(name, node)) render.add(name);
      }
    });
    if (!v1.size && !state.size && !render.size) continue;
    for (const name of [...v1, ...state, ...render]) suggestions.set(name, (suggestions.get(name) ?? 0) + 1);
    rows.push([snapshot.file, [...v1].map(n => `@${n}`).join(' ') || '—', [...state].join(' ') || '—',
      [...render].join(' ') || '—', [...v2].map(n => `@${n}`).join(' ') || '—', [...owners.values()].some(o => o.v1 && o.v2) ? '同组件混用' : v1.size && v2.size ? '独立V1/V2组件' : 'V1']);
    if (v1.size) v1Files.push(snapshot.file);
    if (state.size) stateFiles.push(snapshot.file);
    if (render.has('LazyForEach')) renderFiles.push(snapshot.file);
    if ([...owners.values()].some(o => o.v1 && o.v2)) mixedFiles.push(snapshot.file);
  }
  const summary = (ruleId: string, files: string[], message: string, suggestion: string, confidence: number) => {
    const snapshot = a.files.find(file => file.file === files[0]);
    if (snapshot) a.add(snapshot, ruleId, `${files.length} 个文件${message}`, suggestion, undefined, confidence);
  };
  if (v1Files.length) summary('MIGRATION-V1-DECORATOR', v1Files,
    '使用 V1 装饰器（@Component/@State/@Prop 等）',
    '按官方 V1→V2 映射逐项迁移；先确认项目主版本，避免同一模块长期混用。静态清单不自动改写源码。', 0.85);
  if (stateFiles.length) summary('MIGRATION-V1-APP-STATE', stateFiles,
    '使用 AppStorage/LocalStorage/PersistentStorage/Environment',
    '核对 AppStorageV2/PersistenceV2 的序列化、生命周期和跨 Ability 行为；迁移前保留回滚点。', 0.8);
  if (renderFiles.length) summary('MIGRATION-V1-RENDER', renderFiles,
    '使用 ForEach/LazyForEach；V2 可评估 Repeat',
    'LazyForEach 迁移需核对数据源、键生成和虚拟滚动；ForEach 可保留，只有明确 V2 目标时才改为 Repeat。', 0.7);
  if (mixedFiles.length) summary('MIGRATION-MIXED-V1-V2', mixedFiles,
    '在同一组件/类中同时出现 V1 与 V2 装饰器',
    '先确定该模块主版本；混用会让状态观察和生命周期语义难以核对。', 0.9);
  a.section('迁移清单', ['源码', 'V1 装饰器', '应用级状态', '渲染 API', 'V2 装饰器', '状态'], rows.slice(0, 500));
  a.section('映射建议', ['V1', 'V2 对应', '出现次数'],
    [...suggestions].sort((left, right) => right[1] - left[1]).map(([name, count]) => [name, mapping[name] ?? '人工核对', count]));
  a.result.details.migration = { files: rows.length, suggestions: suggestions.size };
  a.result.details.scopeFiles = [...new Set([...v1Files, ...stateFiles, ...renderFiles, ...mixedFiles])];
  a.result.notes.push(`依据：${source}；本项只做迁移清单与映射建议，不自动改装饰器、不生成跨文件迁移。`);
  a.result.notes.push('V1/V2 混用、应用级状态和 LazyForEach 迁移需要逐文件人工确认，不能以清单数量判断迁移完成。');
}
