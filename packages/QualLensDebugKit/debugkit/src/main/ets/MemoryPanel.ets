import { LengthMetrics } from '@kit.ArkUI';
import { DebugPanelModel } from './DebugPanelModel';
import { CaptureRecord, PerformanceSample } from './Performance';
import { RuntimeEvent } from './RuntimeTypes';
import { sizeText, timeText } from './PanelLogic';

/** 内存构成、明细、GC 与快照对比；缺失指标显示“—”，不补 0。 */
@ComponentV2
export struct MemoryPanel {
  @Require @Param model: DebugPanelModel;
  @Local compareText: string = '';

  private latestSample(): PerformanceSample {
    return this.model.samples.length ? this.model.samples[this.model.samples.length - 1] : new PerformanceSample();
  }
  private text(value: number): string { return value < 0 ? '—' : sizeText(value); }
  private gcText(value: number): string { return value < 0 ? '—' : String(Math.round(value)); }
  private pressureText(): string {
    const events = this.model.events.filter((event: RuntimeEvent) => event.kind === 'memory-pressure');
    return events.length ? events[events.length - 1].text : '';
  }
  private otherBytes(sample: PerformanceSample): number {
    const known = Math.max(0, sample.heapBytes) + Math.max(0, sample.nativeHeapAllocatedBytes) +
      Math.max(0, sample.graphicsBytes);
    return Math.max(0, sample.pssBytes - known);
  }
  private partWeight(value: number): number { return Math.max(0.2, value); }
  private compare(capture: CaptureRecord): void {
    const previous = this.model.captures.filter((item: CaptureRecord) => item.timestamp < capture.timestamp)
      .slice(-1)[0];
    if (!previous) { this.compareText = this.model.label('没有更早的概要做对比', 'No earlier summary to compare'); return; }
    try {
      const before = JSON.parse(previous.content) as Record<string, number | string>;
      const after = JSON.parse(capture.content) as Record<string, number | string>;
      const keys = Object.keys(after).filter((key: string) => typeof after[key] === 'number' &&
        typeof before[key] === 'number');
      if (!keys.length) { this.compareText = this.model.label('两份概要没有可比较的数值字段', 'The summaries have no numeric fields in common'); return; }
      this.compareText = keys.map((key: string) => {
        const a = Number(before[key]), b = Number(after[key]);
        const delta = b - a;
        return key + ': ' + String(a) + ' → ' + String(b) + ' (' + (delta >= 0 ? '+' : '') + String(delta) + ')';
      }).join('\n');
    } catch (_) { this.compareText = this.model.label('概要不是有效 JSON，无法比较', 'Cannot compare invalid JSON summaries'); }
  }
  @Builder
  private row(label: string, value: string, source: string = '') {
    Row({ space: 8 }) {
      Text(label).fontSize(11).fontColor($r('sys.color.font_secondary')).width(112).maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
      Text(value || '—').accessibilityText(value && value !== '—' ? value : this.model.label('未取得', 'Unavailable')).fontSize(11).fontColor($r('sys.color.font_primary')).layoutWeight(1).maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
      if (source) {
        Text(source).fontSize(10).fontColor($r('sys.color.font_tertiary')).maxLines(1)
      }
    }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 6, right: 6 })
  }
  @Builder
  private composition(latest: PerformanceSample) {
    Column({ space: 6 }) {
      Row({ space: 8 }) {
        Text(this.model.label('总 PSS', 'Total PSS')).fontSize(13).fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary'))
        Blank()
        Text(this.text(latest.pssBytes)).fontSize(13).fontColor($r('sys.color.font_primary'))
      }.width('100%')
      Row() {
        Row().height(12).layoutWeight(this.partWeight(latest.heapBytes))
          .backgroundColor($r('sys.color.background_emphasize'))
        Row().height(12).layoutWeight(this.partWeight(Math.max(0, latest.nativeHeapAllocatedBytes)))
          .backgroundColor($r('sys.color.warning'))
        Row().height(12).layoutWeight(this.partWeight(Math.max(0, latest.graphicsBytes)))
          .backgroundColor($r('sys.color.font_secondary'))
        Row().height(12).layoutWeight(this.partWeight(this.otherBytes(latest)))
          .backgroundColor($r('sys.color.comp_background_tertiary'))
      }.width('100%').borderRadius(4).clip(true)
      Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(10), cross: LengthMetrics.vp(4) } }) {
        Text(this.model.label('VM堆 ', 'VM heap ') + this.text(latest.heapBytes)).fontSize(10).fontColor($r('sys.color.font_secondary'))
        Text('Native ' + this.text(latest.nativeHeapAllocatedBytes)).fontSize(10)
          .fontColor($r('sys.color.font_secondary'))
        Text(this.model.label('图形 ', 'Graphics ') + this.text(latest.graphicsBytes)).fontSize(10).fontColor($r('sys.color.font_secondary'))
        Text(this.model.label('其它 ', 'Other ') + this.text(this.otherBytes(latest))).fontSize(10).fontColor($r('sys.color.font_tertiary'))
      }.width('100%')
    }.width('100%').padding(10).backgroundColor($r('sys.color.comp_background_primary')).borderRadius(12)
  }
  @Builder
  private details(latest: PerformanceSample) {
    Column() {
      this.row(this.model.label('总 PSS', 'Total PSS'), this.text(latest.pssBytes), 'hidebug.getPss')
      this.row('VSS', this.text(latest.vssBytes), 'hidebug.getVss')
      this.row('Native PSS', this.text(latest.nativePssBytes), 'getAppNativeMemInfo')
      this.row('Native RSS', this.text(latest.nativeRssBytes), 'getAppNativeMemInfo')
      this.row('Shared Dirty', this.text(latest.sharedDirtyBytes), 'smaps_rollup')
      this.row('Private Dirty', this.text(latest.privateDirtyBytes), 'smaps_rollup')
      this.row(this.model.label('VM 已用 / 总量', 'VM used / total'), this.text(latest.heapBytes) + ' / ' + this.text(latest.vmHeapTotalBytes),
        'getAppVMMemoryInfo')
      this.row(this.model.label('Native Heap 已用 / 总量', 'Native heap used / total'), this.text(latest.nativeHeapAllocatedBytes) + ' / ' +
        this.text(latest.nativeHeapSizeBytes), 'mallinfo')
      this.row(this.model.label('图形内存', 'Graphics memory'), this.text(latest.graphicsBytes), 'getGraphicsMemory')
      this.row(this.model.label('系统可用', 'System available'), this.text(latest.systemFreeBytes), 'getSystemMemInfo')
      this.row(this.model.label('应用内存上限', 'App memory limit'), this.text(latest.appMemoryLimitBytes), 'getAppMemoryLimit')
      this.row(this.model.label('电池', 'Battery'), latest.batteryPercent < 0 ? '—' : latest.batteryPercent + '%', 'batteryInfo')
    }.width('100%').backgroundColor($r('sys.color.comp_background_primary')).borderRadius(12).clip(true)
  }
  @Builder
  private gcSection(latest: PerformanceSample) {
    Column({ space: 4 }) {
      Text(this.model.label('GC 统计', 'GC statistics')).fontSize(13).fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary'))
        .width('100%')
      Text(this.model.label('系统 VM 统计，非泄漏结论。', 'System VM statistics do not establish a leak.')).fontSize(10).fontColor($r('sys.color.font_tertiary')).width('100%')
      if (latest.gcCount < 0 && latest.gcTimeMs < 0) {
        Text(this.model.label('当前系统未返回 GC 指标', 'The system returned no GC metrics')).fontSize(11).fontColor($r('sys.color.font_secondary')).width('100%')
      } else {
        this.row(this.model.label('GC 次数', 'GC count'), this.gcText(latest.gcCount), 'getVMRuntimeStats')
        this.row(this.model.label('GC 耗时', 'GC duration'), latest.gcTimeMs < 0 ? '—' : latest.gcTimeMs + 'ms', 'getVMRuntimeStats')
      }
    }.width('100%').padding(10).backgroundColor($r('sys.color.comp_background_primary')).borderRadius(12)
  }
  @Builder
  private captures() {
    Column({ space: 4 }) {
      Text(this.model.label('内存快照', 'Memory snapshots')).fontSize(13).fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary'))
        .width('100%')
      if (!this.model.captures.length) {
        Text(this.model.label('尚未记录内存快照', 'No memory snapshots yet')).fontSize(11).fontColor($r('sys.color.font_secondary')).width('100%')
      }
      ForEach(this.model.captures, (capture: CaptureRecord) => {
        Row({ space: 8 }) {
          Column({ space: 1 }) {
            Text(timeText(capture.timestamp) + ' · ' + (capture.error ? this.model.label('失败', 'Failed') : capture.format)).fontSize(11)
              .fontColor($r('sys.color.font_primary')).maxLines(1)
            Text(capture.reason + ' · ' + capture.durationMs + 'ms').fontSize(10)
              .fontColor($r('sys.color.font_secondary')).maxLines(1)
          }.layoutWeight(1).alignItems(HorizontalAlign.Start)
          if (!capture.error) {
            Button(this.model.label('对比上一份', 'Compare with previous')).fontSize(12)
              .constraintSize({ minWidth: this.model.touchTarget, minHeight: this.model.touchTarget }).borderRadius(8)
              .accessibilityText(this.model.label('对比上一份快照 ', 'Compare with previous snapshot ') + timeText(capture.timestamp))
              .onClick(() => this.compare(capture))
          }
        }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 4, right: 4 })
      }, (capture: CaptureRecord) => String(capture.timestamp))
      if (this.compareText) {
        Text(this.compareText).fontFamily('monospace').fontSize(10).fontColor($r('sys.color.font_primary'))
          .width('100%').maxLines(8).textOverflow({ overflow: TextOverflow.Ellipsis })
      }
    }.width('100%').padding(10).backgroundColor($r('sys.color.comp_background_primary')).borderRadius(12)
  }
  @Builder
  private settings() {
    Column({ space: 4 }) {
      Text(this.model.label('指标选项', 'Metric options')).fontSize(13).fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary'))
        .width('100%')
      Row({ space: 8 }) {
        Text(this.model.label('重指标（VSS/Native/系统）', 'Detailed metrics (VSS, native and system)')).fontSize(11).fontColor($r('sys.color.font_primary')).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.model.perfHeavyMetrics })
          .constraintSize({ minWidth: 48, minHeight: 48 }).focusable(true)
          .accessibilityText(this.model.label('重指标（VSS、Native、系统）', 'Detailed metrics (VSS, native and system)'))
          .onChange((value: boolean) => { this.model.perfHeavyMetrics = value; this.model.setPerformanceOptions(); })
      }.width('100%').constraintSize({ minHeight: 40 })
      Row({ space: 8 }) {
        Text(this.model.label('GC 指标', 'GC metrics')).fontSize(11).fontColor($r('sys.color.font_primary')).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.model.perfGcMetrics })
          .constraintSize({ minWidth: 48, minHeight: 48 }).focusable(true)
          .accessibilityText(this.model.label('GC 指标', 'Garbage collection metrics'))
          .onChange((value: boolean) => { this.model.perfGcMetrics = value; this.model.setPerformanceOptions(); })
      }.width('100%').constraintSize({ minHeight: 40 })
      Row({ space: 8 }) {
        Text(this.model.label('图形内存（API14+）', 'Graphics memory (API 14+)')).fontSize(11).fontColor($r('sys.color.font_primary')).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.model.perfGraphicsMetrics })
          .constraintSize({ minWidth: 48, minHeight: 48 }).focusable(true)
          .accessibilityText(this.model.label('图形内存', 'Graphics memory'))
          .onChange((value: boolean) => { this.model.perfGraphicsMetrics = value; this.model.setPerformanceOptions(); })
      }.width('100%').constraintSize({ minHeight: 40 })
      Row({ space: 8 }) {
        Text(this.model.label('电池', 'Battery')).fontSize(11).fontColor($r('sys.color.font_primary')).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.model.perfBatteryMetrics })
          .constraintSize({ minWidth: 48, minHeight: 48 }).focusable(true)
          .accessibilityText(this.model.label('电池指标', 'Battery metrics'))
          .onChange((value: boolean) => { this.model.perfBatteryMetrics = value; this.model.setPerformanceOptions(); })
      }.width('100%').constraintSize({ minHeight: 40 })
      Button(this.model.label('导出指标', 'Export metrics')).fontSize(12).borderRadius(8)
        .constraintSize({ minWidth: this.model.touchTarget, minHeight: this.model.touchTarget })
        .onClick(() => this.model.run(() => this.model.exportText('performance')))
    }.width('100%').padding(10).backgroundColor($r('sys.color.comp_background_primary')).borderRadius(12)
  }
  build() {
    Column({ space: 8 }) {
      if (this.pressureText()) {
        Text(this.model.label('系统内存压力：', 'System memory pressure: ') + this.pressureText()).fontSize(11).fontColor($r('sys.color.warning'))
          .width('100%').padding(8).backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
      }
      if (this.model.samples.length) {
        this.composition(this.latestSample())
        this.details(this.latestSample())
        this.gcSection(this.latestSample())
      } else {
        Text(this.model.label('等待真实内存采样', 'Waiting for memory samples')).fontSize(12).fontColor($r('sys.color.font_secondary')).width('100%')
          .padding({ top: 20, bottom: 20 }).textAlign(TextAlign.Center)
      }
      this.captures()
      this.settings()
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
