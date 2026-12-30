import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CORE_VERSION, SCHEMA_VERSION, contentHash, stableHash, type QualityRun, type TextSnapshot } from '@quallens/contracts';
import { discoverParser, type ArkParser, type AstNode } from './parser.js';
import { readDocsProject, projectPath, type DocsProjectMeta } from './docs-project.js';
import { docsLocale, DOCS_LABELS, exampleStruct, renderDocsOutputs, type DocsDebt } from './docs-report.js';
export { DOCS_MANIFEST_SCHEMA, exampleStruct, renderDocsOutputs, renderDocsHtml, renderDocsJson, renderDocsMarkdown, renderDocsSite } from './docs-report.js';

export interface PublicParameter {
  name: string; type: string; optional: boolean; defaultValue?: string;
  rest?: 'array' | 'unsupported';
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
  debt?: DocsDebt; publicEntries?: Record<string, { file: string; name: string }[]>;
  pages?: DocsPage[]; cards?: DocsCard[]; dependencies?: DocsDependency;
  /** 提取实际读取的配置；null 表示当时未读到，旧报告不能据此签发编译回执。 */
  configurationInputs?: DocsProjectMeta['fingerprint'];
  /** 仅在显式提供缓存目录时记录增量提取与阶段耗时。 */
  incremental?: { enabled: true; status: 'miss' | 'hit' | 'partial' | 'invalidated' | 'corrupt';
    identity: string; files: number; parsedFiles: number; reusedFiles: number;
    stages: { stage: 'extract' | 'examples' | 'render'; ms: number }[] } }
export interface DocsInput { projectRoot: string; files: TextSnapshot[]; roots?: string[]; targetApi?: number | null; parserPath?: string;
  scope?: 'current-file';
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
  file: string; name: string; kind: 'interface' | 'type' | 'class' | 'enum'; exportName?: string;
  fields?: DocsTypeField[]; ctor?: DocsTypeField[]; members?: string[]; alias?: string; unsafeSample?: boolean;
}
interface DocsTypeScope {
  local: Map<string, DocsTypeDefinition | null>;
  exported: Map<string, DocsTypeDefinition | null>;
  imports: Map<string, { file: string; name: string } | null>;
}
interface DocsTypeIndex {
  scopes: Map<string, DocsTypeScope>;
  implementations: Map<DocsTypeDefinition, DocsTypeDefinition | null>;
}
interface SampleValue { expression: string; imports: Set<DocsTypeDefinition> }

function resolveDocsType(index: DocsTypeIndex, file: string, name: string): DocsTypeDefinition | undefined {
  const scope = index.scopes.get(file);
  if (scope?.local.has(name)) return scope.local.get(name) ?? undefined;
  const imported = scope?.imports.get(name);
  return imported ? index.scopes.get(imported.file)?.exported.get(imported.name) ?? undefined : undefined;
}

function restKind(node: AstNode, ast: AstNode, k: ArkParser['SyntaxKind']): PublicParameter['rest'] {
  if (!node.dotDotDotToken) return undefined;
  let type = node.type;
  while (type?.kind === k.ParenthesizedType || type?.kind === k.TypeOperator && type.operator === k.ReadonlyKeyword)
    type = type.type;
  if (type?.kind === k.ArrayType || type?.kind === k.TypeReference &&
      /^(?:Array|ReadonlyArray)$/.test(type.typeName.getText(ast)) && type.typeArguments?.length === 1) return 'array';
  return 'unsupported';
}

/** 只在声明所属文件内或显式相对导入后查找类型；重复声明和不明绑定不猜测。 */
function discoverTypeDefinitions(files: TextSnapshot[], parser: ArkParser): DocsTypeIndex {
  const index: DocsTypeIndex = { scopes: new Map(), implementations: new Map() };
  const paths = new Map(files.map(snapshot => [projectPath(snapshot.file), snapshot.file]));
  const candidates: { definition: DocsTypeDefinition; names: string[] }[] = [];
  const setUnique = <T,>(map: Map<string, T | null>, name: string, value: T) => {
    map.set(name, map.has(name) ? null : value);
  };
  for (const snapshot of files) {
    if (!/\.(ets|ts)$/.test(snapshot.file) || snapshot.text.length > 512 * 1024) continue;
    const ast = parser.parse(snapshot.file, snapshot.text, false), k = parser.SyntaxKind;
    if (ast.parseDiagnostics.length) continue;
    const scope: DocsTypeScope = { local: new Map(), exported: new Map(), imports: new Map() };
    index.scopes.set(snapshot.file, scope);
    const has = (node: AstNode, kind: number) => node?.modifiers?.some((item: AstNode) => item.kind === kind) === true;
    const isProperty = (member: AstNode) => member.kind === k.PropertySignature && member.name?.kind === k.Identifier && !!member.type;
    for (const node of ast.statements ?? []) {
      if (node.kind === k.ImportDeclaration) {
        const clause = node.importClause;
        const specifier = node.moduleSpecifier?.text;
        if (!clause || typeof specifier !== 'string') continue;
        const base = path.posix.normalize(path.posix.join(path.posix.dirname(projectPath(snapshot.file)), specifier));
        const matches = (specifier.startsWith('./') || specifier.startsWith('../')) ?
          (/\.(ets|ts)$/.test(base) ? [base] : [base + '.ets', base + '.ts', base + '/Index.ets', base + '/index.ts'])
            .map(candidate => paths.get(candidate)).filter((candidate): candidate is string => candidate !== undefined) : [];
        const from = matches.length === 1 ? matches[0] : undefined;
        const addImport = (local: string, name: string) => {
          if (from && !scope.imports.has(local)) scope.imports.set(local, { file: from, name });
          else scope.imports.set(local, null);
        };
        if (clause.name) addImport(clause.name.getText(ast), 'default');
        for (const binding of clause.namedBindings?.elements ?? [])
          addImport(binding.name.getText(ast), (binding.propertyName ?? binding.name).getText(ast));
        continue;
      }
      if (node.name?.kind !== k.Identifier) continue;
      const name = node.name.getText(ast);
      const exportName = has(node, k.ExportKeyword) ? (has(node, k.DefaultKeyword) ? 'default' : name) : undefined;
      const base = { file: snapshot.file, name, exportName };
      let definition: DocsTypeDefinition;
      if (node.kind === k.InterfaceDeclaration || node.kind === k.TypeAliasDeclaration) {
        const isInterface = node.kind === k.InterfaceDeclaration;
        const members: AstNode[] | undefined = isInterface ? node.members : node.type?.members;
        definition = { ...base, kind: isInterface ? 'interface' : 'type',
          fields: members?.filter(isProperty).map(member => ({ name: member.name.getText(ast),
            type: member.type.getText(ast), optional: !!member.questionToken })),
          alias: !isInterface && !members ? node.type?.getText(ast) : undefined,
          unsafeSample: !!node.typeParameters?.length || !!node.heritageClauses?.length || members?.some(member => !isProperty(member)) };
      } else if (node.kind === k.ClassDeclaration) {
        const constructors = node.members.filter((member: AstNode) => member.kind === k.Constructor);
        const ctor = constructors.find((member: AstNode) => member.body) ?? constructors[0];
        const heritage: AstNode[] = node.heritageClauses ?? [];
        definition = { ...base, kind: 'class',
          ctor: ctor?.parameters.map((param: AstNode): DocsTypeField => ({
            name: param.name.getText(ast), type: param.type?.getText(ast) ?? '',
            optional: !!param.questionToken || !!param.initializer || restKind(param, ast, k) === 'array'
          })),
          unsafeSample: /\.d\.ts$/.test(snapshot.file) || has(node, k.DeclareKeyword) ||
            !!node.typeParameters?.length || has(node, k.AbstractKeyword) ||
            (!ctor && heritage.some(clause => clause.token === k.ExtendsKeyword)) ||
            has(ctor, k.PrivateKeyword) || has(ctor, k.ProtectedKeyword) ||
            ctor?.parameters.some((p: AstNode) => restKind(p, ast, k) === 'unsupported' || p.name.kind !== k.Identifier) };
        const names = heritage.filter(clause => clause.token === k.ImplementsKeyword)
          .flatMap(clause => clause.types.map((item: AstNode) => item.getText(ast)));
        if (exportName && !definition.unsafeSample && names.length) candidates.push({ definition, names });
      } else if (node.kind === k.EnumDeclaration) {
        definition = { ...base, kind: 'enum', members: node.members.filter((member: AstNode) => member.name.kind === k.Identifier)
          .map((member: AstNode) => member.name.getText(ast)), unsafeSample: /\.d\.ts$/.test(snapshot.file) || has(node, k.DeclareKeyword) };
      } else continue;
      setUnique(scope.local, name, definition);
      if (exportName) setUnique(scope.exported, exportName, definition);
    }
  }
  for (const { definition, names } of candidates) for (const name of new Set(names)) {
    const source = index.scopes.get(definition.file);
    const declared = resolveDocsType(index, definition.file, name);
    if (declared?.kind !== 'interface' || declared.name !== definition.name ||
        !source?.imports.has(name) || source.exported.get(definition.exportName!) !== definition) continue;
    index.implementations.set(declared, index.implementations.has(declared) ? null : definition);
  }
  return index;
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

function sampleType(type: string, file: string, index: DocsTypeIndex, binding: (definition: DocsTypeDefinition) => string,
  seen = new Set<DocsTypeDefinition>(), depth = 0): SampleValue | undefined {
  if (depth > 4) return undefined;
  const value = type.trim().replace(/^readonly\s+/, '');
  const union = splitUnion(value);
  if (union.length > 1) {
    for (const candidate of union) {
      if (!candidate || candidate === 'null' || candidate === 'undefined') continue;
      const sample = sampleType(candidate, file, index, binding, seen, depth);
      if (sample) return sample;
    }
    return undefined;
  }
  const primitive = samplePrimitive(value);
  if (primitive !== undefined) return { expression: primitive, imports: new Set() };
  if (value.includes('=>')) return undefined; // A callback returning T[] is not an array parameter.
  const array = /^(?:Array|ReadonlyArray)<(.+)>$/.exec(value) ?? /^(.+)\[\]$/.exec(value);
  if (array) return { expression: '[]', imports: new Set() };
  if (!/^[A-Za-z_$][\w$]*$/.test(value)) return undefined;
  const declared = resolveDocsType(index, file, value);
  if (!declared) return undefined;
  const definition = index.implementations.get(declared) ?? declared;
  if (definition.unsafeSample || seen.has(definition)) return undefined;
  const next = new Set([...seen, definition]);
  const sampleMember = (memberType: string) => sampleType(memberType, definition.file, index, binding, next, depth + 1);
  if (definition.alias) return sampleMember(definition.alias);
  if (definition.kind === 'enum') return definition.exportName && definition.members?.length ?
    { expression: `${binding(definition)}.${definition.members[0]}`, imports: new Set([definition]) } : undefined;
  const imports = new Set<DocsTypeDefinition>();
  if (definition.kind === 'class') {
    if (!definition.exportName) return undefined;
    const name = binding(definition);
    imports.add(definition);
    const args: string[] = [];
    const parameters = definition.ctor ?? [];
    let count = parameters.length;
    while (count && parameters[count - 1].optional) count--;
    for (const parameter of parameters.slice(0, count)) {
      const sample = sampleMember(parameter.type);
      if (!sample && !parameter.optional) return undefined;
      if (sample) { args.push(sample.expression); sample.imports.forEach(item => imports.add(item)); }
      else args.push('undefined');
    }
    return { expression: `new ${name}(${args.join(', ')})`, imports };
  }
  const fields: string[] = [];
  if (!definition.fields?.length) return undefined;
  for (const field of definition.fields ?? []) {
    const sample = sampleMember(field.type);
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
function example(symbol: PublicSymbol, inputHash: string, definitions: DocsTypeIndex,
  exposed?: { file: string; name: string }[]): ArkExample {
  const marker = '/src/main/ets/';
  const index = symbol.file.indexOf(marker);
  const directory = index >= 0 ? symbol.file.slice(0, index) + marker + 'quallens_examples' : 'quallens_examples';
  const file = `${directory}/QualLens_${symbol.id.slice(0, 12)}.ets`;
  const modulePath = index >= 0 ? symbol.file.slice(0, index) : undefined;
  const alias = modulePath && exposed?.find(item => item.file.startsWith(modulePath + '/') &&
    item.file !== symbol.file && /^[A-Za-z_$][\w$]*$/.test(item.name));
  const imported = alias ? alias.name : symbol.exportName;
  const defaultImport = alias ? imported === 'default' : symbol.defaultExport;
  let relative = path.posix.relative(directory, alias ? alias.file : symbol.file).replace(/\.(ets|ts)$/, '');
  if (!relative.startsWith('.')) relative = './' + relative;
  const result: ArkExample = { symbolId: symbol.id, file, text: '', status: 'unverified', inputHash };
  const scope = definitions.scopes.get(symbol.file);
  const names = new Set(['Error', 'Object', 'String', 'Promise', 'FontWeight', 'HorizontalAlign',
    'Column', 'Text', 'Button', 'Divider', 'Entry', 'Preview', 'ComponentV2', 'Local', 'Builder',
    'subject', 'result', 'error', 'undefined', exampleStruct(symbol.id)]);
  const allocate = (base: string) => {
    let name = base;
    for (let suffix = 2; names.has(name); suffix++) name = `${base}${suffix}`;
    names.add(name);
    return name;
  };
  const subjectName = allocate(scope?.local.has('Subject') || scope?.imports.has('Subject') ? 'QualLensSubject' : 'Subject');
  const bindings = new Map<DocsTypeDefinition, string>(), typeImports = new Set<DocsTypeDefinition>();
  const binding = (definition: DocsTypeDefinition) => {
    let name = bindings.get(definition);
    if (!name) { name = allocate(definition.name); bindings.set(definition, name); }
    return name;
  };
  const args: string[] = []; let slot = false;
  const unsupported: string[] = symbol.unsupported ? [symbol.unsupported] : [];
  function sample(type: string): string | undefined {
    const value = sampleType(type, symbol.file, definitions, binding);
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
    if (p.rest === 'array') continue;
    if (p.rest === 'unsupported') { unsupported.push(`${p.name}: ${p.type || '未知类型'} 无安全剩余参数示例`); continue; }
    if (symbol.kind === 'component') {
      if (p.role === 'event') {
        if (p.decorators.includes('Require')) args.push(`${p.name}: ${value(p)}`);
        continue;
      }
      if (p.role === 'slot') {
        if (p.type.replace(/\s/g, '') === '()=>void') { slot = true; args.push(`${p.name}: this.sampleContent`); }
        else if (!p.optional) unsupported.push(`${p.name}: 插槽签名 ${p.type || '未知'} 无安全示例`);
        continue;
      }
      // 让组件自行应用声明的默认值，避免用通用样例值覆盖尺寸、文字等属性。
      if (p.optional && p.defaultValue !== undefined) continue;
      const projectSample = sample(p.type);
      if (projectSample !== undefined) { args.push(`${p.name}: ${projectSample}`); continue; }
      if (p.optional) continue;
    }
    if (symbol.kind !== 'component' && p.optional) { args.push('undefined'); continue; }
    args.push(symbol.kind === 'component' ? `${p.name}: ${value(p)}` : value(p));
  }
  let call = '', setup = '', componentDecorator = 'ComponentV2';
  if (symbol.kind === 'component') {
    if (!symbol.decorators.includes('ComponentV2')) {
      componentDecorator = 'Component';
      if (!symbol.decorators.includes('Component') || symbol.parameters.some(p => p.decorators.includes('Link')))
        unsupported.push('无法为绑定父组件状态的 V1 组件创建安全示例');
    }
    call = `${subjectName}(${args.length ? `{ ${args.join(', ')} }` : ''})`;
  } else if (symbol.kind === 'function') call = `${subjectName}(${args.join(', ')})`;
  else if (symbol.static) call = `${subjectName}.${(symbol.memberPath ?? [symbol.name.split('.').at(-1)!]).join('.')}(${args.join(', ')})`;
  else {
    const parameters = symbol.constructorParameters ?? [];
    // Keep the class's own defaults rather than inventing optional DI or callbacks.
    let argumentCount = parameters.length;
    while (argumentCount > 0 && parameters[argumentCount - 1].optional) argumentCount--;
    const constructorArgs = parameters.slice(0, argumentCount).map(p => {
      if (p.rest === 'unsupported') { unsupported.push(`${p.name}: ${p.type || '未知类型'} 无安全构造参数示例`); return ''; }
      return p.optional ? 'undefined' : value(p);
    });
    setup = `      const subject: ${subjectName} = new ${subjectName}(${constructorArgs.join(', ')});\n`;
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
  const typeImportLines = [...typeImports].map(definition => {
    const name = binding(definition), exported = definition.exportName!;
    let specifier = path.posix.relative(path.posix.dirname(file), definition.file).replace(/\.(ets|ts)$/, '');
    if (!specifier.startsWith('.')) specifier = './' + specifier;
    const imported = exported === 'default' ? name : `{ ${exported === name ? name : `${exported} as ${name}`} }`;
    return `import ${imported} from ${JSON.stringify(specifier)};`;
  }).sort();
  const from = "'" + relative.replace(/[\\']/g, '\\$&').replace(/[\u0000-\u001f\u2028\u2029]/g,
    char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`) + "'";
  result.text = [defaultImport ? `import ${subjectName} from ${from};` :
    `import { ${imported} as ${subjectName} } from ${from};`, ...typeImportLines].join('\n') +
    `\n\n@Entry\n@Preview({ title: '${title}' })\n@${componentDecorator}\nstruct ${exampleStruct(symbol.id)} {\n` +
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
/** 只认已读文件中绑定唯一的具名重导出，不从导出名猜类型，也不重复统计原声明。 */
function resolvePublicEntries(files: TextSnapshot[], symbols: PublicSymbol[], parser: ArkParser, missing: string[]) {
  const named = new Map<string, string[]>(), paths = new Set(files.map(f => f.file));
  const edges = new Map<string, { file: string; name: string; target?: string } | null>();
  const key = (file: string, name: string) => file + '\0' + name;
  const output: NonNullable<DocsData['publicEntries']> = {};
  for (const symbol of symbols.filter(item => item.exported !== false)) {
    const id = key(symbol.file, symbol.exportName);
    const list = named.get(id) ?? [];
    list.push(symbol.id); named.set(id, list);
  }
  const k = parser.SyntaxKind;
  for (const snapshot of files) {
    if (!/\bexport\s*(?:type\s*)?[{*]/.test(snapshot.text)) continue;
    const tree = parser.parse(snapshot.file, snapshot.text);
    if (tree.parseDiagnostics.length) continue;
    for (const n of tree.statements) {
      if (n.kind !== k.ExportDeclaration || n.isTypeOnly || n.moduleSpecifier?.kind !== k.StringLiteral) continue;
      const source = n.moduleSpecifier.text as string;
      const base = /^\.\.?\//.test(source) && !source.includes('\\') ?
        path.posix.normalize(path.posix.join(path.posix.dirname(snapshot.file), source)) : undefined;
      const candidates = !base ? [] : /\.(ets|ts)$/.test(base) ? [base] :
        [base + '.ets', base + '.ts', base + '/Index.ets', base + '/index.ts'];
      const local = candidates.filter(candidate => paths.has(candidate));
      if (!n.exportClause?.elements) {
        missing.push(`${snapshot.file}:外部重导出未展开（星号或命名空间）`); continue;
      }
      for (const e of n.exportClause.elements) {
        if (e.isTypeOnly || e.name?.kind !== k.Identifier) continue;
        if (edges.size >= 2048) { missing.push('公开重导出达到核验预算'); break; }
        const alias = key(snapshot.file, e.name.text);
        edges.set(alias, edges.has(alias) || named.has(alias) ? null : {
          file: snapshot.file, name: e.name.text,
          target: local.length === 1 ? key(local[0], (e.propertyName ?? e.name).text) : undefined
        });
      }
    }
  }
  const resolve = (id: string | undefined, seen: Set<string>): string[] => {
    if (!id || seen.has(id) || seen.size >= 8) return [];
    if (named.has(id) && !edges.has(id)) return named.get(id)!;
    const next = edges.get(id); if (!next) return [];
    seen.add(id);
    return resolve(next.target, seen);
  };
  for (const [id, entry] of edges) {
    const origins = resolve(id, new Set());
    if (!entry || !origins.length) {
      missing.push(`${id.split('\0')[0]}:${id.split('\0')[1]} 外部重导出未能绑定到已提取的公开契约`);
      continue;
    }
    for (const origin of origins) {
      const list = output[origin] ??= [];
      if (list.length < 16) list.push({ file: entry.file, name: entry.name });
    }
  }
  return output;
}

/** 源码 AST 提取只覆盖配置根中的公开契约，错误和不支持项逐项保留。 */
const DOCS_CACHE_SCHEMA = 'quallens.docs-cache/2';
interface FileExtraction {
  contentHash: string; symbols: PublicSymbol[]; examples: ArkExample[]; missing: string[];
}
interface DocsCacheFile { schema: typeof DOCS_CACHE_SCHEMA; identity: string; exampleInputHash: string;
  files: Record<string, FileExtraction> }
async function readDocsCache(directory: string | undefined) {
  if (!directory) return { cache: undefined as DocsCacheFile | undefined, corrupt: false };
  try {
    const file = path.join(path.resolve(directory), 'docs-cache.json');
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 * 1024) return { cache: undefined, corrupt: true };
    const parsed = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<DocsCacheFile> | null;
    if (!parsed || parsed.schema !== DOCS_CACHE_SCHEMA || typeof parsed.identity !== 'string' ||
      typeof parsed.exampleInputHash !== 'string' || !parsed.files || typeof parsed.files !== 'object' || Array.isArray(parsed.files) ||
      Object.entries(parsed.files).some(([file, entry]) => !entry || typeof entry.contentHash !== 'string' ||
        !Array.isArray(entry.symbols) || !Array.isArray(entry.examples) || !Array.isArray(entry.missing) ||
        entry.symbols.length !== entry.examples.length || entry.examples.some((sample, i) =>
          !sample || !entry.symbols[i] || entry.symbols[i].file !== file || entry.symbols[i].id !== sample.symbolId ||
          sample.inputHash !== parsed.exampleInputHash || !['unverified', 'unsupported'].includes(sample.status)) ||
        !entry.missing.every(message => typeof message === 'string'))) return { cache: undefined, corrupt: true };
    return { cache: parsed as DocsCacheFile, corrupt: false };
  } catch (error) {
    return { cache: undefined, corrupt: (error as NodeJS.ErrnoException).code !== 'ENOENT' };
  }
}
async function writeDocsCache(directory: string | undefined, identity: string, exampleInputHash: string,
  files: DocsCacheFile['files']): Promise<void> {
  if (!directory) return;
  try {
    const target = path.resolve(directory), file = path.join(target, 'docs-cache.json');
    await fs.mkdir(target, { recursive: true });
    const body = JSON.stringify({ schema: DOCS_CACHE_SCHEMA, identity, exampleInputHash, files });
    if (Buffer.byteLength(body) > 16 * 1024 * 1024) return;
    const tmp = `${file}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, body, { flag: 'wx' });
    await fs.rename(tmp, file);
  } catch { /* 缓存只是加速，失败不影响本次文档生成 */ }
}

export async function docs(input: DocsInput): Promise<QualityRun> {
  const locale = docsLocale(input.locale);
  const startedAt = new Date().toISOString();
  const allFiles = [...new Map(input.files.map(s => [s.file, s])).values()]
    .sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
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
  let configurationInputs: DocsData['configurationInputs'];
  try {
    project = input.scope === 'current-file'
      ? { modules: [], pages: [], cards: [], dependencies: { modules: [], edges: [], packages: [], issues: [] },
        fingerprint: [], missing: [] }
      : await readDocsProject(path.resolve(input.projectRoot), input.configurationFiles ?? {}, allFiles, locale);
    // 依赖锁只推进独立依赖世代，不属于文档编译身份。
    configurationInputs = project.fingerprint.filter(([file]) => !file.endsWith('oh-package-lock.json5'));
  } catch (error) {
    project = { modules: [], pages: [], cards: [], dependencies: { modules: [], edges: [], packages: [], issues: [] },
      fingerprint: [], missing: [`工程声明读取失败：${error instanceof Error ? error.message : 'unknown'}`] };
  }
  // 类型构造与页面关系还读取文档根外的源码；编译身份须绑定这些输入。
  const sourceInputs = allFiles.map(snapshot => [snapshot.file, snapshot.contentHash]);
  const exampleVersion = 4;
  // IDE 修改戳和磁盘 mtime 不是文档内容；保留在 evidence 中，不用于跨宿主编译身份。
  const inputHash = stableHash({ sourceInputs, roots: input.roots ?? ['components', 'component', 'utils'], targetApi,
    configurationHash: input.configurationHash, configurationFiles: configurationInputs, scope: input.scope, locale, exampleVersion });
  const run: QualityRun = { schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'docs', producer: `core@${CORE_VERSION}`,
    projectId: contentHash(path.resolve(input.projectRoot)), scope: files.map(s => s.file), inputHash,
    environment: { coreVersion: CORE_VERSION, targetApi }, status: 'completed', startedAt, finishedAt: '',
    findings: [], evidence: [], missing: [], errors: [] };
  const data: DocsData = { symbols: [], examples: [], html: '', locale,
    pages: project.pages, cards: project.cards, dependencies: project.dependencies, configurationInputs }; run.data = data;
  run.missing.push(...project.missing);
  if (!files.length) run.missing.push('配置 components/utils 根中没有源码');
  let typeDefinitions: DocsTypeIndex = { scopes: new Map(), implementations: new Map() };
  const extractStarted = performance.now();
  try {
    for (const snapshot of allFiles) {
      if (contentHash(snapshot.text) !== snapshot.contentHash) throw Error(`HASH: ${snapshot.file}`);
      if (path.isAbsolute(snapshot.file) || snapshot.file.split(/[\\/]/).includes('..')) throw Error('PATH');
    }
    const parser = discoverParser(input.parserPath), k = parser.SyntaxKind;
    run.environment.parserVersion = parser.sdkVersion;
    const cacheIdentity = stableHash({ roots: input.roots ?? ['components', 'component', 'utils'], targetApi,
      configurationFiles: configurationInputs, configurationHash: input.configurationHash, scope: input.scope, locale,
      parserVersion: parser.sdkVersion, exampleVersion });
    const loadedCache = await readDocsCache(input.cacheDirectory);
    const cache = loadedCache.corrupt ? undefined : loadedCache.cache;
    const cacheValid = !!cache && cache.identity === cacheIdentity;
    // 契约按文件复用；示例还依赖根外类型，跨文件输入变化时重建。
    const reusableExamples = cacheValid && cache!.exampleInputHash === inputHash;
    const reusable = new Set<string>();
    if (cacheValid) for (const snapshot of files) {
      const entry = cache!.files[snapshot.file];
      if (entry && entry.contentHash === snapshot.contentHash) reusable.add(snapshot.file);
    }
    const cachedExamples = new Map<string, ArkExample>();
    if (!reusableExamples || reusable.size < files.length || !files.length)
      typeDefinitions = discoverTypeDefinitions(allFiles, parser);
    const documentFiles = new Set(files.map(snapshot => snapshot.file));
    const recordSource = (snapshot: TextSnapshot, result: string, missing: string[] = []) => {
      run.evidence.push({ id: `source:${snapshot.file}:${snapshot.contentHash.slice(0, 12)}`, source: snapshot.file,
        sourceVersion: snapshot.revision, inputHash, contentHash: snapshot.contentHash, createdAt: startedAt,
        environment: run.environment, result, missing: [...missing] });
    };
    for (const snapshot of allFiles) if (!documentFiles.has(snapshot.file)) recordSource(snapshot, 'example-context');
    run.missing.push(...parser.configWarnings);
    const cacheFiles: DocsCacheFile['files'] = Object.create(null);
    let parsedFiles = 0;
    for (const snapshot of files) {
      if (reusable.has(snapshot.file)) {
        const entry = cache!.files[snapshot.file];
        run.missing.push(...entry.missing);
        cacheFiles[snapshot.file] = { ...entry, examples: [] };
        data.symbols.push(...structuredClone(entry.symbols));
        if (reusableExamples) for (const sample of entry.examples)
          cachedExamples.set(sample.symbolId, { ...structuredClone(sample), inputHash });
        recordSource(snapshot, 'reused-cache', entry.missing);
        continue;
      }
      parsedFiles++;
      const file = parser.parse(snapshot.file, snapshot.text), text = (n: AstNode): string => n?.getText(file) ?? '';
      if (file.parseDiagnostics.length) {
        const error = `${snapshot.file}: 源码无法完整解析`;
        run.errors.push(error);
        recordSource(snapshot, 'parse-error', [error]);
        continue;
      }
      const missingStart = run.missing.length, symbolStart = data.symbols.length;
      const modifiers = (n: AstNode): AstNode[] => [...(n.modifiers ?? []), ...(n.decorators ?? [])];
      const has = (n: AstNode, kind: number) => modifiers(n).some(m => m.kind === kind);
      const decorators = (n: AstNode): string[] => modifiers(n).filter(m => m.kind === k.Decorator)
        .map(m => text(m.expression).split('(')[0]);
      const parameter = (n: AstNode): PublicParameter => {
        const ds = decorators(n);
        const rest = restKind(n, file, k);
        return { name: text(n.name), type: text(n.type) || (n.initializer?.kind === k.StringLiteral ? 'string' :
          n.initializer?.kind === k.NumericLiteral ? 'number' : ''),
          optional: !ds.includes('Require') && (!!n.questionToken || !!n.initializer || rest === 'array'), ...(rest ? { rest } : {}),
        defaultValue: n.initializer ? text(n.initializer) : undefined,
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
        if (n.kind === k.ExportDeclaration) continue;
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
      const missing = run.missing.slice(missingStart);
      if (input.cacheDirectory) cacheFiles[snapshot.file] = { contentHash: snapshot.contentHash,
        symbols: data.symbols.slice(symbolStart), examples: [], missing };
      recordSource(snapshot, 'extracted', missing);
    }
    const exportGaps: string[] = [];
    data.publicEntries = resolvePublicEntries(allFiles, data.symbols, parser, exportGaps);
    const evidenceByFile = new Map(run.evidence.map(item => [item.source, item]));
    for (const gap of exportGaps) evidenceByFile.get(gap.split(':', 1)[0])?.missing.push(gap);
    run.missing.push(...exportGaps);
    const extractMs = performance.now() - extractStarted;
    const examplesStarted = performance.now();
    data.examples = data.symbols.map(s => cachedExamples.get(s.id) ??
      example(s, inputHash, typeDefinitions, data.publicEntries?.[s.id]));
    if (input.cacheDirectory) {
      const status: NonNullable<DocsData['incremental']>['status'] = loadedCache.corrupt ? 'corrupt' :
        !cache ? 'miss' : !cacheValid ? 'invalidated' : reusable.size === files.length && files.length > 0 ? 'hit' :
        reusable.size > 0 ? 'partial' : 'miss';
      data.incremental = { enabled: true, status, identity: cacheIdentity, files: files.length, parsedFiles,
        reusedFiles: reusable.size, stages: [{ stage: 'extract', ms: extractMs },
          { stage: 'examples', ms: performance.now() - examplesStarted }] };
      data.examples.forEach((sample, i) => cacheFiles[data.symbols[i].file].examples.push(sample));
      await writeDocsCache(input.cacheDirectory, cacheIdentity, inputHash, cacheFiles);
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
