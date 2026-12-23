import { gzipSync, gunzipSync } from 'node:zlib';
import { largeFixtureSources } from './generate-large-fixture.mjs';

export const pressureFixtureSha256 = '614399923eb8665ccb5d6d41303a24ea2e54eba4cba910bc2068fe9b565ddf8a';
const schema = 'quallens.pressure-statement-plan/1';
const expression = 'this.count = this.count', statement = expression + ';';
const maxBytes = 32 * 1024 * 1024, maxEncoded = 6 * 1024 * 1024;

export function encodeStatementProof(result) {
  const bytes = Buffer.from(JSON.stringify(result));
  if (bytes.length > maxBytes) throw Error('SCAN_PRESSURE_PROOF_LIMIT');
  const gzip = gzipSync(bytes).toString('base64');
  if (gzip.length > maxEncoded) throw Error('SCAN_PRESSURE_PROOF_LIMIT');
  return { schema, gzip };
}

/** 从候选原件重建旧表达式补丁；两个完整摘要都匹配，才证明唯一区别是独立语句的分号。 */
export async function compareStatementProof(proof, baseline, candidate) {
  if (proof?.schema !== schema || typeof proof.gzip !== 'string' || !proof.gzip.length ||
    proof.gzip.length > maxEncoded || baseline.conditions.fixtureSha256 !== pressureFixtureSha256 ||
    candidate.conditions.fixtureSha256 !== pressureFixtureSha256) return undefined;
  try {
    // 仅在复算原件的门禁进程加载 TS；采样进程不能把类型加载器的 RSS 算进扫描开销。
    const { contentHash, stableHash } = await import('../packages/contracts/src/identity.ts');
    const result = JSON.parse(gunzipSync(Buffer.from(proof.gzip, 'base64'), { maxOutputLength: maxBytes }));
    if (stableHash(result) !== candidate.resultSha256 || result.status !== 'incomplete' ||
      result.findings?.length !== 2000 || result.errors?.length !== 0 ||
      !result.missing?.includes('风险数量达到 2000 上限，结果未全量输出')) return undefined;
    const sources = new Map(), identity = [];
    for (const { name, text } of largeFixtureSources(5000)) {
      const file = 'entry/src/main/ets/perf/' + name, hash = contentHash(text);
      if (result.scope?.[identity.length] !== file) return undefined;
      identity.push([file, hash]);
      // 固定夹具这两个变体的赋值都是方法体内的独立一行；不将此规则用于任意 ETS。
      const match = /^    (this\.count = this\.count;)$/m.exec(text);
      if (match) sources.set(file, { start: match.index + 4, hash });
    }
    if (stableHash(identity) !== pressureFixtureSha256) return undefined;
    const seen = new Set();
    for (const f of result.findings) {
      if (f.ruleId !== 'ARKUI-STATE-SELF-ASSIGN') continue;
      const source = sources.get(f.file), plan = f.fixPlan, edit = plan?.edits?.[0];
      if (!source || seen.has(f.file) || f.fixCapability !== 'safe-local' ||
        f.range?.start !== source.start || f.range.end !== source.start + expression.length ||
        plan?.file !== f.file || plan.contentHash !== source.hash || plan.revision !== 'performance-fixture' ||
        plan.edits?.length !== 1 || edit?.start !== source.start || edit.end !== source.start + statement.length ||
        edit.expectedText !== statement || edit.newText !== '') return undefined;
      seen.add(f.file);
      edit.end--; edit.expectedText = expression;
    }
    if (seen.size && stableHash(result) === baseline.resultSha256) return seen.size;
  } catch { /* 原件损坏、超限或结构不符，均不得判等。 */ }
  return undefined;
}
