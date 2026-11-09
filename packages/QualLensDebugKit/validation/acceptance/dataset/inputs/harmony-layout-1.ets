@ComponentV2
struct HarmonyLayoutOne {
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
    /*QUALLENS:ARKUI-REDUNDANT-CONTAINER*/
Row() { Text('only') }.width('100%')
/*QUALLENS:END*/
  }
}