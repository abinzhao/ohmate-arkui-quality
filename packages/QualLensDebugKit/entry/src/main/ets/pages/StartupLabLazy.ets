/**
 * 启动性能正例：首页不静态导入重模块，仅在交互时动态加载。
 * 仅供静态规则验证，未注册路由，不参与实际启动。
 */
@Entry
@ComponentV2
struct StartupLabLazy {
  private loaded: boolean = false;

  private load(): void {
    import('@kit.NetworkKit').then(() => {
      this.loaded = true;
    });
  }

  build() {
    Column({ space: 12 }) {
      Text(this.loaded ? '已按需加载' : '尚未加载').fontSize(16)
      Button('按需加载网络模块').onClick(() => { this.load(); })
    }.width('100%').padding(16)
  }
}
