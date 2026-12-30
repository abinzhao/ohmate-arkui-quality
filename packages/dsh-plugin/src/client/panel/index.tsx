/**
 * The QualLens right-sidebar panel: a header, a tab strip, and one pane per tab.
 *
 * 概览中的只读状态与扫描使用当前会话的宿主命令，其余指令沿用会话调度。
 *
 * Tabs, not one long scroll: six destinations is more than a narrow column can
 * carry at once, and a tab keeps each pane's form state alive without the reader
 * hunting for a section.
 */
import { createElement, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { ensureStyles } from '../styles.js';
import { getPluginContext, resolveSessionId, useLang, useTranslate } from '../runtime.js';
import { useSessionCards } from '../use-cards.js';
import { fetchProjectContext, hydrateFromCache, hydrateResults, type ProjectContext } from '../results.js';
import { preferredPreview, prefersBrowserPreview, rememberPreview, reportPreviewTarget, reportUrl, type ReportMedia } from '../report.js';
import { watchWorkspace, workspaceRootOf } from '../workspace.js';
import { dispatch, type AppGalleryForm, type AssetsForm, type DeviceForm, type ReviewForm, type UiDesignForm } from '../dispatch.js';
import { ROOT } from '../ui.js';
import { OverviewSection } from './overview.js';
import { UiDesignSection } from './ui-design.js';
import { DesignSection } from './design.js';
import { AssetsSection } from './assets.js';
import { DeviceSection } from './device.js';
import { AppGallerySection } from './appgallery.js';
import { DesktopReport } from './report.js';
import type { PanelApi } from './context.js';
import { copyText } from '../receipt.js';
import { EMPTY, recordResult, type CardMeta } from '../store.js';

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
const DEFAULT_REVIEW: ReviewForm = { pages: '', devices: [] };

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
  const subscribe = useCallback((listener: () => void) => watchWorkspace(ctx, listener), [ctx]);
  const sessionId = useSyncExternalStore(subscribe, () => resolveSessionId(props, ctx), () => undefined);
  const [tab, setTab] = useState<TabKey>('overview');
  const root = useSyncExternalStore(subscribe, () => workspaceRootOf(ctx, sessionId), () => undefined);
  const [retry, setRetry] = useState(0);
  const [resolved, setResolved] = useState<{ key: symbol; context: ProjectContext }>();
  const key = useMemo(() => Symbol(), [sessionId, root, retry]);
  const currentKey = useRef(key);
  const dispatching = useRef(new Set<symbol>());
  currentKey.current = key;
  const context = resolved?.key === key ? resolved.context : undefined;
  const [receipt, setReceipt] = useState<{ key: symbol; text: string; manualText?: string }>();
  const [report, setReport] = useState<{ key: symbol; root: string; path: string; media: ReportMedia }>();
  const preview = report?.key === key ? report : undefined;
  const reportTrigger = useRef<HTMLElement | undefined>(undefined);
  useEffect(() => {
    if (preview) return;
    reportTrigger.current?.focus();
    reportTrigger.current = undefined;
  }, [preview]);
  const flash = receipt?.key === key ? receipt : undefined;
  const tabsId = useId();
  const confirmedRoot = context?.root ?? root;
  const sessionCards = useSessionCards(sessionId, confirmedRoot);
  const cards = context?.harmony && confirmedRoot ? sessionCards : EMPTY;
  const [assets, setAssets] = useState<AssetsForm>(DEFAULT_ASSETS);
  const [device, setDevice] = useState<DeviceForm>(DEFAULT_DEVICE);
  const [appgallery, setAppGallery] = useState<AppGalleryForm>(DEFAULT_APPGALLERY);
  const [uiForm, setUiForm] = useState<UiDesignForm>(DEFAULT_UI);
  const [review, setReview] = useState<ReviewForm>(DEFAULT_REVIEW);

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
    setAssets(DEFAULT_ASSETS); setDevice(DEFAULT_DEVICE); setAppGallery(DEFAULT_APPGALLERY); setUiForm(DEFAULT_UI);
    setReview(DEFAULT_REVIEW);
  }, [sessionId, root]);
  useEffect(() => {
    if (!sessionId || !root) {
      setResolved({ key, context: { harmony: false, unavailable: true } });
      return;
    }
    const abort = new AbortController();
    void (async () => {
      const answer = await fetchProjectContext(root);
      if (abort.signal.aborted) return;
      setResolved({ key, context: answer });
      if (answer.harmony) {
        hydrateFromCache(sessionId, answer.root ?? root);
        await hydrateResults(sessionId, answer.root ?? root, abort.signal);
      }
    })();
    return () => { abort.abort(); };
  }, [key, sessionId, root]);

  const say = (text: string, manualText?: string): void => {
    if (currentKey.current === key) setReceipt({ key, text, manualText });
  };

  const api: PanelApi = {
    cards, t, lang, sessionId,
    send: async (text, localAction) => {
      if (!context?.harmony || currentKey.current !== key || dispatching.current.has(key)) {
        return { outcome: 'failed', reason: t('app.actionUnavailable') };
      }
      dispatching.current.add(key);
      try {
        const commands = localAction && sessionId ? ctx.get?.('remote:commands') : undefined;
        if (commands && typeof commands.execute === 'function') {
          const reply = await commands.execute(sessionId, '/quallens-local ' + localAction, []);
          // 命令已经执行时，不能再次通过模型派发。
          if (reply?.ok === false) return { outcome: 'failed', reason: String(reply.error?.code ?? t('common.promptRefused')).slice(0, 100) };
          if (reply?.value) {
            const result = reply.value.result;
            if (result?.kind !== 'success') return { outcome: 'failed', reason: String(result?.text ?? t('app.actionUnavailable')).slice(0, 200) };
            if (typeof result.text !== 'string' || result.text.length > 256 * 1024)
              return { outcome: 'failed', reason: t('common.promptRefused') };
            const card: CardMeta = JSON.parse(result.text);
            if (card?.v !== 2 || card.op !== localAction || !confirmedRoot || card.project?.root !== confirmedRoot ||
              typeof card.summary !== 'string' || typeof card.status !== 'string')
              return { outcome: 'failed', reason: t('common.resultMismatch') };
            if (currentKey.current === key) recordResult(sessionId, card);
            return { outcome: card.status === 'completed' ? 'completed' : 'failed', reason: card.summary };
          }
        }
        if (localAction) {
          const copied = await copyText(text);
          return copied === 'common.copied' ? { outcome: 'copied', reason: t('common.pasteInSession') }
            : { outcome: 'failed', reason: t(copied), manualText: text };
        }
        return await dispatch(ctx, sessionId, text, t);
      } catch { return { outcome: 'failed', reason: t('common.promptRefused') }; }
      finally { dispatching.current.delete(key); }
    },
    thumb: path => reportUrl(context?.origin, context?.root, path),
    // The plain file preview: a path always opens where the host keeps files.
    openPath: async path => {
      if (currentKey.current !== key) return;
      // Opening a path is an explicit "show me the file" — remember it so the
      // next report follows the same choice instead of reopening a Browser tab.
      if (prefersBrowserPreview(path)) rememberPreview('file');
      // `openResource` is the tab's own navigation: it opens the file preview as
      // a sibling tab. A host `openFile` is tried next, and the clipboard last so
      // a click always leaves the path somewhere the user can paste it.
      try {
        if (sessionId && typeof tabActions?.openResource === 'function') {
          if (await tabActions.openResource(fileAddress(sessionId, path)) !== false) { say(t('common.opened')); return; }
        }
      } catch { /* fall through to the host callback */ }
      try {
        if (currentKey.current !== key) return;
        if (typeof props?.openFile === 'function' && await props.openFile(path) !== false) { say(t('common.opened')); return; }
      } catch { /* fall through to the clipboard */ }
      if (currentKey.current === key) {
        const outcome = await copyText(path);
        say(t(outcome), outcome === 'common.copied' ? undefined : path);
      }
    },
    // 桌面受管报告走应用内隔离预览；网页版仍使用宿主浏览器页签。
    openReport: async path => {
      if (currentKey.current !== key) return;
      const target = reportPreviewTarget(path, globalThis.location, preferredPreview());
      if (target.kind === 'desktop' && context?.root) {
        reportTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
        setReport({ key, root: context.root, path, media: target.media });
        return;
      }
      if (target.kind !== 'browser') { await api.openPath(path); return; }
      const url = reportUrl(context?.origin, context?.root, path);
      try {
        // `sidebarRight` is not injected, so it is read through `ctx.get`.
        const sidebar = ctx.get?.('sidebarRight') ?? ctx.sidebarRight;
        if (url && typeof sidebar?.openTab === 'function' && await sidebar.openTab('browser', { params: { url } }) !== false) {
          rememberPreview('browser');
          say(t('common.opened'));
          return;
        }
      } catch { /* fall through to the file preview */ }
      if (currentKey.current === key) await api.openPath(path);
    },
    note: result => {
      const label = result.outcome === 'completed' ? t('status.completed') : result.outcome === 'sent' ? t('common.dispatched')
        : result.outcome === 'copied' ? t('common.copied') : t('common.notRun');
      say(result.reason ? `${label} · ${result.reason}` : label, result.manualText);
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
  const tabKeyDown = (event: KeyboardEvent<HTMLElement>, index: number): void => {
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : event.key === 'ArrowRight' ? (index + 1) % tabs.length
        : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setTab(tabs[next].key);
    (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
  };

  const body = tab === 'overview' ? createElement(OverviewSection, { api })
    : tab === 'ui' ? createElement(UiDesignSection, { api, form: uiForm, setForm: setUiForm })
    : tab === 'design' ? createElement(DesignSection, { api, form: review, setForm: setReview })
      : tab === 'assets' ? createElement(AssetsSection, { api, form: assets, setForm: setAssets })
        : tab === 'device' ? createElement(DeviceSection, { api, form: device, setForm: setDevice })
          : createElement(AppGallerySection, { api, form: appgallery, setForm: setAppGallery });

  return createElement('div', {
    className: ROOT,
    style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 },
  },
  createElement('div', { className: 'ql-head', style: preview ? { display: 'none' } : undefined },
    createElement('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 } },
      createElement('span', { className: 'ql-title' }, t('app.title')),
      createElement('span', { className: 'ql-sub' }, t('app.subtitle'))),
    context?.harmony ? createElement('div', { className: 'ql-tabs', role: 'tablist', 'aria-label': t('app.title') },
      ...tabs.map((item, index) => createElement('button', {
        key: item.key, type: 'button', role: 'tab', className: 'ql-tab', title: item.label,
        id: `${tabsId}-${item.key}`, 'aria-controls': `${tabsId}-body`,
        'aria-selected': tab === item.key, tabIndex: tab === item.key ? 0 : -1,
        onKeyDown: event => { tabKeyDown(event, index); },
        onClick: () => { setTab(item.key); },
      }, item.label))) : null,
    flash ? createElement('div', { className: 'ql-meta ql-wrap' },
      createElement('div', { role: 'status' }, flash.text),
      flash.manualText ? createElement('details', { className: 'ql-advanced' },
        createElement('summary', null, t('common.showText')),
        createElement('textarea', { className: 'ql-input ql-textarea', readOnly: true, rows: 3,
          'aria-label': t('common.showText'), value: flash.manualText })) : null) : null),
  createElement('div', {
    className: 'ql-scroll',
    ...(context?.harmony ? { role: 'tabpanel', id: `${tabsId}-body`, 'aria-labelledby': `${tabsId}-${tab}`, tabIndex: 0 } : {}),
    style: { flex: '1 1 auto', minHeight: 0, padding: '8px 12px 16px', display: preview ? 'none' : 'flex', flexDirection: 'column', gap: 10 },
  },
  // Outside a HarmonyOS project the panel says so once instead of offering six
  // tabs that can only fail; this is the same gate any install-time entry uses.
  !context ? createElement('div', { className: 'ql-empty', role: 'status' }, t('app.loading'))
    : context.unavailable ? createElement('div', { className: 'ql-empty', role: 'status' },
      t('app.contextUnavailable'), ' ', createElement('button', { type: 'button', className: 'ql-btn', onClick: () => setRetry(value => value + 1) }, t('app.retry')))
      : !context.harmony ? createElement('div', { className: 'ql-empty' }, t('app.notHarmony'))
        : createElement('div', { key: JSON.stringify([sessionId, root]), className: 'ql-tab-body' }, body)),
  preview ? createElement(DesktopReport, {
    key: preview.path, root: preview.root, path: preview.path, media: preview.media, t,
    onClose: () => { setReport(undefined); }, openFile: () => api.openPath(preview.path),
  }) : null);
}
