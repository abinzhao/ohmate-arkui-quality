/**
 * The QualLens right-sidebar panel: a header, a tab strip, and one pane per tab.
 *
 * The panel is a dashboard over results the model already produced plus a set of
 * one-click instructions; it is deliberately not a second chat. Every action
 * leaves through `dispatch`, so the conversation stays the only place work
 * happens and DSH stays the only model host and approval gate.
 *
 * Tabs, not one long scroll: six destinations is more than a narrow column can
 * carry at once, and a tab keeps each pane's form state alive without the reader
 * hunting for a section.
 */
import { createElement, useEffect, useRef, useState, type ReactNode } from 'react';
import { ensureStyles } from '../styles.js';
import { getPluginContext, resolveSessionId, useLang, useTranslate } from '../runtime.js';
import { useSessionCards } from '../use-cards.js';
import { cardRootOf, fetchProjectContext, hydrateFromCache, hydrateResults, type ProjectContext } from '../results.js';
import { preferredPreview, prefersBrowserPreview, rememberPreview, reportUrl } from '../report.js';
import { workspaceRootOf } from '../workspace.js';
import { dispatch, type AppGalleryForm, type AssetsForm, type DeviceForm, type UiDesignForm } from '../dispatch.js';
import { ROOT } from '../ui.js';
import { OverviewSection } from './overview.js';
import { UiDesignSection } from './ui-design.js';
import { DesignSection } from './design.js';
import { AssetsSection } from './assets.js';
import { DeviceSection } from './device.js';
import { AppGallerySection } from './appgallery.js';
import type { PanelApi } from './context.js';

const DEFAULT_ASSETS: AssetsForm = {
  title: '', subtitle: '', cta: '', theme: 'both', devices: ['phone', 'tablet', 'pc'], locale: '',
  shots: '', darkShots: '', output: '', device: '', labels: '', launch: true, reinstall: false,
};
const DEFAULT_DEVICE: DeviceForm = {
  serial: '', bundle: '', path: '', name: '', tail: '400', level: 'I', follow: '0', maxFaultLogs: '2',
};
const DEFAULT_APPGALLERY: AppGalleryForm = { metadata: '', privacyPolicy: '', screenshots: '', artifact: '',
  device: '', labels: '', launch: true, reinstall: false };
const DEFAULT_UI: UiDesignForm = { requirement: '', scope: 'auto', devices: ['phone'], theme: 'system', style: 'native', palette: 'harmony' };

/** Component-encode one address segment, keeping the colon literal as the grammar specifies. */
const seg = (value: string): string => encodeURIComponent(value).replace(/%3A/gi, ':');

/**
 * Build the `dsh-resource://file/session/<sessionId>/<path>` address for one file.
 *
 * Leading slashes stay part of the path, so an absolute artifact path becomes a
 * doubled slash after the Session id, exactly as the workspace-path grammar
 * documents. Segment encoding keeps `#`, `?` and spaces readable by the host.
 * @param sessionId - the Session authorizing the read.
 * @param path - workspace-relative or absolute file path.
 * @returns the address the right Sidebar's file provider claims.
 */
function fileAddress(sessionId: string, path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/^\.\//, '');
  return `dsh-resource://file/session/${seg(sessionId)}/${normalized.split('/').map(seg).join('/')}`;
}

type TabKey = 'overview' | 'ui' | 'design' | 'assets' | 'device' | 'appgallery';

/** The tab body registered under this plugin's tab id. */
export function QualLensPanel(props: any): ReactNode {
  const t = useTranslate();
  const lang = useLang();
  const ctx = getPluginContext();
  const sessionId = resolveSessionId(props, ctx);
  const cards = useSessionCards(sessionId);
  const [tab, setTab] = useState<TabKey>('overview');
  // `undefined` = still asking, `false` = not a HarmonyOS workspace.
  const [harmony, setHarmony] = useState<boolean | undefined>(undefined);
  // The host's own answer: the project root and the origin its report route
  // answers on, both needed to open an HTML report in a Browser tab.
  const [context, setContext] = useState<ProjectContext>({ harmony: false });
  const [flash, setFlash] = useState<string>('');
  const [assets, setAssets] = useState<AssetsForm>(DEFAULT_ASSETS);
  const [device, setDevice] = useState<DeviceForm>(DEFAULT_DEVICE);
  const [appgallery, setAppGallery] = useState<AppGalleryForm>(DEFAULT_APPGALLERY);
  const [uiForm, setUiForm] = useState<UiDesignForm>(DEFAULT_UI);
  const flashTimer = useRef<any>(null);
  // Hydrate once per session; retry when the first card teaches us the root.
  const hydrateRef = useRef<{ done: boolean; sessionId?: string }>({ done: false });

  // `useTabInfo` is a hook the seat injects; it must run during render, not in a
  // click handler, so the navigation actions are captured here.
  const tabActions = (() => {
    try {
      const info = typeof props?.useTabInfo === 'function' ? props.useTabInfo() : undefined;
      return info?.tab?.actions;
    } catch { return undefined; }
  })();

  useEffect(() => { ensureStyles(); }, []);
  useEffect(() => {
    if (!sessionId) return;
    const state = hydrateRef.current;
    if (state.done && state.sessionId === sessionId) return;
    state.done = true;
    state.sessionId = sessionId;
    // The slot props carry no path, so the root comes from the Workspace the
    // Session belongs to, or from a card that already reported one. The host
    // answers both questions: is this a project, and which results to restore.
    const root = cardRootOf(cards) ?? workspaceRootOf(ctx, sessionId);
    // Render the cached projection first, then confirm it against the host.
    hydrateFromCache(sessionId, root);
    void (async () => {
      const answer = await fetchProjectContext(root);
      setHarmony(answer.harmony);
      setContext(answer);
      if (answer.harmony) await hydrateResults(sessionId, answer.root ?? root);
    })();
  }, [sessionId]);
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current); }, []);

  const say = (text: string, hold: number): void => {
    setFlash(text);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => { setFlash(''); }, hold);
  };

  const api: PanelApi = {
    cards, t, lang, sessionId,
    send: async text => dispatch(ctx, sessionId, text, t),
    thumb: path => reportUrl(context.origin, context.root, path),
    // The plain file preview: a path always opens where the host keeps files.
    openPath: path => {
      // Opening a path is an explicit "show me the file" — remember it so the
      // next report follows the same choice instead of reopening a Browser tab.
      if (prefersBrowserPreview(path)) rememberPreview('file');
      // `openResource` is the tab's own navigation: it opens the file preview as
      // a sibling tab. A host `openFile` is tried next, and the clipboard last so
      // a click always leaves the path somewhere the user can paste it.
      try {
        if (sessionId && typeof tabActions?.openResource === 'function') {
          tabActions.openResource(fileAddress(sessionId, path));
          return;
        }
      } catch { /* fall through to the host callback */ }
      try {
        if (typeof props?.openFile === 'function') { props.openFile(path); return; }
      } catch { /* fall through to the clipboard */ }
      try {
        void (globalThis as any)?.navigator?.clipboard?.writeText?.(path);
        say(t('common.copied'), 2400);
      } catch { /* nothing else to offer */ }
    },
    // The rendered preview: HTML and posters open in a Browser tab served by the
    // host. A host without that tab, or a report it cannot serve, keeps the file
    // preview so a click never dead-ends.
    openReport: path => {
      if (!prefersBrowserPreview(path)) { api.openPath(path); return; }
      // A host whose Browser tab cannot render (this DSH build) is still one
      // click away from the file preview: honour the last explicit choice.
      if (preferredPreview() === 'file') { api.openPath(path); return; }
      const url = reportUrl(context.origin, context.root, path);
      try {
        // `sidebarRight` is not injected, so it is read through `ctx.get`.
        const sidebar = ctx.get?.('sidebarRight') ?? ctx.sidebarRight;
        if (url && typeof sidebar?.openTab === 'function') {
          sidebar.openTab('browser', { params: { url } });
          rememberPreview('browser');
          return;
        }
      } catch { /* fall through to the file preview */ }
      api.openPath(path);
    },
    note: result => {
      const label = result.outcome === 'sent' ? t('common.dispatched')
        : result.outcome === 'copied' ? t('common.copied') : t('common.notRun');
      say(result.reason ? `${label} · ${result.reason}` : label, result.reason ? 8000 : 2400);
    },
  };

  const tabs: { key: TabKey; label: string }[] = [
    { key: 'overview', label: t('tab.overview') },
    { key: 'ui', label: t('tab.ui') },
    { key: 'design', label: t('tab.design') },
    { key: 'assets', label: t('tab.assets') },
    { key: 'device', label: t('tab.device') },
    { key: 'appgallery', label: t('tab.appgallery') },
  ];

  const body = tab === 'overview' ? createElement(OverviewSection, { api })
    : tab === 'ui' ? createElement(UiDesignSection, { api, form: uiForm, setForm: setUiForm })
    : tab === 'design' ? createElement(DesignSection, { api })
      : tab === 'assets' ? createElement(AssetsSection, { api, form: assets, setForm: setAssets })
        : tab === 'device' ? createElement(DeviceSection, { api, form: device, setForm: setDevice })
          : createElement(AppGallerySection, { api, form: appgallery, setForm: setAppGallery });

  return createElement('div', {
    className: ROOT,
    style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 },
  },
  createElement('div', { className: 'ql-head' },
    createElement('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 } },
      createElement('span', { className: 'ql-title' }, t('app.title')),
      createElement('span', { className: 'ql-sub ql-truncate' }, t('app.subtitle')),
      flash ? createElement('span', { className: 'ql-card-meta ql-flash ql-truncate', title: flash }, flash) : null),
    createElement('div', { className: 'ql-tabs', role: 'tablist', 'aria-label': t('app.title') },
      ...tabs.map(item => createElement('button', {
        key: item.key, type: 'button', role: 'tab', className: 'ql-tab', title: item.label,
        'aria-selected': tab === item.key,
        onClick: () => { setTab(item.key); },
      }, item.label)))),
  createElement('div', {
    className: 'ql-scroll',
    style: { flex: '1 1 auto', minHeight: 0, padding: '8px 12px 16px', display: 'flex', flexDirection: 'column', gap: 10 },
  },
  // Outside a HarmonyOS project the panel says so once instead of offering six
  // tabs that can only fail; this is the same gate any install-time entry uses.
  harmony === false ? createElement('div', { className: 'ql-empty' }, t('app.notHarmony')) : body));
}
