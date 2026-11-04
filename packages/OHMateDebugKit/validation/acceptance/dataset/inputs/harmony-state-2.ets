@ComponentV2
struct HarmonyStateTwo {
  @Local items: string[] = ['a'];

  build() {
    Column() {
      /*OHMATE:ARKUI-RENDER-JSON-PARSE*/
Text(String(JSON.parse('{\"a\":1}').a));
/*OHMATE:END*/
      /*OHMATE:ARKUI-RENDER-SERIALIZATION*/
Text(JSON.stringify(this.items));
/*OHMATE:END*/
      ForEach(this.items, (item: string) => { Text(item) })
    }
  }
}