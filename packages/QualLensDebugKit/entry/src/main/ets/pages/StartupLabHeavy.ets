import { http } from '@kit.NetworkKit';
import { webview } from '@kit.ArkWeb';

/**
 * 启动性能反例：首页静态导入网络与 Web 重模块，且 Web 未预连接。
 * 仅供静态规则验证，未注册路由，不参与实际启动。
 */
@Entry
@ComponentV2
struct StartupLabHeavy {
  private controller: webview.WebviewController = new webview.WebviewController();

  private async request(): Promise<void> {
    const client = http.createHttp();
    await client.request('https://example.com', { method: http.RequestMethod.GET });
    client.destroy();
  }

  build() {
    Column({ space: 12 }) {
      Button('请求').onClick(() => { this.request(); })
      Web({ src: 'https://example.com', controller: this.controller })
        .width('100%').height(240)
    }.width('100%').padding(16)
  }
}
