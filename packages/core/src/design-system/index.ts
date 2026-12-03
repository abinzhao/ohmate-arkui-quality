/**
 * Productized HarmonyOS design system.
 *
 * The design capabilities that used to live in external skill documents are
 * encoded here as project-owned tokens, device profiles, page patterns and
 * checks. UI design and design review consume this module directly; runtime
 * code never reads a skill file.
 */

export type HarmonyDevice = 'phone' | 'foldable' | 'tablet' | 'pc';
export type HarmonyFontDevice = HarmonyDevice | 'wearable' | 'tv' | 'cockpit';
export type HarmonyPageType = 'home' | 'list' | 'detail' | 'form' | 'dashboard' | 'settings' | 'onboarding';
export type HarmonyTheme = 'system' | 'light' | 'dark';
export type HarmonyStyle = 'native' | 'spatial' | 'professional' | 'immersive';
export type HarmonyLocale = 'zh-CN' | 'en';

export interface HarmonyColorRole {
  role: string;
  light: string;
  dark: string;
  usage: string;
}

export interface HarmonyTypeRole {
  role: string;
  size: number;
  lineHeight: number;
  weight: number;
  usage: string;
}

export interface HarmonySpacingToken {
  name: string;
  value: number;
  usage: string;
}

export interface HarmonyRadiusToken {
  name: string;
  value: number;
  usage: string;
}

export interface HarmonyMotionToken {
  name: string;
  duration: number;
  easing: string;
  usage: string;
}

export interface HarmonyDeviceProfile {
  id: HarmonyDevice;
  label: { zh: string; en: string };
  frame: { width: number; height: number; radius: number };
  folded?: { width: number; height: number };
  content: { maxWidth: number; margin: number; columns: number };
  navigation: 'bottom-tabs' | 'top-tabs' | 'side-bar';
  input: string[];
  safeArea: { top: number; bottom: number; left: number; right: number };
  minFontSize: number;
  notes: string;
}

export interface HarmonyPagePattern {
  pageType: HarmonyPageType;
  template: string;
  sections: string[];
  components: string[];
  states: string[];
  navigation: string;
  notes: string;
}

export interface HarmonyDesignCheck {
  id: string;
  title: string;
  dimension: string;
  severity: 'high' | 'medium' | 'low';
  description: string;
  impact: string;
  suggestion: string;
  verification: string;
  appliesTo: ('ui-design' | 'design-review')[];
  detector: 'static' | 'runtime';
  h7Rules: string[];
}

export interface HarmonyBreakpointState {
  id: string;
  label: string;
  /** 宽度阈值（vp）；高度断点使用高宽比。 */
  min?: number;
  max?: number;
  /** 高度断点的高宽比下限/上限。 */
  minRatio?: number;
  maxRatio?: number;
  usage: string;
}
export interface HarmonyBreakpointMatrix {
  source: 'WidthBreakpoint@13+ / HeightBreakpoint@13+; DevEco Studio 26 多断点预览';
  /** 5 个宽度档 + 3 个高度档，共 8 档。 */
  states: HarmonyBreakpointState[];
}
export interface HarmonyDesignSystem {
  version: string;
  colors: { roles: HarmonyColorRole[] };
  typography: { fontFamily: string; roles: HarmonyTypeRole[]; scale: number[] };
  spacing: { scale: number[]; tokens: HarmonySpacingToken[] };
  radius: { tokens: HarmonyRadiusToken[] };
  motion: { durations: number[]; easing: string; tokens: HarmonyMotionToken[]; reducedMotion: string };
  breakpoints: { compact: number; medium: number; expanded: number };
  breakpointMatrix: HarmonyBreakpointMatrix;
  touch: { minimum: number; recommended: number };
  fontMinimums: Record<HarmonyFontDevice, number>;
  devices: HarmonyDeviceProfile[];
  pages: HarmonyPagePattern[];
  components: { hds: string[]; arkui: string[]; priority: string[] };
  checks: HarmonyDesignCheck[];
}

export const HARMONY_DESIGN_SYSTEM: HarmonyDesignSystem = {
  version: 'harmonyos-design-system/1.0',
  colors: {
    roles: [
      { role: 'background', light: '#F1F3F5', dark: '#000000', usage: '页面底色' },
      { role: 'surface', light: '#FFFFFF', dark: '#1A1A1A', usage: '卡片、列表和弹层背景' },
      { role: 'surface_raised', light: '#F7F8FA', dark: '#262626', usage: '输入框、次级容器' },
      { role: 'text_primary', light: '#182431', dark: '#E5E5E5', usage: '标题与正文主色' },
      { role: 'text_secondary', light: '#66707A', dark: '#A3A3A3', usage: '描述与辅助信息' },
      { role: 'text_tertiary', light: '#99A0A8', dark: '#7A7A7A', usage: '占位与弱提示' },
      { role: 'line', light: '#E5E8EB', dark: '#333333', usage: '分隔线与描边' },
      { role: 'accent', light: '#0A59F7', dark: '#317AF7', usage: '主操作、选中态和强调' },
      { role: 'accent_soft', light: '#E8F0FF', dark: '#102A4C', usage: '选中背景与轻量强调' },
      { role: 'on_accent', light: '#FFFFFF', dark: '#FFFFFF', usage: '强调色上的文字与图标' },
      { role: 'success', light: '#2E8B57', dark: '#6DD400', usage: '成功与正常状态' },
      { role: 'warning', light: '#B86A00', dark: '#F5A623', usage: '警告与需关注状态' },
      { role: 'danger', light: '#D93025', dark: '#FF6B5A', usage: '错误与高风险状态' }
    ]
  },
  typography: {
    fontFamily: '"HarmonyOS Sans SC","HarmonyOS Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
    scale: [10, 12, 14, 16, 18, 20, 24, 28, 32, 40],
    roles: [
      { role: 'display', size: 40, lineHeight: 48, weight: 700, usage: '大屏关键数值或沉浸式标题' },
      { role: 'title_l', size: 28, lineHeight: 36, weight: 700, usage: '页面大标题' },
      { role: 'title_m', size: 24, lineHeight: 32, weight: 700, usage: '页面标题与弹窗标题' },
      { role: 'title_s', size: 20, lineHeight: 28, weight: 600, usage: '分组标题' },
      { role: 'subtitle_l', size: 18, lineHeight: 26, weight: 600, usage: '卡片与列表主标题' },
      { role: 'body_l', size: 16, lineHeight: 24, weight: 400, usage: '正文' },
      { role: 'body_m', size: 14, lineHeight: 22, weight: 400, usage: '正文与列表描述' },
      { role: 'body_s', size: 12, lineHeight: 18, weight: 400, usage: '辅助说明' },
      { role: 'caption', size: 10, lineHeight: 14, weight: 400, usage: '标签与脚注' }
    ]
  },
  spacing: {
    scale: [0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64],
    tokens: [
      { name: 'space_1', value: 4, usage: '图标与文字的最小间隔' },
      { name: 'space_2', value: 8, usage: '普通控件间距' },
      { name: 'space_3', value: 12, usage: '卡片之间、列表内分组' },
      { name: 'space_4', value: 16, usage: '页面边距与卡片内边距' },
      { name: 'space_5', value: 24, usage: '区块间距' },
      { name: 'space_6', value: 32, usage: '大区块与空态间距' },
      { name: 'space_7', value: 40, usage: '电脑页面边距' }
    ]
  },
  radius: {
    tokens: [
      { name: 'radius_xs', value: 4, usage: '标签与小图标底' },
      { name: 'radius_sm', value: 8, usage: '输入框与小卡片' },
      { name: 'radius_md', value: 12, usage: '紧凑卡片' },
      { name: 'radius_lg', value: 16, usage: '标准卡片与列表组' },
      { name: 'radius_xl', value: 20, usage: '按钮与菜单' },
      { name: 'radius_sheet', value: 32, usage: 'Sheet 与 Dialog' },
      { name: 'radius_pill', value: 999, usage: '胶囊与圆形控件' }
    ]
  },
  motion: {
    durations: [100, 150, 200, 250, 300, 350, 400, 500],
    easing: 'cubic-bezier(0.2, 0, 0.2, 1)',
    reducedMotion: 'prefers-reduced-motion: reduce',
    tokens: [
      { name: 'motion_press', duration: 100, easing: 'cubic-bezier(0.2, 0, 0.2, 1)', usage: '按压反馈' },
      { name: 'motion_enter', duration: 200, easing: 'cubic-bezier(0.2, 0, 0.2, 1)', usage: '页面进入与淡入' },
      { name: 'motion_transition', duration: 250, easing: 'cubic-bezier(0.2, 0, 0.2, 1)', usage: '页面转场' },
      { name: 'motion_large', duration: 300, easing: 'cubic-bezier(0.2, 0, 0.2, 1)', usage: '大范围布局变化' }
    ]
  },
  breakpoints: { compact: 320, medium: 600, expanded: 840 },
  breakpointMatrix: {
    source: 'WidthBreakpoint@13+ / HeightBreakpoint@13+; DevEco Studio 26 多断点预览',
    states: [
      { id: 'WIDTH_XS', label: '宽度 XS', min: 0, max: 320, usage: '窗口宽度 < 320vp；紧凑单列，避免横向溢出' },
      { id: 'WIDTH_SM', label: '宽度 SM', min: 320, max: 600, usage: '320–600vp；手机竖屏单列' },
      { id: 'WIDTH_MD', label: '宽度 MD', min: 600, max: 840, usage: '600–840vp；折叠展开/小平板，可增列' },
      { id: 'WIDTH_LG', label: '宽度 LG', min: 840, max: 1440, usage: '840–1440vp；平板横屏与电脑窗口，分栏' },
      { id: 'WIDTH_XL', label: '宽度 XL', min: 1440, usage: '≥1440vp；宽屏电脑，限宽阅读并利用侧栏' },
      { id: 'HEIGHT_SM', label: '高度 SM', minRatio: 0, maxRatio: 0.8, usage: '高宽比 < 0.8；横屏/矮窗口，压缩纵向装饰' },
      { id: 'HEIGHT_MD', label: '高度 MD', minRatio: 0.8, maxRatio: 1.2, usage: '高宽比 0.8–1.2；接近方形窗口' },
      { id: 'HEIGHT_LG', label: '高度 LG', minRatio: 1.2, usage: '高宽比 ≥ 1.2；竖屏长窗口，保留滚动与底部操作' }
    ]
  },
  touch: { minimum: 40, recommended: 48 },
  fontMinimums: { phone: 8, foldable: 8, tablet: 8, pc: 10, wearable: 10, tv: 14, cockpit: 9 },
  devices: [
    {
      id: 'phone', label: { zh: '手机', en: 'Phone' },
      frame: { width: 360, height: 780, radius: 36 },
      content: { maxWidth: 360, margin: 16, columns: 1 },
      navigation: 'bottom-tabs', input: ['touch'],
      safeArea: { top: 24, bottom: 16, left: 0, right: 0 },
      minFontSize: 8,
      notes: '单栏、单手可达优先；底部页签不超过 4 项；键盘弹出时保证输入和主操作可见。'
    },
    {
      id: 'foldable', label: { zh: '折叠屏', en: 'Foldable' },
      frame: { width: 688, height: 882, radius: 24 }, folded: { width: 344, height: 882 },
      content: { maxWidth: 688, margin: 24, columns: 2 },
      navigation: 'bottom-tabs', input: ['touch', 'keyboard'],
      safeArea: { top: 24, bottom: 16, left: 0, right: 0 },
      minFontSize: 8,
      notes: '折叠单栏、展开可两栏；保留当前任务与滚动位置；避免折痕区域放置主操作。'
    },
    {
      id: 'tablet', label: { zh: '平板', en: 'Tablet' },
      frame: { width: 800, height: 1280, radius: 24 },
      content: { maxWidth: 960, margin: 32, columns: 2 },
      navigation: 'top-tabs', input: ['touch', 'keyboard', 'stylus'],
      safeArea: { top: 24, bottom: 20, left: 0, right: 0 },
      minFontSize: 8,
      notes: '阅读限宽、增列或分栏；分屏和键盘出现时重新计算可用宽高。'
    },
    {
      id: 'pc', label: { zh: '电脑', en: 'PC' },
      frame: { width: 1280, height: 800, radius: 12 },
      content: { maxWidth: 1200, margin: 40, columns: 2 },
      navigation: 'side-bar', input: ['keyboard', 'mouse', 'touch'],
      safeArea: { top: 32, bottom: 20, left: 0, right: 0 },
      minFontSize: 10,
      notes: '键鼠优先，侧栏/分栏承载高频任务；区分悬停、焦点、激活和选中；保留窗口缩放与多窗口。'
    }
  ],
  pages: [
    { pageType: 'home', template: '导航标题 + 概览摘要 + 指标 + 列表/卡片 + 底部页签', sections: ['metrics', 'cards', 'list', 'notice'],
      components: ['HdsNavigation', 'HdsTabs', 'HdsListItemCard', 'Button'], states: ['正常', '加载', '空态', '错误', '无网'],
      navigation: '底部页签或侧栏；首页为一级页面，保留系统返回语义', notes: '首屏优先展示主任务与关键状态，不堆叠多个同等权重的入口。' },
    { pageType: 'list', template: '导航标题 + 搜索/筛选 + 列表 + 空态/加载态', sections: ['form', 'list', 'empty'],
      components: ['HdsNavigation', 'Search', 'HdsListItemCard', 'Refresh'], states: ['正常', '加载', '空态', '错误', '筛选无结果'],
      navigation: '列表页保留返回或页签归属；筛选使用 Sheet 或 Popup', notes: '列表项高度按内容和密度选择，标题单行省略，描述 1–2 行省略。' },
    { pageType: 'detail', template: '返回导航 + 标题/主视觉 + 信息分组 + 底部操作条', sections: ['notice', 'cards', 'timeline', 'form'],
      components: ['HdsNavDestination', 'HdsListItemCard', 'HdsActionBar'], states: ['正常', '加载', '错误', '权限受限', '结果待确认'],
      navigation: '明确返回/关闭；底部操作条避让系统导航条', notes: '详情页只保留一个主操作；危险操作需要确认和不可恢复提示。' },
    { pageType: 'form', template: '返回导航 + 表单分组 + 校验反馈 + 提交操作', sections: ['form', 'notice'],
      components: ['HdsNavDestination', 'TextInput', 'Select', 'Button'], states: ['正常', '校验失败', '提交中', '成功', '失败'],
      navigation: '返回时检查未保存草稿；键盘弹出保证当前字段和提交按钮可见', notes: '标签与输入同页，错误信息靠近字段，禁用态保持可读。' },
    { pageType: 'dashboard', template: '导航标题 + 指标卡 + 图表/趋势 + 列表', sections: ['metrics', 'cards', 'list'],
      components: ['HdsNavigation', 'DataPanel', 'Progress', 'HdsListItemCard'], states: ['正常', '加载', '空态', '错误', '数据过期'],
      navigation: '宽屏可侧栏或分栏；窄屏回到单栏', notes: '指标优先展示变化与时间范围，图表不作为唯一信息载体。' },
    { pageType: 'settings', template: '导航标题 + 分组列表 + 开关/选择 + 关于', sections: ['list', 'notice'],
      components: ['HdsNavigation', 'HdsListItemCard', 'Toggle', 'Select'], states: ['正常', '保存中', '保存失败', '权限受限'],
      navigation: '设置页保留返回；子页使用 NavDestination', notes: '分组语义清晰，开关即时反馈，危险操作单独分组。' },
    { pageType: 'onboarding', template: '进度 + 主视觉 + 标题/说明 + 主次操作', sections: ['notice', 'cards'],
      components: ['Swiper', 'Button', 'Text'], states: ['正常', '跳过', '完成', '权限拒绝'],
      navigation: '提供跳过与返回；完成进入主任务', notes: '每页只表达一个价值点，文案简洁，主操作唯一。' }
  ],
  components: {
    hds: ['HdsNavigation', 'HdsNavDestination', 'HdsTabs', 'HdsListItem', 'HdsListItemCard', 'HdsSideBar', 'HdsActionBar',
      'HdsSnackBar', 'HdsSideMenu', 'HdsVisualComponent', 'hdsMaterial'],
    arkui: ['Button', 'Text', 'Image', 'TextInput', 'TextArea', 'Search', 'Checkbox', 'Toggle', 'Radio', 'Select', 'Slider',
      'Progress', 'LoadingProgress', 'List', 'ListItem', 'Grid', 'GridItem', 'Scroll', 'Swiper', 'Tabs', 'TabContent',
      'Navigation', 'NavDestination', 'Row', 'Column', 'Stack', 'Flex', 'RelativeContainer', 'Blank', 'Divider',
      'SymbolGlyph', 'Web', 'Video', 'Refresh', 'WaterFlow'],
    priority: ['系统专项组件', 'HDS 组件', '标准 ArkUI / 系统预置组件', '必要自定义并记录回退理由']
  },
  checks: [
    { id: 'DS-TOKENS', title: '语义颜色与 Token', dimension: 'tokens', severity: 'medium',
      description: '页面使用项目内置的语义颜色角色，而不是随手硬编码或外观命名。',
      impact: '深浅色、品牌换肤和高对比度场景可能失效。',
      suggestion: '使用 background/surface/text_primary/text_secondary/accent/warning/danger 等语义角色。',
      verification: '切换浅色、深色和高对比度，检查文本、图标、背景、边框和禁用态。',
      appliesTo: ['ui-design', 'design-review'], detector: 'static', h7Rules: ['H7-D02'] },
    { id: 'DS-TYPOGRAPHY', title: '字阶与最小字号', dimension: 'visual', severity: 'high',
      description: '标题、正文、说明使用统一字阶，并满足目标设备的最小可读字号。',
      impact: '层级模糊、跨设备节奏不一致，弱视或远距用户不可读。',
      suggestion: '使用 display/title/subtitle/body/caption 角色；手机正文不低于 12，电脑不低于 14。',
      verification: '在目标设备、字体缩放和多语言长文案下检查换行、截断和层级。',
      appliesTo: ['ui-design', 'design-review'], detector: 'static', h7Rules: ['H7-D03', 'H7-D04'] },
    { id: 'DS-TOUCH', title: '触控热区', dimension: 'accessibility', severity: 'medium',
      description: '可交互控件至少 40vp，推荐 48vp；视觉图标尺寸不等于点击热区。',
      impact: '触屏、折叠、穿戴和适老化用户容易误触。',
      suggestion: '用最小 48×48 的点击区域承载图标按钮，必要时扩大热区而不是放大图形。',
      verification: '在手机、折叠、平板和穿戴目标端测量实际热区。',
      appliesTo: ['ui-design', 'design-review'], detector: 'static', h7Rules: ['H7-A03'] },
    { id: 'DS-CONTRAST', title: '文字与图标对比度', dimension: 'theme', severity: 'high',
      description: '正文对比度不低于 4.5:1，标题和大号图标不低于 3:1。',
      impact: '低视力、强光、深色模式和透明材质下内容不可读。',
      suggestion: '调整前景或背景 Token；透明/图片背景需要实际像素复测。',
      verification: '在真实背景、深浅色和高对比度下测量最终像素。',
      appliesTo: ['ui-design', 'design-review'], detector: 'static', h7Rules: ['H7-D05'] },
    { id: 'DS-DARK-MODE', title: '深浅色同步', dimension: 'theme', severity: 'medium',
      description: '每个语义颜色同时提供浅色与深色值，页面不局部残留浅色资源。',
      impact: '深色模式出现低对比、浅色底或不可见图标。',
      suggestion: '颜色按语义成对维护，图片、状态栏和 Web 内容同步适配。',
      verification: '系统切换深色后逐页检查背景、文本、图标、状态色和媒体。',
      appliesTo: ['ui-design', 'design-review'], detector: 'static', h7Rules: ['H7-D02'] },
    { id: 'DS-SAFE-AREA', title: '安全区与遮挡', dimension: 'responsive', severity: 'high',
      description: '标题、输入和底部操作避让状态栏、挖孔、导航条、键盘和折痕。',
      impact: '重要内容被系统区域遮挡或无法点击。',
      suggestion: '背景延伸与内容避让分开处理；底部操作绑定当前窗口安全区。',
      verification: '在挖孔、横竖屏、分屏、悬浮窗、折叠和键盘弹出时检查。',
      appliesTo: ['ui-design', 'design-review'], detector: 'static', h7Rules: ['H7-A02'] },
    { id: 'DS-STATES', title: '页面状态覆盖', dimension: 'states', severity: 'medium',
      description: '按主任务覆盖正常、加载、空态、错误、无网、权限受限、处理中和取消恢复。',
      impact: '异常时出现空白、假可用控件或重复提交。',
      suggestion: '为每个页面声明适用状态，并提供明确的下一步或恢复入口。',
      verification: '逐状态运行页面，检查反馈、恢复、焦点和读屏。',
      appliesTo: ['ui-design', 'design-review'], detector: 'static', h7Rules: ['H7-C06'] },
    { id: 'DS-NAVIGATION', title: '返回与导航路径', dimension: 'structure', severity: 'medium',
      description: '非一级页面提供返回/关闭/取消；页签、分栏和深链保持路径一致。',
      impact: '用户丢失路径或无法退出全屏任务。',
      suggestion: '使用 HdsNavigation/HdsNavDestination 保留系统返回，明确一级/二级关系。',
      verification: '从外部入口、深链、弹窗、后台恢复和系统返回键验证。',
      appliesTo: ['ui-design', 'design-review'], detector: 'static', h7Rules: ['H7-C02'] },
    { id: 'DS-ACCESSIBILITY', title: '无障碍名称、角色与焦点', dimension: 'accessibility', severity: 'high',
      description: '交互节点有可读名称、正确角色、可见焦点和合理的焦点顺序。',
      impact: '读屏、键盘和遥控器用户无法理解或完成关键任务。',
      suggestion: '补充 accessibilityText/role，组合控件使用分组语义，避免 focusable(false)。',
      verification: '开启读屏和键盘走焦，检查名称、角色、状态、动作和焦点恢复。',
      appliesTo: ['ui-design', 'design-review'], detector: 'static', h7Rules: ['H7-I03', 'H7-I04'] },
    { id: 'DS-LOCALIZATION', title: '本地化与 RTL', dimension: 'globalization', severity: 'medium',
      description: '界面文案走资源，占位符一致，长文案可换行，方向性图标按 RTL 语义处理。',
      impact: '多语言缺失、截断、占位符错误或 RTL 顺序反转。',
      suggestion: '使用 app.string.* 资源与占位符；用 en-XA/ar-XB 检查膨胀和镜像。',
      verification: '切换目标语言与伪本地化，检查缺失、换行、RTL 和占位符。',
      appliesTo: ['ui-design', 'design-review'], detector: 'static', h7Rules: ['H7-I05'] },
    { id: 'DS-MOTION', title: '动效节奏与减弱动效', dimension: 'motion', severity: 'low',
      description: '转场 200–300ms，按压 100ms 左右；尊重系统减弱动效设置。',
      impact: '连续操作迟滞、转场割裂或前庭敏感用户不适。',
      suggestion: '优先使用系统转场；自定义动效保持可中断，并提供 reduced-motion 降级。',
      verification: '验证进入/返回、手势、取消、前后台和减弱动效。',
      appliesTo: ['ui-design', 'design-review'], detector: 'runtime', h7Rules: ['H7-I01'] },
    { id: 'DS-IMMERSIVE', title: '沉浸光感与材质', dimension: 'visual', severity: 'medium',
      description: '材质只在支持的设备和区域内使用，避免嵌套模糊、重复阴影和动态背景上的常驻采样。',
      impact: '功耗、性能和可读性问题，低能力设备出现不可用效果。',
      suggestion: '先查能力与支持区域，提供稳定语义背景和普通反馈作为降级。',
      verification: '在目标设备、深色、低电量和能力不支持时检查材质与降级。',
      appliesTo: ['ui-design', 'design-review'], detector: 'runtime', h7Rules: ['H7-L01', 'H7-L04'] },
    { id: 'DS-HDS-PRIORITY', title: '组件选择优先级', dimension: 'structure', severity: 'low',
      description: '按系统专项 → HDS → 标准 ArkUI → 必要自定义的顺序选择组件。',
      impact: '自绘控件缺少系统无障碍、焦点、主题和动效行为。',
      suggestion: '优先 HdsNavigation/HdsTabs/HdsListItemCard/HdsActionBar；回退时记录理由。',
      verification: '与系统/HDS 组件对照名称、角色、焦点、主题、动效和错误边界。',
      appliesTo: ['ui-design', 'design-review'], detector: 'static', h7Rules: ['H7-C01'] },
    { id: 'DS-MULTIDEVICE', title: '多设备窗口矩阵', dimension: 'responsive', severity: 'medium',
      description: '按手机、折叠、平板、电脑的窗口、姿态、输入和断点分别设计布局。',
      impact: '宽窗信息密度不足、窄窗截断、折叠/分屏布局错位。',
      suggestion: '使用 320/600/840 断点；宽窗增列、分栏或侧栏，窄窗保留主任务。',
      verification: '覆盖最小窗口、分屏、悬浮、折叠展开/悬停、旋转和键盘。',
      appliesTo: ['ui-design', 'design-review'], detector: 'runtime', h7Rules: ['H7-A01', 'H7-A04', 'H7-A05'] },
    { id: 'DS-LIST', title: '长列表与滚动性能', dimension: 'performance', severity: 'low',
      description: '长列表使用虚拟化/懒加载线索，首屏稳定，滚动不出现白块。',
      impact: '大数据量、快速滚动和低内存设备卡顿。',
      suggestion: 'List + Repeat/LazyForEach，设置 key；按数据量评估 virtualScroll。',
      verification: '用大数据量、快速滑动、弱网图片和低内存设备记录帧率与白块。',
      appliesTo: ['ui-design', 'design-review'], detector: 'static', h7Rules: ['H7-C04'] },
    { id: 'DS-PRIVACY', title: '共享与动态界面隐私', dimension: 'privacy', severity: 'medium',
      description: '锁屏、通知、实况窗、投屏和共享界面只展示完成任务所需的最少信息。',
      impact: '身份、位置、订单或私密内容在非预期场景暴露。',
      suggestion: '提供摘要、暂停或普通提示；敏感字段不进入日志和截图。',
      verification: '在锁屏、通知、投屏、共享和前后台切换中检查内容与日志。',
      appliesTo: ['ui-design', 'design-review'], detector: 'runtime', h7Rules: ['H7-I06'] }
  ]
};

export function harmonyDevice(id: string): HarmonyDeviceProfile {
  const value = HARMONY_DESIGN_SYSTEM.devices.find(device => device.id === id);
  if (!value) throw Error(`HARMONY_DEVICE: ${id}`);
  return value;
}

export function harmonyPagePattern(pageType: string): HarmonyPagePattern {
  const value = HARMONY_DESIGN_SYSTEM.pages.find(page => page.pageType === pageType);
  if (!value) throw Error(`HARMONY_PAGE: ${pageType}`);
  return value;
}

export function harmonyCheck(id: string): HarmonyDesignCheck {
  const value = HARMONY_DESIGN_SYSTEM.checks.find(check => check.id === id);
  if (!value) throw Error(`HARMONY_CHECK: ${id}`);
  return value;
}
