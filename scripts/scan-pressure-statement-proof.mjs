import { gzipSync, gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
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

// 只有固定夹具中的这十二种规则参与本次迁移；精确范围和节点类型同时定位原始表达式。
const anchorKinds = new Map([
  ['ARKUI-INTERVAL-NOT-CLEARED', 'CallExpression'], ['ARKUI-FOREACH-MISSING-KEY', 'Identifier'],
  ['ARKUI-STATE-SELF-ASSIGN', 'BinaryExpression'], ['ARKUI-STATE-COPY-ONLY', 'BinaryExpression'],
  ['ARKUI-NESTING-DEPTH', 'Identifier'], ['ARKUI-RENDER-JSON-PARSE', 'CallExpression'],
  ['ARKUI-RENDER-SERIALIZATION', 'CallExpression'], ['ARKUI-EAGER-DYNAMIC-LIST', 'Identifier'],
  ['ARKUI-HARDCODED-COLOR', 'StringLiteral'], ['ARKUI-LONG-TRANSITION', 'CallExpression'],
  ['ARKUI-ANIMATION-LAYOUT', 'BinaryExpression'], ['ARKUI-STATELESS-COMPONENT', 'Decorator']
]);

async function verifyAnchorMigration(result, fixture, baseline, candidate, stableHash) {
  const request = stableHash({ fixtureSha256: pressureFixtureSha256, scanScope: 'project', selectedModules: ['largefixture'], targetApi: 26 });
  if (baseline.requestSha256 !== request || candidate.requestSha256 !== request || baseline.parserVersion !== candidate.parserVersion) return;
  const { firstStudioRoot } = await import('../packages/core/src/studio.ts');
  const ets = path.join(process.env.DEVECO_SDK_HOME ?? path.join(firstStudioRoot(), 'sdk'), 'default/openharmony/ets');
  const sdkHash = createHash('sha256').update(readFileSync(path.join(ets, 'oh-uni-package.json'))).digest('hex');
  if ([baseline, candidate].some(run => run.releaseConditions?.sdkSha256 !== sdkHash)) return;
  const loader = path.join(ets, 'build-tools/ets-loader'), tsDir = path.join(loader, 'node_modules/typescript');
  const ts = createRequire(import.meta.url)(tsDir);
  const config = file => {
    const data = ts.parseConfigFileTextToJson(file, readFileSync(file, 'utf8'));
    if (data.error) throw Error('PRESSURE_PROOF_SDK_CONFIG');
    return data.config.compilerOptions.ets;
  };
  const options = { ets: config(path.join(loader, 'tsconfig.json')) };
  const extensionFile = path.resolve(loader, '../../../../hms/ets/build-tools/ets-loader/components/externalconfig.json');
  let extra;
  try { extra = config(extensionFile); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (Array.isArray(extra?.components)) options.ets.components = [...(options.ets.components ?? []), ...extra.components];
  if (Array.isArray(extra?.extend?.components)) options.ets.extend = { ...options.ets.extend,
    components: [...(options.ets.extend?.components ?? []), ...extra.extend.components] };
  const optionHash = createHash('sha256').update(JSON.stringify(options)).digest('hex').slice(0, 16);
  if (candidate.parserVersion !== JSON.parse(readFileSync(path.join(tsDir, 'package.json'))).version + '+' + optionHash) return;

  const groups = Map.groupBy(result.findings, f => f.file);
  const checked = new Set();
  for (const [file, findings] of groups) {
    if (!fixture.has(file)) return;
    const source = ts.createSourceFile(file, fixture.get(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.ETS, options);
    if (source.parseDiagnostics.length) return;
    const nodes = new Map();
    function visit(n) {
      nodes.set(n.kind + ':' + n.getStart(source) + ':' + n.end, n);
      ts.forEachChild(n, visit);
    }
    visit(source);
    for (const f of findings) {
      const kind = anchorKinds.get(f.ruleId), node = nodes.get(ts.SyntaxKind[kind] + ':' + f.range?.start + ':' + f.range?.end);
      if (!kind || !node || typeof f.semanticAnchor !== 'string') return;
      const key = JSON.stringify([file, f.ruleId, f.range.start, f.range.end]);
      if (checked.has(key)) return;
      checked.add(key);
      const owners = [];
      for (let p = node.parent; p && p !== source; p = p.parent)
        if (p.name && (p.members || p.parameters || p.declarationList)) owners.push(p.name.getText(source));
      let expr = node;
      while (expr.parent && expr.parent !== source && expr.parent.expression === expr) expr = expr.parent;
      const tokens = expr.getText(source).match(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60|[\w$]+|[^\s]/gu) ?? [];
      if (stableHash([owners, tokens]).slice(0, 32) !== f.semanticAnchor) return;
    }
  }
  const findings = result.findings.map(({ semanticAnchor, ...original }) => original);
  if (checked.size === 2000 && stableHash({ ...result, findings }) === baseline.resultSha256) return { anchors: checked.size };
}

/** 从候选原件重建已批准的旧格式。两种迁移独立，所有其它字段均须重现基线原始摘要。 */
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
    const sources = new Map(), identity = [], fixture = new Map();
    for (const { name, text } of largeFixtureSources(5000)) {
      const file = 'entry/src/main/ets/perf/' + name, hash = contentHash(text);
      if (result.scope?.[identity.length] !== file) return undefined;
      identity.push([file, hash]);
      fixture.set(file, text);
      // 固定夹具这两个变体的赋值都是方法体内的独立一行；不将此规则用于任意 ETS。
      const match = /^    (this\.count = this\.count;)$/m.exec(text);
      if (match) sources.set(file, { start: match.index + 4, hash });
    }
    if (stableHash(identity) !== pressureFixtureSha256) return undefined;
    if (result.findings.some(f => Object.hasOwn(f, 'semanticAnchor'))) {
      const migration = await verifyAnchorMigration(result, fixture, baseline, candidate, stableHash);
      if (migration) return migration;
    }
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
    if (seen.size && stableHash(result) === baseline.resultSha256) return { statements: seen.size };
  } catch { /* 原件损坏、超限或结构不符，均不得判等。 */ }
  return undefined;
}
