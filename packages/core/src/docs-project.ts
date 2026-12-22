import fs from 'node:fs/promises';
import path from 'node:path';
import JSON5 from 'json5';
import { contentHash, stableHash, type TextSnapshot } from '@quallens/contracts';
import { withinRoot } from './context.js';
import type { DocsPage, DocsCard, DocsModule, DocsDependency, DocsPackage } from './docs.js';

interface DocsBuildProfile { modules?: { name?: unknown; srcPath?: unknown }[] }
interface DocsModuleDeclaration {
  type?: unknown; pages?: unknown;
  extensionAbilities?: { name?: unknown; type?: unknown; srcEntry?: unknown;
    metadata?: { name?: unknown; resource?: unknown }[] }[];
}
export interface DocsProjectMeta {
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
/** 按 Module 声明识别页面表；编译验真不能使用未声明的默认文件。 */
export function declaredPageProfile(text: string): string | undefined {
  return /^\$profile:([A-Za-z0-9_-]+)$/.exec(stringOf(objectOf(parseJson5(text)?.module)?.pages))?.[1];
}
export function projectPath(value: string): string {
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
export async function readDocsProject(root: string, overrides: Record<string, string>, files: TextSnapshot[],
                                      locale: 'zh-CN' | 'en' = 'zh-CN'): Promise<DocsProjectMeta> {
  const zh = locale === 'zh-CN';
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
    if (!name || !srcPath) { missing.push(zh ? 'build-profile.json5: 模块缺少 name/srcPath' : 'build-profile.json5: module is missing name/srcPath'); continue; }
    const modulePath = projectPath(srcPath);
    moduleByPath.set(modulePath, name);
    modules.push({ name, path: modulePath, type: '', pages: 0, dependencies: [] });
  }
  for (const module of modules) {
    const declarationText = await read(`${module.path}/src/main/module.json5`);
    const declaration = parseJson5(declarationText);
    const moduleDeclaration = objectOf(declaration?.module) as DocsModuleDeclaration | undefined;
    if (!moduleDeclaration) { missing.push(zh ? `${module.name}: module.json5 未读取或无法解析` : `${module.name}: module.json5 could not be read or parsed`); continue; }
    module.type = stringOf(moduleDeclaration.type);
    const pageProfile = declaredPageProfile(declarationText ?? '') ?? 'main_pages';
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
      if (declared && !exists) pageMissing.push(zh ? `${file} 未在工程输入中找到` : `${file} was not found in the project inputs`);
      if (exists && !/@Entry\b/.test(text)) pageMissing.push(zh ? '未检测到 @Entry' : 'No @Entry detected');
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
        missing.push(zh ? `${module.name}: 未找到页面声明或 @Entry` : `${module.name}: no page declarations or @Entry found`);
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
    if (![2, 3].includes(Number(lock.lockfileVersion))) { missing.push(zh ? `${lockFile}: 未支持的锁文件版本` : `${lockFile}: unsupported lockfile version`); continue; }
    for (const raw of Object.values(objectOf(lock.packages) ?? {})) {
      const pkg = objectOf(raw);
      const name = stringOf(pkg?.name), version = stringOf(pkg?.version);
      if (!name || !version) { missing.push(zh ? `${lockFile}: 锁定记录缺少名称/版本` : `${lockFile}: lock entry is missing name/version`); continue; }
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
        if (!spec) { dependencyIssues.push({ code: 'DEPENDENCY-SPEC', message: zh ? `${manifestFile}: ${name} 依赖规格无效` : `${manifestFile}: invalid dependency spec for ${name}`, file: manifestFile }); continue; }
        if (spec.startsWith('file:')) {
          const target = projectPath(path.posix.join(path.posix.dirname(manifestFile), spec.slice(5)));
          const targetName = moduleByPath.get(target);
          if (!targetName) { dependencyIssues.push({ code: 'DEPENDENCY-LOCAL', message: zh ? `${manifestFile}: ${name} 本地依赖未解析` : `${manifestFile}: unresolved local dependency ${name}`, file: manifestFile }); continue; }
          const key = `${ownerName}->${targetName}`;
          if (!edgeKeys.has(key)) { edgeKeys.add(key); edges.push({ from: ownerName, to: targetName }); }
          continue;
        }
        if (/^(?:\*|latest|next|https?:|git[:+])/.test(spec))
          dependencyIssues.push({ code: 'DEPENDENCY-UNPINNED', message: zh ? `${manifestFile}: ${name} 使用不固定来源 ${spec}` : `${manifestFile}: ${name} uses an unpinned source ${spec}`, file: manifestFile });
        else if (!packages.some(pkg => pkg.name === name))
          dependencyIssues.push({ code: 'DEPENDENCY-LOCK', message: zh ? `${manifestFile}: ${name} 没有已读锁定版本` : `${manifestFile}: no loaded locked version for ${name}`, file: manifestFile });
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
    if (cycle) dependencyIssues.push({ code: 'DEPENDENCY-CYCLE', message: zh ? `${start} 参与本地模块依赖循环` : `${start} participates in a local module dependency cycle` });
  }
  for (const name of new Set(packages.map(pkg => pkg.name))) {
    const versions = new Set(packages.filter(pkg => pkg.name === name).map(pkg => pkg.version));
    if (versions.size > 1) dependencyIssues.push({ code: 'DEPENDENCY-DUPLICATE', message: zh ? `${name} 存在 ${versions.size} 个锁定版本` : `${name} has ${versions.size} locked versions` });
  }
  for (const pkg of packages) if (pkg.source === 'ohpm' && !pkg.integrity)
    dependencyIssues.push({ code: 'DEPENDENCY-INTEGRITY', message: zh ? `${pkg.name}@${pkg.version} 缺少完整性记录` : `${pkg.name}@${pkg.version} is missing integrity metadata`, file: pkg.owner });
  return { modules, pages, cards, dependencies: { modules, edges, packages, issues: dependencyIssues }, fingerprint, missing };
}
