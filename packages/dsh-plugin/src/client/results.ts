/**
 * Cold-start hydration for the panel.
 *
 * The store only knows about tool cards the transcript has already rendered, so
 * a restart — or a long conversation whose rows scrolled away — would leave the
 * panel empty while `.quallens/dsh/results/` still holds the last reports. The
 * host serves those files back as the same bounded card payload, so hydrating
 * is just "record what the host already projected".
 */
import { recordResult, type CardMeta, type SessionCards } from './store.js';

/** One restored result as the host sends it. */
interface ResultEntry {
  op: string;
  updatedAt: string;
  bytes: number;
  card: CardMeta;
}

function restoreCards(sessionId: string, entries: readonly ResultEntry[]): number {
  let recorded = 0;
  // The host sends newest first, while the store prepends each restored card.
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const card = entries[index]?.card;
    if (!card) continue;
    recordResult(sessionId, card);
    recorded += 1;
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
  const query = root ? `?root=${encodeURIComponent(root)}` : '';
  let payload: { ok?: boolean; results?: ResultEntry[] };
  try {
    const response = await fetch(`/api/quallens/results${query}`, { headers: { accept: 'application/json' }, signal });
    if (!response.ok) return 0;
    payload = await response.json() as { ok?: boolean; results?: ResultEntry[] };
  } catch { return 0; }
  if (signal?.aborted || !payload?.ok || !Array.isArray(payload.results)) return 0;
  const recorded = restoreCards(sessionId, payload.results);
  // Cache the projection so a remount in this session renders instantly instead
  // of asking the host to re-read eleven files.
  try {
    const key = cacheKey(payload.results);
    if (root) (globalThis as any)?.localStorage?.setItem(cacheName(root), JSON.stringify({ key, entries: payload.results }));
  } catch { /* no storage: the next mount simply fetches again */ }
  return recorded;
}

/** One cache slot per workspace root. */
const cacheName = (root: string): string => `quallens.results.${root}`;

/** Identity of one projection: the operation and the moment it was written. */
function cacheKey(entries: { op: string; updatedAt: string }[]): string {
  return entries.map(entry => `${entry.op}@${entry.updatedAt}`).sort().join('|');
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
  try {
    const raw = (globalThis as any)?.localStorage?.getItem(cacheName(root));
    const parsed = raw ? JSON.parse(raw) as { entries?: ResultEntry[] } : undefined;
    const entries = Array.isArray(parsed?.entries) ? parsed!.entries! : [];
    return restoreCards(sessionId, entries);
  } catch { return 0; }
}
