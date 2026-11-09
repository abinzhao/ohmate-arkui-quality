@ComponentV2
struct NestingCase {
  @Local count: number = 0;

  build() {
    /*QUALLENS:ARKUI-NESTING-DEPTH*/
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
/*QUALLENS:END*/
    /*QUALLENS:ARKUI-REDUNDANT-CONTAINER*/
Row() {
      Text('only')
    }.width('100%')
/*QUALLENS:END*/
    /*QUALLENS:ARKUI-TEXT-OVERLAY-CONTAINER*/
Stack() {
      Image($r('app.media.lab'))
      Text('overlay')
    }
/*QUALLENS:END*/
    /*QUALLENS:ARKUI-COLOR-LAYER-NODES*/
Stack() {
      Column().width(10).height(10).backgroundColor(Color.Red)
      Column().width(10).height(10).backgroundColor(Color.Blue)
    }
/*QUALLENS:END*/
  }
}