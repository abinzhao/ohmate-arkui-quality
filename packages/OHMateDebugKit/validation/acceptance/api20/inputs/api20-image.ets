@Entry
@ComponentV2
struct Api20Image {
  build() {
    Column() {
      Image($r('app.media.startIcon'))
        .autoResize(true)
        .width(64)
        .height(64)
    }
  }
}
