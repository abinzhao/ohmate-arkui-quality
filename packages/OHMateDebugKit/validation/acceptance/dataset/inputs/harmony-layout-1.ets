@ComponentV2
struct HarmonyLayoutOne {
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
    /*OHMATE:ARKUI-REDUNDANT-CONTAINER*/
Row() { Text('only') }.width('100%')
/*OHMATE:END*/
  }
}