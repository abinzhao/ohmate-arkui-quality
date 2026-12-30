/**
 * HAR 面板视觉令牌：颜色使用 sys.color.*，跟随宿主深浅色。
 * 面板固定为单一紧凑密度，交互目标不低于 44vp，只读表格行允许 40vp。
 */
import { PersistenceV2 } from '@kit.ArkUI';

/** 面板偏好按宿主持久化；持久化不可用时退回内存默认值，不影响面板可用性。 */
@ObservedV2
export class PanelPreference {
  /** 页面内 vConsole 默认关闭，开启后才加载并注入控制台。 */
  @Trace webConsole: boolean = false;
}

export function panelPreference(): PanelPreference {
  try {
    const stored: PanelPreference | undefined =
      PersistenceV2.connect(PanelPreference, 'quallens.panel.preference', () => new PanelPreference());
    return stored ?? new PanelPreference();
  } catch (_) { return new PanelPreference(); }
}

export class PanelMetrics {
  readonly pagePadding: number = 12;
  readonly sectionGap: number = 10;
  readonly itemGap: number = 8;
  readonly tableRow: number = 40;
  readonly listRow: number = 48;
  readonly labelSize: number = 12;
  readonly bodySize: number = 13;
  readonly titleSize: number = 16;
  readonly controlHeight: number = 44;
  readonly toolbarHeight: number = 44;
}

export class PanelTheme {
  static readonly wideAt: number = 640;
  static readonly headerHeight: number = 48;
  static readonly buttonRadius: number = 8;
  static readonly cardRadius: number = 14;
  static readonly sheetRadius: number = 20;
  static readonly moduleHeight: number = 48;
  static readonly tile: number = 31;
  static readonly tileRadius: number = 9;
  static readonly gap: number = 10;
  static readonly padding: number = 12;
  static readonly titleSize: number = 15;
  static readonly subtitleSize: number = 12;
  static readonly headingSize: number = 16;
  static readonly smallSize: number = 11;
  static readonly badgeSize: number = 11;
  static readonly actionHeight: number = 44;
  static readonly chipHeight: number = 44;
  static readonly toolbarHeight: number = 44;
  static readonly iconButton: number = 44;
  static readonly touchHeight: number = 44;
  static readonly divider: number = 0.5;
}
