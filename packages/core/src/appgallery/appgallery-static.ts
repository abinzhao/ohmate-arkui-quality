import type { AppGalleryAnalysis } from './appgallery-analysis.js';

export function checkAppGalleryStatic(a: AppGalleryAnalysis) {
  const metadata = a.input.metadata as { submission?: Record<string, any>; materials?: Record<string, any> } | undefined;
  const submission = metadata?.submission, materials = metadata?.materials;
  const appFile = a.file('AppScope/app.json5'), app = a.json(appFile)?.app;
  const resolve = (reference: unknown, owner: string, refs: string[] = []) => {
    if (typeof reference !== 'string') return;
    if (!reference.startsWith('$string:')) return reference;
    const key = reference.slice(8);
    for (const file of a.ast.files.filter(f => f.file.startsWith(`${owner}/resources/base/element/`))) {
      const value = a.json(file)?.string;
      if (Array.isArray(value)) {
        const item = value.find(v => v?.name === key && typeof v.value === 'string');
        if (item) { refs.push(a.ref(file)); return item.value as string; }
      }
    }
  };
  const nameRefs = appFile ? [a.ref(appFile)] : [];
  const appName = resolve(app?.label, 'AppScope', nameRefs);
  if (appName && appFile) {
    a.checked('AG-INFO-03:generic-name', nameRefs, false, '本地应用名称已解析，未命中当前广义名称候选字样；名称权利另验');
    if (/^(手机)?(计算器|天气预报|手机定位|手电筒|播放器|记事本|记账|时钟)$/.test(appName))
      a.add('AG-INFO-03:generic-name', appFile, `应用名“${appName}”属于广义名称候选`);
    a.needed('AG-FL-04:name', nameRefs, '当前项目已配置应用名称，名称唯一性、相似度与权利尚无可核验证据');
  } else if (appFile) a.needed('AG-INFO-03:generic-name', [a.ref(appFile)],
    'app.json5 的应用名称字段或引用资源未解析', '补齐有效 label 或对应 base 字符串资源后重新检查；产品与语言版本分别核验');
  if (submission && appFile) {
    if (typeof submission.appName === 'string' && appName)
      a.checked('AG-UR-08:submission-identity', [...nameRefs, 'supplied:metadata'], false, '提交名称与本地 base 应用名称匹配');
    if (typeof submission.appName === 'string' && appName && submission.appName !== appName)
      a.add('AG-UR-08:submission-identity', appFile, '提交名称与本地 base 应用名称不同', 'metadata');
    if (typeof submission.bundleName === 'string' && typeof app?.bundleName === 'string') {
      a.checked('AG-FL-01:filing-identity', [a.ref(appFile), 'supplied:metadata'], false, '提交包名与本地 app.json5 包名匹配；备案状态另验');
      if (submission.bundleName !== app.bundleName)
        a.add('AG-FL-01:filing-identity', appFile, '提交包名与本地 app.json5 不同', 'metadata');
    }
    for (const [id, value] of [
      ['AG-UR-01:test-access', submission.testAccount], ['AG-UR-06:identity-text', submission.developerName],
      ['AG-INFO-04:category', submission.category],
      ['AG-INFO-09:provider', submission.serviceProvider], ['AG-PR-03:labels', submission.privacyLabels],
      ['AG-FL-06:qualification-list', submission.aiDeclaration], ['AG-FL-08:release-info', submission.release]
    ] as const) if (value !== undefined) a.needed(id, ['supplied:metadata'],
      '当前材料已提供该字段或声明，字段适用性、内容有效性与实际状态需核验');
    if (app?.bundleType === 'atomicService' && submission.category !== undefined)
      a.needed('AG-INFO-06:atomic-category', [a.ref(appFile), 'supplied:metadata'], '当前工程声明为元服务，所提供分类需与实际服务场景比对');
    if (submission.testAccount?.provided === false && a.data.features.hasLogin === true && materials?.demoVideoProvided !== true)
      a.add('AG-UR-01:test-access', appFile, '材料声明未提供测试账号或演示录屏', 'metadata');
  }
  const policy = a.input.privacyPolicy ? a.file(a.input.privacyPolicy) : undefined;
  if (policy) {
    a.checked('AG-PR-05:policy-sections', [a.ref(policy)], false, '当前政策正文已匹配所检信息处理章节字样；内容准确性与实际处理行为另验');
    const sections = [['信息类型', /信息类型|个人信息.{0,12}(类型|种类)|收集.{0,10}信息/],
      ['处理目的', /目的|用途/], ['处理方式', /方式|方法/], ['处理范围', /范围|哪些信息|信息类型/],
      ['静默后台处理', /后台|静默/]] as const;
    const absent = sections.filter(([, pattern]) => !pattern.test(policy.text)).map(([name]) => name);
    if (absent.length) a.add('AG-PR-05:policy-sections', policy, `政策正文未匹配章节线索：${absent.join('、')}`);
    if (typeof submission?.developerName === 'string' && typeof submission.appName === 'string') {
      a.checked('AG-PR-06:identity', [a.ref(policy), 'supplied:metadata'], false, '政策正文包含材料所提供的开发者与应用名称；主体真实性另验');
      if (!policy.text.includes(submission.developerName) || !policy.text.includes(submission.appName))
        a.add('AG-PR-06:identity', policy, '政策正文未包含所提供的开发者或应用名称', 'metadata');
    }
  }
  const definitions = (a.input.permissionDefinitions as { definePermissions?: Record<string, any>[] } | undefined)?.definePermissions;
  for (const file of a.ast.files.filter(f => f.file.endsWith('/src/main/module.json5'))) {
    const module = a.json(file)?.module;
    if (!module) continue;
    const permissions = module.requestPermissions ?? [];
    if (!Array.isArray(permissions)) {
      a.needed('AG-PR-02:declaration', [a.ref(file)], `${file.file}: requestPermissions 无效`, '将 requestPermissions 修正为实际权限声明数组后重新检查'); continue;
    }
    if (!permissions.length) a.checked('AG-PR-02:declaration', [a.ref(file)], false, '当前模块未声明请求权限，不要求补齐不存在的权限用途配置');
    if (permissions.length && !Array.isArray(definitions)) {
      a.needed('AG-PR-02:declaration', [a.ref(file)], '当前模块已声明请求权限，但 SDK 权限定义未读取，授权类型与声明条件未核验',
        '使用当前目标 SDK 的 PermissionDefinitions 核验 grantMode、版本及用途要求后重新检查'); continue;
    }
    for (const permission of permissions) {
      const definition = definitions!.find(d => d.name === permission?.name);
      if (!definition) {
        a.needed('AG-PR-02:declaration', [a.ref(file)], `${file.file}: ${String(permission?.name)} 未在当前 SDK 权限清单核验`); continue;
      }
      if (a.input.targetApi && Number.parseInt(String(definition.since)) > a.input.targetApi) {
        a.needed('AG-PR-02:declaration', [a.ref(file)], `${file.file}: 权限版本高于当前目标 API`); continue;
      }
      const required = ['user_grant', 'manual_settings'].includes(definition.grantMode);
      const scene = permission.usedScene;
      const refs = [a.ref(file)];
      const reason = resolve(permission.reason, file.file.replace(/\/module\.json5$/, ''), refs);
      a.checked('AG-PR-02:declaration', refs, false, '模块权限声明、用途与使用场景匹配当前 SDK 授权类型的配置要求；运行授权另验');
      if (required && (typeof reason !== 'string' || !reason.trim() || !scene ||
        !Array.isArray(scene.abilities) || !scene.abilities.length ||
        scene.abilities.some((ability: unknown) => typeof ability !== 'string' || !ability.trim()) ||
        !['inuse', 'always'].includes(scene.when)))
        a.add('AG-PR-02:declaration', file, `${permission.name} (${definition.grantMode}) 缺少有效用途资源或 usedScene`, 'static');
    }
  }
  const screenshots = a.input.screenshots ?? [];
  if (screenshots.length) {
    a.checked('AG-INFO-02:image-header', screenshots.map(s => `asset:${s.file}`), false,
      '所提供截图的 PNG/JPEG 文件头与尺寸字段有效');
    const minimum: Record<string, [number, number]> = { phone: [1080, 1920], tablet: [1920, 1280], pc: [1920, 1080] };
    const classify = (width: number | null, height: number | null) => {
      if (!width || !height) return 'unknown';
      const ratio = width / height;
      if (ratio <= 0.62) return 'phone';
      if (ratio >= 1.45 && ratio <= 1.55) return 'tablet';
      if (ratio >= 1.7 && ratio <= 1.86) return 'pc';
      return 'unknown';
    };
    const groups = new Map<string, string[]>();
    for (const asset of screenshots) {
      const refs = [`asset:${asset.file}`];
      if (!['png', 'jpeg'].includes(asset.format) || !asset.width || !asset.height) {
        a.add('AG-INFO-02:image-header', undefined, `${asset.file}: 无有效 PNG/JPEG 尺寸头`, 'static');
        continue;
      }
      const kind = classify(asset.width, asset.height);
      if (kind === 'unknown') {
        a.add('AG-INFO-02:image-spec', undefined,
          `${asset.file}: ${asset.width}×${asset.height} 的比例不属于手机 9:16、平板 3:2 或电脑 16:9`, 'static');
        continue;
      }
      groups.set(kind, [...(groups.get(kind) ?? []), asset.file]);
      const [minWidth, minHeight] = minimum[kind];
      if (asset.width < minWidth || asset.height < minHeight)
        a.add('AG-INFO-02:image-spec', undefined,
          `${asset.file}: ${asset.width}×${asset.height} 低于 ${kind} 最低 ${minWidth}×${minHeight}`, 'static', undefined, refs);
      if (asset.bytes > 5 * 1024 * 1024)
        a.add('AG-INFO-02:image-spec', undefined, `${asset.file}: ${(asset.bytes / 1024 / 1024).toFixed(1)}MB 超过 5MB 上限`,
          'static', undefined, refs);
    }
    if (!a.data.checks.some(check => check.checkId === 'AG-INFO-02:image-spec' && check.risk))
      a.checked('AG-INFO-02:image-spec', screenshots.map(s => `asset:${s.file}`), false,
        '所提供截图的分辨率、比例与文件大小符合手机/平板/电脑三档规格');
    const byHash = new Map<string, string[]>();
    for (const item of screenshots) byHash.set(item.contentHash, [...(byHash.get(item.contentHash) ?? []), item.file]);
    const duplicate = [...byHash.values()].find(files => files.length > 1);
    if (duplicate) a.add('AG-INFO-02:image-duplicate', undefined, `截图存在重复文件：${duplicate.join('、')}`, 'static');
    else a.checked('AG-INFO-02:image-duplicate', screenshots.map(item => `asset:${item.file}`), false,
      '所提供截图的文件内容 hash 不重复；视觉内容仍需人工核验');
    for (const [kind, files] of groups) {
      const label = kind === 'phone' ? '手机' : kind === 'tablet' ? '平板' : '电脑';
      if (files.length < 3)
        a.add('AG-INFO-02:image-count', undefined, `${label}截图只有 ${files.length} 张，商店要求每设备 3–10 张`,
          'static', undefined, files.map(file => `asset:${file}`));
      else if (files.length > 10)
        a.add('AG-INFO-02:image-count', undefined, `${label}截图 ${files.length} 张，超过每设备 10 张上限`,
          'static', undefined, files.map(file => `asset:${file}`));
      else a.checked('AG-INFO-02:image-count', files.map(file => `asset:${file}`), false,
        `${label}截图 ${files.length} 张，符合每设备 3–10 张的数量要求`);
    }
    a.gap('截图内容（功能一致性、个人信息、第三方元素、机型外观）需要视觉复核或人工核验');
  } else if (appFile) {
    a.needed('AG-INFO-02:image-count', appFile ? [a.ref(appFile)] : [], '未提供应用截图，无法核对每设备 3–10 张不同内容的要求',
      '提供 AGC 提交截图或截图目录后重新检查');
    a.needed('AG-INFO-02:image-spec', appFile ? [a.ref(appFile)] : [], '未提供截图，无法核对分辨率、比例与文件大小',
      '提供手机 1080×1920、平板 1920×1280、电脑 1920×1080 的截图后重新检查');
  }
  const icons = a.input.icons;
  if (icons?.app && icons.submission && icons.recent.length) {
    const items = [icons.app, icons.submission, ...icons.recent], refs = items.map(i => `asset:${i.file}`);
    if (items.every(i => ['png', 'jpeg', 'svg'].includes(i.format))) {
      a.checked('AG-FL-07:icon-bytes', refs, false, '所提供应用、提交与最近任务图标的文件字节一致；实际渲染另验');
      if (items.some(i => i.contentHash !== icons.app!.contentHash))
        a.add('AG-FL-07:icon-bytes', appFile, '应用、提交或最近任务图标的文件字节不同；实际视觉一致性仍需人工核验', 'metadata');
    }
    a.gap('图标实际渲染与最近任务外观需人工/设备核验；相同文件字节不证明提审通过');
  }
}
