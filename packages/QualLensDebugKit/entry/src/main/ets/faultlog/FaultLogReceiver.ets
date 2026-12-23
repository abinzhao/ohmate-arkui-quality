import { FaultLogExtensionAbility, hiAppEvent, hilog } from '@kit.PerformanceAnalysisKit';
import { fileIo } from '@kit.CoreFileKit';
import { deviceInfo } from '@kit.BasicServicesKit';
import { util } from '@kit.ArkTS';
import { DEBUG } from 'BuildProfile';
import { delayedFault, discardFaultFile, faultBatchFits, faultFileTime, FAULT_FILE_LIMIT, FAULT_INBOX_BYTES,
  FAULT_INBOX_LIMIT, FAULT_INBOX_PATTERNS, FAULT_LOG_WATCHER_NAME, FAULT_ROW_LIMIT, SystemCrashParams }
  from '@quallens/debug-kit/src/main/ets/FaultInbox';

/** API21+ delayed fault receiver. It only persists bounded system event fields for the next launch. */
export default class FaultLogReceiver extends FaultLogExtensionAbility {
  private watcher: hiAppEvent.Watcher | undefined = undefined;
  private timeout: number = -1;

  onConnect(): void { this.trace('extension-connected'); }

  onFaultReportReady(): void {
    this.trace('extension-ready');
    // FaultLogExtensionAbility 自 API 21 起提供；低版本明确跳过，不补造故障事件。
    if (!(deviceInfo.sdkApiVersion >= 21) || this.watcher) { return; }
    const watcher: hiAppEvent.Watcher = {
      name: FAULT_LOG_WATCHER_NAME,
      appEventFilters: [{ domain: hiAppEvent.domain.OS,
        names: [hiAppEvent.event.APP_CRASH, hiAppEvent.event.APP_FREEZE] }],
      onReceive: (domain: string, groups: hiAppEvent.AppEventGroup[]) => {
        this.trace('extension-received-groups', groups.length);
        if (domain !== hiAppEvent.domain.OS) { return; }
        const rows: SystemCrashParams[] = [];
        let rejected = 0;
        try {
          for (const group of groups.slice(0, FAULT_ROW_LIMIT)) {
            if (group.name !== hiAppEvent.event.APP_CRASH && group.name !== hiAppEvent.event.APP_FREEZE) { continue; }
            for (const info of group.appEventInfos.slice(0, FAULT_ROW_LIMIT)) {
              const params = info.params as SystemCrashParams;
              const row = delayedFault(params, group.name === hiAppEvent.event.APP_FREEZE ? 'AppFreeze' :
                params?.crash_type ?? '');
              if (!row) { rejected++; continue; }
              if (row.crash_type === 'AppFreeze') { this.trace('extension-accepted-freeze', row.time ?? 0); }
              if (rows.length === FAULT_ROW_LIMIT) { this.persist(rows); rows.length = 0; }
              rows.push(row);
              if (!faultBatchFits(JSON.stringify(rows))) {
                rows.pop(); this.persist(rows); rows.length = 0; rows.push(row);
              }
            }
          }
          if (rows.length) { this.persist(rows); }
          if (rejected) { this.trace('extension-rejected-rows', rejected); }
        } catch (_) { hilog.warn(0x514c, 'QualLensFault', '延迟故障暂存失败'); }
      }
    };
    try {
      this.watcher = watcher;
      if (!hiAppEvent.addWatcher(watcher)) { throw new Error('FAULT_WATCHER_NOT_REGISTERED'); }
      this.trace('extension-subscribed');
      this.timeout = setTimeout(() => { this.trace('extension-watch-ended'); this.stopWatcher(); }, 8000);
    } catch (_) {
      this.watcher = undefined;
      hilog.warn(0x514c, 'QualLensFault', '延迟故障订阅失败');
    }
  }

  onDisconnect(): void { this.trace('extension-disconnected'); this.stopWatcher(); }

  private trace(stage: string, value: number = 0): void {
    // 只记录阶段、数量和用于核对同一冻屏的时间，不记录事件正文或沙箱路径。
    if (DEBUG) { hilog.info(0x514c, 'QualLensFault', '%{public}s %{public}s', stage, String(value)); }
  }

  private stopWatcher(): void {
    if (this.timeout >= 0) { clearTimeout(this.timeout); this.timeout = -1; }
    const watcher = this.watcher;
    this.watcher = undefined;
    if (watcher) {
      try { hiAppEvent.removeWatcher(watcher); }
      catch (_) { hilog.warn(0x514c, 'QualLensFault', '延迟故障退订失败'); }
    }
  }

  private persist(rows: SystemCrashParams[]): void {
    const dir = this.context.cacheDir;
    const bytes = new util.TextEncoder().encodeInto(JSON.stringify(rows));
    if (!rows.length || bytes.length > FAULT_FILE_LIMIT) { throw new Error('FAULT_INBOX_LIMIT'); }
    const target = dir + '/quallens-fault-' + Date.now() + '-' + util.generateRandomUUID(true) + '.json';
    const pending = target + '.tmp';
    let created = false;
    try {
      const names = fileIo.listFileSync(dir, { filter: { displayName: FAULT_INBOX_PATTERNS } });
      const now = Date.now();
      let count = 0, total = 0;
      for (const name of names) {
        const stagedAt = faultFileTime(name);
        if (stagedAt === undefined) { continue; }
        const path = dir + '/' + name, stat = fileIo.lstatSync(path);
        if (!stat.isFile() && !stat.isSymbolicLink()) { continue; }
        if (stat.isSymbolicLink() || discardFaultFile(stagedAt, stat.size, name.endsWith('.tmp'), now)) {
          fileIo.unlinkSync(path);
          this.trace('extension-cleaned-entry');
          continue;
        }
        count++; total += stat.size;
      }
      if (count >= FAULT_INBOX_LIMIT || total + bytes.length > FAULT_INBOX_BYTES) {
        hilog.warn(0x514c, 'QualLensFault', '延迟故障暂存配额已满，未保存新批次');
        return;
      }
      const file = fileIo.openSync(pending, fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY);
      created = true;
      try {
        let offset = 0;
        while (offset < bytes.length) {
          const written = fileIo.writeSync(file.fd, bytes.slice(offset).buffer);
          if (written <= 0) { throw new Error('FAULT_INBOX_SHORT_WRITE'); }
          offset += written;
        }
        fileIo.fsyncSync(file.fd);
      } finally { fileIo.closeSync(file.fd); }
      fileIo.renameSync(pending, target);
      this.trace('extension-staged-rows', rows.length);
    } catch (_) {
      if (created) {
        try { fileIo.unlinkSync(pending); } catch (_) { /* 原错误由订阅回调记录。 */ }
      }
      throw new Error('FAULT_INBOX_WRITE');
    }
  }
}
