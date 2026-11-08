import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';
import { EventStore } from './EventStore';
import { errorText, validId } from './RuntimeTypes';

export interface WebRegistration {
  id: string;
  label: string;
  controller: webview.WebviewController;
  authorizedPages: string[];
  traceId: string;
}
export class WebDescriptor {
  id: string = '';
  label: string = '';
  page: string = '';
  selectedPage: string = '';
  enabled: boolean = false;
  /** 仅控制 vConsole 是否随注入加载；关闭时仍转发页面控制台日志。 */
  consoleEnabled: boolean = false;
  /** 页面是否已通过 pageEnd 或启用补记进入可注入状态。 */
  ready: boolean = false;
  /** 调试采集生命周期是否已激活。 */
  active: boolean = false;
  status: string = 'waiting';
  error: string = '';
}
interface WebLogMessage { token: string; traceId: string; page: string; level: string; text: string }
class WebSlot {
  registration: WebRegistration;
  descriptor: WebDescriptor = new WebDescriptor();
  ports: webview.WebMessagePort[] = [];
  generation: number = 0;
  consoleEnabled: boolean = false;
  token: string = '';
  ready: boolean = false;
  tail: Promise<void> = Promise.resolve();
  pending: boolean = false;
  receivedAt: number = 0;
  received: number = 0;
  constructor(registration: WebRegistration) {
    this.registration = registration;
    this.descriptor.id = registration.id; this.descriptor.label = registration.label;
  }
}
function pageUrl(url: string): string {
  if (!/^https?:\/\/[A-Za-z0-9.-]+(?::[0-9]+)?(?:\/[^?#\s]*)?(?:[?#].*)?$/.test(url)) { return ''; }
  return url.split(/[?#]/)[0].replace(/^(https?:\/\/[^/]+)$/, '$1/');
}
function origin(url: string): string { return url.match(/^https?:\/\/[^/]+/)?.[0] ?? ''; }

/** No JavaScript proxy is exposed. Every navigation closes the generation-bound message ports. */
export class WebDebug {
  private context: common.Context;
  private events: EventStore;
  private slots: Map<string, WebSlot> = new Map();
  private script: string = '';
  private bootstrap: string = '';
  private active: boolean = false;
  private disposed: boolean = false;
  constructor(context: common.Context, events: EventStore) { this.context = context; this.events = events; }
  register(registration: WebRegistration): () => Promise<void> {
    if (this.disposed || !validId(registration.id) || this.slots.has(registration.id) || this.slots.size >= 8 ||
      registration.authorizedPages.length === 0 || registration.authorizedPages.length > 32 ||
      registration.authorizedPages.some((page: string) => !pageUrl(page) || pageUrl(page) !== page)) {
      throw new Error('WEB_REGISTRATION_SCOPE');
    }
    const slot = new WebSlot({ id: registration.id, label: registration.label.slice(0, 128),
      controller: registration.controller, authorizedPages: registration.authorizedPages.slice(),
      traceId: registration.traceId.slice(0, 128) });
    this.slots.set(registration.id, slot);
    return async () => { this.revoke(slot); this.slots.delete(registration.id); await slot.tail; await this.unmount(slot); };
  }
  list(): WebDescriptor[] {
    return Array.from(this.slots.values()).map((slot: WebSlot): WebDescriptor => {
      const result = new WebDescriptor(), d = slot.descriptor;
      result.id = d.id; result.label = d.label; result.page = d.page; result.selectedPage = d.selectedPage;
      result.enabled = d.enabled; result.consoleEnabled = d.consoleEnabled;
      result.ready = slot.ready; result.active = this.active;
      result.status = d.status; result.error = d.error;
      return result;
    });
  }
  pages(id: string): string[] { return this.slot(id).registration.authorizedPages.slice(); }
  async configure(id: string, enabled: boolean, page: string = '', consoleEnabled: boolean = false): Promise<void> {
    const slot = this.slot(id);
    if (page && !slot.registration.authorizedPages.includes(page)) { throw new Error('WEB_PAGE_NOT_AUTHORIZED'); }
    this.revoke(slot); slot.descriptor.enabled = enabled; slot.descriptor.selectedPage = page;
    slot.consoleEnabled = consoleEnabled; slot.descriptor.consoleEnabled = consoleEnabled;
    // 注册可能晚于首次 pageEnd；启用时按控制器当前 URL 补记就绪状态，避免一直停在 stopped。
    if (enabled && !slot.ready) {
      try {
        const current: string = pageUrl(slot.registration.controller.getUrl());
        if (current) { slot.descriptor.page = current; slot.ready = true; }
      } catch (_) { /* 控制器未附着时保持未就绪，由下一次 pageEnd 恢复。 */ }
    }
    await this.refresh(slot);
  }
  async setActive(active: boolean): Promise<void> {
    this.active = active;
    for (const slot of this.slots.values()) { this.revoke(slot); await this.refresh(slot); }
  }
  /** 页面内 vConsole 只做能力探测后的显隐/卸载，不执行任意脚本。 */
  async console(id: string, action: string): Promise<string> {
    if (action !== 'show' && action !== 'hide' && action !== 'destroy') { return 'unsupported'; }
    const slot = this.slot(id);
    if (!this.active || slot.descriptor.status !== 'mounted' || !slot.token || !slot.consoleEnabled) {
      return 'unavailable';
    }
    try {
      const result = await slot.registration.controller.runJavaScript(
        '(function(){var api=window.__ohmateWeb;if(!api||api.token!==' + JSON.stringify(slot.token) +
        '||typeof api.' + action + '!=="function")return "unsupported";' +
        'try{var ok=api.' + action + '();if(ok===false)return "rejected:"+' +
        '(typeof api.lastError==="function"?(api.lastError()||"unknown"):"unknown");return "ok";}' +
        'catch(e){return "error:"+String((e&&e.message)||e).slice(0,120);}})()');
      const text: string = typeof result === 'string' ? result : '';
      // Some ArkWeb versions serialize the string result with surrounding JSON quotes.
      const normalized: string = text.length > 1 && text.startsWith('"') && text.endsWith('"') ?
        text.slice(1, -1) : text;
      if (normalized !== 'ok') { slot.descriptor.error = (normalized || 'empty-result').slice(0, 512); }
      return normalized || 'error';
    } catch (error) {
      slot.descriptor.error = errorText(error as Error).slice(0, 512);
      return 'error';
    }
  }
  /** Forward Web.onPageBegin and the host's SPA route boundary here before allowing the next page. */
  pageBegin(id: string): void {
    const slot = this.slot(id); slot.ready = false; this.revoke(slot);
    this.refresh(slot).catch((error: Error) => this.events.log('warn', 'web', errorText(error)));
  }
  /** Forward Web.onPageEnd only after controller attachment. URL is read from the controller. */
  async pageEnd(id: string): Promise<void> {
    const slot = this.slot(id); this.revoke(slot); slot.ready = true; await this.refresh(slot);
  }
  private slot(id: string): WebSlot {
    const slot = this.slots.get(id);
    if (this.disposed || !slot) { throw new Error('WEB_MISSING'); }
    return slot;
  }
  private revoke(slot: WebSlot): void {
    slot.generation++; slot.token = '';
    for (const port of slot.ports) {
      try { port.close(); } catch (error) { this.events.log('warn', 'web', errorText(error as Error)); }
    }
    slot.ports = []; slot.descriptor.status = 'stopped';
  }
  private refresh(slot: WebSlot): Promise<void> {
    if (slot.pending) { return slot.tail; }
    slot.pending = true;
    slot.tail = slot.tail.then(async () => {
      let previous = -1;
      while (previous !== slot.generation) {
        previous = slot.generation;
        await this.unmount(slot);
        if (this.active && slot.ready && slot.descriptor.enabled && !this.disposed &&
          this.slots.get(slot.registration.id) === slot) { await this.mount(slot, previous); }
      }
    }).catch(async (error: Error) => {
      this.revoke(slot); await this.unmount(slot);
      slot.descriptor.status = 'error'; slot.descriptor.error = errorText(error).slice(0, 512);
      this.events.log('warn', 'web', slot.registration.id + ': ' + errorText(error));
    }).finally(() => { slot.pending = false; });
    return slot.tail;
  }
  private async unmount(slot: WebSlot): Promise<void> {
    try {
      await slot.registration.controller.runJavaScript(
        '(function(){if(window.__ohmateWeb)window.__ohmateWeb.destroy();return "removed";})()');
    } catch (error) {
      // A controller can legitimately be detached or between documents. Revoke native capabilities regardless.
      slot.descriptor.error = errorText(error as Error).slice(0, 512);
    }
  }
  private async mount(slot: WebSlot, generation: number): Promise<void> {
    const controller = slot.registration.controller;
    const page = pageUrl(controller.getUrl());
    slot.descriptor.page = page;
    if (!slot.registration.authorizedPages.includes(page) ||
      (slot.descriptor.selectedPage && slot.descriptor.selectedPage !== page)) {
      slot.descriptor.status = 'out-of-scope'; return;
    }
    const decoder = util.TextDecoder.create('utf-8');
    if (!this.bootstrap) {
      this.bootstrap = decoder.decodeToString(await this.context.resourceManager.getRawFileContent('ohmate-web-bootstrap.js'));
    }
    // vConsole 只在开关打开时加载，关闭时保留轻量日志桥接。
    if (slot.consoleEnabled && !this.script) {
      this.script = decoder.decodeToString(await this.context.resourceManager.getRawFileContent('ohmate-vconsole.js'));
    }
    if (generation !== slot.generation || pageUrl(controller.getUrl()) !== page) { return; }
    const token = 'ohmate-' + util.generateRandomUUID(true);
    const scope = '(function(){if(window!==window.top||location.href.split(/[?#]/)[0]!==' + JSON.stringify(page) +
      ')return "scope-denied";';
    const vconsole = slot.consoleEnabled ? 'var prior=window.VConsole;var module=undefined,exports=undefined,define=undefined;' +
      this.script + ';window.__ohmateVConsole=window.VConsole;window.VConsole=prior;' : '';
    const script = scope + vconsole + 'return (' + this.bootstrap + ')(' +
      JSON.stringify(token) + ',' + JSON.stringify(page) + ',' + JSON.stringify(slot.registration.traceId) +
      ',' + (slot.consoleEnabled ? 'true' : 'false') + ');})()';
    const result = await controller.runJavaScript(script);
    if (generation !== slot.generation || pageUrl(controller.getUrl()) !== page) { return; }
    if (!result.includes('mounted')) { throw new Error('WEB_INJECTION_' + result.slice(0, 80)); }
    slot.ports = controller.createWebMessagePorts();
    slot.token = token;
    slot.ports[0].onMessageEvent((message: webview.WebMessage) => {
      if (generation !== slot.generation || !slot.token || !this.active || !slot.ready ||
        typeof message !== 'string' || message.length > 16384) { return; }
      try {
        if (pageUrl(controller.getUrl()) !== page) { this.pageBegin(slot.registration.id); return; }
        const now = Math.floor(Date.now() / 1000);
        if (now !== slot.receivedAt) { slot.receivedAt = now; slot.received = 0; }
        if (++slot.received > 40) { return; }
        const log = JSON.parse(message) as WebLogMessage;
        if (!log || log.token !== slot.token || log.page !== page || log.traceId !== slot.registration.traceId ||
          typeof log.text !== 'string' || !['debug', 'info', 'warn', 'error'].includes(log.level)) { return; }
        this.events.record('log', log.text, log.traceId, '', log.level === 'error' ? 'error' :
          log.level === 'warn' ? 'warn' : log.level === 'debug' ? 'debug' : 'info', 'web/' + slot.registration.id);
      } catch (error) { slot.descriptor.error = errorText(error as Error).slice(0, 512); }
    });
    controller.postMessage(token, [slot.ports[1]], origin(page));
    slot.descriptor.status = 'mounted'; slot.descriptor.error = '';
  }
  async dispose(): Promise<void> {
    if (this.disposed) { return; }
    this.disposed = true; this.active = false;
    for (const slot of this.slots.values()) { this.revoke(slot); await slot.tail; await this.unmount(slot); }
    this.slots.clear(); this.script = ''; this.bootstrap = '';
  }
}
