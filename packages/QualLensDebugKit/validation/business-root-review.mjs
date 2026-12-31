const nonempty = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

/** 复核者将候选实际给出的业务解释归一化；本函数不接收预期答案。 */
export function reviewedCrashObservation(run, claim, context) {
  if (claim === undefined) return undefined;
  const data = run?.data, answer = data?.ai?.output;
  const reviewed = Date.parse(claim?.reviewedAt), finished = Date.parse(run?.finishedAt);
  const latest = Date.parse(context.evaluatedAt), ids = claim?.evidenceIds;
  if (run?.taskType !== 'crash' || run.status !== 'completed' || data?.ai?.status !== 'completed' ||
    !nonempty(claim?.reviewerId, 2000) || !context.reviewerIds.includes(claim.reviewerId) ||
    context.authorIds.includes(claim.reviewerId) || !Number.isFinite(reviewed) || !Number.isFinite(finished) ||
    !Number.isFinite(latest) || reviewed < finished || reviewed > latest ||
    !digest(claim.runHash) || claim.runHash !== context.runHash ||
    !digest(claim.incidentHash) || claim.incidentHash !== data?.importIdentity?.contentHash ||
    !nonempty(claim.responsibility, 2000) || !nonempty(claim.trigger, 2000) || !nonempty(claim.quote, 4000) ||
    !['app', 'mixed', 'system'].includes(answer?.diagnosis?.responsibility) ||
    typeof answer.explanation !== 'string' || !answer.explanation.includes(claim.quote) ||
    !Array.isArray(ids) || !ids.length || ids.length > 1000 || new Set(ids).size !== ids.length ||
    !Array.isArray(answer.evidenceIds) || !Array.isArray(run.evidence) ||
    !ids.every(id => nonempty(id, 2000) && answer.evidenceIds.includes(id) &&
      run.evidence.some(e => e.id === id && e.inputHash === run.inputHash && digest(e.contentHash) && !e.missing?.length))) {
    throw Error('EVALUATION_BUSINESS_READOUT');
  }
  return { incidentHash: claim.incidentHash,
    rootCause: {responsibility: claim.responsibility, trigger: claim.trigger, evidenceIds: ids} };
}
