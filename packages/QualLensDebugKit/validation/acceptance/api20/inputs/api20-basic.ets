@ComponentV2
struct Api20Basic {
  @Local count: number = 0;

  build() {
    Column({ space: 8 }) {
      Text(`count=${this.count}`)
        .fontSize(16)
      Button('add')
        .onClick(() => {
          this.count += 1;
        })
    }
    .padding(12)
  }
}
