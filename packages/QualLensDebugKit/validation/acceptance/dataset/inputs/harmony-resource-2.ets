@ComponentV2
struct HarmonyResourceTwo {
  private timer: number = -1;
  @Local count: number = 0;

  aboutToAppear(): void {
    /*QUALLENS:ARKUI-INTERVAL-NOT-CLEARED*/
this.timer = setInterval(() => { this.count++; }, 1000);
/*QUALLENS:END*/
    /*QUALLENS:ARKUI-LIFECYCLE-ANIMATION*/
animateTo({ duration: 100 }, () => { this.count++; });
/*QUALLENS:END*/
  }

  build() {
    Text(String(this.count))
  }
}