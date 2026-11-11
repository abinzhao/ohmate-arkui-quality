import { UIContext, window } from '@kit.ArkUI';
import { common } from '@kit.AbilityKit';
import { errorText } from './RuntimeTypes';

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

function px(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 10) / 10) + ' px' : '—';
}

function breakpoint(value: WidthBreakpoint | HeightBreakpoint): string {
  return String(value);
}

/** 只读取当前窗口与 UIContext；不截图、不修改宿主样式，也不推断未提供的对比度。 */
export class DesignProbe {
  async capture(context: common.UIAbilityContext, ui: UIContext): Promise<DesignSnapshot> {
    const snapshot = new DesignSnapshot();
    snapshot.timestamp = Date.now();
    snapshot.missing = [];
    this.add(snapshot, '字体缩放', String(context.config.fontSizeScale ?? 1), 'UIAbilityContext.config');
    this.add(snapshot, '颜色模式', String(context.config.colorMode ?? 'unknown'), 'UIAbilityContext.config');
    try {
      this.add(snapshot, '横向断点', breakpoint(ui.getWindowWidthBreakpoint()), 'UIContext');
      this.add(snapshot, '纵向断点', breakpoint(ui.getWindowHeightBreakpoint()), 'UIContext');
    } catch (error) {
      snapshot.missing.push('断点: ' + errorText(error as Error));
    }
    try {
      const host = await window.getLastWindow(context);
      const properties = host.getWindowProperties();
      this.add(snapshot, '窗口尺寸', px(properties.windowRect.width) + ' × ' + px(properties.windowRect.height),
        'window.getWindowProperties().windowRect');
      this.add(snapshot, '可绘制区域', px(properties.drawableRect.width) + ' × ' + px(properties.drawableRect.height),
        'window.getWindowProperties().drawableRect');
      const system = host.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM);
      const cutout = host.getWindowAvoidArea(window.AvoidAreaType.TYPE_CUTOUT);
      const indicator = host.getWindowAvoidArea(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR);
      const keyboard = host.getWindowAvoidArea(window.AvoidAreaType.TYPE_KEYBOARD);
      this.add(snapshot, '系统避让', this.area(system), 'getWindowAvoidArea(TYPE_SYSTEM)');
      this.add(snapshot, '挖孔避让', this.area(cutout), 'getWindowAvoidArea(TYPE_CUTOUT)');
      this.add(snapshot, '导航条避让', this.area(indicator), 'getWindowAvoidArea(TYPE_NAVIGATION_INDICATOR)');
      this.add(snapshot, '键盘避让', this.area(keyboard), 'getWindowAvoidArea(TYPE_KEYBOARD)');
    } catch (error) {
      snapshot.missing.push('窗口: ' + errorText(error as Error));
    }
    if (!snapshot.fields.length) { snapshot.missing.push('没有取得可展示的设计证据'); }
    return snapshot;
  }

  private add(snapshot: DesignSnapshot, label: string, value: string, source: string): void {
    snapshot.fields.push({ label: label, value: value || '—', source: source });
  }

  private area(value: window.AvoidArea): string {
    return '上 ' + px(value.topRect.height) + ' · 下 ' + px(value.bottomRect.height) +
      ' · 左 ' + px(value.leftRect.width) + ' · 右 ' + px(value.rightRect.width);
  }
}
