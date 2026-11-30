import { AnalysisInputs, type AnalysisInputIdentity } from './deep/input.js';
import { contentHash } from '@quallens/contracts';
import { analyzeFreezeEvidence, uniqueFreezeSamples as unique } from './deep/freeze.js';
import type { FreezeFacts } from './freeze.js';
import { freezeIdentity, freezeInstant as instant, isContemporaryFreezeSample, watchdogPair } from './freeze-watchdog.js';

type Comparison = 'stable' | 'changed' | 'unavailable';
type TimedSample = { time: number; sourceAt: string; frames: string[]; line: number };
type Summary = { sampleCount: number; comparison: Comparison };
// Preserve the source timestamp for display; normalized `at` may use a
// synthetic UTC representation when the system clock did not include a zone.
type SampleReference = { at: string; sourceAt: string; line: number; topFrame: string };
export interface FreezeSupplement {
  status: 'missing' | 'already-available' | 'rejected' | 'accepted';
  reason?: 'identity-missing' | 'identity-mismatch' | 'original-identity-conflict' | 'out-of-window' | 'no-target-sample' |
    'sample-conflict' | 'original-sample-conflict' | 'sample-limit' | 'original-sample-limit' |
    'no-new-sample' | 'unreadable' | 'proof-mismatch';
  before: Summary;
  after: Summary;
  input?: AnalysisInputIdentity;
  buildProof?: AnalysisInputIdentity;
  buildId?: string;
  buildOrigin?: 'original-log' | 'issue-package' | 'capture-proof';
  originalSamples?: SampleReference[];
  samples?: SampleReference[];
}

function identity(text: string, bundle?: string, build?: string) {
  const lines = text.split(/\r?\n/);
  return freezeIdentity(lines, watchdogPair(lines), bundle, build);
}
type Stack = ReturnType<typeof analyzeFreezeEvidence>['samples'][number];
function timed(samples: Stack[], at: number): TimedSample[] {
  return samples.flatMap(sample => {
    const time = instant(sample.at);
    return sample.at && isContemporaryFreezeSample(time, at)
      ? [{ time, sourceAt: sample.at, frames: sample.frames, line: sample.line }] : [];
  });
}
function summary(result: ReturnType<typeof unique>): Summary {
  return { sampleCount: result.samples.length, comparison: result.comparison };
}
const reference = (sample: TimedSample): SampleReference =>
  ({ at: new Date(sample.time).toISOString(), sourceAt: sample.sourceAt, line: sample.line, topFrame: sample.frames[0] });

export async function supplementFreeze(input: { projectRoot: string; signal?: AbortSignal; freezeSample?: string; freezeProof?: string },
  original: string, facts: FreezeFacts,
  originalAnalysis: ReturnType<typeof analyzeFreezeEvidence> | undefined,
  issue?: { bundle?: string; build?: string }): Promise<FreezeSupplement> {
  const logIdentity = identity(original);
  const originalIdentity = issue?.bundle || issue?.build ? identity(original, issue.bundle, issue.build) : logIdentity;
  const originalConflict = originalIdentity.conflict || originalAnalysis?.watchdogIdentityConflict ||
    (originalIdentity.tid !== undefined && originalIdentity.tid !== String(facts.targetTid));
  // A parser may pick the first incident header. Its samples are not evidence
  // of a single incident when identity fields also identify a different one.
  const originalLimited = originalAnalysis?.sampleLimitExceeded;
  const beforeSamples = unique(originalConflict || originalLimited ? [] : timed(originalAnalysis?.samples ?? [], instant(facts.at)));
  const before = summary(beforeSamples);
  const originalBuild = originalIdentity.build;
  const recordedBuild: Pick<FreezeSupplement, 'buildId' | 'buildOrigin'> = !originalConflict && originalBuild &&
    /^(?:[a-z0-9][a-z0-9._+-]{0,127}|sha256:[a-f0-9]{64})$/i.test(originalBuild) ?
    { buildId: originalBuild, buildOrigin: logIdentity.build === originalBuild ? 'original-log' : 'issue-package' } : {};
  const originalRefs = !beforeSamples.conflict && beforeSamples.samples.length
    ? { originalSamples: beforeSamples.samples.map(reference) } : {};
  const files = new AnalysisInputs(input.projectRoot, input.signal);
  let sampleFile: AnalysisInputIdentity | undefined;
  let proofFile: AnalysisInputIdentity | undefined;
  let matchedBuildId: string | undefined;
  const reject = (reason: FreezeSupplement['reason']): FreezeSupplement =>
    ({ status: 'rejected', reason, before, after: before, ...originalRefs, ...recordedBuild, input: sampleFile,
      ...(proofFile ? { buildProof: proofFile } : {}),
      ...(matchedBuildId ? { buildId: matchedBuildId, buildOrigin: 'capture-proof' as const } : {}) });
  if (originalConflict) return reject('original-identity-conflict');
  if (originalLimited) return reject('original-sample-limit');
  if (beforeSamples.conflict) return reject('original-sample-conflict');
  let text: string | undefined;
  if (input.freezeSample) {
    try {
      text = await files.text(input.freezeSample, 2 * 1024 * 1024);
      sampleFile = files.identities[0];
    } catch {
      input.signal?.throwIfAborted();
      return reject('unreadable');
    }
  }
  let buildId: string | undefined;
  if (input.freezeProof) {
    try {
      const proofText = await files.text(input.freezeProof, 8 * 1024);
      proofFile = files.identities.at(-1);
      const proof = JSON.parse(proofText) as Record<string, unknown> | null;
      await files.verify();
      // A proof for a single original binds both references to those same bytes.
      const originalHash = contentHash(original);
      if (!proof || Object.keys(proof).sort().join(',') !== 'buildId,faultSha256,sampleSha256,schema' ||
        proof.schema !== 'quallens.freeze-build-proof/1' ||
        typeof proof.buildId !== 'string' ||
        !/^(?:sha256:[a-f0-9]{64}|ql-build-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(proof.buildId) ||
        proof.faultSha256 !== originalHash || proof.sampleSha256 !== (sampleFile?.contentHash ?? originalHash) ||
        issue?.build && issue.build !== proof.buildId) return reject('proof-mismatch');
      buildId = proof.buildId;
    } catch {
      input.signal?.throwIfAborted();
      return reject('proof-mismatch');
    }
  }
  const base = buildId ? identity(original, issue?.bundle, buildId) : originalIdentity;
  if (text === undefined) {
    if (buildId && (base.conflict || !base.process || !base.pid || !facts.targetTid || base.at !== instant(facts.at)))
      return reject('proof-mismatch');
    return { status: before.comparison === 'unavailable' ? 'missing' : 'already-available',
      before, after: before, ...originalRefs, ...recordedBuild,
      ...(buildId ? { buildId, buildOrigin: 'capture-proof' as const, buildProof: proofFile } : {}) };
  }
  const extra = identity(text, undefined, buildId);
  if (base.conflict || extra.conflict) return reject('identity-mismatch');
  // System main-thread incidents can omit a standalone TID field. Apply the
  // same main-PID rule as the original parser, then require actual target frames.
  const extraTid = extra.tid ?? (!extra.hasTid && facts.targetKind === 'main' ? extra.pid : undefined);
  if (!base.process || !base.build || !base.pid || !facts.targetTid || base.at !== instant(facts.at) ||
    !extra.process || !extra.build || !extra.pid || !extraTid || !Number.isFinite(extra.at))
    return reject('identity-missing');
  if (base.process !== extra.process || base.build !== extra.build || base.pid !== extra.pid ||
    String(facts.targetTid) !== extraTid || base.at !== extra.at)
    return reject('identity-mismatch');
  let result: ReturnType<typeof analyzeFreezeEvidence>;
  try { result = analyzeFreezeEvidence(text); } catch { return reject('no-target-sample'); }
  if (result.watchdogIdentityConflict) return reject('identity-mismatch');
  if (result.event !== facts.event || result.target !== `${base.pid}:${facts.targetTid}`) return reject('no-target-sample');
  if (result.sampleLimitExceeded) return reject('sample-limit');
  // A matching build is still useful provenance when the attachment contains no new sample.
  matchedBuildId = buildId;
  const added = timed(result.samples, base.at);
  if (!added.length) return reject(result.samples.length ? 'out-of-window' : 'no-target-sample');
  const combined = unique([...beforeSamples.samples, ...added]);
  if (combined.conflict) return reject('sample-conflict');
  const newSamples = unique(added).samples.filter(sample => !beforeSamples.samples.some(item => item.time === sample.time));
  if (!newSamples.length) return reject('no-new-sample');
  return { status: 'accepted', before, after: summary(combined), ...originalRefs, ...recordedBuild, input: sampleFile,
    ...(buildId ? { buildId, buildOrigin: 'capture-proof' as const, buildProof: proofFile } : {}),
    samples: newSamples.map(reference) };
}
