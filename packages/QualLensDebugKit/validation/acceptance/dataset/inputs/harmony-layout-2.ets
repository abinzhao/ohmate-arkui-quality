@ComponentV2
struct HarmonyLayoutTwo {
  @Local count: number = 0;

  build() {
    /*QUALLENS:ARKUI-NESTING-DEPTH*/
Column() {
      Column() {
        Column() {
          Column() {
            Column() {
              Column() { Text('deep') }
            }
          }
        }
      }
    }
/*QUALLENS:END*/
    /*QUALLENS:ARKUI-TEXT-OVERLAY-CONTAINER*/
Stack() {
      Image($r('app.media.lab'))
      Text('overlay')
    }
/*QUALLENS:END*/
  }
}