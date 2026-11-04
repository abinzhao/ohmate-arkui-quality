@ComponentV2
struct HarmonyStateOne {
  @Local count: number = 0;
  @Local items: string[] = ['a'];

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
    }
  }
}