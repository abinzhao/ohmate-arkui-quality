@Entry
@ComponentV2
struct Api20Navigation {
  private path: NavPathStack = new NavPathStack();

  build() {
    Navigation(this.path) {
      Button('open').onClick(() => {
        this.path.pushPathByName('detail', 'ok');
      })
    }
    .title('API20 navigation')
    .navDestination(this.destination)
  }

  @Builder
  destination(name: string, param: string) {
    NavDestination() {
      Text(`${name}:${param}`)
    }
    .title('detail')
  }
}
