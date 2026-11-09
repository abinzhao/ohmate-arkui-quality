import { PerformanceSample } from './Performance';
import { sizeText, timeText } from './PanelLogic';

const CHART_HEIGHT: number = 190;

/** 单指标采样曲线：坐标轴、面积、峰值点与超预算标记都只使用已记录样本。 */
@ComponentV2
export struct PerformanceChart {
  @Param samples: PerformanceSample[] = [];
  @Param metric: string = 'cpu';
  @Param seconds: number = 60;
  @Local chartWidth: number = 300;
  @Local ready: boolean = false;
  @Local summary: string = '等待采样';
  private context: CanvasRenderingContext2D = new CanvasRenderingContext2D(new RenderingContextSettings(true));
  @Monitor('samples', 'metric', 'seconds', 'chartWidth')
  changed(): void { this.draw(); }
  private value(sample: PerformanceSample): number {
    return this.metric === 'cpu' ? sample.cpuPercent : this.metric === 'pss' ? sample.pssBytes :
      this.metric === 'heap' ? sample.heapBytes : this.metric === 'native' ? sample.nativeHeapAllocatedBytes :
        this.metric === 'gfx' ? sample.graphicsBytes : this.metric === 'vss' ? sample.vssBytes : sample.fps;
  }
  private label(value: number, compact: boolean = false): string {
    if (this.metric === 'cpu') { return value.toFixed(compact ? 0 : 1) + '%'; }
    if (this.metric === 'fps') { return value.toFixed(compact ? 0 : 1); }
    return sizeText(value);
  }
  /** 坐标轴按量级保留小数，避免小数值被取整成重复的 0%/1%。 */
  private axisLabel(value: number): string {
    if (this.metric === 'cpu') {
      return value < 1 ? value.toFixed(2) + '%' : value < 10 ? value.toFixed(1) + '%' : value.toFixed(0) + '%';
    }
    if (this.metric === 'fps') { return value < 10 ? value.toFixed(1) : value.toFixed(0); }
    return sizeText(value);
  }
  /** Canvas 不解析 $r，按当前主题同步取色，避免暗色下网格与曲线不可见。 */
  private sysColor(resource: Resource, fallback: string, alpha: number = -1): string {
    try {
      const value = this.getUIContext().getHostContext()?.resourceManager.getColorSync(resource.id);
      if (typeof value !== 'number') { return fallback; }
      const a: number = alpha >= 0 ? alpha : ((value >>> 24) & 0xFF) / 255;
      return `rgba(${(value >>> 16) & 0xFF}, ${(value >>> 8) & 0xFF}, ${value & 0xFF}, ${a.toFixed(3)})`;
    } catch (_) { return fallback; }
  }
  private drawAxis(context: CanvasRenderingContext2D, width: number, maximum: number,
    left: number, right: number, top: number, bottom: number): void {
    context.strokeStyle = this.sysColor($r('sys.color.comp_background_tertiary'), '#7F8A9938');
    context.lineWidth = 1;
    context.fillStyle = this.sysColor($r('sys.color.font_secondary'), '#666666');
    context.font = '10vp sans-serif';
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    for (let row = 0; row <= 4; row++) {
      const y: number = top + (bottom - top) * row / 4;
      context.beginPath();
      context.moveTo(left, y);
      context.lineTo(width - right, y);
      context.stroke();
      context.fillText(this.axisLabel(maximum * (4 - row) / 4), left - 4, y);
    }
    context.textAlign = 'left';
    context.textBaseline = 'top';
  }
  private drawEmpty(context: CanvasRenderingContext2D, width: number, text: string): void {
    context.fillStyle = this.sysColor($r('sys.color.font_secondary'), '#666666');
    context.font = '12vp sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(text, width / 2, CHART_HEIGHT / 2);
    this.summary = text;
  }
  private draw(): void {
    if (!this.ready) { return; }
    const context = this.context;
    const width: number = Math.max(120, this.chartWidth);
    const height: number = CHART_HEIGHT;
    const left: number = 40, right: number = 8, top: number = 10, bottom: number = height - 20;
    context.clearRect(0, 0, width, height);
    const latest: PerformanceSample | undefined = this.samples[this.samples.length - 1];
    if (!latest) { this.drawEmpty(context, width, '等待真实采样'); return; }
    const end: number = latest.timestamp, start: number = end - this.seconds * 1000;
    const samples: PerformanceSample[] = this.samples.filter((sample: PerformanceSample) =>
      sample.timestamp >= start);
    const values: number[] = samples.map((sample: PerformanceSample) => this.value(sample))
      .filter((value: number) => value >= 0);
    if (!values.length) { this.drawEmpty(context, width, '没有可用的' + this.metric + '样本'); return; }
    const maximum: number = Math.max(1, ...values) * 1.1;
    this.drawAxis(context, width, maximum, left, right, top, bottom);
    const plotWidth: number = Math.max(1, width - left - right);
    const xOf = (timestamp: number): number => left + (timestamp - start) / Math.max(1, end - start) * plotWidth;
    const yOf = (value: number): number => bottom - Math.max(0, Math.min(maximum, value)) / maximum * (bottom - top);
    const first: PerformanceSample = samples[0];
    context.fillStyle = this.sysColor($r('sys.color.background_emphasize'), '#387AF5', 0.14);
    context.beginPath();
    context.moveTo(xOf(first.timestamp), bottom);
    for (const sample of samples) { context.lineTo(xOf(sample.timestamp), yOf(this.value(sample))); }
    context.lineTo(xOf(latest.timestamp), bottom);
    context.closePath();
    context.fill();
    context.strokeStyle = this.sysColor($r('sys.color.background_emphasize'), '#387AF5');
    context.lineWidth = 2;
    context.lineJoin = 'round';
    context.beginPath();
    let previous: boolean = false;
    for (const sample of samples) {
      const value: number = this.value(sample);
      if (value < 0) { previous = false; continue; }
      if (previous) { context.lineTo(xOf(sample.timestamp), yOf(value)); }
      else { context.moveTo(xOf(sample.timestamp), yOf(value)); }
      previous = true;
    }
    context.stroke();
    // 超预算样本用点标记而不是整列竖线，避免密集采样时形成红色噪声墙。
    context.fillStyle = this.sysColor($r('sys.color.warning'), '#D98718');
    let lastMarked: number = -100;
    for (const sample of samples) {
      if (sample.maxFrameGapMs <= 50) { continue; }
      const x: number = xOf(sample.timestamp);
      if (x - lastMarked < 8) { continue; }
      lastMarked = x;
      context.beginPath();
      context.arc(x, yOf(this.value(sample)), 2.5, 0, Math.PI * 2);
      context.fill();
    }
    const lastValue: number = this.value(latest);
    if (lastValue >= 0) {
      context.fillStyle = this.sysColor($r('sys.color.background_emphasize'), '#387AF5');
      context.beginPath();
      context.arc(xOf(latest.timestamp), yOf(lastValue), 3, 0, Math.PI * 2);
      context.fill();
    }
    context.fillStyle = this.sysColor($r('sys.color.font_secondary'), '#666666');
    context.font = '10vp sans-serif';
    context.textAlign = 'left';
    context.textBaseline = 'bottom';
    context.fillText(timeText(start), left, height - 2);
    context.textAlign = 'right';
    context.fillText(timeText(end), width - right, height - 2);
    let sum: number = 0;
    for (const value of values) { sum += value; }
    this.summary = (lastValue >= 0 ? '当前 ' + this.label(lastValue) : '当前未知') +
      ' · 均值 ' + this.label(sum / values.length) + ' · 峰值 ' + this.label(Math.max(1, ...values)) +
      ' · ' + values.length + ' 样本';
  }
  build() {
    Column({ space: 6 }) {
      Canvas(this.context).height(CHART_HEIGHT).width('100%')
        .onReady(() => { this.ready = true; this.draw(); })
        .onSizeChange((_old: SizeOptions, size: SizeOptions) => { this.chartWidth = Number(size.width); })
        .accessibilityText(this.metric + '曲线，' + this.summary)
    }.width('100%')
  }
}
