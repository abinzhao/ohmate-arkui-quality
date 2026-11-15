import { GovernanceAnalysis, record } from './model.js';
import type { AstNode } from '../parser.js';
import type { TextSnapshot } from '@quallens/contracts';

const breakpointSource = 'hmos-multidevice-screen-window-size/references/breakpoint_system.md';
const avoidSource = 'hmos-multidevice-avoid-areas/SKILL.md';
const orientationSource = 'hmos-multidevice-natural-orientation/SKILL.md';
const entrySource = 'hmos-multidevice-scenario-entry/SKILL.md';
const breakpoints = new Set([320, 360, 480, 600, 840, 1200, 1440]);
const orientationValues = new Set(['PORTRAIT', 'LANDSCAPE', 'PORTRAIT_INVERTED', 'LANDSCAPE_INVERTED',
  'USER_ROTATION_PORTRAIT', 'USER_ROTATION_LANDSCAPE']);

/**
 * Multi-device review is a source-level routing check. It finds places where
 * a page is likely to stay phone-only, but it cannot prove fold, avoid-area or
 * input behavior without a device matrix.
 */
export function analyzeMultidevice(a: GovernanceAnalysis) {
  const modules = new Map<string, { deviceTypes: string[]; mainElement?: string; snapshot: TextSnapshot }>();
  for (const snapshot of a.files.filter(file => file.file.endsWith('/src/main/module.json5'))) {
    const value = a.json(snapshot);
    const module = value?.module && typeof value.module === 'object' ? record(value.module) : undefined;
    if (!module) continue;
    const modulePath = snapshot.file.slice(0, -'/src/main/module.json5'.length);
    const deviceTypes = Array.isArray(module.deviceTypes) ? module.deviceTypes.filter((item): item is string => typeof item === 'string') : [];
    modules.set(modulePath, { deviceTypes, ...(typeof module.mainElement === 'string' ? { mainElement: module.mainElement } : {}), snapshot });
  }
  const rows: (string | number)[][] = [];
  for (const [module, value] of modules) rows.push([module, value.deviceTypes.join(', ') || '未声明', value.mainElement ?? '—']);
  a.section('设备声明', ['模块', 'deviceTypes', 'mainElement'], rows);

  const signals: (string | number)[][] = [];
  const recordSignal = (snapshot: TextSnapshot, node: AstNode, name: string) => {
    const line = snapshot.text.slice(0, Math.max(0, node.getStart())).split('\n').length;
    signals.push([snapshot.file, line, name]);
  };
  for (const { snapshot, ast } of a.sources) {
    const k = a.parser!.SyntaxKind, text = snapshot.text;
    const hasBreakpoint = /getWindowWidthBreakpoint|getWindowHeightBreakpoint|WidthBreakpoint|HeightBreakpoint|GridRow|GridCol|breakpoint/i.test(text);
    const hasAvoid = /safeAreaPadding|getWindowAvoidArea|avoidAreaChange|avoidAreaPadding|safeAreaInsets/i.test(text);
    const hasOrientationFallback = /windowSizeChange|display\.on\s*\(\s*['"]change|GridRow|breakpoint|onAreaChange|onSizeChange/i.test(text);
    const module = [...modules.keys()].sort((left, right) => right.length - left.length).find(item => snapshot.file.startsWith(`${item}/`));
    const deviceTypes = module ? modules.get(module)!.deviceTypes : [];
    const tabletSignals = /GridRow|WidthBreakpoint|HeightBreakpoint|onHover|onKeyEvent|onAxisEvent|onDigitalCrown/.test(text);
    let firstTablet: AstNode | undefined;
    a.walk(ast, (node: AstNode) => {
      if (node.kind === k.BinaryExpression && [k.GreaterThanToken, k.GreaterThanEqualsToken, k.LessThanToken, k.LessThanEqualsToken]
        .includes(node.operatorToken?.kind)) {
        const left = node.left?.getText() ?? '', right = node.right?.getText() ?? '';
        const numeric = /^\d+$/.test(left) ? Number(left) : /^\d+$/.test(right) ? Number(right) : undefined;
        const other = /^\d+$/.test(left) ? right : left;
        if (numeric !== undefined && breakpoints.has(numeric) && /(window|display|screen|viewport|windowRect|windowSize|screenWidth|screenHeight)/i.test(other) && !hasBreakpoint) {
          recordSignal(snapshot, node, `硬编码断点 ${numeric}`);
          a.add(snapshot, 'MULTIDEVICE-HARDCODED-BREAKPOINT', `使用硬编码尺寸 ${numeric} 作为布局断点`,
            '优先使用系统 WidthBreakpoint/HeightBreakpoint 或项目统一断点；硬编码值不能覆盖折叠屏和窗口缩放。', node, 0.6);
        }
      }
      if (node.kind === k.CallExpression && node.expression?.kind === k.PropertyAccessExpression) {
        const name = node.expression.name?.text;
        if (name === 'expandSafeArea' || name === 'setWindowLayoutFullScreen' &&
          node.arguments?.[0]?.kind === k.TrueKeyword) {
          recordSignal(snapshot, node, name);
          if (!hasAvoid)
            a.add(snapshot, 'MULTIDEVICE-AVOID-AREA-MISSING', `${name} 后未见内容避让线索`,
              '沉浸式/安全区扩展必须同时处理状态栏、导航条、挖孔区和键盘避让；静态规则不能替代真机检查。', node, 0.65);
        }
        const orientation = node.arguments?.[0]?.kind === k.Identifier ? node.arguments[0].getText() :
          node.arguments?.[0]?.kind === k.PropertyAccessExpression ? node.arguments[0].name?.getText() : '';
        if (name === 'setPreferredOrientation' && orientationValues.has(orientation)) {
          recordSignal(snapshot, node, `固定方向 ${orientation}`);
          if (!hasOrientationFallback)
            a.add(snapshot, 'MULTIDEVICE-ORIENTATION-LOCK', `固定方向 ${orientation}，未见窗口尺寸或断点回退`,
              '核对平板/折叠屏/PC 的方向与窗口尺寸变化；固定方向不应阻断大屏布局。', node, 0.55);
        }
      }
      if (!firstTablet && (node.kind === k.EtsComponentExpression && node.expression?.getText() === 'GridRow' ||
        node.kind === k.Identifier && /^(?:WidthBreakpoint|HeightBreakpoint|onHover|onKeyEvent|onAxisEvent)$/.test(node.getText())))
        firstTablet = node;
    });
    if (firstTablet && module && deviceTypes.length === 1 && deviceTypes[0] === 'phone' && tabletSignals) {
      recordSignal(snapshot, firstTablet, firstTablet.getText().slice(0, 40));
      a.add(snapshot, 'MULTIDEVICE-DEVICE-TYPES', `${module} 使用大屏/输入适配线索，但 module.json5 只声明 phone`,
        '核对 deviceTypes 是否应包含 tablet/2in1；声明缺失会让大屏布局无法进入目标设备。', firstTablet, 0.6);
    }
  }
  a.section('适配线索', ['源码', '行', '线索'], signals.slice(0, 200));
  a.result.details.multidevice = { modules: [...modules.keys()], signals: signals.length };
  a.result.notes.push('静态规则只检查源码线索；折叠态、避让区、方向、鼠标/键盘/手写笔与硬件能力需要设备矩阵验证。');
  a.result.notes.push(`依据：${entrySource}、${breakpointSource}、${avoidSource}、${orientationSource}。`);
}
