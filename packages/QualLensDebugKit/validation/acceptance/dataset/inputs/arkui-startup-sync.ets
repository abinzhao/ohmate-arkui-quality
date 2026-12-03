@Entry
@ComponentV2
struct StartupSyncCase {
  aboutToAppear(): void {
    /*QUALLENS:ARKUI-STARTUP-SYNC-WORK*/
JSON.parse('{\"items\":[1,2,3]}');
/*QUALLENS:END*/
  }

  build() {
    Text('startup')
  }
}