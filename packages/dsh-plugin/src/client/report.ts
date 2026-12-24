/**
 * Report preview grading.
 *
 * A QualLens report is an HTML page with its own CSS and its posters are PNGs;
 * the file preview renders neither faithfully. The host already serves the
 * workspace's `.quallens/` files over its loopback origin, so an HTML or image
 * artifact opens in a Browser tab there, and everything else — Markdown, JSON,
 * logs, directories — keeps the file preview it always had.
 */

/** Extensions the Browser tab renders better than the file preview. */
const BROWSER_PREVIEW = /\.(html?|svg|png|jpe?g|webp)$/i;
const MAX_REPORT_BYTES = 32 * 1024 * 1024;
export type ReportMedia = 'html' | 'image';
type ReportTarget = { kind: 'browser' | 'file' } | { kind: 'desktop'; media: ReportMedia };

/** Whether an artifact should open in a Browser tab rather than the file preview. */
export function prefersBrowserPreview(path: string): boolean {
  return BROWSER_PREVIEW.test(path);
}

/** Desktop 的通用浏览器会主动拒绝宿主自己的服务端口。 */
export function reportPreviewTarget(path: string, location: Pick<Location, 'protocol' | 'hostname'> | undefined,
  preference?: 'browser' | 'file'): ReportTarget {
  if (!prefersBrowserPreview(path)) return { kind: 'file' };
  if (location?.protocol === 'dsh-app:' && location.hostname === 'app')
    return { kind: 'desktop', media: /\.html?$/i.test(path) ? 'html' : 'image' };
  return { kind: preference === 'file' ? 'file' : 'browser' };
}

function reportPath(root: string, path: string): string {
  return `/api/quallens/report?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`;
}

/**
 * The host URL for one artifact under the workspace's `.quallens/`.
 * @param origin - host origin reported by `/api/quallens/context`.
 * @param root - workspace root the artifact belongs to.
 * @param path - project-relative artifact path.
 * @returns the URL, or `undefined` when the host origin is unknown.
 */
export function reportUrl(origin: string | undefined, root: string | undefined, path: string): string | undefined {
  if (!origin || !root || !path) return undefined;
  return origin.replace(/\/$/, '') + reportPath(root, path);
}

/** 由 dsh-app 的原有认证转发读取，文件和工作区范围仍由宿主路由核验。 */
export async function readDesktopReport(root: string, path: string, media: ReportMedia, signal: AbortSignal): Promise<Blob> {
  const response = await fetch(reportPath(root, path), { credentials: 'same-origin', redirect: 'error', signal });
  const type = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  const allowed = media === 'html' ? type === 'text/html' : /^image\/(svg\+xml|png|jpeg|webp)$/.test(type ?? '');
  if (!response.ok || !allowed || !response.headers.has('content-security-policy')) {
    void response.body?.cancel().catch(() => {});
    throw new Error('REPORT_UNAVAILABLE');
  }
  const blob = await response.blob();
  signal.throwIfAborted();
  if (!blob.size || blob.size > MAX_REPORT_BYTES) throw new Error('REPORT_SIZE');
  return blob;
}

/** Storage key: which preview the reader chose last. */
const PREFERENCE_KEY = 'quallens.preview';

/** The preview the reader picked last, when this host can remember it. */
export function preferredPreview(): 'browser' | 'file' | undefined {
  try {
    const value = (globalThis as any)?.localStorage?.getItem(PREFERENCE_KEY);
    return value === 'browser' || value === 'file' ? value : undefined;
  } catch { return undefined; }
}

/** Remember one explicit choice so the next report opens the same way. */
export function rememberPreview(mode: 'browser' | 'file'): void {
  try { (globalThis as any)?.localStorage?.setItem(PREFERENCE_KEY, mode); } catch { /* no storage */ }
}
