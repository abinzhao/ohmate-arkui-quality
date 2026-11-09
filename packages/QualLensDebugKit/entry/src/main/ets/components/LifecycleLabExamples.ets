import { emitter } from '@kit.BasicServicesKit';

/** 正常对照：按钮启动3秒计时，离开同步注销定时器及同一事件回调。 */
@ComponentV2
export struct LifecycleLabControl {
  @Local pulses: number = 0;
  private timer: number = -1;
  private listening: boolean = false;
  private received: (event: emitter.EventData) => void = (_event: emitter.EventData): void => { this.pulses++; };
  private start(): void {
    this.stop();
    this.pulses = 0;
    emitter.on({ eventId: 740101 }, this.received);
    this.listening = true;
    this.timer = setInterval(() => {
      emitter.emit({ eventId: 740101 });
      if (this.pulses >= 5) { this.stop(); }
    }, 500);
  }
  private stop(): void {
    if (this.timer >= 0) { clearInterval(this.timer); this.timer = -1; }
    if (this.listening) { emitter.off(740101, this.received); this.listening = false; }
  }
  aboutToDisappear(): void { this.stop(); }
  build() {
    Column({ space: 12 }) {
      Text('已收到 ' + this.pulses + ' 次事件').fontSize(16).id('lab-lifecycle-count')
      Button('启动有界订阅').constraintSize({ minHeight: 48 }).id('lab-lifecycle-start').onClick(() => this.start())
      Button('释放订阅').constraintSize({ minHeight: 48 }).id('lab-lifecycle-stop').onClick(() => this.stop())
      Text('离开组件会立即释放；未离开时最多6次事件。').fontSize(14).fontColor($r('sys.color.font_secondary'))
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}

// These are deliberately invalid lifecycle patterns for static analysis.
// Keep them unmounted in the app and default Preview; the exported wrapper
// makes the real compiler check them without executing teardown experiments.
@ComponentV2
struct TeardownRisk {
  @Local count: number = 0;
  async aboutToDisappear(): Promise<void> {
    this.count++;
    this.getUIContext().animateTo({ duration: 100 }, () => { this.count++; });
    await Promise.resolve();
  }
  build() { Text('仅供静态分析的销毁反例') }
}

@ComponentV2
struct SubscriptionRisk {
  private timer: number = -1;
  private ticks: number = 0;
  private received: (event: emitter.EventData) => void = (_event: emitter.EventData): void => { this.ticks++; };
  aboutToAppear(): void {
    emitter.on({ eventId: 740102 }, this.received);
    this.timer = setInterval(() => { this.ticks++; }, 100);
    // Hard ceiling protects accidental activation, but does not replace teardown ownership.
    setTimeout(() => { clearInterval(this.timer); emitter.off(740102, this.received); }, 1000);
  }
  build() { Text('仅供静态分析的订阅反例') }
}

/** 生命周期静态反例：默认不挂载。开启参数会执行故意错误的销毁时序，仅供专门实验。 */
@ComponentV2
export struct LifecycleStaticExamples {
  @Param activate: boolean = false;
  build() {
    Column({ space: 8 }) {
      Text('包含销毁状态修改、异步销毁、生命周期动画、订阅缺少销毁清理。')
      if (this.activate) {
        TeardownRisk()
        SubscriptionRisk()
      } else {
        Text('静态反例未运行；用 IDE 扫描本文件，正常对照使用 LifecycleLabControl。')
      }
    }.width('100%')
  }
}
