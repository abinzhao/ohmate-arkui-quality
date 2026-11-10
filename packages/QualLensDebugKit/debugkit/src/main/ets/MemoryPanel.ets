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
    if (!previous) { this.compareText = '没有更早的概要做对比'; return; }
    try {
      const before = JSON.parse(previous.content) as Record<string, number | string>;
      const after = JSON.parse(capture.content) as Record<string, number | string>;
      const keys = Object.keys(after).filter((key: string) => typeof after[key] === 'number' &&
        typeof before[key] === 'number');
      if (!keys.length) { this.compareText = '两份概要没有可比较的数值字段'; return; }
      this.compareText = keys.map((key: string) => {
        const a = Number(before[key]), b = Number(after[key]);
        const delta = b - a;
        return key + ': ' + String(a) + ' → ' + String(b) + ' (' + (delta >= 0 ? '+' : '') + String(delta) + ')';
      }).join('\n');
    } catch (_) { this.compareText = '概要不是有效 JSON，无法比较'; }
  }
  @Builder
  private row(label: string, value: string, source: string = '') {
    Row({ space: 8 }) {
      Text(label).fontSize(11).fontColor($r('sys.color.font_secondary')).width(112).maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
      Text(value || '—').fontSize(11).fontColor($r('sys.color.font_primary')).layoutWeight(1).maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
      if (source) {
        Text(source).fontSize(9).fontColor($r('sys.color.font_tertiary')).maxLines(1)
      }
    }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 6, right: 6 })
  }
  @Builder
  private composition(latest: PerformanceSample) {
    Column({ space: 6 }) {
      Row({ space: 8 }) {
        Text('总 PSS').fontSize(13).fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary'))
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
      Row({ space: 10 }) {
        Text('VM堆 ' + this.text(latest.heapBytes)).fontSize(9).fontColor($r('sys.color.font_secondary'))
        Text('Native ' + this.text(latest.nativeHeapAllocatedBytes)).fontSize(9)
          .fontColor($r('sys.color.font_secondary'))
        Text('图形 ' + this.text(latest.graphicsBytes)).fontSize(9).fontColor($r('sys.color.font_secondary'))
        Text('其它 ' + this.text(this.otherBytes(latest))).fontSize(9).fontColor($r('sys.color.font_tertiary'))
      }.width('100%')
    }.width('100%').padding(10).backgroundColor($r('sys.color.comp_background_primary')).borderRadius(12)
  }
  @Builder
  private details(latest: PerformanceSample) {
    Column() {
      this.row('总 PSS', this.text(latest.pssBytes), 'hidebug.getPss')
      this.row('VSS', this.text(latest.vssBytes), 'hidebug.getVss')
      this.row('Native PSS', this.text(latest.nativePssBytes), 'getAppNativeMemInfo')
      this.row('Native RSS', this.text(latest.nativeRssBytes), 'getAppNativeMemInfo')
      this.row('Shared Dirty', this.text(latest.sharedDirtyBytes), 'smaps_rollup')
      this.row('Private Dirty', this.text(latest.privateDirtyBytes), 'smaps_rollup')
      this.row('VM 已用 / 总量', this.text(latest.heapBytes) + ' / ' + this.text(latest.vmHeapTotalBytes),
        'getAppVMMemoryInfo')
      this.row('Native Heap 已用 / 总量', this.text(latest.nativeHeapAllocatedBytes) + ' / ' +
        this.text(latest.nativeHeapSizeBytes), 'mallinfo')
      this.row('图形内存', this.text(latest.graphicsBytes), 'getGraphicsMemory')
      this.row('系统可用', this.text(latest.systemFreeBytes), 'getSystemMemInfo')
      this.row('应用内存上限', this.text(latest.appMemoryLimitBytes), 'getAppMemoryLimit')
      this.row('电池', latest.batteryPercent < 0 ? '—' : latest.batteryPercent + '%', 'batteryInfo')
    }.width('100%').backgroundColor($r('sys.color.comp_background_primary')).borderRadius(12).clip(true)
  }
  @Builder
  private gcSection(latest: PerformanceSample) {
    Column({ space: 4 }) {
      Text('GC 统计').fontSize(13).fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary'))
        .width('100%')
      Text('系统 VM 统计，非泄漏结论。').fontSize(9).fontColor($r('sys.color.font_tertiary')).width('100%')
      if (latest.gcCount < 0 && latest.gcTimeMs < 0) {
        Text('当前系统未返回 GC 指标').fontSize(11).fontColor($r('sys.color.font_secondary')).width('100%')
      } else {
        this.row('GC 次数', this.gcText(latest.gcCount), 'getVMRuntimeStats')
        this.row('GC 耗时', latest.gcTimeMs < 0 ? '—' : latest.gcTimeMs + 'ms', 'getVMRuntimeStats')
      }
    }.width('100%').padding(10).backgroundColor($r('sys.color.comp_background_primary')).borderRadius(12)
  }
  @Builder
  private captures() {
    Column({ space: 4 }) {
      Text('内存快照').fontSize(13).fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary'))
        .width('100%')
      if (!this.model.captures.length) {
        Text('尚未记录内存快照').fontSize(11).fontColor($r('sys.color.font_secondary')).width('100%')
      }
      ForEach(this.model.captures, (capture: CaptureRecord) => {
        Row({ space: 8 }) {
          Column({ space: 1 }) {
            Text(timeText(capture.timestamp) + ' · ' + (capture.error ? '失败' : capture.format)).fontSize(11)
              .fontColor($r('sys.color.font_primary')).maxLines(1)
            Text(capture.reason + ' · ' + capture.durationMs + 'ms').fontSize(9)
              .fontColor($r('sys.color.font_secondary')).maxLines(1)
          }.layoutWeight(1).alignItems(HorizontalAlign.Start)
          if (!capture.error) {
            Text('对比上一份').fontSize(10).fontColor($r('sys.color.font_emphasize'))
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
      Text('指标选项').fontSize(13).fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary'))
        .width('100%')
      Row({ space: 8 }) {
        Text('重指标（VSS/Native/系统）').fontSize(11).fontColor($r('sys.color.font_primary')).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.model.perfHeavyMetrics }).width(44).height(28)
          .onChange((value: boolean) => { this.model.perfHeavyMetrics = value; this.model.setPerformanceOptions(); })
      }.width('100%').constraintSize({ minHeight: 40 })
      Row({ space: 8 }) {
        Text('GC 指标').fontSize(11).fontColor($r('sys.color.font_primary')).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.model.perfGcMetrics }).width(44).height(28)
          .onChange((value: boolean) => { this.model.perfGcMetrics = value; this.model.setPerformanceOptions(); })
      }.width('100%').constraintSize({ minHeight: 40 })
      Row({ space: 8 }) {
        Text('图形内存（API14+）').fontSize(11).fontColor($r('sys.color.font_primary')).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.model.perfGraphicsMetrics }).width(44).height(28)
          .onChange((value: boolean) => { this.model.perfGraphicsMetrics = value; this.model.setPerformanceOptions(); })
      }.width('100%').constraintSize({ minHeight: 40 })
      Row({ space: 8 }) {
        Text('电池').fontSize(11).fontColor($r('sys.color.font_primary')).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.model.perfBatteryMetrics }).width(44).height(28)
          .onChange((value: boolean) => { this.model.perfBatteryMetrics = value; this.model.setPerformanceOptions(); })
      }.width('100%').constraintSize({ minHeight: 40 })
      Text('导出指标').fontSize(11).fontColor($r('sys.color.font_emphasize')).height(44)
        .onClick(() => this.model.run(() => this.model.exportText('performance')))
    }.width('100%').padding(10).backgroundColor($r('sys.color.comp_background_primary')).borderRadius(12)
  }
  build() {
    Column({ space: 8 }) {
      if (this.pressureText()) {
        Text('系统内存压力：' + this.pressureText()).fontSize(11).fontColor($r('sys.color.warning'))
          .width('100%').padding(8).backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
      }
      if (this.model.samples.length) {
        this.composition(this.latestSample())
        this.details(this.latestSample())
        this.gcSection(this.latestSample())
      } else {
        Text('等待真实内存采样').fontSize(12).fontColor($r('sys.color.font_secondary')).width('100%')
          .padding({ top: 20, bottom: 20 }).textAlign(TextAlign.Center)
      }
      this.captures()
      this.settings()
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
