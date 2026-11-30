import { AnalysisInputs, type AnalysisInputIdentity } from './deep/input.js';

const digest = /^[a-f0-9]{64}$/;
const roles = ['original-trigger', 'normal', 'negative'] as const;
type RetestRole = typeof roles[number];
export type DeviceRetest =
  | { status: 'rejected'; reason: 'unsupported' | 'identity-mismatch' | 'incomplete' }
  | { status: 'attached'; outcome: 'reported-pass' | 'reported-failure'; candidateBuildId: string;
      window: { start: string; end: string }; newFaults: number; inputs: AnalysisInputIdentity[] };

interface RetestInput {
  schema?: unknown; faultSha256?: unknown; modeId?: unknown; candidateBuildId?: unknown;
  originalInputSha256?: unknown; replayInputSha256?: unknown;
  window?: { start?: unknown; end?: unknown }; newFaults?: unknown;
  checks?: { role?: unknown; outcome?: unknown; path?: unknown; sha256?: unknown }[];
}

/** Bind a caller's device evidence to this fault, without independently attesting its result. */
export async function deviceRetest(root: string, receipt: string, faultHash: string,
  modeId: string | undefined, signal?: AbortSignal): Promise<DeviceRetest> {
  if (!modeId) return { status: 'rejected', reason: 'unsupported' };
  const files = new AnalysisInputs(root, signal);
  try {
    const value = JSON.parse(await files.text(receipt, 16 * 1024)) as RetestInput | null;
    if (!value || value.schema !== 'quallens.device-retest/1') return { status: 'rejected', reason: 'incomplete' };
    if (value.faultSha256 !== faultHash || value.modeId !== modeId ||
      typeof value.originalInputSha256 !== 'string' || !digest.test(value.originalInputSha256) ||
      value.originalInputSha256 !== value.replayInputSha256)
      return { status: 'rejected', reason: 'identity-mismatch' };
    const { candidateBuildId, newFaults, checks } = value, { start, end } = value.window ?? {};
    const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
    const validTime = (time: string) => utc.test(time) && Number.isFinite(Date.parse(time)) &&
      new Date(time).toISOString() === (time.length === 20 ? time.replace('Z', '.000Z') : time);
    if (typeof candidateBuildId !== 'string' || !/^(?:sha256:[a-f0-9]{64}|ql-build-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(candidateBuildId) ||
      typeof start !== 'string' || typeof end !== 'string' || !validTime(start) || !validTime(end) || Date.parse(start) >= Date.parse(end) ||
      typeof newFaults !== 'number' || !Number.isSafeInteger(newFaults) || newFaults < 0 ||
      !Array.isArray(checks) || checks.length !== roles.length)
      return { status: 'rejected', reason: 'incomplete' };
    const seen = new Set<RetestRole>(), paths = new Set([receipt]);
    let passed = newFaults === 0;
    for (const check of checks) {
      if (!check || !roles.includes(check.role as RetestRole) || seen.has(check.role as RetestRole) ||
        !['pass', 'fail'].includes(String(check.outcome)) || typeof check.path !== 'string' || paths.has(check.path) ||
        typeof check.sha256 !== 'string' || !digest.test(check.sha256))
        return { status: 'rejected', reason: 'incomplete' };
      seen.add(check.role as RetestRole); paths.add(check.path);
      await files.read(check.path, 2 * 1024 * 1024);
      if (files.identities.at(-1)?.contentHash !== check.sha256)
        return { status: 'rejected', reason: 'identity-mismatch' };
      passed &&= check.outcome === 'pass';
    }
    await files.verify();
    return { status: 'attached', outcome: passed ? 'reported-pass' : 'reported-failure',
      candidateBuildId, window: { start, end }, newFaults, inputs: files.identities };
  } catch {
    signal?.throwIfAborted();
    return { status: 'rejected', reason: 'incomplete' };
  }
}
