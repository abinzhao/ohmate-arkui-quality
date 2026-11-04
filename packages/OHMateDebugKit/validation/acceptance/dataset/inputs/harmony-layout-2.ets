@ComponentV2
struct HarmonyLayoutTwo {
  @Local count: number = 0;

  build() {
    /*OHMATE:ARKUI-NESTING-DEPTH*/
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
/*OHMATE:END*/
    /*OHMATE:ARKUI-TEXT-OVERLAY-CONTAINER*/
Stack() {
      Image($r('app.media.lab'))
      Text('overlay')
    }
/*OHMATE:END*/
  }
}