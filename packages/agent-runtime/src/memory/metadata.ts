import { contentHash } from '@quallens/contracts';

export type ContextKind = 'memory' | 'rules';
export interface ContextMetadata {
  schemaVersion: 1; version: number; scope: string; origin: 'legacy-user' | 'user' | 'candidate';
  contentHash: string; sourceRunIds: string[]; sourceHashes: Record<string, string>;
  createdAt: string; updatedAt: string; validFor: { sdkHash: string; rulesHash: string };
  status: 'active' | 'needs-review';
}
export interface ContextSetting { text: string; enabled: boolean; metadata?: ContextMetadata }
export interface MemoryEnvironment {
  scope: string; sdkHash: string; rulesHash: string; sourceHashes: Record<string, string>;
}
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
/** Keep this validator independent of storage; caller-supplied metadata never grants provenance. */
export function validateContextMetadata(value: unknown): ContextMetadata {
  const v = value as ContextMetadata;
  if (!v || typeof v !== 'object' || Array.isArray(v) ||
    Object.keys(v).some(k => !['schemaVersion', 'version', 'scope', 'origin', 'contentHash', 'sourceRunIds',
      'sourceHashes', 'createdAt', 'updatedAt', 'validFor', 'status'].includes(k)) ||
    v.schemaVersion !== 1 || !Number.isSafeInteger(v.version) || v.version < 1 ||
    !hash(v.scope) || !hash(v.contentHash) || !['legacy-user', 'user', 'candidate'].includes(v.origin) ||
    !['active', 'needs-review'].includes(v.status) || !Array.isArray(v.sourceRunIds) || v.sourceRunIds.length > 32 ||
    v.sourceRunIds.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(id)) ||
    new Set(v.sourceRunIds).size !== v.sourceRunIds.length ||
    !v.sourceHashes || typeof v.sourceHashes !== 'object' || Array.isArray(v.sourceHashes) ||
    Object.keys(v.sourceHashes).length > 64 || Object.entries(v.sourceHashes).some(([file, h]) =>
      !file || file.length > 1024 || !hash(h)) ||
    !v.validFor || typeof v.validFor !== 'object' ||
    Object.keys(v.validFor).some(k => !['sdkHash', 'rulesHash'].includes(k)) ||
    !hash(v.validFor.sdkHash) || !hash(v.validFor.rulesHash) ||
    [v.createdAt, v.updatedAt].some(t => typeof t !== 'string' || !/^\d{4}-\d\d-\d\dT/.test(t) || !Number.isFinite(Date.parse(t))) ||
    Date.parse(v.updatedAt) < Date.parse(v.createdAt)) throw Error('CONTEXT_METADATA');
  return structuredClone(v);
}
/** Reject new credentials, contact details and device identifiers; old user text remains in its original store. */
export function privateContext(text: string): boolean {
  return /-----BEGIN [^-]*(?:PRIVATE KEY|CERTIFICATE)-----|\bsk-[A-Za-z0-9_-]{16,}\b|\b(?:Bearer|Basic)\s+\S+/i.test(text) ||
    /(?:password|passwd|token|secret|api[_-]?key|authorization|cookie|imei|imsi|udid|serial(?:number)?|device[_ -]?id)\s*["']?\s*[:=：]\s*["']?[^\s"']+/i.test(text) ||
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|\b1[3-9]\d{9}\b/i.test(text);
}
export function contextReasons(value: ContextSetting, environment: MemoryEnvironment): string[] {
  const m = value.metadata, reasons: string[] = [];
  if (!m) return value.text ? ['metadata'] : [];
  if (m.scope !== environment.scope) reasons.push('scope');
  if (m.contentHash !== contentHash(value.text)) reasons.push('content');
  if (m.validFor.sdkHash !== environment.sdkHash) reasons.push('sdk');
  if (m.validFor.rulesHash !== environment.rulesHash) reasons.push('rules');
  if (m.status === 'needs-review') reasons.push('review');
  if (privateContext(value.text)) reasons.push('private');
  for (const [file, expected] of Object.entries(m.sourceHashes))
    if (environment.sourceHashes[file] !== expected) reasons.push(`source:${file}`);
  return reasons;
}
export function contextMetadata(value: ContextSetting, environment: MemoryEnvironment,
  origin: ContextMetadata['origin'], previous?: ContextMetadata): ContextMetadata {
  const now = new Date().toISOString();
  return { schemaVersion: 1, version: (previous?.version ?? 0) + 1, scope: environment.scope, origin,
    contentHash: contentHash(value.text), sourceRunIds: [], sourceHashes: { ...environment.sourceHashes },
    createdAt: previous?.createdAt ?? now, updatedAt: now,
    validFor: { sdkHash: environment.sdkHash, rulesHash: environment.rulesHash },
    status: privateContext(value.text) ? 'needs-review' : 'active' };
}
