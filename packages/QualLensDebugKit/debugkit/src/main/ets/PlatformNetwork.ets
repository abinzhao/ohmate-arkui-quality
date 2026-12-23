import lazy { http } from '@kit.NetworkKit';
import { BusinessError, deviceInfo } from '@kit.BasicServicesKit';
import { HeaderEntry, NetworkAdapter, NetworkRequest, NetworkResponse, byteLength } from './RuntimeTypes';

/** One disposable native HTTP object per request, no cookies/cache or implicit cross-origin redirects. */
export class HttpNetworkAdapter implements NetworkAdapter {
  id: string;
  allowedOrigins: string[];
  private requests: Map<string, http.HttpRequest> = new Map();
  constructor(id: string, allowedOrigins: string[]) { this.id = id; this.allowedOrigins = allowedOrigins.slice(); }
  async send(request: NetworkRequest, requestId: string): Promise<NetworkResponse> {
    if (this.requests.size >= 16 || this.requests.has(requestId)) { throw new Error('HTTP_BUSY'); }
    const origin = /^https?:\/\/[^/?#]+/.exec(request.url)?.[0] ?? '';
    if (!this.allowedOrigins.includes(origin) || origin.includes('@')) { throw new Error('HTTP_ORIGIN'); }
    if (byteLength(request.body) > 65536) { throw new Error('HTTP_BODY_LIMIT'); }
    // 旧版 Network Kit 无法禁止自动重定向，连首个请求也不能发出。
    if (!(deviceInfo.sdkApiVersion >= 23)) { throw new Error('HTTP_REDIRECT_CONTROL_UNAVAILABLE: requires API23+'); }
    const headers: Record<string, string> = {};
    request.headers.forEach((entry: HeaderEntry) => { headers[entry.key] = entry.value; });
    const client = http.createHttp(); this.requests.set(requestId, client);
    try {
      const result = await client.request(request.url, {
        method: request.method as http.RequestMethod, header: headers,
        extraData: request.body || undefined, expectDataType: http.HttpDataType.STRING,
        usingCache: false, connectTimeout: 10000, readTimeout: 15000, maxLimit: 1048576, maxRedirects: 0
      });
      const received = result.header as Record<string, string | string[]>;
      return { status: result.responseCode,
        headers: Object.keys(received).slice(0, 128).map((key: string): HeaderEntry => {
          return { key: key, value: String(received[key]) };
        }), body: typeof result.result === 'string' ? result.result : JSON.stringify(result.result) };
    } catch (error) {
      const failure = error as BusinessError;
      // Only transport failures are eligible for a host-configured Mock fallback.
      if ([2300006, 2300007].includes(failure.code)) { throw new Error('NETWORK_OFFLINE'); }
      if (failure.code === 2300028) { throw new Error('NETWORK_TIMEOUT'); }
      throw new Error('HTTP_' + failure.code + ': ' + failure.message);
    } finally {
      if (this.requests.get(requestId) === client) { this.requests.delete(requestId); client.destroy(); }
    }
  }
  cancel(requestId?: string): void {
    if (requestId) {
      const client = this.requests.get(requestId); this.requests.delete(requestId); client?.destroy();
    } else { this.requests.forEach((client: http.HttpRequest) => client.destroy()); this.requests.clear(); }
  }
}
