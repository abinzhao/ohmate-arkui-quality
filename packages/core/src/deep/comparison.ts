import { contentHash } from '@quallens/contracts';

export interface CaptureComparison {
  status: 'matched' | 'mismatch' | 'unverified';
  basis: 'caller-manifest'; reasons: string[]; conditions: string[];
  declaredRefreshRateHz?: number;
}
/** Compares caller declarations and byte identities, not device authenticity or causal equivalence. */
export function compareCaptures(operation: 'fd' | 'heap' | 'trace', current: string, baseline: string, identity?: string): CaptureComparison {
  if (identity === undefined) return { status: 'unverified', basis: 'caller-manifest', conditions: [],
    reasons: ['未提供采集条件清单；前后差异仅作描述统计，不能判断变差或改善'] };
  const value = JSON.parse(identity);
  const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!object(value) || value.schema !== 'quallens.capture-comparison/1' ||
    !['same-build', 'version-comparison'].includes(String(value.mode)) || !object(value.current) || !object(value.baseline))
    throw Error('CAPTURE_IDENTITY: 无效采集条件清单');
  const now = value.current, before = value.baseline;
  if (now.inputHash !== contentHash(current) || before.inputHash !== contentHash(baseline))
    throw Error('CAPTURE_IDENTITY: 清单与输入文件hash不一致');
  const conditions = ['deviceProfile', 'osVersion', 'scenario', 'captureConfig', 'durationMs',
    ...(operation === 'trace' ? ['refreshRateHz'] : operation === 'heap' ? ['gcPolicy'] : ['processSession'])];
  const numeric = ['durationMs', 'refreshRateHz'];
  for (const record of [now, before]) for (const field of [...conditions, 'buildId']) {
    const entry = record[field];
    if (numeric.includes(field) ? typeof entry !== 'number' || !Number.isFinite(entry) || entry <= 0 :
      typeof entry !== 'string' || !entry.trim() || entry.length > 256) throw Error(`CAPTURE_IDENTITY: ${field}缺失或无效`);
  }
  const reasons = conditions.filter(field => now[field] !== before[field]).map(field => `采集条件不一致：${field}`);
  if (value.mode === 'same-build' && now.buildId !== before.buildId) reasons.push('同构建对比的buildId不一致');
  return { status: reasons.length ? 'mismatch' : 'matched', basis: 'caller-manifest', reasons, conditions,
    ...(operation === 'trace' ? { declaredRefreshRateHz: now.refreshRateHz as number } : {}) };
}
