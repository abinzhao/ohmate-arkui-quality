@ComponentV2
struct HarmonyStateTwo {
  @Local items: string[] = ['a'];

  build() {
    Column() {
      /*QUALLENS:ARKUI-RENDER-JSON-PARSE*/
Text(String(JSON.parse('{\"a\":1}').a));
/*QUALLENS:END*/
      /*QUALLENS:ARKUI-RENDER-SERIALIZATION*/
Text(JSON.stringify(this.items));
/*QUALLENS:END*/
      ForEach(this.items, (item: string) => { Text(item) })
    }
  }
}