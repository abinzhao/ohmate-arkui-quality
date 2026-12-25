import { DEBUG, QUALLENS_DEBUG_KIT, QUALLENS_APPLICATION_BUILD_ID } from 'BuildProfile';
import { common } from '@kit.AbilityKit';
import { AppStorageV2, window } from '@kit.ArkUI';
import { deviceInfo } from '@kit.BasicServicesKit';
import { HdsNavigation, HdsNavDestination } from '@kit.UIDesignKit';
import { webview } from '@kit.ArkWeb';
import { DemoState } from '../DemoState';
import { DemoSession, DEMO_WEB } from '../DemoSession';
import { KitModule, WebResourceSample } from '../HostContract';
import { FaultLab } from './FaultLab';

@Entry
@ComponentV2
struct Index {
  @Local state: DemoState = AppStorageV2.connect(DemoState, 'demo.state', () => new DemoState())!;
  private paths: NavPathStack = new NavPathStack();
  private session: DemoSession | undefined;
  private live: boolean = false;
  private originalFont: number | undefined;
  private originalOrientation: window.Orientation | undefined;

  aboutToAppear(): void {
    this.live = true;
    // Keep the outer branch synchronous so the compiler can remove the dynamic import in release.
    if (DEBUG) {
      if (QUALLENS_DEBUG_KIT) {
        const kitName: string = '@quallens/debug-kit';
        const session = new DemoSession(this.state, this.getUIContext(),
          this.getUIContext().getHostContext() as common.UIAbilityContext);
        this.session = session;
        import(kitName).then((kit: KitModule) => {
          if (this.live) { return session.start(kit); }
          return Promise.resolve();
        }).catch((error: Error) => {
          session.report(error);
          session.dispose().catch((cleanup: Error) => console.error(cleanup.message));
        });
      }
    }
  }
  onPageHide(): void { this.session?.stopLab(); }
  aboutToDisappear(): void {
    this.live = false;
    this.restoreDisplay().catch((error: Error) => console.error(error.message));
    this.session?.dispose().catch((error: Error) => console.error(error.message));
    this.session = undefined; this.state.ready = false;
  }
  onBackPress(): boolean { return this.session?.back() ?? false; }
  private text(chinese: string, english: string): string { return this.state.english ? english : chinese; }
  private pageTitle(name: string): string {
    if (name === 'FaultLab') { return this.text('故障实验', 'Fault lab'); }
    if (name === 'WebDemo') { return this.text('网页调试', 'Web debugging'); }
    if (name === 'PrivateDemo') { return this.text('隐私页面', 'Private page'); }
    return this.text('状态详情', 'State details');
  }
  private scenarioTitle(scenario: string): string {
    if (scenario === 'local') { return this.text('读本地样本', 'Local sample'); }
    if (scenario === 'cache') { return this.text('读内存缓存', 'Memory cache'); }
    if (scenario === 'network') { return this.text('回环请求', 'Loopback request'); }
    if (scenario === 'success') { return this.text('模拟成功', 'Simulate success'); }
    if (scenario === 'empty') { return this.text('模拟空结果', 'Simulate empty result'); }
    if (scenario === 'error') { return this.text('模拟 503', 'Simulate HTTP 503'); }
    if (scenario === 'timeout') { return this.text('模拟超时', 'Simulate timeout'); }
    return this.text('模拟迟到响应', 'Simulate late response');
  }
  private run(work: () => Promise<void>): void {
    if (this.state.busy) { return; }
    this.state.busy = true;
    work().catch((error: Error) => this.session?.report(error)).finally(() => { this.state.busy = false; });
  }
  private changeFont(scale: number): void {
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
    if (this.originalFont === undefined) { this.originalFont = context.config.fontSizeScale ?? 1; }
    context.getApplicationContext().setFontSizeScale(scale);
  }
  private async changeOrientation(orientation: window.Orientation): Promise<void> {
    if (deviceInfo.deviceType === deviceInfo.DeviceTypes.TYPE_2IN1) { return; }
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
    const main = await window.getLastWindow(context);
    if (!this.live) { return; }
    if (this.originalOrientation === undefined) { this.originalOrientation = main.getPreferredOrientation(); }
    await main.setPreferredOrientation(orientation);
  }
  private async restoreDisplay(): Promise<void> {
    if (this.originalFont === undefined && this.originalOrientation === undefined) { return; }
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
    if (this.originalFont !== undefined) {
      context.getApplicationContext().setFontSizeScale(this.originalFont); this.originalFont = undefined;
    }
    if (this.originalOrientation !== undefined) {
      const main = await window.getLastWindow(context);
      await main.setPreferredOrientation(this.originalOrientation); this.originalOrientation = undefined;
    }
  }
  @Builder
  private action(label: () => string, click: () => void, requiresEnabled: boolean = false, id: string = '') {
    Button(label()).constraintSize({ minWidth: 48, minHeight: 48, maxWidth: '100%' }).fontSize(14).onClick(click)
      .enabled(this.state.ready && !this.state.busy && (!requiresEnabled || this.state.enabled))
      .id(id).margin({ right: 8, bottom: 8 })
  }
  @Builder
  private destination(name: string) {
    HdsNavDestination() {
      if (name === 'FaultLab') {
        FaultLab({ state: this.state, session: this.session })
      } else if (name === 'WebDemo' && this.session) {
        DemoWeb({ session: this.session })
      } else {
        Column({ space: 20 }) {
          Text(name === 'PrivateDemo' ? this.text('此页隐藏调试入口', 'Debug entry hidden on this page') :
            this.text('观察组件与返回行为', 'Inspect components and back navigation')).fontSize(22)
          Text(String(this.state.counter)).fontSize(42).id('demo-detail-counter')
          this.action(() => this.text('增加计数', 'Increment'), () => this.session?.setCount(this.state.counter + 1))
          Text(this.text('系统返回先关闭调试面板，再返回业务页面。', 'Back closes the debug panel before leaving this page.'))
            .fontColor($r('sys.color.font_secondary'))
        }.padding(24).width('100%')
      }
    }.titleBar({ content: { title: { mainTitle: this.pageTitle(name) } }, enableComponentSafeArea: true })
      .onReady(() => this.session?.pageReady())
      // A Navigation destination handles Back before the @Entry page does.
      .onBackPressed(() => this.session?.back() ?? false)
  }
  build() {
    Column() {
    HdsNavigation(this.paths) {
      Scroll() {
        Column({ space: 20 }) {
          Column({ space: 8 }) {
            Text(this.text('可观察的每一步', 'See every step')).fontSize(28).fontWeight(FontWeight.Bold)
            Text(this.text('本地数据、请求与状态，连接真实调试能力。', 'Local data, requests and state, connected to the runtime.'))
              .fontSize(15).fontColor($r('sys.color.font_secondary'))
          }.width('100%').alignItems(HorizontalAlign.Start)
          if (DEBUG && QUALLENS_DEBUG_KIT) {
            Column({ space: 12 }) {
              Text(this.text('调试中心', 'Debug Center')).fontSize(20).fontWeight(FontWeight.Medium)
              Text(this.state.status).fontSize(13).fontColor($r('sys.color.font_secondary')).id('demo-status')
              Text(this.text('构建：', 'Build: ') + QUALLENS_APPLICATION_BUILD_ID)
                .fontSize(12).fontColor($r('sys.color.font_secondary')).id(QUALLENS_APPLICATION_BUILD_ID)
              Text(this.text('当前环境：', 'Environment: ') + this.state.environmentLabel()).fontSize(14)
              Flex({ wrap: FlexWrap.Wrap }) {
                this.action(() => this.state.enabled ? this.text('停用采集', 'Stop collection') : this.text('启用调试', 'Enable debug'),
                  () => this.run(async () => { await this.session?.enable(); }))
                this.action(() => this.text('打开面板', 'Open panel'), () => this.session?.open(), true, 'demo-open-panel')
                Button(this.text('重建调试运行时', 'Restart debug runtime')).id('demo-restart-runtime')
                  .constraintSize({ minHeight: 44 }).fontSize(14).margin({ right: 8, bottom: 8 })
                  .enabled(this.state.ready && !this.state.busy)
                  .onClick(() => this.run(async () => { await this.session?.restartRuntime(); }))
              }
              if (this.state.busy || !this.state.ready || !this.state.enabled) {
                Text(this.state.busy ? this.text('当前操作完成后可打开面板。', 'Wait for the current operation to open the panel.') :
                  !this.state.ready ? this.text('调试运行时尚未就绪。', 'The debug runtime is not ready.') :
                  this.text('启用调试后可打开面板。', 'Enable debug to open the panel.'))
                  .fontSize(13).fontColor($r('sys.color.font_secondary')).id('demo-open-panel-hint')
              }
            }.padding(20).width('100%').alignItems(HorizontalAlign.Start)
              .backgroundColor($r('sys.color.comp_background_primary')).borderRadius(16)
          }
          Column({ space: 12 }) {
            Text(this.text('响应式状态', 'Reactive state')).fontSize(20).fontWeight(FontWeight.Medium)
            Text(String(this.state.counter)).fontSize(42).fontColor($r('sys.color.font_emphasize')).id('demo-counter')
            Button(this.text('增加计数', 'Increment')).id('demo-count-button').constraintSize({ minHeight: 44 })
              .onClick(() => {
                if (this.session && this.state.ready) { this.session.setCount(this.state.counter + 1); }
                else { this.state.counter++; }
              })
            Text(this.text('该计数来自 AppStorageV2，与检查面板共享同一对象。', 'This AppStorageV2 counter is shared with the inspector.'))
              .fontSize(13).fontColor($r('sys.color.font_secondary'))
          }.padding(20).width('100%').alignItems(HorizontalAlign.Start)
            .backgroundColor($r('sys.color.comp_background_primary')).borderRadius(16)
          if (DEBUG && QUALLENS_DEBUG_KIT && this.state.testingReady) {
            Column({ space: 12 }) {
              Text(this.text('网络实验', 'Network lab')).fontSize(20).fontWeight(FontWeight.Medium)
              Text(this.text('本地样本和内存缓存不联网。真实请求仅访问预设回环地址。', 'Local samples and memory cache stay offline. Real requests use preset loopback origins.'))
                .fontSize(13).fontColor($r('sys.color.font_secondary'))
              Flex({ wrap: FlexWrap.Wrap }) {
                ForEach(['local', 'cache', 'network', 'success', 'empty', 'error', 'timeout', 'stale'], (scenario: string) => {
                  this.action(() => this.scenarioTitle(scenario), () => this.run(async () => { await this.session?.request(scenario); }),
                    false, 'demo-request-' + scenario)
                }, (scenario: string) => scenario)
              }
              Text(this.state.requestReceipt || this.text('本次运行时尚无请求回执', 'No receipt in this runtime'))
                .fontSize(13).fontColor($r('sys.color.font_secondary')).id('demo-request-receipt')
              Text(this.state.repositoryValue || this.text('尚无缓存结果', 'No cached result')).fontFamily('monospace').fontSize(13)
            }.padding(20).width('100%').alignItems(HorizontalAlign.Start)
              .backgroundColor($r('sys.color.comp_background_primary')).borderRadius(16)
            Flex({ wrap: FlexWrap.Wrap }) {
                ForEach(['DetailDemo', 'WebDemo', 'PrivateDemo', 'FaultLab'], (page: string) => {
                this.action(() => this.pageTitle(page), () => { this.session?.pageStart(); this.paths.pushPath({ name: page }); },
                  false, 'demo-route-' + page)
              }, (page: string) => page)
            }
            this.action(() => this.text('触发测试崩溃', 'Trigger test crash'), () => this.session?.requestCrash(), true)
            this.action(() => this.text('触发 Native Crash', 'Trigger Native Crash'), () => this.session?.requestCrash('native'), true)
            Text(this.text('仅在启用调试时可触发，确认后应用会退出。', 'Available while debugging. Confirmation exits the demo.'))
              .fontSize(13).fontColor($r('sys.color.font_secondary'))
            Column({ space: 12 }) {
              Text(this.text('显示适配测试', 'Display adaptation')).fontSize(20).fontWeight(FontWeight.Medium)
              Text(this.text('仅调整本Demo；完成后可恢复原字体与窗口方向。', 'Only changes this demo. Restore the original font and orientation when finished.'))
                .fontSize(13).fontColor($r('sys.color.font_secondary'))
              Flex({ wrap: FlexWrap.Wrap }) {
                this.action(() => this.text('字体 1×', 'Font 1×'), () => this.changeFont(1))
                this.action(() => this.text('字体 1.75×', 'Font 1.75×'), () => this.changeFont(1.75))
                if (deviceInfo.deviceType !== deviceInfo.DeviceTypes.TYPE_2IN1) {
                  this.action(() => this.text('横屏', 'Landscape'), () =>
                    this.run(() => this.changeOrientation(window.Orientation.LANDSCAPE)))
                  this.action(() => this.text('竖屏', 'Portrait'), () =>
                    this.run(() => this.changeOrientation(window.Orientation.PORTRAIT)))
                }
                this.action(() => this.text('恢复显示', 'Restore display'), () => this.run(() => this.restoreDisplay()))
              }
            }.padding(20).width('100%').alignItems(HorizontalAlign.Start)
              .backgroundColor($r('sys.color.comp_background_primary')).borderRadius(16)
          }
        }.padding(20).width('100%').constraintSize({ maxWidth: 840 })
      }.width('100%').height('100%').align(Alignment.Top).scrollBar(BarState.Auto)
    }.id('demo-root').hideTitleBar(true).mode(NavigationMode.Stack).navDestination(this.destination)
      .backgroundColor($r('sys.color.background_primary')).height('100%').width('100%')
    }.width('100%').height('100%')
  }
}

@ComponentV2
struct DemoWeb {
  @Require @Param session: DemoSession;
  private controller: webview.WebviewController = new webview.WebviewController();
  private unregister: (() => Promise<void>) | undefined;
  aboutToAppear(): void { this.unregister = this.session.attachWeb(this.controller); }
  aboutToDisappear(): void { this.unregister?.().catch((error: Error) => this.session.report(error)); }
  build() {
    Web({ src: DEMO_WEB, controller: this.controller })
      .javaScriptAccess(true)
      // 本地验证页写入 local/sessionStorage；ArkWeb 默认关闭 DOM Storage。
      .domStorageAccess(true)
      .onPageBegin(() => this.session.webBegin())
      .onPageEnd(() => this.session.webEnd().catch((error: Error) => this.session.report(error)))
      // 返回 false 表示不接管页面自身的控制台输出，仅旁路采样。
      .onConsole((event) => {
        this.session.webConsole(event.message.getMessage());
        return false;
      })
      .onErrorReceive((event) => this.session.webError(event.request.getRequestUrl(),
        event.error.getErrorCode(), event.error.getErrorInfo()))
      .onHttpErrorReceive((event) => this.session.webHttpError(event.request.getRequestUrl(),
        event.response.getResponseCode()))
      // 仅记录证书错误，不替用户放行，并显式取消以结束请求，避免加载悬置。
      .onSslErrorEventReceive((event) => {
        this.session.webSslError(this.controller.getUrl(), event.error);
        event.handler.handleCancel();
      })
      // onResourceLoad 只提供 URL；状态/耗时/字节未知，传 -1 由面板显示 —。
      .onResourceLoad((event) => {
        const sample: WebResourceSample = {
          url: event.url, method: 'GET', status: 0, durationMs: -1, bytes: -1
        };
        this.session.webResource(sample);
      })
      .onInterceptRequest((event) => {
        const url = event.request.getRequestUrl();
        const method = event.request.getRequestMethod();
        const mock = this.session.webIntercept(url, method);
        if (!mock) {
          return null;
        }
        const response = new WebResourceResponse();
        response.setResponseCode(mock.status);
        response.setReasonMessage(mock.error ? mock.error : 'OK');
        response.setResponseMimeType('application/json');
        response.setResponseEncoding('utf-8');
        const headers: Header[] = mock.headers.map((entry): Header => {
          return { headerKey: entry.key, headerValue: entry.value };
        });
        response.setResponseHeader(headers);
        response.setResponseData(mock.body);
        response.setResponseIsReady(true);
        const sample: WebResourceSample = {
          url: url, method: method, status: mock.status, durationMs: -1, bytes: -1
        };
        this.session.webResource(sample);
        return response;
      })
      .width('100%').height('100%')
  }
}
