/**
 * Shared panel primitives.
 *
 * The panel lives in a narrow column beside the conversation, so every control
 * is one row tall and the type stays at the host's 12px. Colours come from
 * `currentColor` and neutral overlays so light and dark themes both work without
 * the plugin knowing the host palette.
 */
import { createElement, useState, type CSSProperties, type ReactNode } from 'react';
const tokens = {
  muted: { color: 'var(--dsw-alias-label-secondary,#5b5d66)' }, faint: { color: 'var(--dsw-alias-label-tertiary,#8b8d96)' },
  fontSizeSmall: 'calc(var(--dsh-content-font-size,13px) - 1px)', radiusSmall: 'var(--dsw-radius-xs,4px)',
  border: '1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1))', borderSoft: '1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))',
  accent: 'var(--dsw-alias-state-business-primary,#4176e6)', mono: 'var(--dsh-font-family-code,monospace)',
  status: { completed: '#067647', incomplete: '#b54708', failed: '#b42318', cancelled: '#667085' } as Record<string, string>,
};

export const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 8 };
export const inline: CSSProperties = { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' };
export const metaText: CSSProperties = { ...tokens.muted, fontSize: tokens.fontSizeSmall };

/** A titled block with an optional boundary note. */
export function Section({ id, title, note, children }: {
  id: string; title: string; note?: string; children?: ReactNode;
}): ReactNode {
  return createElement('section', { id, style: { ...stack, scrollMarginTop: 64 } },
    createElement('div', { style: { ...inline, justifyContent: 'space-between' } },
      createElement('h3', { style: { margin: 0, fontSize: 12, fontWeight: 600, letterSpacing: '.01em' } }, title)),
    children,
    note ? createElement('div', { style: { ...metaText, ...tokens.faint, lineHeight: 1.45 } }, note) : null,
  );
}

/** A card-shaped group inside a section. */
export function Box({ children, tone }: { children?: ReactNode; tone?: 'warn' }): ReactNode {
  return createElement('div', {
    style: {
      ...stack, gap: 6, padding: '8px 10px', border: tokens.borderSoft, borderRadius: tokens.radiusSmall,
      ...(tone === 'warn' ? { borderColor: 'rgba(181,71,8,.4)' } : {}),
    },
  }, children);
}

/** A status word with the semantic colour for the tool result status. */
export function StatusPill({ status, label }: { status: string; label: string }): ReactNode {
  const color = tokens.status[status] ?? '#667085';
  return createElement('span', {
    style: { border: `1px solid ${color}`, color, borderRadius: 999, padding: '0 7px', fontSize: tokens.fontSizeSmall, lineHeight: '18px' },
  }, label);
}

/** A neutral, non-interactive label chip. */
export function Chip({ children, title }: { children?: ReactNode; title?: string }): ReactNode {
  return createElement('span', {
    title,
    style: {
      border: tokens.border, borderRadius: tokens.radiusSmall, padding: '0 6px',
      fontSize: tokens.fontSizeSmall, lineHeight: '18px', whiteSpace: 'nowrap',
    },
  }, children);
}

/** A button that reports its own dispatch state so a click never looks dead. */
export function ActionButton({ label, onClick, primary, disabled, title }: {
  label: string; onClick: () => void | Promise<void>; primary?: boolean; disabled?: boolean; title?: string;
}): ReactNode {
  const [busy, setBusy] = useState(false);
  return createElement('button', {
    type: 'button', title, disabled: disabled || busy,
    className: `ql-btn${primary ? ' ql-btn-primary' : ''}`,
    onClick: () => {
      if (busy) return;
      setBusy(true);
      Promise.resolve(onClick()).catch(() => undefined).finally(() => { setBusy(false); });
    },
  }, busy ? '…' : label);
}

/** A small select rendered as a native control so it inherits the host theme. */
export function Select({ value, options, onChange, ariaLabel }: {
  value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; ariaLabel: string;
}): ReactNode {
  return createElement('select', {
    className: 'ql-input', value, 'aria-label': ariaLabel,
    onChange: (event: any) => { onChange(String(event?.target?.value ?? '')); },
  }, options.map(option => createElement('option', { key: option.value, value: option.value }, option.label)));
}

/** A labelled text field; the label sits above so the row keeps full width. */
export function Field({ label, value, onChange, placeholder, multiline, type }: {
  label: string; value: string; onChange: (value: string) => void;
  placeholder?: string; multiline?: boolean; type?: 'text' | 'number';
}): ReactNode {
  const shared = {
    className: 'ql-input',
    value,
    placeholder,
    'aria-label': label,
    ...(type ? { type } : {}),
    onChange: (event: any) => { onChange(String(event?.target?.value ?? '')); },
  };
  return createElement('label', { style: { display: 'flex', flexDirection: 'column', gap: 3 } },
    createElement('span', { style: metaText }, label),
    multiline
      ? createElement('textarea', { ...shared, rows: 2, style: { resize: 'vertical', fontFamily: tokens.mono } })
      : createElement('input', shared));
}

/** A row of toggle chips for a small fixed set of values. */
export function ToggleGroup({ values, selected, onToggle, ariaLabel }: {
  values: { value: string; label: string }[]; selected: string[]; onToggle: (value: string) => void; ariaLabel: string;
}): ReactNode {
  return createElement('div', { role: 'group', 'aria-label': ariaLabel, style: inline },
    values.map(option => {
      const active = selected.includes(option.value);
      return createElement('button', {
        key: option.value, type: 'button', className: 'ql-chip',
        'aria-pressed': active,
        style: active ? { borderColor: tokens.accent, color: tokens.accent } : undefined,
        onClick: () => { onToggle(option.value); },
      }, option.label);
    }));
}

/** A neutral empty state. */
export function EmptyState({ text }: { text: string }): ReactNode {
  return createElement('div', { style: { ...metaText, ...tokens.faint, padding: '2px 0' } }, text);
}

/** A key/value line used for project facts. */
export function Fact({ label, value }: { label: string; value: ReactNode }): ReactNode {
  return createElement('div', { style: { display: 'flex', gap: 6, justifyContent: 'space-between', fontSize: tokens.fontSizeSmall } },
    createElement('span', { style: tokens.faint }, label),
    createElement('span', { style: { ...tokens.muted, textAlign: 'right', wordBreak: 'break-all' } }, value));
}
