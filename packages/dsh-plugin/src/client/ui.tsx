/**
 * The plugin's component kit, in DSH's own visual language.
 *
 * Every part is a plain DOM element carrying a class from `styles.ts`, so the
 * host's tokens drive colour, radius, type and focus rings, and light/dark
 * follows the palette without the plugin holding a colour of its own.
 */
import { createElement, useState, type ReactNode } from 'react';

/** The root class that opts a subtree into the plugin's type scale. */
export const ROOT = 'ql-root';

/** A card: the panel's section body and the tool card's frame. */
export function Card({ children, className }: { children?: ReactNode; className?: string }): ReactNode {
  return createElement('div', { className: `ql-card${className ? ` ${className}` : ''}` }, children);
}

/** A card header: title on the left, optional meta pinned right. */
export function CardHead({ title, meta, children }: { title: ReactNode; meta?: ReactNode; children?: ReactNode }): ReactNode {
  return createElement('div', { className: 'ql-card-hd' },
    createElement('span', { className: 'ql-card-title' }, title),
    children,
    meta === undefined || meta === null ? null : createElement('span', { className: 'ql-card-meta' }, meta));
}

/** A titled group inside a card. */
export function Block({ title, children, aside }: { title?: ReactNode; children?: ReactNode; aside?: ReactNode }): ReactNode {
  return createElement('div', { className: 'ql-block' },
    title === undefined ? null : createElement('div', { className: 'ql-block-hd' },
      createElement('span', null, title),
      aside === undefined ? null : createElement('span', { className: 'ql-card-meta' }, aside)),
    children);
}

/** One line with a leading mark, used for findings, issue groups and rows. */
export function Line({ mark, children }: { mark?: ReactNode; children?: ReactNode }): ReactNode {
  return createElement('div', { className: 'ql-line' },
    mark === undefined ? null : mark,
    createElement('div', { className: 'ql-line-body' }, children));
}

/** A severity dot; the colour comes from the pill class it carries. */
export function Dot({ tone }: { tone: 'ok' | 'warn' | 'err' | 'idle' }): ReactNode {
  return createElement('span', { className: `ql-dot ql-pill-${tone}` });
}

const PILL_TONE: Record<string, 'ok' | 'warn' | 'err' | 'info' | 'idle'> = {
  completed: 'ok', incomplete: 'warn', failed: 'err', cancelled: 'idle', requiresApproval: 'info',
};

/** A status pill bound to a tool result status. */
export function StatusPill({ status, label }: { status: string; label: string }): ReactNode {
  return createElement('span', { className: `ql-pill ql-pill-${PILL_TONE[status] ?? 'idle'}` }, label);
}

/** A static chip. */
export function Chip({ children, title }: { children?: ReactNode; title?: string }): ReactNode {
  return createElement('span', { className: 'ql-chip', title }, children);
}

/** A chip that toggles a value, used for device and theme pickers. */
export function ToggleChip({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }): ReactNode {
  return createElement('button', {
    type: 'button', className: `ql-chip ql-chip-btn${on ? ' ql-chip-on' : ''}`,
    'aria-pressed': on, onClick,
  }, label);
}

/** A button that reports its own dispatch state so a click never looks dead. */
export function Button({ label, onClick, primary, ghost, small, disabled, title }: {
  label: string; onClick: () => void | Promise<void>;
  primary?: boolean; ghost?: boolean; small?: boolean; disabled?: boolean; title?: string;
}): ReactNode {
  const [busy, setBusy] = useState(false);
  const variant = primary ? ' ql-btn-primary' : ghost ? ' ql-btn-ghost' : '';
  return createElement('button', {
    type: 'button', title, disabled: disabled || busy,
    className: `ql-btn${variant}${small ? ' ql-btn-sm' : ''}`,
    onClick: () => {
      if (busy) return;
      setBusy(true);
      Promise.resolve(onClick()).catch(() => undefined).finally(() => { setBusy(false); });
    },
  }, busy ? '…' : label);
}

/** A labelled text control; the label sits above so the row keeps full width. */
export function Field({ label, value, onChange, placeholder, multiline, type }: {
  label: string; value: string; onChange: (value: string) => void;
  placeholder?: string; multiline?: boolean; type?: 'text' | 'number';
}): ReactNode {
  const shared = {
    className: multiline ? 'ql-input ql-textarea' : 'ql-input',
    value,
    placeholder,
    'aria-label': label,
    ...(type ? { type } : {}),
    onChange: (event: any) => { onChange(String(event?.target?.value ?? '')); },
  };
  return createElement('label', { className: 'ql-field' },
    createElement('span', { className: 'ql-field-label' }, label),
    multiline ? createElement('textarea', { ...shared, rows: 2 }) : createElement('input', shared));
}

/** A native select, styled to the same control surface as the text inputs. */
export function Select({ label, value, options, onChange }: {
  label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void;
}): ReactNode {
  return createElement('label', { className: 'ql-field' },
    createElement('span', { className: 'ql-field-label' }, label),
    createElement('select', {
      className: 'ql-input ql-select', value, 'aria-label': label,
      onChange: (event: any) => { onChange(String(event?.target?.value ?? '')); },
    }, options.map(option => createElement('option', { key: option.value, value: option.value }, option.label))));
}

/** A key/value row. */
export function KV({ label, value }: { label: string; value: ReactNode }): ReactNode {
  return createElement('div', { className: 'ql-kv' },
    createElement('span', { className: 'ql-kv-k' }, label),
    createElement('span', { className: 'ql-kv-v' }, value));
}

/**
 * A button that looks like a file name and opens the path through the host.
 * The full path stays in the tooltip: a long path on the row would push every
 * other column out of a 420px pane.
 */
export function PathLink({ path, onOpen, mono, role }: {
  path: string; onOpen: (path: string) => void; mono?: boolean; role?: string;
}): ReactNode {
  const name = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? path;
  return createElement('button', {
    type: 'button', className: mono ? 'ql-link ql-mono ql-link-row' : 'ql-link ql-link-row', title: path,
    onClick: () => { onOpen(path); },
  },
  createElement('span', { className: 'ql-link-name ql-truncate' }, name),
  role ? createElement('span', { className: 'ql-chip ql-chip-role' }, role) : null);
}

/** A colour swatch with its semantic role. */
export function Swatch({ role, value, dark, missing }: {
  role: string; value?: string; dark?: string; missing?: boolean;
}): ReactNode {
  return createElement('span', {
    className: 'ql-swatch', title: [role, value, dark ? `dark ${dark}` : undefined].filter(Boolean).join(' · '),
  },
  createElement('span', {
    className: 'ql-swatch-dot',
    // No resolved value still draws a mark: a hollow chip would read as a
    // checkbox, which this is not.
    style: value ? { background: value } : { background: 'var(--dsw-alias-fill-l2, rgba(127,127,127,.25))' },
  }),
  createElement('span', null, role),
  missing ? createElement('span', { className: 'ql-swatch-flag' }, '·') : null);
}

/** A neutral empty state. */
export function Empty({ text }: { text: string }): ReactNode {
  return createElement('div', { className: 'ql-empty' }, text);
}

/** Small print: boundaries and hints. */
export function Note({ children }: { children?: ReactNode }): ReactNode {
  return createElement('div', { className: 'ql-note' }, children);
}
