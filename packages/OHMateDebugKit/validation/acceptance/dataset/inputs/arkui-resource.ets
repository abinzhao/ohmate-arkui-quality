@ComponentV2
struct ResourceCase {
  @Local width: number = 100;
  private options: PanGestureOptions = new PanGestureOptions({ distance: 20 });

  aboutToAppear(): void {
    /*OHMATE:ARKUI-GESTURE-DISTANCE*/
this.options.setDistance(40);
/*OHMATE:END*/
  }

  build() {
    Column() {
      /*OHMATE:ARKUI-IMAGE-DECODE-SIZE*/
Image($rawfile('lab-bitmap.png'))
/*OHMATE:END*/
      /*OHMATE:ARKUI-HARDCODED-COLOR*/
Text('color').fontColor('#ffffff')
/*OHMATE:END*/
      /*OHMATE:ARKUI-LONG-TRANSITION*/
Tabs({ barPosition: BarPosition.Start }) {
        TabContent() { Text('a') }
        TabContent() { Text('b') }
      }.animationDuration(600)
/*OHMATE:END*/
      Column().gesture(PanGesture(this.options))
      /*OHMATE:ARKUI-ANIMATION-LAYOUT*/
animateTo({ duration: 100 }, () => { this.width = 200; });
/*OHMATE:END*/
    }.width(this.width)
  }
}