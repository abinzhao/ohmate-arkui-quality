import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CORE_VERSION, SCHEMA_VERSION, contentHash, stableHash, type QualityRun, type TextSnapshot } from '@quallens/contracts';
import { discoverParser, type ArkParser, type AstNode } from './parser.js';
import { readDocsProject, projectPath, type DocsProjectMeta } from './docs-project.js';
import { docsLocale, DOCS_LABELS, exampleStruct, renderDocsOutputs } from './docs-report.js';
export { DOCS_MANIFEST_SCHEMA, exampleStruct, renderDocsOutputs, renderDocsHtml, renderDocsJson, renderDocsMarkdown, renderDocsSite } from './docs-report.js';

export interface PublicParameter {
  name: string; type: string; optional: boolean; defaultValue?: string;
  decorators: string[]; role: 'parameter' | 'event' | 'slot';
}
export interface PublicSymbol {
  id: string; file: string; name: string; exportName: string; kind: 'component' | 'function' | 'method';
  description: string; parameters: PublicParameter[]; returnType: string; decorators: string[];
  signature: string; start: number; end: number; static?: boolean; constructorParameters?: PublicParameter[];
  unsupported?: string; version?: string;
  defaultExport?: boolean; exported?: boolean;
  memberPath?: string[];
}
export interface ArkExample {
  symbolId: string; file: string; text: string; status: 'unverified' | 'passed' | 'failed' | 'unsupported';
  reason?: string; inputHash: string;
}
/** 页面分析只记录已读取的声明与源码事实；缺失项单独保留，不补造路由或组件使用关系。 */
export interface DocsPage {
  id: string; module: string; route: string; file: string; exists: boolean; entry?: string;
  components: string[]; imports: string[]; missing: string[];
}
/** 服务卡片来自 module.json5 的 form 扩展与 form_config.json；运行时刷新和真机渲染不在静态分析范围。 */
export interface DocsCard {
  id: string; module: string; ability: string; name: string; description: string; src: string;
  file: string; exists: boolean; uiSyntax: string; defaultDimension: string; supportDimensions: string[];
  colorMode?: string; updateEnabled?: boolean; updateDuration?: number;
  configFile: string; issues: string[];
}
export interface DocsModule { name: string; path: string; type: string; pages: number; dependencies: string[] }
export interface DocsPackage { name: string; version: string; source: string; integrity: boolean; owner: string }
export interface DocsDependency {
  modules: DocsModule[]; edges: { from: string; to: string }[]; packages: DocsPackage[];
  issues: { code: string; message: string; file?: string }[];
}
export interface DocsData { symbols: PublicSymbol[]; examples: ArkExample[]; html: string; markdown?: string; json?: string;
  site?: Record<string, string>; locale?: 'zh-CN' | 'en';
  pages?: DocsPage[]; cards?: DocsCard[]; dependencies?: DocsDependency;
  /** 仅在显式提供缓存目录时记录增量提取与阶段耗时。 */
  incremental?: { enabled: true; status: 'miss' | 'hit' | 'partial' | 'invalidated' | 'corrupt';
    identity: string; files: number; parsedFiles: number; reusedFiles: number;
    stages: { stage: 'extract' | 'examples' | 'render'; ms: number }[] } }
export interface DocsInput { projectRoot: string; files: TextSnapshot[]; roots?: string[]; targetApi?: number | null; parserPath?: string;
  configurationHash?: string; configurationFiles?: Record<string, string>; locale?: 'zh-CN' | 'en';
  /** 可选增量缓存目录；缓存按全局身份 + 单文件内容 hash 复用，不改变 output 语义。 */
  cacheDirectory?: string }

function primitive(type: string): string | undefined {
  const t = type.replace(/\s/g, '');
  if (t === 'string') return "'QualLens example'";
  if (t === 'number') return '1';
  if (t === 'boolean') return 'true';
  if (t === 'string[]' || t === 'Array<string>') return "['QualLens example']";
  if (t === 'number[]' || t === 'Array<number>') return '[1]';
  if (t === 'boolean[]' || t === 'Array<boolean>') return '[true]';
  if (t === 'undefined') return 'undefined';
  return undefined;
}
function arrayType(type: string): boolean {
  const t = type.replace(/\s/g, '');
  return /^(?:[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\[\]|Array<[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*>)$/.test(t);
}

interface DocsTypeField { name: string; type: string; optional: boolean }
interface DocsTypeDefinition {
  file: string; kind: 'interface' | 'type' | 'class' | 'enum';
  fields?: DocsTypeField[]; ctor?: DocsTypeField[]; members?: string[]; alias?: string; unsafeSample?: boolean;
}
interface SampleValue { expression: string; imports: Set<string> }

function typeFields(body: string): DocsTypeField[] {
  const clean = body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  return [...clean.matchAll(/^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)\??\s*:\s*([^;\n]+);?\s*$/gm)]
    .map(match => ({ name: match[1], type: match[2].trim(), optional: /\?\s*:/.test(match[0]) }));
}

/** Project-local types only build bounded preview data; they never infer runtime behavior. */
function discoverTypeDefinitions(files: TextSnapshot[], parser: ArkParser): Map<string, DocsTypeDefinition> {
  const result = new Map<string, DocsTypeDefinition>();
  const implementations = new Map<string, DocsTypeDefinition>();
  for (const snapshot of files) {
    if (!/\.(ets|ts)$/.test(snapshot.file) || snapshot.text.length > 512 * 1024) continue;
    const text = snapshot.text;
    for (const match of text.matchAll(/export\s+type\s+([A-Za-z_$][\w$]*)\s*=\s*([^;\n]+);/g)) {
      const alias = match[2].trim();
      // Only a finite literal union or a primitive alias can become a sample;
      // function/object expressions and arbitrary source are never executed.
      if (alias.split('|').every(part => samplePrimitive(part.trim()) !== undefined))
        result.set(match[1], { file: snapshot.file, kind: 'type', alias });
    }
    for (const match of text.matchAll(/export\s+interface\s+([A-Za-z_$][\w$]*)\s*(?:extends\s+[^\{]+)?\{([\s\S]*?)\n\}/g))
      result.set(match[1], { file: snapshot.file, kind: 'interface', fields: typeFields(match[2]),
        unsafeSample: /\bextends\b/.test(match[0].slice(0, match[0].indexOf('{'))) || /^\s*[A-Za-z_$][\w$]*\??\s*\(/m.test(match[2]) });
    for (const match of text.matchAll(/export\s+type\s+([A-Za-z_$][\w$]*)\s*=\s*\{([\s\S]*?)\n\}/g))
      result.set(match[1], { file: snapshot.file, kind: 'type', fields: typeFields(match[2]) });
    if (/\bexport\s+(?:(?:default|abstract)\s+)*class\b/.test(text)) {
      const ast = parser.parse(snapshot.file, text), k = parser.SyntaxKind;
      for (const node of ast.parseDiagnostics.length ? [] : ast.statements ?? []) {
        if (node.kind !== k.ClassDeclaration || !node.name ||
          !node.modifiers?.some((m: AstNode) => m.kind === k.ExportKeyword)) continue;
        const className = node.name.getText(ast);
        const constructors = node.members.filter((member: AstNode) => member.kind === k.Constructor);
        const ctor = constructors.find((member: AstNode) => member.body) ?? constructors[0];
        const heritage: AstNode[] = node.heritageClauses ?? [];
        const definition: DocsTypeDefinition = { file: snapshot.file, kind: 'class',
          ctor: ctor?.parameters.map((param: AstNode): DocsTypeField => ({
            name: param.name.getText(ast), type: param.type?.getText(ast) ?? '', optional: !!param.questionToken || !!param.initializer
          })),
          unsafeSample: !!node.typeParameters?.length || node.modifiers.some((m: AstNode) => m.kind === k.AbstractKeyword) ||
            (!ctor && heritage.some(clause => clause.token === k.ExtendsKeyword)) ||
            ctor?.modifiers?.some((m: AstNode) => [k.PrivateKeyword, k.ProtectedKeyword].includes(m.kind)) ||
            ctor?.parameters.some((p: AstNode) => !!p.dotDotDotToken || p.name.kind !== k.Identifier) };
        result.set(className, definition);
        const implemented = heritage.filter(clause => clause.token === k.ImplementsKeyword)
          .flatMap(clause => clause.types.map((item: AstNode) => item.getText(ast)));
        for (const imported of text.matchAll(/import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/g)) {
          if (!imported[2].startsWith('.')) continue;
          for (const binding of imported[1].split(',')) {
            const [name, alias] = binding.trim().split(/\s+as\s+/);
            if (name !== className || !implemented.includes(alias ?? name)) continue;
            const source = path.posix.normalize(path.posix.join(path.posix.dirname(snapshot.file), imported[2])).replace(/\.(ets|ts)$/, '');
            implementations.set(`${source}:${name}`, definition);
          }
        }
      }
    }
    for (const match of text.matchAll(/export\s+enum\s+([A-Za-z_$][\w$]*)\s*\{([\s\S]*?)\n\}/g)) {
      const members = match[2].split(',').map(value => value.trim().split('=')[0].trim())
        .filter(value => /^[A-Za-z_$][\w$]*$/.test(value));
      if (members.length) result.set(match[1], { file: snapshot.file, kind: 'enum', members });
    }
  }
  for (const [name, definition] of result) if (definition.kind === 'interface') {
    const concrete = implementations.get(`${definition.file.replace(/\.(ets|ts)$/, '')}:${name}`);
    if (concrete) result.set(name, concrete);
  }
  return result;
}

function samplePrimitive(type: string): string | undefined {
  if (/^(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|true|false|-?\d+(?:\.\d+)?)$/.test(type.trim())) return type.trim();
  const value = type.replace(/\s/g, '');
  if (value === 'string' || value === 'ResourceStr') return "'QualLens example'";
  if (value === 'number') return '1';
  if (value === 'boolean') return 'true';
  return undefined;
}

function splitUnion(type: string): string[] {
  const parts: string[] = [];
  let depth = 0, start = 0, quote = '';
  for (let index = 0; index < type.length; index++) {
    const ch = type[index];
    if (quote) {
      if (ch === '\\') index++;
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if ('(<[{'.includes(ch)) depth++;
    else if (')]}'.includes(ch) || ch === '>' && type[index - 1] !== '=') depth--;
    else if (ch === '|' && depth === 0) { parts.push(type.slice(start, index).trim()); start = index + 1; }
  }
  return [...parts, type.slice(start).trim()];
}

function sampleType(type: string, definitions: Map<string, DocsTypeDefinition>, seen = new Set<string>(), depth = 0): SampleValue | undefined {
  if (depth > 4) return undefined;
  const value = type.trim().replace(/^readonly\s+/, '');
  const union = splitUnion(value);
  if (union.length > 1) {
    for (const candidate of union) {
      if (!candidate || candidate === 'null' || candidate === 'undefined') continue;
      const sample = sampleType(candidate, definitions, seen, depth);
      if (sample) return sample;
    }
    return undefined;
  }
  const primitive = samplePrimitive(value);
  if (primitive !== undefined) return { expression: primitive, imports: new Set() };
  if (value.includes('=>')) return undefined; // A callback returning T[] is not an array parameter.
  const array = /^(?:Array|ReadonlyArray)<(.+)>$/.exec(value) ?? /^(.+)\[\]$/.exec(value);
  if (array) return { expression: '[]', imports: new Set() };
  const name = /^([A-Za-z_$][\w$]*)/.exec(value)?.[1];
  if (!name || seen.has(name)) return undefined;
  const definition = definitions.get(name);
  if (!definition) return undefined;
  if (definition.unsafeSample) return undefined;
  if (definition.alias) return sampleType(definition.alias, definitions, new Set([...seen, name]), depth + 1);
  if (definition.kind === 'enum') return { expression: `${name}.${definition.members![0]}`, imports: new Set([name]) };
  const imports = new Set<string>([name]);
  if (definition.kind === 'class') {
    const args: string[] = [];
    for (const parameter of definition.ctor ?? []) {
      const sample = sampleType(parameter.type, definitions, new Set([...seen, name]), depth + 1);
      if (!sample && !parameter.optional) return undefined;
      if (sample) { args.push(sample.expression); sample.imports.forEach(item => imports.add(item)); }
      else args.push('undefined');
    }
    return { expression: `new ${name}(${args.join(', ')})`, imports };
  }
  const fields: string[] = [];
  if (!definition.fields?.length) return undefined;
  for (const field of definition.fields ?? []) {
    const sample = sampleType(field.type, definitions, new Set([...seen, name]), depth + 1);
    if (!sample) {
      if (field.optional) continue;
      return undefined;
    }
    if (sample.expression.startsWith('{')) {
      if (field.optional) continue;
      return undefined; // Nested object literals need an explicit ArkTS type context.
    }
    sample.imports.forEach(item => imports.add(item));
    fields.push(`${field.name}: ${sample.expression}`);
  }
  return { expression: `{ ${fields.join(', ')} }`, imports };
}

/**
 * 每个示例是独立页面：@Entry 页面预览支持点击等交互，@Preview 提供静态组件预览。
 * struct 不导出：SDK 对导出的 @Entry 组件给出组件预览模式告警。编译不执行业务方法，调用必须由用户点击触发。
 */
function example(symbol: PublicSymbol, inputHash: string, definitions: Map<string, DocsTypeDefinition>): ArkExample {
  const marker = '/src/main/ets/';
  const index = symbol.file.indexOf(marker);
  const directory = index >= 0 ? symbol.file.slice(0, index) + marker + 'quallens_examples' : 'quallens_examples';
  const file = `${directory}/QualLens_${symbol.id.slice(0, 12)}.ets`;
  let relative = path.posix.relative(directory, symbol.file).replace(/\.(ets|ts)$/, '');
  if (!relative.startsWith('.')) relative = './' + relative;
  const result: ArkExample = { symbolId: symbol.id, file, text: '', status: 'unverified', inputHash };
  const args: string[] = [], typeImports = new Set<string>(); let slot = false;
  const unsupported: string[] = symbol.unsupported ? [symbol.unsupported] : [];
  function sample(type: string): string | undefined {
    const value = sampleType(type, definitions);
    value?.imports.forEach(item => typeImports.add(item));
    return value?.expression;
  }
  function value(p: PublicParameter): string {
    if (p.role === 'slot' && p.type.replace(/\s/g, '') === '()=>void') { slot = true; return 'this.sampleContent'; }
    const projectSample = sample(p.type);
    if (projectSample !== undefined) return projectSample;
    const literal = primitive(p.type);
    if (literal !== undefined) return literal;
    // An empty array needs no invented constructor or private-type import.
    if (arrayType(p.type)) return '[]';
    const callback = /^\(([^()]*)\)\s*=>\s*void$/.exec(p.type);
    if (callback && callback[1].split(',').every(p => !p.trim() || /^\w+\s*:\s*(string|number|boolean)$/.test(p.trim())))
      return `(${callback[1]}): void => {}`;
    unsupported.push(`${p.name}: ${p.type || '未知类型'} 无安全示例值`);
    return '';
  }
  for (const p of symbol.parameters) {
    if (symbol.kind === 'component') {
      if (p.role === 'event') continue;
      if (p.role === 'slot') { slot = true; args.push(`${p.name}: this.sampleContent`); continue; }
      const projectSample = sample(p.type);
      if (projectSample !== undefined) { args.push(`${p.name}: ${projectSample}`); continue; }
      if (p.defaultValue !== undefined || p.optional) continue;
    }
    if (symbol.kind !== 'component' && p.optional) { args.push('undefined'); continue; }
    args.push(symbol.kind === 'component' ? `${p.name}: ${value(p)}` : value(p));
  }
  let call = '', setup = '';
  if (symbol.kind === 'component') {
    if (!symbol.decorators.includes('ComponentV2')) unsupported.push('当前可编译示例只声明 V2 组件支持');
    call = `Subject(${args.length ? `{ ${args.join(', ')} }` : ''})`;
  } else if (symbol.kind === 'function') call = `Subject(${args.join(', ')})`;
  else if (symbol.static) call = `Subject.${(symbol.memberPath ?? [symbol.name.split('.').at(-1)!]).join('.')}(${args.join(', ')})`;
  else {
    const parameters = symbol.constructorParameters ?? [];
    // Keep the class's own defaults rather than inventing optional DI or callbacks.
    let argumentCount = parameters.length;
    while (argumentCount > 0 && parameters[argumentCount - 1].optional) argumentCount--;
    const constructorArgs = parameters.slice(0, argumentCount).map(p => p.optional ? 'undefined' : value(p));
    setup = `      const subject: Subject = new Subject(${constructorArgs.join(', ')});\n`;
    call = `subject.${symbol.name.split('.').at(-1)}(${args.join(', ')})`;
  }
  const declared = symbol.returnType.replace(/\s/g, '');
  const promise = /^Promise<(.+)>$/.exec(declared);
  const returnType = promise?.[1] ?? declared;
  const objectResult = returnType === 'Object' || arrayType(returnType);
  if (symbol.kind !== 'component' && returnType !== 'void' && primitive(returnType) === undefined && !objectResult)
    unsupported.push(`返回类型 ${symbol.returnType} 暂无安全结果展示；需要明确的基本类型或 Promise 基本类型`);
  if (unsupported.length) { result.status = 'unsupported'; result.reason = unsupported.join('; '); return result; }
  const invocation = symbol.kind === 'component' ? '' :
    `  @Local exampleOutput: string = '尚未调用 / Not called';\n  @Local exampleRunning: boolean = false;\n` +
    `  private ${promise ? 'async ' : ''}invokeExample(): ${promise ? 'Promise<void>' : 'void'} {\n` +
    `    if (this.exampleRunning) { return; }\n    this.exampleRunning = true;\n    this.exampleOutput = '调用中 / Running';\n    try {\n` +
    setup + (returnType === 'void' ? `      ${promise ? 'await ' : ''}${call};\n      this.exampleOutput = '调用完成 / Completed (void)';\n` :
      `      const result: ${objectResult ? 'Object' : returnType} = ${promise ? 'await ' : ''}${call};\n      this.exampleOutput = String(result);\n`) +
    `    } catch (error) {\n      this.exampleOutput = error instanceof Error ? error.message : '调用失败 / Call failed';\n` +
    `    } finally {\n      this.exampleRunning = false;\n    }\n  }\n`;
  const title = symbol.name.replace(/[\\']/g, '\\$&').replace(/[\u0000-\u001f\u2028\u2029]/g, ' ');
  const typeImportLines = [...typeImports].sort().map(name => {
    const definition = definitions.get(name);
    if (!definition) return '';
    let specifier = path.posix.relative(path.posix.dirname(file), definition.file).replace(/\.(ets|ts)$/, '');
    if (!specifier.startsWith('.')) specifier = './' + specifier;
    return `import { ${name} } from '${specifier}';`;
  }).filter(Boolean);
  result.text = [symbol.defaultExport ? `import Subject from '${relative}';` :
    `import { ${symbol.exportName} as Subject } from '${relative}';`, ...typeImportLines].join('\n') +
    `\n\n@Entry\n@Preview({ title: '${title}' })\n@ComponentV2\nstruct ${exampleStruct(symbol.id)} {\n` +
    (slot ? "  @Builder\n  sampleContent() {\n    Text('QualLens slot example')\n  }\n" : '') +
    invocation +
    `  build() {\n    Column({ space: 12 }) {\n` +
    `      Text('QualLens preview · ${title}')\n        .width('100%')\n        .fontSize(16)\n        .fontWeight(FontWeight.Bold)\n        .fontColor('#1F2329')\n` +
    `      Text('Generated example · default data where available')\n        .width('100%')\n        .fontSize(11)\n        .fontColor('#646A73')\n` +
    `      Divider().color('#E5E6EB')\n      ${symbol.kind === 'component' ? call :
      `Text('点击调用真实方法；系统能力可能需要工程 Mock。 / Click to call; system APIs may require project mocks.')\n` +
      `      Button('调用 / Run')\n        .id('quallens-example-run')\n        .enabled(!this.exampleRunning)\n` +
      `        .onClick((): void => { this.invokeExample(); })\n      Text(this.exampleOutput)\n        .id('quallens-example-output')`}\n` +
    `    }\n    .width('100%')\n    .height('100%')\n    .padding(16)\n    .backgroundColor('#F7F8FA')\n    .alignItems(HorizontalAlign.Start)\n  }\n}\n`;
  return result;
}
/** 源码 AST 提取只覆盖配置根中的公开契约，错误和不支持项逐项保留。 */
interface DocsCacheFile { schema: 'quallens.docs-cache/1'; identity: string; files: Record<string, {
  contentHash: string; symbols: PublicSymbol[]; examples: ArkExample[] }> }
async function readDocsCache(directory: string | undefined) {
  if (!directory) return { cache: undefined as DocsCacheFile | undefined, corrupt: false };
  try {
    const file = path.join(path.resolve(directory), 'docs-cache.json');
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 * 1024) return { cache: undefined, corrupt: true };
    const parsed = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<DocsCacheFile> | null;
    if (!parsed || parsed.schema !== 'quallens.docs-cache/1' || typeof parsed.identity !== 'string' ||
      !parsed.files || typeof parsed.files !== 'object' || Array.isArray(parsed.files)) return { cache: undefined, corrupt: true };
    return { cache: parsed as DocsCacheFile, corrupt: false };
  } catch (error) {
    return { cache: undefined, corrupt: (error as NodeJS.ErrnoException).code !== 'ENOENT' };
  }
}
async function writeDocsCache(directory: string | undefined, identity: string, files: DocsCacheFile['files']): Promise<void> {
  if (!directory) return;
  try {
    const target = path.resolve(directory), file = path.join(target, 'docs-cache.json');
    await fs.mkdir(target, { recursive: true });
    const body = JSON.stringify({ schema: 'quallens.docs-cache/1', identity, files });
    if (Buffer.byteLength(body) > 16 * 1024 * 1024) return;
    const tmp = `${file}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, body, { flag: 'wx' });
    await fs.rename(tmp, file);
  } catch { /* 缓存只是加速，失败不影响本次文档生成 */ }
}

export async function docs(input: DocsInput): Promise<QualityRun> {
  const locale = docsLocale(input.locale);
  const startedAt = new Date().toISOString();
  const allFiles = [...new Map(input.files.map(s => [s.file, s])).values()];
  const roots = (input.roots ?? ['components', 'component', 'utils']).map(root => ({
    path: projectPath(root.trim()),
    directoryName: !/[\\/]/.test(root.trim()),
  }));
  const files = allFiles.filter(s => {
    const file = projectPath(s.file);
    return roots.some(root => root.path === '.' || file.startsWith(`${root.path}/`) ||
      root.directoryName && file.split('/').slice(0, -1).includes(root.path));
  });
  const targetApi = input.targetApi === undefined ? 20 : input.targetApi;
  let project: DocsProjectMeta;
  try {
    project = await readDocsProject(path.resolve(input.projectRoot), input.configurationFiles ?? {}, allFiles, locale);
  } catch (error) {
    project = { modules: [], pages: [], cards: [], dependencies: { modules: [], edges: [], packages: [], issues: [] },
      fingerprint: [], missing: [`工程声明读取失败：${error instanceof Error ? error.message : 'unknown'}`] };
  }
  // 依赖锁只推进独立依赖世代：文档输入身份排除锁文件，避免锁刷新使文档/报告失效。
  const configurationFiles = project.fingerprint.filter(([file]) => !file.endsWith('oh-package-lock.json5'));
  const inputHash = stableHash({ files, roots: input.roots ?? ['components', 'component', 'utils'], targetApi,
    configurationHash: input.configurationHash, configurationFiles, locale });
  const run: QualityRun = { schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'docs', producer: `core@${CORE_VERSION}`,
    projectId: contentHash(path.resolve(input.projectRoot)), scope: files.map(s => s.file), inputHash,
    environment: { coreVersion: CORE_VERSION, targetApi }, status: 'completed', startedAt, finishedAt: '',
    findings: [], evidence: [], missing: [], errors: [] };
  const data: DocsData = { symbols: [], examples: [], html: '', locale,
    pages: project.pages, cards: project.cards, dependencies: project.dependencies }; run.data = data;
  run.missing.push(...project.missing);
  if (!files.length) run.missing.push('配置 components/utils 根中没有源码');
  let typeDefinitions = new Map<string, DocsTypeDefinition>();
  const extractStarted = performance.now();
  try {
    const parser = discoverParser(input.parserPath), k = parser.SyntaxKind;
    run.environment.parserVersion = parser.sdkVersion;
    const cacheIdentity = stableHash({ roots: input.roots ?? ['components', 'component', 'utils'], targetApi,
      configurationFiles, configurationHash: input.configurationHash, locale, parserVersion: parser.sdkVersion });
    const loadedCache = await readDocsCache(input.cacheDirectory);
    const cache = loadedCache.corrupt ? undefined : loadedCache.cache;
    const cacheValid = !!cache && cache.identity === cacheIdentity;
    const reusable = new Set<string>();
    if (cacheValid) for (const snapshot of files) {
      const entry = cache!.files[snapshot.file];
      if (entry && entry.contentHash === snapshot.contentHash) reusable.add(snapshot.file);
    }
    const cachedExamples = new Map<string, ArkExample>();
    if (reusable.size < files.length || !files.length) typeDefinitions = discoverTypeDefinitions(allFiles, parser);
    run.missing.push(...parser.configWarnings);
    let parsedFiles = 0;
    for (const snapshot of files) {
      if (contentHash(snapshot.text) !== snapshot.contentHash) throw Error(`HASH: ${snapshot.file}`);
      if (path.isAbsolute(snapshot.file) || snapshot.file.split(/[\\/]/).includes('..')) throw Error('PATH');
      if (reusable.has(snapshot.file)) {
        const entry = cache!.files[snapshot.file];
        data.symbols.push(...structuredClone(entry.symbols));
        for (const sample of entry.examples) cachedExamples.set(sample.symbolId, { ...structuredClone(sample), inputHash });
        run.evidence.push({ id: `source:${snapshot.file}:${snapshot.contentHash.slice(0, 12)}`, source: snapshot.file,
          sourceVersion: snapshot.revision, inputHash, contentHash: snapshot.contentHash, createdAt: startedAt,
          environment: run.environment, result: 'reused-cache', missing: [] });
        continue;
      }
      parsedFiles++;
      const file = parser.parse(snapshot.file, snapshot.text), text = (n: AstNode): string => n?.getText(file) ?? '';
      if (file.parseDiagnostics.length) { run.errors.push(`${snapshot.file}: 源码无法完整解析`); continue; }
      const modifiers = (n: AstNode): AstNode[] => [...(n.modifiers ?? []), ...(n.decorators ?? [])];
      const has = (n: AstNode, kind: number) => modifiers(n).some(m => m.kind === kind);
      const decorators = (n: AstNode): string[] => modifiers(n).filter(m => m.kind === k.Decorator)
        .map(m => text(m.expression).split('(')[0]);
      const parameter = (n: AstNode): PublicParameter => {
        const ds = decorators(n);
        return { name: text(n.name), type: text(n.type) || (n.initializer?.kind === k.StringLiteral ? 'string' :
          n.initializer?.kind === k.NumericLiteral ? 'number' : ''),
        optional: !!n.questionToken || !!n.initializer, defaultValue: n.initializer ? text(n.initializer) : undefined,
        decorators: ds, role: ds.includes('Event') ? 'event' : ds.includes('BuilderParam') ? 'slot' : 'parameter' };
      };
      const collect = (n: AstNode, kind: PublicSymbol['kind'], exportName: string, name: string, parameters: PublicParameter[],
        extra: Partial<PublicSymbol> = {}) => {
        const signature = snapshot.text.slice(n.getStart(file), n.body?.getStart(file) ?? n.getEnd()).trim();
        const description = (n.jsDoc ?? []).map((d: AstNode) => typeof d.comment === 'string' ? d.comment : '').join('\n');
        const id = stableHash([snapshot.file, name, exportName, n.getStart(file)]).slice(0, 24);
        data.symbols.push({ id, file: snapshot.file, name, exportName, kind, description, parameters,
          returnType: text(n.type) || (kind === 'component' ? 'ArkUI' : DOCS_LABELS[locale].undeclaredReturnType), decorators: decorators(n),
          signature, start: n.getStart(file), end: n.getEnd(),
          version: (n.jsDoc ?? []).flatMap((d: AstNode) => (d.tags ?? []).filter((t: AstNode) =>
            text(t.tagName) === 'since').map((t: AstNode) => String(t.comment ?? ''))).join(', ') || undefined,
          ...(n.typeParameters?.length ? { unsupported: '泛型调用不在示例支持矩阵中' } : {}), ...extra });
      };
      const collectObject = (object: AstNode, exported: string, label: string, prefix: string[] = [], depth = 0): void => {
        if (depth > 8) { run.missing.push(`${snapshot.file}:${label} 工具对象嵌套超过提取上限`); return; }
        for (const member of object.properties ?? []) {
          const name = text(member.name).replace(/^['"]|['"]$/g, '');
          const memberPath = [...prefix, name];
          const value = member.kind === k.MethodDeclaration ? member : member.initializer;
          if (value?.kind === k.ObjectLiteralExpression) collectObject(value, exported, label, memberPath, depth + 1);
          else if (value && [k.MethodDeclaration, k.ArrowFunction, k.FunctionExpression].includes(value.kind))
            collect(value, 'method', exported, `${label}.${memberPath.join('.')}`, value.parameters.map(parameter),
              { exported: true, defaultExport: exported === 'default', static: true, memberPath,
                ...(!memberPath.every(p => /^[A-Za-z_$][\w$]*$/.test(p)) ? { unsupported: '动态或非标识符成员仅提供源码契约' } : {}) });
          else if (member.kind === k.SpreadAssignment || member.kind === k.ShorthandPropertyAssignment)
            run.missing.push(`${snapshot.file}:${label} 对象展开或简写成员需从声明源文件阅读`);
        }
      };
      const exports = new Map<string, string[]>();
      for (const n of file.statements) {
        if (n.kind === k.ExportDeclaration && !n.moduleSpecifier)
          for (const e of n.exportClause?.elements ?? []) {
            const key = text(e.propertyName ?? e.name);
            exports.set(key, [...(exports.get(key) ?? []), text(e.name)]);
          }
        if (n.kind === k.ExportAssignment && n.expression?.kind === k.Identifier)
          exports.set(text(n.expression), [...(exports.get(text(n.expression)) ?? []), 'default']);
      }
      for (const n of file.statements) {
        if (n.kind === k.ExportDeclaration) {
          if (n.moduleSpecifier) run.missing.push(`${snapshot.file}:${n.getStart(file)} 外部重导出需从声明源文件阅读`);
          continue;
        }
        if (n.kind === k.ExportAssignment) {
          const value = n.expression;
          if (value?.kind === k.ObjectLiteralExpression) collectObject(value, 'default', 'default');
          else if (value && [k.ArrowFunction, k.FunctionExpression].includes(value.kind))
            collect(value, 'function', 'default', 'default', value.parameters.map(parameter), { exported: true, defaultExport: true });
          continue;
        }
        const declaredName = text(n.name);
        const names = [...(has(n, k.ExportKeyword) ? [has(n, k.DefaultKeyword) ? 'default' : declaredName] : []),
          ...(exports.get(declaredName) ?? [])];
        if (!names.length && n.kind !== k.StructDeclaration && n.kind !== k.VariableStatement) continue;
        if (n.kind === k.StructDeclaration) {
          if (!decorators(n).some(d => ['Component', 'ComponentV2'].includes(d))) {
            run.missing.push(`${snapshot.file}:${text(n.name)} struct 未声明组件装饰器`); continue;
          }
          const parameters = n.members.filter((m: AstNode) => m.kind === k.PropertyDeclaration &&
            !has(m, k.PrivateKeyword) && !has(m, k.ProtectedKeyword) &&
            decorators(m).some(d => ['Param', 'Prop', 'Link', 'Event', 'BuilderParam'].includes(d))).map(parameter);
          for (const exported of names.length ? [...new Set(names)] : [declaredName])
            collect(n, 'component', exported, exported === 'default' ? declaredName : exported, parameters,
              { defaultExport: exported === 'default', exported: names.length > 0,
                ...(!names.length ? { unsupported: '组件未导出，只提供源码契约' } : {}) });
        } else if (n.kind === k.FunctionDeclaration) {
          for (const exported of [...new Set(names)])
            collect(n, 'function', exported, exported === 'default' ? declaredName || 'default' : exported,
              n.parameters.map(parameter), { defaultExport: exported === 'default', exported: true });
        }
        else if (n.kind === k.ClassDeclaration) {
          const constructor = n.members.find((m: AstNode) => m.kind === k.Constructor);
          for (const exported of [...new Set(names)]) for (const member of n.members)
            if (!has(member, k.PrivateKeyword) && !has(member, k.ProtectedKeyword) &&
                (member.kind === k.MethodDeclaration || member.kind === k.PropertyDeclaration &&
                  [k.ArrowFunction, k.FunctionExpression].includes(member.initializer?.kind))) {
              const value = member.kind === k.MethodDeclaration ? member : member.initializer;
              collect(value, 'method', exported, `${exported === 'default' ? declaredName : exported}.${text(member.name)}`, value.parameters.map(parameter),
                { defaultExport: exported === 'default', exported: true,
                  static: has(member, k.StaticKeyword), constructorParameters: constructor?.parameters.map(parameter) ?? [],
                  ...(has(n, k.AbstractKeyword) || n.typeParameters?.length ? { unsupported: '抽象/泛型类不生成实例调用' } :
                    !has(member, k.StaticKeyword) && constructor &&
                      (has(constructor, k.PrivateKeyword) || has(constructor, k.ProtectedKeyword)) ?
                      { unsupported: '构造函数不可公开调用，无法生成实例示例' } : {}) });
            }
        } else if (n.kind === k.VariableStatement) {
          for (const declaration of n.declarationList.declarations) {
            const key = text(declaration.name), value = declaration.initializer;
            const variableNames = [...(has(n, k.ExportKeyword) ? [key] : []), ...(exports.get(key) ?? [])];
            for (const exported of [...new Set(variableNames)]) {
              if (value && [k.ArrowFunction, k.FunctionExpression].includes(value.kind)) {
                collect(value, 'function', exported, exported === 'default' ? key : exported, value.parameters.map(parameter),
                  { defaultExport: exported === 'default', exported: true,
                    signature: `${exported}: ${snapshot.text.slice(value.getStart(file), value.body.getStart(file)).trim()}` });
              } else if (value?.kind === k.ObjectLiteralExpression) collectObject(value, exported, exported === 'default' ? key : exported);
            }
          }
        }
      }
      run.evidence.push({ id: `source:${snapshot.file}:${snapshot.contentHash.slice(0, 12)}`, source: snapshot.file,
        sourceVersion: snapshot.revision, inputHash, contentHash: snapshot.contentHash, createdAt: startedAt,
        environment: run.environment, result: 'extracted', missing: [] });
    }
    const extractMs = performance.now() - extractStarted;
    const examplesStarted = performance.now();
    data.examples = data.symbols.map(s => cachedExamples.get(s.id) ??
      example(s, inputHash, typeDefinitions));
    if (input.cacheDirectory) {
      const status: NonNullable<DocsData['incremental']>['status'] = loadedCache.corrupt ? 'corrupt' :
        !cache ? 'miss' : !cacheValid ? 'invalidated' : reusable.size === files.length && files.length > 0 ? 'hit' :
        reusable.size > 0 ? 'partial' : 'miss';
      data.incremental = { enabled: true, status, identity: cacheIdentity, files: files.length, parsedFiles,
        reusedFiles: reusable.size, stages: [{ stage: 'extract', ms: extractMs },
          { stage: 'examples', ms: performance.now() - examplesStarted }] };
      const cacheFiles: DocsCacheFile['files'] = {};
      for (const symbol of data.symbols) {
        const entry = cacheFiles[symbol.file] ??= { contentHash: contentHash(files.find(file => file.file === symbol.file)?.text ?? ''),
          symbols: [], examples: [] };
        entry.symbols.push(symbol);
      }
      for (const sample of data.examples) {
        const symbol = data.symbols.find(item => item.id === sample.symbolId);
        if (symbol && cacheFiles[symbol.file]) cacheFiles[symbol.file].examples.push(sample);
      }
      await writeDocsCache(input.cacheDirectory, cacheIdentity, cacheFiles);
    }
  } catch (error) {
    run.errors.push(error instanceof Error ? error.message : '文档提取失败');
    data.examples = data.symbols.map(s => example(s, inputHash, typeDefinitions));
  }
  for (const sample of data.examples.filter(e => e.status === 'unsupported')) run.missing.push(`${sample.symbolId}: ${sample.reason}`);
  // 页面使用关系只来自同次读取的源码 import，不根据命名或目录推断组件归属。
  const symbolIdsByFile = new Map<string, string[]>();
  for (const symbol of data.symbols) symbolIdsByFile.set(symbol.file, [...(symbolIdsByFile.get(symbol.file) ?? []), symbol.id]);
  for (const page of data.pages ?? []) {
    const ids = new Set<string>();
    for (const file of [page.file, ...page.imports]) for (const id of symbolIdsByFile.get(file) ?? []) ids.add(id);
    page.components = [...ids].sort();
    run.missing.push(...page.missing.map(issue => `${page.route}: ${issue}`));
  }
  if (run.missing.length || run.errors.length) run.status = 'incomplete';
  run.finishedAt = new Date().toISOString();
  const renderStarted = performance.now();
  renderDocsOutputs(run);
  if (data.incremental) data.incremental.stages.push({ stage: 'render', ms: performance.now() - renderStarted });
  return run;
}
