import { emitter } from '@kit.BasicServicesKit';

@ComponentV2
struct LifecycleCase {
  @Local count: number = 0;
  private timer: number = -1;

  aboutToAppear(): void {
    /*OHMATE:ARKUI-LIFECYCLE-ANIMATION*/
animateTo({ duration: 100 }, () => { this.count++; });
/*OHMATE:END*/
    /*OHMATE:ARKUI-INTERVAL-NOT-CLEARED*/
this.timer = setInterval(() => { this.count++; }, 1000);
/*OHMATE:END*/
    /*OHMATE:ARKUI-EMITTER-NOT-RELEASED*/
emitter.on('demo.event', () => { this.count++; });
/*OHMATE:END*/
  }

  aboutToDisappear(): void {
    /*OHMATE:ARKUI-DISAPPEAR-STATE-WRITE*/
this.count = 0;
/*OHMATE:END*/
  }

  /*OHMATE:ARKUI-DISAPPEAR-ASYNC*/
async aboutToDisappear(): Promise<void> { await Promise.resolve(); }
/*OHMATE:END*/

  build() {
    Text(String(this.count))
  }
}