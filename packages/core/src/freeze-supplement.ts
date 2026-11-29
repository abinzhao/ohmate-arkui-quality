import { AnalysisInputs, type AnalysisInputIdentity } from './deep/input.js';
import { analyzeFreeze, freezeFrameKey } from './deep/freeze.js';
import type { FreezeFacts } from './freeze.js';

type Comparison = 'stable' | 'changed' | 'unavailable';
type TimedSample = { time: number; frames: string[]; line: number };
type Summary = { sampleCount: number; comparison: Comparison };
export interface FreezeSupplement {
  status: 'missing' | 'already-available' | 'rejected' | 'accepted';
  reason?: 'identity-missing' | 'identity-mismatch' | 'out-of-window' | 'no-target-sample' |
    'sample-conflict' | 'no-new-sample' | 'unreadable';
  before: Summary;
  after: Summary;
  input?: AnalysisInputIdentity;
  samples?: { at: string; line: number; topFrame: string }[];
}

// Stack catchers commonly omit a zone. Interpret both sources on the same wall clock,
// independent of the analysis machine's locale; a supplied offset is respected.
function instant(value?: string): number {
  if (!value) return NaN;
  if (/^\d{13}$/.test(value)) return Number(value);
  const time = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d{1,3})?(Z|[+-]\d{2}:?\d{2})?$/.exec(value);
  if (!time || new Date(`${time[1]}T00:00:00Z`).toJSON()?.slice(0, 10) !== time[1] ||
    time[2] >= '24:00:00') return NaN;
  return Date.parse(`${time[1]}T${time[2]}${time[3] ?? ''}${time[4] ?? 'Z'}`);
}
function identity(text: string, bundle?: string, build?: string) {
  const lines = text.split(/\r?\n/);
  const fields = (labels: RegExp, fallback?: string) => {
    const values = new Set<string>();
    if (fallback) values.add(fallback);
    for (const line of lines) {
      const match = labels.exec(line);
      if (match) values.add(match[1].trim());
    }
    const value = values.size === 1 ? values.values().next().value : undefined;
    return value && !/^(?:unknown|unverified|none|null|n\/a|[-?]+|未知|未核验)$/i.test(value) ? value : undefined;
  };
  // A bundle can identify the main process when no explicit process name is present.
  // Never drop a reported :subprocess suffix.
  const packageId = fields(/^\s*(?:Package name|Bundle name)\s*:\s*(.+)$/i, bundle);
  const reportedProcess = fields(/^\s*Process name\s*:\s*(.+)$/i);
  const process = packageId && reportedProcess && reportedProcess !== packageId &&
    (packageId.includes(':') || reportedProcess.split(':')[0] !== packageId)
    ? undefined : reportedProcess ??
    (!/^\s*Process name\s*:/im.test(text) ? packageId : undefined);
  const buildId = fields(/^\s*(?:Build|Build identity)\s*:\s*(.+)$/i, build);
  const pid = fields(/^\s*Pid\s*:\s*(\d+)\s*$/i);
  const tid = fields(/^\s*Tid\s*:\s*(\d+)\s*$/i);
  // Timestamp can also introduce a stack snapshot, so it cannot supply the incident
  // time when an explicitly labelled fault time is present.
  const at = /^\s*Fault time\s*:/im.test(text) ? fields(/^\s*Fault time\s*:\s*(.+)$/i) : undefined;
  return { process, build: buildId, pid, tid, at: instant(at) };
}
type Stack = ReturnType<typeof analyzeFreeze>['samples'][number];
function timed(samples: Stack[], at: number): TimedSample[] {
  return samples.flatMap(sample => {
    const time = instant(sample.at);
    return Number.isFinite(time) && Math.abs(time - at) <= 30_000
      ? [{ time, frames: sample.frames, line: sample.line }] : [];
  });
}
const signature = (sample: TimedSample) => sample.frames.map(freezeFrameKey).join('\n');
function unique(samples: TimedSample[]) {
  const times = new Map<number, TimedSample>();
  let conflict = false;
  for (const sample of samples) {
    const previous = times.get(sample.time);
    if (previous && signature(previous) !== signature(sample)) conflict = true;
    else times.set(sample.time, sample);
  }
  return { samples: [...times.values()].sort((a, b) => a.time - b.time), conflict };
}
function summary(result: ReturnType<typeof unique>): Summary {
  const samples = result.samples;
  return { sampleCount: samples.length, comparison: result.conflict || samples.length < 2 ? 'unavailable' :
    samples.every(sample => signature(sample) === signature(samples[0])) ? 'stable' : 'changed' };
}

export async function supplementFreeze(input: { projectRoot: string; signal?: AbortSignal; freezeSample?: string },
  original: string, facts: FreezeFacts,
  originalSamples: Stack[], issue?: { bundle?: string; build?: string }): Promise<FreezeSupplement> {
  const beforeSamples = unique(timed(originalSamples, instant(facts.at))), before = summary(beforeSamples);
  const files = new AnalysisInputs(input.projectRoot, input.signal);
  const reject = (reason: FreezeSupplement['reason']): FreezeSupplement =>
    ({ status: 'rejected', reason, before, after: before, input: files.identities[0] });
  if (!input.freezeSample) return { status: before.comparison === 'unavailable' ? 'missing' : 'already-available', before, after: before };
  let text: string;
  try { text = await files.text(input.freezeSample, 2 * 1024 * 1024); }
  catch {
    input.signal?.throwIfAborted();
    return reject('unreadable');
  }
  const base = identity(original, issue?.bundle, issue?.build), extra = identity(text);
  if (!base.process || !base.build || !base.pid || !facts.targetTid || base.at !== instant(facts.at) ||
    !extra.process || !extra.build || !extra.pid || !extra.tid || !Number.isFinite(extra.at))
    return reject('identity-missing');
  if (base.process !== extra.process || base.build !== extra.build || base.pid !== extra.pid ||
    String(facts.targetTid) !== extra.tid || base.at !== extra.at)
    return reject('identity-mismatch');
  let result: ReturnType<typeof analyzeFreeze>;
  try { result = analyzeFreeze(text); } catch { return reject('no-target-sample'); }
  if (result.event !== facts.event || result.target !== `${base.pid}:${facts.targetTid}` ||
    result.missing.some(note => /超过(?:512份|128层)/.test(note))) return reject('no-target-sample');
  const added = timed(result.samples, base.at);
  if (!added.length) return reject(result.samples.length ? 'out-of-window' : 'no-target-sample');
  const combined = unique([...beforeSamples.samples, ...added]);
  if (beforeSamples.conflict || combined.conflict) return reject('sample-conflict');
  const newSamples = unique(added).samples.filter(sample => !beforeSamples.samples.some(item => item.time === sample.time));
  if (!newSamples.length) return reject('no-new-sample');
  return { status: 'accepted', before, after: summary(combined), input: files.identities[0],
    samples: newSamples.map(sample => ({ at: new Date(sample.time).toISOString(), line: sample.line, topFrame: sample.frames[0] })) };
}
