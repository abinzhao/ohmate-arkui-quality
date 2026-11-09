class BasicDataSource implements IDataSource {
  private items: string[];
  constructor(items: string[]) { this.items = items; }
  totalCount(): number { return this.items.length; }
  getData(index: number): string { return this.items[index]; }
  registerDataChangeListener(listener: DataChangeListener): void {}
  unregisterDataChangeListener(listener: DataChangeListener): void {}
}

@ComponentV2
struct ListCase {
  @Local items: string[] = ['a', 'b'];
  private source: BasicDataSource = new BasicDataSource(['a', 'b']);

  build() {
    /*QUALLENS:ARKUI-EAGER-DYNAMIC-LIST*/
List() {
      ForEach(this.items, (item: string) => {
        ListItem() { Text(item) }
      })
    }
/*QUALLENS:END*/
    /*QUALLENS:ARKUI-KEY-SERIALIZATION*/
List() {
      ForEach(this.items, (item: string) => { ListItem() { Text(item) } }, (item: string) => JSON.stringify(item))
    }
/*QUALLENS:END*/
    /*QUALLENS:ARKUI-ITERATION-CONSTANT-KEY*/
List() {
      ForEach(this.items, (item: string) => { ListItem() { Text(item) } }, () => 'fixed')
    }
/*QUALLENS:END*/
    /*QUALLENS:ARKUI-ITERATION-INDEX-KEY*/
List() {
      ForEach(this.items, (item: string, index: number) => { ListItem() { Text(item) } }, (item: string, index: number) => index.toString())
    }
/*QUALLENS:END*/
    /*QUALLENS:ARKUI-GRIDITEM-UNBOUNDED*/
Grid() {
      LazyForEach(this.source, (item: string) => {
        GridItem() { Text(item) }
      })
    }.columnsTemplate('1fr')
/*QUALLENS:END*/
    /*QUALLENS:ARKUI-WATERFLOW-LATE-LOAD*/
WaterFlow() {
      LazyForEach(this.source, (item: string) => { FlowItem() { Text(item) } })
    }.onReachEnd(() => { this.items.push('c'); })
/*QUALLENS:END*/
  }
}