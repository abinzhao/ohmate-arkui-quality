@ComponentV2
struct CallbackCase {
  @Local items: string[] = ['a'];

  build() {
    Scroll() {
      Column() {
        ForEach(this.items, (item: string) => { Text(item) })
      }
    }
    /*OHMATE:ARKUI-HIGH-FREQUENCY-SYNC-WORK*/
.onScroll(() => { JSON.parse('{\"a\":1}'); })
/*OHMATE:END*/
    /*OHMATE:ARKUI-EMPTY-HIGH-FREQUENCY-CALLBACK*/
.onTouch(() => {})
/*OHMATE:END*/
  }
}