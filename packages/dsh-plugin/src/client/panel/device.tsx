/**
 * Device tab: emulator and device inventory plus the three collection actions.
 *
 * Read-only listing is a plain dispatch. Start, stop, logs and crash collection
 * are the operations that write on the host, so the panel only composes the
 * instruction — the tool's own DSH approval and the QualLens TTY gate still
 * decide whether anything runs.
 */
import { createElement, type ReactNode } from 'react';
import { devicePrompt, type DeviceForm } from '../dispatch.js';
import { Block, Button, Card, CardHead, Chip, Empty, Field, Line, Note, PathLink, Select } from '../ui.js';
import type { PanelApi } from './context.js';

const LEVELS = ['D', 'I', 'W', 'E', 'F'] as const;

/** The device tab. */
export function DeviceSection({ api, form, setForm }: {
  api: PanelApi; form: DeviceForm; setForm: (next: DeviceForm) => void;
}): ReactNode {
  const { cards, t } = api;
  const meta = cards.byOp.get('device');
  const block = meta?.device;
  const patch = (next: Partial<DeviceForm>): void => { setForm({ ...form, ...next }); };
  const send = async (action: string): Promise<void> => { api.note(await api.send(devicePrompt(api.lang, action, form))); };
  const items = block?.items ?? [];
  return createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    meta
      ? createElement(Card, null,
        createElement(CardHead, {
          title: `${t('op.device')}${block?.action ? ` · ${block.action}` : ''}`,
          children: createElement('span', { className: 'ql-pill ql-pill-idle' }, t(`status.${meta.status}` as any)),
        }),
        createElement('div', { className: 'ql-meta ql-wrap' }, meta.summary),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          block?.statusAfter ? createElement(Chip, null, `${t('device.statusAfter')} ${block.statusAfter}`) : null,
          typeof block?.lines === 'number' && block.lines > 0 ? createElement(Chip, null, `${t('device.logLines')} ${block.lines}`) : null,
          typeof block?.threads === 'number' && block.threads > 0 ? createElement(Chip, null, `${t('device.threads')} ${block.threads}`) : null,
          typeof block?.hilogLines === 'number' ? createElement(Chip, null, `${t('device.hilogLines')} ${block.hilogLines}`) : null,
          typeof block?.hilogBundleLines === 'number' ? createElement(Chip, null, `${t('device.hilogBundleLines')} ${block.hilogBundleLines}`) : null,
          typeof block?.hilogWindowSeconds === 'number' ? createElement(Chip, null, `${t('device.hilogWindow')} ${block.hilogWindowSeconds}s`) : null,
          block?.hilogTruncated ? createElement(Chip, null, t('device.hilogTruncated')) : null,
          typeof block?.hilogLines === 'number' && block.hilogLines > 0 && typeof block.hilogBundleLines === 'number'
            ? createElement(Chip, null, block.hilogLines === block.hilogBundleLines ? t('device.hilogOnlyApp') : t('device.hilogMixed')) : null),
        block?.faultlog ? createElement(PathLink, { path: block.faultlog, mono: true, onOpen: api.openPath }) : null,
        items.length
          ? createElement(Block, { title: t('device.devices'), aside: items.length },
            ...items.slice(0, 10).map(item => createElement(Line, { key: item.id },
              createElement('div', { style: { display: 'flex', gap: 8, alignItems: 'baseline', minWidth: 0 } },
                createElement('span', { className: 'ql-mono ql-truncate' }, item.id),
                createElement('span', { className: 'ql-meta ql-truncate' }, item.title),
                item.source ? createElement('span', { className: 'ql-sub ql-truncate' }, item.source) : null))))
          : null)
      : createElement(Empty, { text: t('device.empty') }),

    createElement(Card, null,
      createElement(CardHead, { title: t('device.listDevices') }),
      createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        createElement(Button, { label: t('device.listDevices'), primary: true, onClick: async () => { await send('list'); } }),
        createElement(Button, { label: t('device.listEmulators'), onClick: async () => { await send('emulator_list'); } }))),

    createElement(Card, null,
      createElement(CardHead, { title: t('device.emulators') }),
      createElement(Field, {
        label: t('device.emulatorName'), value: form.name, onChange: value => { patch({ name: value }); },
        placeholder: 'Pixel_API_12',
      }),
      createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        createElement(Button, { label: t('device.start'), onClick: async () => { await send('emulator_start'); } }),
        createElement(Button, { label: t('device.stop'), onClick: async () => { await send('emulator_stop'); } }))),

    createElement(Card, null,
      createElement(CardHead, { title: t('device.logs') }),
      createElement(Field, { label: t('device.serial'), value: form.serial, onChange: value => { patch({ serial: value }); } }),
      createElement(Field, { label: t('device.bundle'), value: form.bundle, onChange: value => { patch({ bundle: value }); } }),
      createElement('div', { style: { display: 'flex', gap: 8 } },
        createElement('div', { style: { flex: 1, minWidth: 0 } }, createElement(Field, {
          label: t('device.tail'), value: form.tail, type: 'number', onChange: value => { patch({ tail: value }); },
        })),
        createElement('div', { style: { flex: 1, minWidth: 0 } }, createElement(Field, {
          label: t('device.follow'), value: form.follow, type: 'number', onChange: value => { patch({ follow: value }); },
        }))),
      createElement(Select, {
        label: t('device.level'), value: form.level,
        options: LEVELS.map(value => ({ value, label: value })), onChange: value => { patch({ level: value }); },
      }),
      createElement(Button, { label: t('device.logs'), onClick: async () => { await send('logs'); } })),

    createElement(Card, null,
      createElement(CardHead, { title: t('device.crashLog') }),
      createElement(Field, {
        label: t('device.path'), value: form.path, onChange: value => { patch({ path: value }); },
        placeholder: 'faultlog/app_fault.log',
      }),
      createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        createElement(Button, { label: t('device.crashAnalyze'), onClick: async () => { await send('crash_analyze'); } }),
        createElement(Button, { label: t('device.crashCollect'), onClick: async () => { await send('crash_collect'); } })),
      createElement(Field, {
        label: `${t('device.maxFaultLogs')} · ${t('common.optional')}`, value: form.maxFaultLogs, type: 'number',
        onChange: value => { patch({ maxFaultLogs: value }); },
      })),

    createElement(Note, null, t('device.approval')),
  );
}
