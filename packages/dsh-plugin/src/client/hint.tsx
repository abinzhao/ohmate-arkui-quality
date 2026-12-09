/**
 * The install-time hint strip: how a freshly installed plugin becomes visible.
 *
 * A new plugin is otherwise only discoverable by opening the right sidebar's
 * guide. This strip sits above the composer in a HarmonyOS workspace, names the
 * panel and its one-click check, and stays dismissed once the reader says so —
 * the dismissal is remembered per workspace root, so it never nags.
 */
import { createElement, useEffect, useState, type ReactNode } from 'react';
import { actionPrompt, dispatch, type DispatchResult } from './dispatch.js';
import { fetchProjectContext } from './results.js';
import { getPluginContext, resolveSessionId, useTranslate } from './runtime.js';
import { ensureStyles } from './styles.js';
import { workspaceRootOf } from './workspace.js';
import { openQualLensPanel } from './sidebar.js';

/** Storage key one workspace uses to remember a dismissal. */
const DISMISS_KEY = 'quallens.hint.dismissed';

/** Whether this workspace already dismissed the hint. */
function isDismissed(root: string | undefined): boolean {
  if (!root) return false;
  try {
    const raw = (globalThis as any)?.localStorage?.getItem(DISMISS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) && list.includes(root);
  } catch { return false; }
}

/** Remember the dismissal for one workspace root. */
function dismiss(root: string | undefined): void {
  if (!root) return;
  try {
    const raw = (globalThis as any)?.localStorage?.getItem(DISMISS_KEY);
    const list = Array.isArray(raw ? JSON.parse(raw) : undefined) ? JSON.parse(raw) as string[] : [];
    const next = [...new Set([...list, root])].slice(-20);
    (globalThis as any)?.localStorage?.setItem(DISMISS_KEY, JSON.stringify(next));
  } catch { /* a host without storage simply shows the hint again */ }
}

/**
 * The hint strip. Renders nothing outside a HarmonyOS workspace, or once this
 * workspace dismissed it.
 * @param props - the slot's standard props, which carry the Session.
 */
export function QualLensHint(props: any): ReactNode {
  const ctx = getPluginContext();
  const sessionId = resolveSessionId(props, ctx);
  return createElement(SessionHint, { key: sessionId ?? '', ctx, sessionId });
}

function SessionHint({ ctx, sessionId }: { ctx: any; sessionId?: string }): ReactNode {
  const t = useTranslate();
  const [visible, setVisible] = useState(false);
  const [root, setRoot] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [panelUnavailable, setPanelUnavailable] = useState(false);
  const [receipt, setReceipt] = useState<DispatchResult>();

  useEffect(() => { ensureStyles(); }, []);
  useEffect(() => {
    let alive = true;
    const candidate = workspaceRootOf(ctx, sessionId);
    void (async () => {
      if (!sessionId) { if (alive) setVisible(false); return; }
      const context = await fetchProjectContext(candidate);
      if (!alive) return;
      const workspace = context.root ?? candidate;
      setRoot(workspace);
      setVisible(context.harmony && !isDismissed(workspace));
    })();
    return () => { alive = false; };
  }, [sessionId]);

  if (!visible) return null;

  const openPanel = async (): Promise<void> => {
    setBusy(true);
    setPanelUnavailable(false);
    try {
      if (await openQualLensPanel(ctx)) setVisible(false);
      else setPanelUnavailable(true);
    } finally { setBusy(false); }
  };
  const runCheck = async (): Promise<void> => {
    setBusy(true);
    try {
      setReceipt(await dispatch(ctx, sessionId, actionPrompt(useLangOf(ctx), 'check'), t));
    } finally { setBusy(false); }
  };
  const close = (): void => { dismiss(root); setVisible(false); };

  return createElement('div', { className: 'ql-hint', role: 'note' },
    createElement('span', { className: 'ql-hint-title' }, t('hint.title')),
    createElement('span', { className: 'ql-hint-body ql-truncate', title: t('hint.body') }, t('hint.body')),
    createElement('div', { className: 'ql-hint-actions' },
      createElement('button', { type: 'button', className: 'ql-btn ql-btn-sm ql-btn-primary', disabled: busy,
        onClick: () => { void openPanel(); } }, t('hint.open')),
      createElement('button', {
        type: 'button', className: 'ql-btn ql-btn-sm', disabled: busy,
        onClick: () => { void runCheck(); },
      }, busy ? '…' : t('hint.check')),
      createElement('button', { type: 'button', className: 'ql-btn ql-btn-sm ql-btn-ghost', onClick: close }, t('hint.dismiss'))),
    panelUnavailable ? createElement('span', { className: 'ql-hint-receipt', role: 'status' }, t('hint.panelUnavailable')) : null,
    receipt ? createElement('div', { className: 'ql-hint-receipt', role: 'status' },
      receipt.outcome === 'sent' ? t('hint.queued')
        : `${t(receipt.outcome === 'copied' ? 'common.copied' : 'common.notRun')} · ${receipt.reason ?? ''}`,
      receipt.manualText ? createElement('textarea', {
        className: 'ql-input ql-textarea', readOnly: true, rows: 2,
        'aria-label': t('hint.manual'), value: receipt.manualText,
      }) : null) : null);
}

/** The instruction language for the hint's own dispatch. */
function useLangOf(ctx: any): 'zh' | 'en' {
  try {
    const active = String(ctx?.locale?.getSnapshot?.()?.active ?? '');
    return active.toLowerCase().startsWith('zh') ? 'zh' : 'en';
  } catch { return 'zh'; }
}
