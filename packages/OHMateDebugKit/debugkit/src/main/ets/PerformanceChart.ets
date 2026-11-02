import { PerformanceSample } from './Performance';
import { sizeText, timeText } from './PanelLogic';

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
      this.metric === 'heap' ? sample.heapBytes : sample.fps;
  }
  private label(value: number): string {
    return this.metric === 'cpu' ? value.toFixed(1) + '%' : this.metric === 'fps' ? value.toFixed(1) + ' 绘制回调/s' : sizeText(value);
  }
  private draw(): void {
    if (!this.ready) { return; }
    const context = this.context, height = 140, width = Math.max(80, this.chartWidth);
    context.clearRect(0, 0, width, height);
    const latest = this.samples[this.samples.length - 1];
    if (!latest) { this.summary = '等待真实采样'; return; }
    const end = latest.timestamp, start = end - this.seconds * 1000;
    const samples = this.samples.filter((sample: PerformanceSample) => sample.timestamp >= start);
    const values = samples.map((sample: PerformanceSample) => this.value(sample)).filter((value: number) => value >= 0);
    if (!values.length) { this.summary = '没有可用的' + this.metric + '样本'; return; }
    const maximum = Math.max(1, ...values), minimum = 0;
    context.strokeStyle = '#7F8A9938'; context.lineWidth = 1;
    for (let row = 0; row <= 4; row++) {
      const y = 10 + row * 30; context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke();
    }
    context.strokeStyle = '#387AF5'; context.lineWidth = 2; context.beginPath();
    let previous = false;
    for (const sample of samples) {
      const value = this.value(sample), x = (sample.timestamp - start) / (end - start) * (width - 4) + 2;
      if (value < 0) { previous = false; continue; }
      const y = 130 - (value - minimum) / (maximum - minimum) * 120;
      if (previous) { context.lineTo(x, y); } else { context.moveTo(x, y); }
      previous = true;
    }
    context.stroke(); context.fillStyle = '#D98718';
    samples.filter((sample: PerformanceSample) => sample.maxFrameGapMs > 50).forEach((sample: PerformanceSample) => {
      const x = (sample.timestamp - start) / (end - start) * (width - 4) + 2;
      context.fillRect(x - 1, 4, 2, 132);
    });
    const last = this.value(latest);
    this.summary = (last >= 0 ? '当前 ' + this.label(last) : '当前未知') + ' · 纵轴 0–' + this.label(maximum) +
      '\n' + timeText(start) + ' — ' + timeText(end) + ' · ' + values.length + '个有效样本';
  }
  build() {
    Column({ space: 8 }) {
      Canvas(this.context).height(140).width('100%').onReady(() => { this.ready = true; this.draw(); })
        .onSizeChange((_old: SizeOptions, size: SizeOptions) => { this.chartWidth = Number(size.width); })
        .accessibilityText(this.metric + '曲线，' + this.summary)
      Text(this.summary).fontSize(14).fontColor($r('sys.color.font_secondary')).width('100%')
    }.width('100%')
  }
}
