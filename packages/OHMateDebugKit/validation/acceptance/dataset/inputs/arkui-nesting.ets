@ComponentV2
struct NestingCase {
  @Local count: number = 0;

  build() {
    /*OHMATE:ARKUI-NESTING-DEPTH*/
Column() {
      Column() {
        Column() {
          Column() {
            Column() {
              Column() {
                Text('deep')
              }
            }
          }
        }
      }
    }
/*OHMATE:END*/
    /*OHMATE:ARKUI-REDUNDANT-CONTAINER*/
Row() {
      Text('only')
    }.width('100%')
/*OHMATE:END*/
    /*OHMATE:ARKUI-TEXT-OVERLAY-CONTAINER*/
Stack() {
      Image($r('app.media.lab'))
      Text('overlay')
    }
/*OHMATE:END*/
    /*OHMATE:ARKUI-COLOR-LAYER-NODES*/
Stack() {
      Column().width(10).height(10).backgroundColor(Color.Red)
      Column().width(10).height(10).backgroundColor(Color.Blue)
    }
/*OHMATE:END*/
  }
}