import { createElement as h, useState, type ReactNode } from 'react';
import { arkTsTokens } from '../../../core/src/syntax.js';
import type { Translate } from './locale.js';
import { copyText } from './receipt.js';

const labels: Record<string, string> = {
  ets: 'ArkTS', arkts: 'ArkTS', ts: 'TypeScript', typescript: 'TypeScript', js: 'JavaScript', javascript: 'JavaScript',
  json: 'JSON', json5: 'JSON5', sh: 'Shell', bash: 'Shell', zsh: 'Shell', shell: 'Shell', diff: 'Diff', patch: 'Diff',
};
const highlighted = new Set(['ArkTS', 'TypeScript', 'JavaScript', 'JSON', 'JSON5']);

export function CopyButton({ text, t }: { text: string; t: Translate }): ReactNode {
  const [receipt, setReceipt] = useState('');
  return h('span', { className: 'ql-copy' },
    h('button', { type: 'button', className: 'ql-btn ql-btn-sm', onClick: async () => setReceipt(t(await copyText(text))) }, t('common.copy')),
    h('span', { role: 'status', className: 'ql-meta ql-wrap' }, receipt));
}

export function CodeBlock({ source, language, closed, t }: { source: string; language: string; closed: boolean; t: Translate }): ReactNode {
  const [wrap, setWrap] = useState(false);
  const syntax = Object.hasOwn(labels, language) ? labels[language] : '';
  const label = syntax || language.slice(0, 40);
  const content = highlighted.has(syntax)
    ? Array.from(arkTsTokens(source), ({ text, kind }, key) => kind ? h('span', { key, className: `ql-tok-${kind}` }, text) : text)
    : syntax === 'Diff' ? source.split('\n').map((line, key, all) => {
      const kind = /^(?:\+\+\+|---|@@)/.test(line) ? 'hunk' : line.startsWith('+') ? 'add' : line.startsWith('-') ? 'remove' : 'context';
      return h('span', { key, className: `ql-diff-${kind}` }, line, key < all.length - 1 ? '\n' : '');
    }) : source;
  return h('div', { className: 'ql-code' },
    h('div', { className: 'ql-code-head' }, h('span', null, label || t('reading.text')),
      !closed ? h('span', null, t('reading.unclosed')) : null, h(CopyButton, { text: source, t }),
      h('button', { type: 'button', className: 'ql-btn ql-btn-sm', 'aria-pressed': wrap, onClick: () => setWrap(prev => !prev) }, t('reading.wrap'))),
    h('pre', { className: `ql-mono${wrap ? ' ql-soft-wrap' : ''}`, tabIndex: 0, dir: 'ltr' }, h('code', null, content)));
}

function inline(value: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /`([^`]+)`|\*\*(.+?)\*\*|\*([^*]+)\*|!?\[([^\]]*)\]\(([^\s)]+)\)/g;
  let offset = 0;
  for (const match of value.matchAll(pattern)) {
    nodes.push(value.slice(offset, match.index));
    const key = match.index;
    if (match[1]) nodes.push(h('code', { key }, match[1]));
    else if (match[2]) nodes.push(h('strong', { key }, match[2]));
    else if (match[3]) nodes.push(h('em', { key }, match[3]));
    else nodes.push(match[4]);
    offset = key + match[0].length;
  }
  nodes.push(value.slice(offset));
  return nodes;
}

/** Bounded reader for extension-owned text. Raw HTML, images and link destinations stay inert. */
export function MarkdownReading({ text, t }: { text: string; t: Translate }): ReactNode {
  const limit = 32_000;
  const lines = text.slice(0, limit).replace(/\r\n/g, '\n').split('\n');
  const fence = /^\s*(`{3,}|~{3,})(.*)$/;
  const heading = /^(#{1,6})\s+(.+)$/;
  const item = /^(\s*)(?:([-+*])|\d+[.)])\s+(.+)$/;
  const splitRow = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
  const table = (index: number) => {
    if (!lines[index].includes('|') || index + 1 >= lines.length) return false;
    const separator = splitRow(lines[index + 1]);
    return separator.length === splitRow(lines[index]).length && separator.every(cell => /^:?-{3,}:?$/.test(cell));
  };
  const list = (start: number, first: RegExpMatchArray): { node: ReactNode; next: number } => {
    const indentOf = (match: RegExpMatchArray) => Math.min(match[1].length, 24);
    const indent = indentOf(first), unordered = Boolean(first[2]);
    const entries: ReactNode[] = [];
    let i = start;
    while (i < lines.length) {
      const match = lines[i].match(item);
      if (!match || indentOf(match) !== indent || Boolean(match[2]) !== unordered) break;
      const key = i++;
      const children = inline(match[3].replace(/^\[ \] /, '☐ ').replace(/^\[[xX]\] /, '☑ '));
      while (i < lines.length) {
        const next = lines[i].match(item);
        if (!next || indentOf(next) <= indent) break;
        const nested = list(i, next);
        children.push(nested.node);
        i = nested.next;
      }
      entries.push(h('li', { key }, children));
    }
    return { node: h(unordered ? 'ul' : 'ol', { key: start }, entries), next: i };
  };
  const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length;) {
    const key = i;
    const line = lines[i++];
    if (!line.trim()) continue;
    const start = line.match(fence);
    const title = line.match(heading);
    const first = line.match(item);
    if (start) {
      const source: string[] = [];
      let closed = false;
      while (i < lines.length) {
        const next = lines[i++], end = next.match(fence);
        if (end && end[1][0] === start[1][0] && end[1].length >= start[1].length && !end[2].trim()) {
          closed = true; break;
        }
        source.push(next);
      }
      blocks.push(h(CodeBlock, { key, source: source.join('\n'), language: start[2].trim().split(/\s+/)[0].toLowerCase(), closed, t }));
    } else if (title) {
      blocks.push(h(`h${title[1].length}`, { key }, inline(title[2])));
    } else if (table(key)) {
      const header = splitRow(line), rows: ReactNode[] = [];
      i++;
      while (i < lines.length && lines[i].includes('|') && !fence.test(lines[i])) {
        const row = splitRow(lines[i]);
        rows.push(h('tr', { key: i++ }, header.map((_, col) => h('td', { key: col }, inline(row[col] ?? '')))));
      }
      blocks.push(h('div', { key, className: 'ql-table-scroll', tabIndex: 0 },
        h('table', null, h('thead', null, h('tr', null, header.map((cell, key) => h('th', { key, scope: 'col' }, inline(cell))))), h('tbody', null, rows))));
    } else if (first) {
      const nested = list(key, first);
      blocks.push(nested.node);
      i = nested.next;
    } else if (line.startsWith('>')) {
      const quote = [line.replace(/^>\s?/, '')];
      while (i < lines.length && lines[i].startsWith('>')) quote.push(lines[i++].replace(/^>\s?/, ''));
      blocks.push(h('blockquote', { key }, inline(quote.join('\n'))));
    } else {
      const paragraph = [line];
      while (i < lines.length && lines[i].trim() && !fence.test(lines[i]) &&
        !heading.test(lines[i]) && !item.test(lines[i]) && !lines[i].startsWith('>') && !table(i)) paragraph.push(lines[i++]);
      blocks.push(h('p', { key }, inline(paragraph.join('\n'))));
    }
  }
  return h('article', { className: 'ql-reading', dir: 'auto' }, ...blocks,
    text.length > limit ? h('p', { className: 'ql-meta' }, t('card.truncated')) : null);
}
