import { BusinessError, deviceInfo } from '@kit.BasicServicesKit';
import { util } from '@kit.ArkTS';
import lazy { rcp } from '@kit.RemoteCommunicationKit';
import { Adapter, EntryHeader, KitModule, Request, Response } from './HostContract';

class DemoRcpAdapter implements Adapter {
  readonly id: string = 'demo.http';
  readonly allowedOrigins: string[];
  private sessions: Map<string, rcp.Session> = new Map();

  constructor(origins: string[]) { this.allowedOrigins = origins.slice(); }

  async send(request: Request, requestId: string): Promise<Response> {
    const origin = new RegExp('^http://127\\.0\\.0\\.1:[0-9]{1,5}(?=/|\\?|$)').exec(request.url)?.[0];
    if (!origin || !this.allowedOrigins.includes(origin) || /[\\\s#]/.test(request.url) ||
      request.headers.some((h: EntryHeader) => h.key.toLowerCase() === 'host')) {
      throw new Error('HTTP_ORIGIN');
    }
    if (request.method !== 'GET' || request.body !== '') { throw new Error('DEMO_RCP_GET_ONLY'); }
    if (this.sessions.has(requestId) || this.sessions.size >= 16) { throw new Error('HTTP_BUSY'); }
    const headers: Record<string, string> = {};
    request.headers.forEach((h: EntryHeader) => { headers[h.key] = h.value; });
    const req = new rcp.Request(request.url, 'GET', headers);
    // 文档依据：Remote Communication Kit（远场通信服务）.md L2947-L3009；SDK 自 API 11 明确支持关闭自动重定向。
    req.configuration = { transfer: { autoRedirect: false, timeout: { connectMs: 10000, transferMs: 15000 } },
      proxy: 'no-proxy' };
    req.cacheControl = { noCache: true, noStore: true };
    const decoder = util.TextDecoder.create('utf-8');
    let size = 0, body = '';
    const session = rcp.createSession();
    this.sessions.set(requestId, session);
    try {
      // 使用流式目标限制实际接收字节，不依赖服务端声明的正文长度。
      req.destination = (chunk: ArrayBuffer): void => {
        if (this.sessions.get(requestId) !== session) { return; }
        size += chunk.byteLength;
        if (size > 1048576) { this.cancel(requestId); return; }
        body += decoder.decodeToString(new Uint8Array(chunk), { stream: true });
      };
      const reply = await session.fetch(req);
      if (size > 1048576) { throw new Error('HTTP_RESPONSE_LIMIT'); }
      if (this.sessions.get(requestId) !== session) { throw new Error('NETWORK_CANCELLED'); }
      const values = reply.headers as Record<string, string | string[]>;
      return { status: reply.statusCode, headers: Object.keys(values).slice(0, 128).map((key: string): EntryHeader => {
        return { key: key, value: String(values[key]) };
      }), body: body + decoder.decodeToString(new Uint8Array(0)) };
    } catch (error) {
      if (size > 1048576) { throw new Error('HTTP_RESPONSE_LIMIT'); }
      if (this.sessions.get(requestId) !== session) { throw new Error('NETWORK_CANCELLED'); }
      const code = (error as BusinessError).code;
      if (code === 1007900006 || code === 1007900007) { throw new Error('NETWORK_OFFLINE'); }
      if (code === 1007900028) { throw new Error('NETWORK_TIMEOUT'); }
      throw new Error(Number.isInteger(code) ? 'HTTP_RCP_' + code : 'HTTP_RCP_FAILURE');
    } finally {
      if (this.sessions.get(requestId) === session) { this.sessions.delete(requestId); session.close(); }
    }
  }

  cancel(id?: string): void {
    if (id === undefined) { this.sessions.forEach((_session: rcp.Session, key: string) => this.cancel(key)); return; }
    const session = this.sessions.get(id);
    if (session) {
      this.sessions.delete(id);
      try { session.cancel(); } finally { session.close(); }
    }
  }
}

export function createDemoHttpAdapter(kit: KitModule, origins: string[]): Adapter {
  if (deviceInfo.sdkApiVersion >= 20 && deviceInfo.sdkApiVersion < 23 &&
    canIUse('SystemCapability.Collaboration.RemoteCommunication')) {
    return new DemoRcpAdapter(origins);
  }
  return kit.createHttpNetworkAdapter('demo.http', origins);
}
