import { FaultLogExtensionAbility, hiAppEvent } from '@kit.PerformanceAnalysisKit';
import { fileIo } from '@kit.CoreFileKit';
import { deviceInfo } from '@kit.BasicServicesKit';

/** API21+ delayed fault receiver. It only persists bounded system event fields for the next launch. */
export default class FaultLogReceiver extends FaultLogExtensionAbility {
  onFaultReportReady(): void {
    // FaultLogExtensionAbility 自 API 21 起提供；低版本明确跳过，不补造故障事件。
    if (!(deviceInfo.sdkApiVersion >= 21)) { return; }
    const watcher: hiAppEvent.Watcher = {
      name: 'quallens-faultlog',
      appEventFilters: [{ domain: hiAppEvent.domain.OS,
        names: [hiAppEvent.event.APP_CRASH, hiAppEvent.event.APP_FREEZE] }],
      onReceive: (domain: string, groups: hiAppEvent.AppEventGroup[]) => {
        const rows: string[] = [];
        groups.slice(0, 8).forEach((group: hiAppEvent.AppEventGroup) => {
          group.appEventInfos.slice(0, 8).forEach((info: hiAppEvent.AppEventInfo) => {
            const text: string = JSON.stringify(info.params);
            rows.push('{"event":"' + group.name.replace(/"/g, '') + '","params":' +
              (text.length > 8192 ? JSON.stringify(text.slice(0, 8192)) : text) + '}');
          });
        });
        try {
          const path: string = this.context.cacheDir + '/quallens-fault.json';
          const file = fileIo.openSync(path, fileIo.OpenMode.CREATE | fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC);
          try { fileIo.writeSync(file.fd, '[' + rows.join(',') + ']'); } finally { fileIo.closeSync(file); }
        } catch (_) { /* the next launch will report the missing context */ }
      }
    };
    try {
      hiAppEvent.addWatcher(watcher);
      setTimeout(() => { try { hiAppEvent.removeWatcher(watcher); } catch (_) { /* best effort */ } }, 8000);
    } catch (_) { /* extension budget or capability unavailable */ }
  }
}
