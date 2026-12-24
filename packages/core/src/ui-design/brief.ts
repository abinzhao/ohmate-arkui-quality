import { HARMONY_DESIGN_SYSTEM, harmonyDevice } from '../design-system/index.js';
import type { UiDesignBriefAssessment, UiDesignOptions } from './types.js';

const FIELD_LABELS: Record<UiDesignBriefAssessment['missing'][number], string> = {
  product: '产品/场景', target: '目标用户', devices: '支持设备', pageType: '页面类型',
  task: '核心任务或操作', content: '关键内容或数据', pages: '页面清单或流程', style: '风格/主题',
  constraints: '约束'
};
const FIELD_LABELS_EN: Record<UiDesignBriefAssessment['missing'][number], string> = {
  product: 'product/scenario', target: 'target users', devices: 'supported devices', pageType: 'page type',
  task: 'core task', content: 'key content', pages: 'page list or flow', style: 'style/theme',
  constraints: 'constraints'
};

const STYLE_LABELS: Record<UiDesignOptions['style'], { zh: string; en: string }> = {
  native: { zh: '原生简洁', en: 'Native' }, spatial: { zh: '空间层次', en: 'Spatial' },
  professional: { zh: '专业工具', en: 'Professional' }, immersive: { zh: '沉浸深色', en: 'Immersive' }
};
const THEME_LABELS: Record<UiDesignOptions['theme'], { zh: string; en: string }> = {
  system: { zh: '跟随系统', en: 'System' }, light: { zh: '浅色', en: 'Light' }, dark: { zh: '深色', en: 'Dark' }
};

function english(options: UiDesignOptions): boolean { return options.locale === 'en'; }
function labels(options: UiDesignOptions) { return english(options) ? FIELD_LABELS_EN : FIELD_LABELS; }

function devicesOf(options: UiDesignOptions): UiDesignOptions['devices'] {
  return options.devices?.length ? options.devices : options.device ? [options.device] : ['phone'];
}

function deviceSummary(options: UiDesignOptions): string {
  const locale = english(options) ? 'en' : 'zh';
  const selected = devicesOf(options).map(id => harmonyDevice(id).label[locale]).join(' + ');
  const all = HARMONY_DESIGN_SYSTEM.devices.map(device => device.label[locale]).join(' / ');
  return english(options)
    ? `${all} (multi-select; current: ${selected || 'none'})`
    : `${all}（可多选；当前：${selected || '未选择'}）`;
}

/** User-facing fill-in template. It is a guide, not a required schema. */
export function uiDesignBriefTemplate(options: UiDesignOptions): string {
  const en = english(options);
  const pageHint = options.scope === 'suite'
    ? (en ? 'Full flow: describe each page name, goal, key content, key actions and order'
      : '整套：请逐页描述页面名称、目标、核心内容、关键操作和页面顺序')
    : options.scope === 'single'
      ? (en ? 'Single page: describe the page name, goal, key content and key actions'
        : '单页：请描述页面名称、目标、核心内容、关键操作')
      : (en ? 'Single page or full flow: describe the page name, goal, key content and key actions; list the page order for a complete app'
        : '单页或整套：请描述页面名称、目标、核心内容、关键操作；如果是完整应用，请列出页面顺序');
  if (en) {
    return [
      '[Product/Scenario] e.g. store device management',
      '[Target users] e.g. store managers',
      `[Supported devices] ${deviceSummary(options)}`,
      `[Page description] ${pageHint}`,
      `[Style/Theme] ${STYLE_LABELS[options.style].en}; ${THEME_LABELS[options.theme].en}`,
      '[Constraints] e.g. brand elements to keep, pages to avoid, sample-data only'
    ].join('\n');
  }
  return [
    '【产品/场景】例如：门店设备管理',
    '【目标用户】例如：门店店长',
    `【支持设备】${deviceSummary(options)}`,
    `【页面描述】${pageHint}`,
    `【风格/主题】${STYLE_LABELS[options.style].zh}；${THEME_LABELS[options.theme].zh}`,
    '【约束】例如：必须保留的品牌元素、不要出现的页面、数据仅作示例等'
  ].join('\n');
}

function lineValue(text: string, zhField: string, enField: string): string {
  const match = new RegExp(`(?:【${zhField}】|\\[${enField.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\])([^\\n]*)`).exec(text);
  if (!match) return '';
  const value = match[1].trim();
  return /^(例如|例|如|请|单页：|整套：|单页或整套：|e\.g\.|single page:|full flow:|single page or full flow:)/i.test(value) ? '' : value;
}

function hasPageHints(text: string): boolean {
  const names = text.match(/首页|列表|详情|表单|仪表盘|工作台|设置|个人中心|我的|引导|登录|注册|订单|购物车|消息|通知|搜索|结果|编辑|创建|发布|统计|分析|看板|日历|任务|设备|告警|门店|课程|商品|客户|员工|审批|报表|home|list|detail|form|dashboard|settings|profile|onboarding|login|register|order|cart|message|notification|search|result|edit|create|publish|analytics|calendar|task|device|alert|store|course|product|customer|employee|approval|report/gi) ?? [];
  return new Set(names.map(value => value.toLowerCase())).size >= 2 ||
    /整套|全流程|多页|页面流程|首页.*列表|列表.*详情|详情.*设置|→|->|full flow|multi-page|page flow|home.*list|list.*detail|detail.*settings/i.test(text);
}

function explicitPageList(text: string): string[] {
  const match = /(?:【页面描述】|\[Page description\])([\s\S]*?)(?=\n【|\n\[|$)/i.exec(text);
  if (!match) return [];
  return match[1].split(/[、,，/→>]|\n/).map(value => value.trim())
    .filter(value => value.length >= 2 && !/^(例如|请|单页|整套|单页或整套|e\.g\.|single page|full flow)/i.test(value));
}

export function explicitSinglePageRequest(text: string): boolean {
  return /(?:只(?:做|设计|生成|要)|仅(?:做|设计|生成|限)|(?:做|设计|生成))\s*(?:单页|一页|1\s*页)|仅此一页|\b(?:single page only|only (?:one|a single) page|design (?:one|a single) page)\b/i.test(text);
}

/**
 * Deterministic brief check. Free-form app descriptions are accepted when they
 * contain enough product, audience, task and content signal; the agent plans
 * the page set itself instead of forcing the user to fill every template line.
 */
export function assessUiDesignBrief(brief: string, options: UiDesignOptions): UiDesignBriefAssessment {
  const text = brief.trim();
  const templateMode = /【产品\/场景】|【目标用户】|【支持设备】|【页面描述】|\[Product\/Scenario\]|\[Target users\]|\[Supported devices\]|\[Page description\]/i.test(text);
  const missing: UiDesignBriefAssessment['missing'] = [];
  const product = lineValue(text, '产品/场景', 'Product/Scenario');
  const target = lineValue(text, '目标用户', 'Target users');
  const pageDescription = lineValue(text, '页面描述', 'Page description');
  const body = templateMode
    ? text.replace(/【[^】]+】[^\n]*/g, '').replace(/\[[^\]]+\][^\n]*/g, '').trim()
    : text;
  const detail = templateMode ? `${pageDescription}\n${body}` : text;
  const productPattern = /产品|场景|应用|平台|系统|门店|设备|订单|课程|商城|工具|管理|服务|工作台|看板|为.{0,12}(设计|打造)|product|app|application|platform|system|store|device|order|course|shop|tool|service|dashboard|for .{0,24}(design|build)/i;
  const targetPattern = /用户|面向|场景|目标|店长|员工|客户|开发者|学生|管理员|人群|为.{0,12}(设计|打造)|user|manager|admin|developer|student|customer|staff|audience|for .{0,24}(design|build)/i;
  const pageTypePattern = /首页|列表|详情|表单|仪表盘|设置|引导|工作台|个人中心|概览|登录|注册|home|list|detail|form|dashboard|settings|onboarding|profile|login|register/i;
  const taskPattern = /登录|注册|管理|查看|创建|编辑|筛选|搜索|下单|预约|记录|处理|监控|配置|设置|提交|浏览|选择|完成|追踪|分析|购买|log.?in|sign.?in|register|manage|view|create|edit|filter|search|order|book|record|handle|monitor|configure|submit|browse|select|complete|track|analy/i;
  const contentPattern = /列表|卡片|详情|表单|图表|状态|数据|告警|订单|设备|消息|任务|内容|入口|按钮|导航|页|指标|时间线|商品|客户|员工|课程|list|card|detail|form|chart|status|data|alert|order|device|message|task|content|entry|button|navigation|page|metric|timeline|product|customer|employee|course/i;
  const hasProduct = templateMode ? !!product || productPattern.test(body) : text.length >= 12 && productPattern.test(text);
  if (!hasProduct) missing.push('product');
  const hasTarget = templateMode ? !!target || targetPattern.test(body) : targetPattern.test(text);
  if (!hasTarget) missing.push('target');
  if (!devicesOf(options).length) missing.push('devices');
  if (options.pageType === 'auto' && !pageTypePattern.test(detail) && !hasPageHints(detail)) missing.push('pageType');
  if (!taskPattern.test(detail)) missing.push('task');
  if (!contentPattern.test(detail)) missing.push('content');
  if (templateMode && !pageDescription && !hasPageHints(detail)) missing.push('pages');
  const scope = options.scope ?? 'auto';
  const inferredScope: 'single' | 'suite' = scope === 'suite' ? 'suite' :
    scope === 'single' || explicitSinglePageRequest(detail) ? 'single' : hasPageHints(detail) ? 'suite' : 'single';
  if (inferredScope === 'suite' && templateMode && !pageDescription) {
    const pages = explicitPageList(text);
    if (pages.length < 2 && !hasPageHints(detail)) missing.push('pages');
  }
  const complete = text.length >= 16 && missing.length === 0;
  const fieldLabels = labels(options);
  const names = [...new Set(missing)].map(value => fieldLabels[value]);
  const guidance = complete ? '' : missing.length
    ? (english(options)
      ? `Still needed: ${names.join(', ')}. You can also describe the app directly and I will plan the pages.`
      : `还需要补充：${names.join('、')}。也可以直接描述应用，我会自行规划页面。`)
    : '';
  return { complete, mode: templateMode ? 'template' : 'freeform', missing, guidance,
    template: uiDesignBriefTemplate(options), inferredScope };
}

export { FIELD_LABELS };
