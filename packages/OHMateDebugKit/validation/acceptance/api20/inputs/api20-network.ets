import { http } from '@kit.NetworkKit';

export async function fetchApi20(url: string): Promise<string> {
  const request = http.createHttp();
  try {
    const response = await request.request(url, { method: http.RequestMethod.GET });
    return String(response.result);
  } finally {
    request.destroy();
  }
}
