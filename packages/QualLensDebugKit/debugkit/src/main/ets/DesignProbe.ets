import { UIContext, window } from '@kit.ArkUI';
import { common } from '@kit.AbilityKit';
import { errorText } from './RuntimeTypes';
import { ComponentTree } from './ComponentInspector';

export interface DesignField {
  label: string;
  value: string;
  source: string;
}

export class DesignSnapshot {
  timestamp: number = 0;
  fields: DesignField[] = [];
  missing: string[] = ['运行时设计证据尚未采集'];
}

class DesignBaseline {
  windowId: number = -1;
  width: number = 0;
  height: number = 0;
  widthBreakpoint: string = '';
  heightBreakpoint: string = '';
  fontSizeScale: number = 1;
  nodes: number = 0;
  overflow: number = 0;
  clipped: number = 0;
  overlaps: number = 0;
  smallTargets: number = 0;
  safeAreaDeviations: number = 0;
}

function vp(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 10) / 10) + ' vp' : '—';
}

function colorMode(value: number | undefined): string {
  if (value === 0) { return '深色'; }
  if (value === 1) { return '浅色'; }
  return '未设置';
}

function widthBreakpointText(value: WidthBreakpoint): string {
  if (value === WidthBreakpoint.WIDTH_XS) { return 'XS (<320vp)'; }
  if (value === WidthBreakpoint.WIDTH_SM) { return 'SM (320–599vp)'; }
  if (value === WidthBreakpoint.WIDTH_MD) { return 'MD (600–839vp)'; }
  if (value === WidthBreakpoint.WIDTH_LG) { return 'LG (840–1439vp)'; }
  return 'XL (≥1440vp)';
}

function heightBreakpointText(value: HeightBreakpoint): string {
  if (value === HeightBreakpoint.HEIGHT_SM) { return 'SM (高宽比 <0.8)'; }
  if (value === HeightBreakpoint.HEIGHT_MD) { return 'MD (0.8–1.2)'; }
  return 'LG (≥1.2)';
}

/** UIContext 的窗口名由系统提供；无法解析时不得退回到当前置顶窗口。 */
export function resolveContextWindow(ui: UIContext): window.Window {
  const name = ui.getWindowName();
  if (!name) { throw new Error('无法确认 UIContext 所属窗口'); }
  return window.findWindow(name);
}

/** 只读取当前窗口与 UIContext；不截图、不修改宿主样式，也不推断未提供的对比度。 */
export class DesignProbe {
  private baseline: DesignBaseline | undefined = undefined;

  async capture(context: common.UIAbilityContext, ui: UIContext, tree?: ComponentTree): Promise<DesignSnapshot> {
    const snapshot = new DesignSnapshot();
    snapshot.timestamp = Date.now();
    snapshot.missing = [];
    const fontSizeScale = context.config.fontSizeScale ?? 1;
    let widthBreakpoint = 'unknown', heightBreakpoint = 'unknown';
    this.add(snapshot, '字体缩放', String(fontSizeScale), 'UIAbilityContext.config');
    this.add(snapshot, '颜色模式', colorMode(context.config.colorMode), 'UIAbilityContext.config');
    try {
      const host = resolveContextWindow(ui);
      const properties = host.getWindowProperties();
      try {
        widthBreakpoint = widthBreakpointText(ui.getWindowWidthBreakpoint());
        heightBreakpoint = heightBreakpointText(ui.getWindowHeightBreakpoint());
        this.add(snapshot, '横向断点', widthBreakpoint, 'UIContext');
        this.add(snapshot, '纵向断点', heightBreakpoint, 'UIContext');
      } catch (error) {
        snapshot.missing.push('断点: ' + errorText(error as Error));
      }
      const windowWidth = ui.px2vp(properties.windowRect.width);
      const windowHeight = ui.px2vp(properties.windowRect.height);
      this.add(snapshot, '窗口标识', String(properties.id), 'UIContext.getWindowName() → WindowProperties.id');
      this.add(snapshot, '窗口尺寸', vp(windowWidth) + ' × ' + vp(windowHeight),
        'window.getWindowProperties().windowRect（px→vp）');
      this.add(snapshot, '可绘制区域', vp(ui.px2vp(properties.drawableRect.width)) + ' × ' +
        vp(ui.px2vp(properties.drawableRect.height)), 'window.getWindowProperties().drawableRect（px→vp）');
      const system = host.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM);
      const cutout = host.getWindowAvoidArea(window.AvoidAreaType.TYPE_CUTOUT);
      const indicator = host.getWindowAvoidArea(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR);
      const keyboard = host.getWindowAvoidArea(window.AvoidAreaType.TYPE_KEYBOARD);
      this.add(snapshot, '系统避让', this.area(system, ui), 'getWindowAvoidArea(TYPE_SYSTEM)（px→vp）');
      this.add(snapshot, '挖孔避让', this.area(cutout, ui), 'getWindowAvoidArea(TYPE_CUTOUT)（px→vp）');
      this.add(snapshot, '导航条避让', this.area(indicator, ui), 'getWindowAvoidArea(TYPE_NAVIGATION_INDICATOR)（px→vp）');
      this.add(snapshot, '键盘避让', this.area(keyboard, ui), 'getWindowAvoidArea(TYPE_KEYBOARD)（px→vp）');
      const current = new DesignBaseline();
      current.windowId = properties.id;
      current.width = windowWidth; current.height = windowHeight;
      current.widthBreakpoint = widthBreakpoint; current.heightBreakpoint = heightBreakpoint;
      current.fontSizeScale = fontSizeScale;
      if (tree && tree.nodes.length) {
        const visible = tree.nodes.filter(node => node.visible && node.width > 0 && node.height > 0);
        const overflow = visible.filter(node => node.x < 0 || node.y < 0 ||
          node.x + node.width > windowWidth || node.y + node.height > windowHeight);
        const clipped = visible.filter(node => node.clipped);
        const smallTargets = visible.filter(node => (node.width < 44 || node.height < 44) &&
          node.attributes.some(attribute => /click|onClick|tap/i.test(attribute.key + ' ' + attribute.value)));
        const avoidRects = this.avoidRects([system, cutout, indicator, keyboard], ui);
        const safeAreaDeviations = visible.filter(node => avoidRects.some(rect =>
          this.intersects(node.x, node.y, node.width, node.height, rect.left, rect.top, rect.width, rect.height))).length;
        let overlaps = 0;
        for (let i = 0; i < visible.length; i++) {
          for (let j = i + 1; j < visible.length; j++) {
            const first = visible[i], second = visible[j];
            if (first.parentUniqueId !== second.parentUniqueId) { continue; }
            const width = Math.max(0, Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x));
            const height = Math.max(0, Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y));
            const area = width * height, minimum = Math.min(first.width * first.height, second.width * second.height);
            if (area > 0 && minimum > 0 && area / minimum > 0.2) { overlaps++; }
          }
        }
        this.add(snapshot, '组件快照', String(tree.nodes.length) + ' 节点' + (tree.truncated ? '（已截断）' : ''),
          'ComponentInspector.snapshot(fast)');
        this.add(snapshot, '布局溢出', String(overflow.length) + ' 个节点', 'ComponentInspector 与窗口矩形比较（启发式）');
        this.add(snapshot, '裁切线索', String(clipped.length) + ' 个节点', 'ComponentInspector.clipped');
        this.add(snapshot, '疑似重叠', String(overlaps) + ' 对同级节点', 'ComponentInspector 同级矩形交叠（启发式）');
        this.add(snapshot, '小触控目标', String(smallTargets.length) + ' 个节点', 'ComponentInspector 属性与 44vp 阈值（启发式）');
        this.add(snapshot, '安全区偏差', String(safeAreaDeviations) + ' 个节点',
          'ComponentInspector 与系统/挖孔/导航/键盘避让区交叠（启发式）');
        current.nodes = tree.nodes.length; current.overflow = overflow.length; current.clipped = clipped.length;
        current.overlaps = overlaps; current.smallTargets = smallTargets.length;
        current.safeAreaDeviations = safeAreaDeviations;
        for (const missing of tree.missing) { snapshot.missing.push('组件快照: ' + missing); }
      } else {
        snapshot.missing.push('布局证据: 组件树未采集');
      }
      if (this.baseline?.windowId === current.windowId) {
        const changed = this.baseline.widthBreakpoint !== current.widthBreakpoint ||
          this.baseline.heightBreakpoint !== current.heightBreakpoint ||
          Math.abs(this.baseline.width - current.width) >= 1 || Math.abs(this.baseline.height - current.height) >= 1;
        this.add(snapshot, '断点变化', changed ?
          this.baseline.widthBreakpoint + '×' + this.baseline.heightBreakpoint + ' → ' +
            current.widthBreakpoint + '×' + current.heightBreakpoint + ' · ' +
            vp(this.baseline.width) + '×' + vp(this.baseline.height) + ' → ' + vp(current.width) + '×' + vp(current.height) :
          '未检测到变化（调整窗口、旋转或分屏后再次刷新）', '本次与上一次运行时采样');
        this.add(snapshot, '布局变化', '溢出 ' + this.signed(current.overflow - this.baseline.overflow) +
          ' · 裁切 ' + this.signed(current.clipped - this.baseline.clipped) +
          ' · 重叠 ' + this.signed(current.overlaps - this.baseline.overlaps) +
          ' · 小热区 ' + this.signed(current.smallTargets - this.baseline.smallTargets) +
          ' · 安全区 ' + this.signed(current.safeAreaDeviations - this.baseline.safeAreaDeviations),
          '本次与上一次 ComponentInspector 采样差值');
        this.add(snapshot, '字体缩放变化', this.baseline.fontSizeScale + ' → ' + current.fontSizeScale,
          'UIAbilityContext.config 前后采样');
      } else {
        this.add(snapshot, '断点变化', '尚无前一帧（调整窗口、旋转或分屏后再次刷新）', '本次与上一次运行时采样');
        snapshot.missing.push('断点变化: 尚无前一帧；调整窗口、旋转或分屏后再次刷新');
      }
      this.baseline = current;
      snapshot.missing.push('对比度: 需截图/像素采样或人工设计核验');
      snapshot.missing.push('读屏顺序: 需无障碍树或人工操作验证');
    } catch (error) {
      this.baseline = undefined;
      snapshot.missing.push('窗口: ' + errorText(error as Error));
    }
    if (!snapshot.fields.length) { snapshot.missing.push('没有取得可展示的设计证据'); }
    return snapshot;
  }

  private add(snapshot: DesignSnapshot, label: string, value: string, source: string): void {
    snapshot.fields.push({ label: label, value: value || '—', source: source });
  }

  private area(value: window.AvoidArea, ui: UIContext): string {
    return '上 ' + vp(ui.px2vp(value.topRect.height)) + ' · 下 ' + vp(ui.px2vp(value.bottomRect.height)) +
      ' · 左 ' + vp(ui.px2vp(value.leftRect.width)) + ' · 右 ' + vp(ui.px2vp(value.rightRect.width));
  }

  private avoidRects(values: window.AvoidArea[], ui: UIContext): window.Rect[] {
    const result: window.Rect[] = [];
    for (const value of values) {
      for (const rect of [value.topRect, value.bottomRect, value.leftRect, value.rightRect]) {
        if (rect.width > 0 && rect.height > 0) {
          result.push({ left: ui.px2vp(rect.left), top: ui.px2vp(rect.top),
            width: ui.px2vp(rect.width), height: ui.px2vp(rect.height) });
        }
      }
    }
    return result;
  }

  private intersects(x: number, y: number, width: number, height: number,
    otherX: number, otherY: number, otherWidth: number, otherHeight: number): boolean {
    return Math.min(x + width, otherX + otherWidth) - Math.max(x, otherX) > 1 &&
      Math.min(y + height, otherY + otherHeight) - Math.max(y, otherY) > 1;
  }

  private signed(value: number): string {
    return value > 0 ? '+' + value : String(value);
  }
}
