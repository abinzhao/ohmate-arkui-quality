@ComponentV2
struct StateCase {
  @Local count: number = 0;
  @Local items: string[] = ['a', 'b'];

  private mutate(): void {
    /*QUALLENS:ARKUI-STATE-SELF-ASSIGN*/
this.count = this.count;
/*QUALLENS:END*/
    /*QUALLENS:ARKUI-STATE-COPY-ONLY*/
this.items = [...this.items];
/*QUALLENS:END*/
  }

  build() {
    Column() {
      Button('mutate').onClick(() => { this.mutate(); })
      Text(String(this.count))
      Text(this.items.join(','))
      /*QUALLENS:ARKUI-STATE-RENDER-WRITE*/
this.count = this.count + 1;
/*QUALLENS:END*/
      /*QUALLENS:ARKUI-RENDER-JSON-PARSE*/
JSON.parse('{\"a\":1}');
/*QUALLENS:END*/
      /*QUALLENS:ARKUI-RENDER-SERIALIZATION*/
JSON.stringify(this.items);
/*QUALLENS:END*/
    }
  }
}