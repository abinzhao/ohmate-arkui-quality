import { jsLeakWatcher } from '@kit.PerformanceAnalysisKit';
import { errorText } from './RuntimeTypes';

/** Debug-only ArkTS leak watcher. Enabling it has runtime cost; production never calls this helper. */
export class LeakWatch {
  private static active: boolean = false;
  static start(onLeak: (files: string[]) => void): string {
    if (LeakWatch.active) { return 'already-active'; }
    try {
      jsLeakWatcher.enableLeakWatcher(true, ['CustomComponent'], (files: string[]) => onLeak(files));
      LeakWatch.active = true;
      return 'active';
    } catch (error) {
      return 'unavailable: ' + errorText(error as Error);
    }
  }
  static stop(): void {
    if (!LeakWatch.active) { return; }
    try { jsLeakWatcher.enableLeakWatcher(false, [], () => {}); } catch (_) { /* best effort */ }
    LeakWatch.active = false;
  }
}
