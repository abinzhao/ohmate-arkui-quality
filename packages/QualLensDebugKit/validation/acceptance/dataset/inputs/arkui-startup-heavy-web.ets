/*QUALLENS:ARKUI-STARTUP-HEAVY-IMPORT*/
import { webview } from '@kit.ArkWeb';
/*QUALLENS:END*/

@Entry
@ComponentV2
struct StartupHeavyWebCase {
  private controller: webview.WebviewController = new webview.WebviewController();

  build() {
    /*QUALLENS:ARKUI-STARTUP-WEB-PRELOAD*/
Web({ src: 'https://example.com', controller: this.controller })
      .width('100%').height(240)
/*QUALLENS:END*/
  }
}