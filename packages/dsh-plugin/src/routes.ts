/**
 * Read-only HTTP face for the panel's cold start.
 *
 * The panel's store only knows about tool cards the conversation has already
 * rendered. After a restart, or once those rows scroll out, the panel would open
 * empty even though `.quallens/dsh/results/` holds last night's reports. This
 * route serves those files back as the same bounded `CardMeta` projection the
 * tool cards use, so the panel, the model text and the persisted JSON never
 * disagree.
 *
 * Security shape: GET only, one prefix under `/api/quallens`, the same trust
 * fence DSH's own `/api` gateway applies (loopback host or a registered trusted
 * host, matching browser origin). Only the desktop preview and raster thumbnails
 * have limited cross-site exceptions. The results route reads
 * only `<workspace>/.quallens/dsh/results/<operation>.json`; the report route
 * serves a file under `<workspace>/.quallens/` and nothing else, because the
 * panel's HTML reports and PNG posters are rendered by the host instead of the
 * renderer.
 */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { cardMeta, type CardMeta } from './card.js';
import { findProjectRoot } from './project.js';
import { RESULT_OPERATIONS } from './operations.js';
import type { DshResult } from './normalize.js';

/** One prefix for every route this plugin adds. */
const PREFIX = '/api/quallens';
/** Operations whose results live under `.quallens/dsh/results/`. */
const OPERATIONS = RESULT_OPERATIONS;
/** A result file larger than this is reported as metadata only. */
const MAX_RESULT_BYTES = 2 * 1024 * 1024;
/** A report or poster larger than this is refused instead of streamed. */
const MAX_REPORT_BYTES = 32 * 1024 * 1024;
/** What the report route may serve, keyed by lower-case extension. */
const REPORT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};
const raster = new Set(['.png', '.jpg', '.jpeg', '.webp']);
// 只允许产品内置的文档/设计交互脚本；不从工作区内容动态生成信任哈希。
const previewScripts = [
  "'sha256-zbtAxFghZpFlupZ0Fplm1EMF5+FQJjAhiPWIC3aSZgc='",
  "'sha256-Xll6MgVsgXK7N0pFW3ZL6qRY9NxrAkTPFFF8giwvcgs='",
].join(' ');
function reportPolicy(extension: string): string {
  const html = extension === '.html' || extension === '.htm';
  return [
    "default-src 'none'", html ? 'sandbox allow-scripts' : 'sandbox',
    `script-src ${html ? previewScripts : "'none'"}`, "style-src 'unsafe-inline'", "img-src 'self' data: blob:",
    "connect-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ].join('; ');
}

/** One result the panel can restore. */
export interface ResultEntry {
  op: string;
  updatedAt: string;
  bytes: number;
  card: CardMeta;
}

/** What `GET /api/quallens/results` answers. */
export interface ResultsPayload {
  ok: true;
  root: string;
  results: ResultEntry[];
  /** Entries that existed but could not be projected, with the reason. */
  skipped: { op: string; reason: string }[];
}

const header = (headers: Record<string, unknown>, name: string): string | undefined => {
  const value = headers[name] ?? headers[name.toLowerCase()];
  return typeof value === 'string' ? value : Array.isArray(value) ? String(value[0]) : undefined;
};

/** Loopback hostname: localhost, [::1], or any 127.0.0.0/8 address. */
function isLoopback(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === '[::1]') return true;
  const parts = hostname.split('.');
  return parts.length === 4 && parts[0] === '127';
}

/** 限制报告的浏览上下文，通用 API 继续使用同源约束。 */
function isTrustedRequest(req: any, trustedHosts: readonly string[], reportExtension?: string): boolean {
  const host = header(req.headers ?? {}, 'host');
  if (!host) return false;
  let authority: URL;
  try { authority = new URL(`${req.socket?.encrypted ? 'https' : 'http'}://${host}`); } catch { return false; }
  if (!isLoopback(authority.hostname) && !trustedHosts.includes(authority.host)) return false;
  const site = header(req.headers ?? {}, 'sec-fetch-site');
  const mode = header(req.headers ?? {}, 'sec-fetch-mode');
  const dest = header(req.headers ?? {}, 'sec-fetch-dest') ?? '';
  const origin = header(req.headers ?? {}, 'origin');
  if (reportExtension !== undefined) {
    const image = raster.has(reportExtension);
    if (dest && dest !== 'document' && !(image && dest === 'image')) return false;
    if (origin === 'dsh-app://app' && (mode === 'navigate' || image && dest === 'image')) return true;
    // 无 Origin 的 img 请求只能跨站读取不执行脚本的位图，不能用于 HTML 或 SVG。
    if (site === 'cross-site' && image && dest === 'image' && mode === 'no-cors' && origin === undefined) return true;
  }
  if (site === 'cross-site') return false;
  if (origin === undefined) return true;
  try { return new URL(origin).origin === authority.origin; } catch { return false; }
}

/** Send one JSON body and end the response. */
function send(res: any, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  });
  res.end(text);
}

/** Resolve the workspace root the request names, refusing anything outside the registry. */
async function resolveRoot(ctx: any, requested: string | null, fallback: string | undefined): Promise<string | undefined> {
  const candidate = (requested ?? fallback ?? '').trim();
  if (!candidate) return undefined;
  const absolute = path.resolve(candidate);
  if (absolute === path.parse(absolute).root) return undefined;
  let roots: string[] = [];
  try {
    const registry = ctx.get?.('workspaceRegistry');
    roots = (registry?.list?.() ?? [])
      .map((entry: any) => (typeof entry?.path === 'string' ? path.resolve(entry.path) : undefined))
      .filter((value: string | undefined): value is string => typeof value === 'string');
  } catch { /* a host without a registry falls through to the marker check */ }
  if (roots.length) {
    const inside = roots.some(root => absolute === root || absolute.startsWith(`${root}${path.sep}`));
    if (!inside) return undefined;
  } else {
    // No registry: only accept a directory that actually looks like a HarmonyOS project.
    const marker = await fs.stat(path.join(absolute, 'build-profile.json5')).catch(() => undefined);
    if (!marker?.isFile()) return undefined;
  }
  const dir = await fs.stat(absolute).catch(() => undefined);
  return dir?.isDirectory() ? absolute : undefined;
}

type SafeFencedFile = { ok: true; body: Buffer; size: number; mtime: Date } |
  { ok: false; status: number; error: string };

/**
 * Read one regular file under `.quallens` without following links outside it.
 * The lexical fence is checked by the caller; this adds a real-path fence plus
 * an open-handle size/identity check so a swapped link cannot be served.
 */
async function readFencedFile(fence: string, target: string): Promise<SafeFencedFile> {
  const realFence = await fs.realpath(fence).catch(() => undefined);
  if (!realFence) return { ok: false, status: 404, error: 'missing' };
  const realRoot = await fs.realpath(path.dirname(fence)).catch(() => undefined);
  const fenceEntry = await fs.lstat(fence).catch(() => undefined);
  if (!realRoot || !fenceEntry || fenceEntry.isSymbolicLink())
    return { ok: false, status: 403, error: 'symbolic link' };
  const expectedFence = path.join(realRoot, path.basename(fence));
  if (realFence !== expectedFence && !realFence.startsWith(`${expectedFence}${path.sep}`))
    return { ok: false, status: 403, error: 'outside .quallens' };
  const entry = await fs.lstat(target).catch(() => undefined);
  if (!entry) return { ok: false, status: 404, error: 'missing' };
  if (entry.isSymbolicLink()) return { ok: false, status: 403, error: 'symbolic link' };
  if (!entry.isFile()) return { ok: false, status: 404, error: 'missing' };
  const actual = await fs.realpath(target).catch(() => undefined);
  if (!actual || (actual !== realFence && !actual.startsWith(`${realFence}${path.sep}`)))
    return { ok: false, status: 403, error: 'outside .quallens' };
  let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
  try {
    handle = await fs.open(actual, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ELOOP' || code === 'SYMLINK') return { ok: false, status: 403, error: 'symbolic link' };
    return { ok: false, status: 500, error: 'unreadable' };
  }
  try {
    const before = await handle.stat();
    if (!before.isFile()) return { ok: false, status: 404, error: 'missing' };
    if (before.size > MAX_REPORT_BYTES) return { ok: false, status: 413, error: 'too large' };
    const body = await handle.readFile();
    const after = await handle.stat();
    if (before.ino !== after.ino || before.dev !== after.dev || before.size !== after.size || body.length !== before.size)
      return { ok: false, status: 409, error: 'file changed while reading' };
    return { ok: true, body, size: before.size, mtime: before.mtime };
  } catch {
    return { ok: false, status: 500, error: 'unreadable' };
  } finally { await handle.close().catch(() => {}); }
}

/** Read one result file and project it into the panel's card payload. */
async function readEntry(root: string, op: string): Promise<ResultEntry | { op: string; reason: string }> {
  const fence = path.join(root, '.quallens');
  const file = path.join(fence, 'dsh', 'results', `${op}.json`);
  const safe = await readFencedFile(fence, file);
  if (!safe.ok) return { op, reason: safe.status === 404 ? 'missing' : `unreadable (${safe.error})` };
  if (safe.size > MAX_RESULT_BYTES) return { op, reason: `too large (${safe.size} bytes)` };
  try {
    const result = JSON.parse(safe.body.toString('utf8')) as DshResult;
    if (!result || typeof result !== 'object' || typeof (result as any).operation !== 'string') {
      return { op, reason: 'not a QualLens result' };
    }
    // 与实时卡片写入结果时使用同一个文件摘要。
    const resultId = createHash('sha256').update(safe.body).digest('hex');
    return { op, updatedAt: safe.mtime.toISOString(), bytes: safe.size, card: cardMeta(result, resultId) };
  } catch (error) {
    return { op, reason: `unreadable (${String((error as Error)?.message ?? error)})` };
  }
}

/**
 * Register the read-only result route for the plugin's lifetime.
 * @param ctx - host context; `webServer` is probed softly so a non-web deployment still loads.
 * @param lastRoot - the project root of the most recent tool call, used when a request names none.
 * @returns a disposer, or `undefined` when this host has no HTTP server.
 */
export function registerResultRoutes(ctx: any, lastRoot: () => string | undefined): (() => void) | undefined {
  const webServer = (() => { try { return ctx.get?.('webServer'); } catch { return undefined; } })();
  if (!webServer || typeof webServer.register !== 'function') return undefined;
  const trustedHosts = (): readonly string[] => {
    try { return ctx.get?.('webRuntime')?.trustedHosts ?? []; } catch { return []; }
  };
  // `getOrigin()` throws before the port is bound, so a request that arrives
  // earlier simply carries no origin.
  const origin = (): string | undefined => {
    try {
      const value = webServer.getOrigin?.();
      return typeof value === 'string' && value ? value.replace(/\/$/, '') : undefined;
    } catch { return undefined; }
  };
  const handler = async (req: any, res: any): Promise<void> => {
    let url: URL;
    try { url = new URL(req.url ?? '/', 'http://dsh.internal'); } catch { send(res, 400, { ok: false, error: 'bad request' }); return; }
    const route = url.pathname.replace(/^\/api\/quallens\/?/, '');
    const requested = route === 'report' ? (url.searchParams.get('path') ?? '').trim() : undefined;
    const extension = requested === undefined ? undefined : path.extname(requested).toLowerCase();
    if (!isTrustedRequest(req, trustedHosts(), extension)) { send(res, 403, { ok: false, error: 'forbidden' }); return; }
    if (req.method !== 'GET') { send(res, 405, { ok: false, error: 'method not allowed' }); return; }
    if (route === 'context') {
      // Cheap, CLI-free answer to "should this plugin show up here at all?".
      // A non-HarmonyOS folder must not advertise the panel or its prompt.
      const root = await resolveRoot(ctx, url.searchParams.get('root'), lastRoot());
      if (!root) { send(res, 200, { ok: true, root: null, harmony: false }); return; }
      const project = await findProjectRoot(root, async candidate => {
        const info = await fs.stat(candidate).catch(() => undefined);
        return info?.isFile() === true;
      }, 1);
      send(res, 200, { ok: true, root, harmony: Boolean(project), ...(origin() ? { origin: origin() } : {}) });
      return;
    }
    if (route === 'report') {
      // One file under the workspace's own `.quallens/`: the HTML reports and PNG
      // posters a Browser tab or an <img> thumbnail needs, and nothing else.
      const root = await resolveRoot(ctx, url.searchParams.get('root'), lastRoot());
      if (!root) { send(res, 400, { ok: false, error: 'unknown workspace' }); return; }
      if (!requested) { send(res, 400, { ok: false, error: 'missing path' }); return; }
      const absolute = path.resolve(root, requested);
      const fence = path.join(root, '.quallens');
      if (absolute !== fence && !absolute.startsWith(`${fence}${path.sep}`)) {
        send(res, 403, { ok: false, error: 'outside .quallens' });
        return;
      }
      if (!extension || !Object.hasOwn(REPORT_TYPES, extension)) {
        send(res, 415, { ok: false, error: 'unsupported preview type' });
        return;
      }
      const safe = await readFencedFile(fence, absolute);
      if (!safe.ok) { send(res, safe.status, { ok: false, error: safe.error }); return; }
      res.writeHead(200, {
        'content-type': REPORT_TYPES[extension],
        'content-length': safe.body.length,
        'cache-control': 'no-store',
        'content-security-policy': reportPolicy(extension),
        'cross-origin-resource-policy': raster.has(extension) ? 'cross-origin' : 'same-origin',
        'referrer-policy': 'no-referrer',
        // A report may reference sibling posters by relative path; those are
        // same-directory reads, so no cross-origin allowance is needed.
        'x-content-type-options': 'nosniff',
      });
      res.end(safe.body);
      return;
    }
    if (route !== 'results') { send(res, 404, { ok: false, error: 'no such route' }); return; }
    const root = await resolveRoot(ctx, url.searchParams.get('root'), lastRoot());
    if (!root) { send(res, 400, { ok: false, error: 'unknown workspace' }); return; }
    const entries = await Promise.all(OPERATIONS.map(op => readEntry(root, op)));
    const results = entries.filter((entry): entry is ResultEntry => 'card' in entry)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    const skipped = entries.filter((entry): entry is { op: string; reason: string } => !('card' in entry) && entry.reason !== 'missing');
    const payload: ResultsPayload = { ok: true, root, results, skipped };
    send(res, 200, payload);
  };
  try {
    const disposer = webServer.register({ kind: 'prefix', path: PREFIX, handler });
    if (typeof disposer === 'function') return disposer as () => void;
    if (disposer && typeof (disposer as any).then === 'function') {
      let released = false;
      void (disposer as Promise<unknown>).catch(() => {});
      return () => { released = true; };
    }
    return () => {};
  } catch {
    return undefined;
  }
}
