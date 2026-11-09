@ComponentV2
struct CallbackCase {
  @Local items: string[] = ['a'];

  build() {
    Scroll() {
      Column() {
        ForEach(this.items, (item: string) => { Text(item) })
      }
    }
    /*QUALLENS:ARKUI-HIGH-FREQUENCY-SYNC-WORK*/
.onScroll(() => { JSON.parse('{\"a\":1}'); })
/*QUALLENS:END*/
    /*QUALLENS:ARKUI-EMPTY-HIGH-FREQUENCY-CALLBACK*/
.onTouch(() => {})
/*QUALLENS:END*/
  }
}