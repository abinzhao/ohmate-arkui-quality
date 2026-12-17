import lazy { hidebug } from '@kit.PerformanceAnalysisKit';
import { deviceInfo } from '@kit.BasicServicesKit';
import { errorText } from './RuntimeTypes';
import { normalizeApiLevel } from './RuntimeCapabilities';

export interface SystemTraceStartResult {
  status: string;
  path?: string;
  note?: string;
}

export interface SystemTraceStopResult {
  status: string;
  note?: string;
}

/** HiDebug Trace 采集按 API 12+ 门控；开始/停止成对，限额默认 8 MiB。 */
export class SystemTrace {
  private static active: boolean = false;
  static start(limitBytes: number = 8 * 1024 * 1024): SystemTraceStartResult {
    const api = normalizeApiLevel(deviceInfo.sdkApiVersion);
    if (api < 12) {
      return { status: 'unavailable', note: '需要 API 12+；当前 API ' + (api > 0 ? String(api) : '未知') + '，HiDebug Trace 不可用' };
    }
    if (SystemTrace.active) { return { status: 'active', note: 'Trace 已在进行中，未重复启动' }; }
    try {
      const path = hidebug.startAppTraceCapture([hidebug.tags.ARKUI, hidebug.tags.ARK], hidebug.TraceFlag.MAIN_THREAD, limitBytes);
      SystemTrace.active = true;
      return { status: 'active', path: path };
    } catch (error) {
      return { status: 'unavailable', note: 'HiDebug Trace 启动失败或无写入权限：' + errorText(error as Error) };
    }
  }
  static stop(): SystemTraceStopResult {
    if (!SystemTrace.active) { return { status: 'stopped', note: '当前没有进行中的 Trace，未重复停止' }; }
    try {
      hidebug.stopAppTraceCapture();
      SystemTrace.active = false;
      return { status: 'stopped' };
    } catch (error) {
      SystemTrace.active = false;
      return { status: 'unavailable', note: 'HiDebug Trace 停止失败：' + errorText(error as Error) };
    }
  }
  static isActive(): boolean { return SystemTrace.active; }
}
