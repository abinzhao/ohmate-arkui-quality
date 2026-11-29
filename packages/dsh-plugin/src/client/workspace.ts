/**
 * Where the current Session's workspace is, as the renderer can see it.
 *
 * The panel needs a directory to ask the host about, and the slot props carry
 * none: a page tab receives `{ sidebar, panel, tab }` and the Session id, never
 * a path. The Workspace Controller's client snapshot holds the registered
 * Workspaces with their canonical paths and member Sessions, which is exactly
 * the root the host's own registry would accept; a Session outside every
 * Workspace falls back to the cwd its summary reports.
 */

/** The workspace root owning a Session, or that Session's own cwd. */
export function workspaceRootOf(ctx: any, sessionId: string | undefined): string | undefined {
  if (!sessionId) return undefined;
  // `ctx.workspaces` is a service this bundle does not inject, so it is read
  // through `ctx.get`: a plugin that is not mounted never sees it as a property.
  try {
    const workspaces = ctx?.get?.('workspaces') ?? ctx?.workspaces;
    const items = workspaces?.list?.getSnapshot?.()?.items ?? [];
    const owner = items.find((item: any) =>
      typeof item?.path === 'string' && Array.isArray(item?.sessionIds) && item.sessionIds.includes(sessionId));
    if (owner) return owner.path;
  } catch { /* a host without the Workspace Controller falls through */ }
  try {
    const sessions = ctx?.get?.('sessions') ?? ctx?.sessions;
    const summary = sessions?.list?.getSnapshot?.()?.byId?.[sessionId];
    if (typeof summary?.cwd === 'string' && summary.cwd) return summary.cwd;
  } catch { /* no Session list either: the caller asks without a root */ }
  return undefined;
}

export function watchWorkspace(ctx: any, listener: () => void): () => void {
  const offs: (() => void)[] = [];
  for (const get of [() => (ctx?.get?.('workspaces') ?? ctx?.workspaces)?.list,
    () => (ctx?.get?.('sessions') ?? ctx?.sessions)?.list, () => ctx?.uiSession?.adapter?.current]) {
    try {
      const off = get()?.subscribe?.(listener);
      if (typeof off === 'function') offs.push(off);
    } catch { /* older host without this store */ }
  }
  return () => { for (const off of offs) { try { off(); } catch { /* already released */ } } };
}
