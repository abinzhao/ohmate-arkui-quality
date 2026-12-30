/**
 * DSH client half: one card per QualLens tool call, plus the right-sidebar panel.
 *
 * Both surfaces are read-only projections of results the model produced. The
 * panel's buttons only compose an instruction and hand it to the session's
 * model, so this plugin never runs QualLens itself, never configures a model and
 * never bypasses a tool's approval.
 */
import { QualLensCard } from './card.js';
import { QualLensPanel } from './panel/index.js';
import { registerQuallensCommand } from './command.js';
import { QualLensHint } from './hint.js';
import { activeLocale, bindTranslate, en, zh, type Translate } from './locale.js';
import { setPluginContext } from './runtime.js';
import { ensureStyles } from './styles.js';
import { fetchProjectContext } from './results.js';
import { forgetSession } from './store.js';
import { workspaceRootOf } from './workspace.js';
import { openQualLensPanel, QUAL_LENS_TAB_KIND } from './sidebar.js';

const TOOL_NAMES = [
  'quallens_status', 'quallens_scan', 'quallens_query', 'quallens_diagnose', 'quallens_govern', 'quallens_deep',
  'quallens_design_review', 'quallens_ui_design', 'quallens_appgallery', 'quallens_assets', 'quallens_device',
  'quallens_heavy', 'quallens_check', 'quallens_preflight', 'quallens_design_evidence', 'quallens_skill_preflight',
  'quallens_fault_preflight', 'quallens_task',
] as const;

/** The tab type's identity; also the key its body registers under. */
const TAB_ID = '@quallens/dsh-plugin/panel';
/**
 * Quiet period after a Session or Workspace change before the host is asked
 * again. A switch emits several list updates; one probe per settle is enough.
 */
const SETTLE_MS = 150;

export const inject = ['slots', 'locale', 'sessions', 'sidebarRightTabs', 'uiSession'];

/**
 * The Workspace registry's snapshot source, read without injecting it.
 * @param ctx - client plugin context.
 * @returns the list source, or `undefined` on a host without that service.
 */
function workspaceListOf(ctx: any): any {
  try { return (ctx.get?.('workspaces') ?? ctx.workspaces)?.list; } catch { return undefined; }
}

/** The Session the main view shows, which is the one whose workspace decides the tab. */
function currentSessionId(ctx: any): string | undefined {
  try {
    const key = ctx.uiSession?.adapter?.current?.getSnapshot?.()?.key;
    return typeof key === 'string' && key ? key : undefined;
  } catch { return undefined; }
}

/**
 * Declare the tab type and its body, and return the disposer that removes both.
 * @param ctx - client plugin context.
 * @param t - translate in the language DSH is showing.
 * @returns the disposer, or `undefined` when the host already holds this type.
 */
function registerTab(ctx: any, t: Translate): (() => void) | undefined {
  // The body goes first: a restored layout reopens its tab as soon as the kind
  // exists, and a tab that resolves its body before the seat holds one renders
  // "no viewer" for the rest of its life.
  let disposeBody: (() => void) | undefined;
  try {
    disposeBody = ctx.slots.inject('sidebar.right.pane.tab', () =>
      ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID }, QualLensPanel));
  } catch { disposeBody = undefined; }

  // Then the type. A page type recognizes no address and is opened by kind; the
  // guide entry is how a user finds it.
  let disposeType: (() => void) | undefined;
  try {
    disposeType = ctx.sidebarRightTabs.register({
      id: TAB_ID,
      kind: QUAL_LENS_TAB_KIND,
      priority: 'extension',
      keepMounted: true,
      title: () => t('app.title'),
      guide: [{
        id: 'quallens',
        order: 60,
        title: () => t('app.title'),
        description: () => t('app.guide'),
      }],
    });
  } catch { disposeType = undefined; }
  if (!disposeType) {
    try { disposeBody?.(); } catch { /* already disposed */ }
    return undefined;
  }

  return () => {
    try { disposeType?.(); } catch { /* already disposed */ }
    try { disposeBody?.(); } catch { /* already disposed */ }
  };
}

export function apply(ctx: any): void {
  setPluginContext(ctx);
  ensureStyles();

  // One namespace, both baseline languages: DSH requires `zh` and `en` and
  // re-renders every reader when the user switches language.
  try {
    ctx.effect(() => ctx.locale.register('quallens', { zh, en }), 'quallens: dictionaries');
  } catch { /* a hot reload may find the namespace already registered */ }

  ctx.slots.inject('tool.call.toolview', () => {
    const disposers = TOOL_NAMES.map(name =>
      ctx.slots.register({ name: 'tool.call.toolview', key: name }, QualLensCard));
    return () => { for (const dispose of disposers) { try { dispose(); } catch { /* already disposed */ } } };
  });

  // The tab type exists only where it can work. Its guide entry and its body are
  // one registration, so a plain Node folder — or `~` — never offers a HarmonyOS
  // quality surface, and switching back to a project brings it back. Whether a
  // folder is a project is a host fact, so the gate asks the host's read-only
  // context route about the current Session's workspace root.
  const t = bindTranslate(ctx);

  // Two surfaces make a fresh install discoverable: the slash command, and the
  // one-line hint above the composer that a workspace can dismiss for good.
  try {
    ctx.effect(() => registerQuallensCommand(ctx, t, () => activeLocale(ctx), () => openQualLensPanel(ctx)) ?? (() => {}),
      'quallens: slash command');
  } catch { /* a host without the command surface keeps the panel and cards */ }
  // A list seat keys its entries by `id`, unlike the keyed seats above.
  ctx.slots.inject('conversation.input.dock', () =>
    ctx.slots.register({ name: 'conversation.input.dock', id: 'quallens-hint' }, QualLensHint));

  let disposeTab: (() => void) | undefined;
  let generation = 0;
  let timer: any;
  let active = true;

  const releaseTab = (): void => {
    const dispose = disposeTab;
    disposeTab = undefined;
    try { dispose?.(); } catch { /* already disposed */ }
  };

  let knownSessions = new Set<string>();
  const sync = async (): Promise<void> => {
    const byId = ctx.sessions?.list?.getSnapshot?.()?.byId;
    if (byId && typeof byId === 'object') {
      const next = new Set(Object.keys(byId));
      for (const session of knownSessions) if (!next.has(session)) forgetSession(session);
      knownSessions = next;
    }
    const token = ++generation;
    const sessionId = currentSessionId(ctx);
    const root = workspaceRootOf(ctx, sessionId);
    const context = await fetchProjectContext(root);
    if (!active || token !== generation) return;
    if (context.harmony) { if (!disposeTab) disposeTab = registerTab(ctx, t); }
    else if (!context.unavailable) releaseTab();
  };

  const schedule = (): void => {
    if (!active) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; void sync(); }, SETTLE_MS);
  };

  ctx.effect(() => {
    const offs: (() => void)[] = [];
    const watch = (source: any): void => {
      try {
        if (source && typeof source.subscribe === 'function') {
          const off = source.subscribe(schedule);
          if (typeof off === 'function') offs.push(off);
        }
      } catch { /* a host without this source simply does not notify */ }
    };
    // Every source that can change the answer: the main Session, the Session
    // list, and the Workspace registry the root is read from.
    watch(ctx.uiSession?.adapter?.current);
    watch(ctx.sessions?.list);
    watch(workspaceListOf(ctx));
    void sync();
    return () => {
      active = false;
      if (timer) { clearTimeout(timer); timer = undefined; }
      for (const off of offs) { try { off(); } catch { /* already released */ } }
      releaseTab();
    };
  }, 'quallens: sidebar tab');
}
