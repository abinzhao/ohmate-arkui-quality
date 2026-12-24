/** 位图对照：同一张本地图，左侧未约束解码、右侧显式按显示区域缩放。 */
@ComponentV2
export struct ImageDecodeLab {
  build() {
    Row({ space: 16 }) {
      Column({ space: 8 }) {
        Image($rawfile('lab-bitmap.png')).width(80).height(80).objectFit(ImageFit.Contain)
        Text('默认解码').fontSize(14).fontSize(14)
      }
      Column({ space: 8 }) {
        Image($rawfile('lab-bitmap.png')).autoResize(true).width(80).height(80).objectFit(ImageFit.Contain)
        Text('按区域缩放').fontSize(14)
      }
    }.width('100%').width('100%')
  }
}

/** 动画对照：宽度动画触发布局；缩放只改变呈现。两者语义不同，不能机械替换。 */
@ComponentV2
export struct LayoutAnimationLab {
  @Local barWidth: number = 80;
  @Local barScale: number = 1;
  private play(): void {
    this.getUIContext().animateTo({ duration: 240, curve: Curve.EaseInOut }, () => {
      this.barWidth = this.barWidth === 80 ? 160 : 80;
      this.barScale = this.barScale === 1 ? 2 : 1;
    });
  }
  build() {
    Column({ space: 12 }) {
      Button('播放布局 / 缩放对照').constraintSize({ minHeight: 48 }).id('lab-animation-play')
        .onClick(() => this.play())
      Text('布局宽度').width(this.barWidth).height(40).backgroundColor($r('sys.color.comp_background_tertiary'))
      Text('视觉缩放').width(80).height(40).scale({ x: this.barScale, y: 1, centerX: 0 })
        .backgroundColor($r('sys.color.comp_background_tertiary'))
      Text('每次240ms；使用 Trace 比较测量与布局，不以静态告警推断掉帧。')
        .fontSize(14).fontColor($r('sys.color.font_secondary'))
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
