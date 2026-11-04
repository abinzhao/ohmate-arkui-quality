@ComponentV2
struct HarmonyResourceTwo {
  private timer: number = -1;
  @Local count: number = 0;

  aboutToAppear(): void {
    /*OHMATE:ARKUI-INTERVAL-NOT-CLEARED*/
this.timer = setInterval(() => { this.count++; }, 1000);
/*OHMATE:END*/
    /*OHMATE:ARKUI-LIFECYCLE-ANIMATION*/
animateTo({ duration: 100 }, () => { this.count++; });
/*OHMATE:END*/
  }

  build() {
    Text(String(this.count))
  }
}