@ComponentV2
struct HarmonyResourceOne {
  @Local width: number = 100;

  build() {
    Column() {
      /*OHMATE:ARKUI-IMAGE-DECODE-SIZE*/
Image($rawfile('lab-bitmap.png'))
/*OHMATE:END*/
      /*OHMATE:ARKUI-HARDCODED-COLOR*/
Text('color').fontColor('#ffffff')
/*OHMATE:END*/
    }.width(this.width)
  }
}