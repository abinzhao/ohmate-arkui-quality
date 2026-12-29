import { createHash } from 'node:crypto';
import type { QualityRun } from '@quallens/contracts';
import type { ArkExample, DocsInput, DocsData, DocsDependency, PublicSymbol } from './docs.js';
import { escapeHtml } from './reports.js';
import { highlightArkTs } from './syntax.js';
import { docsSiteBrowser } from './docs-site-browser.js';

/** 机器可消费清单的版本；字段只增不改语义，破坏性变化必须提升主版本。 */
export const DOCS_MANIFEST_SCHEMA = 'quallens.component-docs/1.0';
interface ExampleCompilation {
  product?: string; buildMode?: string; contextHash?: string; exitCode?: number | null;
  targetApi?: number | null; targets?: string[]; inputHash?: string; parserVersion?: string;
  sdk?: { status: 'unverified' } | { status: 'observed'; version: string; compileApi: number; compatibleApi: number;
    releaseType: string; loaderVersion: string; loaderReleaseType: string };
  examples?: { symbolId: string; inputHash: string; exampleHash?: string; status: ArkExample['status'] }[];
  firstErrors?: { symbolId: string; file: string; line: number; column: number }[];
}
type ExampleDebtStatus = ArkExample['status'] | 'not-generated' | 'stale';
export interface DocsDebt {
  summary: { publicSymbols: number; documented: number; runnableExamples: number; compiledExamples: number };
  rows: { id: string; name: string; file: string; documented: boolean; exampleStatus: ExampleDebtStatus;
    entries: { file: string; name: string }[]; exampleFile?: string; reason?: string;
    firstError?: { file: string; line: number; column: number } }[];
}

export function docsLocale(locale: DocsInput['locale']): 'zh-CN' | 'en' {
  if (locale !== undefined && locale !== 'zh-CN' && locale !== 'en')
    throw Error('LOCALE: Unsupported docs locale; expected zh-CN or en');
  return locale ?? 'zh-CN';
}

export const DOCS_LABELS = {
  'zh-CN': {
    title: '组件与工具文档', markdownTitle: '公开组件与工具契约', navigation: '文档目录', overview: '概览',
    components: '组件', utilities: '工具方法', integrity: '完整性', sourceContract: '本地源码契约',
    total: '共', items: '项', extractionStatus: '提取状态', status: '状态', input: '输入', source: '来源',
    notice: '文档提取与示例编译分别记录。此页面不运行组件或方法；调用示例需通过真实工程编译。',
    sourceNote: '源码描述、代码和示例原因保留来源原文。',
    emptyTitle: '尚无组件文档', emptyMessage: '在工程 components / utils 中添加源码，然后在 QualLens 文档页点击“生成文档”。',
    descriptionFallback: '源码未提供用途说明', versionFallback: '源码未声明版本条件',
    contract: '契约', parameters: '参数、事件与插槽', name: '名称', type: '类型', role: '角色',
    defaultOptional: '默认 / 可选', optional: '可选', required: '必需', returns: '返回', example: '示例',
    usageExample: '调用示例', exampleFallback: '未生成可编译示例', back: '返回概览',
    exampleFile: '示例文件', summary: '概览统计', count: '数量', exampleStatus: '示例状态',
    publicCoverage: '公开组件示例覆盖',
    previewNote: '示例自带 @Entry 与 @Preview，可在 DevEco Previewer 中直接渲染：页面预览支持点击等交互，组件预览为静态渲染。',
    compileNotRun: '尚未运行示例编译；在工程中执行 Hvigor 任务 quallensVerifyExamples 进行真实编译。',
    compileRun: '示例编译', exitCode: '退出码', compileSdk: '实际编译 SDK', sdkUnverified: '实际 SDK 未核验',
    integrityFallback: '声明支持范围内提取完成；示例尚需编译', unknownApi: '未确定', undeclaredReturnType: '未显式声明',
    runStatuses: { queued: '排队中', running: '运行中', completed: '完成', incomplete: '尚不完整', failed: '失败', cancelled: '已取消' },
    exampleStatuses: { unverified: '尚未编译', passed: '编译通过', failed: '编译失败', unsupported: '暂无安全调用示例' },
    roles: { parameter: '参数', event: '事件', slot: '插槽' },
    methods: '方法', pages: '页面', serviceCards: '服务卡片', dependencies: '依赖分析', all: '查看全部',
    pageRoute: '路由', pageModule: '模块', pageEntry: '入口组件', pageComponents: '使用组件', pageFile: '页面文件',
    pageMissing: '缺失项', noPages: '未在 main_pages 或 @Entry 中发现页面', noCards: '未发现服务卡片声明',
    cardName: '名称', cardSrc: '卡片页面', cardDimensions: '尺寸', cardDefault: '默认尺寸', cardUi: 'UI 语法',
    cardConfig: '卡片配置', cardIssues: '结构检查', cardScope: '仅核对声明、配置字段与源码存在性；刷新、尺寸适配、预览与真机渲染待确认。',
    moduleGraph: '模块依赖图', packageDistribution: '依赖来源分布', packageList: '锁定依赖', dependencyIssues: '依赖风险',
    dependencyScope: '依赖分析只读取工程声明与已读锁文件；未查询远端漏洞库，也未执行 ohpm。',
    modulesCount: '模块', localEdges: '本地依赖', packagesCount: '锁定包', issuesCount: '待核对',
    usedBy: '使用页面', noIssues: '没有已识别问题',
    overviewIntro: '从真实源码生成的公开契约、页面、服务卡片与依赖分析。全部内容离线可读，不运行组件或方法。',
    totalPages: '全部页面', cardsCount: '服务卡片',
    rootNode: '工程根', noDependencies: '未读取到模块或依赖声明', cardAbility: 'Ability',
    graphNodes: '节点', graphEdges: '关系', generatedFrom: '生成输入', versionTag: '版本', backToList: '返回列表', healthy: '正常', lockOwner: '锁文件',
    cardUpdateOn: '自动更新', cardUpdateOff: '手动更新', cardUpdateEvery: '更新周期',
    search: '搜索名称、别名、参数或事件', allModules: '全部模块', allStatuses: '全部状态', clearFilters: '清除筛选',
    noMatches: '没有匹配项', alias: '别名', copy: '复制示例', copied: '已复制', copyManual: '已选中示例，可手动复制'
  },
  en: {
    title: 'Component and Utility Docs', markdownTitle: 'Public Component and Utility Contracts',
    navigation: 'Documentation navigation', overview: 'Overview', components: 'Components', utilities: 'Utility Methods',
    integrity: 'Integrity', sourceContract: 'Local Source Contracts', total: 'Total', items: 'items',
    extractionStatus: 'Extraction status', status: 'Status', input: 'Input', source: 'Source',
    notice: 'Documentation extraction and example compilation are recorded separately. This page does not run components or methods; usage examples require compilation in a real project.',
    sourceNote: 'Source descriptions, code, and example reasons are preserved in their original language.',
    emptyTitle: 'No component docs yet', emptyMessage: 'Add source files under components / utils in your project, then click "Generate Docs" on the QualLens documentation page.',
    descriptionFallback: 'No description provided in source', versionFallback: 'No version requirements declared in source',
    contract: 'Contract', parameters: 'Parameters, Events and Slots', name: 'Name', type: 'Type', role: 'Role',
    defaultOptional: 'Default / Optional', optional: 'Optional', required: 'Required', returns: 'Returns', example: 'Example',
    usageExample: 'Usage Example', exampleFallback: 'No compilable example generated', back: 'Back to overview',
    exampleFile: 'Example file', summary: 'Summary', count: 'Count', exampleStatus: 'Example status',
    publicCoverage: 'Public component example coverage',
    previewNote: 'Examples carry @Entry and @Preview and render directly in DevEco Previewer: page preview supports clicks and other interactions; component preview is static.',
    compileNotRun: 'Example compilation has not run. Run the Hvigor task quallensVerifyExamples in the project for a real compilation.',
    compileRun: 'Example compilation', exitCode: 'Exit code', compileSdk: 'Actual compiler SDK', sdkUnverified: 'Actual SDK not verified',
    integrityFallback: 'Extraction completed within the declared scope; examples still require compilation',
    unknownApi: 'Unknown', undeclaredReturnType: 'Not explicitly declared',
    runStatuses: { queued: 'Queued', running: 'Running', completed: 'Completed', incomplete: 'Incomplete', failed: 'Failed', cancelled: 'Cancelled' },
    exampleStatuses: { unverified: 'Not yet compiled', passed: 'Compilation passed', failed: 'Compilation failed', unsupported: 'No safe usage example' },
    roles: { parameter: 'Parameter', event: 'Event', slot: 'Slot' },
    methods: 'Methods', pages: 'Pages', serviceCards: 'Service Cards', dependencies: 'Dependencies', all: 'View all',
    pageRoute: 'Route', pageModule: 'Module', pageEntry: 'Entry component', pageComponents: 'Components used', pageFile: 'Page file',
    pageMissing: 'Missing', noPages: 'No pages found in main_pages or @Entry', noCards: 'No service card declarations found',
    cardName: 'Name', cardSrc: 'Card page', cardDimensions: 'Dimensions', cardDefault: 'Default size', cardUi: 'UI syntax',
    cardConfig: 'Card config', cardIssues: 'Structure checks', cardScope: 'Only declarations, config fields and source existence are checked; refresh, sizing, preview and device rendering were not verified.',
    moduleGraph: 'Module dependency graph', packageDistribution: 'Dependency sources', packageList: 'Locked dependencies', dependencyIssues: 'Dependency risks',
    dependencyScope: 'Dependency analysis only reads project declarations and loaded lockfiles; no remote vulnerability database or ohpm execution.',
    modulesCount: 'Modules', localEdges: 'Local edges', packagesCount: 'Locked packages', issuesCount: 'To review',
    usedBy: 'Used by pages', noIssues: 'No identified issues',
    overviewIntro: 'Public contracts, pages, service cards and dependency analysis generated from real sources. Fully offline; nothing is executed.',
    totalPages: 'All pages', cardsCount: 'Service cards',
    rootNode: 'Project root', noDependencies: 'No module or dependency declarations were read', cardAbility: 'Ability',
    graphNodes: 'Nodes', graphEdges: 'Edges', generatedFrom: 'Generated from', versionTag: 'Since', backToList: 'Back to list', healthy: 'OK', lockOwner: 'Lockfile',
    cardUpdateOn: 'Auto update', cardUpdateOff: 'Manual update', cardUpdateEvery: 'Update every',
    search: 'Search names, aliases, parameters or events', allModules: 'All modules', allStatuses: 'All statuses', clearFilters: 'Clear filters',
    noMatches: 'No matches', alias: 'Alias', copy: 'Copy example', copied: 'Copied', copyManual: 'Example selected; copy it manually'
  }
};

/** 示例页面名由契约 ID 派生；IDE 预览与编译验证按同一名称核对。 */
export function exampleStruct(symbolId: string): string { return `QualLens_${symbolId.slice(0, 12)}`; }
function compilation(run: QualityRun): ExampleCompilation | null {
  const value = run.environment.exampleCompilation;
  return value && typeof value === 'object' ? value as ExampleCompilation : null;
}
function compilationLine(run: QualityRun, labels: typeof DOCS_LABELS['zh-CN']): string {
  const result = compilation(run);
  if (!result) return labels.compileNotRun;
  const first = result.firstErrors?.[0];
  return `${labels.compileRun}: ${result.product ?? '-'} / ${result.buildMode ?? '-'} · ${labels.exitCode} ${result.exitCode ?? '-'}` +
    (result.targetApi != null ? ` · API ${result.targetApi}` : '') +
    (result.sdk?.status === 'observed' ? ` · ${labels.compileSdk} ${result.sdk.version} (API ${result.sdk.compileApi})` : ` · ${labels.sdkUnverified}`) +
    (result.targets?.length ? ` · ${result.targets.join(', ')}` : '') +
    (first ? ` · ${first.file}:${first.line}:${first.column}` : '');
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
function docsDebt(run: QualityRun, data: DocsData): DocsDebt {
  const build = compilation(run), samples = new Map(data.examples.map(item => [item.symbolId, item]));
  const receipts = new Map((build?.examples ?? []).map(item => [item.symbolId, item]));
  const errors = new Map((build?.firstErrors ?? []).map(item => [item.symbolId, item]));
  const summary = { publicSymbols: 0, documented: 0, runnableExamples: 0, compiledExamples: 0 };
  const rows: DocsDebt['rows'] = [];
  for (const symbol of data.symbols) {
    if (symbol.exported === false) continue;
    const example = samples.get(symbol.id), receipt = receipts.get(symbol.id);
    const documented = !!symbol.description.trim() && !/^(?:todo|tbd|fixme|暂无|待补充)[.。!:：\s]*$/i.test(symbol.description.trim());
    let exampleStatus: ExampleDebtStatus = !example ? 'not-generated' :
      example.status === 'unsupported' ? 'unsupported' : example.text ? 'unverified' : 'not-generated';
    const hasExample = exampleStatus === 'unverified' && example;
    if (hasExample && receipt && build && ['passed', 'failed'].includes(receipt.status)) {
      const mismatch = build.inputHash !== run.inputHash || receipt.inputHash !== run.inputHash || example.inputHash !== run.inputHash ||
        (receipt.exampleHash !== undefined && receipt.exampleHash !== createHash('sha256').update(example.text).digest('hex')) ||
        (build.contextHash && run.environment.contextHash && build.contextHash !== run.environment.contextHash) ||
        (build.parserVersion && run.environment.parserVersion && build.parserVersion !== run.environment.parserVersion) ||
        // 目标 API 属于工程配置；实际编译 SDK 可能更新，两项分别展示。
        (build.targetApi != null && run.environment.targetApi != null && build.targetApi !== run.environment.targetApi);
      exampleStatus = mismatch ? 'stale' : receipt.exampleHash ? receipt.status : 'unverified';
    }
    summary.publicSymbols++;
    if (documented) summary.documented++;
    if (hasExample) summary.runnableExamples++;
    if (exampleStatus === 'passed') summary.compiledExamples++;
    const error = errors.get(symbol.id);
    rows.push({ id: symbol.id, name: symbol.name, file: symbol.file, documented, exampleStatus,
      entries: [{ name: symbol.exportName, file: symbol.file }, ...(data.publicEntries?.[symbol.id] ?? [])],
      ...(example?.text ? { exampleFile: example.file } : {}), ...(example?.reason ? { reason: example.reason } : {}),
      ...(exampleStatus === 'failed' && error && error.file === example?.file &&
        Number.isSafeInteger(error.line) && error.line > 0 && Number.isSafeInteger(error.column) && error.column > 0 ?
        { firstError: { file: error.file, line: error.line, column: error.column } } : {}) });
  }
  return { summary, rows };
}
function debtLabels(locale: DocsInput['locale']) {
  const en = locale === 'en';
  return { title: en ? 'Public API documentation debt' : '公共 API 欠账', documented: en ? 'Documented' : '有效说明',
    compiled: en ? 'Compiled examples' : '已编译示例', missing: en ? 'Missing description' : '缺说明',
    entries: en ? 'Exposed entries' : '公开入口',
    statuses: { ...DOCS_LABELS[docsLocale(locale)].exampleStatuses,
      stale: en ? 'Stale receipt' : '回执已过期', 'not-generated': en ? 'Not generated' : '未生成' } };
}
function debtHtml(data: DocsData, link: (id: string) => string) {
  const debt = data.debt, labels = debtLabels(data.locale), esc = escapeHtml;
  if (!debt) return '';
  const { summary } = debt;
  const table = debt.rows.filter(row => !row.documented || row.exampleStatus !== 'passed').map(row =>
    `<tr><td><a href="${esc(link(row.id))}">${esc(row.name)}</a></td><td>${row.documented ? labels.documented : labels.missing}</td>` +
    `<td>${esc(labels.statuses[row.exampleStatus])}</td><td>${row.entries.map(entry => esc(entry.file + ' · ' + entry.name)).join('<br>')}</td></tr>`).join('');
  return `<section id="public-api-debt"><h2>${labels.title}</h2><p>${labels.documented} ${summary.documented}/${summary.publicSymbols} · ${labels.compiled} ${summary.compiledExamples}/${summary.runnableExamples}</p>` +
    (table ? `<div class="table-wrap"><table><tr><th>API</th><th>${labels.documented}</th><th>${labels.compiled}</th><th>${labels.entries}</th></tr>${table}</table></div>` : '') + '</section>';
}
/** 同一份运行结果渲染站点、Markdown 与机器清单，状态变化后统一刷新。 */
export function renderDocsOutputs(run: QualityRun): void {
  const data = run.data as DocsData;
  data.debt = docsDebt(run, data);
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
    debt: data.debt ?? docsDebt(run, data),
    summary: { symbols: data.symbols.length, components: kinds('component'), functions: kinds('function'), methods: kinds('method'),
      examples: exampleCounts(data), pages: data.pages?.length ?? 0, serviceCards: data.cards?.length ?? 0,
      modules: data.dependencies?.modules.length ?? 0, lockedPackages: data.dependencies?.packages.length ?? 0,
      ...publicCoverage(data) },
    ...(data.incremental ? { incremental: data.incremental } : {}),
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
    pages: data.pages ?? [], serviceCards: data.cards ?? [],
    dependencies: data.dependencies ?? { modules: [], edges: [], packages: [], issues: [] },
    missing: run.missing, errors: run.errors
  });
}
export function renderDocsHtml(run: QualityRun): string {
  const data = run.data as DocsData;
  const locale = docsLocale(data.locale), labels = DOCS_LABELS[locale];
  const esc = escapeHtml;
  const extractionStatus = labels.runStatuses[run.status];
  const counts = exampleCounts(data);
  const effective = new Map(data.debt?.rows.map(row => [row.id, row.exampleStatus]));
  const statusLabels = debtLabels(locale).statuses;
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">` +
    `<title>QualLens · ${labels.title}</title><style>
    :root{color-scheme:light dark;--bg:#fff;--panel:#f7f8fa;--text:#202735;--muted:#667085;--line:#e7e9ef;--accent:#205bcc;--keyword:#7b3eb9;--string:#276b45;--number:#a45117}
    *{box-sizing:border-box}html{scroll-padding-top:84px}body{margin:0;font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:var(--bg);color:var(--text)}
    header{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);padding:16px 28px;z-index:1;display:flex;gap:20px;align-items:center}
    header strong{font-size:20px;letter-spacing:-.6px}header span{font-size:13px;color:var(--muted)}.layout{display:grid;grid-template-columns:240px minmax(0,1fr);max-width:1440px;margin:auto}
    nav{position:sticky;top:67px;height:calc(100vh - 67px);overflow:auto;padding:24px 18px;border-right:1px solid var(--line)}
    nav h3{font-size:12px;color:var(--muted);margin:18px 10px 8px}a{color:var(--accent);text-decoration:none}
    nav a{display:block;border-radius:7px;padding:8px 10px;color:var(--text);overflow-wrap:anywhere}nav a:hover,nav a:focus-visible{background:var(--panel);color:var(--accent)}
    nav summary{padding:8px 10px;background:var(--panel);border:1px solid var(--line);border-radius:7px;cursor:pointer;font-weight:650}
    main{padding:36px 48px;min-width:0;max-width:1080px;overflow-wrap:anywhere}h1,h2,h3{overflow-wrap:anywhere}h1{font-size:30px;letter-spacing:-.7px;margin:0 0 12px}h2{font-size:24px;margin:0 0 8px}h3{font-size:16px;margin:24px 0 10px}
    p{max-width:75ch}a:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
    p{margin:8px 0 18px}small,.meta{color:var(--muted);overflow-wrap:anywhere}.intro{margin-bottom:36px}.tag{display:inline-block;padding:2px 9px;background:var(--panel);color:var(--accent);border-radius:5px;margin-bottom:12px}
    section{border-top:1px solid var(--line);margin-top:36px;padding-top:28px;scroll-margin-top:84px}section:target h2{color:var(--accent)}
    pre{background:var(--panel);border:1px solid var(--line);border-radius:9px;white-space:pre-wrap;padding:18px;overflow-wrap:anywhere;font:13px/1.7 ui-monospace,SFMono-Regular,monospace}
    .source code{font:inherit}.tok-keyword{color:var(--keyword)}.tok-decorator{color:var(--accent)}.tok-string{color:var(--string)}.tok-number{color:var(--number)}.tok-comment{color:var(--muted);font-style:italic}
    .group{border:0;padding:0;margin-top:48px}.group-title{font-size:13px;letter-spacing:.08em;color:var(--muted);border-bottom:1px solid var(--line);padding-bottom:12px}.group-title small{float:right;font-weight:400}
    .group>section{border-top:0;margin-top:24px;padding-top:12px;padding-bottom:24px}.group>section+section{border-top:1px solid var(--line);padding-top:32px}
    table{border-collapse:collapse;width:100%;font-size:13px;table-layout:fixed}td,th{border-bottom:1px solid var(--line);text-align:left;padding:11px 12px;overflow-wrap:anywhere}th{background:var(--panel)}
    .notice{background:var(--panel);border-left:3px solid var(--accent);padding:12px 16px;color:var(--muted);margin:20px 0}.back{display:inline-block;margin-top:20px}
    @media(prefers-color-scheme:dark){:root{--bg:#1e1f22;--panel:#292b30;--text:#e1e4eb;--muted:#a0a7b5;--line:#393d45;--accent:#74a9ff;--keyword:#c3a2ed;--string:#93c9a1;--number:#e9b37c}}
    @media(max-width:760px){header{position:static;padding:12px 16px;flex-wrap:wrap;gap:4px 16px}.layout{display:block}nav{position:static;height:auto;border:0;border-bottom:1px solid var(--line);padding:8px 16px}nav details[open]{max-height:min(40vh,300px);overflow:auto}nav a{display:inline-block}nav h3{margin:12px 8px 4px}main{padding:20px 16px}h1{font-size:24px}td,th{padding:8px 5px}}
    </style></head><body><header><strong>QualLens</strong><span>${labels.title}</span></header><div class="layout"><nav aria-label="${labels.navigation}"><a href="#main">${locale === 'zh-CN' ? '跳到正文' : 'Skip to content'}</a><details><summary>${labels.navigation}</summary>` +
    (['component', 'utils'] as const).map(group => `<h3>${group === 'component' ? labels.components : labels.utilities}</h3>` +
      data.symbols.filter(s => group === 'component' ? s.kind === 'component' : s.kind !== 'component')
        .map(s => `<a href="#${esc(s.id)}">${esc(s.name)}</a>`).join('')).join('') +
    `<a href="#integrity">${labels.integrity}</a></details></nav><main id="main" tabindex="-1"><div class="intro" id="overview"><span class="tag">${labels.sourceContract}</span>` +
    `<h1>${labels.title}</h1><p>${labels.total} ${data.symbols.length} ${labels.items} · API ${esc(String(run.environment.targetApi ?? labels.unknownApi))} · ${labels.extractionStatus} ${esc(extractionStatus)}</p>` +
    `<div class="notice">${labels.notice} ${labels.sourceNote}</div>` +
    `<h3>${labels.summary}</h3><table><tr><th>${labels.exampleStatus}</th><th>${labels.count}</th></tr>` +
    (['passed', 'failed', 'unverified', 'unsupported'] as const).map(status =>
      `<tr><td>${labels.exampleStatuses[status]}</td><td>${counts[status]}</td></tr>`).join('') +
    `</table><p class="meta">${labels.publicCoverage}: ${publicCoverage(data).publicComponentsWithExample}/${publicCoverage(data).publicComponents}</p>` +
    `<p class="meta">${esc(compilationLine(run, labels))}</p><p class="meta">${labels.previewNote}</p>` +
    `<small>${labels.input} ${esc(run.inputHash)}</small></div>` + debtHtml(data, id => '#' + id) +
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
        `</table><p>${labels.returns}: ${esc(symbol.returnType)}</p><h3>${labels.usageExample}</h3><p>${statusLabels[effective.get(symbol.id) ?? sample?.status ?? 'unsupported']}${sample?.reason ? ` · ${esc(sample.reason)}` : ''}</p>` +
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
  const debt = data.debt ?? docsDebt(run, data), status = new Map(debt.rows.map(row => [row.id, row.exampleStatus]));
  const dl = debtLabels(data.locale);
  return `# ${labels.markdownTitle}\n\n${labels.status}: ${labels.runStatuses[run.status]} · API ${run.environment.targetApi ?? labels.unknownApi}\n\n${labels.input}: ${run.inputHash}\n\n${labels.sourceNote}\n\n` +
    `| ${labels.exampleStatus} | ${labels.count} |\n| --- | --- |\n` +
    (['passed', 'failed', 'unverified', 'unsupported'] as const).map(status => `| ${labels.exampleStatuses[status]} | ${counts[status]} |`).join('\n') +
    `\n\n${labels.publicCoverage}: ${publicCoverage(data).publicComponentsWithExample}/${publicCoverage(data).publicComponents}\n\n` +
    `${compilationLine(run, labels)}\n\n${labels.previewNote}\n\n## ${dl.title}\n\n` +
    `${dl.documented} ${debt.summary.documented}/${debt.summary.publicSymbols} · ${dl.compiled} ${debt.summary.compiledExamples}/${debt.summary.runnableExamples}\n\n` +
    debt.rows.filter(row => !row.documented || row.exampleStatus !== 'passed').map(row =>
      `- ${row.name} · ${row.documented ? dl.documented : dl.missing} · ${dl.statuses[row.exampleStatus]} · ${row.entries.map(entry => entry.file + ' · ' + entry.name).join(' / ')}`).join('\n') + '\n\n' +
    (!data.symbols.length ? `## ${labels.emptyTitle}\n\n${labels.emptyMessage}\n\n` : '') +
    data.symbols.map(symbol => {
      const sample = data.examples.find(e => e.symbolId === symbol.id);
      return `## ${symbol.name}\n\n${symbol.description || labels.descriptionFallback}\n\n` +
        `${labels.source}: ${symbol.file} · ${symbol.version || labels.versionFallback}\n\n` +
        `\`\`\`arkts\n${symbol.signature}\n\`\`\`\n\n` +
        symbol.parameters.map(p => `- ${p.name}: ${p.type} · ${labels.roles[p.role]} · ${p.defaultValue ?? (p.optional ? labels.optional : labels.required)}`).join('\n') +
        `\n\n${labels.returns}: ${symbol.returnType}\n\n` +
        `${labels.example}: ${dl.statuses[status.get(symbol.id) ?? sample?.status ?? 'unsupported']}${sample?.reason ? ` · ${sample.reason}` : ''}\n\n` +
        (sample?.text ? `${labels.exampleFile}: ${sample.file}\n\n` : '') + `\`\`\`arkts\n${sample?.text || labels.exampleFallback}\n\`\`\`\n`;
    }).join('\n') + `\n## ${labels.integrity}\n\n${[...run.missing, ...run.errors].join('\n') || labels.integrityFallback}\n`;
}
/** 多页静态站点：顶部多级菜单、组件/方法/页面/服务卡片/依赖分析页与契约详情；无脚本，可直接托管。 */
export function renderDocsSite(run: QualityRun): Record<string, string> {
  const data = run.data as DocsData, labels = DOCS_LABELS[docsLocale(data.locale)];
  const esc = escapeHtml, coverage = publicCoverage(data);
  const symbols = data.symbols, pagesData = data.pages ?? [], cards = data.cards ?? [];
  const dependency: DocsDependency = data.dependencies ?? { modules: [], edges: [], packages: [], issues: [] };
  const components = symbols.filter(symbol => symbol.kind === 'component');
  const methods = symbols.filter(symbol => symbol.kind !== 'component');
  const pageOf = (symbol: PublicSymbol) => `pages/${symbol.id.replace(/[^A-Za-z0-9._-]/g, '_')}.html`;
  const nameOf = new Map(symbols.map(symbol => [symbol.id, symbol.name]));
  const sampleOf = (id: string) => data.examples.find(sample => sample.symbolId === id);
  const effective = new Map(data.debt?.rows.map(row => [row.id, row.exampleStatus]));
  const displayStatus = (id: string) => effective.get(id) ?? sampleOf(id)?.status ?? 'unsupported';
  const toneOf = (status?: ExampleDebtStatus) => status === 'passed' ? 'ok' : status === 'failed' ? 'danger' :
    status === 'unsupported' ? 'muted' : 'warn';
  const badge = (text: string, tone = '') => `<span class="badge${tone ? ' ' + tone : ''}">${esc(text)}</span>`;
  const statusLabel = (status?: ExampleDebtStatus) => debtLabels(data.locale).statuses[status ?? 'unsupported'];
  const modulePaths = [...dependency.modules].sort((a, b) => b.path.length - a.path.length);
  const moduleOf = (symbol: PublicSymbol) => modulePaths.find(module => symbol.file.startsWith(`${module.path}/`))?.name ?? '';
  const aliasesOf = (symbol: PublicSymbol) =>
    [...new Set([symbol.exportName, symbol.memberPath?.join('.'), ...((data.publicEntries?.[symbol.id] ?? []).map(entry => entry.name))]
      .filter((value): value is string => Boolean(value) && value !== symbol.name))];
  const browserHash = createHash('sha256').update(docsSiteBrowser).digest('base64');

  const style = `:root{color-scheme:light dark;--bg:#fbfcfe;--panel:#fff;--surface:#f3f6fa;--surface2:#eef2f8;--text:#1b2230;--muted:#66738b;--line:#e3e8f1;--accent:#2a6ae8;--accent2:#7db0ff;--accent-soft:#eef4ff;--ok:#1f8a5b;--warn:#a87310;--danger:#c0392b;--code-bg:#0f1726;--code-text:#dce6f7}` +
    `*{box-sizing:border-box}html{scroll-padding-top:82px}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}` +
    `a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}[hidden]{display:none!important}` +
    `.catalog-controls{display:flex;flex-wrap:wrap;align-items:end;gap:12px;margin-bottom:16px}.catalog-controls label{display:grid;gap:4px}.catalog-controls input,.catalog-controls select,.catalog-controls button,.copy-example button{font:inherit;color:var(--text);background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:6px 9px}.catalog-controls input{width:min(60vw,310px)}.copy-example{display:flex;gap:10px;align-items:center;margin-bottom:8px}` +
    `.top{position:sticky;top:0;z-index:30;background:rgba(251,252,254,.9);backdrop-filter:saturate(180%) blur(14px);border-bottom:1px solid var(--line)}` +
    `.top-inner{max-width:1200px;margin:auto;display:flex;align-items:center;gap:16px;padding:10px 24px;flex-wrap:wrap}` +
    `.brand{font-size:18px;font-weight:750;letter-spacing:-.5px;color:var(--text);text-decoration:none;display:flex;align-items:baseline;gap:8px}` +
    `.brand small{font-size:11.5px;font-weight:500;color:var(--muted)}` +
    `nav.main{display:flex;align-items:center;gap:2px;margin-left:auto;flex-wrap:wrap}` +
    `nav.main>a,.menu>a{display:inline-block;padding:7px 12px;border-radius:9px;color:var(--text);font-weight:600;font-size:13.5px;text-decoration:none}` +
    `nav.main>a:hover,.menu>a:hover,.menu:focus-within>a,nav.main>a.active,.menu>a.active{background:var(--surface);color:var(--accent);text-decoration:none}` +
    `.menu{position:relative}.drop{display:none;position:absolute;top:calc(100% + 8px);left:0;min-width:260px;max-width:340px;max-height:min(64vh,440px);overflow:auto;padding:8px;background:var(--panel);border:1px solid var(--line);border-radius:14px;box-shadow:0 18px 48px rgba(22,38,74,.16)}` +
    `.menu:hover .drop,.menu:focus-within .drop{display:block}` +
    `.drop a{display:block;padding:7px 10px;border-radius:8px;color:var(--text);font-size:13px;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}` +
    `.drop a:hover{background:var(--surface);color:var(--accent);text-decoration:none}.drop .all{color:var(--accent);font-weight:650;border-top:1px solid var(--line);margin-top:6px;padding-top:9px}` +
    `.wrap{max-width:1200px;margin:auto;padding:30px 24px 64px;overflow-wrap:anywhere}.hero{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;flex-wrap:wrap;margin:4px 0 22px}` +
    `.eyebrow{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:650;letter-spacing:.06em;text-transform:uppercase;color:var(--accent);background:var(--accent-soft);border-radius:999px;padding:4px 10px;margin-bottom:12px}` +
    `h1{font-size:30px;line-height:1.25;letter-spacing:-.7px;margin:0 0 8px;overflow-wrap:anywhere}h2{font-size:19px;letter-spacing:-.2px;margin:0 0 12px}h3{font-size:15px;margin:0 0 8px}` +
    `p{margin:0 0 12px}.lead{color:var(--muted);max-width:780px;margin:0}.muted,.meta{color:var(--muted)}` +
    `.mono,code{font-family:ui-monospace,SFMono-Regular,"SF Mono",Menlo,monospace}` +
    `.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(148px,1fr));gap:12px;margin:22px 0}` +
    `.stat{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:14px 16px}.stat b{display:block;font-size:25px;line-height:1.2;letter-spacing:-.6px}.stat span{font-size:12px;color:var(--muted)}` +
    `.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:14px;align-items:start}` +
    `.card{display:block;background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:16px 17px;color:var(--text);text-decoration:none;transition:border-color .16s,box-shadow .16s,transform .16s}` +
    `a.card:hover{text-decoration:none;border-color:#c9d8f6;box-shadow:0 10px 26px rgba(28,52,110,.10);transform:translateY(-1px)}` +
    `.card .title{display:flex;align-items:center;gap:8px;justify-content:space-between;margin-bottom:6px}.card .name{font-size:15.5px;font-weight:650;overflow-wrap:anywhere}` +
    `.card p{margin:0;color:var(--muted);font-size:13px}.card .foot{display:flex;gap:10px;align-items:center;margin-top:12px;padding:0;border:0;max-width:none;font-size:11.5px;color:var(--muted);flex-wrap:wrap}` +
    `.card .foot .mono{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}` +
    `.badge{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:650;background:var(--accent-soft);color:var(--accent);white-space:nowrap}` +
    `.badge.ok{background:rgba(31,138,91,.12);color:var(--ok)}.badge.warn{background:rgba(168,115,16,.14);color:var(--warn)}.badge.danger{background:rgba(192,57,43,.12);color:var(--danger)}.badge.muted{background:var(--surface2);color:var(--muted)}` +
    `.section{margin:34px 0 0}.section-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap}` +
    `.table-wrap{background:var(--panel);border:1px solid var(--line);border-radius:16px;overflow:auto}` +
    `.pages-table{table-layout:fixed}.pages-table th:nth-child(1),.pages-table td:nth-child(1){width:24%}` +
    `.pages-table th:nth-child(2),.pages-table td:nth-child(2){width:9%}.pages-table th:nth-child(3),.pages-table td:nth-child(3){width:12%}` +
    `.pages-table th:nth-child(4),.pages-table td:nth-child(4){width:43%}.pages-table th:nth-child(5),.pages-table td:nth-child(5){width:12%}` +
    `table{width:100%;border-collapse:collapse;font-size:13px}th{background:var(--surface);text-align:left;font-weight:650;color:var(--muted);padding:11px 14px;border-bottom:1px solid var(--line);white-space:nowrap}` +
    `td{padding:11px 14px;border-bottom:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere}tr:last-child td{border-bottom:0}` +
    `pre{background:var(--code-bg);color:var(--code-text);border-radius:14px;padding:16px 18px;overflow:auto;font:12.5px/1.7 ui-monospace,SFMono-Regular,"SF Mono",Menlo,monospace;margin:0 0 16px}` +
    `code{background:var(--surface2);border-radius:6px;padding:1px 5px;font-size:12.5px}pre code{background:none;padding:0;font-size:inherit;color:inherit}` +
    `.tok-keyword{color:#c792ea}.tok-decorator{color:#7db0ff}.tok-string{color:#8fd3a0}.tok-number{color:#e8b06f}.tok-comment{color:#7d8ba3;font-style:italic}` +
    `.notice{background:var(--surface);border:1px solid var(--line);border-left:3px solid var(--accent);border-radius:0 12px 12px 0;padding:12px 16px;color:var(--muted);font-size:12.5px;margin:16px 0}` +
    `.notice.warn{border-left-color:var(--warn)}.empty{background:var(--panel);border:1px dashed var(--line);border-radius:16px;padding:40px 20px;text-align:center;color:var(--muted)}` +
    `.crumbs{font-size:12.5px;color:var(--muted);margin-bottom:14px;display:flex;gap:7px;flex-wrap:wrap}.crumbs>*,.chips>*,.catalog-controls>*{min-width:0;overflow-wrap:anywhere}.catalog-controls select{max-width:100%}` +
    `.chips{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}.chip{background:var(--panel);border:1px solid var(--line);border-radius:999px;padding:4px 11px;font-size:12px;color:var(--muted)}.chip b{color:var(--text);font-weight:600}` +
    `.kv{display:grid;grid-template-columns:112px minmax(0,1fr);gap:2px 14px;background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:14px 16px;margin:0 0 18px;font-size:13px}` +
    `.kv dt{color:var(--muted)}.kv dd{margin:0;overflow-wrap:anywhere}` +
    `.detail h2{margin:30px 0 12px;padding-left:11px;border-left:3px solid var(--accent);line-height:1.35}` +
    `.graph{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:14px;overflow:auto}.graph svg{display:block;min-width:100%;color:var(--muted)}` +
    `.gnode{fill:var(--surface);stroke:var(--line);stroke-width:1.2}.glabel{fill:var(--text);font-size:12.5px;font-weight:600}.gsub{fill:var(--muted);font-size:10.5px}` +
    `.gedge{stroke:var(--muted);stroke-width:1.4;fill:none;opacity:.62}.gback{stroke:var(--warn);stroke-dasharray:5 4}` +
    `.bars{display:grid;gap:11px}.bar-row{display:grid;grid-template-columns:120px minmax(0,1fr) 46px;gap:12px;align-items:center;font-size:12.5px}` +
    `.bar-track{display:block;height:9px;background:var(--surface2);border-radius:999px;overflow:hidden}.bar-fill{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,var(--accent),var(--accent2))}` +
    `.issues{display:grid;gap:9px}.issue{display:flex;gap:10px;align-items:flex-start;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:11px 13px;font-size:12.5px;color:var(--text);text-decoration:none}` +
    `.issue code{color:var(--danger);background:rgba(192,57,43,.08);overflow-wrap:anywhere;min-width:0}` +
    `.foot{max-width:1200px;margin:auto;padding:22px 24px 34px;border-top:1px solid var(--line);color:var(--muted);font-size:11.5px;display:flex;justify-content:space-between;gap:14px;flex-wrap:wrap}` +
    `@media(prefers-color-scheme:dark){:root{--bg:#13161c;--panel:#1a1e26;--surface:#222834;--surface2:#2a3140;--text:#e7ebf3;--muted:#9aa6ba;--line:#2c3341;--accent:#83b0ff;--accent2:#5f8fe8;--accent-soft:#1c2a44;--ok:#6fc79a;--warn:#dfb36d;--danger:#f08b84;--code-bg:#0b0f16;--code-text:#dce6f7}.top{background:rgba(19,22,28,.9)}}` +
    `@media(max-width:760px){.top-inner{padding:9px 16px;gap:8px}nav.main{margin-left:0;width:100%}.drop{position:static;display:none;max-height:none;box-shadow:none;border:0;padding:2px 0 6px 10px;background:none}.menu:hover .drop,.menu:focus-within .drop{display:block}.wrap{padding:20px 16px 48px}h1{font-size:25px}.kv{grid-template-columns:1fr}` +
    `.pages-table,.pages-table tr,.pages-table td{display:block;width:auto!important}.pages-table tr:first-child{display:none}` +
    `.pages-table tr{padding:12px 14px;border-bottom:1px solid var(--line)}.pages-table tr:last-child{border-bottom:0}` +
    `.pages-table td{border:0;padding:3px 0}.pages-table td[data-label]::before{content:attr(data-label) ' · ';color:var(--muted);font-size:12px}` +
    `.pages-table td:first-child{margin-bottom:4px}.detail th,.detail td{padding:8px 6px;white-space:normal}}`;

  const head = (title: string, interactive: boolean) => `<!doctype html><html lang="${docsLocale(data.locale)}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'${interactive ? `; script-src 'sha256-${browserHash}'` : ''}">` +
    `<title>${esc(title)}</title><style>${style}</style></head>`;
  const nav = (prefix: string, active: string) => {
    const menu = (key: string, label: string, href: string, items: { name: string; href: string }[]) =>
      `<div class="menu"><a class="${active === key ? 'active' : ''}" href="${prefix}${href}">${esc(label)}</a>` +
      (items.length ? `<div class="drop">` +
        items.slice(0, 10).map(item => `<a href="${prefix}${item.href}">${esc(item.name)}</a>`).join('') +
        `<a class="all" href="${prefix}${href}">${esc(labels.all)} · ${items.length}</a></div>` : '') + `</div>`;
    return `<header class="top"><div class="top-inner"><a class="brand" href="${prefix}index.html">QualLens<small>${esc(labels.title)}</small></a>` +
      `<nav class="main" aria-label="${esc(labels.navigation)}">` +
      `<a class="${active === 'overview' ? 'active' : ''}" href="${prefix}index.html">${esc(labels.overview)}</a>` +
      menu('components', labels.components, 'components.html', components.map(symbol => ({ name: symbol.name, href: pageOf(symbol) }))) +
      menu('methods', labels.methods, 'methods.html', methods.map(symbol => ({ name: symbol.name, href: pageOf(symbol) }))) +
      menu('pages', labels.pages, 'pages.html', pagesData.map(page => ({ name: page.route, href: `pages.html#page-${page.id}` }))) +
      menu('cards', labels.serviceCards, 'cards.html', cards.map(card => ({ name: card.name, href: `cards.html#card-${card.id}` }))) +
      `<a class="${active === 'dependencies' ? 'active' : ''}" href="${prefix}dependencies.html">${esc(labels.dependencies)}</a>` +
      `</nav></div></header>`;
  };
  const shell = (title: string, prefix: string, active: string, body: string, interactive = false) => head(title, interactive) +
    `<body>${nav(prefix, active)}<main class="wrap">${body}</main>` +
    `<footer class="foot"><span>${esc(labels.generatedFrom)} <code>${esc(run.inputHash.slice(0, 16))}</code></span>` +
    `<span>${esc(labels.sourceNote)}</span></footer>${interactive ? `<script>${docsSiteBrowser}</script>` : ''}</body></html>`;
  const stat = (value: string | number, label: string) => `<div class="stat"><b>${esc(String(value))}</b><span>${esc(label)}</span></div>`;
  const hero = (eyebrow: string, title: string, text: string) =>
    `<div class="hero"><div><span class="eyebrow">${esc(eyebrow)}</span><h1>${esc(title)}</h1><p class="lead">${esc(text)}</p></div></div>`;

  const symbolCard = (symbol: PublicSymbol, searchable = false) => {
    const sample = sampleOf(symbol.id);
    const fields = [
      { label: labels.name, value: symbol.name }, ...aliasesOf(symbol).map(value => ({ label: labels.alias, value })),
      ...symbol.parameters.map(parameter => ({ label: labels.roles[parameter.role], value: parameter.name })),
      { label: labels.source, value: symbol.file }, { label: labels.contract, value: symbol.description.slice(0, 256) }
    ];
    const record = searchable ? ` data-docs-record="${esc(JSON.stringify({ module: moduleOf(symbol), status: displayStatus(symbol.id), fields }))}"` : '';
    return `<a class="card" id="sym-${esc(symbol.id)}" href="${pageOf(symbol)}"${record}><div class="title"><span class="name">${esc(symbol.name)}</span>` +
      `${badge(statusLabel(displayStatus(symbol.id)), toneOf(displayStatus(symbol.id)))}</div>` +
      `<p>${esc(symbol.description || labels.descriptionFallback)}</p>` +
      `<div class="foot"><span class="mono">${esc(symbol.file)}</span></div>${searchable ? '<p data-docs-match hidden></p>' : ''}</a>`;
  };
  const listBody = (eyebrow: string, title: string, intro: string, items: PublicSymbol[], empty: string) => {
    if (!items.length) return hero(eyebrow, title, intro) + `<div class="empty">${esc(empty)}</div>`;
    const options = (items: [string, string][]) =>
      items.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join('');
    const modules = [...new Set(items.map(moduleOf).filter(Boolean))].sort();
    return hero(eyebrow, title, intro) + `<section data-docs-catalog><div class="catalog-controls" data-docs-controls hidden>` +
      `<label>${esc(labels.search)}<input type="search" data-docs-query maxlength="160"></label>` +
      `<label>${esc(labels.pageModule)}<select data-docs-module>${options([['', labels.allModules], ...modules.map(name => [name, name] as [string, string])])}</select></label>` +
      `<label>${esc(labels.exampleStatus)}<select data-docs-status>${options([['', labels.allStatuses], ...Object.entries(debtLabels(data.locale).statuses)])}</select></label>` +
      `<button type="button" data-docs-clear>${esc(labels.clearFilters)}</button></div>` +
      `<p class="meta" role="status"><span data-docs-count>${items.length}</span> ${esc(labels.items)}</p>` +
      `<div class="grid">${items.map(item => symbolCard(item, true)).join('')}</div>` +
      `<p class="empty" data-docs-empty hidden>${esc(labels.noMatches)}</p></section>`;
  };

  const indexBody = hero(labels.sourceContract, labels.title, labels.overviewIntro) +
    `<div class="stats">${stat(components.length, labels.components)}${stat(methods.length, labels.methods)}` +
    `${stat(pagesData.length, labels.totalPages)}${stat(cards.length, labels.cardsCount)}${stat(dependency.packages.length, labels.packagesCount)}</div>` +
    `<div class="grid">` +
    `<a class="card" href="components.html"><div class="title"><span class="name">${esc(labels.components)}</span>${badge(String(components.length))}</div><p>${esc(labels.sourceContract)}</p></a>` +
    `<a class="card" href="methods.html"><div class="title"><span class="name">${esc(labels.methods)}</span>${badge(String(methods.length))}</div><p>${esc(labels.utilities)}</p></a>` +
    `<a class="card" href="pages.html"><div class="title"><span class="name">${esc(labels.pages)}</span>${badge(String(pagesData.length))}</div><p>${esc(labels.pageRoute)} · ${esc(labels.pageComponents)}</p></a>` +
    `<a class="card" href="cards.html"><div class="title"><span class="name">${esc(labels.serviceCards)}</span>${badge(String(cards.length))}</div><p>${esc(labels.cardScope)}</p></a>` +
    `<a class="card" href="dependencies.html"><div class="title"><span class="name">${esc(labels.dependencies)}</span>${badge(String(dependency.packages.length))}</div><p>${esc(labels.moduleGraph)} · ${esc(labels.packageDistribution)}</p></a>` +
    `</div>` +
    `<div class="section"><div class="section-head"><h2>${esc(labels.summary)}</h2></div><div class="table-wrap"><table>` +
    `<tr><th>${esc(labels.exampleStatus)}</th><th>${esc(labels.count)}</th></tr>` +
    (['passed', 'failed', 'unverified', 'unsupported'] as const).map(status =>
      `<tr><td>${esc(labels.exampleStatuses[status])}</td><td>${exampleCounts(data)[status]}</td></tr>`).join('') +
    `</table></div><p class="meta" style="margin-top:12px">${esc(labels.publicCoverage)}: ${coverage.publicComponentsWithExample}/${coverage.publicComponents}</p>` +
    `<p class="meta">${esc(compilationLine(run, labels))}</p><p class="meta">${esc(labels.previewNote)}</p></div>` +
    `<div class="notice">${esc(labels.notice)}</div>` + debtHtml(data, id => `pages/${id}.html`) +
    `<div class="section"><div class="section-head"><h2>${esc(labels.integrity)}</h2></div><div class="table-wrap"><table><tr><th>${esc(labels.status)}</th><th>${esc(labels.source)}</th></tr>` +
    ([...run.missing, ...run.errors].length ? [...run.missing, ...run.errors].map(item =>
      `<tr><td>${badge(labels.integrity, 'warn')}</td><td>${esc(item)}</td></tr>`).join('') :
      `<tr><td>${badge(labels.healthy, 'ok')}</td><td>${esc(labels.integrityFallback)}</td></tr>`) +
    `</table></div></div>`;

  const pageRows = pagesData.map(page => `<tr id="page-${page.id}"><td><b>${esc(page.route)}</b><div class="meta mono">${esc(page.file)}</div></td>` +
    `<td data-label="${esc(labels.pageModule)}">${esc(page.module)}</td>` +
    `<td data-label="${esc(labels.pageEntry)}">${page.entry ? `<code>${esc(page.entry)}</code>` : badge(labels.pageMissing, 'warn')}</td>` +
    `<td data-label="${esc(labels.pageComponents)}">${page.components.length ? page.components.map(id => `<a href="pages/${esc(id.replace(/[^A-Za-z0-9._-]/g, '_'))}.html">${esc(nameOf.get(id) ?? id)}</a>`).join(' ') : '<span class="muted">—</span>'}</td>` +
    `<td data-label="${esc(labels.status)}">${page.missing.length ? page.missing.map(issue => `<div>${badge(labels.pageMissing, 'warn')} ${esc(issue)}</div>`).join('') : badge(labels.healthy, 'ok')}</td></tr>`).join('');
  const pagesBody = hero(labels.pages, labels.pages, `${pagesData.length} ${labels.items} · ${labels.pageRoute} / ${labels.pageEntry} / ${labels.pageComponents}`) +
    `<div class="stats">${stat(pagesData.length, labels.totalPages)}${stat(pagesData.filter(page => page.entry).length, labels.pageEntry)}` +
    `${stat(pagesData.filter(page => page.missing.length).length, labels.issuesCount)}</div>` +
    (pagesData.length ? `<div class="table-wrap"><table class="pages-table"><tr><th>${esc(labels.pageRoute)}</th><th>${esc(labels.pageModule)}</th>` +
      `<th>${esc(labels.pageEntry)}</th><th>${esc(labels.pageComponents)}</th><th>${esc(labels.status)}</th></tr>${pageRows}</table></div>` :
      `<div class="empty">${esc(labels.noPages)}</div>`);

  const cardItems = cards.map(card => `<div class="card" id="card-${card.id}"><div class="title"><span class="name">${esc(card.name)}</span>` +
    `${badge(card.module, 'muted')}</div><p>${esc(card.description || labels.descriptionFallback)}</p>` +
    `<div class="chips">${card.supportDimensions.map(dimension => `<span class="chip">${esc(dimension)}</span>`).join('')}</div>` +
    `<dl class="kv"><dt>${esc(labels.pageModule)}</dt><dd>${esc(card.module)}</dd>` +
    `<dt>${esc(labels.cardAbility)}</dt><dd>${esc(card.ability || '—')}</dd>` +
    `<dt>${esc(labels.cardSrc)}</dt><dd class="mono">${esc(card.src || '—')}</dd>` +
    `<dt>${esc(labels.cardDefault)}</dt><dd>${esc(card.defaultDimension || '—')}</dd>` +
    `<dt>${esc(labels.cardUi)}</dt><dd>${esc(card.uiSyntax || '—')}</dd>` +
    `<dt>${esc(labels.cardConfig)}</dt><dd class="mono">${esc(card.configFile || '—')}</dd></dl>` +
    `<div class="foot">${badge(card.exists ? labels.healthy : labels.pageMissing, card.exists ? 'ok' : 'warn')}` +
    `${card.updateEnabled === undefined ? '' : badge(card.updateEnabled ? labels.cardUpdateOn : labels.cardUpdateOff, 'muted')}` +
    `${card.updateDuration === undefined ? '' : badge(`${labels.cardUpdateEvery} ${card.updateDuration}h`, 'muted')}</div>` +
    (card.issues.length ? `<div class="issues" style="margin-top:12px">${card.issues.map(issue =>
      `<div class="issue"><code>${esc(issue.split(':')[0])}</code><span>${esc(issue.slice(issue.indexOf(':') + 1).trim())}</span></div>`).join('')}</div>` : '') + `</div>`).join('');
  const cardsBody = hero(labels.serviceCards, labels.serviceCards, labels.cardScope) +
    `<div class="stats">${stat(cards.length, labels.cardsCount)}${stat(cards.reduce((sum, card) => sum + card.supportDimensions.length, 0), labels.cardDimensions)}` +
    `${stat(cards.reduce((sum, card) => sum + card.issues.length, 0), labels.issuesCount)}</div>` +
    (cards.length ? `<div class="grid">${cardItems}</div>` : `<div class="empty">${esc(labels.noCards)}</div>`) +
    `<div class="notice warn">${esc(labels.cardScope)}</div>`;

  const dependencyGraph = () => {
    const ids = [...new Set([...dependency.modules.map(module => module.name), ...dependency.edges.flatMap(edge => [edge.from, edge.to])])];
    if (!ids.length) return `<div class="empty">${esc(labels.noDependencies)}</div>`;
    const byName = new Map(dependency.modules.map(module => [module.name, module]));
    const label = (id: string) => id === '.' ? labels.rootNode : byName.get(id)?.name ?? id;
    const sub = (id: string) => byName.get(id)?.type ?? '';
    const outgoing = new Map<string, string[]>(ids.map(id => [id, []]));
    for (const edge of dependency.edges) outgoing.get(edge.from)?.push(edge.to);
    const depth = new Map<string, number>(), visiting = new Set<string>();
    const walk = (id: string): number => {
      const cached = depth.get(id);
      if (cached !== undefined) return cached;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      let value = 0;
      for (const next of outgoing.get(id) ?? []) value = Math.max(value, walk(next) + 1);
      visiting.delete(id); depth.set(id, value); return value;
    };
    for (const id of ids) walk(id);
    const maxDepth = Math.max(0, ...ids.map(id => depth.get(id) ?? 0));
    const columns = new Map<number, string[]>();
    for (const id of ids) {
      const column = maxDepth - (depth.get(id) ?? 0);
      columns.set(column, [...(columns.get(column) ?? []), id]);
    }
    const nodeWidth = 176, nodeHeight = 46, columnGap = 96, rowGap = 28, pad = 26;
    const rows = Math.max(1, ...[...columns.values()].map(list => list.length));
    const width = pad * 2 + columns.size * nodeWidth + Math.max(0, columns.size - 1) * columnGap;
    const height = pad * 2 + rows * nodeHeight + Math.max(0, rows - 1) * rowGap;
    const position = new Map<string, { x: number; y: number }>();
    for (const [column, list] of [...columns].sort((left, right) => left[0] - right[0])) {
      const offset = (rows - list.length) * (nodeHeight + rowGap) / 2;
      list.forEach((id, index) => position.set(id, { x: pad + column * (nodeWidth + columnGap),
        y: pad + offset + index * (nodeHeight + rowGap) }));
    }
    const paths = dependency.edges.map(edge => {
      const from = position.get(edge.from), to = position.get(edge.to);
      if (!from || !to || edge.from === edge.to) return '';
      const back = to.x <= from.x;
      const x1 = from.x + nodeWidth, x2 = to.x + (back ? nodeWidth : 0);
      const y1 = from.y + nodeHeight / 2, y2 = to.y + nodeHeight / 2, mid = (x1 + x2) / 2;
      return `<path class="gedge${back ? ' gback' : ''}" d="M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}" marker-end="url(#arrow)"/>`;
    }).join('');
    const nodes = ids.map(id => {
      const point = position.get(id)!;
      return `<g><title>${esc(label(id))}${sub(id) ? ' · ' + esc(sub(id)) : ''}</title>` +
        `<rect class="gnode" x="${point.x}" y="${point.y}" width="${nodeWidth}" height="${nodeHeight}" rx="11"/>` +
        `<text class="glabel" x="${point.x + 13}" y="${point.y + (sub(id) ? 21 : 28)}">${esc(label(id))}</text>` +
        (sub(id) ? `<text class="gsub" x="${point.x + 13}" y="${point.y + 36}">${esc(sub(id))}</text>` : '') + `</g>`;
    }).join('');
    return `<div class="graph"><svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(labels.moduleGraph)}">` +
      `<defs><marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">` +
      `<path d="M0,0 L8,4 L0,8 z" fill="currentColor" opacity=".6"/></marker></defs>${paths}${nodes}</svg></div>`;
  };
  const sources = [...new Set(dependency.packages.map(pkg => pkg.source))].sort();
  const bars = sources.length ? `<div class="bars">${sources.map(source => {
    const count = dependency.packages.filter(pkg => pkg.source === source).length;
    const percent = Math.round(count / Math.max(1, dependency.packages.length) * 100);
    return `<div class="bar-row"><span class="mono">${esc(source)}</span>` +
      `<span class="bar-track"><span class="bar-fill" style="width:${percent}%"></span></span><span>${count}</span></div>`;
  }).join('')}</div>` : `<p class="muted">${esc(labels.noDependencies)}</p>`;
  const packageRows = dependency.packages.map(pkg => `<tr><td class="mono">${esc(pkg.name)}</td><td>${esc(pkg.version)}</td>` +
    `<td>${badge(pkg.source, 'muted')}</td>` +
    `<td>${pkg.source === 'ohpm' ? (pkg.integrity ? badge('integrity', 'ok') : badge('missing', 'warn')) : '<span class="muted">—</span>'}</td>` +
    `<td class="mono">${esc(pkg.owner)}</td></tr>`).join('');
  const dependencyBody = hero(labels.dependencies, labels.dependencies, labels.dependencyScope) +
    `<div class="stats">${stat(dependency.modules.length, labels.modulesCount)}${stat(dependency.edges.length, labels.localEdges)}` +
    `${stat(dependency.packages.length, labels.packagesCount)}${stat(dependency.issues.length, labels.issuesCount)}</div>` +
    `<div class="section"><div class="section-head"><h2>${esc(labels.moduleGraph)}</h2>` +
    `<span class="meta">${idsCount(dependency)} ${esc(labels.graphNodes)} · ${dependency.edges.length} ${esc(labels.graphEdges)}</span></div>${dependencyGraph()}</div>` +
    `<div class="section"><div class="section-head"><h2>${esc(labels.packageDistribution)}</h2></div>${bars}</div>` +
    `<div class="section"><div class="section-head"><h2>${esc(labels.packageList)}</h2></div><div class="table-wrap"><table>` +
    `<tr><th>${esc(labels.name)}</th><th>${esc(labels.versionTag)}</th><th>${esc(labels.source)}</th><th>${esc(labels.status)}</th><th>${esc(labels.lockOwner)}</th></tr>` +
    (packageRows || `<tr><td colspan="5" class="muted">${esc(labels.noDependencies)}</td></tr>`) + `</table></div></div>` +
    `<div class="section"><div class="section-head"><h2>${esc(labels.dependencyIssues)}</h2></div>` +
    (dependency.issues.length ? `<div class="issues">${dependency.issues.map(issue =>
      `<div class="issue"><code>${esc(issue.code)}</code><span>${esc(issue.message)}</span></div>`).join('')}</div>` :
      `<div class="notice">${esc(labels.noIssues)}</div>`) + `</div>` +
    `<div class="notice warn">${esc(labels.dependencyScope)}</div>`;

  const detail = (symbol: PublicSymbol) => {
    const sample = sampleOf(symbol.id);
    const component = symbol.kind === 'component';
    const used = pagesData.filter(page => page.components.includes(symbol.id));
    const params = symbol.parameters.length ? `<div class="table-wrap"><table><tr><th>${esc(labels.name)}</th><th>${esc(labels.type)}</th>` +
      `<th>${esc(labels.role)}</th><th>${esc(labels.defaultOptional)}</th></tr>` +
      symbol.parameters.map(parameter => `<tr><td><b>${esc(parameter.name)}</b></td><td class="mono">${esc(parameter.type)}</td>` +
        `<td>${esc(labels.roles[parameter.role])}</td><td>${esc(parameter.defaultValue ?? (parameter.optional ? labels.optional : labels.required))}</td></tr>`).join('') +
      `</table></div>` : `<p class="muted">${symbol.parameters.length} ${esc(labels.items)}</p>`;
    return `<div class="crumbs"><a href="../index.html">${esc(labels.overview)}</a><span>/</span>` +
      `<a data-docs-back href="../${component ? 'components' : 'methods'}.html">${esc(component ? labels.components : labels.methods)}</a><span>/</span><span>${esc(symbol.name)}</span></div>` +
      `<div class="hero"><div><span class="eyebrow">${esc(component ? labels.components : labels.methods)}</span>` +
      `<h1>${esc(symbol.name)}</h1><p class="lead">${esc(symbol.description || labels.descriptionFallback)}</p></div></div>` +
      `<div class="chips"><span class="chip">${esc(labels.source)}: <b class="mono">${esc(symbol.file)}</b></span>` +
      `<span class="chip">${esc(labels.exampleStatus)}: <b>${esc(statusLabel(displayStatus(symbol.id)))}</b></span>` +
      (symbol.version ? `<span class="chip">${esc(labels.versionTag)}: <b>${esc(symbol.version)}</b></span>` : '') + `</div>` +
      `<div class="detail"><h2>${esc(labels.contract)}</h2><pre><code class="language-arkts">${highlightArkTs(symbol.signature)}</code></pre>` +
      `<h2>${esc(labels.parameters)}</h2>${params}` +
      `<p class="meta">${esc(labels.returns)}: <code>${esc(symbol.returnType)}</code></p>` +
      `<h2>${esc(labels.usageExample)}</h2><p>${badge(statusLabel(displayStatus(symbol.id)), toneOf(displayStatus(symbol.id)))}` +
      `${sample?.reason ? ` <span class="muted">${esc(sample.reason)}</span>` : ''}</p>` +
      (sample?.text?.trim() ? `<p class="meta">${esc(labels.exampleFile)}: ${esc(sample.file)}</p>` +
        `<div class="copy-example"><button type="button" data-docs-copy="sample-code" data-copied="${esc(labels.copied)}" data-manual="${esc(labels.copyManual)}" hidden>${esc(labels.copy)}</button><output aria-live="polite"></output></div>` +
        `<pre><code id="sample-code" class="language-arkts">${highlightArkTs(sample.text)}</code></pre>` : `<p class="muted">${esc(labels.exampleFallback)}</p>`) +
      `<h2>${esc(labels.usedBy)}</h2>` +
      (used.length ? `<div class="issues">${used.map(page => `<a class="issue" href="../pages.html#page-${page.id}">` +
        `<code>${esc(page.route)}</code><span>${esc(page.module)}</span></a>`).join('')}</div>` : `<p class="muted">—</p>`) +
      (symbol.unsupported ? `<h2>${esc(labels.integrity)}</h2><div class="notice warn">${esc(symbol.unsupported)}</div>` : '') +
      `<p class="meta">${esc(labels.previewNote)}</p></div>` +
      `<p style="margin-top:26px"><a data-docs-back href="../${component ? 'components' : 'methods'}.html">← ${esc(labels.backToList)}</a></p>`;
  };

  const site: Record<string, string> = {
    'index.html': shell(labels.title, '', 'overview', indexBody),
    'components.html': shell(`${labels.components} · ${labels.title}`, '', 'components',
      listBody(labels.sourceContract, labels.components, labels.notice, components, labels.emptyTitle), true),
    'methods.html': shell(`${labels.methods} · ${labels.title}`, '', 'methods',
      listBody(labels.sourceContract, labels.methods, labels.notice, methods, labels.emptyTitle), true),
    'pages.html': shell(`${labels.pages} · ${labels.title}`, '', 'pages', pagesBody),
    'cards.html': shell(`${labels.serviceCards} · ${labels.title}`, '', 'cards', cardsBody),
    'dependencies.html': shell(`${labels.dependencies} · ${labels.title}`, '', 'dependencies', dependencyBody)
  };
  for (const symbol of symbols) site[pageOf(symbol)] = shell(`${symbol.name} · ${labels.title}`, '../',
    symbol.kind === 'component' ? 'components' : 'methods', detail(symbol), true);
  const search = symbols.map(symbol => ({ name: symbol.name, kind: symbol.kind, file: symbol.file, description: symbol.description,
    aliases: aliasesOf(symbol), module: moduleOf(symbol), parameters: symbol.parameters.map(({ name, role }) => ({ name, role })),
    version: symbol.version ?? null, page: pageOf(symbol), example: sampleOf(symbol.id)?.status ?? 'unsupported' }));
  site['search-index.json'] = JSON.stringify(search, null, 2) + '\n';
  return site;
}
/** 依赖图节点数包含工程根虚拟节点，用于概览计数。 */
function idsCount(dependency: DocsDependency): number {
  return new Set([...dependency.modules.map(module => module.name), ...dependency.edges.flatMap(edge => [edge.from, edge.to])]).size;
}
