/**
 * The client half's own module scope: the plugin context, a language-aware
 * translate hook, and the session identity a slot component belongs to.
 *
 * Tool views and the sidebar panel register into different DSH seats, so the
 * plugin context is parked here once in `apply` instead of being threaded
 * through every component.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { activeLocale, bindTranslate, type Translate } from './locale.js';

let pluginContext: any;

/** Park the plugin context for the components this bundle registers. */
export function setPluginContext(ctx: any): void { pluginContext = ctx; }

/** Read the parked plugin context (never `undefined` after `apply`). */
export function getPluginContext(): any { return pluginContext; }

/**
 * Re-render on every DSH language or dictionary change.
 * @returns a monotonic revision; only the change itself matters.
 */
export function useLocaleRevision(): number {
  const subscribe = useCallback((listener: () => void) => {
    try { return pluginContext?.locale?.subscribe?.(listener) ?? (() => {}); } catch { return () => {}; }
  }, []);
  const read = useCallback(() => {
    try { return Number(pluginContext?.locale?.getSnapshot?.()?.revision ?? 0); } catch { return 0; }
  }, []);
  return useSyncExternalStore(subscribe, read, () => 0);
}

/**
 * Translate in the language DSH is showing right now.
 * @returns a stable function that reads the active locale at call time.
 */
export function useTranslate(): Translate {
  useLocaleRevision();
  return bindTranslate(pluginContext);
}

/**
 * The instruction language for prompts, matching the panel copy.
 * @returns `zh` or `en`.
 */
export function useLang(): 'zh' | 'en' {
  useLocaleRevision();
  return activeLocale(pluginContext);
}

/**
 * The session a slot component belongs to.
 *
 * Session-scoped seats receive it as a standard prop; the panel additionally
 * falls back to the current UI session so a freshly opened tab still dispatches
 * into the conversation the user is looking at.
 * @param props - the slot component's props.
 * @param ctx - client plugin context.
 * @returns the session id, or `undefined` when nothing identifies one.
 */
export function resolveSessionId(props: any, ctx: any): string | undefined {
  const direct = props?.sessionId ?? props?.standard?.sessionId ?? props?.session?.id;
  if (typeof direct === 'string' && direct) return direct;
  try {
    const key = ctx?.uiSession?.adapter?.current?.getSnapshot?.()?.key;
    if (typeof key === 'string' && key) return key;
  } catch { /* no UI session adapter in this host */ }
  return undefined;
}
