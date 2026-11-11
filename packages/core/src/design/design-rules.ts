export interface DesignRule {
  id: string;
  title: string;
  dimension: string;
  severity: 'high' | 'medium' | 'low';
  description: string;
  suggestion: string;
  source: string;
}

export const DESIGN_RULE_VERSION = '1.1.0';

export const DESIGN_STYLE_BASELINE = {
  version: 'harmonyos-style-baseline/1.0',
  spacingScale: [0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64],
  typeScale: [12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48],
  motionDurations: [100, 150, 200, 250, 300, 350, 400, 500],
  breakpoints: { compact: 320, medium: 600, expanded: 840 },
  minimumTouchTargetVp: 44,
  semanticColorRoles: ['background', 'surface', 'text_primary', 'text_secondary', 'brand', 'warning', 'danger', 'success'],
  hdsComponents: ['HdsNavigation', 'HdsNavDestination', 'HdsTabs', 'HdsListItem', 'HdsListItemCard', 'HdsSideBar', 'HdsActionBar']
} as const;

export const DESIGN_RULES: DesignRule[] = [
  { id: 'DESIGN-HARDCODED-COLOR', title: '源码硬编码颜色', dimension: 'tokens', severity: 'medium',
    description: '源码中的十六进制颜色绕过语义颜色资源，深浅色和品牌切换容易漂移。',
    suggestion: '改用 sys.color.* 或 app.color.* 语义资源，并在 base/dark 中成对维护。',
    source: 'harmonyos-general-design-assistant/text/01-design-tokens.md' },
  { id: 'DESIGN-DARK-COLOR-MISSING', title: '固定颜色缺少深色覆盖', dimension: 'theme', severity: 'medium',
    description: 'base 中的固定颜色没有同名 dark 资源；固定不变可能是设计意图，也可能造成深色可读性问题。',
    suggestion: '核对设计意图；需要随主题变化时补充 dark/element/color.json，并实际检查对比度。',
    source: 'harmonyos-arkui-theme/text/03-app-color-mode-and-theme-switching.md' },
  { id: 'DESIGN-V1-STATE', title: '新增代码使用 V1 状态装饰器', dimension: 'state', severity: 'high',
    description: '@State/@Prop/@Link 等 V1 装饰器不满足 QualLens 新增页面的 V2 状态基线。',
    suggestion: '新增状态使用 @ComponentV2/@Local/@Param/@Event；存量迁移使用专门的 V1→V2 迁移流程。',
    source: 'arkts-state-management-v2/SKILL.md' },
  { id: 'DESIGN-FONT-SCALE', title: '字号使用固定布局单位', dimension: 'accessibility', severity: 'medium',
    description: 'fontSize 使用固定 vp/px 数值，可能不跟随系统字体缩放。',
    suggestion: '优先使用系统排版资源或 fp，并用大字体设置验证截断、换行和操作可达性。',
    source: 'harmonyos-accessibility-aging/SKILL.md' },
  { id: 'DESIGN-TOUCH-TARGET', title: '可交互控件热区偏小', dimension: 'accessibility', severity: 'medium',
    description: '可点击控件的显式宽或高小于 40vp 内部审查阈值。',
    suggestion: '核对实际热区、相邻控件间隔和目标设备；必要时扩大可点击区域，而不是只放大视觉图形。',
    source: 'harmonyos-general-design-assistant/references/06-acceptance.md' },
  { id: 'DESIGN-A11Y-NAME', title: '可交互节点缺少无障碍名称', dimension: 'accessibility', severity: 'high',
    description: '按钮、选择控件或可点击图标未见可读名称，读屏用户可能无法理解操作。',
    suggestion: '补充有业务意义的 accessibilityText，或确保父级组合语义与子文本可被读屏正确表达。',
    source: 'harmonyos-accessibility-aging/SKILL.md' },
  { id: 'DESIGN-EMOJI-ICON', title: '界面图标使用 Emoji', dimension: 'visual', severity: 'low',
    description: 'Emoji 的字体、基线和色彩不可控，不能替代 HarmonyOS Symbol 或项目图标资源。',
    suggestion: '改用已验证的 sys.symbol.*、HDS 图标或项目媒体资源，并提供无障碍名称。',
    source: 'harmonyos-general-design-assistant/SKILL.md' },
  { id: 'DESIGN-RTL-DIRECTION', title: '布局使用固定左右方向', dimension: 'globalization', severity: 'low',
    description: 'left/right 方向属性在 RTL 语言中可能不随阅读顺序翻转。',
    suggestion: '核对方向语义；需要跟随语言时使用 start/end 或本地化边距。',
    source: 'harmonyos-localization-kit/SKILL.md' },
  { id: 'DESIGN-HARDCODED-BREAKPOINT', title: '源码硬编码断点阈值', dimension: 'responsive', severity: 'low',
    description: '页面直接比较 600/840/1200 等数字，可能与统一窗口断点和设计基线漂移。',
    suggestion: '使用 WidthBreakpoint/HeightBreakpoint 或统一 BreakpointType，并按目标窗口验证。',
    source: 'hmos-multidevice-screen-window-size/SKILL.md' },
  { id: 'DESIGN-LONG-MOTION', title: '交互动效时长偏长', dimension: 'motion', severity: 'low',
    description: 'animationDuration 超过 500ms 内部审查阈值，可能拖慢操作完成感。',
    suggestion: '结合任务目的、设备与减弱动效设置核对；500ms 不是平台硬限制。',
    source: 'harmonyos-animation-skill/SKILL.md' },
  { id: 'DESIGN-MISSING-LOCALE', title: '目标语言缺少字符串资源', dimension: 'globalization', severity: 'medium',
    description: 'base 字符串在已发现的目标语言中没有同名资源。',
    suggestion: '补充目标语言资源，检查占位符类型和顺序，并用 en-XA/ar-XB 或目标语言实测膨胀与 RTL。',
    source: 'harmonyos-localization-kit/text/14-localization-resources-and-translatability.md' },
  { id: 'DESIGN-STATE-COVERAGE', title: '页面状态线索不足', dimension: 'states', severity: 'low',
    description: '页面源码未出现加载、空态、错误、重试或权限受限等状态线索；该检查是启发式，不等于页面一定缺少状态。',
    suggestion: '按页面主任务核对正常、加载、空态、错误、取消、权限拒绝和能力不支持状态。',
    source: 'harmonyos-general-design-assistant/references/06-acceptance.md' },
  { id: 'DESIGN-SPACING-GRID', title: '间距偏离内置 4vp 网格', dimension: 'tokens', severity: 'low',
    description: 'padding/margin 使用非 4vp 网格值，密集页面容易出现节奏不一致和适配漂移。',
    suggestion: '优先使用 4/8/12/16/24/32 等内置间距 Token；确有视觉意图时在设计中记录例外。',
    source: 'harmonyos-general-design-assistant/text/01-design-tokens.md' },
  { id: 'DESIGN-TYPE-SCALE', title: '字号偏离内置字阶', dimension: 'visual', severity: 'low',
    description: '固定字号不在内置字阶中，可能造成层级模糊和跨设备排版不一致。',
    suggestion: '优先使用 12/14/16/20/24/32 等字阶或系统排版资源，并验证字体缩放。',
    source: 'harmonyos-general-design-assistant/text/01-design-tokens.md' },
  { id: 'DESIGN-FIXED-DIMENSION', title: '页面使用大尺寸固定宽高', dimension: 'responsive', severity: 'medium',
    description: '页面节点使用较大的固定宽高，在窄窗、分屏、折叠屏或 PC 窗口下可能溢出。',
    suggestion: '改用百分比、栅格、constraintSize 或断点布局，并在目标窗口矩阵验证。',
    source: 'hmos-multidevice-screen-window-size/SKILL.md' },
  { id: 'DESIGN-HDS-ADAPTIVE', title: '多端页面未体现 HDS 自适应组件', dimension: 'responsive', severity: 'low',
    description: '目标设备包含平板/PC，页面使用通用 Tabs 或 Navigation，但未发现 HDS 导航/页签组件；该项只提示复核。',
    suggestion: '按目标设备核对 HdsNavigation/HdsTabs/HdsSideBar 等 HDS 组件和窗口断点；不是强制替换规则。',
    source: 'harmonyos-ui-design-kit/SKILL.md' }
];

export function designRule(id: string): DesignRule {
  const value = DESIGN_RULES.find(rule => rule.id === id);
  if (!value) throw Error(`DESIGN_RULE: ${id}`);
  return value;
}
