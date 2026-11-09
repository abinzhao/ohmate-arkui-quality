import path from 'node:path';
import { stableHash, type TextSnapshot } from '@quallens/contracts';
import type { AstNode } from '../parser.js';
import { QualityReader, qualityLimits } from '../quality-inputs.js';
import { since } from '../quality-sdk.js';
import { GovernanceAnalysis } from './model.js';

interface Declaration { node: AstNode; snapshot: TextSnapshot; ast: AstNode }
const sdkModule = /^(?:@kit|@ohos|@hms|@system|@arkts)\.[A-Za-z0-9_.]+$/;
const tagText = (node: AstNode, name: string): string | undefined => {
  for (const doc of node.jsDoc ?? []) for (const tag of doc.tags ?? []) if (tag.tagName?.text === name)
    return typeof tag.comment === 'string' ? tag.comment.trim() : '';
};
/** Resolve only declarations reached through actual SDK exports. No name-only global SDK search. */
export async function analyzeSdkApis(a: GovernanceAnalysis) {
  const apis: { file: string; line: number; api: string; since: number | null; deprecated: boolean;
    declarations: { file: string; line: number; contentHash: string; since: string | null; deprecated: string | null; replacement: string | null }[] }[] = [];
  a.result.details.apis = apis;
  if (!a.parser) return;
  const k = a.parser.SyntaxKind;
  const studio = process.env.DEVECO_HOME || (process.platform === 'darwin' ? '/Applications/DevEco-Studio.app/Contents' : '');
  const root = process.env.DEVECO_SDK_HOME ? path.join(process.env.DEVECO_SDK_HOME, 'default') : path.join(studio, 'sdk/default');
  const limits = qualityLimits({ maxFiles: 128, maxBytes: 32 * 1024 * 1024 });
  const reader = new QualityReader(root, limits, [], a.input.signal);
  if (!await reader.init()) { a.missing('当前 SDK 声明不可读取；API 版本和废弃状态未核验'); return; }
  await reader.read('openharmony/ets/oh-uni-package.json', true);
  await reader.read('hms/ets/oh-uni-package.json');
  const cache = new Map<string, Declaration | null>();
  const load = async (module: string): Promise<Declaration | undefined> => {
    if (!sdkModule.test(module)) return;
    if (cache.has(module)) return cache.get(module) ?? undefined;
    for (const vendor of ['openharmony', 'hms']) for (const extension of ['ts', 'ets']) {
      const file = `${vendor}/ets/${module.startsWith('@kit.') ? 'kits' : 'api'}/${module}.d.${extension}`;
      await reader.read(file);
      const snapshot = reader.files.find(f => f.file === file); if (!snapshot) continue;
      const ast = a.parser!.parse(file, snapshot.text);
      if (ast.parseDiagnostics?.length) { a.missing(`${file}：SDK 声明无法解析`); continue; }
      const result = { node: ast, ast, snapshot }; cache.set(module, result); return result;
    }
    cache.set(module, null); return;
  };
  const named = (nodes: AstNode[], name: string): AstNode[] => nodes.flatMap(n =>
    n.kind === k.VariableStatement ? n.declarationList.declarations.filter((d: AstNode) => d.name?.text === name) :
      n.name?.text === name ? [n] : []);
  const descend = (ast: AstNode, nodes: AstNode[], names: string[], visited = new Set<AstNode>()): AstNode[] => {
    if (!names.length) return nodes;
    return named(nodes, names[0]).flatMap(n => {
      if (names.length === 1) return [n];
      if (visited.has(n)) return [];
      const seen = new Set(visited).add(n), children = n.body?.statements ?? n.members ?? [];
      const direct = descend(ast, children, names.slice(1), seen);
      if (direct.length) return direct;
      // Some legacy SDK namespaces export functions declared at file scope.
      for (const s of children) if (s.kind === k.ExportDeclaration && !s.moduleSpecifier)
        for (const e of s.exportClause?.elements ?? []) if (e.name.text === names[1])
          return descend(ast, ast.statements, [(e.propertyName ?? e.name).text, ...names.slice(2)], seen);
      return [];
    });
  };
  const resolve = async (module: string, imported: string, members: string[], trail = new Set<string>()): Promise<Declaration[]> => {
    const key = `${module}:${imported}.${members.join('.')}`;
    if (trail.has(key) || trail.size >= 16) return [];
    const next = new Set(trail).add(key), source = await load(module);
    if (!source) return [];
    const { ast } = source;
    let symbol = imported;
    if (symbol === 'default') {
      const assignment = ast.statements.find((s: AstNode) => s.kind === k.ExportAssignment && s.expression?.kind === k.Identifier);
      symbol = assignment?.expression.text ?? '';
    }
    const direct = descend(ast, ast.statements, [...(symbol ? [symbol] : []), ...members]);
    if (direct.length) return direct.map(node => ({ ...source, node }));
    for (const e of ast.statements) if (e.kind === k.ExportDeclaration) for (const b of e.exportClause?.elements ?? []) {
      if (b.name.text !== imported) continue;
      const local = (b.propertyName ?? b.name).text;
      if (e.moduleSpecifier?.text) return resolve(e.moduleSpecifier.text, local, members, next);
      for (const s of ast.statements) if (s.kind === k.ImportDeclaration && s.moduleSpecifier?.text) {
        const c = s.importClause;
        if (c?.name?.text === local) return resolve(s.moduleSpecifier.text, 'default', members, next);
        for (const binding of c?.namedBindings?.elements ?? []) if (binding.name.text === local)
          return resolve(s.moduleSpecifier.text, (binding.propertyName ?? binding.name).text, members, next);
      }
    }
    return [];
  };
  for (const { snapshot, ast } of a.sources) {
    const imports = a.imports(ast), calls: AstNode[] = [];
    a.walk(ast, n => { if (n.kind === k.CallExpression) calls.push(n); });
    for (const call of calls) {
      let expression = call.expression;
      const members: string[] = [];
      while (expression?.kind === k.PropertyAccessExpression) { members.unshift(expression.name.text); expression = expression.expression; }
      if (expression?.kind !== k.Identifier || a.shadowed(expression.text, call)) continue;
      const origin = imports.get(expression.text); if (!origin) continue;
      const [module, imported = 'default'] = origin.split(':'); if (!sdkModule.test(module)) continue;
      const api = `${origin}${members.length ? '.' + members.join('.') : ''}`;
      const declarations = (await resolve(module, imported, members)).filter(({ node }) => {
        if (!node.parameters) return false;
        const min = node.parameters.filter((p: AstNode) => !p.questionToken && !p.initializer && !p.dotDotDotToken).length;
        const max = node.parameters.some((p: AstNode) => p.dotDotDotToken) ? Infinity : node.parameters.length;
        return call.arguments.length >= min && call.arguments.length <= max;
      });
      if (!declarations.length) { a.missing(`${snapshot.file}：${api} 无可核对调用签名；不推断接口不存在`); continue; }
      const evidence = declarations.map(({ node, ast: sdkAst, snapshot: sdk }) => ({
        file: sdk.file, line: sdkAst.getLineAndCharacterOfPosition(node.getStart()).line + 1, contentHash: sdk.contentHash,
        since: since(node) ?? null, deprecated: tagText(node, 'deprecated') ?? null, replacement: tagText(node, 'useinstead') ?? null
      }));
      const firstApi = evidence.every(e => e.since !== null) ? Math.min(...evidence.map(e => parseInt(e.since!))) : null;
      const deprecated = evidence.every(e => e.deprecated !== null);
      if (apis.length >= 2000) { a.missing('SDK API 使用点达到2000上限'); break; }
      apis.push({ file: snapshot.file, line: ast.getLineAndCharacterOfPosition(call.getStart()).line + 1, api,
        since: firstApi, deprecated, declarations: evidence });
      if (deprecated) a.add(snapshot, 'API-DEPRECATED', `${api} 的匹配声明已标记废弃`,
        `按当前SDK核对迁移和版本；替代依据：${[...new Set(evidence.map(e => e.replacement ?? '未指定'))].join(' / ')}。不自动替换。`, call);
      else if (evidence.some(e => e.deprecated !== null)) a.missing(`${snapshot.file}：${api} 部分重载废弃，需编译器核对实参类型`);
      if (firstApi !== null && a.input.compatibleApi !== undefined && firstApi > a.input.compatibleApi)
        a.add(snapshot, 'API-COMPATIBILITY-REVIEW', `${api} 首次支持 API ${firstApi}，高于最低兼容 API ${a.input.compatibleApi}`,
          '核对运行时版本保护及低版本路径；本检查不证明保护分支可达，不以 target API 代替最低系统验证。', call, 0.75);
      if (firstApi === null) a.missing(`${api}：SDK 声明缺少可核验 since`);
    }
  }
  const verifier = new QualityReader(root, limits, [], a.input.signal);
  if (await verifier.init()) for (const file of reader.files) {
    await verifier.read(file.file, true);
    if (verifier.files.find(f => f.file === file.file)?.contentHash !== file.contentHash) a.missing(`${file.file}：分析期间SDK发生变化`);
  } else a.missing('分析后SDK身份无法复核');
  for (const message of reader.missing) a.missing(message);
  a.result.details.sdk = { hash: stableHash(reader.identities.map(f => [f.file, f.contentHash])),
    files: reader.identities.map(f => ({ file: f.file, contentHash: f.contentHash })),
    compatibleApi: a.input.compatibleApi ?? null, targetApi: a.input.targetApi ?? null };
  if (apis.length && a.input.compatibleApi === undefined) a.missing('最低兼容API未知，未计算运行时版本差异');
  a.section('SDK API 使用', ['源码', '行', 'API', '首次API', '废弃', '声明依据'],
    apis.map(c => [c.file, c.line, c.api, c.since, c.deprecated ? '是' : '未确认废弃',
      c.declarations.map(d => `${d.file}:${d.line}`).join(' / ')]));
  a.result.notes.push('SDK检查覆盖已导入命名空间的直接调用；重载按实参数量保守合并。实例类型、泛型与控制流由编译诊断复核，未解析部分不计为兼容通过。');
}
