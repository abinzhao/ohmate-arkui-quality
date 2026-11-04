import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CORE_VERSION, SCHEMA_VERSION, contentHash, stableHash, type QualityRun, type TextSnapshot } from '@ohmate/contracts';
import { discoverParser, type AstNode } from './parser.js';
import { escapeHtml } from './reports.js';
import { highlightArkTs } from './syntax.js';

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
export interface DocsData { symbols: PublicSymbol[]; examples: ArkExample[]; html: string; markdown?: string; json?: string;
  site?: Record<string, string>; locale?: 'zh-CN' | 'en' }
/** 机器可消费清单的版本；字段只增不改语义，破坏性变化必须提升主版本。 */
export const DOCS_MANIFEST_SCHEMA = 'ohmate.component-docs/1.0';
interface ExampleCompilation { product?: string; buildMode?: string; contextHash?: string; exitCode?: number | null }
export interface DocsInput { projectRoot: string; files: TextSnapshot[]; roots?: string[]; targetApi?: number | null; parserPath?: string; configurationHash?: string; locale?: 'zh-CN' | 'en' }

function docsLocale(locale: DocsInput['locale']): 'zh-CN' | 'en' {
  if (locale !== undefined && locale !== 'zh-CN' && locale !== 'en')
    throw Error('LOCALE: Unsupported docs locale; expected zh-CN or en');
  return locale ?? 'zh-CN';
}

const DOCS_LABELS = {
  'zh-CN': {
    title: '组件与工具文档', markdownTitle: '公开组件与工具契约', navigation: '文档目录', overview: '概览',
    components: '组件', utilities: '工具方法', integrity: '完整性', sourceContract: '本地源码契约',
    total: '共', items: '项', extractionStatus: '提取状态', status: '状态', input: '输入', source: '来源',
    notice: '文档提取与示例编译分别记录。此页面不运行组件或方法；调用示例需通过真实工程编译。',
    sourceNote: '源码描述、代码和示例原因保留来源原文。',
    emptyTitle: '尚无组件文档', emptyMessage: '在工程 components / utils 中添加源码，然后在 OHMate 文档页点击“生成文档”。',
    descriptionFallback: '源码未提供用途说明', versionFallback: '源码未声明版本条件',
    contract: '契约', parameters: '参数、事件与插槽', name: '名称', type: '类型', role: '角色',
    defaultOptional: '默认 / 可选', optional: '可选', required: '必需', returns: '返回', example: '示例',
    usageExample: '调用示例', exampleFallback: '未生成可编译示例', back: '返回概览',
    exampleFile: '示例文件', summary: '概览统计', count: '数量', exampleStatus: '示例状态',
    publicCoverage: '公开组件示例覆盖',
    previewNote: '示例自带 @Entry 与 @Preview，可在 DevEco Previewer 中直接渲染：页面预览支持点击等交互，组件预览为静态渲染。',
    compileNotRun: '尚未运行示例编译；在工程中执行 Hvigor 任务 ohmateVerifyExamples 进行真实编译。',
    compileRun: '示例编译', exitCode: '退出码',
    integrityFallback: '声明支持范围内提取完成；示例尚需编译', unknownApi: '未确定', undeclaredReturnType: '未显式声明',
    runStatuses: { queued: '排队中', running: '运行中', completed: '完成', incomplete: '尚不完整', failed: '失败', cancelled: '已取消' },
    exampleStatuses: { unverified: '尚未编译', passed: '编译通过', failed: '编译失败', unsupported: '暂无安全调用示例' },
    roles: { parameter: '参数', event: '事件', slot: '插槽' }
  },
  en: {
    title: 'Component and Utility Docs', markdownTitle: 'Public Component and Utility Contracts',
    navigation: 'Documentation navigation', overview: 'Overview', components: 'Components', utilities: 'Utility Methods',
    integrity: 'Integrity', sourceContract: 'Local Source Contracts', total: 'Total', items: 'items',
    extractionStatus: 'Extraction status', status: 'Status', input: 'Input', source: 'Source',
    notice: 'Documentation extraction and example compilation are recorded separately. This page does not run components or methods; usage examples require compilation in a real project.',
    sourceNote: 'Source descriptions, code, and example reasons are preserved in their original language.',
    emptyTitle: 'No component docs yet', emptyMessage: 'Add source files under components / utils in your project, then click "Generate Docs" on the OHMate documentation page.',
    descriptionFallback: 'No description provided in source', versionFallback: 'No version requirements declared in source',
    contract: 'Contract', parameters: 'Parameters, Events and Slots', name: 'Name', type: 'Type', role: 'Role',
    defaultOptional: 'Default / Optional', optional: 'Optional', required: 'Required', returns: 'Returns', example: 'Example',
    usageExample: 'Usage Example', exampleFallback: 'No compilable example generated', back: 'Back to overview',
    exampleFile: 'Example file', summary: 'Summary', count: 'Count', exampleStatus: 'Example status',
    publicCoverage: 'Public component example coverage',
    previewNote: 'Examples carry @Entry and @Preview and render directly in DevEco Previewer: page preview supports clicks and other interactions; component preview is static.',
    compileNotRun: 'Example compilation has not run. Run the Hvigor task ohmateVerifyExamples in the project for a real compilation.',
    compileRun: 'Example compilation', exitCode: 'Exit code',
    integrityFallback: 'Extraction completed within the declared scope; examples still require compilation',
    unknownApi: 'Unknown', undeclaredReturnType: 'Not explicitly declared',
    runStatuses: { queued: 'Queued', running: 'Running', completed: 'Completed', incomplete: 'Incomplete', failed: 'Failed', cancelled: 'Cancelled' },
    exampleStatuses: { unverified: 'Not yet compiled', passed: 'Compilation passed', failed: 'Compilation failed', unsupported: 'No safe usage example' },
    roles: { parameter: 'Parameter', event: 'Event', slot: 'Slot' }
  }
};

function primitive(type: string): string | undefined {
  const t = type.replace(/\s/g, '');
  if (t === 'string') return "'OHMate example'";
  if (t === 'number') return '1';
  if (t === 'boolean') return 'true';
  if (t === 'string[]' || t === 'Array<string>') return "['OHMate example']";
  if (t === 'number[]' || t === 'Array<number>') return '[1]';
  if (t === 'boolean[]' || t === 'Array<boolean>') return '[true]';
  if (t === 'undefined') return 'undefined';
  return undefined;
}
function arrayType(type: string): boolean {
  const t = type.replace(/\s/g, '');
  return /^(?:[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\[\]|Array<[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*>)$/.test(t);
}
/**
 * 每个示例是独立页面：@Entry 页面预览支持点击等交互，@Preview 提供静态组件预览。
 * struct 不导出：SDK 对导出的 @Entry 组件给出组件预览模式告警。编译不执行业务方法，调用必须由用户点击触发。
 */
function example(symbol: PublicSymbol, inputHash: string): ArkExample {
  const marker = '/src/main/ets/';
  const index = symbol.file.indexOf(marker);
  const directory = index >= 0 ? symbol.file.slice(0, index) + marker + 'ohmate_examples' : 'ohmate_examples';
  const file = `${directory}/OHMate_${symbol.id.slice(0, 12)}.ets`;
  let relative = path.posix.relative(directory, symbol.file).replace(/\.(ets|ts)$/, '');
  if (!relative.startsWith('.')) relative = './' + relative;
  const result: ArkExample = { symbolId: symbol.id, file, text: '', status: 'unverified', inputHash };
  const args: string[] = []; let slot = false;
  const unsupported: string[] = symbol.unsupported ? [symbol.unsupported] : [];
  function value(p: PublicParameter): string {
    if (p.role === 'slot' && p.type.replace(/\s/g, '') === '()=>void') { slot = true; return 'this.sampleContent'; }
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
    if (symbol.kind === 'component' && (p.defaultValue !== undefined || p.optional)) continue;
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
    const constructorArgs = (symbol.constructorParameters ?? []).map(p => value(p));
    setup = `      const subject: Subject = new Subject(${constructorArgs.join(', ')});\n`;
    call = `subject.${symbol.name.split('.').at(-1)}(${args.join(', ')})`;
  }
  const declared = symbol.returnType.replace(/\s/g, '');
  const promise = /^Promise<(.+)>$/.exec(declared);
  const returnType = promise?.[1] ?? declared;
  const inferredResult = returnType === 'Object' || arrayType(returnType);
  if (symbol.kind !== 'component' && returnType !== 'void' && primitive(returnType) === undefined && !inferredResult)
    unsupported.push(`返回类型 ${symbol.returnType} 暂无安全结果展示；需要明确的基本类型或 Promise 基本类型`);
  if (unsupported.length) { result.status = 'unsupported'; result.reason = unsupported.join('; '); return result; }
  const invocation = symbol.kind === 'component' ? '' :
    `  @Local exampleOutput: string = '尚未调用 / Not called';\n  @Local exampleRunning: boolean = false;\n` +
    `  private ${promise ? 'async ' : ''}invokeExample(): ${promise ? 'Promise<void>' : 'void'} {\n` +
    `    if (this.exampleRunning) { return; }\n    this.exampleRunning = true;\n    this.exampleOutput = '调用中 / Running';\n    try {\n` +
    setup + (returnType === 'void' ? `      ${promise ? 'await ' : ''}${call};\n      this.exampleOutput = '调用完成 / Completed (void)';\n` :
      `      const result${inferredResult ? '' : ': ' + returnType} = ${promise ? 'await ' : ''}${call};\n      this.exampleOutput = String(result);\n`) +
    `    } catch (error) {\n      this.exampleOutput = error instanceof Error ? error.message : '调用失败 / Call failed';\n` +
    `    } finally {\n      this.exampleRunning = false;\n    }\n  }\n`;
  const title = symbol.name.replace(/[\\']/g, '\\$&').replace(/[\u0000-\u001f\u2028\u2029]/g, ' ');
  result.text = (symbol.defaultExport ? `import Subject from '${relative}';` :
    `import { ${symbol.exportName} as Subject } from '${relative}';`) +
    `\n\n@Entry\n@Preview({ title: '${title}' })\n@ComponentV2\nstruct ${exampleStruct(symbol.id)} {\n` +
    (slot ? "  @Builder\n  sampleContent() {\n    Text('OHMate slot example')\n  }\n" : '') +
    invocation +
    `  build() {\n    Column({ space: 12 }) {\n      ${symbol.kind === 'component' ? call :
      `Text('点击调用真实方法；系统能力可能需要工程 Mock。 / Click to call; system APIs may require project mocks.')\n` +
      `      Button('调用 / Run')\n        .id('ohmate-example-run')\n        .enabled(!this.exampleRunning)\n` +
      `        .onClick((): void => { this.invokeExample(); })\n      Text(this.exampleOutput)\n        .id('ohmate-example-output')`}\n` +
    `    }\n    .width('100%')\n    .padding(16)\n    .alignItems(HorizontalAlign.Start)\n  }\n}\n`;
  return result;
}
/** 示例页面名由契约 ID 派生；IDE 预览与编译验证按同一名称核对。 */
export function exampleStruct(symbolId: string): string { return `OHMate_${symbolId.slice(0, 12)}`; }
function compilation(run: QualityRun): ExampleCompilation | null {
  const value = run.environment.exampleCompilation;
  return value && typeof value === 'object' ? value as ExampleCompilation : null;
}
function compilationLine(run: QualityRun, labels: typeof DOCS_LABELS['zh-CN']): string {
  const result = compilation(run);
  return result ? `${labels.compileRun}: ${result.product ?? '-'} / ${result.buildMode ?? '-'} · ${labels.exitCode} ${result.exitCode ?? '-'}` :
    labels.compileNotRun;
}
function exampleCounts(data: DocsData): Record<ArkExample['status'], number> {
  const counts = { passed: 0, failed: 0, unverified: 0, unsupported: 0 };
  for (const sample of data.examples) counts[sample.status]++;
  return counts;
}
function publicCoverage(data: DocsData) {
  const publicComponents = data.symbols.filter(s => s.kind === 'component' && s.exported !== false);
  const withExample = publicComponents.filter(s => data.examples.some(e => e.symbolId === s.id && !!e.text.trim()));
  return { publicComponents: publicComponents.length, publicComponentsWithExample: withExample.length,
    nonPublicComponents: data.symbols.filter(s => s.kind === 'component' && s.exported === false).length };
}
/** 同一份运行结果渲染站点、Markdown 与机器清单，状态变化后统一刷新。 */
export function renderDocsOutputs(run: QualityRun): void {
  const data = run.data as DocsData;
  data.html = renderDocsHtml(run); data.markdown = renderDocsMarkdown(run); data.json = renderDocsJson(run);
  data.site = renderDocsSite(run);
}
/** 版本化机器清单：契约、示例原文、示例编译状态与缺失项，供文档平台或 AI 工具直接消费。 */
export function renderDocsJson(run: QualityRun): string {
  const data = run.data as DocsData;
  const examples = new Map(data.examples.map(sample => [sample.symbolId, sample]));
  const kinds = (kind: PublicSymbol['kind']) => data.symbols.filter(s => s.kind === kind).length;
  return JSON.stringify({
    schema: DOCS_MANIFEST_SCHEMA, generator: run.producer, runId: run.runId, generatedAt: run.finishedAt || run.startedAt,
    projectId: run.projectId, inputHash: run.inputHash, status: run.status, locale: docsLocale(data.locale),
    environment: { product: run.environment.product ?? null, targetApi: run.environment.targetApi ?? null,
      parserVersion: run.environment.parserVersion ?? null },
    compilation: compilation(run),
    summary: { symbols: data.symbols.length, components: kinds('component'), functions: kinds('function'), methods: kinds('method'),
      examples: exampleCounts(data), ...publicCoverage(data) },
    symbols: data.symbols.map(symbol => {
      const sample = examples.get(symbol.id);
      return { id: symbol.id, kind: symbol.kind, name: symbol.name, exportName: symbol.exportName, file: symbol.file,
        description: symbol.description, version: symbol.version ?? null, signature: symbol.signature,
        decorators: symbol.decorators, parameters: symbol.parameters, returnType: symbol.returnType,
        unsupported: symbol.unsupported ?? null,
        example: sample ? { file: sample.file, page: sample.text ? exampleStruct(symbol.id) : null, status: sample.status,
          reason: sample.reason ?? null, text: sample.text || null,
          preview: sample.text ? { page: true, component: true, interactive: symbol.kind !== 'component' } : null } : null };
    }),
    missing: run.missing, errors: run.errors
  });
}
export function renderDocsHtml(run: QualityRun): string {
  const data = run.data as DocsData;
  const locale = docsLocale(data.locale), labels = DOCS_LABELS[locale];
  const esc = escapeHtml;
  const extractionStatus = labels.runStatuses[run.status];
  const counts = exampleCounts(data);
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">` +
    `<title>OHMate · ${labels.title}</title><style>
    :root{color-scheme:light dark;--bg:#fff;--panel:#f7f8fa;--text:#202735;--muted:#667085;--line:#e7e9ef;--accent:#1677ff;--keyword:#7b3eb9;--string:#276b45;--number:#a45117}
    *{box-sizing:border-box}html{scroll-padding-top:84px}body{margin:0;font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:var(--bg);color:var(--text)}
    header{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);padding:16px 28px;z-index:1;display:flex;gap:20px;align-items:center}
    header strong{font-size:20px;letter-spacing:-.6px}header span{font-size:13px;color:var(--muted)}.layout{display:grid;grid-template-columns:240px minmax(0,1fr);max-width:1440px;margin:auto}
    nav{position:sticky;top:67px;height:calc(100vh - 67px);overflow:auto;padding:24px 18px;border-right:1px solid var(--line)}
    nav h3{font-size:12px;color:var(--muted);margin:18px 10px 8px}a{color:var(--accent);text-decoration:none}
    nav a{display:block;border-radius:7px;padding:8px 10px;color:var(--text);overflow-wrap:anywhere}nav a:hover,nav a:focus-visible{background:var(--panel);color:var(--accent)}
    main{padding:36px 48px;min-width:0;max-width:1080px}h1,h2,h3{overflow-wrap:anywhere}h1{font-size:30px;letter-spacing:-.7px;margin:0 0 12px}h2{font-size:24px;margin:0 0 8px}h3{font-size:16px;margin:24px 0 10px}
    p{margin:8px 0 18px}small,.meta{color:var(--muted);overflow-wrap:anywhere}.intro{margin-bottom:36px}.tag{display:inline-block;padding:2px 9px;background:var(--panel);color:var(--accent);border-radius:5px;margin-bottom:12px}
    section{border-top:1px solid var(--line);margin-top:36px;padding-top:28px;scroll-margin-top:84px}section:target h2{color:var(--accent)}
    pre{background:var(--panel);border:1px solid var(--line);border-radius:9px;white-space:pre-wrap;padding:18px;overflow-wrap:anywhere;font:13px/1.7 ui-monospace,SFMono-Regular,monospace}
    .source code{font:inherit}.tok-keyword{color:var(--keyword)}.tok-decorator{color:var(--accent)}.tok-string{color:var(--string)}.tok-number{color:var(--number)}.tok-comment{color:var(--muted);font-style:italic}
    .group{border:0;padding:0;margin-top:48px}.group-title{font-size:13px;letter-spacing:.08em;color:var(--muted);border-bottom:1px solid var(--line);padding-bottom:12px}.group-title small{float:right;font-weight:400}
    .group>section{border-top:0;margin-top:24px;padding-top:12px;padding-bottom:24px}.group>section+section{border-top:1px solid var(--line);padding-top:32px}
    table{border-collapse:collapse;width:100%;font-size:13px;table-layout:fixed}td,th{border-bottom:1px solid var(--line);text-align:left;padding:11px 12px;overflow-wrap:anywhere}th{background:var(--panel)}
    .notice{background:var(--panel);border-left:3px solid var(--accent);padding:12px 16px;color:var(--muted);margin:20px 0}.back{display:inline-block;margin-top:20px}
    @media(prefers-color-scheme:dark){:root{--bg:#1e1f22;--panel:#292b30;--text:#e1e4eb;--muted:#a0a7b5;--line:#393d45;--accent:#74a9ff;--keyword:#c3a2ed;--string:#93c9a1;--number:#e9b37c}}
    @media(max-width:760px){header{padding:14px 18px;flex-wrap:wrap;gap:4px 16px}.layout{display:block}nav{position:static;height:auto;border:0;border-bottom:1px solid var(--line);padding:12px 18px}nav a{display:inline-block}nav h3{margin:12px 8px 4px}main{padding:24px 20px}h1{font-size:26px}td,th{padding:8px 5px}}
    </style></head><body><header><strong>OHMate</strong><span>${labels.title}</span></header><div class="layout"><nav aria-label="${labels.navigation}"><a href="#overview">${labels.overview}</a>` +
    (['component', 'utils'] as const).map(group => `<h3>${group === 'component' ? labels.components : labels.utilities}</h3>` +
      data.symbols.filter(s => group === 'component' ? s.kind === 'component' : s.kind !== 'component')
        .map(s => `<a href="#${esc(s.id)}">${esc(s.name)}</a>`).join('')).join('') +
    `<a href="#integrity">${labels.integrity}</a></nav><main id="main"><div class="intro" id="overview"><span class="tag">${labels.sourceContract}</span>` +
    `<h1>${labels.title}</h1><p>${labels.total} ${data.symbols.length} ${labels.items} · API ${esc(String(run.environment.targetApi ?? labels.unknownApi))} · ${labels.extractionStatus} ${esc(extractionStatus)}</p>` +
    `<div class="notice">${labels.notice} ${labels.sourceNote}</div>` +
    `<h3>${labels.summary}</h3><table><tr><th>${labels.exampleStatus}</th><th>${labels.count}</th></tr>` +
    (['passed', 'failed', 'unverified', 'unsupported'] as const).map(status =>
      `<tr><td>${labels.exampleStatuses[status]}</td><td>${counts[status]}</td></tr>`).join('') +
    `</table><p class="meta">${labels.publicCoverage}: ${publicCoverage(data).publicComponentsWithExample}/${publicCoverage(data).publicComponents}</p>` +
    `<p class="meta">${esc(compilationLine(run, labels))}</p><p class="meta">${labels.previewNote}</p>` +
    `<small>${labels.input} ${esc(run.inputHash)}</small></div>` +
    (!data.symbols.length ? `<section><h2>${labels.emptyTitle}</h2><p>${esc(labels.emptyMessage)}</p></section>` : '') +
    (['component', 'utils'] as const).map(group => {
      const symbols = data.symbols.filter(s => group === 'component' ? s.kind === 'component' : s.kind !== 'component');
      if (!symbols.length) return '';
      return `<div class="group" id="${group === 'component' ? 'components' : 'utilities'}"><h2 class="group-title">${group === 'component' ? labels.components : labels.utilities}<small>${symbols.length} ${labels.items}</small></h2>` +
      symbols.map(symbol => {
      const sample = data.examples.find(e => e.symbolId === symbol.id);
      return `<section id="${esc(symbol.id)}"><span class="tag">${symbol.kind === 'component' ? labels.components : labels.utilities}</span><h2>${esc(symbol.name)}</h2><p>${esc(symbol.description || labels.descriptionFallback)}</p>` +
        `<small>${esc(symbol.file)} · ${esc(symbol.version || labels.versionFallback)}</small>` +
        `<h3>${labels.contract}</h3><pre class="source"><code class="language-arkts">${highlightArkTs(symbol.signature)}</code></pre><h3>${labels.parameters}</h3><table><tr><th>${labels.name}</th><th>${labels.type}</th><th>${labels.role}</th><th>${labels.defaultOptional}</th></tr>` +
        symbol.parameters.map(p => `<tr><td>${esc(p.name)}</td><td>${esc(p.type)}</td><td>${labels.roles[p.role]}</td><td>${esc(p.defaultValue ?? (p.optional ? labels.optional : labels.required))}</td></tr>`).join('') +
        `</table><p>${labels.returns}: ${esc(symbol.returnType)}</p><h3>${labels.usageExample}</h3><p>${labels.exampleStatuses[sample?.status ?? 'unsupported']}${sample?.reason ? ` · ${esc(sample.reason)}` : ''}</p>` +
        (sample?.text?.trim() ? `<p class="meta">${labels.exampleFile}: ${esc(sample.file)}</p>` +
          `<pre class="source"><code class="language-arkts">${highlightArkTs(sample.text)}</code></pre>` : `<p class="meta">${labels.exampleFallback}</p>`) +
        `<a class="back" href="#overview">${labels.back} ↑</a></section>`;
      }).join('') + '</div>';
    }).join('') + `<section id="integrity"><h2>${labels.integrity}</h2><pre>${esc([...run.missing, ...run.errors].join('\n') || labels.integrityFallback)}</pre></section></main></div></body></html>`;
}
export function renderDocsMarkdown(run: QualityRun): string {
  const data = run.data as DocsData;
  const labels = DOCS_LABELS[docsLocale(data.locale)];
  const counts = exampleCounts(data);
  return `# ${labels.markdownTitle}\n\n${labels.status}: ${labels.runStatuses[run.status]} · API ${run.environment.targetApi ?? labels.unknownApi}\n\n${labels.input}: ${run.inputHash}\n\n${labels.sourceNote}\n\n` +
    `| ${labels.exampleStatus} | ${labels.count} |\n| --- | --- |\n` +
    (['passed', 'failed', 'unverified', 'unsupported'] as const).map(status => `| ${labels.exampleStatuses[status]} | ${counts[status]} |`).join('\n') +
    `\n\n${labels.publicCoverage}: ${publicCoverage(data).publicComponentsWithExample}/${publicCoverage(data).publicComponents}\n\n` +
    `${compilationLine(run, labels)}\n\n${labels.previewNote}\n\n` +
    (!data.symbols.length ? `## ${labels.emptyTitle}\n\n${labels.emptyMessage}\n\n` : '') +
    data.symbols.map(symbol => {
      const sample = data.examples.find(e => e.symbolId === symbol.id);
      return `## ${symbol.name}\n\n${symbol.description || labels.descriptionFallback}\n\n${labels.source}: ${symbol.file}\n\n` +
        `\`\`\`arkts\n${symbol.signature}\n\`\`\`\n\n` +
        symbol.parameters.map(p => `- ${p.name}: ${p.type} · ${labels.roles[p.role]} · ${p.defaultValue ?? (p.optional ? labels.optional : labels.required)}`).join('\n') +
        `\n\n${labels.example}: ${labels.exampleStatuses[sample?.status ?? 'unsupported']}${sample?.reason ? ` · ${sample.reason}` : ''}\n\n` +
        (sample?.text ? `${labels.exampleFile}: ${sample.file}\n\n` : '') + `\`\`\`arkts\n${sample?.text || labels.exampleFallback}\n\`\`\`\n`;
    }).join('\n') + `\n## ${labels.integrity}\n\n${[...run.missing, ...run.errors].join('\n') || labels.integrityFallback}\n`;
}
/** 多页静态站点：索引、每个公开契约一页、机器可读搜索清单；无脚本，可直接托管。 */
export function renderDocsSite(run: QualityRun): Record<string, string> {
  const data = run.data as DocsData, labels = DOCS_LABELS[docsLocale(data.locale)];
  const esc = escapeHtml, coverage = publicCoverage(data);
  const pageOf = (s: PublicSymbol) => `pages/${s.id.replace(/[^A-Za-z0-9._-]/g, '_')}.html`;
  const style = `body{margin:0;font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#202735;background:#fff}` +
    `header{position:sticky;top:0;background:#fff;border-bottom:1px solid #e7e9ef;padding:14px 28px;display:flex;gap:16px;align-items:center}` +
    `main{max-width:980px;margin:auto;padding:28px}nav{max-width:980px;margin:auto;padding:18px 28px;border-bottom:1px solid #e7e9ef}` +
    `a{color:#1677ff;text-decoration:none}a:hover{text-decoration:underline}h1{font-size:28px;margin:0 0 8px}h2{font-size:20px;margin:28px 0 8px}` +
    `p{margin:8px 0 16px}small,.meta{color:#667085;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%;font-size:13px}` +
    `td,th{border-bottom:1px solid #e7e9ef;text-align:left;padding:9px 10px;overflow-wrap:anywhere}th{background:#f7f8fa}` +
    `pre{background:#f7f8fa;border:1px solid #e7e9ef;border-radius:9px;white-space:pre-wrap;padding:16px;overflow-wrap:anywhere}` +
    `@media(prefers-color-scheme:dark){body{background:#1e1f22;color:#e1e4eb}header{background:#1e1f22;border-color:#393d45}` +
    `nav{border-color:#393d45}pre,th{background:#292b30}td,th{border-color:#393d45}.meta,small{color:#a0a7b5}a{color:#74a9ff}}`;
  const head = (title: string) => `<!doctype html><html lang="${docsLocale(data.locale)}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">` +
    `<title>${esc(title)}</title><style>${style}</style></head>`;
  const symbols = data.symbols;
  const page = (s: PublicSymbol) => {
    const sample = data.examples.find(e => e.symbolId === s.id);
    const params = s.parameters.map(p => `<tr><td>${esc(p.name)}</td><td>${esc(p.type)}</td><td>${esc(labels.roles[p.role])}</td>` +
      `<td>${esc(p.defaultValue ?? (p.optional ? labels.optional : labels.required))}</td></tr>`).join('');
    return head(`${s.name} · ${labels.title}`) + `<body><header><a href="../index.html">← ${labels.back}</a><strong>${labels.title}</strong></header>` +
      `<main><h1>${esc(s.name)}</h1><p>${esc(s.description || labels.descriptionFallback)}</p>` +
      `<p class="meta">${esc(s.file)} · ${esc(s.version || labels.versionFallback)}</p>` +
      `<h2>${labels.contract}</h2><pre class="source"><code>${highlightArkTs(s.signature)}</code></pre>` +
      `<h2>${labels.parameters}</h2><table><tr><th>${labels.name}</th><th>${labels.type}</th><th>${labels.role}</th>` +
      `<th>${labels.defaultOptional}</th></tr>${params}</table><p>${labels.returns}: ${esc(s.returnType)}</p>` +
      `<h2>${labels.usageExample}</h2><p>${labels.exampleStatuses[sample?.status ?? 'unsupported']}${sample?.reason ? ` · ${esc(sample.reason)}` : ''}</p>` +
      (sample?.text?.trim() ? `<pre class="source"><code>${highlightArkTs(sample.text)}</code></pre>` : `<p class="meta">${labels.exampleFallback}</p>`) +
      `</main></body></html>`;
  };
  const groups = (['component', 'utils'] as const).map(group => {
    const members = symbols.filter(s => group === 'component' ? s.kind === 'component' : s.kind !== 'component');
    return `<h2>${group === 'component' ? labels.components : labels.utilities}</h2><ul>` +
      members.map(s => `<li><a href="${pageOf(s)}">${esc(s.name)}</a> · <span class="meta">${esc(s.description || labels.descriptionFallback)}</span></li>`).join('') +
      `</ul>`;
  }).join('');
  const index = head(labels.title) + `<body><header><strong>${labels.title}</strong>` +
    `<span class="meta">${labels.total} ${symbols.length} ${labels.items}</span></header><nav>${groups}</nav>` +
    `<main><h1>${labels.title}</h1><p class="meta">${labels.publicCoverage}: ${coverage.publicComponentsWithExample}/${coverage.publicComponents}` +
    ` · ${labels.input} ${esc(run.inputHash)}</p><p>${labels.notice}</p></main></body></html>`;
  const pages = Object.fromEntries(symbols.map(s => [pageOf(s), page(s)]));
  const search = symbols.map(s => ({ name: s.name, kind: s.kind, file: s.file, description: s.description,
    version: s.version ?? null, page: pageOf(s), example: data.examples.find(e => e.symbolId === s.id)?.status ?? 'unsupported' }));
  return { 'index.html': index, 'search-index.json': JSON.stringify(search, null, 2) + '\n', ...pages };
}

/** 源码 AST 提取只覆盖配置根中的公开契约，错误和不支持项逐项保留。 */
export async function docs(input: DocsInput): Promise<QualityRun> {
  const locale = docsLocale(input.locale);
  const startedAt = new Date().toISOString();
  const files = [...new Map(input.files.map(s => [s.file, s])).values()].filter(s =>
    (input.roots ?? ['components', 'utils']).some(root => s.file.startsWith(root + '/') ||
      !root.includes('/') && s.file.split('/').includes(root)));
  const targetApi = input.targetApi === undefined ? 20 : input.targetApi;
  const inputHash = stableHash({ files, roots: input.roots ?? ['components', 'utils'], targetApi, configurationHash: input.configurationHash, locale });
  const run: QualityRun = { schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'docs', producer: `core@${CORE_VERSION}`,
    projectId: contentHash(path.resolve(input.projectRoot)), scope: files.map(s => s.file), inputHash,
    environment: { coreVersion: CORE_VERSION, targetApi }, status: 'completed', startedAt, finishedAt: '',
    findings: [], evidence: [], missing: [], errors: [] };
  const data: DocsData = { symbols: [], examples: [], html: '', locale }; run.data = data;
  if (!files.length) run.missing.push('配置 components/utils 根中没有源码');
  try {
    const parser = discoverParser(input.parserPath), k = parser.SyntaxKind;
    run.environment.parserVersion = parser.sdkVersion;
    for (const snapshot of files) {
      if (contentHash(snapshot.text) !== snapshot.contentHash) throw Error(`HASH: ${snapshot.file}`);
      if (path.isAbsolute(snapshot.file) || snapshot.file.split(/[\\/]/).includes('..')) throw Error('PATH');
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
                  ...(has(n, k.AbstractKeyword) || n.typeParameters?.length ? { unsupported: '抽象/泛型类不生成实例调用' } : {}) });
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
  } catch (error) { run.errors.push(error instanceof Error ? error.message : '文档提取失败'); }
  data.examples = data.symbols.map(s => example(s, inputHash));
  for (const sample of data.examples.filter(e => e.status === 'unsupported')) run.missing.push(`${sample.symbolId}: ${sample.reason}`);
  if (run.missing.length || run.errors.length) run.status = 'incomplete';
  run.finishedAt = new Date().toISOString(); renderDocsOutputs(run);
  return run;
}
