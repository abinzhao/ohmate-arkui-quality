import type { AppGalleryAnalysis } from './appgallery-analysis.js';

export function inventoryAppGallery(a: AppGalleryAnalysis) {
  const f = a.data.features;
  for (const file of a.ast.files.filter(s => s.file.endsWith('oh-package.json5'))) {
    const value = a.json(file);
    if (value) f.dependencies.push(...Object.keys({ ...value.dependencies, ...value.devDependencies }));
  }
  f.dependencies = [...new Set(f.dependencies)];
  for (const file of a.ast.files.filter(s => s.file.endsWith('/src/main/module.json5'))) {
    const module = a.json(file)?.module;
    if (!module || !['entry', 'feature'].includes(module.type)) continue;
    const profile = typeof module.pages === 'string' ? /^\$profile:([\w-]+)$/.exec(module.pages)?.[1] : undefined;
    const base = file.file.replace(/module\.json5$/, '');
    const config = profile ? a.file(`${base}resources/base/profile/${profile}.json`) : undefined;
    const pages = a.json(config)?.src;
    if (Array.isArray(pages)) for (const page of pages) {
      if (typeof page !== 'string' || page.split('/').includes('..')) { a.gap('页面路由无效'); continue; }
      const source = `${base}ets/${page}.ets`;
      if (a.file(source)) f.pageFiles.push(source); else a.gap(`${source}: 配置页面未读取`);
    } else a.gap(`${file.file}: 页面路由未取得`);
  }
  f.pageFiles = [...new Set(f.pageFiles)]; f.pages = f.pageFiles.length;
  f.rootComponents = [...new Set(f.pageFiles.flatMap(file => a.components.get(file) ?? []))];
  f.singlePage = f.pages ? f.pages === 1 : null;
  f.webOnly = f.pages && f.pageFiles.every(p => a.components.has(p)) ?
    f.pageFiles.every(p => a.components.get(p)?.includes('Web')) ? true : null : null;
  const routes: Record<string, RegExp> = {
    hasNetwork: /@kit\.(NetworkKit|RemoteCommunicationKit|ArkWeb)|@ohos\.net\./,
    hasLocalOnlyStorage: /@kit\.ArkData|@ohos\.data\./, hasHuaweiAccount: /@kit\.AccountKit/,
    hasPayment: /@kit\.(PaymentKit|IAPKit)|支付|购买|提现/, hasSubscription: /自动续费|会员订阅|订阅服务|购买会员|会员套餐/i,
    hasLogin: /登录|login/i, hasRegister: /注册账号|账号注册|用户注册|registerUser|registerAccount/i, hasInviteCode: /邀请码|推荐码/,
    hasCustomerService: /在线客服|客服电话|客服邮箱|客服微信|客服QQ|客服微博/i,
    hasReportEntry: /举报|投诉/, hasIm: /即时通讯|聊天|婚恋|陪玩|求职|招聘/,
    hasLive: /直播/, hasUgC: /发布内容|发表|上传内容/, hasGenerativeAi: /生成式|深度合成|AI生成|文生图|文生视频|生成内容/i,
    hasAiContentLabel: /AI生成|人工智能生成|合成内容/i,
    hasRealNameVerification: /实名认证|实名核验|手机号认证/, hasThirdPartyLogin: /微信登录|QQ登录|支付宝登录/i,
    hasAds: /@kit\.AdsKit|广告/, hasAdCloseEntry: /关闭广告|跳过广告/,
    hasHealthMeasurement: /血压|血氧|心率/, hasDisclaimer: /仅供参考|勿用于自行诊断|适用范围|硬件前提/,
    hasAccelerator: /加速器|网络加速/, hasPluginOrWifiOrRemote: /插件应用|WiFi遥控|遥控器|红外遥控|硬件插件/i, hasGameEngine: /游戏|cocos|unity|godot/i,
    hasStaticContent: /生活指南|诗词|法律案例|书籍推荐|菜谱/
  };
  for (const [name, pattern] of Object.entries(routes)) a.feature(name, a.ast.files.filter(file =>
    pattern.test(a.literals.get(file.file) ?? '') ||
    (/\.(ets|ts)$/.test(file.file) && a.ast.sources.some(s => s.snapshot.file === file.file) &&
      [...a.ast.imports(a.ast.sources.find(s => s.snapshot.file === file.file)!.ast).values()].some(origin => pattern.test(origin)))));
  a.feature('hasTestAccountMetadata', a.input.metadata?.submission &&
    (a.input.metadata.submission as Record<string, unknown>).testAccount ? [a.ast.files[0]].filter(Boolean) : []);
}
