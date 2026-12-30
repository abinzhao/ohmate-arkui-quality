import { MetricPoint, MetricWindow, metricText } from './MetricWindow';
import { sizeText, timeText } from './PanelLogic';

const CHART_HEIGHT: number = 190;

/** 单指标采样曲线：坐标轴、面积、峰值点与超预算标记都只使用已记录样本。 */
@ComponentV2
export struct PerformanceChart {
  @Param series: MetricWindow = new MetricWindow();
  @Param metric: string = 'cpu';
  @Param title: string = 'CPU';
  @Param english: boolean = false;
  @Param fontScale: number = 1;
  @Local chartWidth: number = 300;
  @Local ready: boolean = false;
  @Local summary: string = '';
  private context: CanvasRenderingContext2D = new CanvasRenderingContext2D(new RenderingContextSettings(true));
  @Monitor('series', 'metric', 'english', 'chartWidth', 'fontScale')
  changed(): void { this.draw(); }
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
    const steps: number = Math.max(1, Math.min(4, Math.floor((bottom - top) / (this.fontSize() + 6))));
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    for (let row = 0; row <= steps; row++) {
      const y: number = top + (bottom - top) * row / steps;
      context.beginPath();
      context.moveTo(left, y);
      context.lineTo(width - right, y);
      context.stroke();
      const label = this.axisLabel(maximum * (steps - row) / steps);
      if (context.measureText(label).width <= left - 4) { context.fillText(label, left - 4, y); }
    }
    context.textAlign = 'left';
    context.textBaseline = 'top';
  }
  private drawEmpty(context: CanvasRenderingContext2D, width: number, text: string): void {
    context.fillStyle = this.sysColor($r('sys.color.font_secondary'), '#666666');
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(text, width / 2, this.heightVp() / 2, width);
    this.summary = text;
  }
  private fontSize(): number { return 12 * Math.max(1, this.fontScale); }
  private heightVp(): number { return Math.max(CHART_HEIGHT, this.fontSize() * 7); }
  private draw(): void {
    if (!this.ready) { return; }
    const context = this.context;
    const width: number = Math.max(1, this.chartWidth);
    const height: number = this.heightVp();
    const font = this.fontSize();
    context.font = font + 'vp sans-serif';
    context.clearRect(0, 0, width, height);
    const series = this.series;
    if (!series.count) {
      const empty = this.english ? 'Waiting for samples' : '等待真实采样';
      this.drawEmpty(context, width, !series.hasSamples ? empty : this.english ? 'No valid samples' : '没有有效样本');
      return;
    }
    const start: number = series.start;
    const end: number = series.end;
    const maximum: number = Math.max(1, series.peak) * 1.1;
    let gutter: number = 0;
    for (let tick = 0; tick <= 4; tick++) {
      gutter = Math.max(gutter, context.measureText(this.axisLabel(maximum * tick / 4)).width);
    }
    const left = Math.min(Math.ceil(gutter) + 8, width * 0.5);
    const right: number = 8;
    const top = Math.ceil(font / 2) + 4;
    const bottom = height - 1.5 * font - 6;
    this.drawAxis(context, width, maximum, left, right, top, bottom);
    const plotWidth: number = Math.max(1, width - left - right);
    const xOf = (timestamp: number): number => left + (timestamp - start) / Math.max(1, end - start) * plotWidth;
    const yOf = (value: number): number => bottom - Math.max(0, Math.min(maximum, value)) / maximum * (bottom - top);
    const fill = this.sysColor($r('sys.color.background_emphasize'), '#387AF5', 0.14);
    const stroke = this.sysColor($r('sys.color.background_emphasize'), '#387AF5');
    const warning = this.sysColor($r('sys.color.warning'), '#D98718');
    context.strokeStyle = stroke;
    context.lineWidth = 2;
    context.lineJoin = 'round';
    let lastMarked: number = -100;
    for (const segment of series.segments) {
      const first: MetricPoint = segment[0];
      if (segment.length > 1) {
        context.fillStyle = fill;
        context.beginPath();
        context.moveTo(xOf(first.timestamp), bottom);
        for (const point of segment) { context.lineTo(xOf(point.timestamp), yOf(point.value)); }
        context.lineTo(xOf(segment[segment.length - 1].timestamp), bottom);
        context.closePath();
        context.fill();
        context.beginPath();
        context.moveTo(xOf(first.timestamp), yOf(first.value));
        for (let i = 1; i < segment.length; i++) { context.lineTo(xOf(segment[i].timestamp), yOf(segment[i].value)); }
        context.stroke();
      }
      for (const point of segment) {
        const x: number = xOf(point.timestamp);
        const mark: boolean = point.drawGap && x - lastMarked >= 8;
        if (!mark && segment.length > 1 && point.timestamp !== end) { continue; }
        if (mark) { lastMarked = x; }
        context.fillStyle = mark ? warning : stroke;
        context.beginPath();
        context.arc(x, yOf(point.value), mark ? 2.5 : 3, 0, Math.PI * 2);
        context.fill();
      }
    }
    context.fillStyle = this.sysColor($r('sys.color.font_secondary'), '#666666');
    context.textAlign = 'left';
    context.textBaseline = 'bottom';
    const startLabel = start > 0 ? timeText(start) : '—';
    const endLabel = end > 0 ? timeText(end) : '—';
    if (context.measureText(startLabel).width + context.measureText(endLabel).width + 8 <= plotWidth) {
      context.fillText(startLabel, left, height - 2);
    }
    context.textAlign = 'right';
    context.fillText(endLabel, width - right, height - 2, Math.max(1, width - right));
    const current: string = series.current >= 0 ? (this.english ? 'Current ' : '当前 ') +
      metricText(this.metric, series.current) : (this.english ? 'Current unknown · Last valid ' : '当前未知 · 最近有效 ') +
      timeText(series.lastValidAt);
    this.summary = current + (this.english ? ' · Average ' : ' · 均值 ') + metricText(this.metric, series.average) +
      (this.english ? ' · Peak ' : ' · 峰值 ') + metricText(this.metric, series.peak) + ' · ' + series.count +
      (this.english ? ' valid samples' : ' 有效样本');
  }
  build() {
    Column({ space: 6 }) {
      Canvas(this.context).height(this.heightVp()).width('100%')
        .onReady(() => { this.ready = true; this.draw(); })
        .onSizeChange((_old: SizeOptions, size: SizeOptions) => { this.chartWidth = Number(size.width); })
        .accessibilityText(this.title + (this.english ? ' chart: ' : '曲线，') + this.summary)
    }.width('100%')
  }
}
