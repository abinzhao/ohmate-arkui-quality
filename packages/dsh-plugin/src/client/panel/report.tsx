import { createElement, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Translate } from '../locale.js';
import { readDesktopReport, type ReportMedia } from '../report.js';
import { REPORT_READY, sandboxReportHtml } from '../sandbox-report.js';
import { Button } from '../ui.js';

type View = { kind: 'reading' } | { kind: 'failed' } |
  { kind: 'html' | 'image'; source: string; ready: boolean };

/** 在 QualLens 面板内展示桌面报告，不进入宿主的通用浏览器。 */
export function DesktopReport({ root, path, media, t, onClose, openFile }: {
  root: string; path: string; media: ReportMedia; t: Translate; onClose: () => void; openFile: () => void | Promise<void>;
}): ReactNode {
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<View>({ kind: 'reading' });
  const frame = useRef<HTMLIFrameElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const content = view.kind === 'html' || view.kind === 'image' ? view : undefined;
  const ready = content?.ready === true;
  const failed = view.kind === 'failed';
  const loaded = (kind: 'html' | 'image'): void => {
    setView(previous => previous.kind === kind && !previous.ready ? { ...previous, ready: true } : previous);
  };

  useEffect(() => { back.current?.focus(); }, []);
  useEffect(() => {
    const receive = (event: MessageEvent): void => {
      if (event.origin === 'null' && event.source === frame.current?.contentWindow && event.data === REPORT_READY) loaded('html');
    };
    window.addEventListener('message', receive);
    return () => { window.removeEventListener('message', receive); };
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]);
    let imageUrl: string | undefined;
    setView({ kind: 'reading' });
    void (async () => {
      try {
        const asset = await readDesktopReport(root, path, media, signal);
        const source = media === 'html' ? sandboxReportHtml(await asset.text()) : (imageUrl = URL.createObjectURL(asset));
        signal.throwIfAborted();
        setView({ kind: media, source, ready: false });
      } catch {
        if (!abort.signal.aborted) setView({ kind: 'failed' });
      }
    })();
    return () => {
      abort.abort();
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [root, path, media, attempt]);
  useEffect(() => {
    if (!content || ready) return;
    // iframe 的 load 事件也可能来自错误页；只有报告发回就绪通知才显示预览。
    const timeout = window.setTimeout(() => { setView({ kind: 'failed' }); }, 6000);
    return () => { window.clearTimeout(timeout); };
  }, [content, ready]);

  return createElement('section', {
    'aria-label': t('report.title'), style: { display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 },
  },
  createElement('div', { className: 'ql-head' },
    createElement('div', { className: 'ql-title' }, t('report.title')),
    createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
      createElement('button', { ref: back, type: 'button', className: 'ql-btn', onClick: onClose }, t('report.back')),
      createElement(Button, { label: t('report.file'), onClick: openFile }),
      failed ? createElement(Button, { label: t('app.retry'), onClick: () => { setAttempt(value => value + 1); } }) : null)),
  !ready ? createElement('div', { role: failed ? 'alert' : 'status', className: 'ql-empty', style: { margin: 12 } },
    t(failed ? 'report.failed' : 'report.loading')) : null,
  content?.kind === 'html' ? createElement('iframe', {
    ref: frame, title: t('report.title'), sandbox: 'allow-scripts', srcDoc: content.source, referrerPolicy: 'no-referrer',
    style: { flex: '1 1 auto', minHeight: 0, width: '100%', border: 0, visibility: ready ? 'visible' : 'hidden' },
  }) : content?.kind === 'image' ? createElement('div', { className: 'ql-scroll', style: { padding: 12, minHeight: 0 } },
    createElement('img', {
      src: content.source, alt: t('report.title'), onLoad: () => { loaded('image'); }, onError: () => { setView({ kind: 'failed' }); },
      style: { display: 'block', width: '100%', height: 'auto', visibility: ready ? 'visible' : 'hidden' },
    })) : null);
}
