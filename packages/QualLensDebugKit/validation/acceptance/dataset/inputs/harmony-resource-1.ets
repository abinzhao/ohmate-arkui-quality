@ComponentV2
struct HarmonyResourceOne {
  @Local width: number = 100;

  build() {
    Column() {
      /*QUALLENS:ARKUI-IMAGE-DECODE-SIZE*/
Image($rawfile('lab-bitmap.png'))
/*QUALLENS:END*/
      /*QUALLENS:ARKUI-HARDCODED-COLOR*/
Text('color').fontColor('#ffffff')
/*QUALLENS:END*/
    }.width(this.width)
  }
}