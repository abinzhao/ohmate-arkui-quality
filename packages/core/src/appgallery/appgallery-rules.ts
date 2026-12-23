import sources from '../../resources/official/appgallery/sources.json' with { type: 'json' };
import index from '../../resources/official/appgallery/policy-index.json' with { type: 'json' };
import type { AppGalleryRule, AppGalleryDimension } from './appgallery-types.js';

export const APPGALLERY_RULE_VERSION = '2026-11-10.2';
// 本地规则快照、映射索引和官方页面更新时间分开记录。
const { guideLocators, relatedPrimarySources, ...coverage } = index;
// 每个专题项保留逐条人工核对点。自动子检查独立登记，避免把目录完整度当作判定准确率。
const groups: [string, string, AppGalleryDimension, string, string, string, string[]][] = [
  ['AG-35-01', '系统功能重复', 'value', 'value', 'System feature duplication', '提供专业能力与可感知的独特价值', ['系统功能差异', '垂直场景', '交互价值']],
  ['AG-35-02', '有限信息罗列', 'value', 'value', 'Limited information listing', '丰富差异化内容、交互与闭环体验', ['内容差异', '交互闭环']],
  ['AG-35-03', '单一恶作剧界面', 'value', 'value', 'Single prank screen', '增强场景、类型与互动创新', ['场景类型', '互动创新']],
  ['AG-35-04', '单一 H5 或 Web 页面', 'value', 'value', 'Single H5 or Web page', '核对 Web 内容的复合服务与用户价值', ['内容广度', '服务闭环', '价值']],
  ['AG-35-05', '仅企业黄页无用户服务', 'value', 'value', 'Business directory without services', '提供实际可使用的用户服务', ['有效服务', '用户场景']],
  ['AG-35-06', '内容均为广告推广', 'value', 'value', 'Advertising only content', '删除广告推广内容并保证核心服务', ['广告占比', '核心服务']],
  ['AG-35-07', '简单预约缺少内容与预期', 'value', 'value', 'Reservation without service expectations', '明确预约内容并补齐服务闭环', ['预约内容', '服务预期', '提交闭环']],
  ['AG-35-08', '仅记录自我话语', 'value', 'value', 'Only self directed notes', '围绕核心功能提供实际使用场景', ['核心功能', '存储体验']],
  ['AG-35-09', '虚构内容无实质场景', 'value', 'value', 'Fictional content without practical scenarios', '以真实场景规划并打磨核心体验', ['真实场景', '核心体验']],
  ['AG-35-10', '资讯过时', 'value', 'value', 'Outdated news', '核对最新资讯日期并建立内容更新机制', ['内容来源', '更新机制']],
  ['AG-36-01', '多个节日倒计时拆分', 'homogeneity', 'homogeneity', 'Split holiday countdown apps', '同一应用覆盖多节日并提供差异化体验', ['开发主体', '节日拆分', '功能差异']],
  ['AG-36-02', '按物种拆分相似应用', 'homogeneity', 'homogeneity', 'Split species apps', '覆盖多物种场景，避免重复拆分', ['开发主体', '物种拆分', '功能差异']],
  ['AG-36-03', '相似线下商品应用', 'homogeneity', 'homogeneity', 'Similar local commerce apps', '明确真实需求、功能创新与服务深度', ['开发主体', '商店拆分', '服务差异']],
  ['AG-37-01', '饱和应用类别', 'homogeneity', 'homogeneity', 'Saturated app category', '人工核对当前市场与持续差异化价值', ['市场现状', '差异化价值']],
  ['AG-UR-01', '登录通道与测试账号', 'user-rights', 'user-rights', 'Login and test access', '开放注册或提供有效测试账号；VIP、设备和内网场景补演示录屏', ['注册通道', '测试账号可用', 'VIP覆盖', '设备内网录屏']],
  ['AG-UR-02', '举报与投诉入口', 'user-rights', 'user-rights', 'Report and complaint entry', '相关模块显著提供“举报”或“投诉”，反馈不等价', ['适用服务', '举报可达', '举报处理']],
  ['AG-UR-03', '付费主功能无体验', 'user-rights', 'user-rights', 'No free trial for paid core features', '提供次数、时长或免费预览体验', ['主功能付费', '体验可用']],
  ['AG-UR-04', '自动续费权益', 'user-rights', 'user-rights', 'Automatic renewal rights', '独立协议、主动同意、清晰费用与购买支付二次确认', ['独立协议链接', '主动同意', '费用变化', '购买确认', '支付确认']],
  ['AG-UR-05', '强制邀请码', 'user-rights', 'user-rights', 'Mandatory invitation code', '允许跳过并明示选填，主要功能不得强制', ['登录选填', '选填提示', '主功能非强制']],
  ['AG-UR-06', '展示主体与提交不一致', 'user-rights', 'user-rights', 'Displayed identity differs from submission', '逐页核对名称、主体、图标，合理差异在提审备注说明', ['协议主体', '页面名称', '页面图标', '提审备注']],
  ['AG-UR-07', '支付场景缺客服', 'user-rights', 'user-rights', 'Payment without customer support', '提供显著且可用的客服联系方式，意见反馈和政策联系方式不等价', ['支付场景', '客服可达', '联系方式有效']],
  ['AG-UR-08', '提交与安装名称图标不一致', 'user-rights', 'user-rights', 'Submission and installed identity mismatch', '名称图标变化时同步素材与包配置', ['名称素材比对', '桌面图标真机']],
  ['AG-UR-09', '宣传未实现功能', 'user-rights', 'user-rights', 'Unimplemented advertised features', '宣传与实际一致，明确恢复范围并提供申诉退款', ['能力实现', '恢复范围', '申诉', '退款']],
  ['AG-UR-10', '发布通信生成前无实名', 'user-rights', 'user-rights', 'No identity verification before publishing', '手机号、身份证或已认证第三方账号核验后提供相关服务', ['实名方式', '发布前时序']],
  ['AG-INFO-01', '素材与功能不符', 'app-info', 'app-info', 'Store information differs from features', '同步介绍、简介、版本特性、截图视频、分类标签、语言和分级', ['介绍简介', '版本特性', '截图视频', '分类标签', '语言分级']],
  ['AG-INFO-02', '截图规范', 'assets', 'app-info', 'Screenshot requirements', '核对当前 AGC 视觉素材规范及第三方元素和不当内容', ['格式尺寸', '三方元素', '不当内容', '手机外观']],
  ['AG-INFO-03', '名称广义缺少辨识', 'app-info', 'app-info', 'Generic app name', '使用可辨识的品牌、用途与特色', ['名称辨识', '名称权利']],
  ['AG-INFO-04', '应用分类标签不符', 'app-info', 'app-info', 'Incorrect app category and tags', '按真实功能选分类，游戏不得选应用分类', ['分类标签', '游戏归类']],
  ['AG-INFO-05', '专业或硬件提示语', 'app-info', 'app-info', 'Missing medical or hardware disclaimers', '医疗注明非诊断；加速注明合法内容无翻墙；插件 WiFi 遥控说明适用范围硬件前提', ['医疗提示', '加速提示', '硬件前提']],
  ['AG-INFO-06', '元服务分类标签不符', 'app-info', 'app-info', 'Incorrect atomic service category', '核对元服务分类、标签及资质', ['元服务分类', '标签资质']],
  ['AG-INFO-07', '系统或相似图标', 'assets', 'app-info', 'System or similar icon', '设计品牌图标并人工比较系统图标', ['系统相似', '品牌辨识']],
  ['AG-INFO-08', '素材含个人身份信息', 'assets', 'app-info', 'Personal data in store assets', '提交前逐项检查素材文本和截图，保护个人信息', ['文本真实性', '截图个人信息']],
  ['AG-INFO-09', '元服务主体与履约方', 'app-info', 'app-info', 'Atomic service provider identity', '补授权、商标或同一主体证明；商户材料逐项核对', ['履约主体', '授权商标', '同主体证明', '营业执照门头商户表']],
  ['AG-PR-01', '同意前收集信息权限', 'privacy', 'privacy', 'Data access before privacy consent', '应用及 SDK 只在同意后触发个人信息与权限获取', ['首次启动日志', 'SDK调用栈', '同意时序']],
  ['AG-PR-02', '权限场景与最小化', 'privacy', 'privacy', 'Permission necessity and declarations', '按 SDK 授权类型声明用途场景，复核业务必要性', ['业务必要性', '场景有效', '高危后台权限']],
  ['AG-PR-03', '隐私标签缺失', 'privacy', 'privacy', 'Missing privacy labels', '在 AGC 录入实际收集类型、场景与目的', ['实际收集', '标签完整']],
  ['AG-PR-04', '隐私主动同意', 'privacy', 'privacy', 'Explicit privacy consent', '提供拒绝与主动同意，禁止默认勾选或登录即同意', ['未默认勾选', '拒绝选项', '主动同意']],
  ['AG-PR-05', '隐私政策完整性', 'privacy', 'privacy', 'Privacy policy completeness', '明示类型、目的、方式、范围及静默后台处理', ['信息类型', '处理目的', '处理方式', '处理范围', '静默后台']],
  ['AG-PR-06', '政策开发者应用身份', 'privacy', 'privacy', 'Privacy policy developer and app identity', '政策包含 AGC 开发主体与应用名称；工程 vendor 不是法律主体', ['法律主体真实性']],
  ['AG-PR-07', '首次启动阅读提示', 'privacy', 'privacy', 'Initial privacy policy notice', '首次启动或登录显著提示阅读且链接可打开', ['首次提示', '链接可达']],
  ['AG-PR-08', '拒绝后反复索权', 'privacy', 'privacy', 'Repeated permission requests after denial', '拒绝后不重复索取无关权限，逐场景复验', ['拒绝重启', '无关场景']],
  ['AG-FL-01', '备案校验', 'release', 'release', 'App filing validation', '核对名称包名主体大陆服务器；备案通过后等待一个工作日', ['备案名称包名', '主体服务器', '备案生效']],
  ['AG-FL-02', '单机 APP 声明', 'release', 'release', 'Standalone app declaration', '完全离线或仅广告、登录验证、政策托管联网可声明；其他联网不可', ['核心功能离线', '广告例外', '登录例外', '政策例外', '其他联网']],
  ['AG-FL-03', '华为账号要求', 'release', 'release', 'Huawei account requirement', '第三方登录提供华为账号；元服务账号体系使用华为账号', ['第三方登录', '华为账号可用', '元服务账号']],
  ['AG-FL-04', '名称相似与侵权', 'app-info', 'release', 'Similar names and infringement', '人工核对名称图标内容的相似、占用与权利', ['名称唯一', '人工相似', '侵权']],
  ['AG-FL-05', '广告权益', 'user-rights', 'release', 'Advertising rights', '不频繁、不强装捆绑、一键明显关闭、不强制误导诱导点击', ['频率', '强制安装', '捆绑下载', '一键关闭', '明显标志', '误导点击']],
  ['AG-FL-06', '生成合成 AI 资质', 'release', 'release', 'Generative AI qualifications', '核对显式标识截图或说明函、算法备案、合作协议、安全评估报告及提交结果', ['显式标识', '算法备案截图', '合作协议', '安全评估', '提交结果']],
  ['AG-FL-07', '提交桌面最近任务图标', 'assets', 'release', 'Store desktop and mission icons', '三者完全一致；启动页图标不能代替最近任务图标', ['桌面渲染', '最近任务渲染', '非默认图标']],
  ['AG-FL-08', '发布可搜索条件', 'release', 'release', 'Store search availability', '核对 HarmonyOS 5+、设备 API 范围、发布类型与定时上架', ['系统版本', 'API范围', '发布设备', '上架时间', 'IPv6']]
];
export const APPGALLERY_POLICY_COVERAGE = { ...coverage,
  verifiedRuleCount: groups.filter(([id]) => Object.hasOwn(guideLocators, id)).length, totalRules: groups.length };
export const APPGALLERY_AUTO_CHECKS: Record<string, [string, AppGalleryRule['detector']][]> = {
  'AG-35-01': [['keywords', 'heuristic']], 'AG-35-02': [['static-content', 'heuristic']],
  'AG-35-03': [['prank', 'heuristic']], 'AG-35-04': [['web-container', 'heuristic']],
  'AG-35-05': [['directory', 'heuristic']], 'AG-35-06': [['ads', 'heuristic']],
  'AG-35-07': [['reservation', 'heuristic']], 'AG-35-08': [['notes', 'heuristic']],
  'AG-35-09': [['fiction', 'heuristic']], 'AG-35-10': [['dates', 'heuristic']],
  'AG-36-01': [['portfolio', 'metadata']], 'AG-36-02': [['portfolio', 'metadata']], 'AG-36-03': [['portfolio', 'metadata']],
  'AG-37-01': [['category-keywords', 'heuristic']], 'AG-UR-01': [['test-access', 'metadata']],
  'AG-UR-02': [['report-text', 'heuristic']], 'AG-UR-03': [['trial-text', 'heuristic']],
  'AG-UR-04': [['renewal-text', 'heuristic']], 'AG-UR-05': [['invite-text', 'heuristic']],
  'AG-UR-06': [['identity-text', 'metadata']], 'AG-UR-07': [['support-text', 'heuristic']],
  'AG-UR-08': [['submission-identity', 'metadata']], 'AG-UR-09': [['claims', 'heuristic']],
  'AG-UR-10': [['real-name', 'heuristic']], 'AG-INFO-01': [['claims', 'heuristic'], ['vision-claims', 'ai']],
  'AG-INFO-02': [['image-header', 'static'], ['image-spec', 'static'], ['image-count', 'static'], ['image-duplicate', 'static'], ['image-content', 'ai']],
  'AG-INFO-03': [['generic-name', 'heuristic'], ['name-length', 'static'], ['name-special', 'static'], ['name-price', 'heuristic']],
  'AG-INFO-04': [['category', 'metadata']], 'AG-INFO-05': [['disclaimer', 'heuristic']],
  'AG-INFO-06': [['atomic-category', 'metadata']], 'AG-INFO-07': [['template-icon', 'heuristic'], ['icon-reference', 'static']],
  'AG-INFO-08': [['pii-text', 'heuristic'], ['vision-pii', 'ai']], 'AG-INFO-09': [['provider', 'metadata']],
  'AG-PR-01': [['startup-call', 'heuristic'], ['consent-gate', 'heuristic']], 'AG-PR-02': [['declaration', 'static'], ['permission-scene', 'static']],
  'AG-PR-03': [['labels', 'metadata']], 'AG-PR-04': [['consent-text', 'heuristic']],
  'AG-PR-05': [['policy-sections', 'heuristic']], 'AG-PR-06': [['identity', 'metadata']],
  'AG-PR-07': [['notice-text', 'heuristic']], 'AG-PR-08': [['startup-request', 'heuristic']],
  'AG-FL-01': [['filing-identity', 'metadata']], 'AG-FL-02': [['network', 'heuristic']],
  'AG-FL-03': [['account', 'heuristic']], 'AG-FL-04': [['name', 'heuristic']],
  'AG-FL-05': [['ad-close', 'heuristic'], ['ad-label', 'heuristic']], 'AG-FL-06': [['qualification-list', 'metadata']],
  'AG-FL-07': [['icon-bytes', 'metadata'], ['icon-reference', 'static']],
  'AG-FL-08': [['release-info', 'metadata'], ['artifact', 'static'], ['api-range', 'static'], ['auto-update', 'heuristic']]
};
export const APPGALLERY_RULES: AppGalleryRule[] = groups.map(([id, title, dimension, name, titleEn, suggestion, manual]) => {
  const source = sources.find(s => s.name === name);
  if (!source || !source.url || !source.acquiredAt || !/^[a-f0-9]{64}$/.test(source.textHash)) throw Error(`APPGALLERY_SOURCE: ${name}`);
  const automatic = APPGALLERY_AUTO_CHECKS[id];
  const manualIds = manual.map((_, i) => `${id}:manual-${i + 1}`);
  const locator = (guideLocators as Record<string, { clause: string; scope: string;
    source?: 'privacy-collection' | 'privacy-link' | keyof typeof relatedPrimarySources } | undefined>)[id];
  const locatorSource = locator?.source;
  const policyUrl = locatorSource === 'privacy-collection' ? index.privacyFaq[1] :
    locatorSource === 'privacy-link' ? index.privacyFaq[0] :
      locatorSource ? relatedPrimarySources[locatorSource] : index.guide;
  const policyVersion = !locator ? null : !locatorSource ? index.guideUpdatedAt :
    locatorSource === 'privacy-collection' || locatorSource === 'privacy-link' ? '2026-10-15 16:38' : null;
  const forumClause = id.startsWith('AG-35') ? '3.5' : id.startsWith('AG-36') ? '3.6' :
    id.startsWith('AG-37') ? '3.7' : id === 'AG-FL-05' ? '5' : null;
  const high = new Set(['AG-PR-01', 'AG-PR-02', 'AG-PR-03', 'AG-PR-04', 'AG-PR-05', 'AG-UR-03', 'AG-UR-04', 'AG-UR-07',
    'AG-UR-10', 'AG-FL-02', 'AG-FL-03', 'AG-FL-06', 'AG-INFO-03', 'AG-INFO-07', 'AG-INFO-08', 'AG-UR-06', 'AG-UR-08', 'AG-FL-08']);
  return { id, title, titleEn, dimension, clause: id.startsWith('AG-35') ? '3.5' : id.startsWith('AG-36') ? '3.6' :
    id.startsWith('AG-37') ? '3.7' : name, detector: automatic[0][1],
    aiEligible: automatic.some(c => c[1] === 'heuristic'), applicability: `涉及“${title}”的实际业务或提审材料；未找到线索不证明不适用`,
    checks: [...automatic.map(c => `${id}:${c[0]}`), ...manualIds],
    evidencePlan: { automatic: automatic.filter(c => c[1] !== 'metadata').map(c => `${id}:${c[0]}`),
      material: automatic.filter(c => c[1] === 'metadata').map(c => `${id}:${c[0]}`), manual: manualIds },
    severity: high.has(id) ? 'high' : id.startsWith('AG-35') || id.startsWith('AG-36') || id.startsWith('AG-37') ? 'medium' : 'low',
    blocking: ['AG-PR-01', 'AG-PR-02', 'AG-PR-04', 'AG-PR-05', 'AG-UR-10', 'AG-FL-02', 'AG-FL-03', 'AG-FL-06', 'AG-INFO-03', 'AG-FL-08'].includes(id),
    inputs: ['app-json', 'module-json', 'resources', 'ets', 'metadata', ...(name === 'privacy' ? ['privacy-policy'] : []),
      ...(dimension === 'assets' ? ['screenshots'] : []), ...(name === 'homogeneity' ? ['portfolio'] : [])],
    source: { ...source, kind: 'forum-explanation', section: `${source.title} / ${title}` },
    policy: { url: policyUrl, clause: locator?.clause ?? forumClause, version: policyVersion,
      verified: !!locator, basis: locator ? 'official-clause' : forumClause ? 'forum-reference' : 'unmapped',
      ...(locator ? { scope: locator.scope } : {}) },
    evidenceBoundary: '静态配置、文本与依赖线索不证明运行行为、材料真实性、市场状态或华为审核结论；人工项必须补现场证据',
    suggestion, suggestionEn: `Review ${titleEn.toLowerCase()} against the linked official requirements; verify behavior and submission materials.`,
  };
});
export const APPGALLERY_MANUAL_CHECKS = Object.fromEntries(groups.map(r => [r[0], r[6]])) as Record<string, string[]>;
export function appGalleryRule(id: string): AppGalleryRule {
  const rule = APPGALLERY_RULES.find(r => r.id === id);
  if (!rule) throw Error('APPGALLERY_RULE_NOT_FOUND');
  return rule;
}
export function primaryLocator(rule: AppGalleryRule) {
  const { clause, basis, verified, version, scope } = rule.policy;
  if (verified) {
    const freshness = version ? `页面更新 ${version}` : '页面更新时间未公布或未核对';
    return `官方条款 §${clause}（${freshness}）：${scope}`;
  }
  return clause ? `主政策定位 ${clause}（${basis === 'forum-reference' ? '论坛转述' : '审查索引'}，原文及版本未核验）` :
    '主政策条款未对照，版本未核验';
}
export function queryAppGalleryRules(input: { id?: string; offset?: number; limit?: number } = {}) {
  const offset = input.offset ?? 0, limit = input.limit ?? 40;
  if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) throw Error('APPGALLERY_PAGINATION');
  return { schemaVersion: 'quallens.appgallery-rules/1.0', version: APPGALLERY_RULE_VERSION,
    total: APPGALLERY_RULES.length, offset, policyCoverage: APPGALLERY_POLICY_COVERAGE,
    rules: input.id ? [appGalleryRule(input.id)] : APPGALLERY_RULES.slice(offset, offset + limit) };
}
