import type { AppGalleryAnalysis } from './appgallery-analysis.js';

function appObject(a: AppGalleryAnalysis) {
  const file = a.file('AppScope/app.json5');
  const value = a.json(file)?.app;
  return { file, value: value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : undefined };
}

function resolveString(a: AppGalleryAnalysis, reference: unknown, owner: string, refs: string[]) {
  if (typeof reference !== 'string') return undefined;
  if (!reference.startsWith('$string:')) return reference;
  const key = reference.slice(8);
  for (const file of a.ast.files.filter(item => item.file.startsWith(`${owner}/resources/base/element/`))) {
    const value = a.json(file)?.string;
    if (!Array.isArray(value)) continue;
    const item = value.find(entry => entry?.name === key && typeof entry.value === 'string');
    if (item) { refs.push(a.ref(file)); return item.value as string; }
  }
  return undefined;
}

function permissionFiles(a: AppGalleryAnalysis) {
  return a.ast.files.filter(file => file.file.endsWith('/src/main/module.json5'));
}

function apiNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value !== 'string') return 0;
  const parenthesized = /\((\d+)\)$/.exec(value);
  if (parenthesized) return Number(parenthesized[1]);
  if (value === '6.0.0') return 20;
  const major = Number(value.split('.')[0]);
  return Number.isInteger(major) && major >= 10 ? major : 0;
}

/** Deterministic project/config/asset checks. Missing evidence stays a material gap; it is never upgraded to a pass. */
export function checkAppGalleryDetectors(a: AppGalleryAnalysis) {
  const { file: appFile, value: app } = appObject(a);
  const refs = appFile ? [a.ref(appFile)] : [];
  const name = resolveString(a, app?.label, 'AppScope', refs);
  if (name) {
    const chars = [...name], chinese = chars.filter(char => /[\u3400-\u9fff]/u.test(char)).length;
    const other = chars.length - chinese;
    if (chinese > 15 || other > 30)
      a.add('AG-INFO-03:name-length', appFile, `应用名称“${name}”超过 15 个汉字或 30 个其他语言字符`, 'static');
    else a.checked('AG-INFO-03:name-length', refs, false, `应用名称长度符合本地规则（${chinese} 个汉字 / ${other} 个其他字符）`);
    if (/[\\*&()（）]/.test(name))
      a.add('AG-INFO-03:name-special', appFile, `应用名称含审核规则列出的特殊符号：${name}`, 'heuristic');
    else a.checked('AG-INFO-03:name-special', refs, false, '应用名称未命中本地特殊符号候选');
    if (/免费|促销|清仓|￥|\d+元|9块9|躺赚/i.test(name))
      a.add('AG-INFO-03:name-price', appFile, '应用名称命中价格或营销属性候选，需核对官方命名要求', 'heuristic');
    else a.checked('AG-INFO-03:name-price', refs, false, '应用名称未命中本地价格/营销词候选');
  }

  const screenshots = a.input.screenshots ?? [];
  if (appFile && !screenshots.length) {
    a.needed('AG-INFO-02:image-count', refs, '未提供应用截图，无法核对至少 3 张不同内容的要求', '提供 AGC 提交截图或截图目录后重新检查');
    a.needed('AG-INFO-02:image-duplicate', refs, '未提供应用截图，无法核对重复内容', '提供截图文件后重新检查');
  } else if (screenshots.length) {
    if (screenshots.length < 3) a.add('AG-INFO-02:image-count', undefined,
      `当前只提供 ${screenshots.length} 张截图，官方要求至少 3 张不同内容`, 'static');
    else a.checked('AG-INFO-02:image-count', screenshots.map(item => `asset:${item.file}`), false,
      `已提供 ${screenshots.length} 张截图，满足本地数量检查；尺寸和内容另验`);
    const byHash = new Map<string, string[]>();
    for (const item of screenshots) byHash.set(item.contentHash, [...(byHash.get(item.contentHash) ?? []), item.file]);
    const duplicate = [...byHash.values()].find(files => files.length > 1);
    if (duplicate) a.add('AG-INFO-02:image-duplicate', undefined,
      `截图存在重复文件：${duplicate.join('、')}`, 'static');
    else a.checked('AG-INFO-02:image-duplicate', screenshots.map(item => `asset:${item.file}`), false,
      '所提供截图的文件内容 hash 不重复；视觉内容仍需人工核验');
  }

  if (appFile) {
    if (!app?.icon) a.needed('AG-INFO-07:icon-reference', refs, 'app.json5 未配置应用图标', '补充 AppScope 应用图标资源');
    else if (a.input.icons?.app) a.checked('AG-INFO-07:icon-reference', [`asset:${a.input.icons.app.file}`], false,
      '应用图标引用已解析到工程内媒体文件；是否与系统图标相似仍需图像核验');
    else a.needed('AG-INFO-07:icon-reference', refs, '应用图标引用无法解析到工程内媒体文件', '核对 $media 资源名称和扩展名');
    if (a.input.icons?.app && a.input.icons.recent.length)
      a.checked('AG-FL-07:icon-reference', [a.ref(appFile), ...a.input.icons.recent.map(item => `asset:${item.file}`)], false,
        '已解析应用图标和模块 Ability 图标；桌面、最近任务和提交图标一致性仍需人工/设备核验');
    else a.needed('AG-FL-07:icon-reference', refs, '未能同时解析应用图标和模块 Ability 图标', '补齐图标资源或提供提交图标后重新检查');
  }

  const profile = a.json(a.file('build-profile.json5'));
  const products = Array.isArray(profile?.app?.products) ? profile.app.products as Record<string, any>[] : [];
  const selected = products.find(item => item.name === a.input.product) ?? products[0];
  if (selected) {
    const target = apiNumber(selected.targetSdkVersion), compatible = apiNumber(selected.compatibleSdkVersion);
    if (!target || !compatible) a.needed('AG-FL-08:api-range', [a.ref(a.file('build-profile.json5')!)],
      '构建产品缺少 targetSdkVersion 或 compatibleSdkVersion', '补齐 API 版本声明');
    else if (target < compatible) a.add('AG-FL-08:api-range', a.file('build-profile.json5'),
      `targetSdkVersion (${target}) 低于 compatibleSdkVersion (${compatible})`, 'static');
    else a.checked('AG-FL-08:api-range', [a.ref(a.file('build-profile.json5')!)], false,
      `构建产品 API 范围可解析：target ${target} / compatible ${compatible}`);
  }

  const artifact = a.input.artifact;
  if (!artifact) {
    if (appFile || a.file('build-profile.json5')) a.needed('AG-FL-08:artifact', refs,
      '未找到可核验的发布 HAP，无法检查 buildMode/debug、版本和包名',
      '提供发布 HAP 或将其放入 entry/build/default/outputs/default 后重新检查');
  } else {
    const module = artifact.module as { app?: Record<string, any> };
    const submitted = module.app ?? {};
    const debug = submitted.debug === true || submitted.buildMode === 'debug';
    if (debug) a.add('AG-FL-08:artifact', appFile,
      `${artifact.file} 的 module.json 标记为 buildMode=${String(submitted.buildMode)} / debug=${String(submitted.debug)}，不能作为正式发布包`, 'static', undefined, [a.artifactRef()!]);
    else if (submitted.buildMode && submitted.buildMode !== 'release') a.add('AG-FL-08:artifact', appFile,
      `${artifact.file} 的 buildMode 不是 release：${String(submitted.buildMode)}`, 'static', undefined, [a.artifactRef()!]);
    else a.checked('AG-FL-08:artifact', [a.artifactRef()!], false,
      `已读取 ${artifact.file} 的 module.json，未发现 debug 构建标记；签名和设备安装另验`);
    if (submitted.bundleName && app?.bundleName && submitted.bundleName !== app.bundleName)
      a.add('AG-FL-08:artifact', appFile, `HAP bundleName 与 AppScope/app.json5 不一致：${submitted.bundleName} ≠ ${app.bundleName}`, 'static', undefined, [a.artifactRef()!]);
    if (submitted.versionName && app?.versionName && submitted.versionName !== app.versionName)
      a.add('AG-FL-08:artifact', appFile, `HAP versionName 与 AppScope/app.json5 不一致：${submitted.versionName} ≠ ${app.versionName}`, 'static', undefined, [a.artifactRef()!]);
  }

  for (const file of permissionFiles(a)) {
    const module = a.json(file)?.module;
    if (!module) continue;
    const permissions = Array.isArray(module.requestPermissions) ? module.requestPermissions : [];
    if (!permissions.length) {
      a.checked('AG-PR-02:permission-scene', [a.ref(file)], false, '当前模块未声明请求权限，不生成无关场景缺口');
      continue;
    }
    const abilities = new Set((Array.isArray(module.abilities) ? module.abilities : []).map((item: any) => item?.name).filter(Boolean));
    for (const permission of permissions) {
      const scene = permission?.usedScene;
      if (!scene || !Array.isArray(scene.abilities) || !scene.abilities.length) continue;
      const invalid = scene.abilities.filter((name: unknown) => typeof name !== 'string' || !abilities.has(name));
      if (invalid.length) a.add('AG-PR-02:permission-scene', file,
        `${permission.name} 的 usedScene 引用了当前模块不存在的 Ability：${invalid.join('、')}`, 'static');
    }
    if (!a.data.checks.some(check => check.checkId === 'AG-PR-02:permission-scene' && check.risk))
      a.checked('AG-PR-02:permission-scene', [a.ref(file)], false, '权限 usedScene 引用的 Ability 均在当前模块声明中');
  }

  if (a.data.features.hasAds === true) {
    if (/广告/.test(a.corpus())) a.checked('AG-FL-05:ad-label', a.featureRefs('hasAds'), false,
      '当前文本中存在“广告”标识线索；广告位置、清晰度和关闭行为仍需运行核验');
    else a.needed('AG-FL-05:ad-label', a.featureRefs('hasAds'), '检测到广告能力线索，但未找到“广告”标识线索', '在广告展示位置提供清晰可识别的“广告”标识');
  }
}
