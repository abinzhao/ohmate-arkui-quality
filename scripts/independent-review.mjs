import fs from 'node:fs';
import path from 'node:path';
import { createHash, createPublicKey, verify } from 'node:crypto';
export const ROLES = ['arkui', 'crash', 'harmony'];
const hash = value => createHash('sha256').update(value).digest('hex');
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const present = value => typeof value === 'string' && !!value.trim();
function stable(value, compare = (a, b) => a.localeCompare(b)) {
  if (Array.isArray(value)) return value.map(item => stable(item, compare));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .sort(([a], [b]) => compare(a, b)).map(([key, item]) => [key, stable(item, compare)]));
  return value;
}
export const stableHash = value => hash(JSON.stringify(stable(value)));
export function reviewerMessage(record) {
  const { signature: _signature, ...body } = record;
  return Buffer.from('quallens.independent-review-ed25519/1\n' +
    JSON.stringify(stable(body, (a, b) => a < b ? -1 : a > b ? 1 : 0)), 'utf8');
}
export function verifyReviewerSignature(record, trust) {
  if (record?.reviewMode !== 'independent' || trust?.schemaVersion !== 'quallens.reviewer-trust/1' ||
    !Array.isArray(trust.reviewers) || trust.reviewers.length > 50 ||
    !/^ed25519:[A-Za-z0-9+/]{86}==$/.test(record.signature ?? '')) return false;
  const matches = trust.reviewers.filter(item => item?.id === record.reviewerId);
  if (matches.length !== 1 || typeof matches[0].publicKey !== 'string' ||
    !/^-----BEGIN PUBLIC KEY-----[\s\S]{1,256}-----END PUBLIC KEY-----\s*$/.test(matches[0].publicKey)) return false;
  try {
    const key = createPublicKey(matches[0].publicKey);
    return key.asymmetricKeyType === 'ed25519' &&
      verify(null, reviewerMessage(record), key, Buffer.from(record.signature.slice(8), 'base64'));
  } catch { return false; }
}
export function reviewTruthHash(suite) {
  return stableHash(ROLES.map(role => ({ role, denominatorHash: suite.datasets?.[role]?.denominatorHash,
    truths: (suite.datasets?.[role]?.cases ?? []).map(c => ({ id: c.id, truthHash: c.provenance?.truthHash })) })));
}
export function privateJson(file) {
  const absolute = path.resolve(file);
  let current = path.parse(absolute).root;
  for (const part of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) throw Error('REVIEW_SYMLINK');
  }
  const stat = fs.statSync(absolute);
  if (!stat.isFile() || stat.size > 32 * 1024 * 1024) throw Error('REVIEW_FILE_BOUNDS');
  const bytes = fs.readFileSync(absolute);
  return { value: JSON.parse(bytes.toString('utf8')), hash: hash(bytes) };
}
function boundFile(base, relative) {
  if (!present(relative) || path.isAbsolute(relative) || relative.includes('\\') ||
    relative.split('/').some(part => !part || ['.', '..'].includes(part))) throw Error('REVIEW_PATH');
  return path.join(base, relative);
}
export function auditReview(record, suite, options = {}) {
  const issues = [], counts = {};
  if (record?.schemaVersion !== 'quallens.reviewer-record/2') issues.push('REVIEW_V2_REQUIRED');
  if (suite?.schemaVersion !== 'quallens.acceptance/1.0' || suite?.reviewMode === 'developer-self-review') issues.push('INDEPENDENT_SUITE_REQUIRED');
  if (!present(record?.reviewerId) || record?.reviewerType !== 'human' || record?.independent !== true ||
    record?.reviewMode !== 'independent' || (options.authorIds ?? []).includes(record?.reviewerId)) issues.push('HUMAN_NON_AUTHOR_REQUIRED');
  if (!present(record?.signature) || record?.conflictOfInterest !== 'none' || !present(record?.method)) issues.push('HUMAN_SIGNOFF_REQUIRED');
  const reviewed = Date.parse(record?.reviewedAt ?? '');
  if (!Number.isFinite(reviewed) || reviewed > Date.now()) issues.push('REVIEW_DATE');
  if (record?.suiteId !== suite?.id || !isHash(record?.suiteHash) || options.suiteHash !== record?.suiteHash ||
    record?.protocolHash !== suite?.protocolHash || record?.truthHash !== reviewTruthHash(suite)) issues.push('REVIEW_SUITE_IDENTITY');
  if (!Array.isArray(record?.datasets) || record.datasets.length !== ROLES.length) issues.push('REVIEW_DATASETS');
  const ids = new Set();
  for (const dataset of (Array.isArray(record?.datasets) ? record.datasets : [])) {
    if (!ROLES.includes(dataset?.id) || ids.has(dataset.id)) { issues.push('REVIEW_DATASET_ID'); continue; }
    ids.add(dataset.id);
    const cases = suite?.datasets?.[dataset.id]?.cases ?? [];
    counts[dataset.id] = cases.length;
    if (!cases.length || dataset.totalCases !== cases.length || dataset.reviewedCases !== cases.length ||
      dataset.denominatorHash !== suite.datasets[dataset.id].denominatorHash) issues.push(`FULL_REVIEW_REQUIRED:${dataset.id}`);
    const reviewedIds = new Set();
    for (const c of dataset.cases ?? []) {
      const source = cases.find(item => item.id === c?.id);
      if (!source || reviewedIds.has(c.id) || c.inputHash !== source.inputHash || c.truthHash !== source.provenance?.truthHash ||
        c.reviewed !== true || !['confirmed', 'disagreement'].includes(c.verdict)) issues.push(`CASE_REVIEW:${dataset.id}`);
      reviewedIds.add(c?.id);
    }
    if (reviewedIds.size !== cases.length) issues.push(`CASE_REVIEW_INCOMPLETE:${dataset.id}`);
    if (!Array.isArray(dataset.disagreements) || dataset.disagreements.length ||
      (dataset.cases ?? []).some(c => c.verdict === 'disagreement')) issues.push(`UNRESOLVED_DISAGREEMENT:${dataset.id}`);
    for (const c of cases) {
      const p = c.provenance, origin = c.realProject;
      if (!p?.independent || p.reviewMode === 'developer-self-review' || !present(p.reviewerId) ||
        (options.authorIds ?? []).includes(p.reviewerId) || /self-built|quallens\.local|fixture|synthetic/i.test(p.url ?? '') ||
        !origin || !present(origin.id) || !isHash(origin.manifestHash) || !present(origin.manifestPath) ||
        origin.kind !== (dataset.id === 'crash' ? 'real-fault-log' : 'real-project-source')) issues.push(`REAL_PROJECT_SOURCE_REQUIRED:${c.id}`);
    }
  }
  for (const role of ROLES) if (!ids.has(role)) issues.push(`REVIEW_DATASET_MISSING:${role}`);
  return { schemaVersion: 'quallens.independent-review-audit/2', structurallyVerified: !issues.length,
    issues: [...new Set(issues)], counts,
    boundary: 'Checks declared human review, complete denominators, input identities and real-project provenance. Human identity, signature authenticity and semantic truth still require external verification; this audit alone is not accuracy acceptance.' };
}
export function auditReviewFile(recordFile, authorIds = []) {
  const recordRead = privateJson(recordFile), base = path.dirname(path.resolve(recordFile));
  const suiteRead = privateJson(boundFile(base, recordRead.value.suitePath));
  const audit = auditReview(recordRead.value, suiteRead.value, { authorIds: [...authorIds, ...(suiteRead.value.authorIds ?? []), ...ROLES.flatMap(role => suiteRead.value.datasets?.[role]?.authorIds ?? [])], suiteHash: suiteRead.hash });
  for (const role of ROLES) for (const c of suiteRead.value.datasets?.[role]?.cases ?? []) {
    if (!c.realProject) continue;
    try {
      const manifest = privateJson(boundFile(path.dirname(boundFile(base, recordRead.value.suitePath)), c.realProject.manifestPath));
      if (manifest.hash !== c.realProject.manifestHash || manifest.value.projectId !== c.realProject.id ||
        manifest.value.origin !== 'user-supplied-real-project' || !Array.isArray(manifest.value.files) ||
        !manifest.value.files.some(file => file.sha256 === c.inputHash)) throw Error('REVIEW_PROJECT_IDENTITY');
    } catch { audit.issues.push(`REAL_PROJECT_MANIFEST:${c.id}`); }
  }
  audit.issues = [...new Set(audit.issues)]; audit.structurallyVerified = !audit.issues.length;
  return { ...audit, recordHash: recordRead.hash, suiteHash: suiteRead.hash, suitePath: boundFile(base, recordRead.value.suitePath) };
}
