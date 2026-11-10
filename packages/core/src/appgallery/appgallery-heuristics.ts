import type { AppGalleryAnalysis } from './appgallery-analysis.js';

export function checkAppGalleryHeuristics(a: AppGalleryAnalysis) {
  const f = a.data.features, corpus = a.corpus(), appFile = a.file('AppScope/app.json5'), app = a.json(appFile)?.app;
  const atomicLogin = app?.bundleType === 'atomicService' && f.hasLogin === true;
  const candidates: [string, boolean, RegExp][] = [
    ['AG-35-01:keywords', f.singlePage === true, /计算器|时钟|天气|手电筒|指南针|镜子|日历|计时|备忘录/],
    ['AG-35-02:static-content', f.singlePage === true, /信息介绍|生活指南|法律案例|书籍推荐|诗词|菜谱/],
    ['AG-35-03:prank', f.singlePage === true, /恶作剧|屏幕破裂|屏幕鬼魂|模拟打嗝/],
    ['AG-35-05:directory', f.singlePage === true, /企业黄页|公司介绍|企业介绍/],
    ['AG-35-06:ads', f.hasAds === true, /广告推广|推广内容/],
    ['AG-35-07:reservation', f.singlePage === true, /预约/],
    ['AG-35-08:notes', f.singlePage === true, /对自己说|自我话语/],
    ['AG-35-09:fiction', f.singlePage === true, /虚构|幻想/],
    ['AG-37-01:category-keywords', true, /敲木鱼|大小写转换|随机选择|简易记账|简易记事本|智能遥控|助眠|证件照|色彩助手|手持弹幕|播放器/],
    ['AG-UR-05:invite-text', true, /邀请码|推荐码/],
    ['AG-UR-04:renewal-text', true, /自动续费|订阅/],
    ['AG-PR-04:consent-text', true, /登录即同意|默认同意|默认勾选/]
  ];
  for (const [id, applicable, pattern] of candidates) {
    const source = a.matching(pattern);
    if (applicable && source) a.add(id, source, '文本与结构命中审核关注线索，业务深度及交互仍需复核');
  }
  if (f.webOnly === true) a.add('AG-35-04:web-container', a.file(f.pageFiles[0]), '入口页面存在 Web 容器，不能据此证明功能单一');
  const needs: [string, boolean, RegExp, string][] = [
    ['AG-UR-02:report-text', f.hasIm === true || f.hasLive === true || f.hasGenerativeAi === true || /未成年.*教育/.test(corpus),
      /举报|投诉/, '相关服务中未匹配“举报/投诉”字样；反馈不等价，动态入口另验'],
    ['AG-UR-03:trial-text', f.hasPayment === true, /免费体验|免费预览|试用|体验次数|体验时长/, '付费线索存在，未匹配免费体验字样'],
    ['AG-UR-07:support-text', f.hasPayment === true, /在线客服|客服电话|客服邮箱|客服微信|客服QQ|客服微博/i, '支付线索存在，未匹配有效客服方式字样'],
    ['AG-UR-10:real-name', f.hasIm === true || f.hasUgC === true || f.hasGenerativeAi === true,
      /实名|手机号认证/, '信息发布/通信/生成内容存在，实名流程需核验'],
    ['AG-INFO-05:disclaimer', f.hasHealthMeasurement === true || f.hasAccelerator === true || f.hasPluginOrWifiOrRemote === true,
      /仅供参考|勿用于自行诊断|合法内容|无翻墙|适用范围|硬件前提/, '专业或硬件能力线索存在，未匹配适用提示'],
    ['AG-FL-03:account', f.hasThirdPartyLogin === true || atomicLogin, /华为账号|华为帐号/,
      atomicLogin ? '元服务登录线索存在，华为账号体系的接线和可用性需核验' : '第三方登录线索存在，华为账号接线和可用性需核验'],
    ['AG-FL-05:ad-close', f.hasAds === true, /关闭广告|跳过广告/, '广告线索存在，未匹配一键关闭入口'],
    ['AG-PR-07:notice-text', f.hasLogin === true, /隐私政策|隐私协议/, '登录线索存在，未匹配隐私阅读提示']
  ];
  for (const [id, applicable, pattern, message] of needs) if (applicable) {
    const triggers: Record<string, string[]> = {
      'AG-UR-02:report-text': ['hasIm', 'hasLive', 'hasGenerativeAi'],
      'AG-UR-03:trial-text': ['hasPayment'], 'AG-UR-07:support-text': ['hasPayment'],
      'AG-UR-10:real-name': ['hasIm', 'hasUgC', 'hasGenerativeAi'],
      'AG-INFO-05:disclaimer': ['hasHealthMeasurement', 'hasAccelerator', 'hasPluginOrWifiOrRemote'],
      'AG-FL-03:account': ['hasThirdPartyLogin'], 'AG-FL-05:ad-close': ['hasAds'],
      'AG-PR-07:notice-text': ['hasLogin']
    };
    const refs = a.featureRefs(...triggers[id]);
    if (id === 'AG-FL-03:account' && atomicLogin) refs.push(...a.featureRefs('hasLogin'), a.ref(appFile!));
    const education = a.matching(/未成年.*教育/);
    if (!refs.length && education) refs.push(a.ref(education));
    const matched = a.matching(pattern);
    if (matched) a.checked(id, [...refs, a.ref(matched)], false, '已在当前项目文本中匹配相关提示字样；入口可用性及实际流程需人工复核');
    else a.needed(id, refs, message);
  }
  if (f.hasLogin === true && !(a.input.metadata?.submission as { testAccount?: unknown } | undefined)?.testAccount)
    a.needed('AG-UR-01:test-access', a.featureRefs('hasLogin'), '项目存在登录线索，尚未提供审核访问方式的核验记录',
      '核验审核人员是否可访问登录后的功能；需要时提供测试账号或演示录屏，材料中只记录提供状态，不保存凭据');
  if (f.hasGenerativeAi === true && !(a.input.metadata?.submission as { aiDeclaration?: unknown } | undefined)?.aiDeclaration)
    a.needed('AG-FL-06:qualification-list', a.featureRefs('hasGenerativeAi'), '项目存在生成内容线索，缺少适用资质与内容标识的核验记录');
  const policyDescription = (a.input.metadata?.submission as { description?: unknown } | undefined)?.description;
  if (typeof policyDescription === 'string') {
    for (const id of ['AG-UR-09:claims', 'AG-INFO-01:claims']) {
      a.checked(id, ['supplied:metadata']);
      if (/数据恢复|WiFi.*加速|乘车码|信号增强|清理|省电/i.test(policyDescription))
        a.add(id, undefined, '提交描述包含效果或能力承诺，应核对实现、范围、申诉与退款');
    }
    if (/(?:\+?86[ -]?)?1[3-9]\d{9}|\d{17}[\dXx]/.test(policyDescription))
      a.add('AG-INFO-08:pii-text', undefined, '提交描述存在手机号或证件号格式候选（已脱敏）；无法认证是否真实个人信息');
    else a.checked('AG-INFO-08:pii-text', ['supplied:metadata']);
  }
  const reference = a.input.referenceDate ?? new Date().toISOString().slice(0, 10);
  for (const file of a.ast.files) {
    const literals = a.literals.get(file.file) ?? '';
    if (!/资讯|新闻/.test(literals)) continue;
    const dates = literals.match(/\b20\d{2}-\d{2}-\d{2}\b/g) ?? [];
    a.checked('AG-35-10:dates', [a.ref(file)]);
    if (dates.length && dates.every(date => Date.parse(reference) - Date.parse(date) > 180 * 86400000))
      a.add('AG-35-10:dates', file, '资讯日期线索距参考日超过内部 180 天复核阈值；此阈值不是审核标准');
  }
  for (const { snapshot, ast } of a.ast.sources) {
    const imports = a.ast.imports(ast), k = a.ast.parser!.SyntaxKind;
    a.ast.walk(ast, node => {
      if (node.kind !== k.CallExpression) return;
      const api = a.ast.api(node, imports);
      if (!api || !/LocationKit|CameraKit|deviceInfo|requestPermissions/.test(api)) return;
      let parent = node.parent, startup = false;
      while (parent) { if (['onCreate', 'aboutToAppear', 'onWindowStageCreate'].includes(parent.name?.text)) startup = true; parent = parent.parent; }
      if (startup) a.add('AG-PR-01:startup-call', snapshot, '启动生命周期发现敏感能力调用入口；同意前后的实际时序未证明',
        'heuristic', { start: node.getStart(), end: node.getEnd() });
      if (startup && /requestPermissions/.test(api)) a.add('AG-PR-08:startup-request', snapshot, '启动路径存在权限请求线索，拒绝后重启行为需设备复验');
    });
  }
  if (f.hasNetwork === true || f.webOnly === true) a.add('AG-FL-02:network',
    a.ast.files.find(file => a.featureRefs('hasNetwork').includes(a.ref(file))) ?? a.file(f.pageFiles[0]),
    '发现联网能力线索；广告、账号验证、政策托管例外及实际联网用途需复核');
  if (typeof app?.icon === 'string' && /app_icon|startIcon|layered_image|default/i.test(app.icon))
    a.add('AG-INFO-07:template-icon', a.file('AppScope/app.json5'), '应用图标引用存在模板名称线索；不能证明图像相似');
  const portfolio = a.input.portfolio as { apps?: { name?: string; developerName?: string; features?: string[] }[] } | undefined;
  if (portfolio?.apps) {
    if (!Array.isArray(portfolio.apps) || portfolio.apps.length > 200) throw Error('APPGALLERY_PORTFOLIO');
    for (const [id, pattern] of [['AG-36-01:portfolio', /倒计时|春节|端午|中秋/],
      ['AG-36-02:portfolio', /养殖|草鱼|海蜇|鲫鱼/], ['AG-36-03:portfolio', /超市|便利店|商店/]] as const) {
      const matches = portfolio.apps.filter(item => typeof item.name === 'string' && pattern.test(item.name));
      if (!matches.length) continue;
      a.checked(id, ['supplied:portfolio'], false, '所提供清单存在此类应用，未匹配同主体重复场景；功能相似度另验');
      if (matches.some((item, i) => item.developerName && matches.slice(i + 1).some(other =>
        other.developerName === item.developerName))) a.add(id, undefined, '用户清单存在同主体相似场景应用，功能差异需人工比较', 'metadata');
    }
  }
}
