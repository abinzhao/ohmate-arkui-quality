import { ToolArgsError } from './schema.js';

export function requireCliValue(value: string | undefined, label: string, maxLength: number): string {
  const text = value?.trim();
  if (!text) throw new ToolArgsError([`${label} is required`]);
  if (text.length > maxLength || /[\0\r\n]/.test(text) || text.startsWith('-')) {
    throw new ToolArgsError([`${label} must be a non-flag value of at most ${maxLength} characters`]);
  }
  return text;
}

export function clampInteger(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isInteger(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function queryArguments(args: {
  kind: 'docs' | 'rules';
  action: 'search' | 'catalog' | 'read';
  query?: string;
  id?: string;
  source?: 'builtin' | 'deveco';
  hash?: string;
  startLine?: number;
  endLine?: number;
  offset?: number;
  limit?: number;
}): string[] {
  const source = args.source ?? 'builtin';
  if (args.kind === 'rules') {
    if (args.action === 'catalog') {
      const offset = clampInteger(args.offset, 0, 10000, 0);
      const limit = clampInteger(args.limit, 1, 100, 40);
      return ['rules', 'catalog', '--offset', String(offset), '--limit', String(limit), '--format', 'json'];
    }
    const id = requireCliValue(args.id, 'id', 1024);
    return ['rules', 'read', ...(args.hash === undefined ? [] : ['--hash', requireCliValue(args.hash, 'hash', 128)]),
      '--format', 'json', '--', id];
  }
  if (args.action === 'search') {
    const query = args.query?.trim();
    if (!query) throw new ToolArgsError(['query is required for docs search']);
    if (query.length > 500 || query.includes('\0')) throw new ToolArgsError(['query must be at most 500 characters without NUL']);
    return ['docs', 'search', '--format', 'json', '--', query];
  }
  if (args.action === 'catalog') {
    const offset = clampInteger(args.offset, 0, 12000, 0);
    const limit = clampInteger(args.limit, 1, 100, 40);
    if (source === 'deveco' && (args.offset !== undefined || args.limit !== undefined)) {
      throw new ToolArgsError(['deveco catalog does not support offset/limit']);
    }
    return ['docs', 'catalog', '--source', source, ...(source === 'builtin' ? ['--offset', String(offset), '--limit', String(limit)] : []), '--format', 'json'];
  }
  const id = requireCliValue(args.id, 'id', 1024);
  if (source === 'deveco' && args.hash) throw new ToolArgsError(['deveco read does not support hash']);
  const start = clampInteger(args.startLine, 1, Number.MAX_SAFE_INTEGER, 1);
  const end = clampInteger(args.endLine, start, start + 199, Math.min(start + 119, start + 199));
  return ['docs', 'read', '--source', source,
    ...(source === 'builtin' ? ['--start', String(start), '--end', String(end)] : []),
    ...(args.hash === undefined ? [] : ['--hash', requireCliValue(args.hash, 'hash', 128)]), '--format', 'json', '--', id];
}
