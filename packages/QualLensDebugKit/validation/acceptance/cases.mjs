// Self-built acceptance cases. Each marker encloses the exact source range used as truth.
// The scanner remains responsible for the actual rule id; the runner asserts marker/rule agreement.
const mark = (rule, body) => `/*QUALLENS:${rule}*/\n${body}\n/*QUALLENS:END*/`;

export const arkuiCases = [
  {
    id: 'arkui-state', file: 'entry/src/main/ets/acceptance/StateCase.ets',
    source: `@ComponentV2
struct StateCase {
  @Local count: number = 0;
  @Local items: string[] = ['a', 'b'];

  private mutate(): void {
    ${mark('ARKUI-STATE-SELF-ASSIGN', 'this.count = this.count;')}
    ${mark('ARKUI-STATE-COPY-ONLY', 'this.items = [...this.items];')}
  }

  build() {
    Column() {
      Button('mutate').onClick(() => { this.mutate(); })
      Text(String(this.count))
      Text(this.items.join(','))
      ${mark('ARKUI-STATE-RENDER-WRITE', 'this.count = this.count + 1;')}
      ${mark('ARKUI-RENDER-JSON-PARSE', "JSON.parse('{\\\"a\\\":1}');")}
      ${mark('ARKUI-RENDER-SERIALIZATION', 'JSON.stringify(this.items);')}
    }
  }
}`
  },
  {
    id: 'arkui-nesting', file: 'entry/src/main/ets/acceptance/NestingCase.ets',
    source: `@ComponentV2
struct NestingCase {
  @Local count: number = 0;

  build() {
    ${mark('ARKUI-NESTING-DEPTH', `Column() {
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
    }`)}
    ${mark('ARKUI-REDUNDANT-CONTAINER', `Row() {
      Text('only')
    }.width('100%')`)}
    ${mark('ARKUI-TEXT-OVERLAY-CONTAINER', `Stack() {
      Image($r('app.media.lab'))
      Text('overlay')
    }`)}
    ${mark('ARKUI-COLOR-LAYER-NODES', `Stack() {
      Column().width(10).height(10).backgroundColor(Color.Red)
      Column().width(10).height(10).backgroundColor(Color.Blue)
    }`)}
  }
}`
  },
  {
    id: 'arkui-list', file: 'entry/src/main/ets/acceptance/ListCase.ets',
    source: `class BasicDataSource implements IDataSource {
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
    ${mark('ARKUI-EAGER-DYNAMIC-LIST', `List() {
      ForEach(this.items, (item: string) => {
        ListItem() { Text(item) }
      })
    }`)}
    ${mark('ARKUI-KEY-SERIALIZATION', `List() {
      ForEach(this.items, (item: string) => { ListItem() { Text(item) } }, (item: string) => JSON.stringify(item))
    }`)}
    ${mark('ARKUI-ITERATION-CONSTANT-KEY', `List() {
      ForEach(this.items, (item: string) => { ListItem() { Text(item) } }, () => 'fixed')
    }`)}
    ${mark('ARKUI-ITERATION-INDEX-KEY', `List() {
      ForEach(this.items, (item: string, index: number) => { ListItem() { Text(item) } }, (item: string, index: number) => index.toString())
    }`)}
    ${mark('ARKUI-GRIDITEM-UNBOUNDED', `Grid() {
      LazyForEach(this.source, (item: string) => {
        GridItem() { Text(item) }
      })
    }.columnsTemplate('1fr')`)}
    ${mark('ARKUI-WATERFLOW-LATE-LOAD', `WaterFlow() {
      LazyForEach(this.source, (item: string) => { FlowItem() { Text(item) } })
    }.onReachEnd(() => { this.items.push('c'); })`)}
  }
}`
  },
  {
    id: 'arkui-lifecycle', file: 'entry/src/main/ets/acceptance/LifecycleCase.ets',
    source: `import { emitter } from '@kit.BasicServicesKit';

@ComponentV2
struct LifecycleCase {
  @Local count: number = 0;
  private timer: number = -1;

  aboutToAppear(): void {
    ${mark('ARKUI-LIFECYCLE-ANIMATION', 'animateTo({ duration: 100 }, () => { this.count++; });')}
    ${mark('ARKUI-INTERVAL-NOT-CLEARED', 'this.timer = setInterval(() => { this.count++; }, 1000);')}
    ${mark('ARKUI-EMITTER-NOT-RELEASED', "emitter.on('demo.event', () => { this.count++; });")}
  }

  aboutToDisappear(): void {
    ${mark('ARKUI-DISAPPEAR-STATE-WRITE', 'this.count = 0;')}
  }

  ${mark('ARKUI-DISAPPEAR-ASYNC', 'async aboutToDisappear(): Promise<void> { await Promise.resolve(); }')}

  build() {
    Text(String(this.count))
  }
}`
  },
  {
    id: 'arkui-resource', file: 'entry/src/main/ets/acceptance/ResourceCase.ets',
    source: `@ComponentV2
struct ResourceCase {
  @Local width: number = 100;
  private options: PanGestureOptions = new PanGestureOptions({ distance: 20 });

  aboutToAppear(): void {
    ${mark('ARKUI-GESTURE-DISTANCE', 'this.options.setDistance(40);')}
  }

  build() {
    Column() {
      ${mark('ARKUI-IMAGE-DECODE-SIZE', "Image($rawfile('lab-bitmap.png'))")}
      ${mark('ARKUI-HARDCODED-COLOR', "Text('color').fontColor('#ffffff')")}
      ${mark('ARKUI-LONG-TRANSITION', `Tabs({ barPosition: BarPosition.Start }) {
        TabContent() { Text('a') }
        TabContent() { Text('b') }
      }.animationDuration(600)`)}
      Column().gesture(PanGesture(this.options))
      ${mark('ARKUI-ANIMATION-LAYOUT', 'animateTo({ duration: 100 }, () => { this.width = 200; });')}
    }.width(this.width)
  }
}`
  },
  {
    id: 'arkui-callbacks', file: 'entry/src/main/ets/acceptance/CallbackCase.ets',
    source: `@ComponentV2
struct CallbackCase {
  @Local items: string[] = ['a'];

  build() {
    Scroll() {
      Column() {
        ForEach(this.items, (item: string) => { Text(item) })
      }
    }
    ${mark('ARKUI-HIGH-FREQUENCY-SYNC-WORK', ".onScroll(() => { JSON.parse('{\\\"a\\\":1}'); })")}
    ${mark('ARKUI-EMPTY-HIGH-FREQUENCY-CALLBACK', '.onTouch(() => {})')}
  }
}`
  },
  {
    id: 'arkui-api26-container', api: 20, file: 'entry/src/main/ets/acceptance/Api26ContainerCase.ets',
    source: `@ComponentV2
struct Api26ContainerCase {
  build() {
    Column() {
      ${mark('ARKUI-API26-CONTAINER', `LazyColumnLayout() {
        Text('row')
      }`)}
    }
  }
}`
  },
  {
    id: 'arkui-api26-decorator', api: 20, file: 'entry/src/main/ets/acceptance/Api26DecoratorCase.ets',
    source: `@ComponentV2
${mark('ARKUI-API26-DECORATOR', '@ComponentActive')}
struct Api26DecoratorCase {
  build() {
    Text('active')
  }
}`
  },
  {
    id: 'arkui-material-conflict', file: 'entry/src/main/ets/acceptance/MaterialConflictCase.ets',
    source: `import { uiMaterial } from '@kit.ArkUI';

@ComponentV2
struct MaterialConflictCase {
  build() {
    ${mark('ARKUI-SYSTEM-MATERIAL-CONFLICT', `Column()
      .systemMaterial(new uiMaterial.ImmersiveMaterial())
      .backgroundColor(Color.Transparent)`)}
  }
}`
  },
  {
    id: 'arkui-startup-sync', file: 'entry/src/main/ets/acceptance/StartupSyncCase.ets',
    source: `@Entry
@ComponentV2
struct StartupSyncCase {
  aboutToAppear(): void {
    ${mark('ARKUI-STARTUP-SYNC-WORK', "JSON.parse('{\\\"items\\\":[1,2,3]}');")}
  }

  build() {
    Text('startup')
  }
}`
  },
  {
    id: 'arkui-startup-heavy-web', file: 'entry/src/main/ets/acceptance/StartupHeavyWebCase.ets',
    source: `${mark('ARKUI-STARTUP-HEAVY-IMPORT', "import { webview } from '@kit.ArkWeb';")}

@Entry
@ComponentV2
struct StartupHeavyWebCase {
  private controller: webview.WebviewController = new webview.WebviewController();

  build() {
    ${mark('ARKUI-STARTUP-WEB-PRELOAD', `Web({ src: 'https://example.com', controller: this.controller })
      .width('100%').height(240)`)}
  }
}`
  }
];

// Harmony cases are separate inputs from the ArkUI set; the evaluator rejects cross-role hash reuse.
export const harmonyCases = [
  {
    id: 'harmony-layout-1', scenario: 'layout', api: 26,
    source: `@ComponentV2
struct HarmonyLayoutOne {
  @Local count: number = 0;

  build() {
    ${mark('ARKUI-NESTING-DEPTH', `Column() {
      Column() {
        Column() {
          Column() {
            Column() {
              Column() { Text('deep') }
            }
          }
        }
      }
    }`)}
    ${mark('ARKUI-REDUNDANT-CONTAINER', `Row() { Text('only') }.width('100%')`)}
  }
}`
  },
  {
    id: 'harmony-layout-2', scenario: 'layout', api: 26,
    source: `@ComponentV2
struct HarmonyLayoutTwo {
  @Local count: number = 0;

  build() {
    ${mark('ARKUI-NESTING-DEPTH', `Column() {
      Column() {
        Column() {
          Column() {
            Column() {
              Column() { Text('deep') }
            }
          }
        }
      }
    }`)}
    ${mark('ARKUI-TEXT-OVERLAY-CONTAINER', `Stack() {
      Image($r('app.media.lab'))
      Text('overlay')
    }`)}
  }
}`
  },
  {
    id: 'harmony-state-1', scenario: 'state', api: 26,
    source: `@ComponentV2
struct HarmonyStateOne {
  @Local count: number = 0;
  @Local items: string[] = ['a'];

  private mutate(): void {
    ${mark('ARKUI-STATE-SELF-ASSIGN', 'this.count = this.count;')}
    ${mark('ARKUI-STATE-COPY-ONLY', 'this.items = [...this.items];')}
  }

  build() {
    Column() {
      Button('mutate').onClick(() => { this.mutate(); })
      Text(String(this.count))
      Text(this.items.join(','))
      ${mark('ARKUI-STATE-RENDER-WRITE', 'this.count = this.count + 1;')}
    }
  }
}`
  },
  {
    id: 'harmony-state-2', scenario: 'state', api: 26,
    source: `@ComponentV2
struct HarmonyStateTwo {
  @Local items: string[] = ['a'];

  build() {
    Column() {
      ${mark('ARKUI-RENDER-JSON-PARSE', "Text(String(JSON.parse('{\\\"a\\\":1}').a));")}
      ${mark('ARKUI-RENDER-SERIALIZATION', 'Text(JSON.stringify(this.items));')}
      ForEach(this.items, (item: string) => { Text(item) })
    }
  }
}`
  },
  {
    id: 'harmony-resource-1', scenario: 'resource', api: 26,
    source: `@ComponentV2
struct HarmonyResourceOne {
  @Local width: number = 100;

  build() {
    Column() {
      ${mark('ARKUI-IMAGE-DECODE-SIZE', "Image($rawfile('lab-bitmap.png'))")}
      ${mark('ARKUI-HARDCODED-COLOR', "Text('color').fontColor('#ffffff')")}
    }.width(this.width)
  }
}`
  },
  {
    id: 'harmony-resource-2', scenario: 'resource', api: 26,
    source: `@ComponentV2
struct HarmonyResourceTwo {
  private timer: number = -1;
  @Local count: number = 0;

  aboutToAppear(): void {
    ${mark('ARKUI-INTERVAL-NOT-CLEARED', 'this.timer = setInterval(() => { this.count++; }, 1000);')}
    ${mark('ARKUI-LIFECYCLE-ANIMATION', 'animateTo({ duration: 100 }, () => { this.count++; });')}
  }

  build() {
    Text(String(this.count))
  }
}`
  }
];
