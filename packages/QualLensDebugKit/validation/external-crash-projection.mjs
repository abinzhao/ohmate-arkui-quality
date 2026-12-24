import { createHash } from 'node:crypto';

const sha = data => createHash('sha256').update(data).digest('hex');
const singleLine = (text, limit) => typeof text === 'string' && text.length <= limit && !/[\x00-\x1f\x7f\u2028\u2029]/.test(text);
const isFrame = /^(?:at\s+\S|#\d{1,3}\s+pc\s+[\da-f]+\b)/i;

/** 只在验证目录工作；不产生可导入的 Crash Case，也不升级任何现场证据。 */
export function projectExternalCrash(bytes, { expectedHash, upstreamCommit, file }) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 16384 || !/^[a-f0-9]{40}$/.test(upstreamCommit) ||
    !/^samples\/metrics\/v1\/crash\/[a-z0-9-]+\.json$/.test(file)) throw Error('REPLAY_INPUT');
  const inputHash = sha(bytes);
  if (inputHash !== expectedHash) throw Error('REPLAY_HASH');
  let value;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw Error('REPLAY_FORMAT'); }
  const { exception, frames } = value?.evidence ?? {};
  if (value?.origin !== 'synthetic-alpha-metrics' || !['jscrash', 'native', 'freeze', 'unknown'].includes(value.faultType) ||
      !singleLine(exception, 4000) || !Array.isArray(frames) || frames.length > 80 ||
      frames.some(frame => !singleLine(frame, 1000))) throw Error('REPLAY_FORMAT');
  const projectedFrames = frames.filter(frame => isFrame.test(frame));
  const text = ['Synthetic evidence projection (validation only)',
    ...(exception ? [/^Reason\s*:/i.test(exception) ? exception : `Reason: ${exception}`] : []),
    ...(projectedFrames.length ? [value.faultType === 'jscrash' ? 'Stacktrace:' : 'Reported frame excerpts:', ...projectedFrames] : [])
  ].join('\n');
  return { text, record: { file, upstreamCommit, inputHash, projectionHash: sha(text),
    projectionVersion: 'quallens.public-crash-projection/1', synthetic: true,
    reportedFaultType: value.faultType, projectedFrames: projectedFrames.length,
    omittedFrames: frames.length - projectedFrames.length,
    missingEvidence: ['verified-package', 'fault-time', 'fault-thread-identity', 'app-build-id', 'independent-truth'] } };
}
