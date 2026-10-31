import path from 'node:path';
import JSON5 from 'json5';
import type { TextSnapshot } from '@ohmate/contracts';
import { QualityAnalysis } from './quality-analysis.js';
import { QualityReader, relativePath, type QualityLimits, checkCancelled } from './quality-inputs.js';

const localizationSource = 'harmonyos-localization-kit/text/14-localization-resources-and-translatability.md';
const themeSource = 'harmonyos-arkui-theme/text/03-app-color-mode-and-theme-switching.md';
const dependencySource = 'HarmonyOS oh-package-lock.json5 lockfileVersion 3; local project-patterns dependency graph';
interface ResourceEntry { name: string; value: unknown }
export async function readQualityProject(root: string, limits: QualityLimits, overrides: TextSnapshot[], signal?: AbortSignal) {
  const reader = new QualityReader(root, limits, overrides, signal);
  const modules: string[] = [];
  const archiveOwners = new Map<string, TextSnapshot>();
  if (await reader.init()) {
    for (const file of ['build-profile.json5', 'oh-package.json5', 'hvigorfile.ts', 'AppScope/app.json5']) await reader.read(file, true);
    await reader.read('ohmate.config.json5');
    const profile = reader.files.find(file => file.file === 'build-profile.json5');
    if (profile) try {
      const value = JSON5.parse(profile.text);
      if (!Array.isArray(value.modules) || !value.modules.length || value.modules.length > 256) throw Error('MODULES');
      for (const module of value.modules) {
        checkCancelled(signal);
        if (typeof module.srcPath !== 'string' || !module.srcPath.trim() || path.isAbsolute(module.srcPath)) throw Error('PATH');
        const relative = path.posix.normalize(module.srcPath);
        relativePath(relative);
        if (modules.includes(relative)) continue;
        await reader.read(`${relative}/src/main/module.json5`, true);
        const declaration = reader.files.find(file => file.file === `${relative}/src/main/module.json5`);
        if (!declaration || !['entry', 'feature', 'har', 'shared'].includes(JSON5.parse(declaration.text).module?.type)) {
          reader.missingInput(relative, '没有真实 module.json5 类型', 'No valid module.json5 type');
          continue;
        }
        modules.push(relative);
        await reader.read(`${relative}/oh-package.json5`, true);
        await reader.read(`${relative}/oh-package-lock.json5`);
        await reader.walk(`${relative}/src/main/resources`);
      }
    } catch {
      reader.missingInput('build-profile.json5', '模块声明无效或越界', 'Module declarations are invalid or outside the project');
    }
    await reader.read('oh-package-lock.json5');
    // Read only archives explicitly referenced by a manifest. Never walk installed dependencies.
    for (const snapshot of [...reader.files].filter(file => file.file.endsWith('oh-package.json5'))) try {
      const value = JSON5.parse(snapshot.text);
      for (const spec of Object.values({ ...value.dependencies, ...value.devDependencies })) {
        if (typeof spec !== 'string' || !spec.startsWith('file:')) continue;
        const relative = path.posix.normalize(path.posix.join(path.posix.dirname(snapshot.file), spec.slice(5)));
        relativePath(relative);
        if (/\.(har|hsp)$/.test(relative)) {
          if (!archiveOwners.has(relative)) archiveOwners.set(relative, snapshot);
          await reader.read(relative, true, true);
        }
      }
    } catch { reader.missingInput(snapshot.file, '依赖声明无效或本地路径越界', 'Dependency declarations are invalid or local paths escape the project'); }
    for (const override of overrides) if (!reader.identities.some(file => file.file === override.file))
      reader.missingInput(override.file, '质量快照不在已识别扫描范围内', 'Quality snapshot is outside the identified scan scope');
  }
  reader.identities.sort((a, b) => a.file.localeCompare(b.file));
  return { reader, modules, archiveOwners };
}
export function analyzeQualityProject(analysis: QualityAnalysis, reader: QualityReader, modules: string[], limits: QualityLimits,
  archiveOwners: Map<string, TextSnapshot>) {
  analysis.data.qualityInputs = { files: reader.identities, missing: reader.missing, missingEn: reader.missingEn };
  const files = new Map(reader.files.map(file => [file.file, file]));
  function missing(id: 'dependencies' | 'ohpm-size' | 'localization' | 'color-modes', zh: string, en: string, incomplete = false) {
    analysis.missing(id, zh, en);
    if (incomplete) { analysis.run.status = 'incomplete'; analysis.run.missing.push(zh); }
  }
  function record(snapshot: TextSnapshot): Record<string, unknown> | undefined {
    try { return JSON5.parse(snapshot.text); }
    catch { missing('dependencies', `${snapshot.file}: JSON5 无法解析`, `${snapshot.file}: JSON5 could not be parsed`, true); return; }
  }
  function add(id: 'dependencies' | 'ohpm-size' | 'localization' | 'color-modes', file: TextSnapshot, rule: string,
    zh: string, en: string, suggestion: string, suggestionEn: string, versions: string, confidence = 1) {
    // JSON parsers do not expose source spans. The full document is a truthful, navigable evidence range.
    analysis.add(id, file, { start: 0, end: file.text.length }, rule, id === 'localization' || id === 'color-modes' ? 'attribute' : 'structure',
      zh, en, suggestion, suggestionEn, versions, confidence);
  }
  const locked = new Map<string, Set<string>>();
  let lockedCount = 0;
  for (const snapshot of reader.files.filter(file => file.file.endsWith('oh-package-lock.json5'))) {
    analysis.checked('dependencies', snapshot.file); analysis.checked('ohpm-size', snapshot.file);
    const lock = record(snapshot);
    if (!lock || !lock.packages || typeof lock.packages !== 'object' || Array.isArray(lock.packages)) {
      missing('dependencies', `${snapshot.file}: 缺少 packages 锁定记录`, `${snapshot.file}: No locked packages records`, true);
      continue;
    }
    if (![2, 3].includes(Number(lock.lockfileVersion))) {
      missing('dependencies', `${snapshot.file}: 未支持的锁文件版本`, `${snapshot.file}: Unsupported lockfile version`, true);
      continue;
    }
    for (const item of Object.values(lock.packages as Record<string, unknown>)) {
      if (!item || typeof item !== 'object') continue;
      const pkg = item as Record<string, unknown>;
      if (typeof pkg.name !== 'string' || typeof pkg.version !== 'string') {
        missing('dependencies', `${snapshot.file}: 包记录缺少 name/version`, `${snapshot.file}: A package record lacks name/version`); continue;
      }
      lockedCount++;
      const versions = locked.get(pkg.name) ?? new Set<string>();
      versions.add(pkg.version); locked.set(pkg.name, versions);
      if (pkg.registryType === 'ohpm' && (typeof pkg.integrity !== 'string' || !pkg.integrity.trim()))
        add('dependencies', snapshot, 'OHPM-LOCK-INTEGRITY', `锁定包 ${pkg.name}@${pkg.version} 缺少 integrity`,
          `Locked package ${pkg.name}@${pkg.version} lacks integrity`,
          '用当前 ohpm 工具重核锁文件，不手工伪造校验值；这是可复现性风险，不是漏洞扫描。',
          'Recheck the lockfile with the installed ohpm tool; do not invent checksums. This is a reproducibility risk, not a vulnerability scan.', dependencySource);
    }
  }
  let duplicatePackages = 0;
  for (const [name, versions] of locked) if (versions.size > 1) {
    duplicatePackages++;
    const lockFile = reader.files.find(file => file.file.endsWith('oh-package-lock.json5'))!;
    add('ohpm-size', lockFile, 'OHPM-DUPLICATE-VERSIONS', `${name} 在已读锁文件中存在 ${versions.size} 个版本`,
      `${name} has ${versions.size} versions in the loaded lockfiles`,
      '检查版本合并或根级 overrides 的兼容性；多个版本仅是重复打包风险，不能推断实际 HAP 收益。',
      'Review version consolidation or root overrides for compatibility. Multiple versions indicate duplication risk, not measured HAP savings.', dependencySource, 0.85);
  }
  const graph = new Map<string, Set<string>>();
  for (const snapshot of reader.files.filter(file => file.file.endsWith('oh-package.json5'))) {
    analysis.checked('dependencies', snapshot.file);
    const manifest = record(snapshot);
    if (!manifest) continue;
    const owner = path.posix.dirname(snapshot.file);
    if (owner !== '.' && manifest.overrides && Object.keys(manifest.overrides).length)
      add('dependencies', snapshot, 'OHPM-MODULE-OVERRIDES', '模块级 overrides 不替代工程级依赖版本',
        'Module-level overrides do not replace project dependency versions',
        '在工程根核对 overrides；来源：harmonyos-ui-dev-debug-tuning/text/18-startup-resource-performance.md（ohpm 1.4.0 起）。',
        'Review overrides at the project root. Source: harmonyos-ui-dev-debug-tuning/text/18-startup-resource-performance.md (ohpm 1.4.0+).', 'ohpm 1.4.0+');
    const dependencies = { ...manifest.dependencies as object, ...manifest.devDependencies as object };
    for (const [name, spec] of Object.entries(dependencies)) {
      if (typeof spec !== 'string' || !spec.trim()) {
        missing('dependencies', `${snapshot.file}: ${name} 依赖规格无效`, `${snapshot.file}: Invalid dependency specifier for ${name}`); continue;
      }
      if (spec === '*' || /^(latest|next)$/.test(spec) || /^(https?:|git[:+])/.test(spec))
        add('dependencies', snapshot, 'OHPM-UNPINNED-DEPENDENCY', `${name} 使用不固定依赖规格 ${spec.startsWith('http') || spec.startsWith('git') ? '(remote)' : spec}`,
          `${name} uses an unpinned dependency specifier`,
          '核对可复现的精确版本与锁文件；不访问远端、不声称第三方无漏洞。',
          'Review exact versions and lockfile reproducibility; no remote access or vulnerability assessment is performed.', 'ohpm manifest static reproducibility risk', 0.9);
      if (spec.startsWith('file:')) {
        const target = path.posix.normalize(path.posix.join(owner, spec.slice(5)));
        if (modules.includes(target)) {
          const edges = graph.get(owner) ?? new Set<string>(); edges.add(target); graph.set(owner, edges);
        } else if (!reader.identities.some(file => file.file === target))
          missing('dependencies', `${snapshot.file}: ${name} 本地依赖未读取`, `${snapshot.file}: Local dependency ${name} was not read`, true);
      } else if (spec.startsWith('@param:'))
        missing('dependencies', `${snapshot.file}: ${name} 参数化版本未解析`, `${snapshot.file}: Parameterized version for ${name} was not resolved`);
      else if (!locked.has(name))
        missing('dependencies', `${snapshot.file}: ${name} 无已读锁记录`, `${snapshot.file}: No loaded lock record for ${name}`, true);
    }
  }
  for (const [owner] of graph) {
    function cycles(current: string, visited: Set<string>): boolean {
      for (const next of graph.get(current) ?? []) {
        if (next === owner) return true;
        if (!visited.has(next)) { visited.add(next); if (cycles(next, visited)) return true; }
      }
      return false;
    }
    if (cycles(owner, new Set([owner]))) {
      const snapshot = files.get(`${owner}/oh-package.json5`)!;
      add('dependencies', snapshot, 'OHPM-LOCAL-CYCLE', `${owner} 参与已读本地模块依赖循环`, `${owner} participates in a local module dependency cycle`,
        '通过公开契约解除循环；来源：harmonyos-project-patterns 的依赖方向约束。',
        'Break the cycle through public contracts. Source: harmonyos-project-patterns dependency direction constraints.', 'HarmonyOS module dependency graph');
    }
  }
  analysis.dimension('dependencies').metrics.lockedPackageRecords = lockedCount;
  analysis.dimension('ohpm-size').metrics.duplicatePackageNames = duplicatePackages;
  const archives = reader.identities.filter(file => file.kind === 'archive');
  analysis.dimension('ohpm-size').metrics.localArchiveBytes = archives.reduce((sum, file) => sum + file.bytes, 0);
  analysis.dimension('ohpm-size').metrics.localArchiveCount = archives.length;
  for (const archive of archives) {
    analysis.checked('ohpm-size', archive.file);
    if (archive.bytes > limits.maxArchiveBytes) {
      const manifest = archiveOwners.get(archive.file);
      if (!manifest) {
        missing('ohpm-size', `${archive.file}: 归档所属清单不可用`, `${archive.file}: Archive owner manifest is unavailable`, true);
        continue;
      }
      add('ohpm-size', manifest, 'OHPM-ARCHIVE-BUDGET', `${archive.file} 本地归档 ${archive.bytes} 字节超过审查预算 ${limits.maxArchiveBytes}`,
        `${archive.file} is a ${archive.bytes}-byte local archive, above the review budget ${limits.maxArchiveBytes}`,
        '此预算是内部静态策略；核对实际构建产物与重复资源，不推断最终包体积。',
        'This budget is an internal static policy. Inspect build artifacts and duplicate resources; final package size is unknown.', 'Local HAR/HSP bytes; internal review budget', 0.9);
    }
  }
  if (!archives.length) missing('ohpm-size', '未读取本地依赖归档；已安装依赖目录不遍历', 'No local dependency archives were read; installed dependency directories were not traversed');
  for (const module of modules) {
    const resourceRoot = `${module}/src/main/resources`;
    const groups = new Map<string, { file: TextSnapshot; entries: ResourceEntry[] }[]>();
    for (const snapshot of reader.files.filter(file => file.file.startsWith(resourceRoot + '/') && /\/element\/[^/]+\.json$/.test(file.file))) {
      try {
        const json = JSON.parse(snapshot.text) as Record<string, unknown>;
        const qualifier = snapshot.file.slice(resourceRoot.length + 1).split('/')[0];
        for (const type of ['string', 'color']) {
          if (json[type] === undefined) continue;
          if (!Array.isArray(json[type]) || (json[type] as ResourceEntry[]).some(entry => !entry || typeof entry.name !== 'string'))
            throw Error('RESOURCE_SHAPE');
          const key = `${qualifier}:${type}`, group = groups.get(key) ?? [];
          group.push({ file: snapshot, entries: json[type] as ResourceEntry[] }); groups.set(key, group);
          analysis.checked(type === 'string' ? 'localization' : 'color-modes', snapshot.file);
        }
      } catch {
        for (const id of ['localization', 'color-modes'] as const)
          missing(id, `${snapshot.file}: 资源 JSON 无法完整解析`, `${snapshot.file}: Resource JSON could not be fully parsed`, true);
      }
    }
    const all = (qualifier: string, type: string): Map<string, { file: TextSnapshot; value: unknown }> => {
      const entries = new Map<string, { file: TextSnapshot; value: unknown }>();
      for (const group of groups.get(`${qualifier}:${type}`) ?? []) for (const entry of group.entries)
        entries.set(entry.name, { file: group.file, value: entry.value });
      return entries;
    };
    const base = all('base', 'string'), baseColors = all('base', 'color');
    const locales = new Set(limits.requiredLocales);
    for (const key of groups.keys()) if (/^[a-z]{2,3}(?:_[A-Za-z0-9]{2,8}){0,2}:string$/.test(key) && !key.startsWith('base:') && !key.startsWith('dark:'))
      locales.add(key.split(':')[0]);
    if (!base.size) missing('localization', `${module}: 未读取 base 字符串资源`, `${module}: No base string resources were read`);
    if (!locales.size) missing('localization', `${module}: 未声明目标语言且未发现语言资源`, `${module}: No target locales or locale resources were declared`);
    let compared = 0;
    const placeholders = (value: string) => [...value.replace(/%%/g, '').matchAll(/%(?:(\d+)\$)?([sdif])/g)]
      .map(match => `${match[1] ?? ''}:${match[2]}`).sort().join(',');
    for (const locale of [...locales].sort()) {
      const translated = all(locale, 'string');
      for (const [name, entry] of base) {
        compared++;
        const counterpart = translated.get(name);
        if (!counterpart || typeof counterpart.value !== 'string' || !counterpart.value.trim())
          add('localization', entry.file, 'RESOURCE-LOCALE-MISSING', `${module}: ${locale} 缺少字符串 ${name}`,
            `${module}: ${locale} lacks string ${name}`,
            `系统可能回退 base，不代表翻译完整；人工确认目标语言。来源：${localizationSource}。`,
            `The system may fall back to base; this does not establish translation completeness. Review target locales. Source: ${localizationSource}.`,
            'HarmonyOS resource matching; static declared locale coverage', 0.9);
        else if (typeof entry.value === 'string' && placeholders(entry.value) !== placeholders(counterpart.value))
          add('localization', counterpart.file, 'RESOURCE-PLACEHOLDER-MISMATCH', `${module}: ${locale}/${name} 的格式占位符与 base 不一致`,
            `${module}: Format placeholders in ${locale}/${name} differ from base`,
            `核对类型、数量和参数位置；不检查翻译语义。来源：${localizationSource}。`,
            `Review placeholder types, counts and positions; translation semantics were not checked. Source: ${localizationSource}.`,
            'HarmonyOS string resources; printf placeholders');
      }
    }
    analysis.dimension('localization').metrics.comparedStringKeys =
      Number(analysis.dimension('localization').metrics.comparedStringKeys ?? 0) + compared;
    analysis.dimension('localization').metrics.targetLocaleCount = locales.size;
    const dark = all('dark', 'color');
    for (const [name, entry] of baseColors) if (typeof entry.value === 'string' && /^#[0-9a-f]{3,8}$/i.test(entry.value) && !dark.has(name))
      add('color-modes', entry.file, 'RESOURCE-DARK-MISSING', `${module}: 固定颜色 ${name} 没有已读 dark 同名覆盖`,
        `${module}: Fixed color ${name} has no loaded dark-mode override`,
        `不变色可保留；系统/别名颜色不强制重复，需验证切换与对比度。来源：${themeSource}。`,
        `Invariant colors may remain. System or aliased colors need not be duplicated; verify switching and contrast. Source: ${themeSource}.`,
        'HarmonyOS base/dark color resources; static review risk', 0.75);
    missing('localization', `${module}: 仅比较默认资源根的 string；复数、媒体、限定词匹配和翻译语义未验证`,
      `${module}: Only string entries in the default resource root were compared; plurals, media, qualified matching and translation semantics were not verified`);
    missing('color-modes', `${module}: 仅比较默认资源根固定颜色；图片、别名解析和真机对比度未验证`,
      `${module}: Only fixed colors in the default resource root were compared; images, aliases and device contrast were not verified`);
  }
  for (const id of ['dependencies', 'ohpm-size', 'localization', 'color-modes'] as const) {
    for (let i = 0; i < reader.missing.length; i++) missing(id, reader.missing[i], reader.missingEn[i]);
  }
  missing('dependencies', '未做远端漏洞/许可证查询或执行 ohpm；参数化、外部和传递依赖只覆盖已读锁文件',
    'No remote vulnerability/license queries or ohpm execution; parameterized, external and transitive dependencies are limited to loaded lockfiles');
}
