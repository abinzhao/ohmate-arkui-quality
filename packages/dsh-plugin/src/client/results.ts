/**
 * Cold-start hydration for the panel.
 *
 * The store only knows about tool cards the transcript has already rendered, so
 * a restart — or a long conversation whose rows scrolled away — would leave the
 * panel empty while `.quallens/dsh/results/` still holds the last reports. The
 * host serves those files back as the same bounded card payload, so hydrating
 * is just "record what the host already projected".
 */
import { reconcileRestored, recordResult, type CardMeta, type SessionCards } from './store.js';

let requestNumber = 0;
const requests = new Map<string, { latest: number; pending: number }>();

/** One restored result as the host sends it. */
interface ResultEntry {
  op: string;
  updatedAt: string;
  bytes: number;
  card: CardMeta;
}

function validatedEntries(entries: ResultEntry[], root?: string): ResultEntry[] {
  return entries.filter(entry => entry?.card && typeof entry.op === 'string' && entry.op === entry.card.op &&
    typeof entry.updatedAt === 'string' && Number.isFinite(Date.parse(entry.updatedAt)) &&
    (!root || !entry.card.project || entry.card.project.root === root));
}

function restoreCards(sessionId: string, entries: readonly ResultEntry[], root?: string): number {
  let recorded = 0;
  for (const { card, updatedAt } of entries) {
    if (recordResult(sessionId, card, { root, updatedAt: Date.parse(updatedAt) })) recorded += 1;
  }
  return recorded;
}

/** Whether the workspace is a HarmonyOS project, where it is, and the host origin. */
export interface ProjectContext {
  root?: string;
  harmony: boolean;
  unavailable?: true;
  /** Origin the host's report route answers on; absent on a host without one. */
  origin?: string;
}

/** The project root a card already reported, used when the panel has no root yet. */
export function cardRootOf(cards?: SessionCards): string | undefined {
  for (const op of cards?.order ?? []) {
    const root = cards?.byOp.get(op)?.project?.root;
    if (typeof root === 'string' && root) return root;
  }
  return undefined;
}

/**
 * Ask the host whether this workspace is a HarmonyOS project.
 *
 * The panel and the tab-type gate share this: a plain Node repo must not be
 * offered a HarmonyOS quality surface. A transport failure is not evidence
 * that an existing workspace has changed.
 * @param root - workspace root, or `undefined` to let the host use its last one.
 * @returns the context, with transport failures distinguished from a non-HarmonyOS workspace.
 */
export async function fetchProjectContext(root: string | undefined): Promise<ProjectContext> {
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  try {
    const response = await fetch(`/api/quallens/context${query}`, { headers: { accept: 'application/json' } });
    if (!response.ok) return { harmony: false, unavailable: true };
    const body = await response.json() as { ok?: boolean; root?: string | null; harmony?: boolean; origin?: string };
    if (body?.ok !== true || typeof body.harmony !== 'boolean') return { harmony: false, unavailable: true };
    return {
      ...(typeof body?.root === 'string' ? { root: body.root } : {}),
      ...(typeof body?.origin === 'string' ? { origin: body.origin } : {}),
      harmony: body?.ok === true && body?.harmony === true,
    };
  } catch { return { harmony: false, unavailable: true }; }
}

/**
 * Fetch the host's last results and record them for this session.
 * @param sessionId - session whose store receives the cards.
 * @param root - workspace root, or `undefined` to let the host use its last one.
 * @returns how many results were recorded.
 */
export async function hydrateResults(sessionId: string | undefined, root: string | undefined, signal?: AbortSignal): Promise<number> {
  if (!sessionId) return 0;
  const key = root ?? '';
  const generation = ++requestNumber;
  const request = requests.get(key) ?? { latest: generation, pending: 0 };
  request.latest = generation; request.pending++; requests.set(key, request);
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  let payload: { ok?: boolean; root?: string; results?: ResultEntry[] };
  try {
    const response = await fetch(`/api/quallens/results${query}`, { headers: { accept: 'application/json' }, signal });
    if (!response.ok) return 0;
    payload = await response.json() as typeof payload;
  } catch { return 0; }
  finally { if (--request.pending === 0) requests.delete(key); }
  if (request.latest !== generation || signal?.aborted || !payload?.ok || !Array.isArray(payload.results)) return 0;
  if (root && payload.root && payload.root !== root) return 0;
  const workspace = root ?? (typeof payload.root === 'string' ? payload.root : undefined);
  const entries = validatedEntries(payload.results, workspace);
  if (entries.length !== payload.results.length) return 0;
  reconcileRestored(sessionId, workspace, new Set(entries.map(entry => entry.op)));
  const recorded = restoreCards(sessionId, entries, workspace);
  try {
    if (workspace) {
      const cached = new Map(readCache(workspace).map(entry => [entry.op, entry]));
      // 晚到的响应不能使下次挂载读到更旧的同一操作。
      const latest = entries.map(entry => {
        const prior = cached.get(entry.op);
        return prior && Date.parse(prior.updatedAt) >= Date.parse(entry.updatedAt) ? prior : entry;
      });
      globalThis.localStorage?.setItem(cacheName(workspace), JSON.stringify({ entries: latest }));
    }
  } catch { /* no storage: the next mount simply fetches again */ }
  return recorded;
}

/** One cache slot per workspace root. */
const cacheName = (root: string): string => `quallens.results.${root}`;

function readCache(root: string): ResultEntry[] {
  try {
    const raw = globalThis.localStorage?.getItem(cacheName(root));
    const parsed = raw ? JSON.parse(raw) as { entries?: ResultEntry[] } : undefined;
    return Array.isArray(parsed?.entries) ? validatedEntries(parsed.entries, root) : [];
  } catch { return []; }
}

/**
 * Record the cached projection for this workspace, when one exists.
 *
 * It is the same bounded payload the host would send, so recording it early
 * cannot disagree with the transcript; the fetch below only replaces it when a
 * file actually changed.
 * @param sessionId - session whose store receives the cards.
 * @param root - workspace root the cache is keyed by.
 * @returns how many results were recorded from the cache.
 */
export function hydrateFromCache(sessionId: string | undefined, root: string | undefined): number {
  if (!sessionId || !root) return 0;
  return restoreCards(sessionId, readCache(root), root);
}
