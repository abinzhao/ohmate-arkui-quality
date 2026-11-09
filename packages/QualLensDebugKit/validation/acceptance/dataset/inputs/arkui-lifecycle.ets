import { emitter } from '@kit.BasicServicesKit';

@ComponentV2
struct LifecycleCase {
  @Local count: number = 0;
  private timer: number = -1;

  aboutToAppear(): void {
    /*QUALLENS:ARKUI-LIFECYCLE-ANIMATION*/
animateTo({ duration: 100 }, () => { this.count++; });
/*QUALLENS:END*/
    /*QUALLENS:ARKUI-INTERVAL-NOT-CLEARED*/
this.timer = setInterval(() => { this.count++; }, 1000);
/*QUALLENS:END*/
    /*QUALLENS:ARKUI-EMITTER-NOT-RELEASED*/
emitter.on('demo.event', () => { this.count++; });
/*QUALLENS:END*/
  }

  aboutToDisappear(): void {
    /*QUALLENS:ARKUI-DISAPPEAR-STATE-WRITE*/
this.count = 0;
/*QUALLENS:END*/
  }

  /*QUALLENS:ARKUI-DISAPPEAR-ASYNC*/
async aboutToDisappear(): Promise<void> { await Promise.resolve(); }
/*QUALLENS:END*/

  build() {
    Text(String(this.count))
  }
}