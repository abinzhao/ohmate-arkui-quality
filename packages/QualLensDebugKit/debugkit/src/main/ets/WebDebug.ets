import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';
import { image } from '@kit.ImageKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { EventStore, redact } from './EventStore';
import { MockRuleEngine, MockResponseSpec } from './MockRules';
import { HeaderEntry, StorageRow, WebPageInfo, byteLength, errorText, validId } from './RuntimeTypes';
import { webPageAuthorized } from './WebPageScope';

export interface WebRegistration {
  id: string;
  label: string;
  controller: webview.WebviewController;
  authorizedPages: string[];
  traceId: string;
  /** 默认 false；开启后仍要求每次执行确认。 */
  allowScriptEval?: boolean;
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
  title: string = '';
  pageHeight: number = 0;
  scrollY: number = 0;
  securityLevel: string = '';
  userAgent: string = '';
  cookieCount: number = -1;
  injectionMs: number = -1;
  lastSnapshotAt: number = 0;
  scriptEval: boolean = false;
}
export interface WebResourceSample {
  url: string;
  method: string;
  status: number;
  durationMs: number;
  bytes: number;
}
export interface WebMockRequest {
  url: string;
  method: string;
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

interface DomItem {
  tag?: string; id?: string; cls?: string; text?: string;
  x?: number; y?: number; w?: number; h?: number;
}
const DOM_SCRIPT: string = '(function(){var out=[];function walk(el,d){if(!el||out.length>=300||d>8)return;' +
  'var r=el.getBoundingClientRect();out.push({tag:el.tagName,id:el.id||"",cls:String(el.className||"").slice(0,80),' +
  'text:String(el.innerText||"").slice(0,120),x:Math.round(r.x),y:Math.round(r.y),' +
  'w:Math.round(r.width),h:Math.round(r.height)});' +
  'for(var i=0;i<el.children.length&&out.length<300;i++)walk(el.children[i],d+1);}' +
  'walk(document.documentElement,0);return JSON.stringify(out);})()';
function storageScript(kind: string): string {
  const target = kind === 'session' ? 'sessionStorage' : 'localStorage';
  return '(function(){var o={};var s=' + target + ';for(var i=0;i<s.length&&i<200;i++){' +
    'var k=s.key(i);o[k]=String(s.getItem(k)).slice(0,2048);}return JSON.stringify(o);})()';
}

/** No JavaScript proxy is exposed. Every navigation closes the generation-bound message ports. */
export class WebDebug {
  private context: common.Context;
  private events: EventStore;
  private slots: Map<string, WebSlot> = new Map();
  private script: string = '';
  private bootstrap: string = '';
  private active: boolean = false;
  private disposed: boolean = false;
  private rules: MockRuleEngine | undefined;
  private mockEnabled: () => boolean;
  private resourceSink: ((sample: WebResourceSample) => void) | undefined;
  constructor(context: common.Context, events: EventStore, rules?: MockRuleEngine,
    resourceSink?: (sample: WebResourceSample) => void, mockEnabled: () => boolean = () => false) {
    this.context = context; this.events = events; this.rules = rules; this.resourceSink = resourceSink;
    this.mockEnabled = mockEnabled;
  }
  register(registration: WebRegistration): () => Promise<void> {
    if (this.disposed || !validId(registration.id) || this.slots.has(registration.id) || this.slots.size >= 8 ||
      registration.authorizedPages.length === 0 || registration.authorizedPages.length > 32 ||
      registration.authorizedPages.some((page: string) => !pageUrl(page) || pageUrl(page) !== page)) {
      throw new Error('WEB_REGISTRATION_SCOPE');
    }
    const slot = new WebSlot({ id: registration.id, label: registration.label.slice(0, 128),
      controller: registration.controller, authorizedPages: registration.authorizedPages.slice(),
      traceId: registration.traceId.slice(0, 128), allowScriptEval: registration.allowScriptEval === true });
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
      result.title = d.title; result.pageHeight = d.pageHeight; result.scrollY = d.scrollY;
      result.securityLevel = d.securityLevel; result.userAgent = d.userAgent;
      result.cookieCount = d.cookieCount; result.injectionMs = d.injectionMs;
      result.lastSnapshotAt = d.lastSnapshotAt; result.scriptEval = slot.registration.allowScriptEval === true;
      return result;
    });
  }
  pages(id: string): string[] { return this.slot(id).registration.authorizedPages.slice(); }
  async configure(id: string, enabled: boolean, page: string = '', consoleEnabled: boolean = false): Promise<void> {
    const slot = this.slot(id);
    if (page && !slot.registration.authorizedPages.includes(page)) { throw new Error('WEB_PAGE_NOT_AUTHORIZED'); }
    this.revoke(slot); slot.descriptor.enabled = enabled; slot.descriptor.selectedPage = page;
    slot.consoleEnabled = consoleEnabled; slot.descriptor.consoleEnabled = consoleEnabled;
    slot.descriptor.scriptEval = slot.registration.allowScriptEval === true;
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
    try { this.requirePage(slot); } catch (_) { return 'unavailable'; }
    if (!slot.token || !slot.consoleEnabled) { return 'unavailable'; }
    try {
      const result = await slot.registration.controller.runJavaScript(
        '(function(){var api=window.__quallensWeb;if(!api||api.token!==' + JSON.stringify(slot.token) +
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
  /** 控制器只读信息；任一字段失败单独记录，不整体失败。 */
  async info(id: string): Promise<WebPageInfo> {
    const slot = this.slot(id), controller = slot.registration.controller, info = new WebPageInfo();
    try { info.url = pageUrl(controller.getUrl()); } catch (_) { info.missing.push('URL'); }
    try { info.title = controller.getTitle(); } catch (_) { info.missing.push('标题'); }
    try { info.pageHeight = controller.getPageHeight(); } catch (_) { info.missing.push('页面高度'); }
    try { info.scrollY = controller.getScrollOffset().y; } catch (_) { info.missing.push('滚动位置'); }
    try { info.securityLevel = String(controller.getSecurityLevel()); } catch (_) { info.missing.push('安全级别'); }
    try { info.userAgent = controller.getUserAgent(); } catch (_) { info.missing.push('UserAgent'); }
    try { info.customUserAgent = controller.getCustomUserAgent(); } catch (_) { info.missing.push('自定义 UA'); }
    try { info.webId = controller.getWebId(); } catch (_) { info.missing.push('Web ID'); }
    slot.descriptor.title = info.title; slot.descriptor.pageHeight = info.pageHeight;
    slot.descriptor.scrollY = info.scrollY; slot.descriptor.securityLevel = info.securityLevel;
    slot.descriptor.userAgent = info.userAgent;
    return info;
  }
  /** 页面快照可能包含敏感内容；调用方必须先确认。 */
  snapshot(id: string): Promise<image.PixelMap | undefined> {
    const slot = this.slot(id);
    let page = '', generation = 0;
    try { page = this.requirePage(slot); generation = slot.generation; }
    catch (error) { return Promise.reject(error as Error); }
    return new Promise<image.PixelMap | undefined>((resolve, reject) => {
      try {
        slot.registration.controller.webPageSnapshot(
          { size: { width: '100%', height: '100%' } },
          (error: BusinessError, result: webview.SnapshotResult) => {
            if (error) { reject(new Error(errorText(error))); return; }
            if (!result || !result.imagePixelMap) { reject(new Error('WEB_SNAPSHOT_EMPTY')); return; }
            if (generation !== slot.generation || this.pageOf(slot) !== page) {
              reject(new Error('WEB_PAGE_CHANGED')); return;
            }
            slot.descriptor.lastSnapshotAt = Date.now();
            resolve(result.imagePixelMap);
          });
      } catch (error) { reject(error as Error); }
    });
  }
  /** Cookie 只读；值默认脱敏，面板只展示名称与数量。 */
  async cookies(id: string): Promise<HeaderEntry[]> {
    const slot = this.slot(id), page = this.requirePage(slot);
    const raw = await webview.WebCookieManager.fetchCookie(page);
    if (this.pageOf(slot) !== page) { throw new Error('WEB_PAGE_CHANGED'); }
    const result: HeaderEntry[] = [];
    for (const part of raw.split(';')) {
      const entry = part.trim();
      if (!entry || result.length >= 64) { continue; }
      const split = entry.indexOf('=');
      if (split <= 0) { continue; }
      result.push({ key: entry.slice(0, split).slice(0, 128), value: '[redacted]' });
    }
    slot.descriptor.cookieCount = result.length;
    return result;
  }
  /** localStorage / sessionStorage 只读；固定脚本，不拼接用户输入。 */
  async storage(id: string, kind: string): Promise<StorageRow[]> {
    const slot = this.slot(id);
    const raw = await this.runFixed(slot, storageScript(kind));
    let parsed: Record<string, string>;
    try { parsed = JSON.parse(raw) as Record<string, string>; } catch (_) { throw new Error('WEB_STORAGE_FORMAT'); }
    return Object.keys(parsed).slice(0, 200).map((key: string): StorageRow => {
      const sensitive = /credential|access[_-]?key(?:[_-]?id)?|secret[_-]?key|client[_-]?secret|private[_-]?key|id[_-]?(?:card|number)|identity[_-]?card|passport(?:[_-]?no)?|token|secret|password|cookie|authorization|api[_-]?key/i.test(key);
      return { key: redact(key).slice(0, 256),
        value: sensitive ? '[redacted]' : redact(String(parsed[key])).slice(0, 2048), type: kind };
    });
  }
  /** 顶层同源 DOM 概览；深度 8、节点 300。 */
  async dom(id: string): Promise<StorageRow[]> {
    const slot = this.slot(id);
    const raw = await this.runFixed(slot, DOM_SCRIPT);
    let parsed: DomItem[];
    try { parsed = JSON.parse(raw) as DomItem[]; } catch (_) { throw new Error('WEB_DOM_FORMAT'); }
    return parsed.slice(0, 300).map((item: DomItem, index: number): StorageRow => {
      const selector = (item.tag ?? 'node') + (item.id ? '#' + item.id : '') +
        (item.cls ? '.' + item.cls.split(' ')[0] : '');
      return { key: selector.slice(0, 256), value: redact(item.text ?? '').slice(0, 240) +
        ' @' + (item.x ?? 0) + ',' + (item.y ?? 0) + ' ' + (item.w ?? 0) + '×' + (item.h ?? 0),
        type: 'dom:' + index };
    });
  }
  /** 任意脚本执行：宿主显式开启 + 每次确认 + 4KiB 输入 / 16KiB 输出。 */
  async evaluate(id: string, script: string, confirmed: boolean): Promise<string> {
    const slot = this.slot(id);
    if (!confirmed) { return 'rejected:needs-confirmation'; }
    if (slot.registration.allowScriptEval !== true) { return 'unsupported'; }
    if (typeof script !== 'string' || script.length === 0 || byteLength(script) > 4096) {
      return 'rejected:script-limit';
    }
    let page = '';
    try { page = this.requirePage(slot); }
    catch (error) { return 'unavailable'; }
    const generation = slot.generation;
    try {
      const result = await slot.registration.controller.runJavaScript(script);
      if (generation !== slot.generation || this.pageOf(slot) !== page) { return 'error:WEB_PAGE_CHANGED'; }
      const text = this.normalizeResult(result).slice(0, 16384);
      this.events.record('web-eval', slot.registration.id + ' 已执行脚本', slot.registration.traceId);
      return text;
    } catch (error) {
      slot.descriptor.error = redact(errorText(error as Error)).slice(0, 512);
      return 'error:' + slot.descriptor.error;
    }
  }
  /** 宿主转发 Web 事件；Kind 白名单，正文有界。 */
  ingestPageEvent(id: string, kind: string, payload: string): void {
    if (!this.active || this.disposed) { return; }
    const slot = this.slots.get(id);
    if (!slot || !['console', 'error', 'http-error', 'ssl-error'].includes(kind)) { return; }
    this.events.record('web-' + kind, redact(payload).slice(0, 8192), slot.registration.traceId,
      '', kind === 'console' ? 'info' : 'warn', 'web/' + id);
  }
  /** 宿主转发 onResourceLoad/onInterceptRequest 的只读摘要。 */
  ingestResource(id: string, sample: WebResourceSample): void {
    if (!this.active || this.disposed || !this.resourceSink) { return; }
    const slot = this.slots.get(id);
    if (!slot || !sample || typeof sample.url !== 'string' || !/^https?:\/\//.test(sample.url) ||
      sample.url.length > 4096 || !Number.isFinite(sample.status) || !Number.isFinite(sample.durationMs)) {
      return;
    }
    this.resourceSink(sample);
  }
  private pageOf(slot: WebSlot): string {
    try { return pageUrl(slot.registration.controller.getUrl()); } catch (_) { return ''; }
  }
  /** 每次读取/执行前重新核对活动状态与当前 URL；mount 时的授权不能覆盖后续导航。 */
  private requirePage(slot: WebSlot): string {
    const page = this.pageOf(slot), active = this.active && !this.disposed;
    if (!webPageAuthorized(active, slot.ready, slot.descriptor.status, page,
      slot.registration.authorizedPages, slot.descriptor.selectedPage)) {
      throw new Error(active && slot.ready && slot.descriptor.status === 'mounted' ?
        'WEB_PAGE_NOT_AUTHORIZED' : 'WEB_NOT_READY');
    }
    return page;
  }
  private async runFixed(slot: WebSlot, script: string): Promise<string> {
    const page = this.requirePage(slot), generation = slot.generation;
    try {
      const result = await slot.registration.controller.runJavaScript(script);
      if (generation !== slot.generation || this.pageOf(slot) !== page) { throw new Error('WEB_PAGE_CHANGED'); }
      return this.normalizeResult(result);
    } catch (error) { throw new Error(errorText(error as Error)); }
  }
  private normalizeResult(value: Object): string {
    const text: string = typeof value === 'string' ? value : String(value);
    if (text.length > 1 && text.startsWith('"') && text.endsWith('"')) {
      // runJavaScript 可能把字符串结果再做一层 JSON 编码；先解码，避免 DOM/存储 JSON 内层引号被转义。
      try {
        const parsed = JSON.parse(text) as Object;
        if (typeof parsed === 'string') { return parsed as string; }
      } catch (_) { /* 非法外层编码按普通文本处理。 */ }
      return text.slice(1, -1);
    }
    return text;
  }
  /** 宿主把 Web.onInterceptRequest 转到这里；只对授权页面 origin 生效，不修改系统网络。 */
  intercept(id: string, request: WebMockRequest): MockResponseSpec | undefined {
    if (!this.rules || !this.active || this.disposed || !this.mockEnabled()) { return undefined; }
    const slot = this.slots.get(id);
    if (!slot || !slot.descriptor.enabled) { return undefined; }
    const generation = slot.generation;
    let page = '';
    try { page = pageUrl(slot.registration.controller.getUrl()); } catch (_) { return undefined; }
    if (!page || !slot.registration.authorizedPages.includes(page)) { return undefined; }
    const pageOrigin = origin(page);
    if (!request.url.startsWith(pageOrigin + '/') && request.url !== pageOrigin) { return undefined; }
    const rule = this.rules.match({
      adapterId: 'web', interfaceId: id, url: request.url, method: request.method,
      headers: [], body: '', traceId: ''
    });
    // 宿主的 getUrl() 回调可能在返回前撤销页面授权或关闭 Mock。
    if (!rule || slot.generation !== generation || !this.active || this.disposed || !this.mockEnabled()) {
      return undefined;
    }
    this.rules.hit(rule);
    return { status: rule.response.status, headers: rule.response.headers, body: rule.response.body,
      delayMs: rule.response.delayMs, error: rule.response.error };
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
        '(function(){if(window.__quallensWeb)window.__quallensWeb.destroy();return "removed";})()');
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
      this.bootstrap = decoder.decodeToString(await this.context.resourceManager.getRawFileContent('quallens-web-bootstrap.js'));
    }
    // vConsole 只在开关打开时加载，关闭时保留轻量日志桥接。
    if (slot.consoleEnabled && !this.script) {
      this.script = decoder.decodeToString(await this.context.resourceManager.getRawFileContent('quallens-vconsole.js'));
    }
    if (generation !== slot.generation || pageUrl(controller.getUrl()) !== page) { return; }
    const token = 'quallens-' + util.generateRandomUUID(true);
    const scope = '(function(){if(window!==window.top||location.href.split(/[?#]/)[0]!==' + JSON.stringify(page) +
      ')return "scope-denied";';
    const vconsole = slot.consoleEnabled ? 'var prior=window.VConsole;var module=undefined,exports=undefined,define=undefined;' +
      this.script + ';window.__quallensVConsole=window.VConsole;window.VConsole=prior;' : '';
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
