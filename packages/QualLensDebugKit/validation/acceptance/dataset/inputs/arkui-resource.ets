@ComponentV2
struct ResourceCase {
  @Local width: number = 100;
  private options: PanGestureOptions = new PanGestureOptions({ distance: 20 });

  aboutToAppear(): void {
    /*QUALLENS:ARKUI-GESTURE-DISTANCE*/
this.options.setDistance(40);
/*QUALLENS:END*/
  }

  build() {
    Column() {
      /*QUALLENS:ARKUI-IMAGE-DECODE-SIZE*/
Image($rawfile('lab-bitmap.png'))
/*QUALLENS:END*/
      /*QUALLENS:ARKUI-HARDCODED-COLOR*/
Text('color').fontColor('#ffffff')
/*QUALLENS:END*/
      /*QUALLENS:ARKUI-LONG-TRANSITION*/
Tabs({ barPosition: BarPosition.Start }) {
        TabContent() { Text('a') }
        TabContent() { Text('b') }
      }.animationDuration(600)
/*QUALLENS:END*/
      Column().gesture(PanGesture(this.options))
      /*QUALLENS:ARKUI-ANIMATION-LAYOUT*/
animateTo({ duration: 100 }, () => { this.width = 200; });
/*QUALLENS:END*/
    }.width(this.width)
  }
}