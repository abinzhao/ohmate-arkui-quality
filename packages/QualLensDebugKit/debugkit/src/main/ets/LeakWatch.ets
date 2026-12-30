import { jsLeakWatcher } from '@kit.PerformanceAnalysisKit';
import { deviceInfo } from '@kit.BasicServicesKit';
import { canUseLeakWatcher, normalizeApiLevel } from './RuntimeCapabilities';
import { errorText } from './RuntimeTypes';

/** Debug-only ArkTS leak watcher. Enabling it has runtime cost; production never calls this helper. */
export class LeakWatch {
  private static active: boolean = false;
  static start(onLeak: (files: string[]) => void): string {
    if (LeakWatch.active) { return 'already-active'; }
    const api = normalizeApiLevel(deviceInfo.sdkApiVersion);
    if (!canUseLeakWatcher(api)) {
      return 'unavailable: 需要 API 20+（当前 API ' + (api > 0 ? String(api) : '未知') + '），未接入 jsLeakWatcher';
    }
    try {
      jsLeakWatcher.enableLeakWatcher(true, ['CustomComponent'], (files: string[]) => onLeak(files));
      LeakWatch.active = true;
      return 'active';
    } catch (error) {
      return 'unavailable: ' + errorText(error as Error);
    }
  }
  static isActive(): boolean { return LeakWatch.active; }
  static stop(): void {
    if (!LeakWatch.active) { return; }
    try { jsLeakWatcher.enableLeakWatcher(false, [], () => {}); } catch (_) { /* best effort */ }
    LeakWatch.active = false;
  }
}
