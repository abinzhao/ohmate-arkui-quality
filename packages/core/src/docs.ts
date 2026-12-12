import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import JSON5 from 'json5';
import { CORE_VERSION, SCHEMA_VERSION, contentHash, stableHash, type QualityRun, type TextSnapshot } from '@quallens/contracts';
import { discoverParser, type ArkParser, type AstNode } from './parser.js';
import { escapeHtml } from './reports.js';
import { highlightArkTs } from './syntax.js';
import { withinRoot } from './context.js';
import { docsSiteBrowser } from './docs-site-browser.js';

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
  pages?: DocsPage[]; cards?: DocsCard[]; dependencies?: DocsDependency }
/** 机器可消费清单的版本；字段只增不改语义，破坏性变化必须提升主版本。 */
export const DOCS_MANIFEST_SCHEMA = 'quallens.component-docs/1.0';
interface ExampleCompilation {
  product?: string; buildMode?: string; contextHash?: string; exitCode?: number | null;
  targetApi?: number | null; targets?: string[];
  sdk?: { status: 'unverified' } | { status: 'observed'; version: string; compileApi: number; compatibleApi: number;
    releaseType: string; loaderVersion: string; loaderReleaseType: string };
  examples?: { symbolId: string; inputHash: string; status: ArkExample['status'] }[];
  firstErrors?: { symbolId: string; file: string; line: number; column: number }[];
}
export interface DocsInput { projectRoot: string; files: TextSnapshot[]; roots?: string[]; targetApi?: number | null; parserPath?: string;
  configurationHash?: string; configurationFiles?: Record<string, string>; locale?: 'zh-CN' | 'en' }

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

interface DocsBuildProfile { modules?: { name?: unknown; srcPath?: unknown }[] }
interface DocsModuleDeclaration {
  type?: unknown; pages?: unknown;
  extensionAbilities?: { name?: unknown; type?: unknown; srcEntry?: unknown;
    metadata?: { name?: unknown; resource?: unknown }[] }[];
}
interface DocsProjectMeta {
  modules: DocsModule[]; pages: DocsPage[]; cards: DocsCard[];
  dependencies: DocsDependency; fingerprint: [string, string][]; missing: string[];
}

function stringOf(value: unknown): string { return typeof value === 'string' ? value.trim() : ''; }
function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function parseJson5(text: string | undefined): Record<string, unknown> | undefined {
  if (text === undefined) return undefined;
  try { return objectOf(JSON5.parse(text)); } catch { return undefined; }
}
function projectPath(value: string): string {
  return path.posix.normalize(value.replace(/\\/g, '/')).replace(/^\.\//, '').replace(/\/$/, '') || '.';
}
function importSpecifiers(text: string): string[] {
  const values: string[] = [];
  for (const match of text.matchAll(/(?:from\s*|import\s*)['"]([^'"]+)['"]/g)) values.push(match[1]);
  return [...new Set(values)];
}
function resolveImport(from: string, spec: string, known: Set<string>): string | undefined {
  if (!spec.startsWith('.')) return undefined;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  for (const candidate of [base, `${base}.ets`, `${base}.ts`, `${base}/Index.ets`, `${base}/index.ets`])
    if (known.has(candidate)) return candidate;
  return undefined;
}
/**
 * 页面、服务卡片与依赖只读取声明文件；符号使用关系来自已读取的源码 import。
 * 读取失败或字段缺失保留为 missing/issue，不根据目录结构猜测路由或卡片能力。
 */
async function readDocsProject(root: string, overrides: Record<string, string>, files: TextSnapshot[]): Promise<DocsProjectMeta> {
  const fingerprint: [string, string][] = [];
  const missing: string[] = [];
  const known = new Set(files.map(file => file.file));
  const texts = new Map(files.map(file => [file.file, file.text]));
  const importsByFile = new Map<string, string[]>();
  for (const [file, text] of texts) {
    if (!/\.(ets|ts)$/.test(file)) continue;
    importsByFile.set(file, importSpecifiers(text).map(spec => resolveImport(file, spec, known))
      .filter((value): value is string => value !== undefined));
  }
  /** 页面到组件的使用关系沿真实 import 展开，最多 4 层；跳过其它 @Entry 页面，不把子页面的组件算作当前页面使用。 */
  const reachableImports = (file: string): string[] => {
    const seen = new Set<string>();
    const visitable = (next: string) => next !== file && !seen.has(next) && !/@Entry\b/.test(texts.get(next) ?? '');
    const queue = (importsByFile.get(file) ?? []).filter(visitable).map(next => ({ file: next, depth: 1 }));
    while (queue.length) {
      const current = queue.shift()!;
      if (!visitable(current.file)) continue;
      seen.add(current.file);
      if (current.depth >= 4) continue;
      for (const next of importsByFile.get(current.file) ?? [])
        if (visitable(next)) queue.push({ file: next, depth: current.depth + 1 });
    }
    return [...seen];
  };
  const read = async (relative: string): Promise<string | undefined> => {
    const override = overrides[relative];
    if (typeof override === 'string') { fingerprint.push([relative, contentHash(override)]); return override; }
    try {
      const target = await withinRoot(root, relative);
      const stat = await fs.stat(target);
      if (!stat.isFile() || stat.size > 1024 * 1024) return undefined;
      const text = await fs.readFile(target, 'utf8');
      fingerprint.push([relative, contentHash(text)]);
      return text;
    } catch { return undefined; }
  };
  const profile = parseJson5(await read('build-profile.json5')) as DocsBuildProfile | undefined;
  const modules: DocsModule[] = [];
  const pages: DocsPage[] = [];
  const cards: DocsCard[] = [];
  const edges: { from: string; to: string }[] = [];
  const edgeKeys = new Set<string>();
  const moduleByPath = new Map<string, string>();
  for (const raw of profile?.modules ?? []) {
    const name = stringOf(raw?.name), srcPath = stringOf(raw?.srcPath);
    if (!name || !srcPath) { missing.push('build-profile.json5: 模块缺少 name/srcPath'); continue; }
    const modulePath = projectPath(srcPath);
    moduleByPath.set(modulePath, name);
    modules.push({ name, path: modulePath, type: '', pages: 0, dependencies: [] });
  }
  for (const module of modules) {
    const declarationText = await read(`${module.path}/src/main/module.json5`);
    const declaration = parseJson5(declarationText);
    const moduleDeclaration = objectOf(declaration?.module) as DocsModuleDeclaration | undefined;
    if (!moduleDeclaration) { missing.push(`${module.name}: module.json5 未读取或无法解析`); continue; }
    module.type = stringOf(moduleDeclaration.type);
    const pageProfile = /^\$profile:([A-Za-z0-9_-]+)$/.exec(stringOf(moduleDeclaration.pages))?.[1] ?? 'main_pages';
    const pageText = await read(`${module.path}/src/main/resources/base/profile/${pageProfile}.json`);
    const pageConfig = parseJson5(pageText);
    const routes = Array.isArray(pageConfig?.src) ? pageConfig.src.map(stringOf).filter(Boolean) : [];
    const seenRoutes = new Set<string>();
    const addPage = (route: string, declared: boolean) => {
      if (!route || seenRoutes.has(route) || route.includes('quallens_examples')) return;
      seenRoutes.add(route);
      const file = `${module.path}/src/main/ets/${route}.ets`;
      const exists = known.has(file);
      const text = texts.get(file) ?? '';
      const entry = /@Entry\b[\s\S]{0,400}?\bstruct\s+([A-Za-z_$][\w$]*)/.exec(text)?.[1];
      const imports = exists ? reachableImports(file) : [];
      const pageMissing: string[] = [];
      if (declared && !exists) pageMissing.push(`${file} 未在工程输入中找到`);
      if (exists && !/@Entry\b/.test(text)) pageMissing.push('未检测到 @Entry');
      pages.push({ id: stableHash([module.name, route]).slice(0, 20), module: module.name, route, file, exists,
        entry, components: [], imports, missing: pageMissing });
    };
    if (routes.length) for (const route of routes) addPage(route, true);
    else {
      const prefix = `${module.path}/src/main/ets/`;
      for (const file of [...known].sort()) {
        if (!file.startsWith(prefix) || !file.endsWith('.ets') || file.includes('/quallens_examples/')) continue;
        if (!/@Entry\b/.test(texts.get(file) ?? '')) continue;
        addPage(file.slice(prefix.length).replace(/\.ets$/, ''), false);
      }
      if (!pages.some(page => page.module === module.name) && ['entry', 'feature'].includes(module.type))
        missing.push(`${module.name}: 未找到页面声明或 @Entry`);
    }
    module.pages = pages.filter(page => page.module === module.name).length;
    // 卡片名称与描述允许引用 $string 资源；仅解析工程内 base 字符串，缺失时保留原引用。
    const strings = new Map<string, string>();
    const stringConfig = parseJson5(await read(`${module.path}/src/main/resources/base/element/string.json`));
    if (Array.isArray(stringConfig?.string)) for (const entry of stringConfig.string) {
      const value = objectOf(entry), name = stringOf(value?.name), text = stringOf(value?.value);
      if (name && text) strings.set(name, text);
    }
    const localized = (value: string) => {
      const match = /^\$string:([\w.-]+)$/.exec(value);
      return match ? strings.get(match[1]) ?? value : value;
    };
    for (const extension of moduleDeclaration.extensionAbilities ?? []) {
      if (stringOf(extension?.type) !== 'form') continue;
      const ability = stringOf(extension.name);
      const profileName = /^\$profile:([A-Za-z0-9_-]+)$/.exec(stringOf(
        extension.metadata?.find(item => stringOf(item?.name) === 'ohos.extension.form')?.resource))?.[1];
      if (!profileName) {
        cards.push({ id: stableHash([module.name, ability, 'missing']).slice(0, 20), module: module.name, ability,
          name: ability || '(未命名)', description: '', src: '', file: '', exists: false, uiSyntax: '',
          defaultDimension: '', supportDimensions: [], configFile: '', issues: ['CARD-FORM-CONFIG-MISSING: 未声明 ohos.extension.form 配置'] });
        continue;
      }
      const configFile = `${module.path}/src/main/resources/base/profile/${profileName}.json`;
      const config = parseJson5(await read(configFile));
      const forms = Array.isArray(config?.forms) ? config.forms : undefined;
      if (!forms) {
        cards.push({ id: stableHash([module.name, ability, configFile]).slice(0, 20), module: module.name, ability,
          name: ability || '(未命名)', description: '', src: '', file: '', exists: false, uiSyntax: '',
          defaultDimension: '', supportDimensions: [], configFile, issues: [`CARD-FORM-CONFIG-INVALID: ${configFile} 缺少 forms 数组`] });
        continue;
      }
      forms.forEach((value: unknown, index: number) => {
        const form = objectOf(value) ?? {};
        const name = localized(stringOf(form.name)) || `forms[${index}]`;
        const description = localized(stringOf(form.description));
        const src = stringOf(form.src);
        const file = src ? `${module.path}/src/main/${projectPath(src)}` : '';
        const dimensions = Array.isArray(form.supportDimensions)
          ? form.supportDimensions.map(stringOf).filter(Boolean) : [];
        const issues: string[] = [];
        for (const key of ['name', 'description', 'src', 'uiSyntax', 'defaultDimension'] as const)
          if (!stringOf(form[key])) issues.push(`CARD-FORM-CONFIG-FIELD: 缺少有效 ${key}`);
        if (!dimensions.length) issues.push('CARD-FORM-CONFIG-FIELD: supportDimensions 为空');
        if (src && !/\.ets$/.test(src)) issues.push('CARD-FORM-SOURCE: src 不是 ETS 页面');
        if (stringOf(form.defaultDimension) && dimensions.length && !dimensions.includes(stringOf(form.defaultDimension)))
          issues.push('CARD-FORM-DIMENSION: defaultDimension 不在 supportDimensions 中');
        const exists = file !== '' && known.has(file);
        if (src && !exists) issues.push('CARD-FORM-SOURCE: 卡片源文件未在工程输入中找到');
        cards.push({ id: stableHash([module.name, ability, configFile, name, index]).slice(0, 20), module: module.name, ability,
          name, description, src, file, exists, uiSyntax: stringOf(form.uiSyntax), defaultDimension: stringOf(form.defaultDimension),
          supportDimensions: dimensions, colorMode: stringOf(form.colorMode) || undefined,
          updateEnabled: typeof form.updateEnabled === 'boolean' ? form.updateEnabled : undefined,
          updateDuration: typeof form.updateDuration === 'number' ? form.updateDuration : undefined,
          configFile, issues });
      });
    }
  }
  const packages: DocsPackage[] = [];
  const lockFiles = ['oh-package-lock.json5', ...modules.map(module => `${module.path}/oh-package-lock.json5`)];
  for (const lockFile of [...new Set(lockFiles)]) {
    const lock = parseJson5(await read(lockFile));
    if (!lock) continue;
    if (![2, 3].includes(Number(lock.lockfileVersion))) { missing.push(`${lockFile}: 未支持的锁文件版本`); continue; }
    for (const raw of Object.values(objectOf(lock.packages) ?? {})) {
      const pkg = objectOf(raw);
      const name = stringOf(pkg?.name), version = stringOf(pkg?.version);
      if (!name || !version) { missing.push(`${lockFile}: 锁定记录缺少名称/版本`); continue; }
      packages.push({ name, version, source: stringOf(pkg?.registryType) || 'unknown',
        integrity: stringOf(pkg?.integrity) !== '', owner: lockFile });
    }
  }
  const dependencyIssues: DocsDependency['issues'] = [];
  const manifests = ['oh-package.json5', ...modules.map(module => `${module.path}/oh-package.json5`)];
  for (const manifestFile of [...new Set(manifests)]) {
    const manifest = parseJson5(await read(manifestFile));
    if (!manifest) continue;
    const owner = projectPath(path.posix.dirname(manifestFile));
    const ownerName = owner === '.' ? '.' : moduleByPath.get(owner) ?? owner;
    for (const scope of ['dependencies', 'devDependencies', 'dynamicDependencies'])
      for (const [name, raw] of Object.entries(objectOf(manifest[scope]) ?? {})) {
        const spec = stringOf(raw);
        if (!spec) { dependencyIssues.push({ code: 'DEPENDENCY-SPEC', message: `${manifestFile}: ${name} 依赖规格无效`, file: manifestFile }); continue; }
        if (spec.startsWith('file:')) {
          const target = projectPath(path.posix.join(path.posix.dirname(manifestFile), spec.slice(5)));
          const targetName = moduleByPath.get(target);
          if (!targetName) { dependencyIssues.push({ code: 'DEPENDENCY-LOCAL', message: `${manifestFile}: ${name} 本地依赖未解析`, file: manifestFile }); continue; }
          const key = `${ownerName}->${targetName}`;
          if (!edgeKeys.has(key)) { edgeKeys.add(key); edges.push({ from: ownerName, to: targetName }); }
          continue;
        }
        if (/^(?:\*|latest|next|https?:|git[:+])/.test(spec))
          dependencyIssues.push({ code: 'DEPENDENCY-UNPINNED', message: `${manifestFile}: ${name} 使用不固定来源 ${spec}`, file: manifestFile });
        else if (!packages.some(pkg => pkg.name === name))
          dependencyIssues.push({ code: 'DEPENDENCY-LOCK', message: `${manifestFile}: ${name} 没有已读锁定版本`, file: manifestFile });
      }
  }
  for (const module of modules) module.dependencies = edges.filter(edge => edge.from === module.name).map(edge => edge.to);
  const graph = new Map<string, Set<string>>();
  for (const edge of edges) graph.set(edge.from, (graph.get(edge.from) ?? new Set()).add(edge.to));
  for (const start of graph.keys()) {
    const pending = [...(graph.get(start) ?? [])], visited = new Set<string>();
    let cycle = false;
    while (pending.length) {
      const next = pending.pop()!;
      if (next === start) { cycle = true; break; }
      if (!visited.has(next)) { visited.add(next); pending.push(...(graph.get(next) ?? [])); }
    }
    if (cycle) dependencyIssues.push({ code: 'DEPENDENCY-CYCLE', message: `${start} 参与本地模块依赖循环` });
  }
  for (const name of new Set(packages.map(pkg => pkg.name))) {
    const versions = new Set(packages.filter(pkg => pkg.name === name).map(pkg => pkg.version));
    if (versions.size > 1) dependencyIssues.push({ code: 'DEPENDENCY-DUPLICATE', message: `${name} 存在 ${versions.size} 个锁定版本` });
  }
  for (const pkg of packages) if (pkg.source === 'ohpm' && !pkg.integrity)
    dependencyIssues.push({ code: 'DEPENDENCY-INTEGRITY', message: `${pkg.name}@${pkg.version} 缺少完整性记录`, file: pkg.owner });
  return { modules, pages, cards, dependencies: { modules, edges, packages, issues: dependencyIssues }, fingerprint, missing };
}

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
      examples: exampleCounts(data), pages: data.pages?.length ?? 0, serviceCards: data.cards?.length ?? 0,
      modules: data.dependencies?.modules.length ?? 0, lockedPackages: data.dependencies?.packages.length ?? 0,
      ...publicCoverage(data) },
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
      return `## ${symbol.name}\n\n${symbol.description || labels.descriptionFallback}\n\n` +
        `${labels.source}: ${symbol.file} · ${symbol.version || labels.versionFallback}\n\n` +
        `\`\`\`arkts\n${symbol.signature}\n\`\`\`\n\n` +
        symbol.parameters.map(p => `- ${p.name}: ${p.type} · ${labels.roles[p.role]} · ${p.defaultValue ?? (p.optional ? labels.optional : labels.required)}`).join('\n') +
        `\n\n${labels.returns}: ${symbol.returnType}\n\n` +
        `${labels.example}: ${labels.exampleStatuses[sample?.status ?? 'unsupported']}${sample?.reason ? ` · ${sample.reason}` : ''}\n\n` +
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
  const toneOf = (status?: ArkExample['status']) => status === 'passed' ? 'ok' : status === 'failed' ? 'danger' :
    status === 'unsupported' ? 'muted' : 'warn';
  const badge = (text: string, tone = '') => `<span class="badge${tone ? ' ' + tone : ''}">${esc(text)}</span>`;
  const statusLabel = (status?: ArkExample['status']) => labels.exampleStatuses[status ?? 'unsupported'];
  const modulePaths = [...dependency.modules].sort((a, b) => b.path.length - a.path.length);
  const moduleOf = (symbol: PublicSymbol) => modulePaths.find(module => symbol.file.startsWith(`${module.path}/`))?.name ?? '';
  const aliasesOf = (symbol: PublicSymbol) =>
    [...new Set([symbol.exportName, symbol.memberPath?.join('.')].filter((value): value is string => Boolean(value) && value !== symbol.name))];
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
    const record = searchable ? ` data-docs-record="${esc(JSON.stringify({ module: moduleOf(symbol), status: sample?.status ?? 'unsupported', fields }))}"` : '';
    return `<a class="card" id="sym-${esc(symbol.id)}" href="${pageOf(symbol)}"${record}><div class="title"><span class="name">${esc(symbol.name)}</span>` +
      `${badge(statusLabel(sample?.status), toneOf(sample?.status))}</div>` +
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
      `<label>${esc(labels.exampleStatus)}<select data-docs-status>${options([['', labels.allStatuses], ...Object.entries(labels.exampleStatuses)])}</select></label>` +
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
    `<div class="notice">${esc(labels.notice)}</div>` +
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
      `<span class="chip">${esc(labels.exampleStatus)}: <b>${esc(statusLabel(sample?.status))}</b></span>` +
      (symbol.version ? `<span class="chip">${esc(labels.versionTag)}: <b>${esc(symbol.version)}</b></span>` : '') + `</div>` +
      `<div class="detail"><h2>${esc(labels.contract)}</h2><pre><code class="language-arkts">${highlightArkTs(symbol.signature)}</code></pre>` +
      `<h2>${esc(labels.parameters)}</h2>${params}` +
      `<p class="meta">${esc(labels.returns)}: <code>${esc(symbol.returnType)}</code></p>` +
      `<h2>${esc(labels.usageExample)}</h2><p>${badge(statusLabel(sample?.status), toneOf(sample?.status))}` +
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

/** 源码 AST 提取只覆盖配置根中的公开契约，错误和不支持项逐项保留。 */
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
    project = await readDocsProject(path.resolve(input.projectRoot), input.configurationFiles ?? {}, allFiles);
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
  try {
    const parser = discoverParser(input.parserPath), k = parser.SyntaxKind;
    typeDefinitions = discoverTypeDefinitions(allFiles, parser);
    run.environment.parserVersion = parser.sdkVersion;
    run.missing.push(...parser.configWarnings);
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
  } catch (error) { run.errors.push(error instanceof Error ? error.message : '文档提取失败'); }
  data.examples = data.symbols.map(s => example(s, inputHash, typeDefinitions));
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
  run.finishedAt = new Date().toISOString(); renderDocsOutputs(run);
  return run;
}
