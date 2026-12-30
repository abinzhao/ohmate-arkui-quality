import lazy { hidebug, hiAppEvent, hilog } from '@kit.PerformanceAnalysisKit';
import lazy { taskpool } from '@kit.ArkTS';
import lazy { deviceInfo } from '@kit.BasicServicesKit';
import { fileIo } from '@kit.CoreFileKit';
import lazy { statfs } from '@kit.CoreFileKit';
import { sampleProcess } from './ProcessProbe';
import { MemoryCapture, PerformanceAdapter, PerformanceOptions, ProcessMetrics } from './Performance';
import { EventStore, redact } from './EventStore';
import { JournalStorage, SessionIdentity, SessionJournal } from './SessionJournal';
import { byteLength, errorText, validId } from './RuntimeTypes';
import { CrashFrame, SystemCrashParams, allowedFaultLog, delayedFault, discardFaultFile, faultFileTime,
  FAULT_FILE_LIMIT, FAULT_INBOX_PATTERNS, FAULT_LOG_WATCHER_NAME, FAULT_ROW_LIMIT } from './FaultInbox';

export class SystemPerformanceAdapter implements PerformanceAdapter {
  /** hidebug 采样在 TaskPool 中执行；墙钟耗时不能作为主线程预算。 */
  readonly blocking: boolean = false;
  private filesDir: string;
  private prefix: string;
  private options: PerformanceOptions = { heavy: true, gc: true, graphics: true, battery: true };
  private cache: number[] = new Array<number>(17).fill(-1);
  private heavyAt: number = 0;
  private pssAt: number = 0;
  private gcAt: number = 0;
  private graphicsAt: number = 0;
  private batteryAt: number = 0;
  constructor(filesDir: string, scope: string = 'entry') {
    if (!validId(scope)) { throw new Error('HEAP_SCOPE'); }
    this.filesDir = filesDir; this.prefix = 'quallens-heap-' + scope + '-';
  }
  configure(options: PerformanceOptions): void { this.options = options; }
  private flags(now: number): number {
    let flags = 0;
    if (now - this.pssAt >= 5000) { flags |= 16; }
    // 重指标在真机上可达数十到上百毫秒；独立 30 秒节拍，避免持续把核心采样拖入降频。
    if (this.options.heavy && now - this.heavyAt >= 30000) { flags |= 1; }
    if (this.options.gc && now - this.gcAt >= 5000) { flags |= 2; }
    if (this.options.graphics && now - this.graphicsAt >= 30000) { flags |= 4; }
    if (this.options.battery && now - this.batteryAt >= 30000) { flags |= 8; }
    return flags;
  }
  async sample(): Promise<ProcessMetrics> {
    const now = Date.now();
    const flags = this.flags(now);
    const metrics = await taskpool.execute(sampleProcess, flags) as number[];
    // 未请求或临时失败的指标保留上一次有效值，避免内存构成在相邻样本间闪成 0。
    for (let index = 0; index < Math.min(metrics.length, this.cache.length); index++) {
      if (metrics[index] >= 0) { this.cache[index] = metrics[index]; }
    }
    if ((flags & 1) !== 0) { this.heavyAt = now; }
    if ((flags & 16) !== 0) { this.pssAt = now; }
    if ((flags & 2) !== 0) { this.gcAt = now; }
    if ((flags & 4) !== 0) { this.graphicsAt = now; }
    if ((flags & 8) !== 0) { this.batteryAt = now; }
    return {
      cpuPercent: this.cache[0], pssBytes: this.cache[1], heapBytes: this.cache[2],
      vssBytes: this.cache[3], nativePssBytes: this.cache[4], nativeRssBytes: this.cache[5],
      sharedDirtyBytes: this.cache[6], privateDirtyBytes: this.cache[7], vmHeapTotalBytes: this.cache[8],
      nativeHeapSizeBytes: this.cache[9], nativeHeapAllocatedBytes: this.cache[10],
      graphicsBytes: this.cache[11], gcCount: this.cache[12], gcTimeMs: this.cache[13],
      systemFreeBytes: this.cache[14], appMemoryLimitBytes: this.cache[15], batteryPercent: this.cache[16]
    };
  }
  async capture(reason: string, raw: boolean): Promise<MemoryCapture> {
    if (raw) {
      await this.prune();
      if (await statfs.getFreeSize(this.filesDir) < 67108864) { throw new Error('HEAP_DISK_SPACE'); }
      const name = this.prefix + Date.now();
      // The cache-release overload starts at API24; older systems support the same snapshot format.
      if (deviceInfo.sdkApiVersion >= 24) {
        hidebug.dumpJsHeapData(name, true);
      } else {
        hidebug.dumpJsHeapData(name);
      }
      const path = this.filesDir + '/' + name + '.heapsnapshot';
      const stat = await fileIo.stat(path);
      if (!stat.isFile() || stat.size === 0) { throw new Error('HEAP_OUTPUT_MISSING'); }
      if (stat.size > 33554432) {
        await fileIo.unlink(path);
        throw new Error('HEAP_FILE_LIMIT_32MIB');
      }
      return { format: 'heapsnapshot', content: '原始VM快照；可能包含业务值，导出需要单独确认',
        path: path, reason: reason, raw: true };
    }
    const memory = hidebug.getAppVMMemoryInfo();
    const values: Record<string, number | string> = {
      'source': 'hidebug.getAppVMMemoryInfo / application VM', 'unit': 'bytes',
      'totalHeap': Number(memory.totalHeap) * 1024, 'heapUsed': Number(memory.heapUsed) * 1024,
      'allArraySize': Number(memory.allArraySize) * 1024
    };
    return { format: 'summary-json', content: JSON.stringify(values), path: '', reason: reason, raw: false };
  }
  private async prune(): Promise<void> {
    const names = (await fileIo.listFile(this.filesDir)).filter((name: string) =>
      name.startsWith(this.prefix) && /^[0-9]+\.heapsnapshot$/.test(name.slice(this.prefix.length))).sort();
    // Reserve a slot before dumping: retain at most three artifacts for this HAP scope.
    for (let index = 0; index < names.length; index++) {
      const name = names[index];
      const path = this.filesDir + '/' + name, stat = await fileIo.lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink()) { throw new Error('HEAP_RETENTION_SCOPE'); }
      if (index < names.length - 2 || stat.size > 33554432) { await fileIo.unlink(path); }
    }
  }
}

function freezeIdentityText(value?: string): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,256}$/.test(value) ? value : null;
}
function freezeIdentityNumber(value?: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}
function freezeCallbackHeader(params: SystemCrashParams): string {
  const fields: Record<string, string | number | null> = {
    'source': 'HiAppEvent.APP_FREEZE',
    'time': freezeIdentityNumber(params.time),
    'bundle_name': freezeIdentityText(params.bundle_name),
    'process_name': freezeIdentityText(params.process_name),
    'pid': freezeIdentityNumber(params.pid),
    'quallensSession': freezeIdentityText(params.quallensSession),
    'quallensBuild': freezeIdentityText(params.quallensBuild)
  };
  return JSON.stringify(fields);
}
export class CrashCase {
  id: string = '';
  timestamp: number = 0;
  receivedAt: number = 0;
  session: string = '';
  bundle: string = '';
  build: string = '';
  type: string = '';
  stack: string = '';
  lastFlushedAt: number = 0;
  missing: string[] = [];
}
function validStoredCrash(item: CrashCase, bundle: string): boolean {
  return !!item && validId(item.id) && item.bundle === bundle &&
    ['JsError', 'NativeCrash', 'AppFreeze'].includes(item.type) && typeof item.stack === 'string' && item.stack.length <= 2097152 &&
    Number.isSafeInteger(item.timestamp) && item.timestamp > 0 &&
    Number.isSafeInteger(item.receivedAt) && item.receivedAt >= item.timestamp &&
    typeof item.session === 'string' && (!item.session || validId(item.session)) &&
    typeof item.build === 'string' && item.build.length <= 256 && !!item.session === !!item.build &&
    Number.isSafeInteger(item.lastFlushedAt) && item.lastFlushedAt >= 0 && item.lastFlushedAt <= item.receivedAt &&
    Array.isArray(item.missing) && item.missing.length <= 64 &&
    item.missing.every((entry: string) => typeof entry === 'string' && entry.length <= 4096);
}
export class SystemFaultCollector {
  private journal: SessionJournal;
  private files: JournalStorage;
  private events: EventStore;
  private identity: SessionIdentity;
  private delayedDir: string;
  private cases: CrashCase[] = [];
  private casesRevision: number = 0;
  private lastDelayedDelivery: number = 0;
  private watcher: hiAppEvent.Watcher | undefined = undefined;
  private delayedWatcher: hiAppEvent.Watcher | undefined = undefined;
  private tail: Promise<void> = Promise.resolve();
  private queued: number = 0;
  private active: boolean = false;
  private generation: number = 0;
  status: string = 'stopped';
  constructor(journal: SessionJournal, files: JournalStorage, events: EventStore, identity: SessionIdentity,
    delayedDir: string = '') {
    this.journal = journal; this.files = files; this.events = events; this.identity = identity;
    this.delayedDir = delayedDir;
  }
  setDelayedSubscription(enabled: boolean): void {
    if (!enabled) {
      const watcher = this.delayedWatcher;
      if (watcher) {
        try { hiAppEvent.removeWatcher(watcher); this.delayedWatcher = undefined; }
        catch (error) {
          hilog.warn(0x514c, 'QualLensFault', 'host-unsubscribe-failed');
          this.events.log('warn', 'crash', 'FAULT_DELAYED_UNSUBSCRIBE_FAILED: ' + redact(errorText(error as Error)));
        }
      }
      return;
    }
    if (this.delayedWatcher || !this.delayedDir || !(deviceInfo.sdkApiVersion >= 21)) { return; }
    // 只保存过滤条件。普通观察者负责当前进程的事件，扩展启动后接管同名观察者。
    const watcher: hiAppEvent.Watcher = {
      name: FAULT_LOG_WATCHER_NAME,
      appEventFilters: [{ domain: hiAppEvent.domain.OS,
        names: [hiAppEvent.event.APP_CRASH, hiAppEvent.event.APP_FREEZE] }],
      onReceive: (_domain: string, _groups: hiAppEvent.AppEventGroup[]): void => {}
    };
    try {
      if (!hiAppEvent.addWatcher(watcher)) { throw new Error('FAULT_WATCHER_NOT_REGISTERED'); }
      this.delayedWatcher = watcher;
      hilog.info(0x514c, 'QualLensFault', 'host-pre-registered');
    } catch (error) {
      hilog.warn(0x514c, 'QualLensFault', 'host-pre-register-failed');
      this.events.log('warn', 'crash', 'FAULT_DELAYED_SUBSCRIBE_FAILED: ' + redact(errorText(error as Error)));
    }
  }
  async start(): Promise<void> {
    if (this.active) { return; }
    if (!this.removeForegroundWatcher()) { return; }
    this.active = true; const generation = ++this.generation;
    this.status = 'starting';
    let saved: string;
    try { saved = await this.files.read('crashes.json'); }
    catch (_) {
      if (generation === this.generation) {
        this.active = false; this.status = '故障库不可读，未确认暂存项';
        this.events.log('warn', 'crash', this.status);
      }
      return;
    }
    if (!this.active || generation !== this.generation) { return; }
    this.casesRevision++;
    this.cases = [];
    try {
      if (saved) {
        const cases = JSON.parse(saved) as CrashCase[];
        if (!Array.isArray(cases) || cases.length > 8) {
          throw new Error('CRASH_STORE_SCHEMA');
        }
        this.cases = cases.filter((item: CrashCase) => validStoredCrash(item, this.identity.bundle));
        if (this.cases.length !== cases.length) { this.events.log('warn', 'crash', 'CRASH_STORE_SCHEMA: 已跳过无效记录'); }
      }
    } catch (_) { this.events.log('warn', 'crash', 'CRASH_STORE_SCHEMA'); }
    if (!this.active || generation !== this.generation) { return; }
    await this.loadDelayedFault(generation);
    if (!this.active || generation !== this.generation) { return; }
    try {
      await hiAppEvent.setEventParam({ 'quallensSession': this.identity.session, 'quallensBuild': this.identity.build },
        hiAppEvent.domain.OS, hiAppEvent.event.APP_CRASH);
      if (!this.active || generation !== this.generation) { return; }
      try {
        // System event parameters are registered per event. A Freeze registration failure must not stop crash capture.
        await hiAppEvent.setEventParam({ 'quallensSession': this.identity.session, 'quallensBuild': this.identity.build },
          hiAppEvent.domain.OS, hiAppEvent.event.APP_FREEZE);
      } catch (error) {
        if (this.active && generation === this.generation) {
          this.events.log('warn', 'freeze', redact(errorText(error as Error)));
        }
      }
      if (!this.active || generation !== this.generation) { return; }
      const watcher: hiAppEvent.Watcher = {
        name: 'quallensFaults',
        appEventFilters: [{ domain: hiAppEvent.domain.OS, names: [hiAppEvent.event.APP_CRASH,
          hiAppEvent.event.APP_FREEZE, hiAppEvent.event.APP_LAUNCH, hiAppEvent.event.MAIN_THREAD_JANK,
          hiAppEvent.event.SCROLL_JANK, hiAppEvent.event.CPU_USAGE_HIGH, hiAppEvent.event.BATTERY_USAGE,
          hiAppEvent.event.RESOURCE_OVERLIMIT] }],
        onReceive: (domain: string, groups: hiAppEvent.AppEventGroup[]) => {
          if (!this.active || generation !== this.generation || domain !== hiAppEvent.domain.OS) { return; }
          groups.slice(0, 16).forEach((group: hiAppEvent.AppEventGroup) => {
            group.appEventInfos.slice(0, 16).forEach((info: hiAppEvent.AppEventInfo) => {
              try {
                if (group.name === hiAppEvent.event.APP_CRASH) { this.enqueue(info.params as SystemCrashParams, generation); }
                else {
                  // Receipt time is not occurrence time. Preserve the system fields, without inventing a session association.
                  const body: string = redact(JSON.stringify(info.params));
                  const excerpt = body.length > 6000 ? body.slice(0, 6000) + '\n[系统事件字段已截断]' : body;
                  // Identity from the callback must remain readable even when the diagnostic body is truncated.
                  const prefix = group.name === hiAppEvent.event.APP_FREEZE
                    ? freezeCallbackHeader(info.params as SystemCrashParams) + '\n' : '';
                  this.events.record('system-' + group.name, prefix + excerpt);
                }
              } catch (error) { this.events.log('warn', 'system-event', errorText(error as Error)); }
            });
          });
        }
      };
      if (!hiAppEvent.addWatcher(watcher)) { throw new Error('FAULT_WATCHER_NOT_REGISTERED'); }
      this.watcher = watcher;
      this.status = 'watching';
    } catch (error) {
      this.status = 'unavailable: ' + redact(errorText(error as Error));
      this.active = false;
      this.events.log('warn', 'crash', this.status);
    }
  }
  private async loadDelayedFault(generation: number): Promise<void> {
    if (!this.delayedDir) { return; }
    try {
      const names = await fileIo.listFile(this.delayedDir, { filter: { displayName: FAULT_INBOX_PATTERNS } });
      for (const name of names.sort()) {
        if (!this.active || generation !== this.generation) { return; }
        const stagedAt = faultFileTime(name);
        if (stagedAt === undefined) { continue; }
        try {
          const path = this.delayedDir + '/' + name;
          const stat = await fileIo.lstat(path);
          if (!stat.isFile() && !stat.isSymbolicLink()) { continue; }
          const pending = name.endsWith('.tmp');
          if (stat.isSymbolicLink() || discardFaultFile(stagedAt, stat.size, pending, Date.now())) {
            await fileIo.unlink(path);
            this.events.log('warn', 'crash', '已清理过期或异常故障暂存项');
            continue;
          }
          if (pending) { continue; }
          const raw = await fileIo.readText(path, { length: FAULT_FILE_LIMIT });
          if (byteLength(raw) !== stat.size) { throw new Error('FAULT_INBOX_READ_SIZE'); }
          let rows: SystemCrashParams[] = [];
          try { rows = JSON.parse(raw) as SystemCrashParams[]; } catch (_) { /* 格式损坏不会因重试而恢复。 */ }
          if (!Array.isArray(rows) || !rows.length || rows.length > FAULT_ROW_LIMIT) {
            await fileIo.unlink(path);
            this.events.log('warn', 'crash', '已清理格式无效的故障暂存项');
            continue;
          }
          // 按条写盘；中途失败保留原文件，下次依靠已落盘的故障 ID 跳过重复项。
          let rejected = 0;
          for (const row of rows) {
            if (!this.active || generation !== this.generation) { return; }
            const params = delayedFault(row, row?.crash_type ?? '');
            if (!params || params.bundle_name !== this.identity.bundle || (params.time ?? 0) > Date.now()) {
              rejected++; continue;
            }
            await this.receive(params, true);
            this.lastDelayedDelivery = Date.now();
          }
          await fileIo.unlink(path);
          if (rejected) { this.events.log('warn', 'crash', '已清理无效故障行：' + rejected); }
        } catch (_) {
          this.events.log('warn', 'crash', '延迟故障未确认，保留待重试');
        }
      }
    } catch (_) {
      this.events.log('warn', 'crash', '延迟故障目录不可读');
    }
  }
  private enqueue(params: SystemCrashParams, generation: number): void {
    if (this.queued >= 8) { this.events.log('warn', 'crash', 'CRASH_QUEUE_LIMIT'); return; }
    this.queued++;
    this.tail = this.tail.then(async () => {
      if (this.active && generation === this.generation) { await this.receive(params); }
    }).catch((error: Error) => { this.events.log('warn', 'crash', errorText(error)); })
      .finally(() => { this.queued--; });
  }
  private async receive(params: SystemCrashParams, delayed: boolean = false): Promise<void> {
    const now = Date.now(), timestamp = params.time ?? 0;
    const freeze = delayed && params.crash_type === 'AppFreeze';
    if (params.bundle_name !== this.identity.bundle || !Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp > now ||
      (!freeze && !['JsError', 'NativeCrash'].includes(params.crash_type ?? ''))) { throw new Error('CRASH_EVENT_SCHEMA'); }
    const result = new CrashCase();
    result.timestamp = timestamp; result.receivedAt = now;
    result.bundle = params.bundle_name; result.type = params.crash_type ?? '';
    result.id = 'crash-' + result.timestamp + '-' + result.type;
    if (this.cases.some((entry: CrashCase) => entry.id === result.id)) { return; }
    if (typeof params.quallensBuild === 'string' && typeof params.quallensSession === 'string') {
      const matched = this.journal.matchCrash(result.bundle, params.quallensBuild, result.timestamp);
      if (matched?.session === params.quallensSession) {
        result.session = matched.session; result.build = matched.build;
        const prior = this.journal.previous();
        result.lastFlushedAt = prior?.identity.session === matched.session ? prior.flushedAt : this.journal.lastFlushedAt;
      } else { result.missing.push('会话/构建/时间身份不匹配，未关联轨迹'); }
    } else { result.missing.push('系统事件缺少QualLens会话和构建标识，未推断关联'); }
    result.stack = freeze ? freezeCallbackHeader(params) + '\n' + redact(JSON.stringify(params.exception ?? {})) :
      redact(JSON.stringify(params.exception ?? {}));
    const exception = params.exception;
    const frames = exception?.frames;
    const hasFrames = Array.isArray(frames) && frames.some((frame: CrashFrame) =>
      typeof frame?.file === 'string' && frame.file.length > 0 &&
      ((typeof frame.pc === 'string' && /^(0x)?[0-9a-f]+$/i.test(frame.pc)) ||
        (Number.isSafeInteger(frame.line) && (frame.line ?? 0) > 0)));
    if (!(typeof exception?.stack === 'string' && exception.stack.trim().length > 0) && !hasFrames) {
      result.missing.push('结构化堆栈缺失');
    }
    const paths = Array.isArray(params.external_log) ? params.external_log : [];
    for (const path of paths.slice(0, 2)) {
      if (!allowedFaultLog(path)) {
        result.missing.push('外部日志路径或格式不在读取范围'); continue;
      }
      try {
        const stat = await fileIo.lstat(path);
        if (!stat.isFile() || stat.isSymbolicLink()) { throw new Error('CRASH_LOG_TYPE'); }
        const raw = await fileIo.readText(path, { length: 65536 });
        result.stack += '\n' + redact(raw);
        if (stat.size > 65536) { result.missing.push('外部日志截断为64KiB'); }
      } catch (error) { result.missing.push('外部日志不可读: ' + redact(errorText(error as Error))); }
    }
    if (params.log_over_limit) { result.missing.push('系统日志配额超限'); }
    const next = this.cases.concat([result]);
    const rows = next.map((item: CrashCase): string => JSON.stringify(item));
    const sizes = rows.map((raw: string): number => byteLength(raw));
    const limit = 2 * 1024 * 1024;
    if (sizes[sizes.length - 1] + 2 > limit) { throw new Error('CRASH_STORE_LIMIT'); }
    let total = 2 + rows.length - 1 + sizes.reduce((sum: number, size: number): number => sum + size, 0);
    let start = 0;
    while (next.length - start > 8 || total > limit) { total -= sizes[start++] + 1; }
    await this.files.write('crashes.json', '[' + rows.slice(start).join(',') + ']');
    this.cases = next.slice(start);
    this.casesRevision++;
    if (start) { this.events.log('warn', 'crash', '故障库因容量覆盖旧记录：' + start); }
    this.events.record(delayed ? 'delayed-fault' : 'crash-received', result.type + ' ' + result.session, '', result.id);
  }
  list(): CrashCase[] {
    return this.cases.map((record: CrashCase): CrashCase => {
      const copy = new CrashCase();
      copy.id = record.id; copy.timestamp = record.timestamp; copy.receivedAt = record.receivedAt;
      copy.session = record.session; copy.bundle = record.bundle; copy.build = record.build;
      copy.type = record.type; copy.stack = record.stack; copy.lastFlushedAt = record.lastFlushedAt;
      copy.missing = record.missing.slice();
      return copy;
    });
  }
  /** @internal 面板用来判断是否需要重建故障快照。 */
  snapshotRevision(): number { return this.casesRevision; }
  delayedDeliveryProbe(): string | undefined {
    return this.lastDelayedDelivery ? '已投递 ' + new Date(this.lastDelayedDelivery).toISOString() : undefined;
  }
  private removeForegroundWatcher(): boolean {
    const watcher = this.watcher;
    if (!watcher) { return true; }
    try {
      hiAppEvent.removeWatcher(watcher);
      this.watcher = undefined;
      return true;
    } catch (error) {
      // 系统未确认退订：保留原句柄重试，旧回调由 generation 拦截。
      this.status = 'FAULT_WATCHER_UNSUBSCRIBE_FAILED: ' + redact(errorText(error as Error));
      this.events.log('warn', 'crash', this.status);
      return false;
    }
  }
  async stop(): Promise<void> {
    this.active = false;
    const generation = ++this.generation;
    const removed = this.removeForegroundWatcher();
    await this.tail;
    if (removed && generation === this.generation) { this.status = 'stopped'; }
  }
}
