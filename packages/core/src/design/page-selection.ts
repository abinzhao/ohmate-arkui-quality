import type { DesignPage, DesignPageSelection } from './design-types.js';

export type PageCandidate = Pick<DesignPage, 'module' | 'route' | 'file' | 'source' | 'container' | 'component'>;
const PAGE_LIMIT = 64;

/** Module-relative routes can match in several modules; a project-relative file selects just that page. */
export function selectDesignPages(candidates: PageCandidate[], selectors: string[] | undefined) {
  const unique = new Map<string, PageCandidate>();
  for (const candidate of candidates) {
    const key = candidate.container === 'destination' && candidate.source !== 'route' ? candidate.file + ':' + candidate.route : candidate.file;
    if (unique.get(key)?.source !== 'route') unique.set(key, candidate);
  }
  const requested = selectors === undefined ? undefined : [...new Set(selectors.map(value => value.trim()))];
  const found = new Set<string>();
  const matches = [...unique.values()].filter(page => {
    if (!requested) return true;
    const prefix = page.module + '/src/main/ets/';
    const pathRoute = page.file.startsWith(prefix) ? page.file.slice(prefix.length, -'.ets'.length) : undefined;
    const names = requested.filter(value => value === page.file || value === page.route ||
      value === page.route.split('/').at(-1) || page.source !== 'destination' && page.source !== 'router-map' && value === pathRoute);
    for (const name of names) found.add(name);
    return names.length > 0;
  });
  const selected = matches.slice(0, PAGE_LIMIT);
  const selection: DesignPageSelection = { ...(requested ? { requested } : {}), matched: selected.map(page => page.file),
    unmatched: requested?.filter(name => !found.has(name)) ?? [],
    ...(matches.length > PAGE_LIMIT ? { omitted: matches.length - PAGE_LIMIT } : {}) };
  return { selected, selection };
}
