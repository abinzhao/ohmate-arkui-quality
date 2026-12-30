import fs from 'node:fs/promises';
import type { Stats } from 'node:fs';
import path from 'node:path';
import JSON5 from 'json5';
import { contentHash, stableHash, type TextSnapshot } from '@quallens/contracts';
import { parseApiLevel, parseApiVersion } from './api-version.js';
import type { QualityReader } from './quality-inputs.js';

export const debugKitSupport = [
  { range: 'API 9–19', state: 'out-of-scope', zh: '低于 Debug Kit 安装下限；可用桌面静态扫描。', en: 'Below the Debug Kit minimum; desktop static scanning is available.' },
  { range: 'API 20–22', state: 'limited', zh: '支持内存 Mock；真实传输由宿主显式接入。', en: 'In-memory mocks; real transport requires a host adapter.' },
  { range: 'API 23+', state: 'conditional', zh: '内置 HTTP 受设备能力、权限与宿主配置约束。', en: 'Bundled HTTP depends on device capability, permission and host configuration.' },
  { range: 'phone / tablet / 2in1', state: 'declared', zh: '验证工程声明支持；设备 API、SysCap 与实际采样见端侧能力面板。', en: 'Declared by the fixture; inspect API, system capabilities and observations on the device.' },
  { range: 'TV / wearable / OpenHarmony', state: 'unverified', zh: '未验证对应发行版和安装条件；使用桌面源码检查。', en: 'Distribution and installability unverified; use desktop source inspection.' }
];
export interface ProjectContext {
  root: string; projectId: string; inputHash: string; status: 'ready' | 'not-project' | 'incomplete';
  bundleType?: string;
  debugKitSupport?: typeof debugKitSupport;
  products: { name: string; targetApi?: number; targetSdkVersion?: string; compatibleApi?: number }[];
  modules: { name: string; path: string; type: string; targets: { name: string; products: string[] }[] }[];
  buildModes: string[]; productionProducts: string[];
  configurationHashes: Record<string, string>;
  configuration: { maxDepth: number; maxBuildComponents: number; docsRoots: string[]; commitPolicy: 'advisory' | 'block' };
  missing: string[]; errors: string[];
}
export function requireKnownProduct(context: ProjectContext, requested: unknown): void {
  if (context.status !== 'ready' || typeof requested !== 'string' ||
    context.products.some(product => product.name === requested)) return;
  const names = context.products.map(product => product.name).join('、') || '无';
  throw Error(`INPUT: 未知产品 ${JSON.stringify(requested)}；可选产品：${names}`);
}

export function requireProductScanSelection(context: ProjectContext, requested: unknown): void {
  if (context.status !== 'ready') {
    const cause = context.errors[0] ?? context.missing[0];
    throw Error(`CONTEXT: 工程配置不完整${cause ? '：' + cause : ''}`);
  }
  requireKnownProduct(context, requested);
  if (typeof requested !== 'string' && context.products.length > 1)
    throw Error(`PRODUCT: 多产品工程请选择产品：${context.products.map(product => product.name).join('、')}`);
}
interface BuildProfile {
  app?: { products?: { name?: string; targetSdkVersion?: unknown; compatibleSdkVersion?: unknown }[];
    buildModeSet?: { name?: string }[] };
  modules?: { name?: string; srcPath?: string; targets?: { name?: string; applyToProducts?: string[] }[] }[];
}
const excluded = new Set(['build', 'oh_modules', 'node_modules', '.git', '.idea', '.quallens', '.preview', '.test', '.hvigor']);
const generatedExamples = /(^|\/)src\/main\/ets\/quallens_examples(\/|$)/;
function resolveRelative(root: string, relative: string): string {
  if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..') || relative.includes('\0'))
    throw Error('PATH: 必须是工程内相对路径');
  return path.resolve(root, relative);
}
/** 必须同时满足逻辑路径和实际路径边界；导出计划复用此校验。 */
export async function withinRoot(root: string, relative: string): Promise<string> {
  const candidate = resolveRelative(root, relative);
  const actualRoot = await fs.realpath(root);
  const actual = await fs.realpath(candidate);
  if (actual !== actualRoot && !actual.startsWith(actualRoot + path.sep)) throw Error('PATH: 实际路径越界');
  return candidate;
}
async function readConfig(root: string, relative: string, overrides: Record<string, string> = {}): Promise<unknown> {
  if (Object.hasOwn(overrides, relative)) {
    if (Buffer.byteLength(overrides[relative]) > 1024 * 1024) throw Error(`CONFIG_SIZE: ${relative}`);
    if (relative !== 'quallens.config.json5') await withinRoot(root, relative);
    return JSON5.parse(overrides[relative]);
  }
  const file = await withinRoot(root, relative);
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw Error(`CONFIG_SIZE: ${relative}`);
  return JSON5.parse(await fs.readFile(file, 'utf8'));
}
function api(value: unknown): number | undefined {
  return parseApiLevel(value);
}
/** 只返回构建身份，不传播 signingConfigs、权限凭据等无关原始配置。 */
export async function projectContext(root: string, overrides: Record<string, string> = {}, snapshotsOnly = false): Promise<ProjectContext> {
  return readProjectContext(path.resolve(root), overrides, snapshotsOnly);
}

/** 复用本轮已完成越界和文件类型校验的磁盘配置，不接受调用方覆盖。 */
export function projectContextFromDiskReads(reader: QualityReader): Promise<ProjectContext> {
  const diskFiles = new Set(reader.identities.filter(file => file.origin === 'disk' && file.kind === 'text').map(file => file.file));
  const checked = new Map(reader.files.filter(file => diskFiles.has(file.file)).map(file => [file.file, file]));
  return readProjectContext(reader.root, {}, true, checked);
}

async function readProjectContext(root: string, overrides: Record<string, string>, snapshotsOnly: boolean,
  checked?: ReadonlyMap<string, TextSnapshot>): Promise<ProjectContext> {
  const result: ProjectContext = { root, projectId: contentHash(root), inputHash: '', status: 'ready',
    products: [], modules: [], buildModes: [], productionProducts: [], configurationHashes: {}, missing: [], errors: [],
    configuration: { maxDepth: 5, maxBuildComponents: 80, docsRoots: ['components', 'component', 'utils'], commitPolicy: 'advisory' } };
  const markers = ['build-profile.json5', 'oh-package.json5', 'hvigorfile.ts', 'AppScope/app.json5'];
  for (const marker of markers) {
    try {
      if (checked) { if (!checked.has(marker)) throw Error('CONFIG_UNREAD'); }
      else if (!(await fs.stat(await withinRoot(root, marker))).isFile()) throw Error('NOT_FILE');
    }
    catch { result.missing.push(marker); }
  }
  if (result.missing.length) { result.status = 'not-project'; result.inputHash = stableHash(result.missing); return result; }
  try {
    if (Object.entries(overrides).some(([name, text]) => typeof text !== 'string' ||
      path.isAbsolute(name) || name.split(/[\\/]/).includes('..') || !/\.(json5|ts)$/.test(name)))
      throw Error('CONFIG: 非法配置快照');
    const load = async (relative: string) => {
      if (checked) {
        const snapshot = checked.get(relative);
        if (!snapshot) throw Error(`CONFIG_UNREAD: ${relative}`);
        if (Buffer.byteLength(snapshot.text) > 1024 * 1024) throw Error(`CONFIG_SIZE: ${relative}`);
        const value: unknown = JSON5.parse(snapshot.text);
        result.configurationHashes[relative] = snapshot.contentHash;
        return value;
      }
      // 有界读取器的消费者不能绕过其排除的链接/超限文件，再从磁盘偷偷补读。
      if (snapshotsOnly && !Object.hasOwn(overrides, relative)) throw Error(`CONFIG_UNREAD: ${relative}`);
      const value = await readConfig(root, relative, overrides);
      result.configurationHashes[relative] = contentHash(Object.hasOwn(overrides, relative) ? overrides[relative] :
        await fs.readFile(await withinRoot(root, relative), 'utf8'));
      return value;
    };
    const profile = await load('build-profile.json5') as BuildProfile;
    await load('oh-package.json5');
    const app = await load('AppScope/app.json5') as { app?: { bundleType?: unknown } };
    // 元服务在 app.json5 声明 bundleType；保留原值，不推断免安装或上架限制。
    if (typeof app.app?.bundleType === 'string' && app.app.bundleType.trim()) result.bundleType = app.app.bundleType.trim();
    if (checked) result.configurationHashes['hvigorfile.ts'] = checked.get('hvigorfile.ts')!.contentHash;
    else {
      if (snapshotsOnly && !Object.hasOwn(overrides, 'hvigorfile.ts')) throw Error('CONFIG_UNREAD: hvigorfile.ts');
      result.configurationHashes['hvigorfile.ts'] = contentHash(overrides['hvigorfile.ts'] ??
        await fs.readFile(await withinRoot(root, 'hvigorfile.ts'), 'utf8'));
    }
    for (const product of profile.app?.products ?? []) {
      if (!product.name) { result.errors.push('product 缺少 name'); continue; }
      const target = parseApiVersion(product.targetSdkVersion);
      const compatibleApi = api(product.compatibleSdkVersion);
      if (!target) result.missing.push(`${product.name}: targetSdkVersion 未知`);
      result.products.push({ name: product.name, targetApi: target?.level, targetSdkVersion: target?.raw, compatibleApi });
    }
    result.debugKitSupport = debugKitSupport;
    result.buildModes = (profile.app?.buildModeSet ?? []).flatMap(mode => mode.name ? [mode.name] : []);
    for (const module of profile.modules ?? []) {
      if (!module.name || !module.srcPath) { result.errors.push('module 缺少 name/srcPath'); continue; }
      try {
        // 磁盘快照的模块声明已经校验了各级父路径；这里仍拒绝原始 srcPath 越界。
        const moduleRoot = checked ? resolveRelative(root, module.srcPath) : await withinRoot(root, module.srcPath);
        const modulePath = path.relative(root, moduleRoot).split(path.sep).join('/');
        const declaration = await load(`${modulePath}/src/main/module.json5`) as { module?: { type?: string } };
        if (!declaration.module?.type) throw Error('MODULE_TYPE');
        result.modules.push({ name: module.name, path: modulePath, type: declaration.module.type,
          targets: (module.targets ?? []).flatMap(target => target.name ? [{ name: target.name, products: target.applyToProducts ?? [] }] : []) });
      } catch { result.errors.push(`${module.name}: 模块路径或 module.json5 无效`); }
    }
    if (!result.products.length || !result.modules.length) result.missing.push('没有有效 product/module');
    const configFile = path.join(root, 'quallens.config.json5');
    if (checked ? checked.has('quallens.config.json5') : Object.hasOwn(overrides, 'quallens.config.json5') ||
      await fs.lstat(configFile).then(() => true, () => false)) {
      const config = await load('quallens.config.json5') as Record<string, unknown>;
      for (const key of ['maxDepth', 'maxBuildComponents'] as const)
        if (config[key] !== undefined) {
          if (!Number.isInteger(config[key]) || Number(config[key]) < 1 || Number(config[key]) > 10000) throw Error(`CONFIG: ${key}`);
          result.configuration[key] = Number(config[key]);
        }
      if (config.docsRoots !== undefined) {
        if (!Array.isArray(config.docsRoots) || config.docsRoots.some(r => typeof r !== 'string' || path.isAbsolute(r) ||
          r.split(/[\\/]/).includes('..') || !r.trim())) throw Error('CONFIG: docsRoots');
        result.configuration.docsRoots = config.docsRoots;
      }
      if (config.commitPolicy !== undefined) {
        if (!['advisory', 'block'].includes(String(config.commitPolicy))) throw Error('CONFIG: commitPolicy');
        result.configuration.commitPolicy = config.commitPolicy as 'advisory' | 'block';
      }
      if (config.productionProducts !== undefined) {
        if (!Array.isArray(config.productionProducts) || config.productionProducts.some(p =>
          typeof p !== 'string' || !result.products.some(product => product.name === p))) throw Error('CONFIG: productionProducts');
        result.productionProducts = config.productionProducts;
      }
    }
  } catch (error) { result.errors.push(`工程配置无法解析：${error instanceof Error ? error.message : 'unknown'}`); }
  result.status = result.errors.length || result.missing.length ? 'incomplete' : 'ready';
  result.inputHash = stableHash({ bundleType: result.bundleType, products: result.products, modules: result.modules,
    buildModes: result.buildModes, configuration: result.configuration, configurationHashes: result.configurationHashes,
    productionProducts: result.productionProducts });
  return result;
}
/**
 * 文件发现与磁盘快照有显式上限；任何读取/截断问题保留，消费者不能推断全量通过。
 * `startAfter` is a stable lexicographic cursor over the project-relative path, so a
 * supplementary scan can continue exactly after the previous batch without rereading it.
 */
export async function discoverFiles(root: string, options: { maxFiles?: number; maxBytes?: number; roots?: string[]; startAfter?: string } = {}) {
  const files: TextSnapshot[] = []; const missing: string[] = [];
  let bytes = 0; let stopped = false;
  const maxFiles = options.maxFiles ?? 5000, maxBytes = options.maxBytes ?? 32 * 1024 * 1024;
  const startAfter = options.startAfter ?? '';
  if (!Number.isInteger(maxFiles) || maxFiles < 1 || maxBytes < 1) throw Error('LIMIT');
  if (startAfter && (startAfter.includes('\\') || path.isAbsolute(startAfter) || startAfter.split('/').includes('..')))
    throw Error('LIMIT: startAfter');
  const posix = (relative: string) => relative.split(path.sep).join('/');
  const compare = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
  async function walk(relative: string, knownStat?: Stats) {
    if (stopped) return;
    if (generatedExamples.test(relative.replace(/\\/g, '/'))) return;
    const target = path.join(root, relative);
    try {
      const stat = knownStat ?? await fs.lstat(target);
      if (stat.isSymbolicLink()) { missing.push(`${relative}: 符号链接已排除`); return; }
      if (stat.isDirectory()) {
        // 目录以 name/ 参与比较，使深度优先顺序与完整路径游标一致。
        const entries = await fs.readdir(target, { withFileTypes: true });
        entries.sort((a, b) => compare(a.name + (a.isDirectory() ? '/' : ''), b.name + (b.isDirectory() ? '/' : '')));
        for (const entry of entries) {
          if (stopped) break;
          if (!excluded.has(entry.name)) await walk(path.join(relative, entry.name));
        }
      } else if (stat.isFile() && /\.(ets|ts)$/.test(relative)) {
        const name = posix(relative);
        if (startAfter && name <= startAfter) return;
        if (files.length >= maxFiles || bytes + stat.size > maxBytes) { missing.push('扫描范围达到数量/大小上限'); stopped = true; return; }
        if (stat.size > 1024 * 1024) { missing.push(`${relative}: 单文件超过 1 MiB`); return; }
        const text = await fs.readFile(target, 'utf8');
        bytes += Buffer.byteLength(text);
        if (bytes > maxBytes) { missing.push('扫描范围达到大小上限'); stopped = true; return; }
        files.push({ file: name, text, revision: `disk:${stat.mtimeMs}:${stat.size}`, contentHash: contentHash(text) });
      }
    } catch { missing.push(`${relative || '.'}: 无法读取`); }
  }
  const roots = new Map<string, Stats>();
  for (const input of options.roots ?? ['']) {
    try {
      const target = input ? await withinRoot(root, input) : root;
      const relative = path.relative(path.resolve(root), path.resolve(target));
      roots.set(relative, await fs.lstat(target));
    } catch { missing.push(`${input || '.'}: 根路径无效`); }
  }
  const ordered = [...roots].map(([relative, stat]) => ({ relative, stat,
    key: posix(relative) + (relative && stat.isDirectory() ? '/' : '') })).sort((a, b) => compare(a.key, b.key));
  const covered = new Set<string>();
  for (const { relative, stat } of ordered) {
    if (stopped) break;
    let parent = path.dirname(relative);
    let nested = Boolean(relative && covered.has(''));
    while (parent !== '.' && !nested) { nested = covered.has(parent); parent = path.dirname(parent); }
    if (nested) continue;
    if (stat.isDirectory()) covered.add(relative);
    await walk(relative, stat);
  }
  return { files, missing, bytes, truncated: stopped, next: files.at(-1)?.file ?? null, scanned: files.length };
}
