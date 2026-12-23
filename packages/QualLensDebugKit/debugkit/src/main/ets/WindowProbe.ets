import { UIContext } from '@kit.ArkUI';
import lazy { uiObserver } from '@kit.ArkUI';
import { EventStore } from './EventStore';
import { PerformanceMonitor } from './Performance';
import { errorText } from './RuntimeTypes';

function navStateText(state: uiObserver.NavDestinationState): string {
  if (state === uiObserver.NavDestinationState.ON_SHOWN) { return '已显示'; }
  if (state === uiObserver.NavDestinationState.ON_HIDDEN) { return '已隐藏'; }
  if (state === uiObserver.NavDestinationState.ON_APPEAR) { return '已挂载'; }
  if (state === uiObserver.NavDestinationState.ON_DISAPPEAR) { return '已卸载'; }
  if (state === uiObserver.NavDestinationState.ON_WILL_SHOW) { return '即将显示'; }
  if (state === uiObserver.NavDestinationState.ON_WILL_HIDE) { return '即将隐藏'; }
  if (state === uiObserver.NavDestinationState.ON_WILL_APPEAR) { return '即将挂载'; }
  if (state === uiObserver.NavDestinationState.ON_WILL_DISAPPEAR) { return '即将卸载'; }
  if (state === uiObserver.NavDestinationState.ON_ACTIVE) { return '已激活'; }
  if (state === uiObserver.NavDestinationState.ON_INACTIVE) { return '未激活'; }
  if (state === uiObserver.NavDestinationState.ON_BACKPRESS) { return '返回键'; }
  return String(state);
}

function pageStateText(state: uiObserver.RouterPageState): string {
  if (state === uiObserver.RouterPageState.ABOUT_TO_APPEAR) { return '即将出现'; }
  if (state === uiObserver.RouterPageState.ABOUT_TO_DISAPPEAR) { return '即将消失'; }
  if (state === uiObserver.RouterPageState.ON_PAGE_SHOW) { return '已显示'; }
  if (state === uiObserver.RouterPageState.ON_PAGE_HIDE) { return '已隐藏'; }
  if (state === uiObserver.RouterPageState.ON_BACK_PRESS) { return '返回键'; }
  return String(state);
}

export class WindowProbe {
  private ui: UIContext;
  private windowId: string;
  private events: EventStore;
  private performance: PerformanceMonitor;
  private currentPage: string = 'unknown';
  private draw: (() => void) | undefined = undefined;
  private active: boolean = false;
  private navigation: (info: uiObserver.NavDestinationInfo) => void;
  private navigationSwitch: (info: uiObserver.NavDestinationSwitchInfo) => void;
  private page: (info: uiObserver.RouterPageInfo) => void;
  constructor(ui: UIContext, windowId: string, events: EventStore, performance: PerformanceMonitor,
    pageChanged: (page: string) => void) {
    this.ui = ui;
    this.windowId = windowId;
    this.events = events;
    this.performance = performance;
    this.navigation = (info: uiObserver.NavDestinationInfo) => {
      if (!this.active) { return; }
      const name = typeof info.name === 'string' ? info.name : 'resource-' + info.name.id;
      if (name.startsWith('quallens.')) { return; }
      this.events.record('navigation', name + ' · ' + navStateText(info.state), '', '', 'info',
        this.events.module, { windowId: windowId, page: name });
      if (info.state === uiObserver.NavDestinationState.ON_SHOWN) {
        pageChanged(name);
      }
    };
    this.navigationSwitch = (info: uiObserver.NavDestinationSwitchInfo) => {
      // NavBar has no NavDestination ON_SHOWN event. Ignore the panel's own return to its home.
      if (!this.active || typeof info.to !== 'string' || typeof info.from === 'string') { return; }
      const from = info.from as uiObserver.NavDestinationInfo;
      const fromName: string = typeof from.name === 'string' ? from.name : 'resource-' + from.name.id;
      if (fromName.startsWith('quallens.')) { return; }
      const id: ResourceStr = from.navigationId;
      pageChanged('navBar:' + (typeof id === 'string' ? id : 'resource-' + id.id));
    };
    this.page = (info: uiObserver.RouterPageInfo) => {
      if (!this.active) { return; }
      this.events.record('router', info.name + ' · ' + pageStateText(info.state), '', '', 'info',
        this.events.module, { windowId: windowId, page: info.name });
      if (info.state === uiObserver.RouterPageState.ON_PAGE_SHOW) { pageChanged(info.name); }
    };
  }
  setPage(page: string): void { this.currentPage = page; }
  start(frames: boolean = true): void {
    if (this.active) { return; }
    this.active = true;
    try {
      this.ui.getUIObserver().on('navDestinationUpdate', this.navigation);
      this.ui.getUIObserver().on('navDestinationSwitch', this.navigationSwitch);
      this.ui.getUIObserver().on('routerPageUpdate', this.page);
      if (frames) {
        // API12 UIObserver observes drawing without requesting another Vsync.
        // Reposting FrameCallback makes an otherwise idle window continuously render.
        const draw = (): void => {
          if (this.active && this.draw === draw) {
            this.performance.observeFrame({ windowId: this.windowId, page: this.currentPage });
          }
        };
        this.draw = draw;
        this.ui.getUIObserver().on('willDraw', draw);
      }
    } catch (error) { this.stop(); throw error as Error; }
  }
  stop(): void {
    this.active = false;
    const draw = this.draw;
    this.draw = undefined;
    if (draw) {
      try { this.ui.getUIObserver().off('willDraw', draw); } catch (error) {
        this.events.log('warn', 'window', errorText(error as Error));
      }
    }
    try { this.ui.getUIObserver().off('navDestinationUpdate', this.navigation); } catch (error) {
      this.events.log('warn', 'window', errorText(error as Error));
    }
    try { this.ui.getUIObserver().off('navDestinationSwitch', this.navigationSwitch); } catch (error) {
      this.events.log('warn', 'window', errorText(error as Error));
    }
    try { this.ui.getUIObserver().off('routerPageUpdate', this.page); } catch (error) {
      this.events.log('warn', 'window', errorText(error as Error));
    }
  }
}
