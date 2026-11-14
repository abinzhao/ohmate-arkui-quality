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

/** Whether an artifact should open in a Browser tab rather than the file preview. */
export function prefersBrowserPreview(path: string): boolean {
  return BROWSER_PREVIEW.test(path);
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
  const query = `root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`;
  return `${origin.replace(/\/$/, '')}/api/quallens/report?${query}`;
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
