import { EventStore, redact } from './EventStore';
import { byteLength, errorText } from './RuntimeTypes';

export interface ProcessMetrics {
  cpuPercent: number;
  pssBytes: number;
  heapBytes: number;
  vssBytes?: number;
  nativePssBytes?: number;
  nativeRssBytes?: number;
  sharedDirtyBytes?: number;
  privateDirtyBytes?: number;
  vmHeapTotalBytes?: number;
  nativeHeapSizeBytes?: number;
  nativeHeapAllocatedBytes?: number;
  graphicsBytes?: number;
  gcCount?: number;
  gcTimeMs?: number;
  systemFreeBytes?: number;
  appMemoryLimitBytes?: number;
  batteryPercent?: number;
}
export interface PerformanceOptions {
  heavy: boolean;
  gc: boolean;
  graphics: boolean;
  battery: boolean;
}
export interface MemoryCapture { format: string; content: string; path: string; reason: string; raw: boolean }
export interface PerformanceAdapter {
  /** false 表示采样在 TaskPool/Worker 中执行，不阻塞主线程；预算只约束主线程工作。 */
  blocking?: boolean;
  sample(): Promise<ProcessMetrics>;
  capture(reason: string, raw: boolean): Promise<MemoryCapture>;
  configure?(options: PerformanceOptions): void;
}
export interface PerformanceBudget {
  intervalMs: number; maxSamples: number; maxBytes: number; maxWorkPercent: number; heapThresholdBytes: number;
}
export class PerformanceSample {
  timestamp: number = 0;
  cpuPercent: number = 0;
  pssBytes: number = 0;
  heapBytes: number = 0;
  vssBytes: number = -1;
  nativePssBytes: number = -1;
  nativeRssBytes: number = -1;
  sharedDirtyBytes: number = -1;
  privateDirtyBytes: number = -1;
  vmHeapTotalBytes: number = -1;
  nativeHeapSizeBytes: number = -1;
  nativeHeapAllocatedBytes: number = -1;
  graphicsBytes: number = -1;
  gcCount: number = -1;
  gcTimeMs: number = -1;
  systemFreeBytes: number = -1;
  appMemoryLimitBytes: number = -1;
  batteryPercent: number = -1;
  fps: number = -1;
  frameWindowMs: number = 0;
  maxFrameGapMs: number = 0;
  sampleCostMs: number = 0;
}
export class CaptureRecord {
  timestamp: number = 0;
  durationMs: number = 0;
  format: string = '';
  content: string = '';
  path: string = '';
  reason: string = '';
  raw: boolean = false;
  error: string = '';
}
export interface TimingRecord {
  name: string; durationMs: number; start: string; end: string; timestamp: number;
}
export class PerformanceMonitor {
  private adapter: PerformanceAdapter;
  private events: EventStore;
  private clock: () => number;
  private history: PerformanceSample[] = [];
  private captures: CaptureRecord[] = [];
  private durations: TimingRecord[] = [];
  private budget: PerformanceBudget = {
    intervalMs: 1000, maxSamples: 300, maxBytes: 131072, maxWorkPercent: 5, heapThresholdBytes: 0
  };
  options: PerformanceOptions = { heavy: true, gc: true, graphics: true, battery: true };
  private active: boolean = false;
  private automatic: boolean = false;
  private disposed: boolean = false;
  private sampling: boolean = false;
  private capturing: boolean = false;
  private generation: number = 0;
  private timer: number = -1;
  private captureAt: number = -Infinity;
  private frameStartedAt: number = 0;
  private lastFrame: number = -1;
  private frameCount: number = 0;
  private frameGap: number = 0;
  private lastFrameGapEventAt: number = -1;
  private healthySamples: number = 0;
  intervalMs: number = 1000;
  heavyPaused: boolean = false;
  status: string = 'stopped';
  constructor(adapter: PerformanceAdapter, events: EventStore, clock: () => number = () => Date.now()) {
    this.adapter = adapter; this.events = events; this.clock = clock;
  }
  configure(budget: PerformanceBudget): void {
    if (this.active || !Number.isFinite(budget.intervalMs) || !Number.isFinite(budget.maxSamples) ||
      !Number.isFinite(budget.maxBytes) || !Number.isFinite(budget.maxWorkPercent) ||
      !Number.isFinite(budget.heapThresholdBytes) || budget.heapThresholdBytes < 0) {
      throw new Error('PERFORMANCE_BUDGET');
    }
    this.budget = { intervalMs: Math.max(500, Math.min(10000, budget.intervalMs)),
      maxSamples: Math.max(10, Math.min(600, Math.floor(budget.maxSamples))),
      maxBytes: Math.max(4096, Math.min(1048576, budget.maxBytes)),
      maxWorkPercent: Math.max(1, Math.min(20, budget.maxWorkPercent)), heapThresholdBytes: budget.heapThresholdBytes };
    this.intervalMs = this.budget.intervalMs;
  }
  setActive(active: boolean, automatic: boolean = true): void {
    if (this.disposed) { throw new Error('PERFORMANCE_DISPOSED'); }
    this.generation++; this.active = active; this.automatic = automatic;
    this.healthySamples = 0;
    if (this.timer >= 0) { clearTimeout(this.timer); this.timer = -1; }
    this.frameStartedAt = this.clock(); this.frameCount = 0; this.lastFrame = -1; this.frameGap = 0; this.lastFrameGapEventAt = -1;
    this.status = active ? (this.heavyPaused ? 'degraded' : 'collecting') : 'stopped';
    if (active && automatic) { this.schedule(); }
  }
  setHeapThreshold(bytes: number): void {
    if (!Number.isFinite(bytes) || bytes < 0 || bytes > 17179869184) { throw new Error('HEAP_THRESHOLD'); }
    this.budget.heapThresholdBytes = bytes;
  }
  setOptions(options: PerformanceOptions): void {
    this.options = { heavy: options.heavy === true, gc: options.gc === true,
      graphics: options.graphics === true, battery: options.battery === true };
    if (this.adapter.configure) { this.adapter.configure(this.options); }
  }
  private optional(value: number | undefined): number {
    return value === undefined || !Number.isFinite(value) || value < 0 ? -1 : value;
  }
  recordTiming(name: string, durationMs: number, start: string, end: string): void {
    if (!this.active || this.disposed) { return; }
    if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > 86400000 ||
      !name.trim() || !start.trim() || !end.trim()) { throw new Error('TIMING_VALUE'); }
    const record: TimingRecord = { name: redact(name).slice(0, 128), durationMs: durationMs,
      start: redact(start).slice(0, 256), end: redact(end).slice(0, 256), timestamp: this.clock() };
    this.durations.push(record);
    if (this.durations.length > 100) { this.durations.shift(); }
    this.events.record('timing', record.name + ': ' + durationMs + 'ms (' + record.start + ' → ' + record.end + ')');
  }
  timings(): TimingRecord[] {
    return this.durations.map((item: TimingRecord): TimingRecord => {
      return { name: item.name, durationMs: item.durationMs, start: item.start, end: item.end, timestamp: item.timestamp };
    });
  }
  /** Observe real window drawing; the legacy fps field is callback rate, not display FPS. */
  frame(timestamp: number): void {
    if (!this.active || !Number.isFinite(timestamp) || timestamp < 0 || timestamp <= this.lastFrame) { return; }
    if (this.lastFrame >= 0) { this.frameGap = Math.max(this.frameGap, timestamp - this.lastFrame); }
    this.lastFrame = timestamp; this.frameCount++;
  }
  private schedule(): void {
    if (this.active && this.automatic && !this.disposed) {
      const generation = this.generation;
      this.timer = setTimeout(() => {
        this.sampleNow().finally(() => { if (generation === this.generation) { this.schedule(); } });
      }, this.intervalMs);
    }
  }
  async sampleNow(): Promise<void> {
    if (!this.active || this.sampling || this.disposed) { return; }
    const generation = this.generation, started = this.clock();
    this.sampling = true;
    try {
      const metrics = await this.adapter.sample();
      if (!this.active || generation !== this.generation) { return; }
      if (![metrics.cpuPercent, metrics.pssBytes, metrics.heapBytes].every((n: number) =>
        Number.isFinite(n) && n >= 0)) { throw new Error('PERFORMANCE_SAMPLE_INVALID'); }
      const sample = new PerformanceSample();
      sample.timestamp = this.clock(); sample.cpuPercent = metrics.cpuPercent;
      sample.pssBytes = metrics.pssBytes; sample.heapBytes = metrics.heapBytes;
      sample.vssBytes = this.optional(metrics.vssBytes);
      sample.nativePssBytes = this.optional(metrics.nativePssBytes);
      sample.nativeRssBytes = this.optional(metrics.nativeRssBytes);
      sample.sharedDirtyBytes = this.optional(metrics.sharedDirtyBytes);
      sample.privateDirtyBytes = this.optional(metrics.privateDirtyBytes);
      sample.vmHeapTotalBytes = this.optional(metrics.vmHeapTotalBytes);
      sample.nativeHeapSizeBytes = this.optional(metrics.nativeHeapSizeBytes);
      sample.nativeHeapAllocatedBytes = this.optional(metrics.nativeHeapAllocatedBytes);
      sample.graphicsBytes = this.optional(metrics.graphicsBytes);
      sample.gcCount = this.optional(metrics.gcCount);
      sample.gcTimeMs = this.optional(metrics.gcTimeMs);
      sample.systemFreeBytes = this.optional(metrics.systemFreeBytes);
      sample.appMemoryLimitBytes = this.optional(metrics.appMemoryLimitBytes);
      sample.batteryPercent = this.optional(metrics.batteryPercent);
      sample.sampleCostMs = Math.max(0, sample.timestamp - started);
      sample.frameWindowMs = Math.max(0, sample.timestamp - this.frameStartedAt);
      sample.fps = this.frameCount && sample.frameWindowMs > 0 ? this.frameCount * 1000 / sample.frameWindowMs : -1;
      sample.maxFrameGapMs = this.frameGap;
      // Keep the previous real callback across sampling boundaries; only lifecycle changes reset it.
      this.frameCount = 0; this.frameGap = 0; this.frameStartedAt = sample.timestamp;
      this.history.push(sample);
      while (this.history.length > this.budget.maxSamples || byteLength(JSON.stringify(this.history)) > this.budget.maxBytes) {
        this.history.shift();
      }
      // 空闲窗口没有持续绘制时，间隔会接近采样周期；只保留有实际帧且 30 秒一次的提醒，避免刷屏。
      if (sample.maxFrameGapMs > 50 && sample.fps > 0 &&
        (this.lastFrameGapEventAt < 0 || sample.timestamp - this.lastFrameGapEventAt >= 30000)) {
        this.lastFrameGapEventAt = sample.timestamp;
        this.events.record('frame-gap', '窗口绘制回调间隔 ' + sample.maxFrameGapMs + 'ms；非系统掉帧结论');
      }
      this.status = this.heavyPaused ? 'degraded' : 'collecting';
      if (this.adapter.blocking !== false &&
        sample.sampleCostMs / this.intervalMs * 100 > this.budget.maxWorkPercent) {
        this.healthySamples = 0;
        this.intervalMs = Math.min(10000, this.intervalMs * 2); this.heavyPaused = true;
        this.events.reduceBudget(); this.status = 'degraded';
        this.events.record('budget', '采集耗时预算超限；间隔=' + this.intervalMs + 'ms，暂停自动快照');
      } else if (this.heavyPaused) {
        // Keep the reduced frequency; recovery must not repeat the original overload.
        this.healthySamples++;
        if (this.healthySamples >= 3) {
          this.healthySamples = 0; this.heavyPaused = false; this.status = 'collecting';
          this.events.record('budget', '连续3次采样符合耗时预算；间隔=' + this.intervalMs + 'ms，恢复快照');
        }
      }
      if (!this.heavyPaused && this.budget.heapThresholdBytes > 0 &&
        metrics.heapBytes >= this.budget.heapThresholdBytes && this.clock() - this.captureAt >= 60000) {
        await this.capture('heap-threshold', false);
      }
    } catch (error) {
      if (generation === this.generation) {
        this.healthySamples = 0;
        this.status = 'unavailable'; this.events.log('warn', 'performance', errorText(error as Error));
      }
    } finally { this.sampling = false; }
  }
  async capture(reason: string, raw: boolean, confirmed: boolean = false): Promise<CaptureRecord> {
    if (!this.active || this.disposed) { throw new Error('PERFORMANCE_STOPPED'); }
    if (raw && !confirmed) { throw new Error('HEAP_CONFIRMATION_REQUIRED'); }
    if (this.capturing || this.clock() - this.captureAt < 60000) { throw new Error('HEAP_COOLDOWN'); }
    if (this.heavyPaused) { throw new Error('HEAP_BUDGET_PAUSED'); }
    this.capturing = true; this.captureAt = this.clock();
    const record = new CaptureRecord(), generation = this.generation;
    record.timestamp = this.captureAt; record.reason = redact(reason).slice(0, 256); record.raw = raw;
    try {
      const result = await this.adapter.capture(record.reason, raw);
      if (byteLength(result.content) > 65536) { throw new Error('HEAP_SUMMARY_LIMIT'); }
      record.format = result.format; record.content = redact(result.content); record.path = result.path;
    } catch (error) { record.error = redact(errorText(error as Error)); }
    finally { this.capturing = false; }
    record.durationMs = Math.max(0, this.clock() - record.timestamp);
    if (generation === this.generation && this.active) {
      this.captures.push(record); if (this.captures.length > 8) { this.captures.shift(); }
      this.events.record('memory-snapshot', record.reason + ' ' + (record.error || record.format));
    }
    return record;
  }
  samples(): PerformanceSample[] {
    return this.history.map((sample: PerformanceSample): PerformanceSample => {
      const copy = new PerformanceSample();
      copy.timestamp = sample.timestamp; copy.cpuPercent = sample.cpuPercent; copy.pssBytes = sample.pssBytes;
      copy.heapBytes = sample.heapBytes; copy.fps = sample.fps; copy.frameWindowMs = sample.frameWindowMs;
      copy.maxFrameGapMs = sample.maxFrameGapMs; copy.sampleCostMs = sample.sampleCostMs;
      copy.vssBytes = sample.vssBytes; copy.nativePssBytes = sample.nativePssBytes;
      copy.nativeRssBytes = sample.nativeRssBytes; copy.sharedDirtyBytes = sample.sharedDirtyBytes;
      copy.privateDirtyBytes = sample.privateDirtyBytes; copy.vmHeapTotalBytes = sample.vmHeapTotalBytes;
      copy.nativeHeapSizeBytes = sample.nativeHeapSizeBytes;
      copy.nativeHeapAllocatedBytes = sample.nativeHeapAllocatedBytes;
      copy.graphicsBytes = sample.graphicsBytes; copy.gcCount = sample.gcCount; copy.gcTimeMs = sample.gcTimeMs;
      copy.systemFreeBytes = sample.systemFreeBytes; copy.appMemoryLimitBytes = sample.appMemoryLimitBytes;
      copy.batteryPercent = sample.batteryPercent;
      return copy;
    });
  }
  snapshots(): CaptureRecord[] {
    return this.captures.map((record: CaptureRecord): CaptureRecord => {
      const copy = new CaptureRecord();
      copy.timestamp = record.timestamp; copy.durationMs = record.durationMs; copy.format = record.format;
      copy.content = record.content; copy.path = record.path; copy.reason = record.reason;
      copy.raw = record.raw; copy.error = record.error;
      return copy;
    });
  }
  heapGrowthHint(): string {
    if (this.history.length < 10) { return '观察样本不足'; }
    const first = this.history[0], last = this.history[this.history.length - 1];
    const growth = last.heapBytes - first.heapBytes;
    return '观察窗口 ' + Math.round((last.timestamp - first.timestamp) / 1000) + 's，VM堆变化 ' +
      growth + ' bytes。未取得对象存活及引用链，不能据此认定泄漏。';
  }
  dispose(): void {
    if (this.disposed) { return; }
    this.setActive(false); this.disposed = true;
  }
}
