import type { Finding } from '@quallens/contracts';

interface ScanAction {
  primaryFindingId: string;
  findingIds: string[];
}

/** Partition the published findings, not their evidence. Unrelated rules at the same offset remain separate. */
export function scanActionSummary(findings: readonly Finding[]) {
  const groups: ScanAction[] = [], serialization = new Map<string, ScanAction>();
  for (const f of findings) {
    const specific = f.ruleId === 'ARKUI-KEY-SERIALIZATION';
    if (f.provenance !== 'official' && (specific || f.ruleId === 'ARKUI-RENDER-SERIALIZATION') &&
      f.range.end > f.range.start) {
      const site = JSON.stringify([f.file, f.range.start, f.range.end]);
      const group = serialization.get(site);
      if (group) {
        group.findingIds.push(f.id);
        if (specific) group.primaryFindingId = f.id;
        continue;
      }
      const first = { primaryFindingId: f.id, findingIds: [f.id] };
      serialization.set(site, first);
      groups.push(first);
    } else groups.push({ primaryFindingId: f.id, findingIds: [f.id] });
  }
  return { rawFindingCount: findings.length, actionCount: groups.length, groups };
}
