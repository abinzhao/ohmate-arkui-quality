import path from 'node:path';
import JSON5 from 'json5';
import type { ProjectContext } from './context.js';
import { discoverParser, type AstNode } from './parser.js';
import { startupTemplate } from './integration-startup-template.js';

export interface StartupStatus {
  status: 'planned' | 'manual'; reason: string; page?: string; helper?: string;
}
export interface StartupEdits { page: string; blocks: string[]; helper: string; helperText: string }
export function removeStartup(source: string, edits: StartupEdits): string {
  for (const original of edits.blocks) {
    const block = source.includes(original) ? original : original.replace(/\r\n?/g, '\n');
    if (!block || source.split(block).length !== 2) throw Error('CONFLICT: 启动点受管理片段被修改');
    source = source.replace(block, '');
  }
  return source;
}

/** Narrow AST edits only: one Entry, one literal loadContent, one V2 page with a simple root. */
export async function planStartup(context: ProjectContext, modules: string[],
  read: (file: string) => Promise<string | null>): Promise<{ status: StartupStatus; edits?: StartupEdits; text?: string }> {
  const manual = (reason: string, page?: string) => ({ status: { status: 'manual' as const, reason, page } });
  const entries = context.modules.filter(m => m.type === 'entry');
  if (entries.length !== 1 || !modules.includes(entries[0].name))
    return manual('需要手动接入：仅自动处理唯一且已选中的 Entry 模块。');
  const module = entries[0], base = `${module.path}/src/main`;
  const declaration = JSON5.parse((await read(`${base}/module.json5`))!)?.module;
  if (declaration?.abilities?.length !== 1 || declaration.abilities[0].name !== declaration.mainElement)
    return manual('需要手动接入：mainElement 必须指向唯一 UIAbility。');
  const entry = declaration.abilities[0].srcEntry;
  if (typeof entry !== 'string' || !/^\.\/ets\/[A-Za-z0-9_/-]+\.ets$/.test(entry) ||
    !/^\$profile:[A-Za-z0-9_-]+$/.test(declaration.pages ?? ''))
    return manual('需要手动接入：无法确定 Ability 源文件或页面清单。');
  const abilityFile = `${base}/${entry.slice(2)}`, ability = await read(abilityFile);
  if (ability === null) return manual(`需要手动接入：缺少 ${abilityFile}`);
  const parser = discoverParser(), k = parser.SyntaxKind, ast = parser.parse(abilityFile, ability);
  const calls: AstNode[] = [];
  const visit = (node: AstNode) => {
    if (node.kind === k.CallExpression && node.expression?.name?.text === 'loadContent') calls.push(node);
    parser.forEachChild(node, visit);
  };
  visit(ast);
  const call = calls[0], pageName = call?.arguments?.[0]?.text;
  if (ast.parseDiagnostics.length || calls.length !== 1 || call.arguments[0].kind !== k.StringLiteral ||
    typeof pageName !== 'string' || !/^pages\/[A-Za-z0-9_/-]+$/.test(pageName) ||
    call.parent?.parent?.parent?.name?.text !== 'onWindowStageCreate')
    return manual('需要手动接入：onWindowStageCreate 必须直接调用一次字面量 loadContent。');
  const profile = JSON5.parse((await read(`${base}/resources/base/profile/${declaration.pages.slice(9)}.json`)) ?? '{}');
  const page = `${base}/ets/${pageName}.ets`;
  if (profile.src?.length !== 1 || profile.src[0] !== pageName)
    return manual('需要手动接入：自动启动只覆盖单页面清单，路由或多页须自行管理生命周期。', page);
  const source = await read(page);
  if (source === null) return manual(`需要手动接入：缺少 ${page}`, page);
  const pageAst = parser.parse(page, source);
  const structs = pageAst.statements.filter((s: AstNode) => s.kind === k.StructDeclaration);
  const struct = structs[0];
  const decorators = [...(struct?.decorators ?? []), ...(struct?.modifiers ?? [])]
    .filter((d: AstNode) => d.kind === k.Decorator).map((d: AstNode) => d.expression?.getText(pageAst));
  if (pageAst.parseDiagnostics.length || structs.length !== 1 || !decorators?.includes('Entry') ||
    !decorators.includes('ComponentV2') || /\b(?:quallensStartup|QualLensStartup|QUALLENS_BUILD_DEBUG|QUALLENS_BUILD_KIT)\b/.test(source))
    return manual('需要手动接入：需要单一 @Entry / @ComponentV2，且不能与已有 QualLens 启动代码冲突。', page);
  const build = struct.members.find((m: AstNode) => m.name?.text === 'build');
  if (build?.body?.statements?.length !== 1 || build.body.statements[0].kind !== k.ExpressionStatement)
    return manual('需要手动接入：无法确定唯一页面根组件。', page);
  const expression = build.body.statements[0].expression;
  let root = expression, rootId: string | undefined;
  while (root?.kind === k.CallExpression && root.expression?.kind === k.PropertyAccessExpression) {
    if (root.expression.name.text === 'id') {
      if (root.arguments.length !== 1 || root.arguments[0].kind !== k.StringLiteral)
        return manual('需要手动接入：页面根 id 不是固定字符串。', page);
      rootId = root.arguments[0].text;
    }
    root = root.expression.expression;
  }
  if (root?.kind !== k.EtsComponentExpression || !['Column', 'Row', 'Stack', 'Flex', 'RelativeContainer'].includes(root.expression?.text) ||
    /\b(?:HdsNavigation|HdsNavDestination|Navigation|NavDestination|Router|router)\b/.test(source))
    return manual('需要手动接入：导航页须转发目标页返回事件并管理窗口生命周期。', page);
  const hooks = ['aboutToAppear', 'aboutToDisappear', 'onBackPress'];
  for (const hook of hooks) {
    const members = struct.members.filter((m: AstNode) => m.name?.text === hook);
    const method = members[0];
    if (members.length > 1 || method && (method.kind !== k.MethodDeclaration || !method.body ||
      method.parameters.length || method.modifiers?.some((m: AstNode) => m.kind === k.AsyncKeyword) ||
      method.asteriskToken))
      return manual(`需要手动接入：${hook} 不是可安全扩展的同步无参方法。`, page);
    if (method && hook !== 'onBackPress' && /\b(?:return|throw)\b/.test(method.body.getText(pageAst)))
      return manual(`需要手动接入：${hook} 含提前退出，保留业务控制流。`, page);
  }
  const helper = `${base}/ets/quallens/DebugKitStartup.ets`;
  if (await read(helper) !== null) throw Error('CONFLICT: 已有非管理启动辅助文件');
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const insertions: { at: number; text: string }[] = [];
  const add = (at: number, text: string) => insertions.push({ at, text: text.replace(/\n/g, eol) });
  const relative = path.posix.relative(path.posix.dirname(page), helper).replace(/\.ets$/, '');
  add(0, `// QualLens managed startup imports\nimport { DEBUG as QUALLENS_BUILD_DEBUG, QUALLENS_DEBUG_KIT as QUALLENS_BUILD_KIT } from 'BuildProfile';\nimport { QualLensStartup } from '${relative.startsWith('.') ? relative : './' + relative}';\n`);
  const id = rootId ?? `quallens.${module.name}.root`;
  if (!rootId) add(expression.end, `\n    /* QualLens managed root */ .id(${JSON.stringify(id)})`);
  const start = `
    // QualLens managed start: keep the dynamic import inside the synchronous build-profile branch.
    if (QUALLENS_BUILD_DEBUG) {
      if (QUALLENS_BUILD_KIT) {
        const session = new QualLensStartup(this.getUIContext(), ${JSON.stringify(module.name)}, ${JSON.stringify(id)});
        this.quallensStartup = session;
        const kitName: string = '@quallens/debug-kit';
        session.start(import(kitName));
      }
    }
`;
  const stop = `
    // QualLens managed stop
    this.quallensStartup?.dispose().catch((error: Error) => console.error('QualLens cleanup failed: ' + error.message));
    this.quallensStartup = undefined;
`;
  const back = `
    // QualLens managed back
    if (this.quallensStartup?.back()) { return true; }
`;
  let members = '\n  // QualLens managed session\n  private quallensStartup: QualLensStartup | undefined;\n';
  for (const [name, code] of [['aboutToAppear', start], ['aboutToDisappear', stop], ['onBackPress', back]]) {
    const method = struct.members.find((m: AstNode) => m.name?.text === name);
    if (method) add(name === 'aboutToAppear' ? method.body.end - 1 : method.body.getStart(pageAst) + 1, code);
    else members += `  ${name}(): ${name === 'onBackPress' ? 'boolean' : 'void'} {${code}${name === 'onBackPress' ? '    return false;\n' : ''}  }\n`;
  }
  add(struct.end - 1, members);
  let text = source;
  for (const edit of [...insertions].sort((a, b) => b.at - a.at)) text = text.slice(0, edit.at) + edit.text + text.slice(edit.at);
  if (parser.parse(page, text).parseDiagnostics.length) throw Error('STARTUP: 生成的启动点语法校验失败');
  return { status: { status: 'planned', reason: '包含受控加载、窗口浮层、返回处理及异步退出清理；仅 Debug 构建启用。', page, helper },
    edits: { page, blocks: insertions.map(e => e.text), helper, helperText: startupTemplate }, text };
}
