import fs from 'node:fs/promises';
import path from 'node:path';
import JSON5 from 'json5';
import { contentHash } from '@quallens/contracts';
import { projectContext } from '../context.js';
import { QualityReader, qualityLimits, validateSnapshots } from '../quality-inputs.js';
import { readQualityProject } from '../quality-project.js';
import { readZipEntries } from '../crash-import.js';
import { appGalleryConfiguration, appGalleryPath } from './appgallery-config.js';
export { appGalleryPath } from './appgallery-config.js';
import type { AppGalleryCheckInput, AppGalleryAnalysisInput, AppGalleryArtifact, AppGalleryIcon, AppGalleryScanScope } from './appgallery-types.js';

export function appGalleryImageHeader(buffer: Buffer) {
  if (buffer.length >= 24 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    buffer.toString('ascii', 12, 16) === 'IHDR')
    return { format: 'png', width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  if (buffer[0] === 255 && buffer[1] === 216) {
    let offset = 2;
    while (offset + 4 < buffer.length) {
      if (buffer[offset] !== 255) break;
      const marker = buffer[offset + 1], length = buffer.readUInt16BE(offset + 2);
      if (length < 2 || offset + length + 2 > buffer.length) break;
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) && length >= 7 && offset + 9 <= buffer.length)
        return { format: 'jpeg', height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
      offset += length + 2;
    }
  }
  return { format: 'unknown', width: null, height: null };
}
function material(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('APPGALLERY_MATERIAL_SCHEMA');
  const visit = (item: unknown, depth: number) => {
    if (depth > 12) throw Error('APPGALLERY_MATERIAL_DEPTH');
    if (!item || typeof item !== 'object') return;
    for (const [key, child] of Object.entries(item)) {
      if (/password|credential|secret|token|privateKey|username/i.test(key)) throw Error('APPGALLERY_MATERIAL_CREDENTIALS');
      visit(child, depth + 1);
    }
  };
  visit(value, 0);
  const checkObject = (item: unknown): Record<string, unknown> => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error('APPGALLERY_MATERIAL_SCHEMA');
    return item as Record<string, unknown>;
  };
  const fields = (item: Record<string, unknown>, keys: string[], valid: (value: unknown) => boolean) => {
    for (const key of keys) if (item[key] !== undefined && !valid(item[key])) throw Error('APPGALLERY_MATERIAL_SCHEMA');
  };
  const text = (v: unknown) => typeof v === 'string' && v.length <= 32000;
  const boolean = (v: unknown) => typeof v === 'boolean';
  const strings = (v: unknown) => Array.isArray(v) && v.length <= 200 && v.every(text);
  const object = value as Record<string, unknown>;
  if (object.schemaVersion !== undefined && object.schemaVersion !== 'quallens.appgallery-metadata/1.0' &&
    object.schemaVersion !== 'quallens.appgallery-portfolio/1.0') throw Error('APPGALLERY_MATERIAL_SCHEMA');
  if (object.submission !== undefined) {
    const s = checkObject(object.submission);
    fields(s, ['developerName', 'appName', 'bundleName', 'category', 'icon', 'description', 'privacyPolicyUrl', 'serviceProvider'], text);
    fields(s, ['tags', 'privacyLabels'], strings);
    if (s.testAccount !== undefined) fields(checkObject(s.testAccount), ['provided', 'vip'], boolean);
    if (s.filing !== undefined) {
      const filing = checkObject(s.filing);
      fields(filing, ['type', 'entity'], text); fields(filing, ['serverInMainland'], boolean);
    }
    if (s.aiDeclaration !== undefined) {
      const ai = checkObject(s.aiDeclaration);
      fields(ai, ['generative', 'contentLabeling'], boolean); fields(ai, ['algorithmFiling', 'securityAssessment'], text);
    }
    if (s.release !== undefined) checkObject(s.release);
  }
  if (object.materials !== undefined) {
    const m = checkObject(object.materials);
    fields(m, ['demoVideoProvided', 'qualificationProvided'], boolean); fields(m, ['privacyPolicySnapshot'], text);
  }
  if (object.apps !== undefined) {
    if (!Array.isArray(object.apps) || object.apps.length > 200) throw Error('APPGALLERY_MATERIAL_SCHEMA');
    for (const app of object.apps) {
      const item = checkObject(app);
      fields(item, ['name', 'developerName', 'bundleName'], text); fields(item, ['features'], strings);
    }
  }
  return value as Record<string, unknown>;
}

interface ModuleInfo {
  name: string; path: string; type: string; targets: { name: string; products: string[] }[];
}

function moduleApplies(module: ModuleInfo, product: string | undefined) {
  return !product || !module.targets.length || module.targets.some(target => target.products.includes(product));
}

function developmentModule(module: ModuleInfo) {
  const value = `${module.path}/${module.name}`.toLowerCase();
  return /(^|[/_.-])(debugkit|debug-tools?|fixtures?|mocks?|tests?|demo)([/_.-]|$)/.test(value) || value.includes('largefixture');
}

function moduleDependencies(reader: QualityReader, modulePath: string): string[] {
  const manifest = reader.files.find(file => file.file === `${modulePath}/oh-package.json5`);
  if (!manifest) return [];
  try {
    const value = JSON5.parse(manifest.text), result: string[] = [];
    for (const spec of Object.values({ ...value.dependencies, ...value.devDependencies })) {
      if (typeof spec !== 'string' || !spec.startsWith('file:')) continue;
      const target = path.posix.normalize(path.posix.join(modulePath, spec.slice(5)));
      if (target && !target.split('/').includes('..')) result.push(target);
    }
    return result;
  } catch { return []; }
}

function selectScanModules(reader: QualityReader, modules: string[], context: Awaited<ReturnType<typeof projectContext>>,
                           product: string | undefined, includeDevelopmentModules: boolean) {
  const source: ModuleInfo[] = context.modules.length ? context.modules.map(item => ({
    name: item.name, path: item.path, type: item.type, targets: item.targets
  })) : modules.map(value => ({ name: path.posix.basename(value), path: value, type: 'unknown', targets: [] }));
  const byPath = new Map(source.map(item => [item.path, item]));
  const excluded = new Map<string, string>();
  const selected = new Set<string>();
  const roots = source.filter(item => item.type === 'entry' && moduleApplies(item, product));
  const starts = roots.length ? roots : source.filter(item => moduleApplies(item, product));
  const queue = starts.map(item => item.path);
  while (queue.length) {
    const current = queue.shift()!;
    if (selected.has(current) || excluded.has(current)) continue;
    const module = byPath.get(current);
    if (!module) continue;
    if (!includeDevelopmentModules && developmentModule(module)) {
      excluded.set(current, '开发、测试或 fixture 模块，默认不进入提审范围');
      continue;
    }
    selected.add(current);
    queue.push(...moduleDependencies(reader, current));
  }
  if (!selected.size) for (const item of source) if (!developmentModule(item) || includeDevelopmentModules) selected.add(item.path);
  for (const item of source) if (!selected.has(item.path) && !excluded.has(item.path)) excluded.set(item.path, '不属于当前产品入口依赖链');
  return { selected: [...selected].sort(), excluded: [...excluded].map(([value, reason]) => ({ path: value, reason })) };
}

function filterReader(reader: QualityReader, excluded: { path: string; reason: string }[]) {
  const prefixes = excluded.map(item => item.path);
  const blocked = (file: string) => prefixes.some(prefix => file === prefix || file.startsWith(`${prefix}/`));
  reader.files.splice(0, reader.files.length, ...reader.files.filter(file => !blocked(file.file)));
  reader.identities.splice(0, reader.identities.length, ...reader.identities.filter(file => !blocked(file.file)));
  reader.missing.splice(0, reader.missing.length, ...reader.missing.filter(text => !prefixes.some(prefix =>
    text.startsWith(`${prefix}:`) || text.startsWith(`${prefix}/`))));
  reader.missingEn.splice(0, reader.missingEn.length, ...reader.missingEn.filter(text => !prefixes.some(prefix =>
    text.startsWith(`${prefix}:`) || text.startsWith(`${prefix}/`))));
}

async function readArtifact(reader: QualityReader, root: string, requested?: string): Promise<AppGalleryArtifact | undefined> {
  const candidates: string[] = [];
  if (requested) candidates.push(appGalleryPath(requested));
  else {
    const output = 'entry/build/default/outputs/default';
    try {
      const entries = await fs.readdir(path.join(root, output), { withFileTypes: true });
      candidates.push(...entries.filter(entry => entry.isFile() && /\.hap$/i.test(entry.name))
        .sort((a, b) => Number(b.name.includes('signed')) - Number(a.name.includes('signed')))
        .slice(0, 20).map(entry => `${output}/${entry.name}`));
    } catch { /* No default build output is a normal material gap. */ }
  }
  for (const file of [...new Set(candidates)]) {
    const buffer = await reader.read(file, requested !== undefined, true, 32 * 1024 * 1024);
    const identity = reader.identities.find(item => item.file === file);
    if (!buffer || !identity) continue;
    try {
      const entries = readZipEntries(buffer, { count: 20000, entryBytes: 16 * 1024 * 1024,
        totalBytes: 32 * 1024 * 1024, zipBytes: 32 * 1024 * 1024, ratio: 1000, dataOnly: false });
      const moduleEntry = entries.find(entry => entry.name === 'module.json');
      if (!moduleEntry) continue;
      const module = JSON.parse(moduleEntry.data.toString('utf8')) as Record<string, unknown>;
      const packEntry = entries.find(entry => entry.name === 'pack.info');
      let packInfo: Record<string, unknown> | undefined;
      if (packEntry) try { packInfo = JSON.parse(packEntry.data.toString('utf8')) as Record<string, unknown>; } catch { /* optional */ }
      return { file, contentHash: identity.contentHash, bytes: identity.bytes, module, packInfo,
        entries: entries.map(entry => entry.name) };
    } catch { /* Invalid archives are reported as a material gap by the analyzer. */ }
  }
  return undefined;
}

function scanScope(reader: QualityReader, product: string | undefined, modules: string[],
                   excludedModules: { path: string; reason: string }[], artifact?: AppGalleryArtifact): AppGalleryScanScope {
  return {
    ...(product ? { product } : {}), modules, files: reader.identities.filter(item => item.kind !== 'directory').length,
    bytes: reader.identities.reduce((sum, item) => sum + item.bytes, 0), excludedModules,
    ...(artifact ? { artifact: artifact.file } : {}),
    truncated: reader.missing.some(text => /上限|截断|truncat/i.test(text))
  };
}
export async function readAppGallery(input: AppGalleryCheckInput) {
  for (const value of [input.metadata, input.privacyPolicy, input.portfolio, ...(input.screenshots ?? [])])
    if (value !== undefined) appGalleryPath(value);
  if (input.screenshots && (!Array.isArray(input.screenshots) || input.screenshots.length > 20)) throw Error('APPGALLERY_SCREENSHOTS_LIMIT');
  const limits = qualityLimits({ maxFiles: input.limits?.maxFiles ?? 5000, maxBytes: input.limits?.maxBytes ?? 32 * 1024 * 1024,
    maxTextBytes: 4 * 1024 * 1024 });
  const overrides = validateSnapshots(Object.entries(input.configurationFiles ?? {}).map(([file, text]) =>
    ({ file, text, revision: 'configuration', contentHash: contentHash(text) })));
  const root = path.resolve(input.projectRoot), stat = await fs.lstat(root);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('APPGALLERY_ROOT');
  const { reader, modules } = await readQualityProject(root, limits, overrides, input.signal, false, true);
  const context = await projectContext(root, Object.fromEntries(reader.files.filter(f =>
    f.file.endsWith('.json5') || f.file === 'hvigorfile.ts').map(f => [f.file, f.text])), true);
  const product = input.product ? context.products.find(p => p.name === input.product) :
    context.products.length === 1 ? context.products[0] : undefined;
  if (!product) reader.missingInput('build-profile.json5', '未确定实际构建产品', 'Build product is not resolved');
  const config = reader.files.find(f => f.file === 'quallens.config.json5');
  let configured: ReturnType<typeof appGalleryConfiguration> | undefined;
  if (config) try { configured = appGalleryConfiguration(config.text); }
  catch { reader.missingInput('quallens.config.json5', '审核配置无效，不能静默采用默认值', 'Invalid review configuration'); }
  const selection = selectScanModules(reader, modules, context, product?.name,
    input.includeDevelopmentModules ?? configured?.includeDevelopmentModules === true);
  await reader.walk('AppScope/resources');
  for (const module of selection.selected) {
    await reader.walk(`${module}/src/main/ets`, 'sources');
    const declaration = reader.files.find(f => f.file === `${module}/src/main/module.json5`);
    try {
      const pages = JSON5.parse(declaration?.text ?? '{}').module?.pages;
      if (typeof pages === 'string' && /^\$profile:[\w-]+$/.test(pages))
        await reader.read(`${module}/src/main/resources/base/profile/${pages.slice(9)}.json`, true);
    } catch { reader.missingInput(module, '页面配置无效', 'Invalid page configuration'); }
  }
  // 配置只能提供默认材料路径，不能使普通检查隐式调用模型。
  let effective = { metadata: input.metadata, privacyPolicy: input.privacyPolicy, portfolio: input.portfolio,
    screenshots: input.screenshots, artifact: input.artifact, includeDevelopmentModules: input.includeDevelopmentModules };
  if (configured) {
      for (const key of ['metadata', 'privacyPolicy', 'portfolio', 'artifact'] as const) if (configured[key] !== undefined) {
        if (effective[key] === undefined) effective[key] = configured[key];
      }
      effective.screenshots ??= configured.screenshots;
      effective.includeDevelopmentModules ??= configured.includeDevelopmentModules;
  }
  const load = async (name: string | undefined, size: number) => {
    if (!name) return;
    const buffer = await reader.read(appGalleryPath(name), true, false, size);
    if (!buffer) return;
    if (buffer.length > size) { reader.missingInput(name, '材料超过大小上限', 'Material exceeds size limit'); return; }
    try { return material(JSON5.parse(buffer.toString('utf8'))); }
    catch { reader.missingInput(name, '材料结构无效或包含禁止的凭据字段', 'Invalid material schema or credential fields'); return; }
  };
  const metadata = await load(effective.metadata, 256 * 1024), portfolio = await load(effective.portfolio, 256 * 1024);
  if (metadata?.schemaVersion !== undefined && metadata.schemaVersion !== 'quallens.appgallery-metadata/1.0')
    reader.missingInput(effective.metadata!, '元数据版本不支持', 'Unsupported metadata version');
  if (effective.privacyPolicy) {
    if (!/\.(md|html|txt)$/i.test(effective.privacyPolicy)) reader.missingInput(effective.privacyPolicy, '政策仅接受 md/html/txt', 'Unsupported policy format');
    else await reader.read(appGalleryPath(effective.privacyPolicy), true, false, 1024 * 1024);
  }
  const screenshots: NonNullable<AppGalleryAnalysisInput['screenshots']> = [], directories: string[] = [];
  const maxScreenshots = input.limits?.maxScreenshots ?? 20;
  if (!Number.isInteger(maxScreenshots) || maxScreenshots < 1 || maxScreenshots > 200) throw Error('APPGALLERY_SCREENSHOTS_LIMIT');
  const image = async (file: string) => {
    if (screenshots.length >= maxScreenshots) { reader.missingInput(file, '截图数量达到上限，截断', 'Screenshot list truncated'); return; }
    const buffer = await reader.read(appGalleryPath(file), true, true, 10 * 1024 * 1024);
    if (!buffer) return;
    const identity = reader.identities.find(i => i.file === file)!;
    if (buffer.length > 10 * 1024 * 1024) { reader.missingInput(file, '截图超过10MiB', 'Screenshot exceeds 10MiB'); return; }
    screenshots.push({ file, bytes: buffer.length, contentHash: identity.contentHash, ...appGalleryImageHeader(buffer) });
  };
  for (const name of new Set(effective.screenshots ?? [])) {
    const entries = await reader.directoryEntries(name);
    if (entries) {
      directories.push(name);
      for (const entry of entries) {
        input.signal?.throwIfAborted();
        if (entry.type === 'file') await image(`${name}/${entry.name}`);
        else reader.missingInput(`${name}/${entry.name}`, '截图目录仅接受普通文件，无符号链接或子目录', 'Screenshot entry must be a regular file');
      }
    } else await image(name);
  }
  // 图标只解析有效媒体引用；startWindowIcon 明确不作为最近任务图标。
  const icons: NonNullable<AppGalleryAnalysisInput['icons']> = { recent: [] };
  const loadIcon = async (file: string): Promise<AppGalleryIcon | undefined> => {
    const buffer = await reader.read(appGalleryPath(file), false, true, 10 * 1024 * 1024);
    const identity = reader.identities.find(i => i.file === file);
    if (!identity) return;
    const format = /\.svg$/i.test(file) ? 'svg' : /\.json$/i.test(file) ? 'layered-json' :
      buffer ? appGalleryImageHeader(buffer).format : /\.png$/i.test(file) ? 'png' : /\.(jpg|jpeg)$/i.test(file) ? 'jpeg' : 'unknown';
    return { file, contentHash: identity.contentHash, format };
  };
  const resolveIcon = async (reference: unknown, folders: string[]) => {
    const key = typeof reference === 'string' ? /^\$media:([\w-]+)$/.exec(reference)?.[1] : undefined;
    if (!key) return;
    for (const folder of folders) for (const ext of ['png', 'jpg', 'jpeg', 'svg', 'json']) {
      const icon = await loadIcon(`${folder}/resources/base/media/${key}.${ext}`);
      if (icon) return icon;
    }
  };
  const app = reader.files.find(f => f.file === 'AppScope/app.json5');
  if (app) try {
    icons.app = await resolveIcon(JSON5.parse(app.text).app?.icon, ['AppScope']);
    for (const module of selection.selected) {
      const declaration = reader.files.find(f => f.file === `${module}/src/main/module.json5`);
      const value = JSON5.parse(declaration?.text ?? '{}')?.module;
      if (!['entry', 'feature'].includes(value?.type)) continue;
      for (const ability of value.abilities ?? []) {
        const icon = await resolveIcon(ability?.icon, [`${module}/src/main`, 'AppScope']);
        if (icon) icons.recent.push(icon);
      }
    }
  } catch { reader.missingInput('AppScope/app.json5', '图标资源未解析', 'App icon is unresolved'); }
  const submittedIcon = (metadata?.submission as Record<string, unknown> | undefined)?.icon;
  if (typeof submittedIcon === 'string') {
    icons.submission = await loadIcon(submittedIcon);
    if (!icons.submission) reader.missingInput(submittedIcon, '提交图标无法完整读取', 'Submission icon is unreadable');
  }
  let permissionDefinitions: unknown, permissionHash: string | undefined;
  const studio = process.env.DEVECO_HOME || (process.platform === 'darwin' ? '/Applications/DevEco-Studio.app/Contents' : '');
  const sdk = process.env.DEVECO_SDK_HOME ? path.join(process.env.DEVECO_SDK_HOME, 'default') : path.join(studio, 'sdk/default');
  const sdkReader = new QualityReader(sdk, qualityLimits(), [], input.signal);
  if (await sdkReader.init()) {
    const buffer = await sdkReader.read('openharmony/toolchains/lib/PermissionDefinitions.json', true);
    if (buffer) try { permissionDefinitions = JSON.parse(buffer.toString('utf8')); permissionHash = contentHash(buffer.toString('utf8')); } catch { /* 缺口由分析器记录。 */ }
  }
  for (const override of overrides) if (!reader.identities.some(file => file.file === override.file))
    reader.missingInput(override.file, '审核快照不在实际读取范围内', 'Review snapshot was not consumed');
  const artifact = await readArtifact(reader, root, effective.artifact);
  filterReader(reader, selection.excluded);
  const scope = scanScope(reader, product?.name, selection.selected, selection.excluded, artifact);
  return { reader, root, context, product, metadata, portfolio, screenshots, icons, directories, effective,
    permissionDefinitions, permissionHash, sdkReader, artifact, scanScope: scope };
}
