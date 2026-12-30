import { ComponentContent, UIContext, display, window } from '@kit.ArkUI';
import { AbilityConstant, common } from '@kit.AbilityKit';
import { DebugRuntime, RuntimeSurface } from './DebugRuntime';
import { ComponentRecord } from './ComponentInspector';
import { DebugPanelModel } from './DebugPanelModel';
import { resolveContextWindow } from './DesignProbe';
import lazy { DebugPanel } from './DebugPanel';
import { SafeBounds, avoidCrease, constrainEntry, localSafeBounds, panelTouchTarget } from './PanelLogic';

export interface OverlayOptions {
  windowId: string;
  rootId: string;
  hiddenPages?: string[];
  presentationScope?: string;
  /** Opt in when the host has no separate enable control; clicking is still required to start collection. */
  activationEntry?: boolean;
}
@ObservedV2
class OverlayState {
  @Trace visible: boolean = false;
  @Trace available: boolean = false;
  @Trace collapsed: boolean = false;
  @Trace x: number = 4;
  @Trace y: number = 240;
  @Trace bounds: SafeBounds = new SafeBounds();
  @Trace selected: ComponentRecord | undefined = undefined;
  readonly panel: DebugPanelModel;
  readonly activationEntry: boolean;
  private startX: number = 0;
  private startY: number = 0;
  private windowBounds: SafeBounds = new SafeBounds();
  private area: Area | undefined;
  constructor(panel: DebugPanelModel, activationEntry: boolean) {
    this.panel = panel; this.activationEntry = activationEntry;
  }
  activate(): void {
    this.panel.run(async () => {
      await this.panel.runtime.setEnabled(true);
      if (this.available && this.visible) { this.panel.open(); }
    });
  }
  resize(bounds: SafeBounds): void {
    this.windowBounds = bounds;
    this.layout();
  }
  measured(area: Area): void {
    this.area = area;
    this.layout();
  }
  private layout(): void {
    const area = this.area;
    this.bounds = area ? localSafeBounds(this.windowBounds, Number(area.globalPosition.x),
      Number(area.globalPosition.y), Number(area.width), Number(area.height)) : this.windowBounds;
    const point = constrainEntry(this.x, this.y, this.bounds, true); this.x = point.x; this.y = point.y;
  }
  start(): void { this.startX = this.x; this.startY = this.y; }
  drag(dx: number, dy: number, snap: boolean): void {
    const point = constrainEntry(this.startX + dx, this.startY + dy, this.bounds, snap);
    this.x = point.x; this.y = point.y;
  }
  panelHeight(): number {
    // 面板默认占满宿主可用高度；键盘弹出时由 avoidAreaChange 重新收敛。
    return Math.max(0, this.bounds.height - this.bounds.top - this.bounds.bottom);
  }
}

@ComponentV2
struct OverlayView {
  @Require @Param state: OverlayState;
  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.state.visible && this.state.selected && !this.state.panel.opened) {
        Stack() {
          Column().width('100%').height('100%')
            .backgroundColor($r('sys.color.background_emphasize')).opacity(0.14)
            .hitTestBehavior(HitTestMode.None)
          Column().width('100%').height('100%').border({ width: 1, color: $r('sys.color.font_primary') })
            .hitTestBehavior(HitTestMode.None)
        }.width(this.state.selected.width).height(this.state.selected.height)
          .position({ x: this.state.selected.x, y: this.state.selected.y })
          .padding(2).border({ width: 2, color: $r('sys.color.background_emphasize') })
          .hitTestBehavior(HitTestMode.None).accessibilityLevel('no')
      }
      // Mount on first open, then preserve native scroll positions, drafts and the navigation stack.
      if (this.state.panel.mounted) {
        DebugPanel({ model: this.state.panel })
          .width(Math.max(0, this.state.bounds.width - this.state.bounds.left - this.state.bounds.right))
          .height(this.state.panelHeight())
          .position({ x: this.state.bounds.left, y: this.state.bounds.height - this.state.bounds.bottom - this.state.panelHeight() })
          .visibility(this.state.visible && this.state.panel.opened ? Visibility.Visible : Visibility.None)
          .hitTestBehavior(HitTestMode.BLOCK_HIERARCHY)
      }
      // Keep the entry after the panel so the overlay clip follows the measured window.
      if ((this.state.visible || (this.state.activationEntry && this.state.available)) && !this.state.panel.opened) {
        Button(!this.state.visible && this.state.panel.error ? '!' : this.state.collapsed ? '·' : 'O',
          { type: ButtonType.Circle })
          .width(44).height(44).position({ x: this.state.x, y: this.state.y })
          .id(this.state.visible ? 'quallens.entry' : 'quallens.activate').hitTestBehavior(HitTestMode.BLOCK_HIERARCHY)
          .backgroundColor($r('sys.color.background_emphasize'))
          .fontSize(this.state.collapsed ? 34 : 26).fontWeight(FontWeight.Bold)
          .fontColor(Color.White)
          .enabled(!this.state.panel.busy)
          .accessibilityText(!this.state.visible ? (this.state.panel.error ? '启用失败，点击重试' : '启用调试采集') :
            this.state.collapsed ? '展开调试入口' : '打开调试中心')
          .accessibilityDescription('可拖动，长按收起')
          .onClick(() => {
            if (this.state.collapsed) { this.state.collapsed = false; }
            else if (!this.state.visible) { this.state.activate(); }
            else { this.state.panel.open(); }
          })
          .gesture(GestureGroup(GestureMode.Exclusive,
            LongPressGesture().onAction(() => { this.state.collapsed = true; }),
            PanGesture({ direction: PanDirection.All, distance: 8 })
              .onActionStart(() => this.state.start())
              .onActionUpdate((event: GestureEvent) => this.state.drag(event.offsetX, event.offsetY, false))
              .onActionEnd((event: GestureEvent) => this.state.drag(event.offsetX, event.offsetY, true))
              .onActionCancel(() => this.state.drag(0, 0, true))))
      }
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent)
      .onAreaChange((_previous: Area, current: Area) => this.state.measured(current))
      .id('quallens.overlay')
  }
}
@Builder
function buildOverlay(state: OverlayState) {
  // An unmodified custom root creates BuilderProxyNode, which blocks sibling touch testing.
  OverlayView({ state: state }).hitTestBehavior(HitTestMode.Transparent)
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
}

/** One content node and listener set per window. The host forwards Back to handleBack(). */
export class DebugOverlay implements RuntimeSurface {
  readonly panel: DebugPanelModel;
  private ui: UIContext;
  private hostWindow: window.Window;
  private state: OverlayState;
  private content: ComponentContent<OverlayState> | undefined;
  private unregister: (() => void) | undefined;
  private disposed: boolean = false;
  private sizeListener: (size: window.Size) => void;
  private avoidListener: (area: window.AvoidAreaOptions) => void;
  private appContext: common.ApplicationContext;
  private environmentListener: number = -1;
  private displayListening: boolean = false;
  private foldListening: boolean = false;
  private foldListener: (status: display.FoldStatus) => void = () => this.resize();
  private lastAreas: Map<window.AvoidAreaType, window.AvoidArea> = new Map();
  private missingAreas: Set<number> = new Set();
  private displayListener: (id: number) => void = () => this.resize();
  private geometryRevision: number = 0;
  private constructor(runtime: DebugRuntime, ui: UIContext, context: common.UIAbilityContext,
    hostWindow: window.Window, options: OverlayOptions) {
    this.ui = ui; this.hostWindow = hostWindow;
    this.appContext = context.getApplicationContext();
    this.panel = new DebugPanelModel(runtime, ui, context, options.windowId);
    if (options.presentationScope) { this.panel.presentationScope = options.presentationScope; }
    this.state = new OverlayState(this.panel, options.activationEntry === true);
    this.sizeListener = () => this.resize();
    this.avoidListener = () => this.resize();
  }
  static async attach(runtime: DebugRuntime, ui: UIContext, context: common.UIAbilityContext, options: OverlayOptions): Promise<DebugOverlay> {
    const hostWindow = resolveContextWindow(ui);
    const overlay = new DebugOverlay(runtime, ui, context, hostWindow, options);
    try {
      hostWindow.on('windowSizeChange', overlay.sizeListener);
      hostWindow.on('avoidAreaChange', overlay.avoidListener);
      try { hostWindow.on('displayIdChange', overlay.displayListener); overlay.displayListening = true; }
      catch (_) { /* 旧窗口类型仍可通过尺寸事件刷新。 */ }
      try {
        if (display.isFoldable()) { display.on('foldStatusChange', overlay.foldListener); overlay.foldListening = true; }
      } catch (_) { /* 当前设备未提供折展事件。 */ }
      overlay.environmentListener = overlay.appContext.on('environment', {
        onConfigurationUpdated: config => overlay.updateEnvironment(config.fontSizeScale),
        onMemoryLevel: (level: AbilityConstant.MemoryLevel) => runtime.recordMemoryLevel(level)
      });
      overlay.unregister = runtime.registerWindow(options.windowId, ui, options.rootId, overlay, options.hiddenPages ?? []);
      return overlay;
    } catch (error) { overlay.dispose(); throw error as Error; }
  }
  private mount(): void {
    if (this.content) { return; }
    this.resize();
    this.content = new ComponentContent(this.ui, wrapBuilder(buildOverlay), this.state);
    this.ui.getOverlayManager().addComponentContent(this.content);
  }
  private resize(): void {
    if (this.disposed) { return; }
    const bounds = new SafeBounds();
    const revision = ++this.geometryRevision;
    let properties: window.WindowProperties;
    try { properties = this.hostWindow.getWindowProperties(); this.missingAreas.delete(-1); }
    catch (error) { this.reportGeometry(-1, error as Error); return; }
    if (properties.windowRect.width <= 0 || properties.windowRect.height <= 0) { return; }
    const rect = properties.windowRect;
    let target: number = 48;
    try {
      const screen = display.getDisplayByIdSync(properties.displayId);
      target = panelTouchTarget(screen.xDPI, screen.yDPI, this.ui.vp2px(1));
    } catch (_) { /* Physical density unavailable; retain the recommended vp target. */ }
    bounds.width = this.ui.px2vp(rect.width); bounds.height = this.ui.px2vp(rect.height);
    for (const type of [window.AvoidAreaType.TYPE_SYSTEM, window.AvoidAreaType.TYPE_CUTOUT,
      window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR, window.AvoidAreaType.TYPE_KEYBOARD]) {
      let area = this.lastAreas.get(type);
      try { area = this.hostWindow.getWindowAvoidArea(type); this.lastAreas.set(type, area); this.missingAreas.delete(type); }
      catch (error) { this.reportGeometry(type, error as Error); if (!area) { return; } }
      bounds.left = Math.max(bounds.left, this.ui.px2vp(area.leftRect.width));
      bounds.right = Math.max(bounds.right, this.ui.px2vp(area.rightRect.width));
      bounds.top = Math.max(bounds.top, this.ui.px2vp(area.topRect.height));
      bounds.bottom = Math.max(bounds.bottom, this.ui.px2vp(area.bottomRect.height));
    }
    if (this.foldListening) {
      try {
        const region = display.getCurrentFoldCreaseRegion();
        if (properties.displayId === region.displayId && display.getFoldStatus() !== display.FoldStatus.FOLD_STATUS_FOLDED) {
          for (const crease of region.creaseRects) {
            avoidCrease(bounds, this.ui.px2vp(crease.left - rect.left), this.ui.px2vp(crease.top - rect.top),
              this.ui.px2vp(crease.width), this.ui.px2vp(crease.height));
          }
        }
      } catch (error) { this.reportGeometry(-2, error as Error); }
    }
    this.ui.runScopedTask(() => {
      if (this.disposed || revision !== this.geometryRevision) { return; }
      this.panel.setWindowDisplay(properties.displayId);
      this.panel.touchTarget = target;
      this.state.resize(bounds);
    });
  }
  private reportGeometry(key: number, error: Error): void {
    if (!this.missingAreas.has(key)) { this.missingAreas.add(key); this.panel.runtime.report(error); }
  }
  private updateEnvironment(scale?: number): void {
    if (this.disposed) { return; }
    this.ui.runScopedTask(() => {
      if (this.disposed) { return; }
      this.panel.updatePresentation(scale);
      // ComponentContent (API12+) needs an explicit environment refresh for resource colors and fonts.
      this.content?.updateConfiguration();
      this.resize();
    });
  }
  visible(enabled: boolean, available: boolean = enabled): void {
    if (this.disposed) { return; }
    this.ui.runScopedTask(() => {
      this.state.visible = enabled;
      this.state.available = available;
      // Hosts with their own enable button need no invisible native overlay before first activation.
      if (enabled || (this.state.activationEntry && available)) { this.mount(); }
      if (!enabled) { this.panel.close(); this.state.selected = undefined; }
    });
  }
  open(): void { if (!this.disposed && this.state.visible) { this.ui.runScopedTask(() => this.panel.open()); } }
  close(): void { if (!this.disposed) { this.ui.runScopedTask(() => this.panel.close()); } }
  handleBack(): boolean {
    if (this.disposed || !this.state.visible) { return false; }
    return this.panel.back();
  }
  highlight(component: ComponentRecord | undefined): void {
    if (!this.disposed) { this.ui.runScopedTask(() => { this.state.selected = component; }); }
  }
  dispose(): void {
    if (this.disposed) { return; }
    this.disposed = true;
    this.state.available = false;
    this.state.visible = false;
    if (this.environmentListener >= 0) {
      this.appContext.off('environment', this.environmentListener).catch((error: Error) => this.panel.runtime.report(error));
      this.environmentListener = -1;
    }
    const unregister = this.unregister; this.unregister = undefined; unregister?.();
    this.panel.dispose();
    if (this.displayListening) { try { this.hostWindow.off('displayIdChange', this.displayListener); } catch (_) {} }
    if (this.foldListening) { try { display.off('foldStatusChange', this.foldListener); } catch (_) {} }
    try { this.hostWindow.off('windowSizeChange', this.sizeListener); } catch (error) { this.panel.runtime.report(error as Error); }
    try { this.hostWindow.off('avoidAreaChange', this.avoidListener); } catch (error) { this.panel.runtime.report(error as Error); }
    if (this.content) {
      try { this.ui.getOverlayManager().removeComponentContent(this.content); }
      finally { this.content.dispose(); this.content = undefined; }
    }
  }
}
export async function attachDebugOverlay(runtime: DebugRuntime, ui: UIContext, context: common.UIAbilityContext,
  options: OverlayOptions): Promise<DebugOverlay> {
  return DebugOverlay.attach(runtime, ui, context, options);
}
