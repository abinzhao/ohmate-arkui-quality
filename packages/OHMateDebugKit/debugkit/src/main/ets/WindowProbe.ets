import { FrameCallback, UIContext } from '@kit.ArkUI';
import lazy { uiObserver } from '@kit.ArkUI';
import { EventStore } from './EventStore';
import { PerformanceMonitor } from './Performance';
import { errorText } from './RuntimeTypes';

class WindowFrameProbe extends FrameCallback {
  active: boolean = true;
  private ui: UIContext;
  private performance: PerformanceMonitor;
  constructor(ui: UIContext, performance: PerformanceMonitor) {
    super(); this.ui = ui; this.performance = performance;
  }
  onFrame(frameTimeInNano: number): void {
    if (!this.active) { return; }
    this.performance.frame(frameTimeInNano / 1000000);
    this.ui.postFrameCallback(this);
  }
}
export class WindowProbe {
  private ui: UIContext;
  private events: EventStore;
  private performance: PerformanceMonitor;
  private frame: WindowFrameProbe | undefined = undefined;
  private active: boolean = false;
  private navigation: (info: uiObserver.NavDestinationInfo) => void;
  private navigationSwitch: (info: uiObserver.NavDestinationSwitchInfo) => void;
  private page: (info: uiObserver.RouterPageInfo) => void;
  constructor(ui: UIContext, windowId: string, events: EventStore, performance: PerformanceMonitor,
    pageChanged: (page: string) => void) {
    this.ui = ui; this.events = events; this.performance = performance;
    this.navigation = (info: uiObserver.NavDestinationInfo) => {
      if (!this.active) { return; }
      this.events.windowId = windowId;
      this.events.record('navigation', info.name + ' state=' + info.state);
      if (info.state === uiObserver.NavDestinationState.ON_SHOWN) {
        pageChanged(typeof info.name === 'string' ? info.name : 'resource-' + info.name.id);
      }
    };
    this.navigationSwitch = (info: uiObserver.NavDestinationSwitchInfo) => {
      // NavBar has no NavDestination ON_SHOWN event. Ignore the panel's own return to its home.
      if (!this.active || typeof info.to !== 'string' || typeof info.from === 'string') { return; }
      const from = info.from as uiObserver.NavDestinationInfo;
      const fromName: string = typeof from.name === 'string' ? from.name : 'resource-' + from.name.id;
      if (fromName.startsWith('ohmate.')) { return; }
      const id: ResourceStr = from.navigationId;
      this.events.windowId = windowId;
      pageChanged('navBar:' + (typeof id === 'string' ? id : 'resource-' + id.id));
    };
    this.page = (info: uiObserver.RouterPageInfo) => {
      if (!this.active) { return; }
      this.events.windowId = windowId;
      this.events.record('router', info.name + ' state=' + info.state);
      if (info.state === uiObserver.RouterPageState.ON_PAGE_SHOW) { pageChanged(info.name); }
    };
  }
  start(frames: boolean = true): void {
    if (this.active) { return; }
    this.active = true;
    try {
      this.ui.getUIObserver().on('navDestinationUpdate', this.navigation);
      this.ui.getUIObserver().on('navDestinationSwitch', this.navigationSwitch);
      this.ui.getUIObserver().on('routerPageUpdate', this.page);
      if (frames) { this.frame = new WindowFrameProbe(this.ui, this.performance); this.ui.postFrameCallback(this.frame); }
    } catch (error) { this.stop(); throw error as Error; }
  }
  stop(): void {
    this.active = false;
    if (this.frame) { this.frame.active = false; this.frame = undefined; }
    // UIContext has no cancellation API for an already posted frame. The inactive callback exits without reposting.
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
