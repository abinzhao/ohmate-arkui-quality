/**
 * The React face of the result store.
 *
 * Kept beside the store rather than inside it so the store itself stays a plain
 * module: the validation harness bundles product sources for Node, where no
 * React copy exists, and hydration must be testable there.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { EMPTY, readCards, subscribeScope, type SessionCards } from './store.js';

/**
 * Subscribe one component to a session's recorded results.
 * @param sessionId - session to follow.
 * @returns the latest snapshot, re-rendering on every record.
 */
export function useSessionCards(sessionId: string | undefined, root: string | undefined): SessionCards {
  const watch = useCallback((listener: () => void) => subscribeScope(sessionId, root, listener), [sessionId, root]);
  return useSyncExternalStore(watch, () => readCards(sessionId, root), () => EMPTY);
}
