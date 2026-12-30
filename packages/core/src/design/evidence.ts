import { platformDesignDevice, type DesignEvidenceEntry, type DesignEvidenceFile } from './design-types.js';

export const MAX_EVIDENCE_ENTRIES = 200;
export const MAX_EVIDENCE_BYTES = 512 * 1024;
const ID = /^(?:DESIGN|VERIFY)-[A-Z0-9-]{3,64}$/;
const LEVELS = ['static', 'compile', 'runtime', 'device', 'cross-device'] as const;
const RANK = { failed: 2, unverified: 1, passed: 0 } as const;
const text = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/** Missing identity in a v1 receipt stays missing; never infer it from today's project. */
export function normalizeDesignEvidence(value: unknown): DesignEvidenceFile {
  const item = record(value);
  if (!item || item.schema !== 'quallens.design-evidence/1.0')
    throw Error('DESIGN_EVIDENCE: 需要 schema quallens.design-evidence/1.0');
  if (!Array.isArray(item.entries) || item.entries.length > MAX_EVIDENCE_ENTRIES)
    throw Error(`DESIGN_EVIDENCE: entries 必须是不超过 ${MAX_EVIDENCE_ENTRIES} 条的数组`);
  const entries = item.entries.map((raw): DesignEvidenceEntry => {
    const entry = record(raw);
    const id = text(entry?.id);
    if (!ID.test(id)) throw Error(`DESIGN_EVIDENCE: 非法检查项 ${id || '(空)'}`);
    const level = LEVELS.find(level => level === entry?.level);
    if (!level) throw Error(`DESIGN_EVIDENCE: ${id} 的 level 必须是 ${LEVELS.join('/')}`);
    const conclusion = text(entry?.conclusion);
    if (conclusion !== 'passed' && conclusion !== 'failed' && conclusion !== 'unverified')
      throw Error(`DESIGN_EVIDENCE: ${id} 的 conclusion 必须是 passed/failed/unverified`);
    const device = text(entry?.device), command = text(entry?.command), note = text(entry?.note), recordedAt = text(entry?.recordedAt);
    if (recordedAt && Number.isNaN(Date.parse(recordedAt))) throw Error(`DESIGN_EVIDENCE: ${id} 的 recordedAt 必须是 ISO 时间`);
    const rawType = text(entry?.deviceType), deviceType = platformDesignDevice(rawType);
    if (rawType && !deviceType) throw Error(`DESIGN_EVIDENCE: ${id} 的 deviceType 不受支持`);
    const sourceHash = text(entry?.sourceHash), contractHash = text(entry?.contractHash), pageScopeHash = text(entry?.pageScopeHash);
    if ([sourceHash, contractHash, pageScopeHash].some(hash => hash && !/^[a-f0-9]{64}$/.test(hash)))
      throw Error(`DESIGN_EVIDENCE: ${id} 的输入指纹无效`);
    return { id, level, conclusion,
      ...(device ? { device: device.slice(0, 120) } : {}), ...(command ? { command: command.slice(0, 240) } : {}),
      ...(note ? { note: note.slice(0, 400) } : {}), ...(recordedAt ? { recordedAt } : {}), ...(deviceType ? { deviceType } : {}),
      ...(sourceHash ? { sourceHash } : {}), ...(contractHash ? { contractHash } : {}), ...(pageScopeHash ? { pageScopeHash } : {}),
      ...(entry?.theme === 'light' || entry?.theme === 'dark' ? { theme: entry.theme } : {}),
      ...(text(entry?.state) ? { state: text(entry?.state).slice(0, 80) } : {}) };
  });
  const projectId = text(item.projectId);
  return { schema: 'quallens.design-evidence/1.0', ...(projectId ? { projectId } : {}), entries };
}

function observationKey(entry: DesignEvidenceEntry): string {
  return JSON.stringify([entry.id, entry.sourceHash, entry.contractHash, entry.deviceType, entry.device, entry.state, entry.theme, entry.pageScopeHash]);
}

/** Most recent wins only within the same observation; at the same instant never promote a weaker verdict. */
export function mergeDesignEvidence(existing: DesignEvidenceEntry[] | undefined, next: DesignEvidenceEntry[]): DesignEvidenceEntry[] {
  const merged = new Map<string, DesignEvidenceEntry>();
  for (const batch of [existing ?? [], next]) {
    const { entries } = normalizeDesignEvidence({ schema: 'quallens.design-evidence/1.0', entries: batch });
    for (const entry of entries) {
      const key = observationKey(entry), previous = merged.get(key);
      const time = entry.recordedAt ? Date.parse(entry.recordedAt) : -Infinity;
      const prior = previous?.recordedAt ? Date.parse(previous.recordedAt) : -Infinity;
      if (!previous || time > prior || (time === prior && RANK[entry.conclusion] >= RANK[previous.conclusion]))
        merged.set(key, entry);
      if (merged.size > MAX_EVIDENCE_ENTRIES)
        throw Error(`DESIGN_EVIDENCE: 合并后超过 ${MAX_EVIDENCE_ENTRIES} 个观测条件，未替换已有证据`);
    }
  }
  return [...merged.values()].sort((a, b) => a.id.localeCompare(b.id));
}
