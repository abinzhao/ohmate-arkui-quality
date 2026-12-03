import { GovernanceAnalysis, record } from './model.js';
import type { TextSnapshot } from '@quallens/contracts';

/**
 * PC/2in1 质量画像：窗口声明、断点与键鼠线索。
 * 静态检查只能提示缺失的适配结构，不能证明三种窗口状态、悬停/右键或真机行为。
 */
export function analyzePc(a: GovernanceAnalysis) {
  const modules: { path: string; snapshot: TextSnapshot; deviceTypes: string[]; windowModes: string[]; type: string }[] = [];
  for (const snapshot of a.files.filter(file => file.file.endsWith('/src/main/module.json5'))) {
    const value = a.json(snapshot);
    const module = value?.module && typeof value.module === 'object' ? record(value.module) : undefined;
    if (!module) continue;
    const modulePath = snapshot.file.slice(0, -'/src/main/module.json5'.length);
    const type = typeof module.type === 'string' ? module.type : '';
    if (type !== 'entry') continue;
    const deviceTypes = Array.isArray(module.deviceTypes) ? module.deviceTypes.filter((item): item is string => typeof item === 'string') : [];
    const windowModes: string[] = [];
    if (Array.isArray(module.abilities)) for (const ability of module.abilities) {
      if (!ability || typeof ability !== 'object') continue;
      const modes = (ability as Record<string, unknown>).supportWindowMode;
      if (Array.isArray(modes)) for (const mode of modes) if (typeof mode === 'string') windowModes.push(mode);
    }
    modules.push({ path: modulePath, snapshot, deviceTypes, windowModes, type });
  }
  a.section('PC 设备与窗口声明', ['模块', '类型', 'deviceTypes', 'supportWindowMode'], modules.map(item =>
    [item.path, item.type, item.deviceTypes.join(', ') || '未声明', item.windowModes.join(', ') || '未声明']));
  if (!modules.length) a.missing('没有可读取的 module.json5，PC 质量画像不完整');
  for (const module of modules) {
    const pcDeclared = module.deviceTypes.some(type => ['2in1', 'pc'].includes(type));
    if (!pcDeclared)
      a.addRange(module.snapshot, 'PC-DEVICE-DECLARED',
        `${module.path} 未声明 2in1/pc 设备，PC 入口不会被安装或验证`,
        '如产品支持 PC，补充 deviceTypes 的 2in1/pc 并单独验证窗口与输入；不支持时在报告中标为不适用。',
        0, Math.min(module.snapshot.text.length, 200), 0.9);
    if (!module.windowModes.length)
      a.addRange(module.snapshot, 'PC-WINDOW-MODE',
        `${module.path} 未声明 supportWindowMode，无法核对全屏/分屏/悬浮窗口`,
        '按产品需要声明 supportWindowMode，并在 2in1 设备上验证窗口拖拽、分屏与恢复。',
        0, Math.min(module.snapshot.text.length, 200), 0.7);
  }

  const rows: (string | number)[][] = [];
  let breakpointFiles = 0, inputFiles = 0;
  const entryRoots = modules.map(item => `${item.path}/src/main/ets/`);
  const uiSources = a.sources.filter(item => entryRoots.some(root => item.snapshot.file.startsWith(root)) &&
    /\/(pages|components)\//.test(item.snapshot.file) && !/ohosTest|\/test\//.test(item.snapshot.file));
  for (const { snapshot, ast } of uiSources) {
    const text = snapshot.text;
    const breakpoint = /WidthBreakpoint|HeightBreakpoint|getWindowWidthBreakpoint|getWindowHeightBreakpoint|GridRow|GridCol|breakpoint/i.test(text);
    const input = /onHover|onMouse|onContextMenu|onKeyEvent|onKeyPreIme|hoverEffect/i.test(text);
    if (breakpoint) breakpointFiles += 1;
    if (input) inputFiles += 1;
    rows.push([snapshot.file, breakpoint ? '有' : '无', input ? '有' : '无']);
    if (!breakpoint)
      a.addRange(snapshot, 'PC-ADAPTIVE-BREAKPOINT',
        '页面未发现宽度/高度断点或栅格适配线索',
        '为 PC/平板补充 WidthBreakpoint/HeightBreakpoint 或 GridRow/GridCol，并在宽/窄窗口验证布局与主操作。',
        0, Math.min(text.length, 240), 0.55);
    if (!input)
      a.addRange(snapshot, 'PC-INPUT-AFFORDANCE',
        '页面未发现悬停、右键菜单或键盘事件线索',
        '核对 PC 键鼠路径：悬停反馈、右键菜单、Tab/方向键/回车/Esc 与焦点恢复；触控-only 页面需明确标注。',
        0, Math.min(text.length, 240), 0.4);
  }
  a.section('PC 适配线索', ['页面', '断点', '键鼠/悬停'], rows);
  a.result.details.pc = { modules: modules.length, breakpointFiles, inputFiles,
    sourceFiles: uiSources.length, runtimeSteps: ['全屏', '分屏', '悬浮'] };
  a.result.notes.push('PC 静态画像只检查声明与源码线索；三种窗口状态、悬停/右键和真机键鼠必须由设备或模拟器证据补足。');
  if (!uiSources.length) a.missing('没有 src/main/ets 页面源码，PC 断点与输入线索未检查');
}
