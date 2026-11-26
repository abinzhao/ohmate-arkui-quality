import fs from 'node:fs/promises';
import path from 'node:path';
import JSON5 from 'json5';
import { contentHash, stableHash, type TextSnapshot } from '@quallens/contracts';
import { projectContext, type ProjectContext } from './context.js';
import { QualityReader, qualityLimits, relativePath, checkCancelled } from './quality-inputs.js';

export type ModuleScopeMode = 'product' | 'project';

export interface ModuleScopeModule {
  name: string;
  path: string;
  type: string;
  targets: { name: string; products: string[] }[];
}

export interface ModuleScopeOptions {
  product?: string;
  mode?: ModuleScopeMode;
  includeDevelopmentModules?: boolean;
  includeDevDependencies?: boolean;
  context?: ProjectContext;
  configurationFiles?: Record<string, string>;
  signal?: AbortSignal;
}

export interface ExcludedModule {
  path: string;
  name: string;
  type: string;
  reason: 'not-reachable-from-entry' | 'development-module' | 'unsupported-type' | 'source-root-invalid';
}

export interface UnresolvedDependency {
  from: string;
  name: string;
  spec: string;
  reason: 'module-not-found' | 'parameter-unresolved' | 'invalid-spec' | 'path-outside-root' | 'native-declaration-unavailable';
}

export interface ModuleDependencyEdge { from: string; to: string; name: string; spec: string; }
interface NativeDeclarationRequest {
  from: string; name: string; declaredSpec: string; target: string;
}
export interface NativeDeclarationPackage extends NativeDeclarationRequest {
  manifest: string; manifestHash: string; declaration: string; declarationHash: string;
}

export interface ModuleScope {
  schemaVersion: 'quallens.module-scope/1.0';
  mode: ModuleScopeMode;
  product: string | null;
  productRequired: boolean;
  contextStatus: ProjectContext['status'];
  entryModules: ModuleScopeModule[];
  harModules: ModuleScopeModule[];
  selectedModules: ModuleScopeModule[];
  excludedModules: ExcludedModule[];
  sourceRoots: string[];
  contextRoots: string[];
  unresolvedDependencies: UnresolvedDependency[];
  nativeDeclarations?: NativeDeclarationPackage[];
  missing: string[];
  errors: string[];
  inputHash: string;
}

const dependencyTypes = new Set(['entry', 'har', 'feature', 'shared']);
const developmentName = /(^|[/_.-])(debugkit|debug-tools?|fixtures?|mocks?|tests?|demo|validation)([/_.-]|$)/i;
const nativeLibraryName = /^lib[A-Za-z0-9_][A-Za-z0-9_.+-]*\.so$/;

/** A Native package contributes only its declared types, not another scan root or binary. */
export async function readNativeDeclarationPackage(reader: QualityReader, request: NativeDeclarationRequest):
  Promise<NativeDeclarationPackage | undefined> {
  const { target, name } = request;
  if (!nativeLibraryName.test(name) || target.split('/').some(part =>
    part.startsWith('.') || ['node_modules', 'oh_modules', 'build'].includes(part))) return;
  const manifest = `${target}/oh-package.json5`;
  await reader.read(manifest, true);
  const snapshot = reader.files.find(file => file.file === manifest);
  if (!snapshot) return;
  let types: string;
  try {
    const pkg = JSON5.parse(snapshot.text);
    if (pkg?.name !== name || typeof pkg.types !== 'string') return;
    types = relativePath(pkg.types.replace(/^\.\//, ''));
    if (!/^(?:[A-Za-z0-9_-][A-Za-z0-9_.+-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.+-]*\.d\.(?:ets|ts)$/.test(types)) return;
  } catch { return; }
  const declaration = `${target}/${types}`;
  await reader.read(declaration, true);
  const file = reader.files.find(value => value.file === declaration);
  if (!file?.text.trim()) return;
  return { ...request, manifest, manifestHash: snapshot.contentHash, declaration, declarationHash: file.contentHash };
}

function applies(module: ModuleScopeModule, product: string | undefined): boolean {
  return !product || !module.targets.length || module.targets.some(target => target.products.includes(product));
}

function developmentModule(module: ModuleScopeModule): boolean {
  return developmentName.test(`${module.path}/${module.name}`) || module.path.toLowerCase().includes('largefixture');
}

/** Pure selection step so CLI, IDE, Hvigor and tests share the same dependency-chain semantics. */
export function selectModulePaths(modules: ModuleScopeModule[], edges: ModuleDependencyEdge[], options: {
  product?: string; mode?: ModuleScopeMode; includeDevelopmentModules?: boolean; excludeDevelopment?: boolean;
} = {}) {
  const mode = options.mode ?? 'product';
  const byPath = new Map(modules.map(module => [module.path, module]));
  const outgoing = new Map<string, ModuleDependencyEdge[]>();
  for (const edge of edges) outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge]);
  const selected = new Set<string>();
  const excluded = new Map<string, ExcludedModule>();
  const roots = modules.filter(module => module.type === 'entry' && applies(module, options.product));
  const starts = mode === 'project'
    ? [...roots, ...modules.filter(module => module.type === 'har' && applies(module, options.product))]
    : roots;
  if (!starts.length) starts.push(...modules.filter(module => applies(module, options.product) &&
    (dependencyTypes.has(module.type) || module.type === 'unknown')));
  const queue = [...new Set(starts.map(module => module.path))];
  while (queue.length) {
    const current = queue.shift()!;
    if (selected.has(current) || excluded.has(current)) continue;
    const module = byPath.get(current);
    if (!module) continue;
    if (module.type !== 'entry' && !options.includeDevelopmentModules &&
      (options.excludeDevelopment || mode === 'project') && developmentModule(module)) {
      excluded.set(current, { ...module, reason: 'development-module' });
      continue;
    }
    if (!dependencyTypes.has(module.type) && module.type !== 'unknown') {
      excluded.set(current, { ...module, reason: 'unsupported-type' });
      continue;
    }
    selected.add(current);
    for (const edge of outgoing.get(current) ?? []) queue.push(edge.to);
  }
  for (const module of modules) if (!selected.has(module.path) && !excluded.has(module.path))
    excluded.set(module.path, { ...module, reason: (options.excludeDevelopment || mode === 'project') && developmentModule(module)
      ? 'development-module' : 'not-reachable-from-entry' });
  return { selected: [...selected].sort(), excluded: [...excluded.values()].sort((a, b) => a.path.localeCompare(b.path)) };
}

function snapshots(files: Record<string, string> | undefined): TextSnapshot[] {
  return Object.entries(files ?? {}).map(([file, text]) => ({
    file, text, revision: 'configuration', contentHash: contentHash(text)
  }));
}

function parameterValue(value: Record<string, unknown> | undefined, expression: string): unknown {
  let current: unknown = value;
  for (const part of expression.split('.')) {
    if (!current || typeof current !== 'object' || !Object.hasOwn(current, part)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

async function sourceRoots(root: string, modules: ModuleScopeModule[]): Promise<{
  sourceRoots: string[]; contextRoots: string[]; invalid: ExcludedModule[];
}> {
  const sources = new Set<string>(), contexts = new Set<string>(), invalid: ExcludedModule[] = [];
  for (const module of modules) {
    const source = `${module.path}/src/main/ets`;
    const index = `${module.path}/Index.ets`;
    const resources = `${module.path}/src/main/resources`;
    for (const relative of [source, index, resources]) {
      const target = path.join(root, relative);
      try {
        const stat = await fs.lstat(target);
        if (stat.isSymbolicLink()) {
          invalid.push({ ...module, reason: 'source-root-invalid' });
          continue;
        }
        if (relative === source && stat.isDirectory()) sources.add(relative);
        else if (relative === index && stat.isFile()) sources.add(relative);
        else if (relative === resources && stat.isDirectory()) contexts.add(relative);
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code !== 'ENOENT')
          invalid.push({ ...module, reason: 'source-root-invalid' });
      }
    }
  }
  return { sourceRoots: [...sources].sort(), contextRoots: [...contexts].sort(), invalid };
}

/**
 * Resolve product source scope from the root build profile and real module types.
 * The default product mode follows local file: dependencies from entry to HAR modules;
 * project mode additionally includes all application HARs, excluding development fixtures.
 */
export async function resolveQualityScope(rootInput: string, options: ModuleScopeOptions = {}): Promise<ModuleScope> {
  const root = path.resolve(rootInput);
  const mode = options.mode ?? 'product';
  if (!['product', 'project'].includes(mode)) throw Error('SCOPE_MODE');
  const context = options.context ?? await projectContext(root, options.configurationFiles);
  const requestedProduct = options.product?.trim() || undefined;
  const product = requestedProduct ? context.products.find(item => item.name === requestedProduct)?.name :
    context.products.length === 1 ? context.products[0]?.name : undefined;
  const modules: ModuleScopeModule[] = context.modules.map(item => ({
    name: item.name, path: item.path, type: item.type, targets: item.targets
  })).sort((a, b) => a.path.localeCompare(b.path));
  const byPath = new Map(modules.map(module => [module.path, module]));
  const reader = new QualityReader(root, qualityLimits(), snapshots(options.configurationFiles), options.signal);
  if (!(await reader.init())) throw Error('SCOPE_ROOT');

  const parameterFiles = new Map<string, Record<string, unknown> | undefined>();
  const manifests = new Map<string, Record<string, unknown> | undefined>();
  const readJson = async (relative: string): Promise<Record<string, unknown> | undefined> => {
    if (!reader.files.some(file => file.file === relative)) await reader.read(relative);
    const snapshot = reader.files.find(file => file.file === relative);
    if (!snapshot) return undefined;
    try { return JSON5.parse(snapshot.text) as Record<string, unknown>; } catch { return undefined; }
  };
  const dependencies = async (module: ModuleScopeModule) => {
    if (manifests.has(module.path)) return manifests.get(module.path)!;
    const manifest = await readJson(`${module.path}/oh-package.json5`);
    manifests.set(module.path, manifest);
    return manifest;
  };
  const parameters = async (module: ModuleScopeModule, manifest: Record<string, unknown> | undefined) => {
    if (parameterFiles.has(module.path)) return parameterFiles.get(module.path);
    const name = typeof manifest?.parameterFile === 'string' ? manifest.parameterFile : undefined;
    let value: Record<string, unknown> | undefined;
    if (name) try {
      const relative = relativePath(path.posix.normalize(path.posix.join(module.path, name)));
      value = await readJson(relative);
    } catch { value = undefined; }
    parameterFiles.set(module.path, value);
    return value;
  };

  const edges: ModuleDependencyEdge[] = [];
  const unresolved: UnresolvedDependency[] = [];
  const nativeRequests: (NativeDeclarationRequest & { spec: string })[] = [];
  for (const module of modules) {
    options.signal?.throwIfAborted();
    const manifest = await dependencies(module);
    if (!manifest) continue;
    const params = await parameters(module, manifest);
    for (const scope of ['dependencies', 'dynamicDependencies', ...(options.includeDevDependencies ? ['devDependencies'] : [])]) {
      const declared = manifest[scope];
      if (!declared || typeof declared !== 'object' || Array.isArray(declared)) continue;
      for (const [name, raw] of Object.entries(declared as Record<string, unknown>)) {
        if (typeof raw !== 'string') {
          unresolved.push({ from: module.path, name, spec: String(raw), reason: 'invalid-spec' });
          continue;
        }
        let spec = raw;
        if (spec.startsWith('@param:')) {
          const value = parameterValue(params, spec.slice(7));
          if (typeof value !== 'string') {
            unresolved.push({ from: module.path, name, spec, reason: 'parameter-unresolved' });
            continue;
          }
          spec = value;
        }
        if (!spec.startsWith('file:')) continue;
        try {
          const value = spec.slice(5);
          if (!value || /[:\\]/.test(value) || path.posix.isAbsolute(value)) throw Error('PATH');
          const target = relativePath(path.posix.normalize(path.posix.join(module.path, value)));
          if (byPath.has(target)) edges.push({ from: module.path, to: target, name, spec });
          else if (nativeLibraryName.test(name)) nativeRequests.push({ from: module.path, target, name, declaredSpec: raw, spec });
          else unresolved.push({ from: module.path, name, spec, reason: 'module-not-found' });
        } catch {
          unresolved.push({ from: module.path, name, spec, reason: 'path-outside-root' });
        }
      }
    }
  }
  const selection = selectModulePaths(modules, edges, { product, mode, includeDevelopmentModules: options.includeDevelopmentModules });
  const selected = new Set(selection.selected);
  const excluded = new Map(selection.excluded.map(item => [item.path, item]));
  const chosen = modules.filter(module => selected.has(module.path));
  const nativeDeclarations: NativeDeclarationPackage[] = [];
  for (const { spec, ...request } of nativeRequests) {
    checkCancelled(options.signal);
    if (!selected.has(request.from)) continue;
    const dependency = await readNativeDeclarationPackage(reader, request);
    if (dependency) nativeDeclarations.push(dependency);
    else unresolved.push({ from: request.from, name: request.name, spec, reason: 'native-declaration-unavailable' });
  }
  const rootsForScan = await sourceRoots(root, chosen);
  for (const invalid of rootsForScan.invalid) excluded.set(invalid.path, invalid);
  const sourceRootsValue = rootsForScan.sourceRoots;
  const contextRoots = rootsForScan.contextRoots;
  const result: ModuleScope = {
    schemaVersion: 'quallens.module-scope/1.0', mode, product: product ?? null,
    productRequired: requestedProduct ? !product : context.products.length > 1, contextStatus: context.status,
    entryModules: chosen.filter(module => module.type === 'entry'), harModules: chosen.filter(module => module.type === 'har'),
    selectedModules: chosen, excludedModules: [...excluded.values()].sort((a, b) => a.path.localeCompare(b.path)),
    sourceRoots: sourceRootsValue, contextRoots, unresolvedDependencies: unresolved,
    ...(nativeDeclarations.length ? { nativeDeclarations } : {}),
    missing: [...context.missing, ...(requestedProduct && !product ? [`SCOPE: 未找到产品 ${requestedProduct}`] : [])],
    errors: [...context.errors],
    inputHash: ''
  };
  result.inputHash = stableHash({
    schemaVersion: result.schemaVersion, mode: result.mode, product: result.product,
    selected: result.selectedModules.map(module => ({ path: module.path, type: module.type })),
    sourceRoots: result.sourceRoots, contextRoots: result.contextRoots,
    excluded: result.excludedModules.map(item => [item.path, item.reason]),
    unresolved: result.unresolvedDependencies, nativeDeclarations: result.nativeDeclarations
  });
  return result;
}
