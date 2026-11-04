@ComponentV2
struct StateCase {
  @Local count: number = 0;
  @Local items: string[] = ['a', 'b'];

  private mutate(): void {
    /*OHMATE:ARKUI-STATE-SELF-ASSIGN*/
this.count = this.count;
/*OHMATE:END*/
    /*OHMATE:ARKUI-STATE-COPY-ONLY*/
this.items = [...this.items];
/*OHMATE:END*/
  }

  build() {
    Column() {
      Button('mutate').onClick(() => { this.mutate(); })
      Text(String(this.count))
      Text(this.items.join(','))
      /*OHMATE:ARKUI-STATE-RENDER-WRITE*/
this.count = this.count + 1;
/*OHMATE:END*/
      /*OHMATE:ARKUI-RENDER-JSON-PARSE*/
JSON.parse('{\"a\":1}');
/*OHMATE:END*/
      /*OHMATE:ARKUI-RENDER-SERIALIZATION*/
JSON.stringify(this.items);
/*OHMATE:END*/
    }
  }
}