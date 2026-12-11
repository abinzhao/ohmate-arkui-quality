import lazy { hidebug, hiAppEvent } from '@kit.PerformanceAnalysisKit';
import lazy { taskpool } from '@kit.ArkTS';
import lazy { deviceInfo } from '@kit.BasicServicesKit';
import { fileIo } from '@kit.CoreFileKit';
import lazy { statfs } from '@kit.CoreFileKit';
import { sampleProcess } from './ProcessProbe';
import { MemoryCapture, PerformanceAdapter, PerformanceOptions, ProcessMetrics } from './Performance';
import { EventStore, redact } from './EventStore';
import { JournalStorage, SessionIdentity, SessionJournal } from './SessionJournal';
import { errorText, validId } from './RuntimeTypes';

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

export interface CrashFrame {
  file?: string; pc?: string; symbol?: string; line?: number; column?: number;
  buildId?: string; offset?: number; packageName?: string;
}
export interface CrashException { name?: string; message?: string; stack?: string; frames?: CrashFrame[] }
export interface SystemCrashParams {
  time?: number; crash_type?: string; bundle_name?: string; bundle_version?: string;
  exception?: CrashException; external_log?: string[]; log_over_limit?: boolean;
  quallensSession?: string; quallensBuild?: string;
}
interface SystemFreezeParams {
  time?: number; bundle_name?: string; process_name?: string; pid?: number;
  quallensSession?: string; quallensBuild?: string;
}
function freezeIdentityText(value?: string): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,256}$/.test(value) ? value : null;
}
function freezeIdentityNumber(value?: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}
function freezeCallbackHeader(params: SystemFreezeParams): string {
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
    ['JsError', 'NativeCrash'].includes(item.type) && typeof item.stack === 'string' && item.stack.length <= 2097152 &&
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
  private delayedPath: string;
  private cases: CrashCase[] = [];
  private watcher: hiAppEvent.Watcher | undefined = undefined;
  private tail: Promise<void> = Promise.resolve();
  private queued: number = 0;
  private active: boolean = false;
  private generation: number = 0;
  status: string = 'stopped';
  constructor(journal: SessionJournal, files: JournalStorage, events: EventStore, identity: SessionIdentity,
    delayedPath: string = '') {
    this.journal = journal; this.files = files; this.events = events; this.identity = identity;
    this.delayedPath = delayedPath;
  }
  async start(): Promise<void> {
    if (this.active) { return; }
    this.active = true; const generation = ++this.generation;
    try {
      const saved = await this.files.read('crashes.json');
      if (saved) {
        const cases = JSON.parse(saved) as CrashCase[];
        if (!Array.isArray(cases) || cases.length > 8) {
          throw new Error('CRASH_STORE_SCHEMA');
        }
        this.cases = cases.filter((item: CrashCase) => validStoredCrash(item, this.identity.bundle));
        if (this.cases.length !== cases.length) { this.events.log('warn', 'crash', 'CRASH_STORE_SCHEMA: 已跳过无效记录'); }
      }
    } catch (error) { this.events.log('warn', 'crash', errorText(error as Error)); }
    if (!this.active || generation !== this.generation) { return; }
    await this.loadDelayedFault();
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
      this.watcher = {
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
                    ? freezeCallbackHeader(info.params as SystemFreezeParams) + '\n' : '';
                  this.events.record('system-' + group.name, prefix + excerpt);
                }
              } catch (error) { this.events.log('warn', 'system-event', errorText(error as Error)); }
            });
          });
        }
      };
      hiAppEvent.addWatcher(this.watcher); this.status = 'watching';
    } catch (error) {
      this.status = 'unavailable: ' + redact(errorText(error as Error));
      this.active = false;
    }
  }
  private async loadDelayedFault(): Promise<void> {
    if (!this.delayedPath) { return; }
    try {
      const stat = await fileIo.lstat(this.delayedPath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 262144) { return; }
      const raw = await fileIo.readText(this.delayedPath, { length: 262144 });
      const rows = JSON.parse(raw) as Object[];
      if (!Array.isArray(rows)) { return; }
      rows.slice(0, 8).forEach((row: Object) => {
        this.events.record('delayed-fault', redact(JSON.stringify(row)).slice(0, 6000));
      });
      await fileIo.unlink(this.delayedPath);
    } catch (error) {
      this.events.log('warn', 'crash', 'delayed fault unavailable: ' + errorText(error as Error));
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
  private async receive(params: SystemCrashParams): Promise<void> {
    if (params.bundle_name !== this.identity.bundle || !Number.isFinite(params.time) ||
      !['JsError', 'NativeCrash'].includes(params.crash_type ?? '')) { throw new Error('CRASH_EVENT_SCHEMA'); }
    const result = new CrashCase();
    result.timestamp = params.time ?? 0; result.receivedAt = Date.now();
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
    result.stack = redact(JSON.stringify(params.exception ?? {}));
    const exception = params.exception;
    const frames = exception?.frames;
    const hasFrames = Array.isArray(frames) && frames.some((frame: CrashFrame) =>
      typeof frame?.file === 'string' && frame.file.length > 0 &&
      ((typeof frame.pc === 'string' && /^(0x)?[0-9a-f]+$/i.test(frame.pc)) ||
        (Number.isSafeInteger(frame.line) && (frame.line ?? 0) > 0)));
    if (!(typeof exception?.stack === 'string' && exception.stack.trim().length > 0) && !hasFrames) {
      result.missing.push('结构化堆栈缺失');
    }
    for (const path of (params.external_log ?? []).slice(0, 2)) {
      if (!/^\/data\/storage\/el2\/log\/[A-Za-z0-9_./-]+$/.test(path) || path.includes('..') || path.endsWith('.dmp')) {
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
    this.cases.push(result); if (this.cases.length > 8) { this.cases.shift(); }
    await this.files.write('crashes.json', JSON.stringify(this.cases));
    this.events.record('crash-received', result.type + ' ' + result.session, '', result.id);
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
  async stop(): Promise<void> {
    this.active = false; this.generation++;
    if (this.watcher) { hiAppEvent.removeWatcher(this.watcher); this.watcher = undefined; }
    await this.tail; this.status = 'stopped';
  }
}
